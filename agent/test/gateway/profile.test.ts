import { test } from "node:test";
import assert from "node:assert/strict";
import { startBootProfile, topSelf } from "../../src/gateway/profile.ts";

function burnTheLoop(ms: number): number { let x = 0; const end = performance.now() + ms; while (performance.now() < end) x += Math.sqrt(x + 1); return x; }

test("the boot profile names the function that held the event loop, with its share and time, once", async () => {
  const lines: string[] = [];
  const p = startBootProfile((l) => lines.push(l), { delayMs: 10, durationMs: 400 });
  await new Promise((r) => setTimeout(r, 60));
  burnTheLoop(250);
  await new Promise((r) => setTimeout(r, 500));
  p.stop();
  assert.equal(lines.length, 1, "one line per process");
  assert.match(lines[0]!, /^profile \d+s cpu top: /);
  assert.match(lines[0]!, /\d+\.\d% \d+ms burnTheLoop /, "the busy function is named");
});

test("topSelf: idle and program time are dropped, the rest ranked by self time", () => {
  const prof = { startTime: 0, endTime: 1_000_000, samples: Array(100).fill(1), nodes: [
    { id: 1, callFrame: { functionName: "(idle)", url: "", lineNumber: 0 }, hitCount: 60 },
    { id: 2, callFrame: { functionName: "tick", url: "file:///opt/render/project/src/agent/src/routines/runner.ts", lineNumber: 140 }, hitCount: 30 },
    { id: 3, callFrame: { functionName: "parse", url: "", lineNumber: 0 }, hitCount: 10 },
  ] };
  const top = topSelf(prof);
  assert.equal(top.length, 2);
  assert.match(top[0]!, /^30\.0% 300ms tick .*routines\/runner\.ts:141$/);
  assert.match(top[1]!, /^10\.0% 100ms parse$/);
});

test("topSelf names who called a hot function: the nearest callers in our own code, after node internals", () => {
  const F = (name: string, url: string, line = 0) => ({ functionName: name, url, lineNumber: line });
  const src = "file:///opt/render/project/src/agent/src/";
  const prof = { startTime: 0, endTime: 1_000_000, samples: Array(10).fill(1), nodes: [
    { id: 1, callFrame: F("(root)", ""), children: [2] },
    { id: 2, callFrame: F("tick", `${src}routines/runner.ts`, 140), children: [3] },
    { id: 3, callFrame: F("botBoardRows", `${src}runtime.ts`, 1499), children: [4] },
    { id: 4, callFrame: F("load", `${src}persist.ts`, 160), children: [5] },
    { id: 5, callFrame: F("readFileSync", "node:fs", 472), hitCount: 10 },
  ] };
  assert.match(topSelf(prof)[0]!, /^100\.0% 1000ms readFileSync node:fs:473 <- load .*persist\.ts:161 <- botBoardRows .*runtime\.ts:1500 <- tick .*runner\.ts:141$/);
});
