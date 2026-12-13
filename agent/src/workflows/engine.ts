// Runs one workflow graph (model.ts) once: nodes in topological order, each with its own timeout, the whole run under a deadline,
// data passed by templates ({{node.field}}), "if" branches pruning what runs after them. A failed node stops the run (fail fast) and
// the run record says which node and why. Nothing here touches disk; the store keeps the record (store.ts).
//
// Safety, enforced here and not only in the UI:
//   - A sensitive node (send, post, pay, delete) runs only when the caller passes approved: true, which the service sets only when the
//     workflow's stored approval matches the current approvalHash (the user's own click in the Workspace).
//   - HTTP goes through the SSRF-guarded fetch the caller provides (public https only, every redirect re-checked).
//   - MIND nodes use the caller's MIND client: the workflow owner's own key, never anyone else's.
//   - Credentials are opened only inside the run, and every credential value is masked out of outputs, errors and the record.
import { randomBytes } from "node:crypto";
import type { MindClient } from "../types.ts";
import { effectOf, isSensitive, order, MIND_APP_NODES, type WfNode, type WorkflowDef } from "./model.ts";

export const NODE_TIMEOUT_MS = 30_000;
export const RUN_TIMEOUT_MS = 300_000;
/** A mind_query step that has MIND write the answer (its LLM) gets longer than a plain read. */
export const ANSWER_TIMEOUT_MS = 170_000;
const WOULD: Record<string, string> = { write: "save this in your MIND", send: "send", post: "post", pay: "pay", delete: "delete" };
export const OUTPUT_PREVIEW_CHARS = 4_000;
const MAX_VALUE_CHARS = 200_000;
const HTTP_MAX_BYTES = 1_000_000;

export type StepStatus = "ok" | "error" | "skipped";
export interface StepRecord { id: string; type: string; status: StepStatus; ms: number; preview?: string; error?: string; name?: string; /** test run: this outward step was shown, not done */ dry?: boolean }
export type RunStatus = "ok" | "error" | "timeout" | "stopped" | "blocked";
export interface RunRecord {
  id: string;
  workflow: string;
  source: "manual" | "schedule" | "webhook" | "test";
  status: RunStatus;
  startedAt: number;
  finishedAt: number;
  steps: StepRecord[];
  error?: string;
  /** The last node's output, previewed (what a "run" call shows). */
  result?: string;
  /** A test run: every step ran except the ones that send, post, pay or delete, which only show what they would do. */
  dryRun?: boolean;
}

export interface SafeHttp { (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<Response> }

export interface EngineDeps {
  /** The workflow owner's own MIND client. Absent: MIND nodes fail with "sign in with MIND". */
  mind?: MindClient;
  http?: SafeHttp;
  /** Opens one stored credential of THIS owner by name (undefined when there is none). */
  credential?: (name: string) => Promise<string | undefined>;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  nodeTimeoutMs?: number;
  runTimeoutMs?: number;
}

export interface RunOptions {
  source: RunRecord["source"];
  /** The trigger's payload: a webhook body, a manual input object. */
  input?: unknown;
  /** The user approved this workflow's sensitive nodes (approval hash matches). */
  approved: boolean;
  /** Test run: sensitive nodes (send, post, pay, delete) are NOT executed; their step shows what they would have done. */
  dryRun?: boolean;
  signal?: AbortSignal;
}

class StepError extends Error {}

const TEMPLATE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_-]+)*)\s*\}\}/g;
const ONLY = /^\{\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_-]+)*)\s*\}\}$/;

function dig(root: unknown, path: string[]): unknown {
  let cur = root;
  for (const p of path) {
    if (cur === null || cur === undefined) return undefined;
    if (typeof cur === "string" && p === "length") return cur.length;
    if (typeof cur !== "object") return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, p)) return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}
const asText = (v: unknown): string => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v));

/** The names of every credential a workflow's params mention ({{creds.name}}). */
export function credentialRefs(wf: WorkflowDef): string[] {
  const out = new Set<string>();
  const re = /\{\{\s*creds\.([a-z][a-z0-9_]{0,31})\s*\}\}/g;
  for (const n of wf.nodes) for (const m of JSON.stringify(n.params).matchAll(re)) out.add(m[1]);
  return [...out];
}

export async function runWorkflow(wf: WorkflowDef, deps: EngineDeps, opts: RunOptions): Promise<RunRecord> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms, signal) => new Promise<void>((res, rej) => { const t = setTimeout(res, ms); signal?.addEventListener("abort", () => { clearTimeout(t); rej(new StepError("stopped")); }, { once: true }); }));
  const rec: RunRecord = { id: "wr_" + randomBytes(6).toString("hex"), workflow: wf.name, source: opts.source, status: "ok", startedAt: now(), finishedAt: 0, steps: [], ...(opts.dryRun ? { dryRun: true } : {}) };
  const o = order(wf);
  if (!o.ok) return { ...rec, status: "error", error: o.error, finishedAt: now() };
  if (!opts.approved && !opts.dryRun) {
    const sens = wf.nodes.filter(isSensitive);
    if (sens.length) return { ...rec, status: "blocked", finishedAt: now(), error: `needs your approval first: ${sens.map((n) => `${n.name ?? n.id} (${effectOf(n)})`).join(", ")} act outside Daebot. Approve them in Workspace > Workflows.` };
  }
  // The run's own deadline, plus the caller's stop.
  const run = new AbortController();
  const deadline = setTimeout(() => run.abort(new StepError("timeout")), deps.runTimeoutMs ?? RUN_TIMEOUT_MS);
  const onStop = () => run.abort(new StepError("stopped"));
  opts.signal?.addEventListener("abort", onStop, { once: true });

  // Credentials: opened on first use, masked everywhere after.
  const secrets = new Map<string, string>();
  const mask = (s: string): string => { let t = s; for (const v of secrets.values()) if (v.length >= 4) t = t.split(v).join("[secret]"); return t; };
  const trig = wf.nodes.find((n) => n.type === "trigger")!;
  const outputs = new Map<string, unknown>();
  const branch = new Map<string, boolean>();
  const ran = new Set<string>();

  async function resolveRef(path: string): Promise<unknown> {
    const parts = path.split(".");
    if (parts[0] === "now") return new Date(now()).toISOString();
    if (parts[0] === "today") return todayIn(wf.trigger.tz ?? "America/New_York", now());
    if (parts[0] === "creds") {
      const name = parts[1] ?? "";
      if (!secrets.has(name)) {
        const v = deps.credential ? await deps.credential(name) : undefined;
        if (v === undefined) throw new StepError(`credential "${name}" is not stored; add it in Workspace > Workflows > Credentials`);
        secrets.set(name, v);
      }
      return secrets.get(name);
    }
    const head = parts[0] === "trigger" ? trig.id : parts[0];
    if (!outputs.has(head)) return undefined;
    return dig(outputs.get(head), parts.slice(1));
  }
  async function tpl(v: unknown): Promise<unknown> {
    if (typeof v === "string") {
      const only = ONLY.exec(v);
      if (only) return await resolveRef(only[1]);
      let out = "";
      let last = 0;
      for (const m of v.matchAll(TEMPLATE)) { out += v.slice(last, m.index) + asText(await resolveRef(m[1])); last = (m.index ?? 0) + m[0].length; }
      return (out + v.slice(last)).slice(0, MAX_VALUE_CHARS);
    }
    if (Array.isArray(v)) { const a: unknown[] = []; for (const x of v) a.push(await tpl(x)); return a; }
    if (v && typeof v === "object") { const r: Record<string, unknown> = {}; for (const [k, x] of Object.entries(v)) r[k] = await tpl(x); return r; }
    return v;
  }
  const text = async (v: unknown): Promise<string> => asText(await tpl(v));

  async function exec(n: WfNode, signal: AbortSignal): Promise<unknown> {
    const p = n.params;
    switch (n.type) {
      case "trigger": return { at: new Date(now()).toISOString(), source: opts.source, body: opts.input ?? null };
      case "set": return await tpl(p.fields ?? {});
      case "text": {
        // With list: one rendered line per item ({{item.field}}), at most max (default 25), under the optional template as a header.
        if (p.list !== undefined) {
          const list = await tpl(p.list);
          const arr = Array.isArray(list) ? list : list && typeof list === "object" ? Object.values(list as Record<string, unknown>).find(Array.isArray) as unknown[] | undefined : undefined;
          if (!arr) throw new StepError("list did not resolve to a list");
          const max = Math.max(1, Math.min(200, Math.floor(Number(p.max) || 25)));
          const itemTpl = typeof p.item === "string" && p.item ? p.item : "- {{item}}";
          const lines: string[] = [];
          for (const it of arr.slice(0, max)) lines.push(itemTpl.replace(TEMPLATE, (_m, ref: string) => { const ps = ref.split("."); return ps[0] === "item" ? asText(dig(it, ps.slice(1))).replace(/\s+/g, " ").slice(0, 160) : _m; }).slice(0, 360));
          const head = p.template !== undefined ? await text(p.template) : "";
          const body = lines.length ? lines.join("\n") : (typeof p.empty === "string" ? p.empty : "(none)");
          return { text: (head ? `${head}\n${body}` : body).slice(0, MAX_VALUE_CHARS), count: Math.min(arr.length, max) };
        }
        return { text: await text(p.template) };
      }
      case "if": {
        const left = await tpl(p.left), right = await tpl(p.right);
        const res = compare(left, String(p.op), right);
        branch.set(n.id, res);
        return { result: res };
      }
      case "filter": {
        const list = await tpl(p.list);
        if (!Array.isArray(list)) throw new StepError("list did not resolve to a list");
        const field = typeof p.field === "string" ? p.field.split(".").filter(Boolean) : [];
        const value = await tpl(p.value);
        const items = list.filter((it) => compare(field.length ? dig(it, field) : it, String(p.op ?? "not_empty"), value));
        return { items, count: items.length };
      }
      case "wait": { await sleep(Math.min(30, Math.max(1, Number(p.seconds) || 1)) * 1000, signal); return { waited: Number(p.seconds) }; }
      case "mind_query": {
        if (!deps.mind) throw new StepError("MIND is not connected: sign in with MIND");
        const q = (await text(p.query)).slice(0, 9500);
        if (!q.trim()) throw new StepError("query is empty");
        const mode = typeof p.mode === "string" && ["mix", "hybrid", "naive", "local", "global"].includes(p.mode) ? p.mode : undefined;
        const instructions = p.instructions !== undefined ? (await text(p.instructions)).slice(0, 4000) : "";
        const answer = answers(n);
        // Writing: the step's own input carries the data, so MIND's fast retrieval with a small context is enough (hybrid + 8k took
        // over 110 s on a real briefing; naive + 1.5k answers in about 30 s). A step can still ask for another mode.
        return { text: await deps.mind.query(q, { ...(mode ? { mode } : answer ? { mode: "naive" } : {}), maxContextTokens: answer ? 1500 : 8000, signal, ...(answer ? { answer: true, ...(instructions.trim() ? { instructions } : {}) } : {}) }) };
      }
      case "mind_remember": {
        if (!deps.mind) throw new StepError("MIND is not connected: sign in with MIND");
        const title = (await text(p.title)).replace(/\s+/g, " ").trim().slice(0, 200), content = (await text(p.content)).slice(0, 100_000);
        if (!title || !content.trim()) throw new StepError("title and content must not be empty");
        const tags = Array.isArray(p.tags) ? (p.tags as unknown[]).filter((t): t is string => typeof t === "string").slice(0, 10) : [];
        const out = await deps.mind.remember({ type: p.type === "document" ? "document" : "entry", title, content, tags: [...tags, "daebot-workflow"], source: "daebot-workflow" }, signal);
        return { text: out, id: /"id"\s*:\s*"([^"]+)"/.exec(out)?.[1] };
      }
      case "http_request": {
        if (!deps.http) throw new StepError("HTTP is not available here");
        const url = (await text(p.url)).trim();
        if (!/^https:\/\//i.test(url)) throw new StepError("url must be https");
        const method = String(p.method ?? "GET").toUpperCase();
        const hdrRaw = (await tpl(p.headers ?? {})) as Record<string, unknown>;
        const headers: Record<string, string> = {};
        if (hdrRaw && typeof hdrRaw === "object") for (const [k, v] of Object.entries(hdrRaw).slice(0, 30)) if (/^[A-Za-z0-9-]{1,64}$/.test(k)) headers[k.toLowerCase()] = asText(v).slice(0, 4000);
        let body: string | undefined;
        if (p.body !== undefined && method !== "GET" && method !== "HEAD") {
          const b = await tpl(p.body);
          body = typeof b === "string" ? b : JSON.stringify(b);
          if (typeof b !== "string" && !headers["content-type"]) headers["content-type"] = "application/json";
        }
        headers["user-agent"] ??= "Daebot-Workflows/1 (+https://daebot.live)";
        const res = await deps.http(url, { method, headers, body, signal });
        const buf = await res.text();
        const out: Record<string, unknown> = { status: res.status, url, body: buf.slice(0, HTTP_MAX_BYTES) };
        try { out.json = JSON.parse(buf); } catch { /* not JSON */ }
        if (res.status >= 400) throw new StepError(`HTTP ${res.status}: ${buf.replace(/\s+/g, " ").slice(0, 200)}`);
        return out;
      }
      default: {
        if (MIND_APP_NODES.includes(n.type)) {
          if (!deps.mind) throw new StepError("MIND is not connected: sign in with MIND");
          const args = (await tpl(p.args ?? {})) as Record<string, unknown>;
          const action = String(p.action ?? "").trim();
          const callArgs = { ...(args && typeof args === "object" && !Array.isArray(args) ? args : {}), ...(action ? { action } : {}) };
          const out = await deps.mind.call(n.type, callArgs, signal);
          let json: unknown;
          try { json = JSON.parse(out); } catch { /* text */ }
          return json !== undefined ? { text: out, json } : { text: out };
        }
        throw new StepError(`unknown node type ${n.type}`);
      }
    }
  }

  try {
    for (const id of o.ids) {
      const n = wf.nodes.find((x) => x.id === id)!;
      const ins = wf.edges.filter((e) => e.to === id);
      const active = n.type === "trigger" || ins.some((e) => ran.has(e.from) && (e.when === undefined || String(branch.get(e.from)) === e.when));
      if (!active) { rec.steps.push({ id, type: n.type, status: "skipped", ms: 0 }); continue; }
      if (run.signal.aborted) throw run.signal.reason instanceof Error ? run.signal.reason : new StepError("stopped");
      if (opts.dryRun && effectOf(n) !== "none" && effectOf(n) !== "read") {
        // Test run: every step that only reads runs for real; a step that would save, send, post, pay or delete shows exactly what it
        // would do and is NOT done, so testing (again and again) never changes anything, in MIND or outside it.
        const would = mask(asText({ effect: effectOf(n), type: n.type, params: await tpl(n.params).catch((e) => `could not fill in: ${(e as Error).message}`) })).slice(0, OUTPUT_PREVIEW_CHARS);
        outputs.set(id, { dryRun: true, text: "" });
        ran.add(id);
        rec.steps.push({ id, type: n.type, status: "ok", ms: 0, dry: true, ...(n.name ? { name: n.name } : {}), preview: `Test run: not done. It would ${WOULD[effectOf(n)] ?? effectOf(n)}: ${would}` });
        continue;
      }
      if (isSensitive(n) && !opts.approved) throw new StepError("not approved"); // unreachable after the gate above; kept as a second lock
      const t0 = now();
      const limitMs = n.type === "mind_query" && answers(n) ? Math.max(deps.nodeTimeoutMs ?? NODE_TIMEOUT_MS, ANSWER_TIMEOUT_MS) : (deps.nodeTimeoutMs ?? NODE_TIMEOUT_MS);
      const step = new AbortController();
      const onRun = () => step.abort(run.signal.reason);
      run.signal.addEventListener("abort", onRun, { once: true });
      const timer = setTimeout(() => step.abort(new StepError(`timed out after ${Math.round(limitMs / 1000)} s`)), limitMs);
      try {
        const out = await Promise.race([
          exec(n, step.signal),
          new Promise<never>((_, rej) => step.signal.addEventListener("abort", () => rej(step.signal.reason instanceof Error ? step.signal.reason : new StepError("stopped")), { once: true })),
        ]);
        outputs.set(id, out);
        ran.add(id);
        rec.steps.push({ id, type: n.type, status: "ok", ms: now() - t0, ...(n.name ? { name: n.name } : {}), preview: mask(asText(out)).slice(0, OUTPUT_PREVIEW_CHARS) });
      } catch (e) {
        const msg = mask(String((e as Error)?.message ?? e).split("\n")[0]).slice(0, 400);
        rec.steps.push({ id, type: n.type, status: "error", ms: now() - t0, ...(n.name ? { name: n.name } : {}), error: msg });
        throw new StepError(`${n.name ?? id}: ${msg}`);
      } finally { clearTimeout(timer); run.signal.removeEventListener("abort", onRun); }
    }
    const lastOk = [...rec.steps].reverse().find((s) => s.status === "ok");
    if (lastOk?.preview) rec.result = lastOk.preview;
  } catch (e) {
    const reason = run.signal.aborted ? run.signal.reason : undefined;
    rec.status = opts.signal?.aborted ? "stopped" : reason instanceof StepError && reason.message === "timeout" ? "timeout" : "error";
    rec.error = rec.status === "timeout" ? `the run passed its ${Math.round((deps.runTimeoutMs ?? RUN_TIMEOUT_MS) / 1000)} s limit` : mask(String((e as Error)?.message ?? e)).slice(0, 500);
  } finally {
    clearTimeout(deadline);
    opts.signal?.removeEventListener("abort", onStop);
  }
  rec.finishedAt = now();
  return rec;
}

/** A mind_query step has MIND write the answer when answer is true, or when it gives instructions and answer is not false. */
export function answers(n: WfNode): boolean {
  const a = n.params.answer;
  if (a === true || a === "true") return true;
  if (a === false || a === "false") return false;
  return typeof n.params.instructions === "string" && !!n.params.instructions.trim();
}

/** YYYY-MM-DD of an instant in a time zone ({{today}}). */
export function todayIn(tz: string, ms: number): string {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms)); }
  catch { return new Date(ms).toISOString().slice(0, 10); }
}

function compare(left: unknown, op: string, right: unknown): boolean {
  const l = asText(left), r = asText(right);
  switch (op) {
    case "equals": return l === r;
    case "not_equals": return l !== r;
    case "contains": return l.toLowerCase().includes(r.toLowerCase());
    case "not_contains": return !l.toLowerCase().includes(r.toLowerCase());
    case "gt": return Number(l) > Number(r);
    case "lt": return Number(l) < Number(r);
    case "empty": return l.trim() === "" || l === "[]" || l === "{}";
    case "not_empty": return !(l.trim() === "" || l === "[]" || l === "{}");
    default: return false;
  }
}
