import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { capSet } from "../../src/gateway/bounded.ts";
import { createLoadMeter, loadLine } from "../../src/gateway/load.ts";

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
