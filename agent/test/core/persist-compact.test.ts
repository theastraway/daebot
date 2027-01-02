// Cold-session gzip (compactCold): lossless, every read takes both forms, the next save writes plain JSON again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readdirSync, statSync, utimesSync, writeFileSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileStore, fileNameFor } from "../../src/persist.ts";
import { compactIdleFor, startDataUsageMonitor } from "../../src/data-usage.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "mc-compact-"));
const HOUR = 3600_000;
const rec = (id: string, text = "hello ".repeat(5000)) => ({ v: 1 as const, id, surface: "web", title: `T ${id}`, tier: "admin", owner: "u1", createdAt: 1, updatedAt: 5,
  state: { messages: [{ role: "user" as const, content: text }], receiptCounter: 1, totalCostUsd: 0, userMessageIndex: 1 }, violations: [], history: [{ type: "user" as const, text }] });
function age(dir: string, id: string, ms: number): void { const t = (Date.now() - ms) / 1000; utimesSync(join(dir, "sessions", fileNameFor(id)), t, t); }

test("compactCold gzips only idle sessions, losslessly, and every read path still returns them", async () => {
  const dir = tmp();
  const st = createFileStore(dir);
  const cold = rec("cold"), hot = rec("hot"), weird = rec("../odd/id");
  await st.save(cold); await st.save(hot); await st.save(weird);
  age(dir, "cold", 3 * HOUR); age(dir, "../odd/id", 3 * HOUR);
  const plainSize = statSync(join(dir, "sessions", "cold.json")).size;
  const r = await st.compactCold!(HOUR);
  assert.equal(r.files, 2); assert.equal(r.failed, 0);
  assert.ok(r.after * 5 < r.before, `gzip should shrink a transcript a lot (${r.before} -> ${r.after})`);
  assert.ok(!existsSync(join(dir, "sessions", "cold.json")) && existsSync(join(dir, "sessions", "cold.json.gz")));
  assert.ok(statSync(join(dir, "sessions", "cold.json.gz")).size * 5 < plainSize);
  assert.ok(existsSync(join(dir, "sessions", "hot.json")), "a recently written session stays plain");
  assert.deepEqual(st.load("cold"), cold);
  assert.deepEqual(st.loadShared!("cold"), cold);
  assert.deepEqual(await st.loadAsync!("cold"), cold);
  assert.deepEqual(st.load("../odd/id"), weird);
  // A fresh store (a restart) indexes gzipped sessions too.
  const st2 = createFileStore(dir);
  assert.deepEqual(st2.list().map((m) => m.id).sort(), ["../odd/id", "cold", "hot"].sort());
  assert.equal(st2.meta!("cold")?.title, "T cold");
  assert.ok(readdirSync(join(dir, "sessions")).every((f) => !f.endsWith(".tmp")));
  // Idempotent: nothing left to do.
  assert.equal((await st.compactCold!(HOUR)).files, 0);
});

test("a save after compaction writes plain JSON and drops the stale gzip; remove deletes both forms", async () => {
  const dir = tmp();
  const st = createFileStore(dir);
  await st.save(rec("a"));
  age(dir, "a", 2 * HOUR);
  await st.compactCold!(HOUR);
  const updated = { ...rec("a", "new words"), updatedAt: 9 };
  await st.save(updated);
  assert.ok(existsSync(join(dir, "sessions", "a.json")) && !existsSync(join(dir, "sessions", "a.json.gz")));
  assert.deepEqual(st.load("a"), updated);
  age(dir, "a", 2 * HOUR);
  await st.compactCold!(HOUR);
  await st.remove!("a");
  assert.ok(!existsSync(join(dir, "sessions", "a.json")) && !existsSync(join(dir, "sessions", "a.json.gz")));
  assert.equal(st.load("a"), undefined);
});

test("a save racing a compaction never loses the newer transcript", async () => {
  const dir = tmp();
  const st = createFileStore(dir);
  await st.save(rec("r"));
  age(dir, "r", 2 * HOUR);
  const newer = { ...rec("r", "latest"), updatedAt: 99 };
  await Promise.all([st.compactCold!(HOUR), st.save(newer)]);
  assert.deepEqual(st.load("r"), newer);
  assert.deepEqual(createFileStore(dir).load("r"), newer);
});

test("compactIdleFor tightens as the disk fills", () => {
  assert.equal(compactIdleFor(98), HOUR);
  assert.equal(compactIdleFor(70), HOUR);
  assert.equal(compactIdleFor(51), HOUR);
  assert.equal(compactIdleFor(50), 24 * HOUR);
  assert.equal(compactIdleFor(30), 24 * HOUR);
  assert.equal(compactIdleFor(undefined), HOUR);
});

test("the monitor runs the compaction on boot and logs it", async () => {
  const dir = tmp();
  const st = createFileStore(dir);
  await st.save(rec("old"));
  age(dir, "old", 30 * 24 * HOUR);
  const lines: string[] = [];
  const stop = startDataUsageMonitor(dir, { log: (l) => lines.push(l), delayMs: 1, compact: (idle) => st.compactCold!(idle) });
  try {
    for (let i = 0; i < 100 && !lines.some((l) => l.includes("#1 ")); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(lines.some((l) => /gzipped 1 sessions idle over \d+h/.test(l)), lines.join("\n"));
    assert.ok(existsSync(join(dir, "sessions", "old.json.gz")));
  } finally { stop(); }
});

test("in-place mode (disk full) gzips without a second file, verifies, renames, and drops its temp backup", async () => {
  const dir = tmp();
  const st = createFileStore(dir);
  const big = rec("big"), small = rec("small", "x");
  await st.save(big); await st.save(small);
  age(dir, "big", 2 * HOUR); age(dir, "small", 2 * HOUR);
  const r = await st.compactCold!(HOUR, { inPlace: true });
  assert.equal(r.files, 2); assert.equal(r.inPlace, 2); assert.equal(r.failed, 0);
  assert.ok(existsSync(join(dir, "sessions", "big.json.gz")) && !existsSync(join(dir, "sessions", "big.json")));
  assert.deepEqual(st.load("big"), big);
  assert.deepEqual(createFileStore(dir).load("small"), small);
  assert.ok(!existsSync(join(tmpdir(), "daebot-compact", "big.json")), "the temp backup is removed after the verify");
});

test("a .json that already holds gzip bytes (an in-place run stopped before the rename) reads fine and is finished, not double-gzipped", async () => {
  const dir = tmp();
  const st = createFileStore(dir);
  const r0 = rec("half");
  await st.save(r0);
  const f = join(dir, "sessions", "half.json");
  writeFileSync(f, gzipSync(readFileSync(f)));
  age(dir, "half", 2 * HOUR);
  assert.deepEqual(createFileStore(dir).load("half"), r0);
  await st.compactCold!(HOUR);
  assert.ok(existsSync(f + ".gz") && !existsSync(f));
  assert.deepEqual(createFileStore(dir).load("half"), r0);
});
