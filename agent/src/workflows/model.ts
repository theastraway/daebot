// Daebot Workflows: n8n-style automation graphs, one isolated workspace per MIND account.
//
// This file is pure: the node catalog, parsing and validation of a workflow (shape, ids, edges, a single trigger, no cycles), the run
// order (Kahn, stable), which nodes act on the outside world (send, post, pay, delete) and the approval fingerprint over exactly those
// nodes, and a layered layout for the Workspace canvas. Running a workflow is engine.ts; storing one is store.ts.
//
// A workflow: { name, description?, trigger: {type: manual|schedule|webhook, cron?, tz?}, nodes: [{id, type, name?, params, x?, y?}],
//               edges: [{from, to, when?: "true"|"false"}] }
// Data flows along edges. A node's params may use {{trigger.body.subject}}, {{<node id>.text}}, {{<node id>.items.0.title}},
// {{creds.<name>}} (a stored credential, decrypted only inside the run) and {{now}}. An "if" node's outgoing edges carry when: true/false.
// Workflows ("n8n-style") are Daebot's own engine, not n8n: n8n's Sustainable Use License does not allow hosting it for users to
// build their own workflows (MIND document "Daebot workflows engine decision", Dec 4 2026).
import { createHash } from "node:crypto";
import { parseTiming, validTz, TimingError } from "../routines/clock.ts";

export const MAX_NODES = 30;
export const MAX_EDGES = 60;
export const MAX_PARAM_CHARS = 20_000;
export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const NODE_ID_RE = /^[a-z][a-z0-9_]{0,31}$/;
export const CRED_RE = /^[a-z][a-z0-9_]{0,31}$/;

/** What a node does to the world. "sensitive" nodes (send, post, pay, delete) need the user's explicit yes before the workflow is enabled or run. */
export type Effect = "none" | "read" | "write" | "send" | "post" | "pay" | "delete";
export const SENSITIVE_EFFECTS: ReadonlySet<Effect> = new Set(["send", "post", "pay", "delete"]);

export interface NodeTypeInfo {
  type: string;
  label: string;
  group: "trigger" | "mind" | "logic" | "data" | "net";
  description: string;
  /** Param names and one-line help, for the tool description and the Workspace inspector. */
  params: Record<string, string>;
  required?: string[];
}

/** Per MIND app node: actions that only read, and actions that act outside the user's own MIND or destroy data (sensitive).
 *  Any other action is a write to the user's own MIND. Unknown actions are refused by MIND's own router (mind/routes.ts). */
const MIND_APPS: Record<string, { reads: string[]; effects: Record<string, Effect> }> = {
  mind_life: { reads: ["list", "get", "stats", "calendar"], effects: { delete: "delete" } },
  mind_crm: { reads: ["list", "get", "activities"], effects: { delete: "delete" } },
  mind_todos: { reads: ["list", "waiting", "search", "get", "thread", "progress"], effects: { comment: "post" } },
  mind_email: { reads: ["status", "inbox", "search", "thread", "message", "list", "get"], effects: { send: "send" } },
  mind_social: { reads: ["feed"], effects: { create_thought: "post" } },
  mind_automate: { reads: ["list", "runs", "history"], effects: { delete: "delete" } },
};
export const MIND_APP_NODES = Object.keys(MIND_APPS);

export const NODE_TYPES: NodeTypeInfo[] = [
  { type: "trigger", label: "Trigger", group: "trigger", description: "Where a run starts: by hand, on a schedule, or from a webhook. Exactly one per workflow; its output is {at, source, body}.", params: {} },
  { type: "mind_query", label: "MIND: ask", group: "mind", description: "Ask the user's MIND. With instructions (or answer: true) MIND's own AI writes the answer from what it knows (a digest, a brief, a draft; uses the user's MIND credits); without, the step returns what MIND retrieved. Output {text}.", params: { query: "the question, with any data it needs (templated, up to 9,500 characters)", instructions: "optional: what to write and how (shape, length, tone); MIND then writes the answer", answer: "optional: true to have MIND write the answer, false for the retrieved context only", mode: "optional: mix | hybrid | naive | local | global" }, required: ["query"] },
  { type: "mind_remember", label: "MIND: remember", group: "mind", description: "Save an entry or document to the user's own MIND. Output {id, text}.", params: { title: "title (templated)", content: "body (templated)", type: "entry | document (default entry)", tags: "list of tags" }, required: ["title", "content"] },
  { type: "mind_life", label: "MIND: LIFE", group: "mind", description: "LIFE items: projects, outcomes, tasks, calendar (mind_life). delete needs approval. Output {text, json?}.", params: { action: "list | get | stats | calendar | create | update | complete | move | delete", args: "object of mind_life arguments (templated)" }, required: ["action"] },
  { type: "mind_crm", label: "MIND: CRM", group: "mind", description: "Contacts and follow-ups (mind_crm). Output {text}.", params: { action: "list | get | activities | create | update | log_activity | delete", args: "object of mind_crm arguments (templated)" }, required: ["action"] },
  { type: "mind_todos", label: "MIND: to-dos", group: "mind", description: "Portal to-dos (mind_todos). comment is seen by the workspace's clients, so it needs approval. Output {text, json?}.", params: { action: "list | waiting | search | get | progress | create | update | start | complete | reopen | comment", args: "object (templated)" }, required: ["action"] },
  { type: "mind_email", label: "MIND: email", group: "mind", description: "The user's connected mailbox through MIND (mind_email). inbox/search/thread/message are reads, draft/save_draft write a draft, send SENDS mail and needs approval.", params: { action: "inbox | search | thread | message | draft | save_draft | send", args: "object (templated), e.g. inbox {top: 20, unread_only: true}" }, required: ["action"] },
  { type: "mind_social", label: "MIND: social", group: "mind", description: "The user's MIND social feed (mind_social). create_thought posts publicly and needs approval.", params: { action: "feed | create_thought", args: "object (templated)" }, required: ["action"] },
  { type: "mind_automate", label: "MIND: automations", group: "mind", description: "The user's MIND-native automations (scheduled and event rules that run on MIND itself). list/runs/history read, run_now fires one, create/update add or change one, delete needs approval. Output {text, json?}.", params: { action: "list | runs | history | run_now | create | update | delete", args: "object (templated), e.g. run_now {automation_id}" }, required: ["action"] },
  { type: "http_request", label: "HTTP request", group: "net", description: "Call a public https URL (private and internal addresses are refused). GET/HEAD are reads; POST/PUT/PATCH send data out and DELETE deletes, so they need approval. Output {status, body, json?}.", params: { url: "https URL (templated)", method: "GET | POST | PUT | PATCH | DELETE | HEAD", headers: "object (templated; use {{creds.name}} for keys)", body: "text or object (templated)" }, required: ["url"] },
  { type: "set", label: "Set fields", group: "data", description: "Build an object from templates. Output is the object.", params: { fields: "object of name -> template" }, required: ["fields"] },
  { type: "if", label: "If", group: "logic", description: "Branch: outgoing edges marked when:true run when the condition holds, when:false otherwise. Output {result}.", params: { left: "template", op: "equals | not_equals | contains | not_contains | gt | lt | empty | not_empty", right: "template" }, required: ["left", "op"] },
  { type: "text", label: "Text", group: "data", description: "Render a text template (a digest, a report body). With list, one line per item of a list (a compact list of emails, events or contacts to hand to the next step). Output {text, count?}.", params: { template: "text with {{...}} placeholders (with list: a header line)", list: "optional: template that resolves to a list, e.g. {{inbox.json.messages}}", item: "with list: the line for each item, e.g. \"- {{item.subject}} from {{item.from_name}}\"", max: "with list: at most this many items (default 25)", empty: "with list: the text when the list is empty" } },
  { type: "filter", label: "Filter list", group: "data", description: "Keep the items of a list whose field matches. Output {items, count}.", params: { list: "template that resolves to a list, e.g. {{fetch.json.items}}", field: "field name (dot path) in each item", op: "contains | equals | not_equals | gt | lt | not_empty", value: "template" }, required: ["list"] },
  { type: "wait", label: "Wait", group: "logic", description: "Pause a few seconds inside the run (max 30). Output {waited}.", params: { seconds: "1-30" }, required: ["seconds"] },
];
export const NODE_TYPE_NAMES = NODE_TYPES.map((t) => t.type);
const TYPE_SET = new Set(NODE_TYPE_NAMES);

export type TriggerType = "manual" | "schedule" | "webhook";
export interface Trigger { type: TriggerType; cron?: string; tz?: string }
export interface WfNode { id: string; type: string; name?: string; params: Record<string, unknown>; x?: number; y?: number }
export interface WfEdge { from: string; to: string; when?: "true" | "false" }
export interface WorkflowDef { name: string; description?: string; trigger: Trigger; nodes: WfNode[]; edges: WfEdge[] }

// eslint-disable-next-line no-control-regex
const line = (v: unknown, max: number): string => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** Deep-copies JSON-ish params, dropping functions and prototypes, capping total size. */
function cleanParams(v: unknown, depth = 0): unknown {
  if (depth > 8) return undefined;
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (Array.isArray(v)) return v.slice(0, 100).map((x) => cleanParams(x, depth + 1)).filter((x) => x !== undefined);
  if (typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 60)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      const c = cleanParams(x, depth + 1);
      if (c !== undefined) out[k.slice(0, 64)] = c;
    }
    return out;
  }
  return undefined;
}

export type Parsed = { ok: true; workflow: WorkflowDef } | { ok: false; errors: string[] };

/** A workflow from the model's JSON, the Workspace editor or the store, cleaned to the known fields and fully validated. */
export function parseWorkflow(raw: unknown): Parsed {
  const errors: string[] = [];
  const r = raw as Record<string, any>;
  if (!r || typeof r !== "object" || Array.isArray(r)) return { ok: false, errors: ["a workflow is an object with name, trigger, nodes and edges"] };
  const name = str(r.name)?.toLowerCase() ?? "";
  if (!NAME_RE.test(name)) errors.push('name must be lower-case-with-dashes, 1-48 characters (e.g. "daily-digest")');
  const tr = (r.trigger && typeof r.trigger === "object" ? r.trigger : { type: "manual" }) as Record<string, unknown>;
  const ttype = String(tr.type ?? "manual") as TriggerType;
  const trigger: Trigger = { type: ttype };
  if (!["manual", "schedule", "webhook"].includes(ttype)) errors.push("trigger.type must be manual, schedule or webhook");
  if (ttype === "schedule") {
    const cron = str(tr.cron);
    if (!cron) errors.push('a schedule trigger needs cron, e.g. "0 8 * * 1-5" (8:00 on weekdays)');
    else { try { trigger.cron = parseTiming(cron).text; } catch (e) { errors.push(`trigger.cron: ${(e as TimingError).message}`); } }
    const tz = str(tr.tz) ?? "America/New_York";
    if (!validTz(tz)) errors.push(`trigger.tz "${line(tz, 40)}" is not a time zone (use an IANA name like America/New_York)`);
    else trigger.tz = tz;
  }
  if (!Array.isArray(r.nodes) || !r.nodes.length) return { ok: false, errors: [...errors, "nodes must be a non-empty list"] };
  if (r.nodes.length > MAX_NODES) errors.push(`a workflow has at most ${MAX_NODES} nodes`);
  const nodes: WfNode[] = [];
  for (const [i, x] of r.nodes.slice(0, MAX_NODES).entries()) {
    const id = str(x?.id) ?? "";
    const where = `node ${id || i + 1}`;
    if (!NODE_ID_RE.test(id)) { errors.push(`${where}: id must be lower_snake_case starting with a letter (max 32)`); continue; }
    if (id === "creds" || id === "now") { errors.push(`${where}: "${id}" is reserved`); continue; }
    if (nodes.some((n) => n.id === id)) { errors.push(`${where}: duplicate id`); continue; }
    const type = String(x?.type ?? "");
    if (!TYPE_SET.has(type)) { errors.push(`${where}: type must be one of ${NODE_TYPE_NAMES.join(", ")}`); continue; }
    const params = (cleanParams(x.params && typeof x.params === "object" ? x.params : {}) ?? {}) as Record<string, unknown>;
    if (JSON.stringify(params).length > MAX_PARAM_CHARS) { errors.push(`${where}: params are over ${MAX_PARAM_CHARS} characters`); continue; }
    const info = NODE_TYPES.find((t) => t.type === type)!;
    for (const p of info.required ?? []) if (params[p] === undefined || params[p] === "") errors.push(`${where} (${type}): ${p} is required`);
    if (type === "http_request") {
      const m = String(params.method ?? "GET").toUpperCase();
      if (!["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].includes(m)) errors.push(`${where}: method must be GET, POST, PUT, PATCH, DELETE or HEAD`);
      const u = typeof params.url === "string" ? params.url.trim() : "";
      if (u && !u.startsWith("{{") && !/^https:\/\//i.test(u)) errors.push(`${where}: url must start with https://`);
    }
    if (type === "text" && (params.template === undefined || params.template === "") && params.list === undefined) errors.push(`${where} (text): template or list is required`);
    if (type === "wait") { const s = Number(params.seconds); if (!Number.isFinite(s) || s < 1 || s > 30) errors.push(`${where}: seconds must be 1-30`); }
    if (type === "if" && !["equals", "not_equals", "contains", "not_contains", "gt", "lt", "empty", "not_empty"].includes(String(params.op))) errors.push(`${where}: op must be equals, not_equals, contains, not_contains, gt, lt, empty or not_empty`);
    const n: WfNode = { id, type, params };
    if (str(x.name)) n.name = line(x.name, 60);
    if (Number.isFinite(x.x) && Number.isFinite(x.y)) { n.x = Math.round(Math.max(-20000, Math.min(20000, x.x))); n.y = Math.round(Math.max(-20000, Math.min(20000, x.y))); }
    nodes.push(n);
  }
  const triggers = nodes.filter((n) => n.type === "trigger");
  if (triggers.length !== 1) errors.push(`a workflow has exactly one trigger node (found ${triggers.length})`);
  const ids = new Set(nodes.map((n) => n.id));
  const edges: WfEdge[] = [];
  const rawEdges = Array.isArray(r.edges) ? r.edges : [];
  if (rawEdges.length > MAX_EDGES) errors.push(`a workflow has at most ${MAX_EDGES} edges`);
  for (const e of rawEdges.slice(0, MAX_EDGES)) {
    const from = str(e?.from) ?? "", to = str(e?.to) ?? "";
    if (!ids.has(from) || !ids.has(to)) { errors.push(`edge ${line(from, 32)} -> ${line(to, 32)}: both ends must be node ids`); continue; }
    if (from === to) { errors.push(`edge ${from} -> ${to}: a node cannot feed itself`); continue; }
    if (edges.some((x) => x.from === from && x.to === to)) continue;
    if (nodes.find((n) => n.id === to)?.type === "trigger") { errors.push(`edge ${from} -> ${to}: nothing can feed the trigger`); continue; }
    const ed: WfEdge = { from, to };
    const fromType = nodes.find((n) => n.id === from)?.type;
    if (e.when !== undefined) {
      const w = String(e.when);
      if (fromType !== "if") errors.push(`edge ${from} -> ${to}: only an "if" node's edges carry when`);
      else if (w !== "true" && w !== "false") errors.push(`edge ${from} -> ${to}: when must be "true" or "false"`);
      else ed.when = w;
    } else if (fromType === "if") errors.push(`edge ${from} -> ${to}: an "if" node's edges need when: "true" or "false"`);
    edges.push(ed);
  }
  const wf: WorkflowDef = { name, trigger, nodes, edges, ...(str(r.description) ? { description: line(r.description, 400) } : {}) };
  if (!errors.length) {
    const o = order(wf);
    if (!o.ok) errors.push(o.error);
    else {
      const reach = reachable(wf);
      for (const n of nodes) if (!reach.has(n.id)) errors.push(`node ${n.id} is not connected to the trigger`);
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, workflow: wf };
}

/** The run order: Kahn's algorithm, ties broken by the order nodes were listed. */
export function order(wf: WorkflowDef): { ok: true; ids: string[] } | { ok: false; error: string } {
  const indeg = new Map(wf.nodes.map((n) => [n.id, 0]));
  for (const e of wf.edges) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  const pos = new Map(wf.nodes.map((n, i) => [n.id, i]));
  const ready = wf.nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const out: string[] = [];
  while (ready.length) {
    ready.sort((a, b) => pos.get(a)! - pos.get(b)!);
    const id = ready.shift()!;
    out.push(id);
    for (const e of wf.edges) if (e.from === id) { const d = indeg.get(e.to)! - 1; indeg.set(e.to, d); if (d === 0) ready.push(e.to); }
  }
  if (out.length !== wf.nodes.length) return { ok: false, error: `the graph has a cycle (around ${wf.nodes.filter((n) => !out.includes(n.id)).map((n) => n.id).slice(0, 4).join(", ")})` };
  return { ok: true, ids: out };
}

function reachable(wf: WorkflowDef): Set<string> {
  const t = wf.nodes.find((n) => n.type === "trigger");
  const seen = new Set<string>(t ? [t.id] : []);
  const stack = t ? [t.id] : [];
  while (stack.length) { const id = stack.pop()!; for (const e of wf.edges) if (e.from === id && !seen.has(e.to)) { seen.add(e.to); stack.push(e.to); } }
  return seen;
}

/** What one node does to the world. Unknown MIND app actions that are not reads count as writes to the user's own MIND. */
export function effectOf(n: WfNode): Effect {
  if (n.type === "trigger" || n.type === "set" || n.type === "if" || n.type === "text" || n.type === "filter" || n.type === "wait") return "none";
  if (n.type === "mind_query") return "read";
  if (n.type === "mind_remember") return "write";
  if (n.type === "http_request") {
    const m = String(n.params.method ?? "GET").toUpperCase();
    return m === "GET" || m === "HEAD" ? "read" : m === "DELETE" ? "delete" : "send";
  }
  const app = MIND_APPS[n.type];
  if (app) {
    const action = String(n.params.action ?? "").trim().toLowerCase();
    if (app.effects[action]) return app.effects[action];
    if (app.reads.includes(action)) return "read";
    return "write";
  }
  return "write";
}

export const isSensitive = (n: WfNode): boolean => SENSITIVE_EFFECTS.has(effectOf(n));
export function sensitiveNodes(wf: WorkflowDef): { id: string; type: string; effect: Effect; label: string }[] {
  return wf.nodes.filter(isSensitive).map((n) => ({ id: n.id, type: n.type, effect: effectOf(n), label: n.name ?? n.id }));
}

/** A fingerprint of everything the user approved: each sensitive node's id, type and full params, plus every edge into one (so rewiring
 *  what feeds a send also needs a fresh yes). Empty string when the workflow has no sensitive node (nothing to approve). */
export function approvalHash(wf: WorkflowDef): string {
  const sens = wf.nodes.filter(isSensitive).sort((a, b) => a.id.localeCompare(b.id));
  if (!sens.length) return "";
  const ids = new Set(sens.map((n) => n.id));
  const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v);
  const body = JSON.stringify({ n: sens.map((n) => ({ id: n.id, type: n.type, params: canon(n.params) })), e: wf.edges.filter((e) => ids.has(e.to)).map((e) => `${e.from}>${e.to}:${e.when ?? ""}`).sort() });
  return createHash("sha256").update(body).digest("hex").slice(0, 32);
}

/** Layered left-to-right layout for nodes without a saved position (the Workspace canvas). */
export function layout(wf: WorkflowDef, w = 200, gapX = 70, gapY = 40, h = 64): WfNode[] {
  const o = order(wf);
  const depth = new Map<string, number>();
  for (const id of o.ok ? o.ids : wf.nodes.map((n) => n.id)) {
    const ins = wf.edges.filter((e) => e.to === id).map((e) => (depth.get(e.from) ?? 0) + 1);
    depth.set(id, ins.length ? Math.max(...ins) : 0);
  }
  const rows = new Map<number, number>();
  return wf.nodes.map((n) => {
    if (Number.isFinite(n.x) && Number.isFinite(n.y)) return n;
    const d = depth.get(n.id) ?? 0;
    const r = rows.get(d) ?? 0;
    rows.set(d, r + 1);
    return { ...n, x: d * (w + gapX), y: r * (h + gapY) };
  });
}

/** A mermaid flowchart of the graph, for chat replies. */
export function mermaid(wf: WorkflowDef): string {
  const esc = (s: string) => s.replace(/["[\]{}()<>|]/g, " ").slice(0, 40);
  const lines = ["flowchart LR"];
  for (const n of wf.nodes) lines.push(`  ${n.id}["${esc(n.name ?? n.id)} · ${n.type}${isSensitive(n) ? " ⚠" : ""}"]`);
  for (const e of wf.edges) lines.push(`  ${e.from} -->${e.when ? `|${e.when}|` : ""} ${e.to}`);
  return lines.join("\n");
}
