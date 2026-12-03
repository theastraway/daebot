// Autopilot v6 (Dec 3 2026): the 16:00 ET cycle left YSF, AstraHQ and MIND with all 3 delegations "blocked" and two CEO-approved
// hand-backs (AstraHQ, EarthMind) failing twice. Every block was the quality gate, for three reasons fixed here:
//   A. owner decisions ("Review and approve ...", "Approve or edit reject ...", "Accept ...") were on the board as bot work;
//   B. a deliverable at the bar (8/10+, zero factual errors) was held only for claims the grader left "unverified" (now a yellow flag);
//   C. a grader that gave no verdict blocked the item for good (now it stays in progress and is graded again).
// And D: a CEO-approved step ("carry on with it as internal work") was a whole piece of work squeezed into a 5-minute hand-back turn;
// it now goes on the board as ordinary work for that bot. The titles below are the real ones from the Dec 3 boards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { CEO_STEP_PREFIX, classifyApproval, isOwnerAsk, isOwnerAskItem, selectNext, toBoardItem } from "../../src/autopilot/core.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { executionLane, execStats } from "../../src/autopilot/execute.ts";
import type { ExecRecord } from "../../src/autopilot/execute.ts";
import { parseGrade, passes, shipsFlagged } from "../../src/autopilot/quality.ts";

const BOTS: BotLite[] = [
  { id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_2", slug: "co-cfo", name: "CFO", purpose: "Finance and pricing" },
  { id: "b_3", slug: "co-cmo", name: "CMO", purpose: "Marketing and content" },
];
const NOW = Date.parse("2026-12-04T13:00:30Z"); // 08:00 New York

function fake() {
  const todos = new Map<string, Record<string, any>>();
  const comments = new Map<string, string[]>();
  const docs = new Map<string, { title: string; content: string; tags: string[] }>();
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return a === "list" ? { projects: [{ project_id: "board", title: "Company Autopilot" }] } : { item_id: "board" };
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, v]) => ({ id: k, title: v.title })) };
    if (tool === "documents" && a === "get") { const d = docs.get(String(args.doc_id)); if (!d) throw new Error("404"); return { content: d.content }; }
    if (tool === "remember") { const k = id(); if (args.type === "document") docs.set(k, { title: String(args.title), content: String(args.content), tags: args.tags ?? [] }); return { id: k }; }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      switch (a) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: "open", spec: args.spec ?? {}, created_at: new Date(NOW - 3_600_000 + n).toISOString(), updated_at: new Date(NOW).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "notes", "title", "description"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "start": t!.status = "in_progress"; return t;
        case "complete": t!.status = "done"; return t;
        case "comment": comments.set(String(args.todo_id), [...(comments.get(String(args.todo_id)) ?? []), String(args.body)]); return { ok: true };
        case "thread": return { comments: (comments.get(String(args.todo_id)) ?? []).map((body) => ({ body })) };
      }
    }
    throw new Error(`no route ${tool} ${a}`);
  }
  return { mind, todos, comments, docs };
}

const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Mission\nSell.\n" + "detail ".repeat(60);
const DELIV = (tag: string) => "```markdown\n# Payments spec\n" + `Line ${tag}. `.repeat(40) + "\n```\n```autopilot\nRESULT: done\nSUMMARY: payments spec\n```";
const GRADE = (score: number, unverified: string[] = [], errors: string[] = []) =>
  "```grade\n" + JSON.stringify({ score, errors: errors.map((claim) => ({ claim, correct: "x", source: "https://example.gov" })), unverified: unverified.map((claim) => ({ claim })), reasons: ["r"] }) + "\n```";

function rig(turn: (botId: string, thread: string, text: string) => TurnOut | Promise<TurnOut>, now = NOW) {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v6-")), "u_co");
  f.docs.set("goals", { title: "Company goals", content: GOALS, tags: [] });
  store.set({ projectId: "board", goalsDocId: "goals" });
  const turns: { botId: string; thread: string; text: string }[] = [];
  let clock = now;
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => clock, gate: true, perCycle: 1,
    async turn(botId, thread, text) {
      turns.push({ botId, thread, text });
      if (thread === "Autopilot: planning") return { ok: true, threadId: "p", finalText: "[]" };
      return turn(botId, thread, text);
    },
  };
  return { f, store, deps, turns, setClock: (t: number) => { clock = t; } };
}

const item = (title: string, auto: Record<string, unknown> = {}) => toBoardItem({ todo_id: title, title, status: "open", spec: { autopilot: { kind: "work", role: "cmo", value: 5, effort: 1, ...auto } } })!;

// ------------------------------------------------------------------------------------------------ A. owner decisions are not bot work
const OWNER_ASKS = [
  "Review and approve LAB guest pitch for Lennox Saint",
  "Approve or edit reject the Company Goals doc v3 as the YSF 90-day goals and KPI baseline",
  "Accept the all-unknown dashboard and continue daily monitoring",
  "Andrew Castaldi approve reject Dec 1 LinkedIn post and answer cross-platform question",
  "Approve the content direction for today (Thursday) and tomorrow (Friday)",
  "Approve/reject the Q1 hiring plan",
  "Sign off on the brand guidelines",
  "Owner approves the December budget split",
];
const TEAM_WORK = [
  "Run Decision Protocol to choose a fix approach for the upload flow",
  "Draft the approval memo for the pricing change",
  "Narrow the \"Ops check\" routine prompt so it finishes inside the 10-minute run",
  "Research approved vendor lists for payroll",
  "P4 Payments: Stripe products, checkout, billing portal, webhooks, tax",
  "Stage for approval",
  `${CEO_STEP_PREFIX}Approve the content direction for today (Thursday)`,
];

test("isOwnerAsk: the Dec 3 owner decisions are asks; team work that mentions approval is not", () => {
  for (const t of OWNER_ASKS) assert.ok(isOwnerAsk(t), t);
  for (const t of TEAM_WORK) assert.ok(!isOwnerAsk(t), t);
  // work made from a CEO-approved step is work, even when the step it quotes is an "approve ... reject" pair
  const ceoStep = item(`${CEO_STEP_PREFIX}Andrew Castaldi approve reject Dec 1 LinkedIn post`, { fromApproval: "a1" });
  assert.equal(isOwnerAskItem(ceoStep), false);
  assert.equal(isOwnerAskItem(item("Review and approve LAB guest pitch for Lennox Saint")), true);
});

test("an owner decision never becomes bot work: classifier says owner, the lane queues it for approval, selection skips it", () => {
  assert.equal(classifyApproval({ action: "Approve or edit reject the Company Goals doc v3 as the YSF 90-day goals and KPI baseline" }), "owner", "was 'internal' for 'KPI baseline'");
  for (const t of OWNER_ASKS) assert.equal(classifyApproval({ action: t }), "owner", t);
  for (const t of OWNER_ASKS) assert.equal(executionLane({ kind: "todo", title: t, body: "x" }).lane, "approval", t);
  assert.equal(executionLane({ kind: "todo", title: "Draft tips 11 to 20", body: "x" }).lane, "execute");
  const picked = selectNext([item("Review and approve LAB guest pitch for Lennox Saint", { value: 5 }), item("Draft the pitch follow-up notes", { value: 2 })], 3);
  assert.deepEqual(picked.map((i) => i.title), ["Draft the pitch follow-up notes"]);
});

test("cycle: a misfiled owner decision on the board becomes an approval for the owner and is never delegated", async () => {
  const r = rig(() => ({ ok: true, threadId: "w", finalText: DELIV("x") }));
  await r.f.mind("todos", { action: "create", project_id: "board", title: "Draft the pitch follow-up notes", spec: { autopilot: { kind: "work", role: "cmo", value: 2, effort: 2 } } });
  await r.f.mind("todos", { action: "create", project_id: "board", title: "Review and approve LAB guest pitch for Lennox Saint", description: "Pitch draft in doc 2262eb42.", spec: { autopilot: { kind: "work", role: "partnerships", bot: "co-cmo", value: 3, effort: 2, attempts: 1, last: "blocked: held" } } });
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  const t = [...r.f.todos.values()].find((x) => /LAB guest pitch/.test(x.title))!;
  assert.match(t.title, /^Approval needed: Review and approve LAB guest pitch/);
  assert.equal(t.spec.autopilot.kind, "approval");
  assert.equal(t.spec.autopilot.ownerAskOf, t.todo_id);
  assert.ok(!r.turns.some((x) => /LAB guest pitch/.test(x.thread) && !x.thread.startsWith("Autopilot: grade")), "no bot was asked to approve it");
  assert.equal(rep.ownerAsksConverted, 1);
  assert.match(rep.summary, /1 owner decision taken off the bots' work/);
  // the next cycle does not convert it again
  r.setClock(NOW + 4 * 3_600_000);
  const rep2 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep2.ownerAsksConverted ?? 0, 0);
});

// ------------------------------------------------------------------------------------------------ B. the yellow flag
test("shipsFlagged: at the bar with zero factual errors and only unverified claims; never below 8 or with an error", () => {
  const g = (s: string) => parseGrade(s)!;
  assert.equal(shipsFlagged(g(GRADE(9, ["Stripe Tax is 0.5% per transaction"]))), true);
  assert.equal(shipsFlagged(g(GRADE(8, ["one"]))), true);
  assert.equal(shipsFlagged(g(GRADE(7.5, ["one", "two"]))), false, "below the bar stays held");
  assert.equal(shipsFlagged(g(GRADE(9, ["one"], ["wrong fee"]))), false, "a factual error stays held (and caps the score at 6)");
  assert.equal(shipsFlagged(g(GRADE(9))), false, "a clean pass is a pass, not a flag");
  assert.equal(passes(g(GRADE(9, ["one"]))), false, "passes() itself is unchanged");
});

test("cycle: 9/10 with unverified claims left after the revision ships under a yellow flag (doc, card, grade), not held", async () => {
  let grades = 0;
  const r = rig((_b, thread, text) => {
    if (thread.startsWith("Autopilot: grade")) { grades++; return { ok: true, threadId: "g", finalText: GRADE(grades === 1 ? 8.5 : 9, grades === 1 ? ["a", "b", "c"] : ["Stripe Tax fee"]) }; }
    return { ok: true, threadId: "w", finalText: DELIV(/did not pass the grader/.test(text) ? "fixed" : "first") };
  });
  await r.f.mind("todos", { action: "create", project_id: "board", title: "P4 Payments: Stripe products, checkout, billing portal, webhooks, tax", spec: { autopilot: { kind: "work", role: "cfo", done: "A spec", value: 5, effort: 1 } } });
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  const row = rep.items[0];
  assert.equal(row.held, undefined);
  assert.equal(row.status, "done");
  assert.equal(row.flagged, 1);
  assert.ok(row.docId);
  const doc = r.f.docs.get(row.docId!)!;
  assert.match(doc.content, /UNVERIFIED FLAG \(yellow flag, not a block\)/);
  assert.match(doc.content, /> - Stripe Tax fee/);
  assert.ok(doc.tags.includes("unverified-flag"));
  const t = [...r.f.todos.values()].find((x) => x.title.startsWith("P4 Payments"))!;
  assert.equal(t.status, "done");
  assert.equal(t.spec.autopilot.grade.passed, true);
  assert.equal(t.spec.autopilot.grade.flagged, true);
  assert.match(r.f.comments.get(t.todo_id)!.join("\n"), /Shipped under a YELLOW FLAG/);
  assert.match(rep.summary, /1 shipped under a yellow flag/);
  assert.ok(![...r.f.docs.values()].some((d) => /^Held draft/.test(d.title)));
});

test("cycle: below the bar with only unverified claims, or with a factual error, is still held", async () => {
  for (const final of [GRADE(7.5, ["x", "y"]), GRADE(9, ["x"], ["wrong date"])]) {
    const r = rig((_b, thread) => thread.startsWith("Autopilot: grade") ? { ok: true, threadId: "g", finalText: final } : { ok: true, threadId: "w", finalText: DELIV("d") });
    await r.f.mind("todos", { action: "create", project_id: "board", title: "Draft the price sheet", spec: { autopilot: { kind: "work", role: "cfo", done: "A price sheet", value: 5, effort: 1 } } });
    const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
    assert.match(rep.items[0].held ?? "", /below the quality bar after one revision/);
    assert.equal(rep.items[0].flagged, undefined);
    assert.equal([...r.f.todos.values()][0].status, "blocked");
  }
});

// ------------------------------------------------------------------------------------------------ C. a grader failure is not a block
test("cycle: a revision the grader could not grade stays in progress (graded again later), it is not blocked for good", async () => {
  let grades = 0;
  const r = rig((_b, thread) => {
    if (thread.startsWith("Autopilot: grade")) { grades++; return grades === 1 ? { ok: true, threadId: "g", finalText: GRADE(6, ["x"]) } : { ok: true, threadId: "g", finalText: "Looks mostly fine to me." }; }
    return { ok: true, threadId: "w", finalText: DELIV("d") };
  });
  await r.f.mind("todos", { action: "create", project_id: "board", title: "P4 App Store + Play listings: screenshots, description, privacy labels, review notes", spec: { autopilot: { kind: "work", role: "cfo", done: "Listings", value: 5, effort: 1 } } });
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.match(rep.items[0].held ?? "", /the revision could not be graded \(the grader answered without a grade block\)/);
  const t = [...r.f.todos.values()][0];
  assert.equal(t.status, "in_progress", "not blocked");
  assert.equal(t.spec.autopilot.attempts, 1);
  assert.match(t.notes, /the grader's failure, not the work's/);
  // on its last attempt it is blocked as before (bounded)
  t.spec.autopilot.attempts = 2;
  grades = 0;
  r.setClock(NOW + 4 * 3_600_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(t.status, "blocked");
});

// ------------------------------------------------------------------------------------------------ D. CEO-approved steps are board work
test("cycle: a CEO-approved step goes on the board as work for that bot (no 5-minute hand-back turn) and counts as executed", async () => {
  const r = rig(() => ({ ok: true, threadId: "w", finalText: DELIV("d") }));
  await r.f.mind("todos", { action: "create", project_id: "board", title: "Approval needed: Approve the content direction for today Thursday and tomorrow Friday",
    spec: { autopilot: { kind: "approval", action: "Approve the content direction for today (Thursday) and tomorrow (Friday)", to: "", draft: "Thu: launch recap. Fri: tips.", why: "plan", bot: "co-cmo", key: "k1", decided: "approved", decidedBy: "ceo" } } });
  r.f.todos.get([...r.f.todos.keys()][0])!.status = "done";
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.ok(!r.turns.some((x) => /CEO approved this as the working direction/.test(x.text) && x.thread.startsWith("Autopilot: Approve")), "no hand-back turn");
  const work = [...r.f.todos.values()].find((x) => x.title.startsWith(CEO_STEP_PREFIX))!;
  assert.ok(work, "the step is on the board");
  assert.match(work.title, /^Carry out the approved step: Approve the content direction for today Thursday and tomorrow Friday$/);
  assert.equal(work.spec.autopilot.kind, "work");
  assert.equal(work.spec.autopilot.bot, "co-cmo");
  assert.equal(work.spec.autopilot.outward, false);
  assert.ok(work.spec.autopilot.fromApproval);
  assert.match(work.description, /Thu: launch recap/);
  const appr = [...r.f.todos.values()].find((x) => x.spec.autopilot?.kind === "approval")!;
  const ex: ExecRecord[] = appr.spec.autopilot.executed;
  assert.equal(ex.length, 1);
  assert.equal(ex[0].kind, "todo");
  assert.equal(ex[0].ref, work.todo_id);
  assert.ok(!ex[0].failed);
  assert.equal(rep.ceoStepsQueued, 1);
  assert.equal(execStats([{ status: "done", isApproval: true, updatedAt: NOW, auto: appr.spec.autopilot }], NOW - 86_400_000).executed, 1);
  // it is real work: never converted back to an owner ask, and a later cycle delegates it
  r.setClock(NOW + 4 * 3_600_000);
  const rep2 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep2.ownerAsksConverted ?? 0, 0);
  assert.equal(rep2.ceoStepsQueued ?? 0, 0, "queued once");
  assert.ok(r.turns.some((x) => x.thread.startsWith("Autopilot: Carry out the approved step")), "delegated as work");
});

test("cycle: the Dec 3 CEO hand-backs that failed twice (5-minute limit) are put on the board as work once", async () => {
  const r = rig(() => ({ ok: true, threadId: "w", finalText: DELIV("d") }));
  const failed = (at: number, cycle: string, retried: boolean): ExecRecord => ({ kind: "prepared", title: "Approve auth system direction decision Decision Protocol", ref: "Autopilot: x", at: new Date(at).toISOString(), cycle, lane: "auto", outward: false, failed: true, ...(retried ? { retried: true } : {}),
    result: "the hand-back turn failed (ran past the 5-minute turn limit while still working (stopped by the cycle, not a model failure))", outcome: { status: "failed", note: "x", at: new Date(at).toISOString(), final: true } } as ExecRecord);
  await r.f.mind("todos", { action: "create", project_id: "board", title: "Approval needed: Approve auth system direction decision Decision Protocol",
    spec: { autopilot: { kind: "approval", action: "Approve auth system direction decision (Decision Protocol)", bot: "co-cfo", key: "k2", decided: "approved", decidedBy: "ceo", handled: true,
      executed: [failed(NOW - 20 * 3_600_000, "cycle:2026-12-03T12", true), failed(NOW - 16 * 3_600_000, "cycle:2026-12-03T16", false)] } } });
  r.f.todos.get([...r.f.todos.keys()][0])!.status = "done";
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  const appr = [...r.f.todos.values()].find((x) => x.spec.autopilot?.kind === "approval")!;
  const ex: ExecRecord[] = appr.spec.autopilot.executed;
  assert.equal(ex.length, 3);
  assert.equal(ex[2].kind, "todo");
  assert.ok(ex[1].retried);
  assert.ok([...r.f.todos.values()].some((x) => x.title === `${CEO_STEP_PREFIX}Approve auth system direction decision Decision Protocol`));
  assert.equal(rep.handbackRetried, 1);
  assert.ok(!r.turns.some((x) => x.thread.startsWith("Autopilot: Approve")), "no hand-back turn at all (the work turn runs in its own thread)");
  r.setClock(NOW + 4 * 3_600_000);
  const rep2 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep2.handbackRetried ?? 0, 0);
  assert.equal([...r.f.todos.values()].filter((x) => x.title.startsWith(CEO_STEP_PREFIX)).length, 1);
});
