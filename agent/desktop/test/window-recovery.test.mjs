import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { keepWindowAlive } from "../src/lib/window-recovery.mjs";

const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function rig({ answer = () => true, reload } = {}) {
  const wc = new EventEmitter();
  Object.assign(wc, {
    crashed: false, loading: false, destroyed: false, killed: 0,
    isDestroyed: () => wc.destroyed, isCrashed: () => wc.crashed, isLoading: () => wc.loading, isDevToolsOpened: () => false,
    executeJavaScript: (code) => answer(code),
    forcefullyCrashRenderer() { wc.killed += 1; wc.emit("render-process-gone", {}, { reason: "killed", exitCode: 9 }); },
  });
  let clock = 1_000_000;
  let timers = [];
  const waits = [];
  let loads = 0;
  const api = keepWindowAlive({
    wc, now: () => clock,
    reload: () => { loads += 1; return reload?.(loads); },
    setTimer: (fn, ms) => { const t = { fn, at: clock + ms }; timers.push(t); waits.push(ms); return t; },
    clearTimer: (t) => { timers = timers.filter((x) => x !== t); },
  });
  const pass = async (ms) => {
    const end = clock + ms;
    for (;;) {
      await settle();
      const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter((t) => t !== next);
      clock = Math.max(clock, next.at);
      next.fn();
    }
    clock = end;
    await settle();
  };
  return { wc, api, pass, waits, loads: () => loads };
}

test("a dead renderer is loaded again at once", async () => {
  const r = rig();
  r.wc.emit("render-process-gone", {}, { reason: "oom", exitCode: 5 });
  await r.pass(0);
  assert.equal(r.loads(), 1);
});

test("a renderer that died unnoticed is loaded again when the window is shown", async () => {
  const r = rig();
  r.wc.crashed = true;
  await r.api.check();
  await r.pass(0);
  assert.equal(r.loads(), 1);
});

test("an empty page is loaded again; a painted or loading one is left alone", async () => {
  const empty = rig({ answer: () => Promise.resolve(false) });
  await empty.api.check();
  await empty.pass(0);
  assert.equal(empty.loads(), 1);
  const fine = rig({ answer: () => Promise.resolve(true) });
  await fine.api.check();
  await fine.pass(60_000);
  assert.equal(fine.loads(), 0);
  const loading = rig({ answer: () => Promise.resolve(false) });
  loading.wc.loading = true;
  await loading.api.check();
  await loading.pass(60_000);
  assert.equal(loading.loads(), 0);
});

test("repeated crashes back off to every 30 s and never stop trying", async () => {
  const r = rig();
  for (let i = 0; i < 8; i++) { r.wc.emit("render-process-gone", {}, { reason: "crashed" }); await r.pass(30_000); }
  assert.equal(r.loads(), 8);
  assert.deepEqual(r.waits.slice(0, 6), [0, 1_000, 3_000, 10_000, 30_000, 30_000]);
});

test("a reload that fails is tried again", async () => {
  const r = rig({ reload: (n) => (n < 3 ? Promise.reject(new Error("no")) : Promise.resolve()) });
  r.wc.emit("render-process-gone", {}, { reason: "crashed" });
  await r.pass(60_000);
  assert.equal(r.loads(), 3);
});

test("a page frozen for 30 s is replaced; one that wakes up is kept", async () => {
  const dead = rig({ answer: () => new Promise(() => {}) });
  dead.wc.emit("unresponsive");
  await dead.pass(31_000);
  assert.equal(dead.wc.killed, 1);
  assert.equal(dead.loads(), 1);
  const slow = rig({ answer: () => new Promise(() => {}) });
  slow.wc.emit("unresponsive");
  await slow.pass(10_000);
  slow.wc.emit("responsive");
  await slow.pass(60_000);
  assert.equal(slow.wc.killed, 0);
});

test("replaced loads, sub-frame failures and closed windows are ignored", async () => {
  const r = rig();
  r.wc.emit("did-fail-load", {}, -3, "", "", true);
  r.wc.emit("did-fail-load", {}, -105, "", "", false);
  await r.pass(60_000);
  assert.equal(r.loads(), 0);
  r.wc.emit("did-fail-load", {}, -102, "", "", true);
  r.wc.destroyed = true;
  r.wc.emit("destroyed");
  await r.pass(60_000);
  assert.equal(r.loads(), 0);
});

test("the main window uses it and checks itself whenever it is shown or focused", () => {
  const src = readFileSync(new URL("../src/main.mjs", import.meta.url), "utf8");
  assert.match(src, /winRecovery = keepWindowAlive\(/);
  assert.match(src, /win\.on\("show",[^\n]*winRecovery\?\.check\(\)/);
  assert.match(src, /win\.on\("focus",[^\n]*winRecovery\?\.check\(\)/);
});
