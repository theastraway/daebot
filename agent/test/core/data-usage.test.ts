import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanUsage, usageLines, pruneStaleTmp, startDataUsageMonitor } from "../../src/data-usage.ts";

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
