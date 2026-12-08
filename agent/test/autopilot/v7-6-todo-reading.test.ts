// v7.6 (Dec 8 2026): a to-do is judged by its status, completed_at and completion_note; its notes are only its state while it is open.
// AstraHQ card 154bf958 "Push server relay endpoint" was done with a 9.5/10 grade and a completion note, but MIND's complete endpoint
// keeps the old working notes, which still said "Not shipped yet ...", so a reader that went by the notes scored it as held.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readableTodos, todoIsDone, todoOutcome, AUTOPILOT_STATUS_NOTE } from "../../src/mind/todo-reading.ts";
import { createMindClient, createMindTools } from "../../src/mind/index.ts";
import { eodReport, itemOutcome, planPrompt, reworkTarget, toBoardItem } from "../../src/autopilot/core.ts";
import type { BoardItem, BotLite } from "../../src/autopilot/core.ts";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { cfg, fakeFetch, json } from "../mind/helpers.ts";

/** The fields of AstraHQ 154bf958 as MIND returned them on Dec 8 2026. */
const CARD_154 = {
  todo_id: "154bf958-f6a1-46c1-9573-d9daaec69862",
  title: "Push server relay endpoint Web Engineer",
  status: "done",
  notes: "Not shipped yet: the revision could not be graded (ran past the 5-minute turn limit while still working (stopped by the cycle, not a model failure)). That is the grader's failure, not the work's: it stays on the board and is graded again (attempt 1 of 3).",
  completion_note: "Full push relay implementation draft: push_service.py (APNs via api.sandbox.push.apple.com + FCM HTTP v1), push_routes.py (POST /api/v1/push/register and /unregister using user_id schema), push_indexes.py (idempotent index bootstrap), server.py and chat_service.py wire-ins, .env.integrations.example",
  completed_at: "2026-12-07T16:47:01.946725+00:00",
  updated_at: "2026-12-07T21:20:17.254194+00:00",
  spec: { autopilot: { kind: "work", bot: "web-engineer", grade: { score: 9.5, errors: 0, unverified: 0, passed: true, attempt: 2, reasons: [] } } },
};
const OPEN_ROW = { todo_id: "open-1", title: "Still going", status: "in_progress", notes: "Not shipped yet: held for a revision." };

test("154bf958 reads as DONE with its completion note, never as the stale 'Not shipped yet' note", () => {
  assert.equal(todoIsDone(CARD_154), true);
  assert.equal(todoOutcome(CARD_154), CARD_154.completion_note);
  const [r] = readableTodos([CARD_154]) as unknown as Record<string, unknown>[];
  assert.equal(r.status, "done");
  assert.equal(r.completion_note, CARD_154.completion_note);
  assert.equal(r.notes, undefined, "the stale note is not presented as the to-do's notes");
  assert.equal(r.notes_before_done, CARD_154.notes);
  assert.match(String(r.reading), /^DONE at 2026-12-07T16:47\. Judge this to-do by its status and completion_note;/);
  // the board item the autopilot builds from it: done, its outcome is the completion note
  const b = toBoardItem(CARD_154)!;
  assert.equal(b.status, "done");
  assert.equal(b.completionNote, CARD_154.completion_note);
  assert.equal(itemOutcome(b), CARD_154.completion_note);
  // and from the readable row (notes moved to notes_before_done) too
  const b2 = toBoardItem(r)!;
  assert.equal(b2.notes, CARD_154.notes);
  assert.equal(itemOutcome(b2), CARD_154.completion_note);
});

test("open rows keep their notes as their current state; a done row without a completion note says so", () => {
  assert.equal(todoIsDone(OPEN_ROW), false);
  assert.equal(todoOutcome(OPEN_ROW), OPEN_ROW.notes);
  assert.deepEqual(readableTodos({ todos: [OPEN_ROW] }), { todos: [OPEN_ROW] });
  const bare = readableTodos({ todo_id: "d1", status: "completed", notes: "old", completed_at: "2026-12-01T10:00:00Z" }) as Record<string, unknown>;
  assert.match(String(bare.reading), /\(none was written\)/);
  assert.equal(todoOutcome({ todo_id: "d1", status: "done", completed_at: "2026-12-01T10:00:00Z" }), "done 2026-12-01T10:00");
  // a completed_at with an open status is open (reopened)
  assert.equal(todoIsDone({ status: "open", completed_at: "2026-12-01T10:00:00Z" }), false);
  // non-rows pass through untouched
  assert.deepEqual(readableTodos({ ok: true }), { ok: true });
  assert.equal(itemOutcome(toBoardItem(OPEN_ROW)!), OPEN_ROW.notes);
});

test("mind_todos list/get output shows a done row's reading and completion note, not its stale notes; writes are unchanged", async () => {
  const f = fakeFetch((req) => json(200, req.url.includes("/todos/154bf958") ? CARD_154 : { todos: [CARD_154, OPEN_ROW] }));
  const tools = createMindTools(createMindClient(cfg(), f.fetch, { retryDelayMs: 0 }));
  const read = tools.find((t) => t.spec.name === "mind_todos")!;
  const ctx = { cwd: "/", sessionId: "s" };
  for (const args of [{ action: "list", workspace_id: "ws_1" }, { action: "get", todo_id: CARD_154.todo_id }]) {
    const r = await read.run(args, ctx);
    assert.equal(r.ok, true);
    assert.match(r.output, /DONE at 2026-12-07T16:47/);
    assert.match(r.output, /"notes_before_done":"Not shipped yet/);
    assert.ok(!r.output.includes('"notes":"Not shipped yet: the revision could not be graded'), r.output.slice(0, 400));
    assert.match(r.output, /push_service\.py/);
  }
  const list = await read.run({ action: "list", workspace_id: "ws_1" }, ctx);
  assert.match(list.output, /"notes":"Not shipped yet: held for a revision\."/, "an open row keeps its notes");
  // the complete route is MIND's own: POST /complete with { note }, nothing else
  const write = tools.find((t) => t.spec.name === "mind_todos_write")!;
  await write.run({ action: "complete", todo_id: CARD_154.todo_id, notes: "done", owner_check: "AstraHQ == AstraHQ" }, ctx);
  const s = f.seen[f.seen.length - 1];
  assert.equal(s.method, "POST");
  assert.match(s.url, /\/todos\/154bf958-f6a1-46c1-9573-d9daaec69862\/complete$/);
  assert.deepEqual(s.body, { note: "done" });
});

const CO = { name: "AstraHQ", goals: "Ship the app", goalsProposed: false } as unknown as Parameters<typeof planPrompt>[0];

test("the CEO plan prompt and the end-of-day report use a done item's completion note", () => {
  const b = toBoardItem(CARD_154)!;
  const p = planPrompt(CO, { board: [b], roster: [], cycle: "c1", want: 3 });
  assert.match(p, /- Push server relay endpoint Web Engineer -> Full push relay implementation draft/);
  assert.ok(!p.includes("Not shipped yet"));
  const eod = eodReport("AstraHQ", "2026-12-07", { board: [b], dayStart: Date.parse("2026-12-07T05:00:00Z"), cycles: [] });
  assert.match(eod, /Push server relay endpoint Web Engineer \(web-engineer\): Full push relay implementation draft/);
  assert.ok(!eod.includes("Not shipped yet"), eod);
});

test("a done item is never picked as a rework target, even with a failed grade on it", () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  const self = toBoardItem({ todo_id: "rw", title: "Rework the lowest-graded deliverable", status: "open", spec: { autopilot: { kpi: "kpi:grade" } } })!;
  const failed = (id: string, status: string): BoardItem => toBoardItem({ todo_id: id, title: id, status, updated_at: "2026-12-08T10:00:00Z", spec: { autopilot: { grade: { score: 6, errors: 1, unverified: 0, passed: false, reasons: [] } } } })!;
  assert.equal(reworkTarget([self, failed("closed", "done")], self, now), undefined);
  assert.equal(reworkTarget([self, failed("closed", "done"), failed("held", "blocked")], self, now)?.id, "held");
});

test("AUTOPILOT_STATUS_NOTE matches the autopilot's own open-item notes and nothing a person would write", () => {
  for (const n of ["Not shipped yet: x", "Held by the quality gate, not shipped: x", "Held: the grader failed", "Needs revision: the draft PR file was refused", "Needs the owner before it can pass", "Ungraded (not a content hold)", "Prepared; waiting on the owner's approval"]) assert.match(n, AUTOPILOT_STATUS_NOTE, n);
  for (const n of ["Call Dana about the lease", "Shipped to prod", "Holding pattern until Monday"]) assert.doesNotMatch(n, AUTOPILOT_STATUS_NOTE, n);
});

// ------------------------------------------------------------------------------------------------ the cycle
const BOTS: BotLite[] = [
  { id: "b_000000000001", slug: "hh-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_000000000002", slug: "hh-cmo", name: "CMO", purpose: "Marketing and brand" },
  { id: "b_000000000003", slug: "hh-cfo", name: "CFO", purpose: "Finance and pricing" },
];
const T0 = Date.parse("2026-11-29T13:00:30Z");
const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Mission\nSell memberships.\n## Goals for the next 90 days\n- 500 members by March\n" + "detail ".repeat(40);
const PLAN = JSON.stringify([{ title: "Draft the membership pricing comparison", description: "Compare 5 competitors", done: "A table in MIND", role: "cfo", value: 5, effort: 2, priority: "high" }]);

function rig() {
  const todos = new Map<string, Record<string, any>>();
  const docs = new Map<string, { title: string; content: string }>();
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
    if (tool === "remember") { const k = id(); if (args.type === "document") docs.set(k, { title: String(args.title), content: String(args.content) }); return { id: k }; }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      switch (a) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: "open", spec: args.spec ?? {}, created_at: new Date(T0 + n).toISOString(), updated_at: new Date(T0).toISOString() }); return { todo_id: k }; }
        case "update": if (!t) throw new Error("404"); for (const f of ["status", "spec", "notes"]) if (args[f] !== undefined) t[f] = args[f]; return t;
        case "start": t!.status = "in_progress"; return t;
        // MIND's complete: status done, completion_note set, notes left as they were
        case "complete": t!.status = "done"; t!.completion_note = args.notes; t!.completed_at = new Date(T0).toISOString(); return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`fake MIND: no route ${tool} ${a}`);
  }
  let plan = PLAN;
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store: new AutopilotStore(mkdtempSync(join(tmpdir(), "autopilot-v76-")), "u_co"), mind, bots: () => BOTS, now: () => T0,
    async turn(_botId, thread): Promise<TurnOut> {
      if (thread === "Autopilot: company goals") return { ok: true, finalText: "Here it is:\n" + GOALS, threadId: "rt_g" };
      if (thread === "Autopilot: planning") { const p = plan; plan = "[]"; return { ok: true, finalText: "```json\n" + p + "\n```", threadId: "rt_p" }; }
      return { ok: true, finalText: "# Deliverable\n" + "Real content line. ".repeat(30) + "\nRESULT: done\nSUMMARY: Finished the comparison", threadId: "rt_x" };
    },
  };
  return { deps, todos, calls, projects };
}

test("when the autopilot completes an item it replaces its own stale status note; a person's note is left alone", async () => {
  const r = rig();
  // seed the board: one item the autopilot held earlier ("Not shipped yet ..."), one with a note a person wrote
  const first = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(first.skipped, undefined);
  const [held] = [...r.todos.values()];
  assert.equal(held.status, "done", "the first cycle finished the planned item");
  // reset it to the 154bf958 shape before its last pass: in progress, the autopilot's own hold note
  for (const [note, expectRewrite] of [["Not shipped yet: the revision could not be graded (ran past the 5-minute turn limit).", true], ["Waiting on Dana's numbers", false]] as const) {
    held.status = "in_progress"; held.notes = note; delete held.completion_note; held.spec = { autopilot: { kind: "work" } };
    const before = r.calls.length;
    await runCycle(r.deps, "cycle", new AbortController().signal, true).catch(() => undefined);
    const mine = r.calls.slice(before).filter((c) => c.tool === "todos" && c.args.todo_id === held.todo_id);
    assert.ok(mine.some((c) => c.args.action === "complete"), `the cycle completed the item (${note})`);
    assert.equal(held.status, "done");
    assert.equal(held.completion_note, "Finished the comparison");
    if (expectRewrite) assert.equal(held.notes, "Done: Finished the comparison");
    else assert.equal(held.notes, "Waiting on Dana's numbers");
  }
});
