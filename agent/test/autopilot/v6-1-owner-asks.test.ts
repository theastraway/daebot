// Autopilot v6.1 (Dec 3 2026), on top of v6 (anchored re-grade, CEO hand-backs as board work, PR #535). Two causes of the Dec 3 16:00 ET
// "3 of 3 blocked" delegations that v6 left:
//   A. owner decisions ("Review and approve ...", "Approve or edit reject ...", "Accept ...") were on the board as bot work;
//   C. a grader that gave no verdict blocked the item for good (now it stays in progress and is graded again).
// Work made from an approved step (v6's give-up path, a hand-back's EXECUTE to-dos) stays work whatever it quotes.
// The titles below are the real ones from the Dec 3 boards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { MAX_ATTEMPTS, classifyApproval, isOwnerAsk, isOwnerAskItem, selectNext, toBoardItem } from "../../src/autopilot/core.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { executionLane } from "../../src/autopilot/execute.ts";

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
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v61-")), "u_co");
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
  "Approve or edit reject the Company Goals doc v3 as the client 90-day goals and KPI baseline",
  "Accept the all-unknown dashboard and continue daily monitoring",
  "Client contact approve reject Dec 1 LinkedIn post and answer cross-platform question",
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
];

test("isOwnerAsk: the Dec 3 owner decisions are asks; team work that mentions approval is not", () => {
  for (const t of OWNER_ASKS) assert.ok(isOwnerAsk(t), t);
  for (const t of TEAM_WORK) assert.ok(!isOwnerAsk(t), t);
  // work made from an approved step is work, even when its title is the step it quotes
  assert.equal(isOwnerAskItem(item("Approve auth system direction decision (Decision Protocol)", { fromApproval: "a1" })), false);
  const legacy = toBoardItem({ todo_id: "x", title: "Approve auth system direction decision Decision Protocol", description: "The CEO approved this as the working direction (approval to-do a2). The hand-back failed 2 times.", status: "in_progress", spec: { autopilot: { kind: "work" } } })!;
  assert.equal(isOwnerAskItem(legacy), false, "v6 give-up items made before fromApproval existed");
  assert.equal(isOwnerAskItem(item("Review and approve LAB guest pitch for Lennox Saint")), true);
});

test("an owner decision never becomes bot work: classifier says owner, the lane queues it for approval, selection skips it", () => {
  assert.equal(classifyApproval({ action: "Approve or edit reject the Company Goals doc v3 as the client 90-day goals and KPI baseline" }), "owner", "was 'internal' for 'KPI baseline'");
  for (const t of OWNER_ASKS) assert.equal(classifyApproval({ action: t }), "owner", t);
  for (const t of OWNER_ASKS) assert.equal(executionLane({ kind: "todo", title: t, body: "x" }).lane, "approval", t);
  assert.equal(executionLane({ kind: "todo", title: "Draft tips 11 to 20", body: "x" }).lane, "execute");
  // a hand-back of an approved step may name what was approved: that is the work itself
  assert.equal(executionLane({ kind: "todo", title: "Approve the content direction for Thursday", body: "x" }, { approvedStep: true }).lane, "execute");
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


test("cycle: a CEO direction moved to the board by the v6 give-up path is delegated as work, not converted to an owner ask", async () => {
  const r = rig(() => ({ ok: true, threadId: "w", finalText: DELIV("x") }));
  await r.f.mind("todos", { action: "create", project_id: "board", title: "Approve auth system direction decision Decision Protocol", description: "The CEO approved this as the working direction (approval to-do a9). The hand-back to Web failed 2 times.", spec: { autopilot: { kind: "work", role: "cfo", value: 5, effort: 1 } } });
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep.ownerAsksConverted ?? 0, 0);
  const t = [...r.f.todos.values()].find((x) => /auth system direction/.test(x.title))!;
  assert.equal(t.spec.autopilot.kind, "work");
  assert.ok(r.turns.some((x) => /auth system direction/i.test(x.thread)), "delegated");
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
  assert.match(rep.items[0].held ?? "", /the revision could not be graded \(the grader answered without a grade block, even after a format reminder\)/);
  // v7.3: a grader failure is its own status, not counted as blocked and not counted as an attempt
  assert.equal(rep.items[0].status, "grader_error");
  const t = [...r.f.todos.values()][0];
  assert.equal(t.status, "in_progress", "not blocked");
  assert.equal(t.spec.autopilot.attempts ?? 0, 0);
  assert.equal(t.spec.autopilot.graderErrors, 1);
  assert.match(t.notes, /Not a content hold: it is graded again next cycle/);
  // v7.5: after MAX_GRADER_ERRORS grader failures in a row it is recorded "ungraded" (not a hold): in progress, not delegated again (bounded)
  t.spec.autopilot.graderErrors = 2;
  grades = 0;
  r.setClock(NOW + 4 * 3_600_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(t.status, "in_progress");
  assert.match(t.notes, /^Ungraded \(not a content hold\)/);
  assert.equal(t.spec.autopilot.attempts, MAX_ATTEMPTS, "not delegated again automatically");
});

