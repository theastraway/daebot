import { test } from "node:test";
import assert from "node:assert/strict";
import { checkTask, checkTaskList, loadTasks, reviewTask } from "../../src/board/board.ts";
import type { BoardTask } from "../../src/board/board.ts";
import { lifeStatusOfTask } from "../../src/board/mind.ts";

const done: BoardTask = { id: "t1", title: "Landing copy", status: "ready_to_test", updatedAt: 1, lifeId: "l1", project: { id: "p1", name: "Site" } };

test("review: approve keeps a finished task and marks it accepted (LIFE completed); send back reopens it and clears approval", () => {
  const a = reviewTask(done, "approve", 50);
  assert.ok(a.ok);
  assert.deepEqual([a.value.status, a.value.acceptedAt, a.value.updatedAt, a.value.lifeId], ["ready_to_test", 50, 50, "l1"]);
  assert.equal(lifeStatusOfTask(a.value), "completed");
  assert.equal(lifeStatusOfTask(done), "action", "unapproved finished work still waits on the owner in LIFE");
  const b = reviewTask(a.value, "send_back", 60);
  assert.ok(b.ok);
  assert.deepEqual([b.value.status, b.value.acceptedAt], ["in_progress", undefined]);
  assert.equal(lifeStatusOfTask(b.value), "active_mind");
  const no = reviewTask({ ...done, status: "in_progress" }, "approve", 70);
  assert.equal(no.ok, false);
});

test("approval is the owner's: it survives a reload and an unchanged re-list, the model cannot set it, and reopening drops it", () => {
  const accepted = { ...done, acceptedAt: 50 };
  assert.equal(loadTasks([accepted])[0].acceptedAt, 50);
  const relist = checkTaskList([{ id: "t1", title: "Landing copy", status: "ready_to_test" }], 99, [accepted]);
  assert.ok(relist.ok);
  assert.equal(relist.value[0].acceptedAt, 50);
  const fake = checkTask({ id: "t2", title: "x", status: "ready_to_test", acceptedAt: 1 }, 9);
  assert.ok(fake.ok);
  assert.equal(fake.value.acceptedAt, undefined, "the model cannot approve its own work");
  const reopened = checkTaskList([{ id: "t1", title: "Landing copy", status: "in_progress" }], 99, [accepted]);
  assert.ok(reopened.ok);
  assert.equal(reopened.value[0].acceptedAt, undefined);
});
