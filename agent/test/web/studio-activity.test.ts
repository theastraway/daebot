import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
// @ts-expect-error plain browser module
import { bubbleText, bubbleFit, contextTone, contextText, botSpend, islandSpend, islandSpendText, finishedSince, chimeNotes, playChime } from "../../web/studio-activity.js";

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../web/${p}`, import.meta.url)), "utf8");
const cap = (usd: number | null, period: string, spent: number, over: Record<string, unknown> = {}) => ({ cap: usd ? { usd, period, alertPct: 80 } : null, spentUsd: spent, pct: usd ? (100 * spent) / usd : null, reached: !!usd && spent >= usd, alert: false, ...over });

test("bubble line: the live activity, Waiting on you when blocked, nothing when idle", () => {
  assert.equal(bubbleText({ status: "working", activity: { doing: "Running tests", kind: "work" } }), "Running tests");
  assert.equal(bubbleText({ status: "blocked", activity: { doing: "Running tests", kind: "work" } }), "Waiting on you");
  assert.equal(bubbleText({ status: "working", activity: { doing: "x", kind: "need" } }), "Waiting on you");
  assert.equal(bubbleText({ status: "working" }), "", "no live line, no made-up bubble");
  assert.equal(bubbleText({ status: "idle" }), "");
  assert.equal(bubbleText(null), "");
});

test("bubble fit: clipped with an ellipsis to the desk's room, never over 30 characters", () => {
  const long = "Reading g2.com/products/acme/reviews/page/2";
  const f = bubbleFit(long, 1, 146);
  assert.ok(f.text.length <= 30 && f.text.endsWith("…"));
  assert.equal(bubbleFit("Running tests", 1, 146).text, "Running tests");
  assert.ok(bubbleFit(long, 1, 40).text.length >= 10, "a tight island still says something");
  assert.ok(bubbleFit("x", 0.2, 10).f >= 9, "the font has a floor");
});

test("context: tone from what is left; the text names the real counts", () => {
  assert.equal(contextTone(75), "ok"); assert.equal(contextTone(25), "low"); assert.equal(contextTone(8), "empty"); assert.equal(contextTone(undefined), null);
  assert.equal(contextText({ contextLeft: 38, contextUsed: 79_400, contextWindow: 128_000 }), "38% context left (79k of 128k tokens)");
  assert.equal(contextText({}), "");
});

test("spend: per bot by slug, only with a cap or spend; the main Daebot has none of its own", () => {
  const caps = { bots: { forge: cap(20, "weekly", 17.6), quill: cap(null, "monthly", 0.84), idle: cap(null, "monthly", 0) } };
  assert.equal(botSpend(caps, { id: "b-forge", slug: "forge" }).cap.usd, 20);
  assert.equal(botSpend(caps, { id: "b-quill", slug: "quill" }).spentUsd, 0.84);
  assert.equal(botSpend(caps, { id: "b-idle", slug: "idle" }), null);
  assert.equal(botSpend(caps, { id: "main", slug: "main" }), null);
  assert.equal(botSpend(null, { id: "b-forge", slug: "forge" }), null, "no MIND billing: no bars");
});

test("island rollup: sum against the caps when they share a period, spend only when they do not; tone from the worst", () => {
  const same = islandSpend([cap(20, "weekly", 17.6), cap(2, "weekly", 2.05), cap(null, "weekly", 0.4)]);
  assert.deepEqual([same.cap, same.period, same.pct, same.tone, same.reached], [22, "weekly", 89, "empty", 1]);
  assert.equal(islandSpendText(same), "$20.05 of $22 weekly");
  const ok = islandSpend([cap(5, "monthly", 1)]);
  assert.deepEqual([ok.pct, ok.tone], [20, "ok"]);
  assert.equal(islandSpend([cap(10, "monthly", 8.5)]).tone, "low");
  const mixed = islandSpend([cap(5, "monthly", 1), cap(5, "weekly", 1)]);
  assert.deepEqual([mixed.cap, mixed.pct], [null, null]);
  assert.equal(islandSpendText(mixed), "$2 spent");
  assert.equal(islandSpend([null, undefined]), null);
});

test("finished since: only tasks that moved to ready to test", () => {
  const prev = { tasks: [{ sessionId: "s", id: "1", status: "in_progress" }, { sessionId: "s", id: "2", status: "ready_to_test" }] };
  const next = { tasks: [{ sessionId: "s", id: "1", status: "ready_to_test" }, { sessionId: "s", id: "2", status: "ready_to_test" }, { sessionId: "s", id: "3", status: "ready_to_test" }] };
  assert.deepEqual(finishedSince(prev, next).map((t: { id: string }) => t.id), ["1"]);
  assert.deepEqual(finishedSince(null, next), [], "the first load never chimes");
});

test("chime: generated sine tones, soft and short; no audio support means no sound and no error", () => {
  assert.equal(chimeNotes("done").length, 3);
  assert.ok(chimeNotes("need")[0].hz > chimeNotes("need")[1].hz, "the need call falls");
  const made: { type?: string; hz?: number; peak: number }[] = [];
  class FakeCtx {
    state = "running"; currentTime = 0; destination = {};
    createOscillator() { const o = { type: "", frequency: { value: 0 }, connect() {}, start() {}, stop() {} }; made.push(o as never); return o; }
    createGain() { const g = { gain: { setValueAtTime() {}, exponentialRampToValueAtTime(v: number) { if (v > 0.001) made[made.length - 1].peak = v; } }, connect() {} }; return g; }
  }
  assert.equal(playChime("done", FakeCtx), true);
  assert.equal(made.length, 3);
  assert.ok(made.every((o) => o.type === "sine" && o.peak <= 0.06));
});

test("wiring: studio.js only hooks the module; the chime waits for the bell; the new CSS uses theme variables only", () => {
  const js = read("studio.js");
  assert.match(js, /from "\.\/studio-activity\.js"/);
  assert.match(js, /if \(st\.seenNeeds && st\.notify[\s\S]{0,200}playChime\("need"\)/, "the chime sits behind the bell toggle");
  assert.match(js, /why\.includes\("activity"\)\) void loadLive\(\)/, "an activity frame reads only /studio/live");
  assert.match(js, /r !== "activity"\)\) void load\(\)/, "and does not reload the whole floor");
  const css = read("style.css");
  const block = css.slice(css.indexOf("/* ---------- Studio: live activity bubbles"));
  assert.ok(block.length > 200);
  assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/, "no hard-coded hex colours");
  assert.match(block, /prefers-reduced-motion: reduce/);
});
