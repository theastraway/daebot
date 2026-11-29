// The macOS IOSurface leak fix (Nov 2026): frames from a short-lived capture process, and a guard that stops the feed before WindowServer
// hits its 65535-surface limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ScreenCapture } from "../src/lib/screen-capture.mjs";
import { createMacScreenGrab } from "../src/lib/screen-grab-mac.mjs";
import { HALT_AT, createSurfaceGuard, parseIoclasscount } from "../src/lib/surface-guard.mjs";
import { SIG_LEN } from "../src/lib/screen-frame.mjs";

const img = (w, h, empty = false) => ({
  isEmpty: () => empty, getSize: () => ({ width: w, height: h }), toJPEG: (q) => Buffer.from([0xff, 0xd8, q, 0xff, 0xd9]),
  resize: ({ width, height }) => Object.assign(img(width, height), { toBitmap: () => Buffer.alloc(width * height * 4, 128) }),
});
const tick = async () => { await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); };

function rig(over = {}) {
  const calls = { sources: 0, grabs: [], posts: [], reports: [] };
  const timers = [];
  const cap = new ScreenCapture({
    desktopCapturer: { getSources: async () => { calls.sources++; return []; } },
    screen: { getPrimaryDisplay: () => ({ id: 1, size: { width: 1920, height: 1080 }, scaleFactor: 1, bounds: { x: 0, y: 0 } }), getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    getAccess: () => ({ state: "granted" }),
    grab: over.grab ?? (async (a) => { calls.grabs.push(a); return img(a.geo.width, a.geo.height); }),
    post: async (f) => { calls.posts.push(f); },
    report: (s) => calls.reports.push(s),
    setTimer: (fn, ms) => { const t = { fn, ms, off: false, unref() {} }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.off = true; },
  });
  const fire = async () => { const t = timers.filter((x) => !x.off).pop(); assert.ok(t, "a timer is pending"); t.off = true; t.fn(); await tick(); };
  return { cap, calls, timers, fire };
}

test("grab: when a frame source is injected, desktopCapturer.getSources is never called per frame", async () => {
  const { cap, calls, fire } = rig();
  await cap.start();
  await fire(); await fire(); await fire();
  assert.equal(calls.sources, 0, "no getSources calls: that is what leaked IOSurfaces on macOS");
  assert.equal(calls.grabs.length, 3);
  assert.deepEqual([calls.grabs[0].geo.width, calls.grabs[0].geo.height], [1366, 768]);
  assert.equal(calls.posts.length, 3);
  assert.equal(calls.posts[0].sig.length, SIG_LEN);
});

test("grab: an empty picture counts as a failed frame", async () => {
  const { cap, calls, fire } = rig({ grab: async (a) => img(a.geo.width, a.geo.height, true) });
  await cap.start();
  await fire(); await fire(); await fire();
  assert.equal(calls.posts.length, 0);
  assert.match(calls.reports.at(-1).error, /no picture/);
});

test("halt: stops the loop, reports watching:false with the reason, and start() clears it", async () => {
  const { cap, calls, timers, fire } = rig();
  await cap.start();
  await fire();
  const snap = cap.halt("low on screen buffers");
  assert.deepEqual(snap, { watching: false, permission: "granted", fps: 2, error: "low on screen buffers" });
  assert.deepEqual(calls.reports.at(-1), snap);
  assert.equal(timers.filter((t) => !t.off).length, 0, "no frame is scheduled after a halt");
  await cap.start();
  assert.equal(calls.reports.at(-1).error, undefined);
  assert.equal(cap.running, true);
});

test("mac grab: runs screencapture on the main display into a temp file, resizes to the frame size, deletes the file", async () => {
  const runs = [], removed = [];
  let made = null;
  const grab = createMacScreenGrab({
    dir: "/tmp/x",
    execFile: (cmd, args, opts, cb) => { runs.push([cmd, args, opts]); cb(null, "", ""); },
    readFile: (p) => Buffer.from(p),
    removeFile: (p) => removed.push(p),
    nativeImage: { createFromBuffer: (b) => { made = String(b); return img(3840, 1080); } },
  });
  const out = await grab({ geo: { width: 1366, height: 384 } });
  assert.equal(runs[0][0], "/usr/sbin/screencapture");
  assert.deepEqual(runs[0][1].slice(0, 4), ["-x", "-m", "-t", "jpg"]);
  assert.ok(runs[0][2].timeout > 0, "a hung capture cannot stall the loop forever");
  assert.equal(made, runs[0][1][4]);
  assert.deepEqual(out.getSize(), { width: 1366, height: 384 });
  assert.deepEqual(removed, [runs[0][1][4]], "the frame file is deleted right away");
});

test("mac grab: a failed screencapture rejects with its stderr and still deletes the file", async () => {
  const removed = [];
  const grab = createMacScreenGrab({
    dir: "/tmp/x",
    execFile: (_c, _a, _o, cb) => cb(new Error("exit 1"), "", "could not create image from display\n"),
    readFile: () => { throw new Error("should not read"); },
    removeFile: (p) => removed.push(p),
    nativeImage: { createFromBuffer: () => img(1, 1) },
  });
  await assert.rejects(grab({ geo: { width: 10, height: 10 } }), /screencapture failed: could not create image from display/);
  assert.equal(removed.length, 1);
});

test("guard: parses ioclasscount output", () => {
  assert.equal(parseIoclasscount("IOSurface = 13439\n"), 13439);
  assert.equal(parseIoclasscount("garbage"), null);
  assert.equal(parseIoclasscount(undefined), null);
});

test("guard: trips once when the count crosses the threshold while the feed is on, re-arms after it falls", async () => {
  let count = 1000, active = true;
  const highs = [];
  const g = createSurfaceGuard({
    active: () => active,
    onHigh: (n) => highs.push(n),
    execFile: (_c, _a, _o, cb) => cb(null, `IOSurface = ${count}\n`),
  });
  assert.equal(await g.check(), 1000);
  count = HALT_AT + 5;
  await g.check(); await g.check();
  assert.deepEqual(highs, [HALT_AT + 5], "one alert per crossing, not one per check");
  count = 900; await g.check();
  count = HALT_AT; await g.check();
  assert.equal(highs.length, 2);
  active = false; count = 60000;
  assert.equal(await g.check(), null, "does nothing while the feed is off");
  assert.equal(highs.length, 2);
});

test("guard: an ioclasscount failure is ignored, never trips", async () => {
  const highs = [];
  const g = createSurfaceGuard({ active: () => true, onHigh: (n) => highs.push(n), execFile: (_c, _a, _o, cb) => cb(new Error("nope")) });
  assert.equal(await g.check(), null);
  assert.equal(highs.length, 0);
});
