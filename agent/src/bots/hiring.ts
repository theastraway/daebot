// Hiring proposals: a bot (or the main Daebot on a turn the owner did not start: a routine, a peer's message) that wants a new bot files a
// proposal instead of creating it. The owner approves (the bot is made exactly as proposed, through bot_manage create_many) or declines
// with an optional note the proposer reads back with bot_manage proposals. Per owner, on disk at DATA_DIR/bots/<owner>/hiring.json.
// The spec is data written by a model: every field is clipped here and checked again by bot_manage when the owner approves.
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BotError, MAX_INSTRUCTIONS_BYTES, SLUG_RE } from "./types.ts";

export type HireStatus = "pending" | "approved" | "declined";
/** A routine as bot_manage add_routine takes it (kept as given; add_routine validates it on approval). */
export type HireRoutine = Record<string, unknown>;
export interface HireSpec { slug: string; name: string; purpose: string; face?: string; color?: string; model?: string; department?: string; reports_to?: string; instructions?: string; routines?: HireRoutine[] }
export interface HireProposal {
  id: string;
  spec: HireSpec;
  reason: string;
  /** Who asked: a bot id, or "main" (the main Daebot on a routine or a peer turn). */
  by: string;
  byName: string;
  at: number;
  status: HireStatus;
  decidedAt?: number;
  /** The owner's note on a decline, read back by the proposer. */
  note?: string;
}

export const MAX_PENDING = 20;
const MAX_KEPT = 60;
const ID_RE = /^h_[0-9a-f]{10}$/;
const clip = (v: unknown, n: number): string => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, " ").trim().slice(0, n) : "");
const line = (v: unknown, n: number): string => clip(v, n).replace(/\s+/g, " ");
const safeSegment = (s: string): string => { const v = s.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80); return v === "" || v === "." || v === ".." ? "_" : v; };

/** The spec as stored: known fields only, clipped. Throws a 400 BotError when the slug or name is missing. */
export function cleanSpec(raw: unknown): HireSpec {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const slug = typeof s.slug === "string" ? s.slug.trim().toLowerCase() : "";
  if (!SLUG_RE.test(slug) || slug === "main" || slug === "self") throw new BotError(400, "bad_slug", "slug must be 1 to 32 characters: lowercase letters, digits and dashes");
  const name = line(s.name, 80);
  if (!name) throw new BotError(400, "bad_name", "a proposal needs the bot's name");
  const out: HireSpec = { slug, name, purpose: line(s.purpose, 500) };
  for (const k of ["face", "color", "model", "department", "reports_to"] as const) { const v = line(s[k], k === "model" ? 130 : 40); if (v) out[k] = v; }
  if (typeof s.instructions === "string" && s.instructions.trim()) {
    if (Buffer.byteLength(s.instructions, "utf8") > MAX_INSTRUCTIONS_BYTES) throw new BotError(413, "instructions_too_long", `DAEBOT.md is capped at ${MAX_INSTRUCTIONS_BYTES / 1024} KB`);
    out.instructions = s.instructions;
  }
  if (Array.isArray(s.routines) && s.routines.length) out.routines = s.routines.slice(0, 10).filter((r) => r && typeof r === "object" && !Array.isArray(r)).map((r) => JSON.parse(JSON.stringify(r)) as HireRoutine);
  return out;
}

export class HiringStore {
  private file: string;
  private dir: string;
  private now: () => number;
  private rows: HireProposal[] = [];

  constructor(o: { dir: string; owner: string; now?: () => number }) {
    this.dir = join(o.dir, "bots", safeSegment(o.owner));
    this.file = join(this.dir, "hiring.json");
    this.now = o.now ?? Date.now;
    try {
      const j = JSON.parse(readFileSync(this.file, "utf8"));
      if (j && j.v === 1 && Array.isArray(j.proposals)) this.rows = j.proposals.filter((p: HireProposal) => p && ID_RE.test(p.id) && p.spec && SLUG_RE.test(p.spec.slug));
    } catch { /* absent or torn: no proposals yet */ }
  }

  private save(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    // Decided proposals are kept for a while (the proposer reads its answer); the oldest decided go first.
    const pending = this.rows.filter((p) => p.status === "pending");
    const decided = this.rows.filter((p) => p.status !== "pending").sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0)).slice(0, Math.max(0, MAX_KEPT - pending.length));
    this.rows = [...pending, ...decided].sort((a, b) => a.at - b.at);
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ v: 1, proposals: this.rows }), { mode: 0o600 });
    renameSync(tmp, this.file);
    try { chmodSync(this.file, 0o600); } catch { /* best effort */ }
  }

  list(o: { status?: HireStatus; by?: string } = {}): HireProposal[] {
    return this.rows.filter((p) => (!o.status || p.status === o.status) && (!o.by || p.by === o.by)).map((p) => structuredClone(p));
  }

  get(id: string): HireProposal | undefined {
    const p = this.rows.find((x) => x.id === id);
    return p ? structuredClone(p) : undefined;
  }

  pendingFor(slug: string): HireProposal | undefined {
    const p = this.rows.find((x) => x.status === "pending" && x.spec.slug === slug);
    return p ? structuredClone(p) : undefined;
  }

  /** Files a proposal. A pending one for the same slug is replaced in place (the newer spec wins), never duplicated. */
  propose(a: { spec: unknown; reason?: unknown; by: string; byName?: string }): { proposal: HireProposal; replaced: boolean } {
    const spec = cleanSpec(a.spec);
    const reason = line(a.reason, 300) || spec.purpose || "No reason given.";
    const by = line(a.by, 40) || "main";
    const byName = line(a.byName, 80) || by;
    const cur = this.rows.find((x) => x.status === "pending" && x.spec.slug === spec.slug);
    if (cur) {
      Object.assign(cur, { spec, reason, by, byName, at: this.now() });
      this.save();
      return { proposal: structuredClone(cur), replaced: true };
    }
    if (this.rows.filter((x) => x.status === "pending").length >= MAX_PENDING) throw new BotError(429, "too_many_proposals", `${MAX_PENDING} hiring proposals are already waiting for the owner; wait for an answer before proposing more`);
    let id: string;
    do id = "h_" + randomBytes(5).toString("hex"); while (this.rows.some((x) => x.id === id));
    const p: HireProposal = { id, spec, reason, by, byName, at: this.now(), status: "pending" };
    this.rows.push(p);
    this.save();
    return { proposal: structuredClone(p), replaced: false };
  }

  /** Marks a pending proposal approved or declined. Throws 404 for an unknown id, 409 when it was already decided. */
  decide(id: string, status: "approved" | "declined", note?: unknown): HireProposal {
    const p = this.rows.find((x) => x.id === id);
    if (!p) throw new BotError(404, "not_found", "no such proposal");
    if (p.status !== "pending") throw new BotError(409, "decided", `that proposal was already ${p.status}`);
    p.status = status;
    p.decidedAt = this.now();
    const n = clip(note, 500);
    if (n) p.note = n; else delete p.note;
    this.save();
    return structuredClone(p);
  }
}
