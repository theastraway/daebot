import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { toBoardItem } from "../../src/autopilot/core.ts";
import type { BoardItem, BotLite } from "../../src/autopilot/core.ts";
import { kpiCited, kpiEnabled, measuredBlock, snapshotDoc, takeSnapshot } from "../../src/autopilot/kpi.ts";

const BOTS: BotLite[] = [
  { id: "b_000000000001", slug: "hh-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_000000000002", slug: "hh-cmo", name: "CMO", purpose: "Marketing and brand" },
  { id: "b_000000000003", slug: "hh-cfo", name: "CFO", purpose: "Finance and pricing" },
  { id: "b_000000000004", slug: "hh-cto", name: "CTO", purpose: "Technology" },
];
const T0 = Date.parse("2026-11-29T13:00:30Z"); // 08:00 New York
const iso = (msAgo: number) => new Date(T0 - msAgo).toISOString();
const DAY = 24 * 60 * 60_000;

/** Company MIND rows the KPI sources read (outside the autopilot board). */
const WORKSPACE_TODOS = [
  { todo_id: "w1", status: "open", due_date: iso(2 * DAY) },          // overdue
  { todo_id: "w2", status: "open", due_date: new Date(T0 + 3 * DAY).toISOString() },
  { todo_id: "w3", status: "blocked" },
  { todo_id: "w4", status: "in_progress" },
  { todo_id: "w5", status: "done", completed_at: iso(2 * DAY) },        // this week
  { todo_id: "w6", status: "done", completed_at: iso(20 * DAY) },       // older
];
const LIFE = [{ item_id: "l1", item_type: "project", is_completed: false, status: "thought" }, { item_id: "l2", item_type: "project", is_completed: true, status: "done" }];
const ENTRIES = [{ entry_id: "e1", kind: "agent", created_at: iso(DAY) }, { entry_id: "e2", kind: "agent", created_at: iso(3 * DAY) }, { entry_id: "e3", kind: "agent", created_at: iso(30 * DAY) }];
const DOCS = [
  { id: "d1", title: "Pricing", created_at: iso(DAY), tags: ["autopilot", "deliverable", "hh-cfo"] },
  { id: "d2", title: "Held draft X", created_at: iso(DAY), tags: ["autopilot", "held-draft"] },
  { id: "d3", title: "Old", created_at: iso(40 * DAY), tags: ["autopilot", "deliverable"] },
];

/** Same shape as cycle.test.ts's fake, plus the read routes the KPI step uses. `fail` makes those routes throw. */
function fakeMind(o: { fail?: Set<string> } = {}) {
  const todos = new Map<string, Record<string, any>>();
  const docs = new Map<string, { title: string; content: string; tags: string[] }>();
  const entries: { title: string; content: string }[] = [];
  const projects: Record<string, any>[] = [];
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, unknown>): Promise<unknown> {
    calls.push({ tool, args });
    const a = String(args.action ?? "");
    const kpiRoute = (tool === "todos" && a === "list" && args.workspace_id) ? "todos:workspace"
      : tool === "life" ? "life" : (tool === "remember" && a === "list") ? "entries" : (tool === "documents" && a === "list" && args.page_size === 100 && !o.fail?.has("documents-all")) ? "documents" : "";
    if (kpiRoute && o.fail?.has(kpiRoute)) throw new Error(`HTTP 500 from ${kpiRoute}`);
    if (o.fail?.has("everything") && kpiRoute) throw new Error("MIND is down");
    if (kpiRoute === "todos:workspace") return { todos: WORKSPACE_TODOS, total: WORKSPACE_TODOS.length };
    if (kpiRoute === "life") return { items: LIFE };
    if (kpiRoute === "entries") return { entries: ENTRIES, total: ENTRIES.length };
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co", name: "Co" }] };
    if (tool === "projects" && a === "list") return { projects };
    if (tool === "projects" && a === "create") { const p = { project_id: id(), title: args.title }; projects.push(p); return { item_id: p.project_id, title: p.title }; }
    if (tool === "documents" && a === "list") return { documents: [...DOCS, ...[...docs].map(([k, v]) => ({ id: k, title: v.title, tags: v.tags, created_at: new Date(T0).toISOString() }))] };
    if (tool === "documents" && a === "get") { const d = docs.get(String(args.doc_id)); if (!d) throw new Error("404"); return { id: args.doc_id, content: d.content }; }
    if (tool === "remember") {
      if (args.type === "document") { const k = id(); docs.set(k, { title: String(args.title), content: String(args.content), tags: (args.tags as string[]) ?? [] }); return { id: k }; }
      entries.push({ title: String(args.title), content: String(args.content) }); return { id: id() };
    }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      switch (a) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: "open", spec: args.spec ?? {}, created_at: new Date(T0 + n).toISOString(), updated_at: new Date(T0).toISOString() }); return { todo_id: k }; }
        case "update": if (!t) throw new Error("404"); for (const f of ["status", "spec", "notes"]) if (args[f] !== undefined) t[f] = args[f]; return t;
        case "start": t!.status = "in_progress"; return t;
        case "complete": t!.status = "done"; return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`fake MIND: no route ${tool} ${a}`);
  }
  return { mind, todos, docs, entries, projects, calls };
}

const PLAN = (n: number) => JSON.stringify([
  { title: "Clear the three blocked launch to-dos", description: "KPI: Blocked to-dos = 1 -> 0\nUnblock them.", done: "Each blocked to-do has a next step", role: "coo", value: 5, effort: 2, priority: "high" },
  { title: "Draft the membership pricing comparison", description: "KPI: Autopilot deliverables filed in the last 7 days = 1 -> 2\nCompare 5 competitors", done: "A table in MIND", role: "cfo", value: 5, effort: 2, priority: "high" },
  { title: "Write the launch content calendar", description: "KPI: Open work on the autopilot board = 0 -> 1\n30 days", done: "Calendar doc", role: "cmo", value: 4, effort: 2 },
  { title: "Audit the site checkout copy", description: "Read it", done: "List of fixes", role: "cto", value: 3, effort: 3 },
].slice(0, n));
const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Mission\nSell memberships.\n## Weekly KPIs\n| KPI | current | target |\n" + "detail ".repeat(40);

function rig(o: { kpi?: boolean; fail?: Set<string>; turn?: (botId: string, thread: string, text: string) => TurnOut | Promise<TurnOut> } = {}) {
  const m = fakeMind({ fail: o.fail });
  const dir = mkdtempSync(join(tmpdir(), "autopilot-kpi-"));
  const turns: { botId: string; thread: string; text: string }[] = [];
  let clock = T0;
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store: new AutopilotStore(dir, "u_co"), mind: m.mind, bots: () => BOTS, now: () => clock, kpi: o.kpi ?? true,
    async turn(botId, thread, text) {
      turns.push({ botId, thread, text });
      if (o.turn) return o.turn(botId, thread, text);
      if (thread === "Autopilot: company goals") return { ok: true, finalText: "Here it is:\n" + GOALS, threadId: "rt_g" };
      if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n" + PLAN(4) + "\n```", threadId: "rt_p" };
      return { ok: true, finalText: "# Deliverable\n" + "Real content line. ".repeat(30) + "\nRESULT: done\nSUMMARY: Finished it", threadId: "rt_x" };
    },
  };
  return { m, deps, turns, dir, setClock: (t: number) => { clock = t; } };
}

// ------------------------------------------------------------------ the snapshot builder
const board: BoardItem[] = [
  { todo_id: "b1", title: "Do a thing", status: "open", spec: { autopilot: { kind: "work" } } },
  { todo_id: "b2", title: "Approval needed: send it", status: "blocked", spec: { autopilot: { kind: "approval" } } },
  { todo_id: "b3", title: "Approval needed: decided", status: "blocked", spec: { autopilot: { kind: "approval", decided: "approved" } } },
].map(toBoardItem).filter((x): x is BoardItem => !!x);

test("snapshot, full: every source answers and every KPI carries value, source and fetched-at", async () => {
  const m = fakeMind();
  const s = await takeSnapshot({ company: "Co", now: T0, mind: m.mind, workspaceId: "ws_personal_Co", board, lastCycle: { key: "cycle:2026-11-29T07", status: "done", startedAt: T0 - 3600_000, summary: "delegated 3" } });
  const v = Object.fromEntries(s.kpis.map((k) => [k.key, k.value]));
  assert.equal(v.open_todos, 4);
  assert.equal(v.blocked_todos, 1);
  assert.equal(v.overdue_todos, 1);
  assert.equal(v.done_7d, 1);
  assert.equal(v.board_open_work, 1);
  assert.equal(v.approvals_waiting, 1, "a decided approval no longer waits on the owner");
  assert.equal(v.life_projects_open, 1);
  assert.equal(v.agent_entries_7d, 2);
  assert.equal(v.deliverables_7d, 1);
  assert.equal(v.held_drafts_7d, 1);
  assert.match(String(v.last_cycle), /2026-11-29T07 done: delegated 3/);
  // the cost is never recorded: UNKNOWN with the reason, not a guess
  const cost = s.kpis.find((k) => k.key === "last_cycle_cost")!;
  assert.equal(cost.value, null);
  assert.match(cost.unknown!, /does not record a per-cycle cost/);
  for (const k of s.kpis) { assert.ok(k.source); assert.ok(Date.parse(k.fetchedAt)); }
  assert.equal(s.measured + s.unknown, s.kpis.length);
  assert.equal(s.unknown, 1);
  // read-only: no write route was called
  assert.ok(m.calls.every((c) => ["list", ""].includes(String(c.args.action ?? ""))), JSON.stringify(m.calls.map((c) => `${c.tool}:${c.args.action}`)));
});

test("snapshot, partial: a failing source makes only its own KPIs UNKNOWN, with the reason", async () => {
  const m = fakeMind({ fail: new Set(["life", "todos:workspace"]) });
  const s = await takeSnapshot({ company: "Co", now: T0, mind: m.mind, workspaceId: "ws_personal_Co", board });
  const by = Object.fromEntries(s.kpis.map((k) => [k.key, k]));
  assert.equal(by.open_todos.value, null);
  assert.match(by.open_todos.unknown!, /HTTP 500/);
  assert.equal(by.life_projects_open.value, null);
  assert.equal(by.board_open_work.value, 1);
  assert.equal(by.deliverables_7d.value, 1);
  assert.equal(by.last_cycle.value, null);
  assert.match(by.last_cycle.unknown!, /no earlier cycle/);
});

test("snapshot, all UNKNOWN: nothing readable still gives a complete snapshot (no throw), and a slow source times out", async () => {
  const s = await takeSnapshot({ company: "Co", now: T0, mind: async () => { throw new Error("MIND is down"); } });
  assert.equal(s.measured, 0);
  assert.ok(s.kpis.length >= 10);
  assert.ok(s.kpis.every((k) => k.value === null && k.unknown));
  const slow = await takeSnapshot({ company: "Co", now: T0, workspaceId: "ws", board: [], sourceMs: 20, mind: () => new Promise(() => {}) });
  assert.match(slow.kpis.find((k) => k.key === "open_todos")!.unknown!, /no answer within/);
  // with no due dates the overdue count is UNKNOWN, not zero
  const nodue = await takeSnapshot({ company: "Co", now: T0, workspaceId: "ws", mind: async (tool, a) => (tool === "todos" && a.workspace_id ? { todos: [{ status: "open" }] } : { items: [], entries: [], documents: [] }) });
  assert.match(nodue.kpis.find((k) => k.key === "overdue_todos")!.unknown!, /none of the 1 open to-dos has a due date/);
});

test("the measured block, the snapshot document and the flag", () => {
  const s = { company: "Co", at: new Date(T0).toISOString(), measured: 1, unknown: 1, kpis: [
    { key: "a", label: "Open to-dos", value: 4, source: "company MIND to-dos", fetchedAt: new Date(T0).toISOString() },
    { key: "b", label: "Last cycle model cost", value: null, unknown: "not recorded", source: "ledger", fetchedAt: new Date(T0).toISOString() },
  ] };
  const b = measuredBlock(s, "doc-1");
  assert.match(b, /^Measured now \(read-only KPI snapshot doc-1/);
  assert.match(b, /- Open to-dos: 4/);
  assert.match(b, /- Last cycle model cost: UNKNOWN \(not recorded\)/);
  const d = snapshotDoc(s, "cycle:2026-11-29T08");
  assert.match(d, /^# KPI snapshot - Co/);
  assert.match(d, /\| Open to-dos \| 4 \| company MIND to-dos \|/);
  assert.match(d, /UNKNOWN means/);
  assert.equal(kpiCited("KPI: Blocked to-dos = 3 -> 0\nmore"), "Blocked to-dos = 3 -> 0");
  assert.equal(kpiEnabled({}), true, "on by default");
  assert.equal(kpiEnabled({ AUTOPILOT_KPI: "1" }), true);
  for (const off of ["0", "false", "off", "no", " OFF "]) assert.equal(kpiEnabled({ AUTOPILOT_KPI: off }), false, off);
});

// ------------------------------------------------------------------ the cycle
test("a cycle takes the snapshot after the goals and before planning, files it, and plans from the measured block", async () => {
  const r = rig();
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep.skipped, undefined);
  assert.ok(rep.kpiDocId, "the KPI snapshot document id is in the report");
  const doc = r.m.docs.get(rep.kpiDocId!)!;
  assert.match(doc.title, /^KPI snapshot Co 2026-11-29 08:00$/);
  assert.deepEqual(doc.tags, ["autopilot", "kpi"]);
  assert.match(doc.content, /\| Open to-dos \| 4 \|/);
  assert.equal(r.deps.store.data.kpiDocId, rep.kpiDocId, "goalsDocId-style state");
  assert.ok((rep.kpiMeasured ?? 0) >= 9);
  // order: the goals turn, then the snapshot reads, then the planning turn carries the measured block
  const goalsAt = r.turns.findIndex((t) => t.thread === "Autopilot: company goals");
  const plan = r.turns.find((t) => t.thread === "Autopilot: planning")!;
  assert.ok(goalsAt >= 0 && r.turns.indexOf(plan) > goalsAt);
  assert.match(plan.text, /Measured now \(read-only KPI snapshot/);
  assert.match(plan.text, /- Open to-dos: 4/);
  assert.match(plan.text, /Start each description with "KPI: /);
  const kpiSave = r.m.calls.findIndex((c) => c.tool === "remember" && String(c.args.title).startsWith("KPI snapshot"));
  const goalsSave = r.m.calls.findIndex((c) => c.tool === "remember" && c.args.title === "Company goals");
  const firstCreate = r.m.calls.findIndex((c) => c.tool === "todos" && c.args.action === "create");
  assert.ok(goalsSave < kpiSave && kpiSave < firstCreate, "goals, then the snapshot, then the board top-up");
  // the plan and the cycle log show which measured KPI each item moves
  assert.ok(rep.kpiPlan!.some((x) => /Clear the three blocked launch to-dos \[KPI: Blocked to-dos = 1 -> 0\]/.test(x)));
  assert.ok(rep.kpiPlan!.some((x) => /Audit the site checkout copy \[no KPI cited\]/.test(x)));
  const log = r.m.entries.at(-1)!.content;
  assert.match(log, /Measured now/);
  assert.match(log, /KPI-driven plan:/);
  assert.match(rep.summary, /KPI snapshot: \d+ measured, \d+ unknown/);
});

test("a full board still gets one KPI-driven item when the numbers were measured", async () => {
  const r = rig();
  await runCycle(r.deps, "cycle", new AbortController().signal);
  // pile work on the board so it is well above the top-up line
  for (let i = 0; i < 6; i++) await r.m.mind("todos", { action: "create", project_id: r.deps.store.data.projectId, title: `Existing work item number ${i}`, spec: { autopilot: { kind: "work", role: "cfo" } } });
  r.setClock(T0 + 4 * 60 * 60_000);
  const before = r.turns.length;
  const rep = await runCycle({ ...r.deps, turn: async (b, thread, text) => (thread === "Autopilot: planning" ? (r.turns.push({ botId: b, thread, text }), { ok: true, finalText: "```json\n" + JSON.stringify([{ title: "Cut overdue to-dos to zero this week", description: "KPI: Overdue to-dos = 1 -> 0", done: "A dated plan", role: "coo", value: 4, effort: 1 }]) + "\n```", threadId: "p" }) : r.deps.turn(b, thread, text, new AbortController().signal)) }, "cycle", new AbortController().signal);
  const plans = r.turns.slice(before).filter((t) => t.thread === "Autopilot: planning");
  assert.equal(plans.length, 1);
  assert.match(plans[0].text, /Propose the 1 highest-value NEW items/);
  assert.deepEqual(rep.created, ["Cut overdue to-dos to zero this week"]);
  assert.deepEqual(rep.kpiPlan, ["Cut overdue to-dos to zero this week [KPI: Overdue to-dos = 1 -> 0]"]);
  // a failed KPI-driven plan on a full board is recorded, never an error for the cycle
  r.setClock(T0 + 8 * 60 * 60_000);
  const rep2 = await runCycle({ ...r.deps, turn: async (b, thread, text) => (thread === "Autopilot: planning" ? { ok: false, finalText: "", threadId: "", error: "model down" } : r.deps.turn(b, thread, text, new AbortController().signal)) }, "cycle", new AbortController().signal);
  assert.doesNotMatch(rep2.summary, /^error/);
  assert.match(rep2.kpiError!, /the KPI-driven plan failed: the CEO could not plan: model down/);
  assert.ok(rep2.items.length > 0);
});

test("a KPI source that throws never aborts the cycle; with nothing measured the cycle runs exactly as with the step off", async () => {
  const on = rig({ fail: new Set(["everything"]) });
  const off = rig({ kpi: false });
  const a = await runCycle(on.deps, "cycle", new AbortController().signal);
  const b = await runCycle(off.deps, "cycle", new AbortController().signal);
  assert.doesNotMatch(a.summary, /^error/);
  assert.equal(a.kpiMeasured, 2, "only the two board numbers the cycle already had");
  assert.doesNotMatch(on.turns.find((t) => t.thread === "Autopilot: planning")!.text, /Measured now/, "nothing sourced: the plan is built as before");
  assert.ok(a.kpiDocId, "the snapshot of UNKNOWNs is still filed");
  // the same work happened
  assert.deepEqual(a.created, b.created);
  assert.deepEqual(a.items.map((i) => [i.title, i.status]), b.items.map((i) => [i.title, i.status]));
  // the step off: no snapshot reads, no document, no block in the plan
  assert.equal(b.kpiDocId, undefined);
  assert.ok(!off.m.calls.some((c) => c.tool === "life" || (c.tool === "todos" && c.args.workspace_id)));
  assert.doesNotMatch(off.turns.find((t) => t.thread === "Autopilot: planning")!.text, /Measured now/);
  // even the snapshot document failing to save leaves the cycle whole
  const bad = rig();
  const save = bad.m.mind;
  bad.deps.mind = async (tool, args) => { if (tool === "remember" && String(args.title).startsWith("KPI snapshot")) throw new Error("HTTP 503"); return save(tool, args); };
  const c = await runCycle(bad.deps, "cycle", new AbortController().signal);
  assert.doesNotMatch(c.summary, /^error/);
  assert.equal(c.kpiDocId, undefined);
  assert.ok(c.items.length > 0);
  // and a throwing mind for every KPI route plus a broken clock-free ledger: the block says UNKNOWN in the log
  const dead = rig({ fail: new Set(["everything", "documents-all"]) });
  const d = await runCycle({ ...dead.deps, mind: async (tool, args) => { if (tool === "documents" && args.page_size === 100) throw new Error("down"); return dead.m.mind(tool, args); } }, "cycle", new AbortController().signal);
  assert.doesNotMatch(d.summary, /^error/);
  assert.match(dead.m.entries.at(-1)!.content, /UNKNOWN \(/);
});
