import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { RoutineHub } from "../../src/routines/store.ts";
import { RoutineRunner } from "../../src/routines/runner.ts";

const BOTS: BotLite[] = [
  { id: "b_000000000001", slug: "hh-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_000000000002", slug: "hh-cmo", name: "CMO", purpose: "Marketing and brand" },
  { id: "b_000000000003", slug: "hh-cfo", name: "CFO", purpose: "Finance and pricing" },
  { id: "b_000000000004", slug: "hh-cto", name: "CTO", purpose: "Technology" },
];
const T0 = Date.parse("2026-11-29T13:00:30Z"); // 08:00 New York

/** An in-memory company MIND with exactly the routes the cycle uses. Every call is logged. */
function fakeMind() {
  const todos = new Map<string, Record<string, any>>();
  const comments = new Map<string, string[]>();
  const docs = new Map<string, { title: string; content: string }>();
  const entries: { title: string; content: string }[] = [];
  const projects: Record<string, any>[] = [];
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, unknown>): Promise<unknown> {
    calls.push({ tool, args });
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co", name: "Co" }] };
    if (tool === "projects" && a === "list") return { projects };
    if (tool === "projects" && a === "create") { const p = { project_id: id(), title: args.title }; projects.push(p); return { item_id: p.project_id, title: p.title }; }
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, v]) => ({ id: k, title: v.title })) };
    if (tool === "documents" && a === "get") { const d = docs.get(String(args.doc_id)); if (!d) throw new Error("404"); return { id: args.doc_id, content: d.content }; }
    if (tool === "remember") {
      if (args.type === "document") { const k = id(); docs.set(k, { title: String(args.title), content: String(args.content) }); return { id: k }; }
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
        case "comment": comments.set(String(args.todo_id), [...(comments.get(String(args.todo_id)) ?? []), String(args.body)]); return { ok: true };
        case "thread": return { comments: (comments.get(String(args.todo_id)) ?? []).map((body) => ({ body })) };
      }
    }
    throw new Error(`fake MIND: no route ${tool} ${a}`);
  }
  return { mind, todos, comments, docs, entries, projects, calls };
}

const PLAN = JSON.stringify([
  { title: "Draft the membership pricing comparison", description: "Compare 5 competitors", done: "A table in MIND", role: "cfo", value: 5, effort: 2, priority: "high" },
  { title: "Write the launch content calendar", description: "30 days", done: "Calendar doc", role: "cmo", value: 4, effort: 2 },
  { title: "Email the waitlist the launch announcement", description: "Tell them", done: "Draft ready", role: "cmo", value: 4, effort: 1, outward: true },
  { title: "Audit the site checkout copy", description: "Read it", done: "List of fixes", role: "cto", value: 3, effort: 3 },
]);
const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Mission\nSell memberships.\n## Goals for the next 90 days\n- 500 members by March\n" + "detail ".repeat(40);

function rig(o: { turn?: (botId: string, thread: string, text: string) => TurnOut | Promise<TurnOut> } = {}) {
  const m = fakeMind();
  const dir = mkdtempSync(join(tmpdir(), "autopilot-"));
  const turns: { botId: string; thread: string; text: string }[] = [];
  let clock = T0;
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store: new AutopilotStore(dir, "u_co"), mind: m.mind, bots: () => BOTS, now: () => clock,
    async turn(botId, thread, text) {
      turns.push({ botId, thread, text });
      if (o.turn) return o.turn(botId, thread, text);
      if (thread === "Autopilot: company goals") return { ok: true, finalText: "Here it is:\n" + GOALS, threadId: "rt_g" };
      if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n" + PLAN + "\n```", threadId: "rt_p" };
      if (/Email the waitlist/.test(text) && thread.includes("Email")) return { ok: true, finalText: "Draft below. ".repeat(40) + "\nRESULT: done\nSUMMARY: Announcement drafted\nAPPROVAL NEEDED\naction: Send the launch announcement to the waitlist\nto: waitlist\nwhy: launch\ndraft: Hello waitlist,\nWe launch Monday.", threadId: "rt_w" };
      return { ok: true, finalText: "# Deliverable\n" + "Real content line. ".repeat(30) + "\nRESULT: done\nSUMMARY: Finished it", threadId: "rt_x" };
    },
  };
  return { m, deps, turns, dir, setClock: (t: number) => { clock = t; } };
}

test("a first cycle drafts the goals, builds the board, delegates by role and files every result", async () => {
  const r = rig();
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep.skipped, undefined);
  assert.equal(rep.goalsDrafted, true);
  // goals saved as a PROPOSED document titled exactly "Company goals"
  const goals = [...r.m.docs.values()].find((d) => d.title === "Company goals")!;
  assert.match(goals.content, /Status: PROPOSED/);
  assert.equal(r.m.projects.length, 1);
  assert.equal(rep.created.length, 4);
  // 3 per cycle, one per bot: the two CMO items cannot both run in one cycle
  assert.equal(rep.items.length, 3);
  const bots = rep.items.map((i) => i.bot).sort();
  assert.equal(new Set(bots).size, 3);
  assert.ok(bots.includes("hh-cfo"));
  // every worker prompt carries the rules and the definition of done
  for (const t of r.turns.filter((x) => x.thread.startsWith("Autopilot: ") && !["Autopilot: planning", "Autopilot: company goals", "Autopilot: owner digest"].includes(x.thread))) {
    assert.match(t.text, /NEVER send, post, publish/);
    assert.match(t.text, /Definition of done/);
  }
  // results: deliverables in the company MIND, comments on the to-dos, completed items, one log entry
  assert.ok(rep.items.every((i) => i.docId));
  assert.equal(r.m.entries.length, 1);
  assert.match(r.m.entries[0].content, /Nothing outward was sent/);
  const done = [...r.m.todos.values()].filter((t) => t.status === "done");
  assert.ok(done.length >= 2);
});

test("an outward step is queued for approval and never performed; the next cycle hands an approved step back", async () => {
  const r = rig();
  const rep1 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(rep1.queuedForApproval, ["Send the launch announcement to the waitlist"]);
  r.setClock(T0 + 60 * 60_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const all = [...r.m.todos.values()];
  const approvals = all.filter((t) => String(t.title).startsWith("Approval needed: "));
  assert.equal(approvals.length, 1, "one approval item for the outward step");
  assert.equal(approvals[0].status, "blocked");
  assert.equal(approvals[0].spec.autopilot.kind, "approval");
  assert.match(approvals[0].description, /We launch Monday/);
  const src = all.find((t) => /Email the waitlist/.test(t.title))!;
  assert.equal(src.status, "blocked", "the outward work item waits on the approval, it is not done");
  // nothing in any call ever went to an email / send / social route
  assert.ok(!r.m.calls.some((c) => /mail|email|social|feed|send/.test(c.tool) || c.args.action === "send"));
  // a third cycle with the same ask again does not create a second approval (same key)
  r.setClock(T0 + 2 * 60 * 60_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal([...r.m.todos.values()].filter((t) => String(t.title).startsWith("Approval needed: ")).length, 1);
  // the owner approves (marks it done) -> the next cycle hands it back to the CMO, once
  approvals[0].status = "done";
  r.setClock(T0 + 3 * 60 * 60_000);
  const before = r.turns.length;
  const rep4 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep4.handedBack.length, 1);
  const back = r.turns.slice(before).find((t) => /owner APPROVED/.test(t.text))!;
  assert.equal(back.botId, "b_000000000002");
  assert.match(back.text, /kernel holds every outward call/);
  assert.equal(approvals[0].spec.autopilot.handled, true);
  r.setClock(T0 + 4 * 60 * 60_000);
  const rep5 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep5.handedBack.length, 0, "an approval is handed back once");
});

test("a rejected approval is closed and never handed back", async () => {
  const r = rig();
  await runCycle(r.deps, "cycle", new AbortController().signal);
  r.setClock(T0 + 60 * 60_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const ap = [...r.m.todos.values()].find((t) => String(t.title).startsWith("Approval needed: "))!;
  r.m.comments.set(ap.todo_id, ["reject: not this week"]);
  r.setClock(T0 + 2 * 60 * 60_000);
  const before = r.turns.length;
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep.handedBack.length, 0);
  assert.ok(!r.turns.slice(before).some((t) => /owner APPROVED/.test(t.text)));
  assert.equal(ap.spec.autopilot.decided, "rejected");
  assert.equal(ap.status, "done");
});

test("idempotency: the same hour never runs twice, a restart mid-cycle does not double it, force reruns", async () => {
  const r = rig();
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const n = r.turns.length, todos = r.m.todos.size;
  const again = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.match(again.skipped ?? "", /already ran/);
  assert.equal(r.turns.length, n);
  assert.equal(r.m.todos.size, todos);
  // a new process (fresh store object on the same dir) sees the same ledger
  const fresh = new AutopilotStore(r.dir, "u_co", "boot-2");
  const rep = await runCycle({ ...r.deps, store: fresh }, "cycle", new AbortController().signal);
  assert.match(rep.skipped ?? "", /already ran/);
  // a running mark blocks a second start
  assert.equal(fresh.begin("cycle:2026-11-29T09", T0).ok, true);
  assert.equal(fresh.begin("cycle:2026-11-29T09", T0 + 60_000).ok, false);
  // a cycle left "running" by a process that died (deploy, restart) may run again at once in the next process
  assert.equal(new AutopilotStore(r.dir, "u_co", "another-boot").begin("cycle:2026-11-29T09", T0 + 120_000).ok, true);
  // force runs a finished key again, and the board is not duplicated (titles are deduped)
  const forced = await runCycle({ ...r.deps, store: fresh }, "cycle", new AbortController().signal, true);
  assert.equal(forced.skipped, undefined);
  const titles = [...r.m.todos.values()].map((t) => t.title);
  assert.equal(new Set(titles).size, titles.length);
});

test("a planning failure or a broken worker never crashes the cycle; the error is recorded", async () => {
  const r = rig({ turn: (_b, thread) => (thread === "Autopilot: planning" ? { ok: false, finalText: "", threadId: "", error: "daily cap reached" } : { ok: true, finalText: GOALS, threadId: "x" }) });
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.match(rep.summary, /error: the CEO could not plan: daily cap reached/);
  assert.equal(r.deps.store.data.cycles.at(-1)!.status, "error");
  // an error does not burn the hour: the same key may run again
  const r2 = await runCycle({ ...r.deps, turn: async (_b, thread) => (thread === "Autopilot: planning" ? { ok: true, finalText: PLAN, threadId: "p" } : { ok: false, finalText: "", threadId: "", error: "boom" }) }, "cycle", new AbortController().signal);
  assert.equal(r2.skipped, undefined);
  assert.ok(r2.items.length > 0);
  assert.ok(r2.items.every((i) => i.status === "blocked"));
});

test("an aborted, empty or hung worker turn is a failure and never hangs the cycle", async () => {
  const r = rig({ turn: (_b, thread, text) => {
    if (thread === "Autopilot: company goals") return { ok: true, finalText: GOALS, threadId: "g" };
    if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n" + PLAN + "\n```", threadId: "p" };
    if (/pricing/.test(text)) return { ok: true, finalText: "[aborted]", threadId: "a" };
    if (/calendar|Email/.test(thread)) return new Promise<TurnOut>(() => {});   // never answers
    return { ok: true, finalText: "", threadId: "e" };
  } });
  r.deps.turnTimeoutMs = 60;
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep.skipped, undefined);
  assert.equal(rep.items.length, 3);
  assert.ok(rep.items.every((i) => i.status === "blocked"), JSON.stringify(rep.items));
  assert.ok(rep.items.some((i) => /stopped before it answered/.test(i.summary)));
  assert.ok(rep.items.some((i) => /no answer within/.test(i.summary)));
  assert.ok(rep.items.some((i) => /ended without an answer/.test(i.summary)));
  assert.equal([...r.m.todos.values()].filter((t) => t.status === "done").length, 0);
});

test("a plan with no usable items on an empty board is an error, not a quiet nothing-to-do", async () => {
  const r = rig({ turn: (_b, thread) => (thread === "Autopilot: planning" ? { ok: true, finalText: "I checked the deploy and it looks fine.", threadId: "p" } : { ok: true, finalText: GOALS, threadId: "g" }) });
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.match(rep.summary, /error: the CEO's plan had no usable items/);
});

test("an existing goals document is read, never redrafted; without a CEO bot the cycle refuses", async () => {
  const r = rig();
  r.m.docs.set("goal-doc-1", { title: "Company goals", content: "# Company goals\n## Goals\n- Owner-written goal: 100 members" });
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep.goalsDrafted, undefined);
  assert.equal(r.deps.store.data.goalsDocId, "goal-doc-1");
  assert.ok(!r.turns.some((t) => t.thread === "Autopilot: company goals"));
  assert.match(r.turns.find((t) => t.thread === "Autopilot: planning")!.text, /Owner-written goal/);
  const r2 = rig();
  const rep2 = await runCycle({ ...r2.deps, bots: () => BOTS.filter((b) => b.slug !== "hh-ceo"), store: new AutopilotStore(r2.dir, "other") }, "cycle", new AbortController().signal);
  assert.match(rep2.summary, /no CEO bot/);
});

test("report mode writes the end-of-day report document and delegates nothing", async () => {
  const r = rig();
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const n = r.turns.length;
  r.setClock(T0 + 9 * 60 * 60_000 + 30 * 60_000);
  const rep = await runCycle(r.deps, "report", new AbortController().signal);
  assert.equal(r.turns.length, n);
  const doc = r.m.docs.get(rep.reportDocId!)!;
  assert.match(doc.title, /^End of day report Co 2026-11-29$/);
  assert.match(doc.content, /## Done today/);
  assert.match(doc.content, /08:00/);
});

test("the routine runner runs an autopilot routine as one recorded run, through its own hook", async () => {
  const dir = mkdtempSync(join(tmpdir(), "autopilot-run-"));
  let t = Date.parse("2026-11-29T12:59:00Z");
  const hub = new RoutineHub(dir, { now: () => t });
  const calls: string[] = [];
  const turns: string[] = [];
  const runner = new RoutineRunner({
    hub, now: () => t, jitterMs: 0,
    runTurn: async (a) => { turns.push(a.thread); return { ok: true, threadId: "x", finalText: "" }; },
    state: () => ({ threads: [], board: [] }), ownerOk: (s) => s,
    autopilot: async (a) => { calls.push(`${a.mode}:${a.source}`); return { ok: true, summary: "delegated 3 (3 done)" }; },
  });
  const book = hub.book("u1", "b_000000000001");
  const r = book.add({ name: "Company autopilot", kind: "timed", expression: "0 8,12,16 * * *", tz: "America/New_York", autopilot: "cycle", prompt: "cycle" });
  assert.equal(r.autopilot, "cycle");
  await runner.tick(t);
  assert.equal(calls.length, 0);
  t = Date.parse("2026-11-29T13:00:01Z");
  await runner.tick(t);
  assert.deepEqual(calls, ["cycle:timer"]);
  assert.equal(turns.length, 0, "no plain model turn for an autopilot routine");
  const got = book.get(r.id)!;
  assert.equal(got.lastStatus, "ok");
  assert.equal(got.lastResult, "delegated 3 (3 done)");
  // a skipped cycle is recorded as skipped, not as a model run
  const r2 = book.add({ name: "Report", kind: "timed", expression: "30 17 * * *", tz: "America/New_York", autopilot: "report", prompt: "r" });
  const run2 = new RoutineRunner({ hub, now: () => t, runTurn: async () => ({ ok: true, threadId: "", finalText: "" }), state: () => ({ threads: [], board: [] }), ownerOk: (s) => s, autopilot: async () => ({ ok: true, summary: "skipped: cycle report:2026-11-29T17 already ran" }) });
  const f = run2.runNow("u1", "b_000000000001", r2.id);
  assert.ok(f.ok);
  if (f.ok) await f.done;
  assert.equal(book.get(r2.id)!.lastStatus, "skipped");
  // without the hook the run is an error, never a silent model turn
  const run3 = new RoutineRunner({ hub, now: () => t, runTurn: async () => { throw new Error("must not run"); }, state: () => ({ threads: [], board: [] }), ownerOk: (s) => s });
  const f3 = run3.runNow("u1", "b_000000000001", r.id);
  if (f3.ok) await f3.done;
  assert.equal(book.get(r.id)!.lastStatus, "error");
  assert.throws(() => book.add({ name: "bad", kind: "timed", expression: "0 8 * * *", autopilot: "launch", prompt: "x" }), /autopilot must be/);
});
