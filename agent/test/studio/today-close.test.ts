// Studio's Today room: Mark done and Trash on tasks and bot conversations (stored server-side, so every device agrees), with Undo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkTaskList, closeTask, loadTasks } from "../../src/board/board.ts";
import type { BoardTask } from "../../src/board/board.ts";
import { lifeStatusOfTask } from "../../src/board/mind.ts";
import { assembleStudio } from "../../src/studio/index.ts";
import { studioFixtureInput } from "../../src/gateway/dev-fake-studio.ts";
import { ExchangeHub, MAIN } from "../../src/bots/exchanges.ts";

const plus: any = await import(new URL("../../web/studio-plus.js", import.meta.url).href);

const open: BoardTask = { id: "t1", title: "Landing copy", status: "in_progress", updatedAt: 1, lifeId: "l1" };

test("closeTask: done closes with no review and moves LIFE to completed; trash leaves LIFE alone; restore undoes either", () => {
  const d = closeTask(open, "done", 50);
  assert.deepEqual([d.closedAs, d.closedAt, d.acceptedAt, d.status], ["done", 50, undefined, "in_progress"], "no approval is recorded and the status is the bot's");
  assert.equal(lifeStatusOfTask(d), "completed");
  const t = closeTask(open, "trash", 60);
  assert.deepEqual([t.closedAs, t.closedAt], ["trash", 60]);
  assert.equal(lifeStatusOfTask(t), "active_mind", "trash never changes MIND");
  const r = closeTask(d, "restore", 70);
  assert.deepEqual([r.closedAs, r.closedAt, r.updatedAt], [undefined, undefined, 70]);
  assert.equal(lifeStatusOfTask(r), "active_mind");
});

test("closing is the owner's: it survives a reload and an unchanged re-list, the model cannot set it, and the bot picking the task up again reopens it", () => {
  const closed = closeTask(open, "done", 50);
  assert.equal(loadTasks([closed])[0].closedAs, "done");
  const same = checkTaskList([{ id: "t1", title: "Landing copy", status: "in_progress" }], 99, [closed]);
  assert.ok(same.ok);
  assert.equal(same.value[0].closedAs, "done");
  const fake = checkTaskList([{ id: "t2", title: "x", status: "ready_to_test", closedAt: 5, closedAs: "trash" }], 9);
  assert.ok(fake.ok);
  assert.equal(fake.value[0].closedAs, undefined, "the model cannot close or trash a task");
  const moved = checkTaskList([{ id: "t1", title: "Landing copy", status: "ready_to_test" }], 99, [closed]);
  assert.ok(moved.ok);
  assert.equal(moved.value[0].closedAs, undefined, "a new status from the bot opens it again");
  assert.equal(loadTasks([{ ...open, closedAt: 5, closedAs: "nope" }])[0].closedAs, undefined, "junk is ignored");
});

test("the Studio view: a trashed task is gone everywhere; a done task leaves Deliverables and Waiting and counts as finished; a trashed conversation is flagged", () => {
  const now = Date.now();
  const base = studioFixtureInput(now);
  const v0 = assembleStudio(base);
  assert.ok(v0.deliverables.some((t) => t.id === "t1"));
  assert.ok(v0.needsYou.some((n) => n.taskId === "t2"));
  const rows = base.rows.map((r) => (r.id === "t1" ? { ...r, closedAt: now, closedAs: "done" as const } : r.id === "t2" ? { ...r, closedAt: now, closedAs: "done" as const } : r.id === "t3" ? { ...r, closedAt: now, closedAs: "trash" as const } : r));
  const v = assembleStudio({ ...base, rows, exchanges: base.exchanges.map((x) => (x.id === "x1" ? { ...x, hiddenAt: x.last!.at } : x)) });
  assert.equal(v.deliverables.some((t) => t.id === "t1"), false, "done: off the shelf");
  assert.equal(v.tasks.find((t) => t.id === "t1")?.closed, true);
  assert.equal(v.needsYou.some((n) => n.taskId === "t2"), false, "done: nothing waits on you");
  assert.equal(v.tasks.some((t) => t.id === "t3"), false, "trash: gone from the Studio");
  assert.equal(v.deliverables.some((t) => t.id === "t3"), false);
  assert.ok(v.today.completed >= v0.today.completed, "a done task still counts as finished");
  assert.equal(v.meetings.find((m) => m.id === "x1")?.hiddenAt, base.exchanges.find((x) => x.id === "x1")!.last!.at);
});

test("the timeline: rows carry the task id for Done / Trash; a trashed conversation stays hidden until a newer message", () => {
  const now = Date.now();
  const view = {
    bots: [], tasks: [{ id: "t9", sessionId: "s1", title: "Ship it", status: "in_progress", updatedAt: now - 1000, bot: "main", botName: "Dae" }, { id: "t8", sessionId: "s1", title: "Old", status: "ready_to_test", updatedAt: now - 2000, bot: "main", botName: "Dae", closed: true }],
    meetings: [{ id: "x1", a: "main", b: "b1", aName: "Dae", bName: "Scout", last: { from: "b1", fromName: "Scout", text: "hi", at: now - 500 }, hiddenAt: now - 500 }, { id: "x2", a: "main", b: "b2", aName: "Dae", bName: "Quill", last: { from: "b2", fromName: "Quill", text: "new", at: now - 400 }, hiddenAt: now - 900 }],
  };
  const rows = plus.timeline(view, now);
  assert.deepEqual(rows.filter((r: any) => r.taskId).map((r: any) => r.taskId), ["t9", "t8"]);
  assert.equal(rows.find((r: any) => r.taskId === "t8").closed, true);
  assert.equal(rows.find((r: any) => r.taskId === "t8").verb, "finished");
  assert.deepEqual(rows.filter((r: any) => r.meeting).map((r: any) => r.meeting), ["x2"], "x1 is trashed; x2 has a message newer than its hide");
});

test("exchanges: hide up to the newest message, a new message brings it back, unhide clears it, and it survives a restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "xchg-hide-"));
  const hub = new ExchangeHub(dir);
  const { exchange } = hub.append("u1", MAIN, "b_1", { from: "b_1", text: "FYI", kind: "message" });
  assert.equal(hub.setHidden("u1", exchange.id, true), true);
  const s = hub.list("u1")[0];
  assert.equal(s.hiddenAt, s.last!.at);
  assert.equal(new ExchangeHub(dir).list("u1")[0].hiddenAt, s.last!.at, "kept on disk");
  hub.append("u1", MAIN, "b_1", { from: MAIN, text: "ok", kind: "reply" });
  const s2 = hub.list("u1")[0];
  assert.ok(s2.last!.at > s2.hiddenAt!, "a newer message is past the hide, so the room shows it again");
  hub.setHidden("u1", exchange.id, false);
  assert.equal(hub.list("u1")[0].hiddenAt, undefined);
  assert.equal(hub.setHidden("u1", "nope", true), false);
});
