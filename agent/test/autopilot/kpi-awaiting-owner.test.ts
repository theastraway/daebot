// Company autopilot, Dec 13 2026: a passing KPI plan whose outward step waits on the owner is not re-planned every day.
// Dec 13 08:00 ET scorecard (MIND to-do 45d1be8c): Company K's KPI plan passed the gate on Dec 12 at 9/10 and queued one outward step (an
// email-capture form for the hero) for the owner. The next morning the measure step planned a brand-new plan for the same KPI; the gate held
// it at 7.5/10 (two unverified claims, and the card's own "ESTIMATE: at least 0" called tautological), and the team scored 0.
// These tests hold the fix: the passing plan stands in for a week while its step waits; a decided step, a done step or a week's age makes
// way for a new plan; and the grader accepts the ESTIMATE line the card prescribes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { KPI_MOVE_MS, cycleLog, kpiCardFor, summarize, waitingSteps } from "../../src/autopilot/core.ts";
import type { AutoSpec, BoardItem, BotLite } from "../../src/autopilot/core.ts";
import { gradePrompt, measuredSection } from "../../src/autopilot/quality.ts";

const H = 60 * 60_000;
const T0 = Date.parse("2026-12-13T13:00:00Z");
const KEY = "kpi:feed_early_access_signups";
const PASSED = { score: 9, errors: 0, unverified: 0, passed: true, attempt: 2, reasons: [] };
const HELD = { score: 7.5, errors: 0, unverified: 2, passed: false, attempt: 2, reasons: ["unverified: x"] };
const item = (id: string, auto: Partial<AutoSpec>, o: Partial<BoardItem> = {}): BoardItem => ({ id, title: id, status: "open", priority: "medium", createdAt: T0 - 29 * H, auto: { kind: "work", value: 5, effort: 2, attempts: 2, ...auto }, spec: {}, ...o });
const step = (id: string, source: string, o: Partial<BoardItem> = {}, auto: Partial<AutoSpec> = {}): BoardItem => item(id, { kind: "approval", source, action: "Deploy the hero email capture", ...auto }, { title: "Approval needed: Deploy the hero email capture", status: "blocked", ...o });

test("kpiCardFor: a passing plan (done, 29 hours old) whose step still waits on the owner is awaited, not re-planned", () => {
  const plan = item("plan", { kpi: KEY, grade: PASSED }, { status: "done" });
  const board = [plan, step("ask", "plan")];
  assert.equal(kpiCardFor([plan], KEY, T0, 20 * H), undefined, "without a waiting step a new plan is due after 20 hours");
  assert.deepEqual(kpiCardFor(board, KEY, T0, 20 * H), { item: plan, action: "await" });
  assert.deepEqual(waitingSteps(board, plan).map((i) => i.id), ["ask"]);
});

test("kpiCardFor: the awaited plan wins over a newer held card for the same KPI (Company K's Dec 13 board)", () => {
  const plan = item("plan", { kpi: KEY, grade: PASSED }, { status: "done" });
  const held = item("held", { kpi: KEY, attempts: 1, grade: HELD }, { status: "blocked", createdAt: T0 - 5 * H });
  assert.equal(kpiCardFor([plan, held, step("ask", "plan")], KEY, T0, 20 * H)?.action, "await");
  assert.equal(kpiCardFor([plan, held, step("ask", "plan")], KEY, T0, 20 * H)?.item.id, "plan");
  assert.equal(kpiCardFor([plan, held], KEY, T0, 20 * H)?.action, "reopen", "with no waiting step the held card is revised as before");
});

test("kpiCardFor: a decided, done or other-card step, a failed plan, or a week's age does not hold the KPI", () => {
  const plan = item("plan", { kpi: KEY, grade: PASSED }, { status: "done" });
  assert.equal(kpiCardFor([plan, step("ask", "plan", {}, { decided: "rejected" })], KEY, T0, 20 * H), undefined);
  assert.equal(kpiCardFor([plan, step("ask", "plan", {}, { decided: "approved" })], KEY, T0, 20 * H), undefined);
  assert.equal(kpiCardFor([plan, step("ask", "plan", { status: "done" })], KEY, T0, 20 * H), undefined);
  assert.equal(kpiCardFor([plan, step("ask", "someone-else")], KEY, T0, 20 * H), undefined);
  const old = { ...plan, createdAt: T0 - KPI_MOVE_MS - H };
  assert.equal(kpiCardFor([old, step("ask", "plan")], KEY, T0, 20 * H), undefined, "after a week a new move is planned");
  const failed = item("f", { kpi: KEY, attempts: 3, grade: HELD }, { status: "blocked" });
  assert.equal(kpiCardFor([failed, step("ask", "f")], KEY, T0, 20 * H), undefined, "a held plan out of attempts is not a stand-in");
  const other = item("o", { kpi: "kpi:decisions", grade: PASSED }, { status: "done" });
  assert.equal(kpiCardFor([other, step("ask", "o")], KEY, T0, 20 * H), undefined, "only cards for this KPI");
});

test("the grader is told the card's prescribed ESTIMATE line meets the definition of done, even at 0", () => {
  const m = measuredSection("This cycle: Early access signups, last 7 days: 0 = 0% of 11 page views; target ≥ 5%");
  assert.match(m, /ESTIMATE line for next week's number is prescribed by the card/);
  assert.match(m, /even when the count is 0; do not call it tautological/);
  const p = gradePrompt({ company: "Co", title: "t", body: "b", facts: "x" });
  assert.match(p, /prescribed by the card/);
});

// ---------------------------------------------------------------- whole cycle
const BOTS: BotLite[] = [{ id: "b_ceo", slug: "co-ceo", name: "CEO", purpose: "Runs it" }, { id: "b_coo", slug: "co-coo", name: "COO", purpose: "Ops" }, { id: "b_cmo", slug: "co-cmo", name: "CMO", purpose: "Marketing" }];
const DKEY = "kpi:decisions";

function fake() {
  const todos = new Map<string, Record<string, any>>();
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return { projects: [{ project_id: "board", title: "Company Autopilot" }] };
    if (tool === "documents" && args.action === "list") return { documents: [{ id: "g", title: "Company goals" }] };
    if (tool === "documents") return { id: "g", content: "# Company goals\nconfirmed\n" + "x ".repeat(200) };
    if (tool === "remember") return { id: id() };
    if (tool === "todos") {
      switch (args.action) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: args.status ?? "open", spec: args.spec ?? {}, created_at: new Date(T0 - 3 * H + n * 1000).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "title", "description", "notes"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "complete": t!.status = "done"; return t;
        case "start": t!.status = "in_progress"; return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`no route ${tool} ${args.action}`);
  }
  return { mind, todos };
}

async function setup(stepAuto: Record<string, unknown> = {}) {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-await-")), "u_co");
  store.set({ projectId: "board", goalsDocId: "g" });
  const make = async (title: string, autopilot: Record<string, unknown>, status = "open", priority = "medium") => {
    const r = await f.mind("todos", { action: "create", project_id: "board", title, priority, spec: { autopilot } }) as { todo_id: string };
    f.todos.get(r.todo_id)!.status = status;
    return r.todo_id;
  };
  // 7 owner decisions waiting (target 5 or fewer): the "decisions" KPI is behind.
  for (let i = 0; i < 7; i++) await make(`Approval needed: Choose option ${i}`, { kind: "approval", action: `Choose vendor ${i} for the launch`, bot: "co-ceo", key: `k${i}` }, "blocked", "high");
  await make("COO checklist", { kind: "work", role: "coo", value: 3, effort: 3, attempts: 0 });
  // Yesterday's KPI plan: passed the gate, done, 29 hours old; its one outward step waits on the owner.
  const plan = await make("Cut owner decisions waiting from 9 to 5: one-page memos with a recommended pick for the top 3", { kind: "work", role: "ceo", value: 5, effort: 2, kpi: DKEY, attempts: 2, grade: PASSED }, "done", "high");
  f.todos.get(plan)!.created_at = new Date(T0 - 29 * H).toISOString();
  await make("Approval needed: Send the three memos to the owner", { kind: "approval", action: "Send the three memos to the owner", bot: "co-ceo", key: "memo", source: plan, ...stepAuto }, "blocked", "high");
  return { f, store, plan };
}

async function cycle(s: Awaited<ReturnType<typeof setup>>) {
  const turn = (_b: string, text: string): TurnOut => ({ ok: true, finalText: text.includes("You were handed this item") ? "```markdown\n# Note\n" + "Checklist line with its source. ".repeat(10) + "\n```\n```autopilot\nRESULT: done\nSUMMARY: checklist\n```" : "[]", threadId: "t" });
  return runCycle({ company: "Co", tz: "America/New_York", store: s.store, mind: s.f.mind, bots: () => BOTS, now: () => T0, perCycle: 1, kpi: true, turn: async (b, _t, text) => turn(b, text) }, "cycle", new AbortController().signal);
}

test("cycle: with yesterday's passing plan waiting on the owner, no new KPI plan is made and the summary says why", async () => {
  const s = await setup();
  const r = await cycle(s);
  assert.match(r.kpiPriority ?? "", /Owner decisions waiting is behind/);
  const cards = [...s.f.todos.values()].filter((t) => t.spec?.autopilot?.kpi === DKEY);
  assert.deepEqual(cards.map((t) => t.todo_id), [s.plan], "no second plan for the same KPI");
  assert.match(r.kpiItem ?? "", /plan passed the gate at 9\/10; its step waits on the owner's approval: Send the three memos to the owner/);
});

test("cycle: once the owner has decided the step, the next cycle plans a fresh move", async () => {
  const s = await setup({ decided: "rejected", decidedBy: "owner" });
  await cycle(s);
  const cards = [...s.f.todos.values()].filter((t) => t.spec?.autopilot?.kpi === DKEY);
  assert.equal(cards.length, 2, "a fresh plan for the KPI");
});

// Dec 13 2026 PM (to-do ede4afaf): the cycle summary said "1 KPI priority item planned" while the plan was only awaited, and the
// waiting list named only steps queued in this cycle, so the step that held the KPI plan (queued the day before) was not listed.
test("cycle: an awaited plan is not summarized as a new KPI item, and its earlier-cycle step is on the waiting list", async () => {
  const s = await setup();
  const r = await cycle(s);
  assert.equal(r.kpiItemState, "awaiting");
  const sum = summarize(r);
  assert.doesNotMatch(sum, /1 KPI priority item planned/);
  assert.match(sum, /KPI plan kept: its step waits on the owner/);
  assert.deepEqual(r.waitingEarlier, ["Send the three memos to the owner"]);
  assert.match(cycleLog("Co", r), /Still waiting on the owner from earlier cycles \(they hold the KPI plan\): Send the three memos to the owner\./);
});

test("cycle: a fresh KPI plan is still summarized as planned, with no earlier-cycle waiting line", async () => {
  const s = await setup({ decided: "rejected", decidedBy: "owner" });
  const r = await cycle(s);
  assert.equal(r.kpiItemState, "planned");
  assert.match(summarize(r), /1 KPI priority item planned/);
  assert.equal(r.waitingEarlier, undefined);
  assert.doesNotMatch(cycleLog("Co", r), /from earlier cycles/);
});
