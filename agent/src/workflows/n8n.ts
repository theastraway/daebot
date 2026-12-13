// Import from n8n: an n8n workflow export (the JSON n8n copies or downloads) turned into a Daebot workflow (model.ts), for the node types
// Daebot has. Pure: nothing is saved here, the Workspace shows the result first and the user saves it.
//
// Mapped: Manual / Schedule (interval or cron) / Cron / Webhook triggers, HTTP Request, IF, Filter, Set / Edit Fields, Wait, No-op.
// Expressions: {{ $json.x }} becomes the feeding step's field, {{ $('Node').item.json.x }} / $node["Node"].json.x that step's field, and
// {{ $now }} becomes {{now}}. Anything else (Code, Slack, Gmail, AI nodes, credentials, loops ...) is listed plainly as not imported and
// kept as a "text" placeholder step with the same name, so the graph keeps its shape and the user sees where work is left.
import { parseWorkflow, type Trigger, type WfEdge, type WfNode, type WorkflowDef } from "./model.ts";

export interface ImportResult {
  ok: boolean;
  workflow?: WorkflowDef;
  /** Steps that could not be carried over, in plain words. */
  unsupported: { name: string; type: string; why: string }[];
  /** Things that were carried over but changed (an expression we could not translate, a dropped option). */
  notes: string[];
  errors?: string[];
}

interface N8nNode { name?: string; type?: string; parameters?: Record<string, any>; position?: [number, number]; disabled?: boolean }

const short = (t: string): string => String(t || "").replace(/^(n8n-nodes-base|@n8n\/n8n-nodes-langchain)\./, "");
const slug = (s: string, max = 32): string => {
  let x = String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!/^[a-z]/.test(x)) x = `n_${x}`;
  return x.slice(0, max).replace(/_+$/, "") || "node";
};
const TRIGGERS = new Set(["manualTrigger", "scheduleTrigger", "cron", "webhook", "start", "formTrigger", "executeWorkflowTrigger", "interval"]);

/** n8n Schedule Trigger rules / Cron node to a 5-field cron. Undefined when it cannot be expressed. */
export function scheduleCron(type: string, p: Record<string, any>): string | undefined {
  if (type === "interval") {
    const v = Number(p?.interval ?? 1), unit = String(p?.unit ?? "seconds");
    if (unit === "minutes" && v >= 1 && v < 60 && 60 % v === 0) return `*/${v} * * * *`;
    if (unit === "hours" && v >= 1 && v < 24 && 24 % v === 0) return `0 */${v} * * *`;
    return undefined;
  }
  if (type === "cron") {
    const item = p?.triggerTimes?.item?.[0];
    if (!item) return undefined;
    const h = Number(item.hour ?? 0), m = Number(item.minute ?? 0);
    if (item.mode === "everyHour") return `${m} * * * *`;
    if (item.mode === "everyDay") return `${m} ${h} * * *`;
    if (item.mode === "everyWeek") return `${m} ${h} * * ${Number(item.weekday ?? 1)}`;
    if (item.mode === "custom" && typeof item.cronExpression === "string") return fiveFields(item.cronExpression);
    return undefined;
  }
  const r = p?.rule?.interval?.[0];
  if (!r) return undefined;
  const field = String(r.field ?? "days");
  const m = Number(r.triggerAtMinute ?? 0), h = Number(r.triggerAtHour ?? 0);
  if (field === "cronExpression" && typeof r.expression === "string") return fiveFields(r.expression);
  if (field === "minutes") { const n = Number(r.minutesInterval ?? 5); return n >= 1 && n < 60 ? `*/${n} * * * *` : undefined; }
  if (field === "hours") { const n = Number(r.hoursInterval ?? 1); return n === 1 ? `${m} * * * *` : n > 1 && n < 24 ? `${m} */${n} * * *` : undefined; }
  if (field === "days") { const n = Number(r.daysInterval ?? 1); return n === 1 ? `${m} ${h} * * *` : `${m} ${h} */${n} * *`; }
  if (field === "weeks") { const days = Array.isArray(r.triggerAtDay) && r.triggerAtDay.length ? r.triggerAtDay.map(Number).join(",") : "1"; return `${m} ${h} * * ${days}`; }
  if (field === "months") return `${m} ${h} ${Number(r.triggerAtDayOfMonth ?? 1)} * *`;
  return undefined;
}
/** A 6-field (seconds) cron to 5 fields. */
function fiveFields(expr: string): string | undefined {
  const f = expr.trim().split(/\s+/);
  if (f.length === 6) return f.slice(1).join(" ");
  return f.length === 5 ? f.join(" ") : undefined;
}

/** One n8n expression string ("={{ $json.title }} at {{ $now }}") in Daebot's template syntax, or undefined when it has code we cannot map. */
export function expr(v: unknown, prev: string | undefined, ids: Map<string, string>): { value: unknown; lossy: boolean } {
  if (typeof v !== "string") return { value: v, lossy: false };
  if (!v.startsWith("=")) return { value: v, lossy: false };
  let lossy = false;
  const out = v.slice(1).replace(/\{\{\s*([\s\S]*?)\s*\}\}/g, (_m, inner: string) => {
    const s = inner.trim();
    let m: RegExpExecArray | null;
    if (/^\$now(\.toISO\(\))?$/.test(s) || s === "$today") return "{{now}}";
    if ((m = /^\$json((?:\.[A-Za-z0-9_]+|\[["'][^"']+["']\])*)$/.exec(s))) return prev ? `{{${prev}${path(m[1])}}}` : (lossy = true, `{{${s}}}`);
    if ((m = /^\$\(["']([^"']+)["']\)\.(?:item|first\(\)|last\(\))\.json((?:\.[A-Za-z0-9_]+|\[["'][^"']+["']\])*)$/.exec(s)) || (m = /^\$node\[["']([^"']+)["']\]\.json((?:\.[A-Za-z0-9_]+|\[["'][^"']+["']\])*)$/.exec(s))) {
      const id = ids.get(m[1]);
      return id ? `{{${id}${path(m[2])}}}` : (lossy = true, `{{${s}}}`);
    }
    lossy = true;
    return `{{${s}}}`;
  });
  return { value: out, lossy };
}
const path = (p: string): string => p.replace(/\[["']([^"']+)["']\]/g, ".$1");
const deep = (v: unknown, f: (s: unknown) => unknown): unknown => (Array.isArray(v) ? v.map((x) => deep(x, f)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x, f)])) : f(v));

const IF_OPS: Record<string, string> = { equals: "equals", equal: "equals", notEquals: "not_equals", notEqual: "not_equals", contains: "contains", notContains: "not_contains", larger: "gt", gt: "gt", smaller: "lt", lt: "lt", isEmpty: "empty", empty: "empty", isNotEmpty: "not_empty", notEmpty: "not_empty", exists: "not_empty", notExists: "empty" };

/** The first condition of an n8n IF / Filter node (v1 conditions.string|number|boolean[], v2 conditions.conditions[]). */
function firstCondition(p: Record<string, any>): { left: unknown; op: string; right: unknown; more: boolean } | undefined {
  const c = p?.conditions;
  if (!c) return undefined;
  if (Array.isArray(c.conditions) && c.conditions.length) {
    const x = c.conditions[0];
    const op = IF_OPS[String(x?.operator?.operation ?? "equals")] ?? "equals";
    return { left: x.leftValue, op, right: x.rightValue, more: c.conditions.length > 1 };
  }
  for (const k of ["string", "number", "boolean", "dateTime"]) {
    if (Array.isArray(c[k]) && c[k].length) {
      const x = c[k][0];
      return { left: x.value1, op: IF_OPS[String(x.operation ?? "equal")] ?? "equals", right: x.value2, more: c[k].length > 1 || Object.keys(c).length > 1 };
    }
  }
  return undefined;
}

/** Converts an n8n export (one workflow object, or {nodes, connections}). */
export function fromN8n(raw: unknown, name?: string): ImportResult {
  const res: ImportResult = { ok: false, unsupported: [], notes: [] };
  let j = raw as any;
  if (typeof raw === "string") { try { j = JSON.parse(raw); } catch { return { ...res, errors: ["That is not JSON. In n8n: open the workflow, select all, copy, and paste it here (or download it and paste the file)."] }; } }
  if (Array.isArray(j)) j = j[0];
  if (j && Array.isArray(j.data)) j = j.data[0];
  if (!j || !Array.isArray(j.nodes) || typeof j.connections !== "object") return { ...res, errors: ["This does not look like an n8n workflow (it needs nodes and connections)."] };
  const all: N8nNode[] = j.nodes.filter((n: N8nNode) => n && typeof n.name === "string" && typeof n.type === "string");
  const nodes = all.filter((n) => !n.disabled && !short(n.type!).startsWith("stickyNote"));
  const ids = new Map<string, string>();
  const taken = new Set<string>(["creds", "now", "today", "trigger"]);
  for (const n of nodes) { let id = slug(n.name!); for (let i = 2; taken.has(id); i++) id = `${slug(n.name!, 28)}_${i}`; taken.add(id); ids.set(n.name!, id); }

  // The one trigger. Several (or none) n8n triggers: the first is kept, a manual trigger otherwise.
  const trig = nodes.filter((n) => TRIGGERS.has(short(n.type!)) || /Trigger$/.test(short(n.type!)));
  let trigger: Trigger = { type: "manual" };
  let trigId = "start";
  if (trig.length) {
    const t = trig[0], ty = short(t.type!);
    trigId = ids.get(t.name!)!;
    if (ty === "webhook") trigger = { type: "webhook" };
    else if (ty === "scheduleTrigger" || ty === "cron" || ty === "interval") {
      const cron = scheduleCron(ty, t.parameters ?? {});
      if (cron) trigger = { type: "schedule", cron, tz: typeof j.settings?.timezone === "string" && j.settings.timezone ? j.settings.timezone : "America/New_York" };
      else res.notes.push(`"${t.name}": this schedule could not be read; the workflow runs by hand until you set a schedule.`);
    } else if (ty !== "manualTrigger" && ty !== "start") {
      res.unsupported.push({ name: t.name!, type: ty, why: "this trigger has no Daebot equivalent; the workflow runs by hand instead (or give it a webhook)" });
    }
    for (const extra of trig.slice(1)) res.unsupported.push({ name: extra.name!, type: short(extra.type!), why: "a Daebot workflow has one trigger; the first one was kept" });
  } else taken.add("start");

  // Edges from n8n connections (main outputs; output 0/1 of an IF are true/false).
  const edges: WfEdge[] = [];
  const inMain = (to: string) => nodes.some((n) => n.name === to);
  for (const [from, outs] of Object.entries(j.connections as Record<string, any>)) {
    if (!ids.has(from)) continue;
    const mains: any[] = Array.isArray(outs?.main) ? outs.main : [];
    mains.forEach((branch, idx) => {
      for (const c of Array.isArray(branch) ? branch : []) {
        if (!c || typeof c.node !== "string" || !inMain(c.node) || !ids.has(c.node)) continue;
        const e: WfEdge = { from: ids.get(from)!, to: ids.get(c.node)! };
        const fromType = short(nodes.find((n) => n.name === from)!.type!);
        if (fromType === "if") e.when = idx === 0 ? "true" : "false";
        if (fromType === "filter" && idx > 0) continue; // a Filter's "discarded" output
        edges.push(e);
      }
    });
  }
  const prevOf = (id: string): string | undefined => edges.find((e) => e.to === id)?.from;

  const out: WfNode[] = [];
  const minX = Math.min(...nodes.map((n) => n.position?.[0] ?? 0)), minY = Math.min(...nodes.map((n) => n.position?.[1] ?? 0));
  const place = (n: N8nNode) => (Array.isArray(n.position) ? { x: Math.round((n.position[0] - minX) * 0.9), y: Math.round((n.position[1] - minY) * 0.9) } : {});
  if (!trig.length) out.push({ id: "start", type: "trigger", name: "Start", params: {} });
  for (const n of nodes) {
    const id = ids.get(n.name!)!, ty = short(n.type!), p = n.parameters ?? {};
    const prev = prevOf(id);
    const tr = (v: unknown) => { const r = expr(v, prev === trigId ? trigId : prev, ids); if (r.lossy) res.notes.push(`"${n.name}": an expression uses n8n code Daebot cannot run (${String(v).slice(0, 80)}); check it.`); return r.value; };
    const base = { id, name: n.name!.slice(0, 60), ...place(n) };
    if (id === trigId) { out.push({ ...base, type: "trigger", params: {} }); continue; }
    if (TRIGGERS.has(ty) || /Trigger$/.test(ty)) continue; // extra triggers (already listed)
    if (ty === "httpRequest") {
      const method = String(p.method ?? p.requestMethod ?? "GET").toUpperCase();
      const params: Record<string, unknown> = { url: tr(p.url ?? ""), method };
      const hdrs = p.headerParameters?.parameters ?? p.headerParametersUi?.parameter;
      if (Array.isArray(hdrs) && hdrs.length) params.headers = Object.fromEntries(hdrs.filter((h: any) => h?.name).map((h: any) => [String(h.name), tr(h.value ?? "")]));
      if (p.authentication && p.authentication !== "none") res.notes.push(`"${n.name}": it used an n8n credential. Add the key in Workflows > Credentials and put {{creds.<name>}} in its headers.`);
      const bodyParams = p.bodyParameters?.parameters;
      if (Array.isArray(bodyParams) && bodyParams.length) params.body = Object.fromEntries(bodyParams.filter((b: any) => b?.name).map((b: any) => [String(b.name), tr(b.value ?? "")]));
      else if (typeof p.jsonBody === "string" && p.jsonBody.trim()) { try { params.body = JSON.parse(p.jsonBody.replace(/^=/, "")); } catch { params.body = tr(p.jsonBody); } }
      else if (typeof p.body === "string" && p.body) params.body = tr(p.body);
      if (typeof params.url === "string" && !/^https:\/\//i.test(params.url) && !params.url.startsWith("{{")) res.notes.push(`"${n.name}": Daebot only calls https:// addresses; fix the URL ${String(params.url).slice(0, 80)}.`);
      out.push({ ...base, type: "http_request", params });
      continue;
    }
    if (ty === "if" || ty === "filter") {
      const c = firstCondition(p);
      if (!c) { res.unsupported.push({ name: n.name!, type: ty, why: "its condition could not be read" }); out.push({ ...base, type: "text", params: { template: `Was the n8n ${ty} "${n.name}"; set its condition again.` } }); continue; }
      if (c.more) res.notes.push(`"${n.name}": only its first condition was carried over.`);
      if (ty === "if") out.push({ ...base, type: "if", params: { left: tr(c.left), op: c.op, right: tr(c.right ?? "") } });
      else {
        res.notes.push(`"${n.name}": an n8n Filter works on items; here it is a yes/no check, so the steps after it run only when the condition holds.`);
        out.push({ ...base, type: "if", params: { left: tr(c.left), op: c.op, right: tr(c.right ?? "") } });
        for (const e of edges) if (e.from === id) e.when = "true";
      }
      continue;
    }
    if (ty === "set") {
      const fields: Record<string, unknown> = {};
      const asg = p.assignments?.assignments;
      if (Array.isArray(asg)) for (const a of asg) if (a?.name) fields[String(a.name)] = tr(a.value ?? "");
      for (const k of ["string", "number", "boolean"]) for (const v of p.values?.[k] ?? []) if (v?.name) fields[String(v.name)] = tr(v.value ?? "");
      out.push({ ...base, type: "set", params: { fields } });
      continue;
    }
    if (ty === "wait") {
      const s = Number(p.amount ?? p.value ?? 5) * (String(p.unit ?? "seconds") === "minutes" ? 60 : 1);
      if (s > 30 || p.resume && p.resume !== "timeInterval") res.notes.push(`"${n.name}": Daebot waits at most 30 seconds inside a run; it now waits ${Math.min(30, Math.max(1, s || 1))}.`);
      out.push({ ...base, type: "wait", params: { seconds: Math.min(30, Math.max(1, Math.round(s) || 1)) } });
      continue;
    }
    if (ty === "noOp") { out.push({ ...base, type: "text", params: { template: "" + (n.name ?? "") } }); continue; }
    const why = ty === "code" || ty === "function" || ty === "functionItem" ? "Daebot does not run custom code in workflows"
      : /openAi|lmChat|agent|chain|langchain/i.test(n.type!) ? "AI steps become a MIND: ask step in Daebot; set its question"
      : ty === "gmail" || ty === "emailSend" || ty === "microsoftOutlook" ? "use a MIND: email step (your connected mailbox)"
      : ty === "googleCalendar" ? "use a MIND: LIFE step with action calendar (your calendars sync into MIND)"
      : ty === "splitInBatches" || ty === "itemLists" || ty === "merge" || ty === "loop" ? "Daebot workflows do not loop over items"
      : "Daebot has no step for this app yet";
    res.unsupported.push({ name: n.name!, type: ty, why });
    out.push({ ...base, type: "text", params: { template: `Not imported: n8n step "${n.name}" (${ty}). ${why}.` } });
  }
  if (!trig.length) for (const n of out) if (n.id !== "start" && !edges.some((e) => e.to === n.id)) edges.push({ from: "start", to: n.id });
  // Steps nothing reaches from the trigger (n8n allows islands): hang them off the trigger so the graph is valid; say so.
  const reach = new Set<string>([trigId]);
  for (let changed = true; changed;) { changed = false; for (const e of edges) if (reach.has(e.from) && !reach.has(e.to)) { reach.add(e.to); changed = true; } }
  for (const n of out) if (!reach.has(n.id) && n.type !== "trigger") { edges.push({ from: trigId, to: n.id }); res.notes.push(`"${n.name ?? n.id}" was not connected to the trigger; it now runs right after it.`); }

  if (!out.some((n) => n.type !== "trigger")) return { ...res, errors: ["This n8n workflow has no steps after its trigger, so there is nothing to import."] };
  const wfName = slug(name || j.name || "imported", 48).replace(/_/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "imported-workflow";
  const def = { name: /^[a-z0-9]/.test(wfName) ? wfName : `n8n-${wfName}`.slice(0, 48), description: `Imported from n8n${j.name ? ` ("${String(j.name).slice(0, 120)}")` : ""}.`, trigger, nodes: out, edges };
  const p = parseWorkflow(def);
  if (!p.ok) return { ...res, errors: p.errors };
  return { ...res, ok: true, workflow: p.workflow, notes: [...new Set(res.notes)] };
}
