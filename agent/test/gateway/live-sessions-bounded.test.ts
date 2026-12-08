// daebot.live OOM, Dec 2026: routine runs, Company Autopilot cycles and bot-to-bot DMs each left a live session in memory for 6 hours after
// their turn. live= climbed ~2/min, the 256 MB heap filled and the process crashed (exit 134) five times in two weeks. These tests pin the fix:
// unattended threads leave memory soon after their turn, and near the heap limit idle sessions are shed.
import test from "node:test";
import assert from "node:assert/strict";
import { SessionManager, BACKGROUND_IDLE_MS, PRESSURE_IDLE_MS, OPEN_GRACE_MS } from "../../src/gateway/sessions.ts";
import type { AgentSession, Runtime } from "../../src/types.ts";

function rt(closed: string[]): Runtime {
  let n = 0;
  return {
    listSessions: () => [],
    async openSession(o): Promise<AgentSession> {
      const id = o.resumeId ?? `s${++n}`;
      return { id, surface: o.surface, violations: () => [], close: async () => { closed.push(id); }, send: async function* () { yield { type: "done", finalText: "ok" }; } };
    },
  };
}

test("N routine, autopilot and bot-DM threads that ran a turn return live to 0 after BACKGROUND_IDLE_MS; people's chats stay", async () => {
  const closed: string[] = [];
  const logs: string[] = [];
  const m = new SessionManager(rt(closed), { sweepMs: 1e9, heap: () => ({ used: 10, limit: 100 }), log: (l) => logs.push(l) });
  const N = 200;
  for (let i = 0; i < N; i++) {
    const kind = i % 3;
    const ls = kind === 0 ? await m.open({ surface: "routine", resumeId: `r${i}`, owner: `u${i % 7}`, bot: "b1" })
      : kind === 1 ? await m.open({ surface: "bot", resumeId: `d${i}`, owner: `u${i % 7}`, bot: "b2", peer: "main" })
      : await m.open({ surface: "web", resumeId: `w${i}`, owner: `u${i % 7}`, bot: "b3", peer: "b4" });
    await m.turn(ls.id, "cycle", () => {});
  }
  const person = await m.open({ surface: "web", owner: "alice" });
  await m.turn(person.id, "hi", () => {});
  assert.equal(m.count(), N + 1);
  assert.equal(m.backgroundCount(), N);
  await m.sweep(Date.now() + BACKGROUND_IDLE_MS - 60_000);
  assert.equal(m.count(), N + 1, "a thread that just ran is kept for its next turn");
  await m.sweep(Date.now() + BACKGROUND_IDLE_MS + 1_000);
  assert.equal(m.backgroundCount(), 0, "every unattended thread left memory");
  assert.equal(m.count(), 1, "the person's chat is untouched by the background idle limit");
  assert.equal(closed.length, N);
  assert.deepEqual(logs, [], "no memory-pressure line while the heap is fine");
  await m.closeAll();
});

test("a background thread mid-turn is never closed, and it reopens from its id on the next run", async () => {
  const closed: string[] = [];
  const m = new SessionManager(rt(closed), { sweepMs: 1e9, heap: () => ({ used: 10, limit: 100 }) });
  const ls = await m.open({ surface: "routine", resumeId: "r1", owner: "u", bot: "b" });
  ls.busy = true;
  await m.sweep(Date.now() + BACKGROUND_IDLE_MS * 3);
  assert.equal(m.count(), 1);
  ls.busy = false;
  await m.sweep(Date.now() + BACKGROUND_IDLE_MS * 3);
  assert.equal(m.count(), 0);
  const again = await m.open({ surface: "routine", resumeId: "r1", owner: "u", bot: "b" });
  assert.equal(again.id, "r1");
  await m.closeAll();
});

test("near the heap limit the sweep sheds idle sessions (unattended first), keeps one mid-turn, and logs it", async () => {
  const closed: string[] = [];
  const logs: string[] = [];
  let used = 10;
  const m = new SessionManager(rt(closed), { sweepMs: 1e9, heap: () => ({ used, limit: 100 }), log: (l) => logs.push(l) });
  const web = await m.open({ surface: "web", owner: "a" });
  await m.turn(web.id, "hi", () => {});
  const bg = await m.open({ surface: "routine", resumeId: "r", owner: "a", bot: "b" });
  await m.turn(bg.id, "x", () => {});
  const busy = await m.open({ surface: "web", owner: "a" });
  busy.busy = true;
  const later = Date.now() + Math.max(PRESSURE_IDLE_MS, OPEN_GRACE_MS) + 1_000;
  await m.sweep(later);
  assert.equal(m.count(), 3, "below the pressure line nothing used recently is closed");
  used = 70;
  await m.sweep(later);
  assert.deepEqual(closed.sort(), [bg.id, web.id].sort());
  assert.ok(m.get(busy.id), "a turn in flight is never cut");
  assert.match(logs.join(""), /^memory pressure heap=\d+MB of \d+MB: closed 2 idle live sessions, 1 left\n$/);
  busy.busy = false;
  await m.closeAll();
});
