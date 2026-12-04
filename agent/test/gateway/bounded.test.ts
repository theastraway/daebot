import { test } from "node:test";
import assert from "node:assert/strict";
import { capSet } from "../../src/gateway/bounded.ts";
import { createLoadMeter, drainTimings, loadLine, noteTiming, startLoadLog } from "../../src/gateway/load.ts";
import { readFileSync } from "node:fs";

test("capSet keeps a map at its cap, dropping the least recently written entries", () => {
  const m = new Map<string, number>();
  for (let i = 0; i < 10; i++) capSet(m, `u${i}`, i, 5);
  assert.deepEqual([...m.keys()], ["u5", "u6", "u7", "u8", "u9"]);
  capSet(m, "u5", 50, 5); // re-written: now the newest
  capSet(m, "u10", 10, 5);
  assert.deepEqual([...m.keys()], ["u7", "u8", "u9", "u5", "u10"]);
  assert.equal(m.get("u5"), 50);
});

test("per-user caches and counters in the gateway are capped (they used to grow with every user ever seen)", () => {
  const src = (f: string) => readFileSync(new URL(`../../src/gateway/${f}`, import.meta.url), "utf8");
  assert.match(src("autopilot.ts"), /capSet\(projCache,/);
  assert.match(src("routines.ts"), /capSet\(nudges,/); assert.match(src("routines.ts"), /capSet\(appsCache,/); assert.match(src("routines.ts"), /capSet\(lastBadSig,/);
  assert.match(src("shared-threads.ts"), /capSet\(this\.lists,/); assert.match(src("shared-threads.ts"), /capSet\(this\.mids,/);
  assert.match(src("voice.ts"), /capSet\(this\.hits,/);
  assert.doesNotMatch(src("voice.ts"), /this\.hits\.set\(/);
});

test("the load line: memory, sessions, streams and event loop delay in one log line, nothing per user", () => {
  const m = createLoadMeter();
  const s = m.snapshot({ liveSessions: 41, busySessions: 3, streams: 17 });
  m.stop();
  assert.ok(s.rssMb > 0 && s.heapMb > 0);
  assert.match(loadLine(s), /^load rss=\d+MB heap=\d+MB live=41 busy=3 streams=17 loop p50=[\d.]+ms p99=[\d.]+ms max=[\d.]+ms up=\d+m$/);
});

test("timings between load lines: p50/p95 per name, bounded, cleared once drained", () => {
  drainTimings();
  for (const ms of [100, 200, 300, 400, 2000]) noteTiming("tts_first_byte", ms);
  noteTiming("speech_writer", 900); noteTiming("bad", NaN); noteTiming("neg", -1);
  assert.equal(drainTimings(), "speech_writer n=1 p50=900ms p95=900ms tts_first_byte n=5 p50=300ms p95=2000ms");
  assert.equal(drainTimings(), "");
  for (let i = 0; i < 100; i++) noteTiming(`name${i}`, 1);
  assert.ok(drainTimings().split(" n=").length - 1 <= 32, "at most 32 timing names");
});

test("the load log: a first line soon after boot, then on the timer, and a final line on stop that carries the pending timings", async () => {
  const lines: string[] = [];
  const log = startLoadLog({ write: (l) => lines.push(l), inputs: () => ({ liveSessions: 2, busySessions: 0, streams: 1 }), firstMs: 20, everyMs: 60_000 });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(lines.length, 1, "first line after firstMs, not after the 5-minute timer");
  assert.match(lines[0], /^load rss=\d+MB .* live=2 busy=0 streams=1 .*\n$/);
  noteTiming("tts_first_byte", 410);
  log.emit("final");
  assert.match(lines[1], / final \| tts_first_byte n=1 p50=410ms p95=410ms\n$/);
  log.stop();
  const gw = readFileSync(new URL("../../src/gateway/index.ts", import.meta.url), "utf8");
  assert.match(gw, /process\.once\("SIGTERM", onTerm\)/, "hosted prints the final line on SIGTERM");
  assert.match(gw, /loadLog\?\.emit\("final"\)[\s\S]{0,120}process\.kill\(process\.pid, "SIGTERM"\)/, "then stops as before");
});
