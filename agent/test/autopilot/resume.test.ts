import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AutopilotStore, RESUME_WINDOW_MS } from "../../src/autopilot/store.ts";
import { createAutopilot, RESUME_ALREADY } from "../../src/gateway/autopilot.ts";
import { RoutineHub } from "../../src/routines/store.ts";
import { RoutineRunner } from "../../src/routines/runner.ts";

const T = Date.parse("2026-11-29T17:05:00Z"); // 12:05 New York

test("store: a running cycle stamped by a dead process is interrupted; too-old ones close; this process's own never are", () => {
  const dir = mkdtempSync(join(tmpdir(), "ap-resume-"));
  const dead = new AutopilotStore(dir, "u_co", "boot-dead");
  dead.begin("cycle:2026-11-29T12", T - 60_000);
  dead.begin("cycle:2026-11-29T08", T - RESUME_WINDOW_MS - 60_000);
  const live = new AutopilotStore(dir, "u_co", "boot-live");
  const got = live.interrupted(T);
  assert.deepEqual(got.map((c) => c.key), ["cycle:2026-11-29T12"]);
  assert.equal(live.data.cycles.find((c) => c.key === "cycle:2026-11-29T08")!.status, "error", "a cycle older than the window is closed, not resumed");
  live.markResumed("cycle:2026-11-29T12", T);
  assert.deepEqual(live.interrupted(T), [], "a record resumes once");
  // the resumed run may claim the same hour again
  assert.deepEqual(live.begin("cycle:2026-11-29T12", T), { ok: true });
  assert.deepEqual(live.interrupted(T), [], "the new run belongs to this process");
  // and a restart while it runs makes it interrupted again for the next process
  assert.deepEqual(new AutopilotStore(dir, "u_co", "boot-next").interrupted(T + 60_000).map((c) => c.key), ["cycle:2026-11-29T12"]);
});

function rig(o: { enabled?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ap-resume-gw-"));
  let t = T;
  const hub = new RoutineHub(dir, { now: () => t });
  const runs: { owner: string; mode: string; source: string }[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const runner = new RoutineRunner({
    hub, now: () => t, jitterMs: 0,
    runTurn: async () => ({ ok: true, threadId: "", finalText: "" }),
    state: () => ({ threads: [], board: [] }), ownerOk: (s) => s,
    autopilot: async (a) => { runs.push({ owner: a.owner, mode: a.mode, source: a.source }); await gate; return { ok: true, summary: "delegated 3" }; },
  });
  const book = hub.book("u_co", "b_000000000001");
  const r = book.add({ name: "Company autopilot", kind: "timed", expression: "0 8,12,16 * * *", tz: "America/New_York", autopilot: "cycle", prompt: "cycle", enabled: o.enabled ?? true });
  const ap = createAutopilot({
    hub, runner: () => runner, runTurn: async () => ({ ok: true, threadId: "", finalText: "" }),
    bots: () => [{ id: "b_000000000001", slug: "co-ceo", name: "CEO", purpose: "Runs the company" }], username: () => "Co",
    readJson: async () => ({}), sendJson: () => {}, now: () => t,
  });
  return { dir, hub, runner, ap, book, routine: r, runs, release: () => release(), setClock: (x: number) => { t = x; } };
}

test("a cycle a deploy cut off resumes on its own after the restart, once, through the runner", async () => {
  const r = rig();
  // the previous process claimed the 12:00 cycle and died mid-way (a deploy)
  new AutopilotStore(r.dir, "u_co", "boot-dead").begin("cycle:2026-11-29T12", T - 3 * 60_000);
  const out = r.ap.resumeInterrupted();
  assert.deepEqual(out.map((x) => [x.owner, x.mode, x.key, x.started]), [["u_co", "cycle", "cycle:2026-11-29T12", true]]);
  await new Promise((res) => setImmediate(res));
  assert.deepEqual(r.runs, [{ owner: "u_co", mode: "cycle", source: "manual" }]);
  // a second pass while it runs does nothing (the record was closed before the run started)
  assert.deepEqual(r.ap.resumeInterrupted(), []);
  r.release();
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(r.book.get(r.routine.id)!.lastStatus, "ok");
  assert.match(r.ap.storeOf("u_co").data.cycles.find((c) => c.key === "cycle:2026-11-29T12")!.summary ?? "", /resumed automatically/);
  assert.deepEqual(r.ap.resumeInterrupted(), [], "nothing left to resume");
});

test("a restart with many cut-off cycles resumes two at a time; the rest wait and take a free place", async () => {
  const r = rig();
  const owners = ["u_co", "u_c2", "u_c3", "u_c4", "u_c5"];
  for (const o of owners.slice(1)) r.hub.book(o, "b_000000000001").add({ name: "Company autopilot", kind: "timed", expression: "0 8,12,16 * * *", tz: "America/New_York", autopilot: "cycle", prompt: "cycle", enabled: true });
  for (const o of owners) new AutopilotStore(r.dir, o, "boot-dead").begin("cycle:2026-11-29T12", T - 3 * 60_000);
  const first = r.ap.resumeInterrupted();
  assert.equal(first.filter((x) => x.started).length, 2);
  assert.deepEqual(first.filter((x) => !x.started).map((x) => x.why), Array(3).fill("waiting for a free place"));
  await new Promise((res) => setImmediate(res));
  assert.equal(r.runs.length, 2);
  assert.equal(r.ap.resumeInterrupted().filter((x) => x.started).length, 0, "both places are taken");
  r.release();
  for (let i = 0; i < 4; i++) { await new Promise((res) => setTimeout(res, 20)); r.ap.resumeInterrupted(); }
  await new Promise((res) => setTimeout(res, 20));
  assert.deepEqual(r.runs.map((x) => x.owner).sort(), [...owners].sort(), "every company ran, each once");
});

test("scheduled cycles due at the same hour start three at a time; every company still runs once", async () => {
  const r = rig();
  const owners = ["u_co", "u_c2", "u_c3", "u_c4", "u_c5"];
  for (const o of owners.slice(1)) r.hub.book(o, "b_000000000001").add({ name: "Company autopilot", kind: "timed", expression: "0 8,12,16 * * *", tz: "America/New_York", autopilot: "cycle", prompt: "cycle", enabled: true });
  const at = Date.parse("2026-11-29T21:00:30Z"); // 16:00:30 New York: all five are due
  r.setClock(at);
  void r.runner.tick(at);
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(r.runs.length, 3);
  void r.runner.tick(at + 15_000);
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(r.runs.length, 3, "the others wait while three are going");
  r.release();
  await new Promise((res) => setTimeout(res, 20));
  await r.runner.tick(at + 30_000);
  await r.runner.tick(at + 45_000);
  assert.deepEqual(r.runs.map((x) => x.owner).sort(), [...owners].sort(), "every company ran, each once");
});

test("a turned-off autopilot is not resumed; nothing interrupted means nothing runs", () => {
  const none = rig();
  assert.deepEqual(none.ap.resumeInterrupted(), []);
  assert.equal(none.runs.length, 0);
  const off = rig({ enabled: false });
  new AutopilotStore(off.dir, "u_co", "boot-dead").begin("cycle:2026-11-29T12", T - 60_000);
  const out = off.ap.resumeInterrupted();
  assert.equal(out[0].started, false);
  assert.equal(out[0].why, "turned off");
  assert.equal(off.runs.length, 0);
  assert.deepEqual(off.ap.resumeInterrupted(), [], "closed, not retried forever");
});


test("v7 gateway: the lane's routine access finds, lists and changes a company's own routine on the real routine store; the autopilot's own is locked", () => {
  const { hub, ap, book, routine } = rig();
  const other = hub.book("u_other", "b_000000000009").add({ name: "Post drafts", kind: "timed", expression: "0 * * * *", tz: "America/New_York", prompt: "other company", enabled: true });
  const mine = book.add({ name: "Post drafts", kind: "timed", expression: "0 * * * *", tz: "America/New_York", prompt: "Draft the post.", enabled: true });
  const R = ap.laneRoutines("u_co");
  const bots = ["b_000000000001"];
  assert.deepEqual(R.list!(bots).map((r) => [r.name, r.locked]).sort(), [["Company autopilot", true], ["Heartbeat", true], ["Post drafts", false]]);
  const f = R.find!("post drafts", bots)!;
  assert.equal(f.id, mine.id);
  assert.equal(R.find!(other.id, bots), null, "another company's routine is never found");
  assert.equal(R.find!(routine.id, bots)!.locked, true);
  R.update!(mine.id, { enabled: false, expression: "0 9 * * 1", prompt: "Write the weekly draft document." });
  const after = book.get(mine.id)!;
  assert.equal(after.enabled, false);
  assert.equal(after.timing!.expression, "0 9 * * 1");
  assert.equal(after.prompt, "Write the weekly draft document.");
  assert.throws(() => R.update!(routine.id, { enabled: false }), /not changed by the lane/);
  assert.throws(() => R.update!(other.id, { enabled: false }), /not this company's routine/);
  assert.equal(hub.book("u_other", "b_000000000009").get(other.id)!.enabled, true);
});

/** On disk before this process starts: `owner`'s cycle was cut, resumed by a middle process at `resumedAt`, and that resumed run (a new key)
 * was cut again at `cutAt`. */
function cutTwice(dir: string, owner: string, resumedAt: number, cutAt: number): void {
  new AutopilotStore(dir, owner, "boot-a").begin("cycle:2026-11-29T08", resumedAt - 5 * 60_000);
  const mid = new AutopilotStore(dir, owner, "boot-b");
  mid.markResumed("cycle:2026-11-29T08", resumedAt);
  mid.begin("cycle:2026-11-29T09", cutAt);
}

test("a resumed cycle cut off again is not started over a second time inside the window (Dec 28: 12-17 runs per company)", async () => {
  const r = rig();
  r.hub.book("u_c2", "b_000000000001").add({ name: "Company autopilot", kind: "timed", expression: "0 8,12,16 * * *", tz: "America/New_York", autopilot: "cycle", prompt: "cycle", enabled: true });
  cutTwice(r.dir, "u_co", T - 40 * 60_000, T - 20 * 60_000);
  new AutopilotStore(r.dir, "u_c2", "boot-b").begin("cycle:2026-11-29T12", T - 3 * 60_000);
  const out = r.ap.resumeInterrupted();
  const co = out.find((x) => x.owner === "u_co")!;
  assert.equal(co.started, false);
  assert.equal(co.why, RESUME_ALREADY);
  assert.equal(out.find((x) => x.owner === "u_c2")!.started, true, "another company's first cut-off still resumes");
  await new Promise((res) => setImmediate(res));
  assert.deepEqual(r.runs.map((x) => x.owner), ["u_c2"]);
  const rec = r.ap.storeOf("u_co").data.cycles.find((c) => c.key === "cycle:2026-11-29T09")!;
  assert.equal(rec.status, "error");
  assert.match(rec.summary ?? "", /not resumed/);
  assert.deepEqual(r.ap.resumeInterrupted().filter((x) => x.owner === "u_co"), [], "closed, not retried on later passes");
  r.release();
});

test("an earlier resume outside the 3-hour window does not block a new one", async () => {
  const r = rig();
  cutTwice(r.dir, "u_co", T - 4 * 60 * 60_000, T - 10 * 60_000);
  const out = r.ap.resumeInterrupted();
  assert.deepEqual(out.map((x) => [x.owner, x.key, x.started]), [["u_co", "cycle:2026-11-29T09", true]]);
  r.release();
});
