// Cold-session gzip (compactCold): lossless, every read takes both forms, the next save writes plain JSON again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readdirSync, statSync, utimesSync, writeFileSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileStore, fileNameFor, VIOLATIONS_HOT, decodeBytes, encodeCold } from "../../src/persist.ts";
import { gunzipSync } from "node:zlib";
import { chmodSync, mkdirSync } from "node:fs";
import { compactIdleFor, startDataUsageMonitor, metaGroupLines } from "../../src/data-usage.ts";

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
    assert.ok(lines.some((l) => /compressed 1 sessions idle over \d+h/.test(l)), lines.join("\n"));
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

const viol = (i: number) => ({ at: 1000 + i, sessionId: "v", gate: "receipt", action: "block" as const, reason: `r${i} ` + "x".repeat(500), enforced: true });
function archivedViolations(dir: string, id: string): { at: number }[] {
  const d = join(dir, "sessions", "archive", fileNameFor(id).slice(0, -5));
  return readdirSync(d).filter((f) => /^v-\d+\.json\.gz$/.test(f)).sort().flatMap((f) => JSON.parse(gunzipSync(readFileSync(join(d, f))).toString("utf8")));
}

test("save keeps the newest VIOLATIONS_HOT gate records in the file and archives the older ones once, losslessly", async () => {
  const dir = tmp();
  const st = createFileStore(dir);
  const all = Array.from({ length: VIOLATIONS_HOT + 150 }, (_, i) => viol(i));
  await st.save({ ...rec("v"), violations: all });
  const onDisk = st.load("v")!;
  assert.equal(onDisk.violations.length, VIOLATIONS_HOT);
  assert.deepEqual(onDisk.violations, all.slice(-VIOLATIONS_HOT));
  assert.deepEqual(archivedViolations(dir, "v"), all.slice(0, 150));
  // The runtime passes its whole in-memory list again on every save: nothing is archived twice, new overflow is appended.
  await st.save({ ...rec("v"), violations: all });
  assert.equal(archivedViolations(dir, "v").length, 150);
  const more = [...all, ...Array.from({ length: 10 }, (_, i) => viol(VIOLATIONS_HOT + 150 + i))];
  await st.save({ ...rec("v"), violations: more });
  assert.deepEqual(archivedViolations(dir, "v"), more.slice(0, 160));
  assert.deepEqual(st.load("v")!.violations, more.slice(-VIOLATIONS_HOT));
  // Records sharing the newest archived timestamp are still archived exactly once.
  const tie = [...more.slice(0, 160), { ...viol(999), at: more[159].at }, ...more.slice(160)];
  await st.save({ ...rec("v"), violations: tie });
  assert.equal(archivedViolations(dir, "v").length, 161);
  // A short list is written as is and archives nothing.
  await st.save({ ...rec("w"), violations: all.slice(0, 5) });
  assert.equal(st.load("w")!.violations.length, 5);
  assert.ok(!existsSync(join(dir, "sessions", "archive", "w")));
  // Deleting the session removes its archive too.
  await st.remove!("v");
  assert.ok(!existsSync(join(dir, "sessions", "archive", "v")));
});

test("save keeps every gate record in the file when the archive cannot be written", async () => {
  const dir = tmp();
  const st = createFileStore(dir);
  await st.save(rec("seed"));
  const arch = join(dir, "sessions", "archive");
  mkdirSync(arch, { recursive: true });
  chmodSync(arch, 0o500); // read-only: mkdir of the thread's archive folder fails
  try {
    const all = Array.from({ length: VIOLATIONS_HOT + 20 }, (_, i) => viol(i));
    await st.save({ ...rec("v"), violations: all });
    assert.equal(st.load("v")!.violations.length, all.length);
  } finally { chmodSync(arch, 0o700); }
});

test("metaGroupLines groups routine sessions by name and never logs chat titles", () => {
  const now = Date.now();
  const lines = metaGroupLines([
    { surface: "routine", title: "Heartbeat", updatedAt: now, bot: "b1" },
    { surface: "routine", title: "Heartbeat", updatedAt: now - 40 * 86400_000, archived: true, bot: "b2" },
    { surface: "routine", title: "Report 2026-12-30", updatedAt: now },
    { surface: "web", title: "my private chat about money", updatedAt: now },
  ], now);
  assert.match(lines[0], /routine 3 .*web 1/);
  assert.match(lines[1], /Heartbeat 2 \(archived 1, idle>30d 1, bots 2\)/);
  assert.match(lines[1], /Report #-#-#/);
  assert.ok(!lines.join(" ").includes("private chat"));
});

test("compaction writes the brotli cold form (marker + brotli), smaller than gzip, and every read returns the record", async () => {
  const dir = tmp();
  const st = createFileStore(dir);
  const r = rec("b", JSON.stringify(Array.from({ length: 400 }, (_, i) => ({ i, tool: "mind_query", text: `result ${i % 37} of the thing` }))));
  await st.save(r);
  const plain = readFileSync(join(dir, "sessions", "b.json"));
  age(dir, "b", 2 * HOUR);
  assert.equal((await st.compactCold!(HOUR)).files, 1);
  const cold = readFileSync(join(dir, "sessions", "b.json.gz"));
  assert.equal(cold.subarray(0, 4).toString("latin1"), "DBR1");
  assert.ok(cold.length < gzipSync(plain, { level: 6 }).length, "brotli beats gzip on transcript JSON");
  assert.ok(decodeBytes(cold).equals(plain));
  assert.deepEqual(st.load("b"), r);
  assert.deepEqual(await st.loadAsync!("b"), r);
  assert.deepEqual(createFileStore(dir).list().map((m) => m.id), ["b"]);
  // The next save writes plain JSON again and drops the cold copy.
  await st.save({ ...r, title: "T2" });
  assert.ok(existsSync(join(dir, "sessions", "b.json")) && !existsSync(join(dir, "sessions", "b.json.gz")));
});

test("recodeCold moves gzipped cold sessions to brotli losslessly, skips hot ones, is idempotent, and stops at its budget", async () => {
  const dir = tmp();
  const st = createFileStore(dir);
  const ids = ["g1", "g2", "g3"];
  for (const id of ids) await st.save(rec(id, `transcript ${id} `.repeat(3000)));
  // Old-style cold files: plain gzip under .json.gz (what compactCold wrote before brotli).
  for (const id of ids) { const f = join(dir, "sessions", `${id}.json`); writeFileSync(f + ".gz", gzipSync(readFileSync(f))); }
  for (const id of ["g1", "g2"]) writeFileSync(join(dir, "sessions", `${id}.json`), ""), (await import("node:fs")).unlinkSync(join(dir, "sessions", `${id}.json`));
  const before = { g1: st.load("g1"), g2: st.load("g2") };
  // g3 still has its plain file (the live copy): its stale .gz is left alone.
  const r = await st.recodeCold!({ budgetMs: 60_000 });
  assert.equal(r.files, 2); assert.equal(r.failed, 0); assert.ok(r.after < r.before);
  for (const id of ["g1", "g2"] as const) {
    const b = readFileSync(join(dir, "sessions", `${id}.json.gz`));
    assert.equal(b.subarray(0, 4).toString("latin1"), "DBR1");
    assert.deepEqual(st.load(id), before[id]);
  }
  assert.equal(readFileSync(join(dir, "sessions", "g3.json.gz"))[0], 0x1f, "a session with a plain live copy is not touched");
  assert.equal((await st.recodeCold!()).files, 0, "idempotent");
  // Budget: a clock that is already past the budget stops before the first file.
  const dir2 = tmp(); const st2 = createFileStore(dir2);
  await st2.save(rec("x")); const fx = join(dir2, "sessions", "x.json"); writeFileSync(fx + ".gz", gzipSync(readFileSync(fx))); (await import("node:fs")).unlinkSync(fx);
  let t = 0; const r2 = await st2.recodeCold!({ budgetMs: 10, clock: () => (t += 100) });
  assert.equal(r2.files, 0); assert.equal(r2.more, true);
});

test("encodeCold round-trips exactly, and decodeBytes passes plain JSON through", async () => {
  const raw = Buffer.from(JSON.stringify({ a: "x".repeat(10_000), b: [1, 2, 3] }));
  const c = await encodeCold(raw);
  assert.ok(decodeBytes(c).equals(raw));
  assert.ok(decodeBytes(raw).equals(raw));
  assert.ok(decodeBytes(gzipSync(raw)).equals(raw));
});

test("the monitor runs the brotli re-encode and logs it", async () => {
  const dir = tmp();
  const st = createFileStore(dir);
  await st.save(rec("m")); const f = join(dir, "sessions", "m.json"); writeFileSync(f + ".gz", gzipSync(readFileSync(f))); (await import("node:fs")).unlinkSync(f);
  const lines: string[] = [];
  const stop = startDataUsageMonitor(dir, { log: (l) => lines.push(l), delayMs: 1, recode: (b) => st.recodeCold!({ budgetMs: b }) });
  try {
    for (let i = 0; i < 100 && !lines.some((l) => l.includes("#1 ")); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(lines.some((l) => /re-encoded 1 cold sessions gzip -> brotli/.test(l)), lines.join("\n"));
  } finally { stop(); }
});
