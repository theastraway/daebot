import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RoutineBook } from "../../src/routines/store.ts";
import { SCAN_STALE_MS } from "../../src/sync/routines.ts";

const src = (f: string) => readFileSync(new URL(`../../src/${f}`, import.meta.url), "utf8");

test("peek() is the live list, not a deep copy; list() and get() still hand out copies", () => {
  const book = new RoutineBook({ dir: mkdtempSync(join(tmpdir(), "peek-")), owner: "u_a", botId: "b_0123456789ab" });
  const a = book.peek(), b = book.peek();
  assert.equal(a, b, "same array: no copy per call");
  assert.ok(a.length >= 1, "the built-in heartbeat is there");
  assert.notEqual(book.list()[0], a[0], "list() copies");
  assert.notEqual(book.get(a[0]!.id), a[0], "get() copies");
});

test("the scheduler tick walks peek(), yields every few books, and copies a routine only when it actually starts or polls", () => {
  const runner = src("routines/runner.ts");
  const tick = runner.slice(runner.indexOf("async tick("), runner.indexOf("private localEvent"));
  assert.doesNotMatch(tick, /\.list\(\)/, "no deep copy of every routine every 15 s");
  assert.match(tick, /book\.peek\(\)/);
  assert.match(tick, /% TICK_BATCH === 0\) await new Promise<void>\(\(r\) => setImmediate\(r\)\)/);
  assert.match(tick, /const own = book\.get\(r\.id\);[^\n]*\n\s*const f = this\.start1\(book, own,/);
  assert.match(tick, /const own = book\.get\(r\.id\); if \(own\) jobs\.push\(this\.pollOne\(book, own, now\)\)/);
  assert.match(src("routines/store.ts"), /for \(const r of b\.peek\(\)\) this\.index\.set/);
});

test("a desktop's routine sync no longer rescans every user's folders inside its request while the runner keeps the scan fresh", () => {
  assert.ok(SCAN_STALE_MS >= 2 * 60_000, "well past the runner's one-minute rescan");
  assert.match(src("sync/routines.ts"), /hub\.scannedAt > SCAN_STALE_MS/);
});
