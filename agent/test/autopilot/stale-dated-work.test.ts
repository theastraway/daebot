// Company autopilot, Jan 2 2027 (MIND to-do 113bc032): out-of-date board work is closed, so live work gets the slots.
// MIND for Science's board held 85 open items, most of them a day's artifact for a day long gone. selectNext works the oldest first, so the
// Jan 2 08:43 ET cycle compiled the Dec 24 morning brief and the Dec 26 KPI snapshot, and the CSS fix for the company's own repo never got a
// slot; the worker that did get it did not know which repo was the company's, so it wrote a spec instead of a draft PR.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { STALE_MAX, eodReport, planPrompt, selectNext, staleWork, summarize, titleDay, workPrompt } from "../../src/autopilot/core.ts";
import type { AutoSpec, BoardItem, BotLite, CycleReport } from "../../src/autopilot/core.ts";

const D = 86_400_000;
const NOW = Date.parse("2027-01-02T14:00:00Z");   // 09:00 ET, Jan 2 2027
const TODAY = "2027-01-02";
const item = (title: string, o: Partial<BoardItem> = {}, auto: Partial<AutoSpec> = {}): BoardItem => ({ id: title, title, status: "open", priority: "medium", createdAt: NOW - 5 * D, auto: { kind: "work", value: 3, effort: 3, attempts: 0, ...auto }, spec: {}, ...o });

test("titleDay: a month and day with no year reads back across the new year", () => {
  assert.equal(titleDay("Compile Dec 24 morning brief for MIND for Science", TODAY), "2026-12-24");
  assert.equal(titleDay("KPI Dashboard Dec 28 compile and file", TODAY), "2026-12-28");
  assert.equal(titleDay("Compile Jan 2 2027 morning brief", TODAY), "2027-01-02");
  assert.equal(titleDay("Run weekly snapshot - week of Dec 21-27", TODAY), "2026-12-27");
  assert.equal(titleDay("Review and file KPI snapshot 2026-12-29", TODAY), "2026-12-29");
  assert.equal(titleDay("Plan the Mar 3 launch", TODAY), "2027-03-03", "a date a few months ahead stays ahead");
  assert.equal(titleDay("Cut owner decisions from ~100 to 5", TODAY), undefined);
});

test("staleWork: the real MIND for Science backlog titles of Jan 2 2027", () => {
  const stale = [
    "Review and approve Dec 24 morning brief",
    "Compile and file Dec 25 morning brief from today's KPI, healthz, and queue data",
    "Approve Dec 25 morning brief and record the decision",
    "Compile and file CEO Morning Brief for Dec 28, 2026",
    "KPI Dashboard Dec 28 collect source data",
    "KPI Dashboard Dec 28 compile and file",
    "Fix and re-queue: Review and approve this morning brief for Dec 29 — then pick one from the top 5 owner digest items",
    "Review and file Dec 29 KPI snapshot as verified company record",
    "File end-of-day report for Dec 29 and acknowledge holiday gap",
    "CEO: Review and approve morning brief for Dec 30",
    "Fact-check: Compile Dec 24 morning brief for MIND for Science",
    "Acknowledge no-intake status continues hour 17 of day; no support channels exist",
    "File today's export formats draft as approved Week 4 content",
    "Fix and re-queue: Notify the CTO about tonight's smoke test failure and ask Render deploy / app health investigation",
    "Dec 31 pilot deadline 5 days out, zero pilots, no signup mechanism",
  ];
  for (const t of stale) assert.ok(staleWork(item(t), TODAY, NOW), `out of date: ${t}`);
  const live = [
    "Web engineer deploy CSS accessibility fixes button contrast + focus indicator",
    "Fix \"M MIND for Science\" heading on login page remove stray \"M\" prefix",
    "Clear one queue item: pause \"Brand check on queued posts\" routine per Dec 20 decision",   // a date that is not the item's day
    "Cut owner decisions from ~100 to ≤5 produce top-3 one-page memos for owner",
    "Review and acknowledge this Dec 31 ops check",          // two days back: still workable
    "Compile Jan 1 morning brief for MIND for Science",
    "Compile Jan 2 2027 morning brief from live checks and recent data",
    "Q1 growth infrastructure resolve top-3 blockers so KPI dashboard has data to report",
    "Plan the Mar 3 launch report",
  ];
  for (const t of live) assert.equal(staleWork(item(t), TODAY, NOW), undefined, `live: ${t}`);
  // "today's" is judged by when the item was written
  assert.equal(staleWork(item("File today's export formats draft", { createdAt: NOW - 3_600_000 }), TODAY, NOW), undefined);
  // never an approval, a done item or a human's item
  assert.equal(staleWork(item("Approval needed: Review Dec 24 morning brief", {}, { kind: "approval" }), TODAY, NOW), undefined);
  assert.equal(staleWork(item("Review and approve Dec 24 morning brief", { status: "done" }), TODAY, NOW), undefined);
  assert.equal(staleWork(item("Review and approve Dec 24 morning brief", {}, { human: true }), TODAY, NOW), undefined);
});

test("the report and the planner do not count an out-of-date item as work done", () => {
  const board = [
    item("Compile Dec 24 morning brief", { status: "done", updatedAt: NOW }, { dismissed: "expired" }),
    item("Draft the pilot signup page copy", { status: "done", updatedAt: NOW }),
  ];
  const eod = eodReport("Co", TODAY, { board, dayStart: NOW - 3_600_000, cycles: [] });
  assert.match(eod, /## Done today \(1\)\n- Draft the pilot signup page copy/);
  assert.match(eod, /1 out-of-date item \(a brief or snapshot for a day that has passed\) closed, not done\./);
  const plan = planPrompt({ name: "Co", goals: "", goalsProposed: false }, { board, roster: [], cycle: "c", want: 3 });
  assert.doesNotMatch(plan, /Compile Dec 24 morning brief/);
  assert.match(plan, /Draft the pilot signup page copy/);
  const r: CycleReport = { key: "cycle:2027-01-02T08", mode: "cycle", created: [], queuedForApproval: [], items: [], handedBack: [], expired: 12 } as unknown as CycleReport;
  assert.match(summarize(r), /12 out-of-date items closed/);
});

test("workPrompt names the company's own repos and asks for the change as a draft PR", () => {
  const i = item("Web engineer deploy CSS accessibility fixes button contrast + focus indicator");
  const with_ = workPrompt({ name: "MIND for Science", goals: "", goalsProposed: false, repos: ["theastraway/mind-for-science"] }, i, { cycle: "c" });
  assert.match(with_, /The company's own code repos \(the only repos a pr EXECUTE block may name[^)]*\): theastraway\/mind-for-science\./);
  assert.match(with_, /pr EXECUTE block with its EDIT block, not a spec/);
  const without = workPrompt({ name: "Co", goals: "", goalsProposed: false }, i, { cycle: "c" });
  assert.doesNotMatch(without, /company's own code repos/);
});

// ---------------------------------------------------------------- the cycle
const BOTS: BotLite[] = [{ id: "b_ceo", slug: "co-ceo", name: "CEO", purpose: "Runs it" }, { id: "b_qa", slug: "co-qa", name: "QA", purpose: "QA and web fixes" }, { id: "b_gr", slug: "co-growth", name: "Growth", purpose: "KPIs" }];

function fake() {
  const todos = new Map<string, Record<string, any>>();
  const completed: string[] = [];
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
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: args.status ?? "open", spec: args.spec ?? {}, created_at: new Date(NOW - 6 * D + n * 1000).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "title", "description", "notes"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "complete": t!.status = "done"; t!.completion_note = args.notes; completed.push(String(args.todo_id)); return t;
        case "start": t!.status = "in_progress"; return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`no route ${tool} ${args.action}`);
  }
  return { mind, todos, completed };
}

const DELIVERABLE = "```markdown\n# Work\n" + "The finished deliverable, sourced from the board. ".repeat(10) + "\n```\n```autopilot\nRESULT: done\nSUMMARY: did it\n```";

test("cycle: out-of-date briefs are closed before delegation, and the live fix gets the slot", async () => {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-stale-")), "u_co");
  store.set({ projectId: "board", goalsDocId: "g", kpi: { repos: ["theastraway/mind-for-science"] } as never });
  const make = async (title: string, role: string) => (await f.mind("todos", { action: "create", project_id: "board", title, priority: "medium", spec: { autopilot: { kind: "work", role, value: 3, effort: 3, attempts: 0 } } }) as { todo_id: string }).todo_id;
  // oldest first, as on the MfS board: the stale briefs were written before the fix, so they win every tie
  const briefs = [await make("Compile Dec 24 morning brief for MIND for Science", "qa"), await make("Run KPI dashboard snapshot Dec 26 07:00 ET", "qa")];
  const fix = await make("Web engineer deploy CSS accessibility fixes button contrast + focus indicator", "qa");
  for (let k = 0; k < 4; k++) await make(`Draft help article ${k} for pilot labs`, "growth");
  const before = selectNext([...f.todos.values()].map((r) => ({ id: r.todo_id, title: r.title, status: r.status, priority: r.priority, createdAt: Date.parse(r.created_at), auto: r.spec.autopilot, spec: r.spec })) as BoardItem[], 1, (i) => i.auto.role);
  assert.equal(before[0].id, briefs[0], "without the fix the Dec 24 brief is picked first");
  const turns: string[] = [];
  const r = await runCycle({
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => NOW, perCycle: 2,
    turn: async (_b, _thread, text) => { turns.push(text); return { ok: true, finalText: text.includes("You were handed this item") ? DELIVERABLE : "[]", threadId: "t" }; },
  }, "cycle", new AbortController().signal);
  assert.equal(r.expired, 2);
  for (const b of briefs) {
    const t = f.todos.get(b)!;
    assert.equal(t.status, "done");
    assert.equal(t.spec.autopilot.dismissed, "expired");
    assert.match(t.completion_note, /closed as out of date: it is the (morning brief|dashboard) for 2026-12-2[46], and that day has passed/);
  }
  const work = turns.filter((t) => t.includes("You were handed this item"));
  assert.ok(work.some((t) => t.includes("Item: Web engineer deploy CSS accessibility fixes")), "the live fix is delegated");
  assert.ok(!work.some((t) => /Dec 24 morning brief|Dec 26 07:00/.test(t)), "no out-of-date brief is delegated");
  assert.match(work.find((t) => t.includes("CSS accessibility"))!, /company's own code repos[^\n]*theastraway\/mind-for-science/);
  assert.equal(f.todos.get(fix)!.spec.autopilot.dismissed, undefined);
  assert.match(summarize(r), /2 out-of-date items closed/);
});

test("cycle: at most STALE_MAX out-of-date items are closed in one cycle", async () => {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-stale-max-")), "u_co");
  store.set({ projectId: "board", goalsDocId: "g" });
  for (let k = 0; k < STALE_MAX + 5; k++) await f.mind("todos", { action: "create", project_id: "board", title: `Compile Dec ${(k % 20) + 1} morning brief`, priority: "medium", spec: { autopilot: { kind: "work", role: "growth", value: 3, effort: 3, attempts: 0 } } });
  const r = await runCycle({
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => NOW, perCycle: 1,
    turn: async () => ({ ok: true, finalText: "[]", threadId: "t" }),
  }, "cycle", new AbortController().signal);
  assert.equal(r.expired, STALE_MAX);
});
