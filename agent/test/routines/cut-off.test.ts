// Jan 1 2027: a deploy stopped a scheduled "Health check" 25 seconds in. It never finished and waited for its next slot. A run that had only
// read starts again in the next process; a run that may have changed something never repeats.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CUT_OFF_MAX, CUT_OFF_WINDOW_MS, LOOK_ONLY_TOOL } from "../../src/routines/runner.ts";
import type { RoutineHub } from "../../src/routines/store.ts";
import { BOT, OWNER, rig } from "./rig.ts";
import { holdEventLoop } from "../support/hold-event-loop.ts";

holdEventLoop();
const MIN = 60_000;
const add = (hub: RoutineHub) => hub.book(OWNER, BOT).add({ name: "Health check", prompt: "check the sites", kind: "timed", timing: { expression: "0 */2 * * *", tz: "UTC" } });

/** A process whose run called `tools` and is still going. */
async function cutOff(tools: string[], o: { dir?: string; t0?: number; resume?: boolean } = {}) {
  const r: ReturnType<typeof rig> = rig({ dir: o.dir, t0: o.t0, deps: { async runTurn(a) {
    r.turns.push({ thread: a.thread, text: a.text });
    for (const t of tools) a.onActivity?.({ type: "toolStart", tool: t, sig: t });
    return new Promise(() => {});
  } } });
  let id = "";
  if (o.resume) { r.hub.book(OWNER, BOT); r.runner.resumeCutOff(); }
  else { id = add(r.hub).id; r.clock.t += 120 * MIN; void r.runner.tick(r.clock.t); }
  await new Promise((res) => setImmediate(res));
  return { ...r, id };
}

test("a run a deploy stopped starts again once in the next process, and says why", async () => {
  const a = await cutOff(["web_fetch", "render__list_services", "mind_query"]);
  assert.equal(a.runner.markShutdown(), 1);
  const b = rig({ dir: a.dir, t0: a.clock.t + 2 * MIN });
  b.hub.book(OWNER, BOT);
  assert.deepEqual(b.runner.resumeCutOff().map((x) => x.started), [true]);
  assert.deepEqual(b.runner.resumeCutOff(), []);
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(b.turns.length, 1);
  assert.match(b.turns[0]!.text, /an update stopped the last run before it finished/);
  const r = b.hub.book(OWNER, BOT).get(a.id)!;
  assert.equal(r.lastStatus, "ok");
  assert.equal(r.runs!.at(-1)!.source, "restart");
  assert.equal(r.cutOff, undefined);
});

test("a run that may have changed something is never repeated", async () => {
  for (const tool of ["mind_remember", "bash", "mind_mail", "studio_counter", "github__create_issue", "some_new_tool"]) {
    const a = await cutOff(["web_fetch", tool]);
    assert.equal(a.runner.markShutdown(), 0, tool);
    const b = rig({ dir: a.dir, t0: a.clock.t + MIN });
    b.hub.book(OWNER, BOT);
    assert.deepEqual(b.runner.resumeCutOff(), [], tool);
  }
});

test("not started again: a crash, a finished run, a turned-off routine, an old note, a run that is due anyway", async () => {
  const crash = await cutOff(["web_fetch"]);
  const c2 = rig({ dir: crash.dir, t0: crash.clock.t + MIN }); c2.hub.book(OWNER, BOT);
  assert.deepEqual(c2.runner.resumeCutOff(), []);

  const done = rig(); add(done.hub); done.clock.t += 120 * MIN; await done.runner.tick(done.clock.t);
  assert.equal(done.runner.markShutdown(), 0);

  const off = await cutOff([]); off.runner.markShutdown();
  const o2 = rig({ dir: off.dir, t0: off.clock.t + MIN }); o2.hub.book(OWNER, BOT).update(off.id, { enabled: false });
  assert.deepEqual(o2.runner.resumeCutOff().map((x) => x.why), ["turned off"]);

  const old = await cutOff([]); old.runner.markShutdown();
  const l2 = rig({ dir: old.dir, t0: old.clock.t + CUT_OFF_WINDOW_MS + MIN }); l2.hub.book(OWNER, BOT);
  assert.deepEqual(l2.runner.resumeCutOff().map((x) => x.why), ["too old"]);

  const near = await cutOff([]); near.runner.markShutdown();
  const n2 = rig({ dir: near.dir, t0: near.clock.t + 115 * MIN }); n2.hub.book(OWNER, BOT);
  assert.deepEqual(n2.runner.resumeCutOff().map((x) => x.why), ["its next run is about to start"]);
  assert.equal(o2.turns.length + l2.turns.length + n2.turns.length, 0);
});

test("deploys close together: at most CUT_OFF_MAX restarts in a row", async () => {
  let p = await cutOff(["web_fetch"]);
  for (let i = 1; i <= CUT_OFF_MAX; i++) {
    assert.equal(p.runner.markShutdown(), 1, `deploy ${i}`);
    p = await cutOff(["web_fetch"], { dir: p.dir, t0: p.clock.t + MIN, resume: true });
    assert.equal(p.turns.length, 1, `restart ${i}`);
  }
  assert.equal(p.runner.markShutdown(), 0);
});

test("the look-only list: reads pass, anything that can act does not", () => {
  for (const t of ["web_fetch", "web_search", "mind_query", "read_file", "github__get_file_contents", "render__list_events"]) assert.ok(LOOK_ONLY_TOOL.test(t), t);
  for (const t of ["bash", "write_file", "edit_file", "terminal", "mind_docs", "mind_todos", "bot_talk", "computer", "github__merge_pull_request", "x__getaway", "mind_query_and_send"]) assert.ok(!LOOK_ONLY_TOOL.test(t), t);
});
