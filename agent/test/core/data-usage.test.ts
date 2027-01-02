import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanUsage, usageLines, pruneStaleTmp, startDataUsageMonitor, sessionsBreakdown, breakdownLines, sessionKind, compressionSample } from "../../src/data-usage.ts";

function tree(): string {
  const d = mkdtempSync(join(tmpdir(), "daebot-usage-"));
  mkdirSync(join(d, "sessions"), { recursive: true });
  mkdirSync(join(d, "routing"), { recursive: true });
  writeFileSync(join(d, "sessions", "a.json"), "x".repeat(300_000));
  writeFileSync(join(d, "sessions", "b.json"), "x".repeat(10_000));
  writeFileSync(join(d, "routing", "owner.jsonl"), "y".repeat(50_000));
  return d;
}

test("scanUsage ranks the biggest folders and files first and reports df", async () => {
  const d = tree();
  try {
    const r = await scanUsage(d, { top: 5 });
    assert.equal(r.files, 3);
    assert.equal(r.top[0].path, "sessions");
    assert.ok(r.top[0].dir && r.top[0].files === 2);
    assert.ok(r.top.some((e) => e.path === join("sessions", "a.json") && !e.dir));
    assert.ok(r.disk && r.disk.total > 0 && r.disk.usedPct >= 0 && r.disk.usedPct <= 100);
    const lines = usageLines(r);
    assert.ok(lines[0].startsWith("data-usage: df "));
    assert.ok(lines.every((l) => l.startsWith("data-usage: ")));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("usageLines warns above the threshold only", () => {
  const base = { root: "/data", bytes: 1, files: 1, top: [], truncated: false };
  const full = usageLines({ ...base, disk: { total: 100, used: 90, free: 10, usedPct: 90 } });
  assert.ok(full.some((l) => l.includes("WARNING /data is 90% full")));
  const ok = usageLines({ ...base, disk: { total: 100, used: 50, free: 50, usedPct: 50 } });
  assert.ok(!ok.some((l) => l.includes("WARNING")));
});

test("scanUsage stops at maxEntries and says so", async () => {
  const d = tree();
  try { assert.equal((await scanUsage(d, { maxEntries: 2 })).truncated, true); } finally { rmSync(d, { recursive: true, force: true }); }
});

test("pruneStaleTmp removes only old *.tmp files and is idempotent", async () => {
  const d = tree();
  try {
    const old = join(d, "sessions", "a.json.123.tmp"), fresh = join(d, "sessions", "b.json.123.tmp");
    writeFileSync(old, "z".repeat(5000)); writeFileSync(fresh, "z");
    const t = (Date.now() - 3600_000) / 1000; utimesSync(old, t, t);
    const r1 = await pruneStaleTmp(d);
    assert.equal(r1.removed, 1);
    assert.ok(!existsSync(old) && existsSync(fresh) && existsSync(join(d, "sessions", "a.json")));
    assert.equal((await pruneStaleTmp(d)).removed, 0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("startDataUsageMonitor logs the prune and the report", async () => {
  const d = tree();
  const lines: string[] = [];
  const stop = startDataUsageMonitor(d, { log: (l) => lines.push(l), delayMs: 1 });
  try {
    for (let i = 0; i < 100 && !lines.some((l) => l.includes("#1 ")); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(lines.some((l) => l.includes("boot prune")));
    assert.ok(lines.some((l) => l.startsWith("data-usage: df ")));
    assert.ok(lines.some((l) => l.includes("#1 ") && l.includes("sessions/")));
  } finally { stop(); rmSync(d, { recursive: true, force: true }); }
});

test("sessionKind groups session files by id prefix", () => {
  assert.equal(sessionKind("rt_0c086831cea8f46358ec6b49dd6f88b1.json"), "rt");
  assert.equal(sessionKind("rt_0c08.json.gz"), "rt");
  assert.equal(sessionKind("h-0123abcd.json"), "h");
  assert.equal(sessionKind("3756b352-2d4c-4ab3-9d00-1d751d35e9d8.json"), "uuid");
  assert.equal(sessionKind("12345.json"), "other");
});

test("sessionsBreakdown splits plain and gzipped, buckets plain by idle time, and sizes the biggest file's fields", async () => {
  const d = mkdtempSync(join(tmpdir(), "daebot-sb-"));
  try {
    const now = Date.now();
    const big = { v: 1, id: "rt_big", state: { messages: ["m".repeat(200_000)], other: 1 }, history: ["h".repeat(50_000)], title: "t" };
    writeFileSync(join(d, "rt_big.json"), JSON.stringify(big));
    writeFileSync(join(d, "rt_old.json"), "{}");
    utimesSync(join(d, "rt_old.json"), new Date(now - 3 * 86400_000), new Date(now - 3 * 86400_000));
    writeFileSync(join(d, "3756b352-2d4c-4ab3-9d00-1d751d35e9d8.json.gz"), "z".repeat(5000));
    writeFileSync(join(d, "notes.txt"), "ignored");
    mkdirSync(join(d, "archive"));
    const s = await sessionsBreakdown(d, { now });
    assert.ok(s);
    assert.equal(s.plain.files, 2);
    assert.equal(s.gz.files, 1);
    assert.equal(s.plain.byIdle.find((b) => b.label === "<1h")!.files, 1);
    assert.equal(s.plain.byIdle.find((b) => b.label === "1-7d")!.files, 1);
    assert.equal(s.kinds[0].kind, "rt");
    assert.equal(s.kinds[0].files, 2);
    assert.ok(s.kinds.some((k) => k.kind === "uuid" && k.plainBytes === 0));
    assert.equal(s.biggest[0].name, "rt_big.json");
    assert.equal(s.biggest[0].fields[0].field, "state.messages");
    assert.ok(s.biggest[0].fields.some((f) => f.field === "history"));
    const lines = breakdownLines(s);
    assert.ok(lines.every((l) => l.startsWith("data-usage: ")));
    assert.match(lines[0], /plain 2 files .*gzipped 1 files/);
    assert.ok(!lines.join("\n").includes("mmmm"), "no session content in the log");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("sessionsBreakdown survives a corrupt biggest file and a missing folder", async () => {
  const d = mkdtempSync(join(tmpdir(), "daebot-sb-"));
  try {
    writeFileSync(join(d, "a.json"), "{not json" + "x".repeat(1000));
    const s = await sessionsBreakdown(d);
    assert.equal(s!.biggest[0].fields.length, 0);
    assert.equal(await sessionsBreakdown(join(d, "nope")), undefined);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("compressionSample measures codecs on gzipped sessions and logs only sizes", async () => {
  const { gzipSync } = await import("node:zlib");
  const d = mkdtempSync(join(tmpdir(), "daebot-cs-"));
  try {
    for (let i = 0; i < 5; i++) writeFileSync(join(d, `rt_${i}.json.gz`), gzipSync(JSON.stringify({ v: 1, id: `rt_${i}`, violations: Array(50).fill({ reason: "secret words" }), history: ["h"] })));
    writeFileSync(join(d, "bad.json.gz"), "not gzip");
    const lines = await compressionSample(d, 10);
    assert.equal(lines.length, 2);
    assert.match(lines[0], /codec sample \d+ of 6 gzipped sessions: raw .* brotli-9/);
    assert.match(lines[1], /violations \d+%/);
    assert.ok(!lines.join(" ").includes("secret words"));
    assert.deepEqual(await compressionSample(join(d, "none")), []);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
