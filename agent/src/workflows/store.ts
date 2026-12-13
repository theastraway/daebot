// Workflow workspaces on disk: ONE file per MIND account, DATA_DIR/workflows/<owner>.json (0600 in a 0700 folder, written atomically),
// the same per-owner pattern as media-workflows and permissions. <owner> is the account's own id (u_<24 hex>, derived from the MIND
// username at sign-in), so the folder IS the isolation: a book is opened by owner id only, and nothing in it names another account.
//
// Credentials are sealed with AES-256-GCM under a key derived per account from DAEBOT_SECRET_KEY (HKDF, info "wfcred:<owner>") and the
// record is bound in as AAD ("wfcred:<owner>:<name>"), so a sealed value copied into another account's file, or renamed, fails to open.
// Plaintext never touches disk, the list API returns names only, and the engine masks values out of every output.
import { readFileSync, readdirSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash, hkdfSync, randomBytes } from "node:crypto";
import { open as openSealed, seal, MIN_SECRET_KEY_LEN, SealError } from "../auth/crypto.ts";
import { nextRun, parseTiming } from "../routines/clock.ts";
import { approvalHash, CRED_RE, type WorkflowDef } from "./model.ts";
import type { RunRecord } from "./engine.ts";

export const MAX_RUNS_KEPT = 60;
export const RUN_TTL_MS = 14 * 24 * 60 * 60_000;
export const MAX_CREDENTIALS = 30;
export const MAX_CREDENTIAL_CHARS = 8_000;

export interface Approval { hash: string; at: number; nodes: string[] }
export interface StoredWorkflow {
  id: string;
  def: WorkflowDef;
  enabled: boolean;
  /** The user's yes to this workflow's sensitive nodes, valid only while approvalHash(def) still equals hash. */
  approval?: Approval;
  /** Webhook secret (trigger webhook only). */
  hookSecret?: string;
  nextDueAt?: number;
  lastRun?: { id: string; status: RunRecord["status"]; at: number; error?: string; test?: boolean };
  /** The living copy of this workflow in the user's own MIND (a private document, updated on every save). */
  mindDocId?: string;
  createdAt: number;
  updatedAt: number;
}
interface CredRow { sealed: string; createdAt: number; updatedAt: number }
interface FileShape { v: 1; workflows: StoredWorkflow[]; runs: RunRecord[]; creds: Record<string, CredRow>; usage: { day: string; runs: number } }

export class WorkflowError extends Error {}

const safeOwner = (owner: string): string => {
  if (typeof owner !== "string" || !/^[A-Za-z0-9._-]{1,80}$/.test(owner)) throw new WorkflowError("bad owner id");
  return owner;
};
const newId = (p: string): string => `${p}_${randomBytes(6).toString("hex")}`;
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** One account's workspace. Only ever created by WorkflowHub.book(owner). */
export class WorkflowBook {
  readonly owner: string;
  private data: FileShape = { v: 1, workflows: [], runs: [], creds: {}, usage: { day: "", runs: 0 } };
  private writing: Promise<void> = Promise.resolve();
  private file: string | undefined;
  private key: Buffer | undefined;
  private now: () => number;
  constructor(owner: string, file: string | undefined, key: Buffer | undefined, now: () => number) {
    this.owner = safeOwner(owner);
    this.file = file; this.key = key; this.now = now;
    if (file) {
      try {
        const j = JSON.parse(readFileSync(file, "utf8"));
        if (j && j.v === 1) this.data = { v: 1, workflows: Array.isArray(j.workflows) ? j.workflows : [], runs: Array.isArray(j.runs) ? j.runs : [], creds: j.creds && typeof j.creds === "object" ? j.creds : {}, usage: j.usage ?? { day: "", runs: 0 } };
      } catch { /* none yet */ }
    }
  }

  list(): StoredWorkflow[] { return [...this.data.workflows].sort((a, b) => a.def.name.localeCompare(b.def.name)); }
  get(idOrName: string): StoredWorkflow | undefined { return this.data.workflows.find((w) => w.id === idOrName || w.def.name === idOrName); }
  count(): number { return this.data.workflows.length; }

  /** Create or replace by name. Any change to a sensitive node voids the approval and disables the workflow if it then needs one. */
  async save(def: WorkflowDef, opts: { max: number }): Promise<{ wf: StoredWorkflow; created: boolean; approvalVoided: boolean }> {
    const at = this.now();
    const had = this.get(def.name);
    if (!had && this.data.workflows.length >= opts.max) throw new WorkflowError(`your plan allows ${opts.max} workflows; delete one first`);
    const hash = approvalHash(def);
    if (had) {
      const voided = !!had.approval && had.approval.hash !== hash;
      had.def = def;
      had.updatedAt = at;
      if (voided || (hash && !had.approval)) { had.approval = undefined; if (hash) had.enabled = false; }
      if (def.trigger.type === "webhook") had.hookSecret ??= randomBytes(24).toString("base64url"); else had.hookSecret = undefined;
      had.nextDueAt = had.enabled ? dueAfter(had, at) : undefined;
      await this.flush();
      return { wf: had, created: false, approvalVoided: voided };
    }
    const wf: StoredWorkflow = { id: newId("wf"), def, enabled: false, createdAt: at, updatedAt: at, ...(def.trigger.type === "webhook" ? { hookSecret: randomBytes(24).toString("base64url") } : {}) };
    this.data.workflows.push(wf);
    await this.flush();
    return { wf, created: true, approvalVoided: false };
  }

  async remove(idOrName: string): Promise<boolean> {
    const w = this.get(idOrName);
    if (!w) return false;
    this.data.workflows = this.data.workflows.filter((x) => x !== w);
    this.data.runs = this.data.runs.filter((r) => r.workflow !== w.def.name);
    await this.flush();
    return true;
  }

  /** The user's own yes (Workspace click): records the fingerprint of the sensitive nodes as they are now. */
  /** Remembers which MIND document holds this workflow's copy. */
  async setMindDoc(idOrName: string, docId: string | undefined): Promise<void> {
    const w = this.get(idOrName);
    if (!w || w.mindDocId === docId) return;
    w.mindDocId = docId;
    await this.flush();
  }

  async approve(idOrName: string, nodes: string[]): Promise<StoredWorkflow> {
    const w = this.get(idOrName);
    if (!w) throw new WorkflowError("no such workflow");
    w.approval = { hash: approvalHash(w.def), at: this.now(), nodes };
    await this.flush();
    return w;
  }
  isApproved(w: StoredWorkflow): boolean { const h = approvalHash(w.def); return !h || w.approval?.hash === h; }

  async setEnabled(idOrName: string, on: boolean): Promise<StoredWorkflow> {
    const w = this.get(idOrName);
    if (!w) throw new WorkflowError("no such workflow");
    if (on && !this.isApproved(w)) throw new WorkflowError("this workflow sends, posts, pays or deletes; the user must approve it in Workspace > Workflows before it can be enabled");
    w.enabled = on;
    w.nextDueAt = on ? dueAfter(w, this.now()) : undefined;
    w.updatedAt = this.now();
    await this.flush();
    return w;
  }

  /** Advance a scheduled workflow's slot BEFORE it runs (a restart then cannot fire the same slot twice). */
  async claimSlot(id: string, at: number): Promise<boolean> {
    const w = this.get(id);
    if (!w || !w.enabled || w.def.trigger.type !== "schedule" || !w.nextDueAt || w.nextDueAt > at) return false;
    w.nextDueAt = dueAfter(w, at);
    await this.flush();
    return true;
  }

  /** Count a run against today's quota. false = over the cap. */
  async takeRun(perDay: number): Promise<boolean> {
    const d = dayOf(this.now());
    if (this.data.usage.day !== d) this.data.usage = { day: d, runs: 0 };
    if (this.data.usage.runs >= perDay) return false;
    this.data.usage.runs++;
    await this.flush();
    return true;
  }
  usage(): { day: string; runs: number } { const d = dayOf(this.now()); return this.data.usage.day === d ? { ...this.data.usage } : { day: d, runs: 0 }; }

  async putRun(r: RunRecord): Promise<void> {
    const cutoff = this.now() - RUN_TTL_MS;
    this.data.runs = this.data.runs.filter((x) => x.id !== r.id && x.startedAt >= cutoff);
    this.data.runs.push(r);
    if (this.data.runs.length > MAX_RUNS_KEPT) this.data.runs.splice(0, this.data.runs.length - MAX_RUNS_KEPT);
    const w = this.get(r.workflow);
    if (w) w.lastRun = { id: r.id, status: r.status, at: r.startedAt, ...(r.error ? { error: r.error.slice(0, 200) } : {}), ...(r.dryRun ? { test: true } : {}) };
    await this.flush();
  }
  runs(workflow?: string, limit = 20): RunRecord[] { return this.data.runs.filter((r) => !workflow || r.workflow === workflow).slice(-limit).reverse(); }
  run(id: string): RunRecord | undefined { return this.data.runs.find((r) => r.id === id); }

  // ---------------------------------------------------------------- credentials
  credentialNames(): { name: string; updatedAt: number }[] { return Object.entries(this.data.creds).map(([name, c]) => ({ name, updatedAt: c.updatedAt })).sort((a, b) => a.name.localeCompare(b.name)); }
  async setCredential(name: string, value: string): Promise<void> {
    if (!this.key) throw new WorkflowError("credential storage is off on this server (no secret key configured)");
    if (!CRED_RE.test(name)) throw new WorkflowError("a credential name is lower_snake_case, max 32 characters");
    if (typeof value !== "string" || !value || value.length > MAX_CREDENTIAL_CHARS) throw new WorkflowError(`a credential value is 1-${MAX_CREDENTIAL_CHARS} characters`);
    const had = this.data.creds[name];
    if (!had && Object.keys(this.data.creds).length >= MAX_CREDENTIALS) throw new WorkflowError(`at most ${MAX_CREDENTIALS} credentials`);
    const at = this.now();
    this.data.creds[name] = { sealed: seal(this.key, value, `wfcred:${this.owner}:${name}`), createdAt: had?.createdAt ?? at, updatedAt: at };
    await this.flush();
  }
  async deleteCredential(name: string): Promise<boolean> {
    if (!this.data.creds[name]) return false;
    delete this.data.creds[name];
    await this.flush();
    return true;
  }
  /** Opens one credential; only the engine calls this, inside a run. */
  openCredential(name: string): string | undefined {
    const row = this.data.creds[name];
    if (!row || !this.key) return undefined;
    try { return openSealed<string>(this.key, row.sealed, `wfcred:${this.owner}:${name}`); } catch (e) { if (e instanceof SealError) return undefined; throw e; }
  }

  /** The raw file shape, for tests that check what reaches disk. */
  get raw(): Readonly<FileShape> { return this.data; }

  private flush(): Promise<void> {
    if (!this.file) return Promise.resolve();
    const file = this.file;
    const body = JSON.stringify(this.data);
    this.writing = this.writing.then(async () => {
      try {
        await mkdir(join(file, ".."), { recursive: true, mode: 0o700 });
        const tmp = `${file}.${process.pid}.${randomBytes(3).toString("hex")}.tmp`;
        await writeFile(tmp, body, { mode: 0o600 });
        await rename(tmp, file);
      } catch { /* keep serving from memory */ }
    });
    return this.writing;
  }
}

/** The next time a scheduled workflow is due after `after`, or undefined for other triggers. */
export function dueAfter(w: StoredWorkflow, after: number): number | undefined {
  if (w.def.trigger.type !== "schedule" || !w.def.trigger.cron) return undefined;
  try { return nextRun(parseTiming(w.def.trigger.cron), w.def.trigger.tz ?? "America/New_York", after); } catch { return undefined; }
}

/** The smallest gap in minutes between the next few runs of a schedule (for the plan's minimum interval). */
export function minGapMinutes(cron: string, tz: string, from: number): number {
  let t = from, prev: number | undefined, gap = Infinity;
  for (let i = 0; i < 6; i++) {
    const n = nextRun(parseTiming(cron), tz, t);
    if (n === undefined) break;
    if (prev !== undefined) gap = Math.min(gap, (n - prev) / 60_000);
    prev = n; t = n;
  }
  return gap;
}

/** Every account's book, one per process. Books are opened by owner id; the hub never hands one owner's book to another. */
export class WorkflowHub {
  private books = new Map<string, WorkflowBook>();
  private rootKey?: Buffer;
  readonly dir?: string;
  private now: () => number;
  constructor(o: { dir?: string; secretKey?: string; now?: () => number } = {}) {
    this.dir = o.dir;
    this.now = o.now ?? Date.now;
    if (o.secretKey && o.secretKey.trim().length >= MIN_SECRET_KEY_LEN) this.rootKey = Buffer.from(o.secretKey.trim(), "utf8");
  }
  get credentialsEnabled(): boolean { return !!this.rootKey; }

  book(owner: string): WorkflowBook {
    const id = safeOwner(owner);
    let b = this.books.get(id);
    if (!b) {
      const key = this.rootKey ? Buffer.from(hkdfSync("sha256", this.rootKey, Buffer.from("daebot-wf-v1"), Buffer.from(`wfcred:${id}`), 32)) : undefined;
      b = new WorkflowBook(id, this.dir ? join(this.dir, `${id}.json`) : undefined, key, this.now);
      this.books.set(id, b);
    }
    return b;
  }

  /** Every owner with a workspace on disk (loaded once at boot by the scheduler), plus the ones opened since. */
  owners(): string[] {
    const out = new Set(this.books.keys());
    if (this.dir) {
      try { for (const f of readdirSync(this.dir)) { const m = /^([A-Za-z0-9._-]{1,80})\.json$/.exec(f); if (m) out.add(m[1]); } } catch { /* no folder yet */ }
    }
    return [...out];
  }

  /** The owner of a webhook workflow id, found by scanning books (ids are random, 48 bits). */
  findHook(id: string): { owner: string; wf: StoredWorkflow } | undefined {
    for (const o of this.owners()) { const w = this.book(o).get(id); if (w && w.id === id) return { owner: o, wf: w }; }
    return undefined;
  }
}

/** Constant-time compare of a webhook secret. */
export function hookSecretMatches(have: string | undefined, given: string): boolean {
  if (!have || !given) return false;
  const a = createHash("sha256").update(have).digest(), b = createHash("sha256").update(given).digest();
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
