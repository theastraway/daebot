// Autopilot v5: the execution lane. Internal-only deliverables are carried out (the cycle makes the records they prescribe), anything
// outward is never carried out by a bot, approved hand-backs are recorded honestly, and the next cycle checks the outcome.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { outwardReasons } from "../../src/autopilot/core.ts";
import type { AutoSpec, BoardItem, BotLite } from "../../src/autopilot/core.ts";
import { OUTWARD_REFUSAL, executable, executionBacklog, executionGuard, executionState, gapLine, gapSection, gapTable, handBackState, outcomeVerdict, parseExecution } from "../../src/autopilot/execution.ts";
import { boardKpis } from "../../src/autopilot/kpi.ts";

const NOW = Date.parse("2026-12-03T13:00:00Z");
const item = (title: string, auto: AutoSpec = {}, o: Partial<BoardItem> = {}): BoardItem => ({ id: o.id ?? title, title, status: o.status ?? "done", auto: { kind: "work", ...auto }, spec: {}, updatedAt: o.updatedAt ?? NOW - 3_600_000, ...o });

// ------------------------------------------------------------------------------------------------ the guard
const INTERNAL = [
  "Write the onboarding checklist for new members",
  "File a document with the weekly operating rhythm",
  "Set up a weekly review routine document for the team",
  "Update the internal style guide config notes",
  "Create a MIND entry with the brand voice decisions",
  "Draft the Q1 content calendar",
  "Organize the knowledge base into folders",
];
const OUTWARD = [
  "Send the welcome email to the waitlist",
  "Email the investor update",
  "Post the launch thread",
  "Publish the pricing page",
  "Call the supplier about lead times",
  "Spend $200 on test ads",
  "Buy the wickandedge.app domain",
  "Pay the trademark filing fee",
  "Deploy the new checkout to production",
  "Reply to the customer complaints",
  "Schedule a call with the partner",
  "Tweet the announcement",
  "Message the editors at the newspaper",
  "Text the members about the event",
];

test("guard: internal items with no outward words may be executed", () => {
  for (const t of INTERNAL) assert.equal(executionGuard(item(t)), undefined, t);
});

test("guard: any outward word refuses the item (send, email, post, publish, call, spend, buy, pay, deploy, customers, meetings)", () => {
  for (const t of OUTWARD) {
    const why = executionGuard(item(t));
    assert.ok(why, `not refused: ${t}`);
    assert.match(why!, /never carried out automatically/);
    assert.ok(outwardReasons(t).length > 0, t);
  }
});

test("guard: the outward flag, the definition of done and an approval's recipient all refuse", () => {
  assert.match(executionGuard(item("Write the onboarding checklist", { outward: true }))!, /flagged outward/);
  assert.ok(executionGuard(item("Prepare the launch", { done: "The announcement is emailed to every member" })));
  assert.ok(executionGuard(item("Approval needed: Share the deck", { kind: "approval", action: "Share the deck", to: "@acme on LinkedIn" })));
  assert.ok(executionGuard(item("Fix the onboarding notes", { human: true })));
});

// ------------------------------------------------------------------------------------------------ the reply
const execReply = (records: unknown[], extra = "", status = "done") =>
  `Carried it out.\n\`\`\`execution\n${JSON.stringify({ expected: "The team works the checklist this week", records })}\n\`\`\`\n${extra}\n\`\`\`autopilot\nRESULT: ${status}\nSUMMARY: Made the follow-on records\n\`\`\``;

test("parseExecution: reads the records and drops any that name an outward act, with the caps", () => {
  const x = parseExecution(execReply([
    { kind: "todo", title: "Fill in the onboarding checklist owners", description: "Assign each step", done: "Owners listed", role: "coo" },
    { kind: "todo", title: "Email the checklist to every customer", description: "x", done: "sent" },
    { kind: "document", title: "Onboarding checklist v1", content: "- step one\n- step two\n- step three, mentions customers and prices: fine as content" },
    { kind: "entry", title: "Onboarding owner is the COO", content: "Decision: the COO owns onboarding from Dec 3." },
    { kind: "todo", title: "Second follow-on", description: "y" }, { kind: "todo", title: "Third follow-on", description: "z" }, { kind: "todo", title: "Fourth follow-on", description: "w" },
    { kind: "shell", title: "rm -rf", content: "nope nope nope nope nope" },
  ]));
  assert.equal(x.status, "done");
  assert.equal(x.expected, "The team works the checklist this week");
  assert.deepEqual(x.records.map((r) => r.kind), ["todo", "document", "entry", "todo", "todo"]);
  assert.ok(x.dropped.some((d) => /Email the checklist/.test(d)), "the outward follow-on is dropped");
  assert.ok(x.dropped.some((d) => /Fourth follow-on.*over the 3/.test(d)), "at most 3 follow-on to-dos");
  assert.equal(executionState(x, 5), "executed");
});

test("parseExecution: the hard override (outward detected) and a kernel stop are never executed", () => {
  const refused = parseExecution(`\`\`\`autopilot\nRESULT: blocked\nSUMMARY: ${OUTWARD_REFUSAL}\n\`\`\``);
  assert.equal(refused.outwardRefused, true);
  assert.equal(executionState(refused, 0), "refused");
  const held = parseExecution(execReply([{ kind: "document", title: "Notes", content: "twenty characters or more here" }], "send_email needs your explicit go-ahead"));
  assert.equal(held.kernelStopped, true);
  assert.equal(executionState(held, 0), "blocked");
  assert.equal(executionState(parseExecution("```autopilot\nRESULT: blocked\nSUMMARY: nothing internal to do\n```"), 0), "blocked");
  assert.equal(executionState(parseExecution("no block at all, short"), 0), "blocked");
});

test("handBackState: owner-approved outward steps are prepared, never executed; CEO-approved internal steps that finish are executed", () => {
  assert.equal(handBackState("owner", { ok: true, finalText: "```autopilot\nRESULT: done\nSUMMARY: Final text and recipient ready\n```" }).state, "prepared");
  assert.equal(handBackState("ceo", { ok: true, finalText: "```autopilot\nRESULT: done\nSUMMARY: Calendar adopted\n```" }).state, "executed");
  assert.equal(handBackState("ceo", { ok: true, finalText: `\`\`\`autopilot\nRESULT: blocked\nSUMMARY: ${OUTWARD_REFUSAL}\n\`\`\`` }).state, "refused");
  assert.equal(handBackState("ceo", { ok: true, finalText: "needs your explicit go-ahead\nRESULT: done" }).state, "blocked");
  assert.equal(handBackState("ceo", { ok: false, finalText: "" }).state, "failed");
});

// ------------------------------------------------------------------------------------------------ outcome + gap
test("outcomeVerdict: records in place and follow-ons done = achieved; open follow-ons wait up to 7 days; a missing record misses", () => {
  const t0 = NOW - 86_400_000;
  assert.deepEqual(outcomeVerdict([{ kind: "document", id: "d", title: "D", found: true }], t0, NOW).achieved, true);
  const pend = outcomeVerdict([{ kind: "todo", id: "t", title: "T", found: true, status: "open" }], t0, NOW);
  assert.equal(pend.checked, false);
  assert.equal(outcomeVerdict([{ kind: "todo", id: "t", title: "T", found: true, status: "in_progress" }], NOW - 8 * 86_400_000, NOW).achieved, false);
  assert.equal(outcomeVerdict([{ kind: "todo", id: "t", title: "T", found: true, status: "done" }], t0, NOW).achieved, true);
  assert.equal(outcomeVerdict([{ kind: "entry", id: "e", title: "E", found: false }], t0, NOW).achieved, false);
  assert.equal(outcomeVerdict([], t0, NOW).achieved, false);
});

test("gapTable: produced / approved / executed / outcome achieved over 7 days, and the execution KPI", () => {
  const board: BoardItem[] = [
    item("A", { draftDoc: "d1", executed: true, executedAt: NOW - 7_200_000, outcomeIds: [], outcomeChecked: true, outcomeAchieved: true, executionState: "executed" }),
    item("B", { draftDoc: "d2", executed: true, executedAt: NOW - 7_200_000, outcomeIds: [{ kind: "todo", id: "x", title: "X" }], executionState: "executed" }),
    item("C", { draftDoc: "d3" }),
    item("D", { draftDoc: "d4", autoExecute: false, executionState: "refused" }),
    item("Held", { draftDoc: "d5", grade: { score: 5, errors: 1, unverified: 0, reasons: [], attempt: 2, passed: false } }, { status: "blocked" }),
    item("Old", { draftDoc: "d6" }, { updatedAt: NOW - 9 * 86_400_000 }),
    item("Approval needed: Post the thread", { kind: "approval", decided: "approved", handled: true, executionState: "prepared" }),
    item("Approval needed: Adopt the calendar", { kind: "approval", decided: "approved", decidedBy: "ceo", handled: true, executed: true, executionState: "executed" }),
    item("Approval needed: Rejected one", { kind: "approval", decided: "rejected", handled: true }),
  ];
  const g = gapTable(board, NOW);
  assert.equal(g.produced, 4);
  assert.equal(g.approved, 2);
  assert.equal(g.executed, 3);
  assert.equal(g.outcomes, 1);
  assert.equal(g.pending, 1);
  assert.equal(g.prepared, 1);
  assert.equal(g.refused, 1);
  assert.equal(gapLine(g), "Produced: 4 | Approved: 2 | Executed: 3 | Outcome achieved: 1 (1 pending) | Prepared for the owner: 1 | Refused as outward: 1");
  assert.match(gapSection(g), /\| Item \| Kind \| Executed \| Outcome \|/);
  const k = boardKpis(board, NOW).find((v) => v.key === "executed")!;
  assert.equal(k.value, 50);
  assert.equal(k.ok, true);
  assert.match(k.display, /^50% executed \(3 of 6/);
  assert.equal(executable(board[2]), true);
  assert.equal(executable(board[3]), false, "refused stays refused");
  assert.equal(executable(board[4]), false, "a held draft is never carried out");
  assert.deepEqual(executionBacklog(board, NOW).map((i) => i.title), ["C"]);
});

// ------------------------------------------------------------------------------------------------ in a cycle
const BOTS: BotLite[] = [
  { id: "b_000000000001", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_000000000002", slug: "co-cmo", name: "CMO", purpose: "Marketing" },
  { id: "b_000000000003", slug: "co-coo", name: "COO", purpose: "Operations" },
];
const T0 = Date.parse("2026-12-03T13:00:30Z");

function fakeMind() {
  const todos = new Map<string, Record<string, any>>();
  const docs = new Map<string, { title: string; content: string; tags: string[] }>();
  const entries = new Map<string, { title: string; content: string; tags: string[] }>();
  const projects: Record<string, any>[] = [];
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, unknown>): Promise<unknown> {
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects" && a === "list") return { projects };
    if (tool === "projects" && a === "create") { const p = { project_id: id(), title: args.title }; projects.push(p); return { item_id: p.project_id }; }
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, v]) => ({ id: k, title: v.title })) };
    if (tool === "documents" && a === "get") { const d = docs.get(String(args.doc_id)); if (!d) throw new Error("404"); return { id: args.doc_id, content: d.content }; }
    if (tool === "remember" && a === "get") { const e = entries.get(String(args.item_id)); if (!e) throw new Error("404"); return { entry_id: args.item_id, ...e }; }
    if (tool === "remember") { const k = id(); (args.type === "document" ? docs : entries).set(k, { title: String(args.title), content: String(args.content), tags: (args.tags as string[]) ?? [] }); return { id: k }; }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      switch (a) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": if (!t) throw new Error("404"); return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: "open", spec: args.spec ?? {}, created_at: new Date(T0 + n).toISOString(), updated_at: new Date(T0).toISOString() }); return { todo_id: k }; }
        case "update": if (!t) throw new Error("404"); for (const f of ["status", "spec", "notes", "title", "description"]) if (args[f] !== undefined) t[f] = args[f]; return t;
        case "start": t!.status = "in_progress"; return t;
        case "complete": t!.status = "done"; return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`fake MIND: no route ${tool} ${a}`);
  }
  return { mind, todos, docs, entries, projects };
}

const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Goals\n- 500 members by March\n" + "detail ".repeat(40);
const PLAN = JSON.stringify([
  { title: "Write the member onboarding checklist", description: "From the company's records", done: "A checklist", role: "coo", value: 5, effort: 2, priority: "high" },
  { title: "Draft the pricing page copy with subscription fees", description: "Copy only", done: "Copy", role: "cmo", value: 5, effort: 2, priority: "high" },
  { title: "Email the waitlist the launch announcement", description: "Tell them", done: "Draft ready", role: "cmo", value: 4, effort: 1, outward: true },
]);

function rig() {
  const m = fakeMind();
  const dir = mkdtempSync(join(tmpdir(), "autopilot-exec-"));
  const turns: { thread: string; text: string }[] = [];
  let clock = T0;
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store: new AutopilotStore(dir, "u_co"), mind: m.mind, bots: () => BOTS, now: () => clock, execute: true, perCycle: 3,
    async turn(_botId, thread, text): Promise<TurnOut> {
      turns.push({ thread, text });
      if (thread === "Autopilot: company goals") return { ok: true, finalText: GOALS, threadId: "g" };
      if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n[]\n```", threadId: "p" };
      if (thread.startsWith("Autopilot: do ")) {
        return { ok: true, finalText: execReply([
          { kind: "todo", title: "Assign an owner to each onboarding step", description: "Use the checklist", done: "Owners written on the checklist", role: "coo" },
          { kind: "document", title: "Onboarding checklist working copy", content: "1. Welcome\n2. Account\n3. First win" },
          { kind: "todo", title: "Send the checklist to new customers", description: "outward, must be dropped" },
        ], "APPROVAL NEEDED\naction: Send the onboarding email to new members\nto: new members\nwhy: welcome\ndraft: Welcome!"), threadId: "x" };
      }
      if (/Email the waitlist/.test(text) && thread.includes("Email")) return { ok: true, finalText: "Draft. ".repeat(60) + "\nRESULT: done\nSUMMARY: drafted\nAPPROVAL NEEDED\naction: Send the launch announcement to the waitlist\nto: waitlist\nwhy: launch\ndraft: Hi", threadId: "w" };
      return { ok: true, finalText: "# Deliverable\n" + "Real content line. ".repeat(30) + "\n```autopilot\nRESULT: done\nSUMMARY: Finished it\n```", threadId: "d" };
    },
  };
  return { m, deps, turns, setClock: (t: number) => { clock = t; } };
}

async function seed(m: ReturnType<typeof fakeMind>, deps: CycleDeps) {
  // The board exists with the planned items (so the cycle delegates them without a planning turn).
  await m.mind("projects", { action: "create", title: "Company Autopilot" });
  const pid = m.projects[0].project_id;
  deps.store.set({ projectId: pid });
  for (const p of JSON.parse(PLAN)) await m.mind("todos", { action: "create", project_id: pid, title: p.title, description: p.description, priority: p.priority ?? "medium", spec: { autopilot: { kind: "work", role: p.role, done: p.done, value: p.value, effort: p.effort, outward: !!p.outward, attempts: 0 } } });
  await m.mind("todos", { action: "create", project_id: pid, title: "Spare item to keep the board full", description: "x", spec: { autopilot: { kind: "work", role: "coo", value: 1, effort: 5, attempts: 0 } } });
  await m.mind("remember", { type: "document", title: "Company goals", content: GOALS });
}

test("a cycle carries out the internal deliverable, refuses the outward-worded one, never executes the outward item, and checks the outcome next cycle", async () => {
  const { m, deps, turns, setClock } = rig();
  await seed(m, deps);
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  assert.ok(!rep.summary.startsWith("error"), rep.summary);
  const byTitle = (t: string) => [...m.todos.values()].find((x) => x.title === t)!;

  const ok = byTitle("Write the member onboarding checklist");
  assert.equal(ok.status, "done");
  assert.equal(ok.spec.autopilot.executed, true);
  assert.equal(ok.spec.autopilot.executionState, "executed");
  assert.equal(ok.spec.autopilot.executedBy, "co-coo");
  assert.equal(ok.spec.autopilot.outcomeIds.length, 2, "one follow-on to-do and one document; the outward follow-on was dropped");
  const follow = byTitle("Assign an owner to each onboarding step");
  assert.equal(follow.spec.autopilot.execOf, ok.todo_id);
  assert.equal(follow.spec.autopilot.outward, false);
  assert.ok(![...m.todos.values()].some((x) => /Send the checklist/.test(x.title)), "an outward follow-on is never put on the board");
  assert.ok([...m.docs.values()].some((d) => d.title === "Onboarding checklist working copy" && d.tags.includes("execution")));
  assert.ok([...m.todos.values()].some((x) => x.title === "Approval needed: Send the onboarding email to new members" && x.status === "blocked"), "the execution's outward step waits on the owner");

  const refused = byTitle("Draft the pricing page copy with subscription fees");
  assert.equal(refused.status, "done", "still shipped as a deliverable");
  assert.equal(refused.spec.autopilot.autoExecute, false);
  assert.equal(refused.spec.autopilot.executionState, "refused");
  assert.equal(turns.filter((t) => t.thread.startsWith("Autopilot: do ") && /pricing page/.test(t.thread)).length, 0, "refused before any turn");

  const outward = byTitle("Email the waitlist the launch announcement");
  assert.notEqual(outward.spec.autopilot.executed, true);
  assert.equal(turns.filter((t) => t.thread.startsWith("Autopilot: do ") && /Email/.test(t.thread)).length, 0, "an outward item never gets an execution turn");
  assert.equal(turns.filter((t) => t.thread.startsWith("Autopilot: do ")).length, 1);
  assert.match(rep.summary, /execution lane: 1 executed, 0 prepared for the owner, 1 refused/);
  for (const t of turns.filter((x) => x.thread.startsWith("Autopilot: do "))) assert.match(t.text, /NEVER perform an outward action/);

  // Next cycle (measure step on): the follow-on is still open, so the outcome is pending.
  deps.kpi = true;
  setClock(T0 + 4 * 3_600_000);
  const rep2 = await runCycle(deps, "cycle", new AbortController().signal);
  assert.ok(!rep2.summary.startsWith("error"), rep2.summary);
  assert.deepEqual(rep2.outcomesChecked, { achieved: 0, missed: 0, pending: 1 });
  assert.match(rep2.gapLine ?? "", /Executed: 1 \| Outcome achieved: 0 \(1 pending\)/);
  const fol = byTitle("Assign an owner to each onboarding step");
  assert.notEqual(fol.status, "done", "this cycle's one item per bot went elsewhere");
  // The team finishes the follow-on (a later cycle delegates it; here it is marked done directly).
  fol.status = "done";
  assert.ok(deps.store.data.gapLast, "the gap table is kept for GET /autopilot");
  const snap = [...m.docs.values()].find((d) => d.title.startsWith("KPI snapshot Co"))!;
  assert.match(snap.content, /## Execution gap, last 7 days/);
  assert.match(snap.content, /Work carried out, last 7 days/);

  // The cycle after: the follow-on is done, the document is there: outcome achieved.
  setClock(T0 + 8 * 3_600_000);
  const rep3 = await runCycle(deps, "cycle", new AbortController().signal);
  assert.ok(!rep3.summary.startsWith("error"), rep3.summary);
  assert.equal(rep3.outcomesChecked?.achieved, 2, "the checklist and the KPI item cycle 2 carried out");
  const after = byTitle("Write the member onboarding checklist").spec.autopilot;
  assert.equal(after.outcomeChecked, true);
  assert.equal(after.outcomeAchieved, true);
  assert.match(after.outcome, /^achieved: all 1 follow-on to-do done/);
  assert.match(rep3.gapLine ?? "", /Outcome achieved: 2/);
});

test("the execution lane is off unless the cycle turns it on (old behaviour unchanged)", async () => {
  const { m, deps, turns } = rig();
  deps.execute = false;
  await seed(m, deps);
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  assert.ok(!rep.summary.startsWith("error"), rep.summary);
  assert.equal(turns.filter((t) => t.thread.startsWith("Autopilot: do ")).length, 0);
  assert.equal(rep.executions, undefined);
  assert.ok(![...m.todos.values()].some((x) => x.spec?.autopilot?.executionState));
});

test("a cycle late in its time budget leaves execution to the next cycle's backlog pass", async () => {
  const { m, deps, turns, setClock } = rig();
  await seed(m, deps);
  // Every turn takes 40 minutes of the cycle clock: by the end of the work the 75-minute execution budget is spent.
  const inner = deps.turn;
  let clock = T0;
  deps.now = () => clock;
  deps.turn = async (b, th, tx, s) => { clock += 40 * 60_000; return inner(b, th, tx, s); };
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  assert.ok(!rep.summary.startsWith("error"), rep.summary);
  const ok = [...m.todos.values()].find((x) => x.title === "Write the member onboarding checklist")!;
  assert.equal(ok.status, "done");
  assert.equal(ok.spec.autopilot.executed, undefined, "not executed late in the cycle");
  // Next cycle, a fresh budget: the backlog pass carries it out.
  deps.turn = inner;
  clock = T0 + 4 * 3_600_000;
  setClock(clock);
  const rep2 = await runCycle(deps, "cycle", new AbortController().signal);
  assert.ok(!rep2.summary.startsWith("error"), rep2.summary);
  assert.equal([...m.todos.values()].find((x) => x.title === "Write the member onboarding checklist")!.spec.autopilot.executed, true);
  assert.ok(turns.some((t) => t.thread.startsWith("Autopilot: do ") && /onboarding checklist/.test(t.thread)));
});
