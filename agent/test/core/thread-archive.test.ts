// Per-thread transcript cap (to-do 3c1a5d57, after the Dec 12 2026 daebot.live ENOSPC outage): a busy thread keeps its newest
// transcript hot and moves older events to gzipped archive segments, losslessly. Plus the >70% DATA_DIR alarm.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HistoryRecorder } from "../../src/events.ts";
import { createFileStore, fileNameFor, type StoredSession } from "../../src/persist.ts";
import { createRuntime, HOT_HISTORY_LIMIT } from "../../src/runtime.ts";
import { createDiskAlarm, alarmEntry, diskStatus, startDataUsageMonitor, ALARM_PCT } from "../../src/data-usage.ts";
import type { HistoryEvent } from "../../src/types.ts";
import { FakeProvider, baseCfg, collect } from "./helpers.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "daebot-arch-"));
const mindOk = (async () => new Response(JSON.stringify({ context: "BOOT" }), { status: 200, headers: { "content-type": "application/json" } })) as any;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** n turns: a user message, a tool call with a fat preview, and a reply. 3 events per turn. */
function turns(n: number, pad = 200, from = 0): HistoryEvent[] {
  const out: HistoryEvent[] = [];
  for (let i = from; i < from + n; i++) {
    out.push({ type: "user", text: `question ${i}`, id: `u${i}` });
    out.push({ type: "toolEnd", receiptId: `r${i}`, tool: "mind_query", ok: true, preview: "p".repeat(pad) } as HistoryEvent);
    out.push({ type: "text", delta: `answer ${i}`, id: `a${i}` } as HistoryEvent);
  }
  return out;
}

function rec(id: string, history: HistoryEvent[]): StoredSession {
  return { v: 1, id, surface: "web", title: "Autopilot: Hook CEO", tier: "admin", createdAt: 1, updatedAt: 1,
    state: { messages: [{ role: "user", content: "hi" }], receiptCounter: 0, totalCostUsd: 0, userMessageIndex: 1 } as any, violations: [], history };
}

test("recorder overflow: nothing under the limit, then cuts to the target on a turn boundary", () => {
  const small = new HistoryRecorder(turns(100));
  assert.deepEqual(small.overflow({ events: 400, bytes: 1e9 }, { events: 300, bytes: 1e9 }), []);
  const r = new HistoryRecorder(turns(150)); // 450 events
  const over = r.overflow({ events: 400, bytes: 1e9 }, { events: 300, bytes: 1e9 });
  assert.equal(over.length, 150, "450 -> 300 hot");
  assert.equal((r.events()[over.length] as any).type, "user", "the hot part starts on a user message");
  // A byte budget cuts too, even with few events.
  const fat = new HistoryRecorder(turns(20, 50_000)); // ~1 MB in 60 events
  const o2 = fat.overflow({ events: 400, bytes: 768 * 1024 }, { events: 300, bytes: 512 * 1024 });
  assert.ok(o2.length > 0 && o2.length < 60);
  assert.equal(o2.length % 3, 0, "whole turns");
});

test("recorder dropArchived removes only the archived front, by identity", () => {
  const r = new HistoryRecorder(turns(10));
  const over = r.events().slice(0, 6);
  r.push({ type: "notice", level: "info", text: "later" } as any);
  assert.equal(r.dropArchived(over), 6);
  assert.equal(r.length, 25);
  assert.equal(r.dropArchived(over), 0, "a second call is a no-op");
});

test("recorder hard cap spills to the archive sink instead of losing events", () => {
  const spilled: HistoryEvent[] = [];
  const r = new HistoryRecorder([], 10, (evs) => spilled.push(...evs));
  for (let i = 0; i < 15; i++) r.user(`m${i}`);
  assert.equal(r.length, 10);
  assert.deepEqual(spilled.map((e: any) => e.text), ["m0", "m1", "m2", "m3", "m4"]);
});

test("store archive: segments round-trip, are counted, skip duplicates, and go with the session", async () => {
  const dir = tmp();
  const store = createFileStore(dir);
  const id = "rt_" + "a".repeat(32);
  await store.save(rec(id, turns(5)));
  const evs = turns(100, 300);
  assert.equal(await store.archive!(id, evs.slice(0, 150)), 1);
  assert.equal(await store.archive!(id, evs.slice(150)), 2);
  assert.deepEqual(store.archiveInfo!(id), { segments: 2, events: 300 });
  const seg1 = await store.loadArchive!(id, 1), seg2 = await store.loadArchive!(id, 2);
  assert.deepEqual([...seg1!, ...seg2!], evs, "lossless");
  assert.equal(await store.loadArchive!(id, 3), undefined);
  // The same events again (a sync re-sent an older, longer copy): nothing new is written.
  assert.equal(await store.archive!(id, evs.slice(100, 200)), 0);
  assert.equal(store.archiveInfo!(id).segments, 2);
  // gzip on disk, and the archive folder is not mistaken for a session.
  const adir = join(dir, "sessions", "archive", fileNameFor(id).slice(0, -5));
  const gz = readFileSync(join(adir, "000001.json.gz"));
  assert.equal(gz[0], 0x1f); assert.equal(gz[1], 0x8b);
  assert.deepEqual(createFileStore(dir).list().map((m) => m.id), [id]);
  await store.remove!(id);
  assert.equal(existsSync(adir), false);
  assert.deepEqual(store.archiveInfo!(id), { segments: 0, events: 0 });
});

test("runtime: a long busy thread is capped after its turn; hot + archive hold every event; the API serves both", async () => {
  const dir = tmp();
  const store = createFileStore(dir);
  const id = "rt_" + "b".repeat(32);
  const old = turns(200, 2000); // 600 events, ~1.3 MB: the shape of an autopilot routine thread
  await store.save(rec(id, old));
  const rt = createRuntime(baseCfg(), { provider: new FakeProvider([{ text: "cycle done" }]), fetchImpl: mindOk, store });
  const s = await rt.openSession({ surface: "web", resumeId: id, identity: "admin" });
  await collect(s.send("run the cycle"));
  for (let i = 0; i < 50 && !(store.archiveInfo!(id).segments > 0 && JSON.parse(readFileSync(join(dir, "sessions", fileNameFor(id)), "utf8")).history.length < 600); i++) await wait(20);
  const info = rt.archiveInfo!(id)!;
  assert.ok(info.segments >= 1, "archived");
  await wait(50);
  const onDisk = JSON.parse(readFileSync(join(dir, "sessions", fileNameFor(id)), "utf8")) as StoredSession;
  assert.ok(onDisk.history.length <= HOT_HISTORY_LIMIT.events, `hot ${onDisk.history.length}`);
  assert.ok(readFileSync(join(dir, "sessions", fileNameFor(id))).length < HOT_HISTORY_LIMIT.bytes + 200_000, "hot file bounded");
  // Lossless: archive segments (oldest first) + hot = everything, in order.
  const archived: HistoryEvent[] = [];
  for (let n = 1; n <= info.segments; n++) archived.push(...(await rt.historyArchive!(id, n))!);
  const all = [...archived, ...onDisk.history];
  const texts = all.filter((e) => e.type === "user").map((e: any) => e.text);
  assert.deepEqual(texts, [...old.filter((e) => e.type === "user").map((e: any) => e.text), "run the cycle"]);
  assert.equal(new Set(all.map((e: any) => e.id).filter(Boolean)).size, all.filter((e: any) => e.id).length, "no event twice");
  // The live transcript the UI reads is the hot part, and the next turn does not re-archive anything.
  assert.equal(rt.history!(id)!.length, onDisk.history.length);
  await collect(s.send("again"));
  await wait(80);
  assert.equal(rt.archiveInfo!(id)!.segments, info.segments, "under the limit: no new segment");
  // Another owner cannot read the archive.
  const other = createRuntime(baseCfg(), { provider: new FakeProvider([{ text: "x" }]), fetchImpl: mindOk, store, owner: "u_someone_else" } as any);
  assert.equal(other.archiveInfo!(id), undefined);
  assert.equal(await other.historyArchive!(id, 1), undefined);
});

test("disk alarm: raises over 70%, notifies once then daily, clears below 65% (no flapping)", () => {
  const a = createDiskAlarm();
  const t0 = 1_000_000;
  assert.deepEqual(a.observe(50, t0), { alarm: false, notify: false, first: false });
  const up = a.observe(71.2, t0 + 1);
  assert.equal(up.alarm, true); assert.equal(up.notify, true); assert.equal(up.first, true);
  assert.equal(a.observe(80, t0 + 60_000).notify, false, "no repeat within a day");
  assert.equal(a.observe(68, t0 + 120_000).alarm, true, "between 65 and 70 it stays raised");
  const again = a.observe(75, t0 + 1 + 24 * 3600_000);
  assert.equal(again.notify, true); assert.equal(again.first, false);
  assert.equal(a.observe(60, t0 + 25 * 3600_000).alarm, false);
  assert.equal(a.observe(72, t0 + 26 * 3600_000).first, true, "a new crossing notifies again");
});

test("alarm entry names the disk, the numbers and the biggest paths", () => {
  const e = alarmEntry({ usedPct: 73.4, usedMB: 714.5, freeMB: 258.9, totalMB: 973.4, root: "/data", first: true }, [{ path: "sessions", bytes: 600 * 1048576, files: 5000, dir: true }]);
  assert.match(e.title, /^daebot\.live disk 73\.4% full - alarm over 70%/);
  assert.match(e.content, /\/data is 73\.4% full/);
  assert.match(e.content, /600\.0MB sessions\/ \(5000 files\)/);
  assert.doesNotMatch(e.content, /email|sms/i);
  assert.match(alarmEntry({ usedPct: 71, usedMB: 1, freeMB: 1, totalMB: 2, root: "/data", first: false }, [], "Daebot sandbox").title, /^Daebot sandbox disk/);
});

test("the monitor records disk status for /health and calls onAlarm only over the line", async () => {
  const dir = tmp();
  mkdirSync(join(dir, "sessions"), { recursive: true });
  writeFileSync(join(dir, "sessions", "x.json"), "{}");
  const lines: string[] = [];
  let alarms = 0;
  const stop = startDataUsageMonitor(dir, { delayMs: 0, log: (l) => lines.push(l), onAlarm: () => { alarms++; } });
  for (let i = 0; i < 100 && !diskStatus(); i++) await wait(20);
  stop();
  const d = diskStatus()!;
  assert.ok(d, "status recorded");
  assert.equal(d.alarmPct, ALARM_PCT);
  assert.equal(typeof d.usedPct, "number");
  assert.equal(d.alarm, d.usedPct > ALARM_PCT);
  assert.equal(alarms, d.alarm ? 1 : 0);
  assert.ok(lines.some((l) => l.startsWith("data-usage: df ")));
  assert.ok(readdirSync(dir).includes("sessions"));
});

test("review fixes: same id with different content is kept; a replaced loop card stays hot; a failed spill goes back", async () => {
  const dir = tmp();
  const store = createFileStore(dir);
  const id = "rt_" + "c".repeat(32);
  await store.save(rec(id, []));
  await store.archive!(id, [{ type: "user", text: "one", id: "l0" } as HistoryEvent]);
  // A different event reusing the positional id l0 (old record re-numbered): written, not skipped.
  assert.equal(await store.archive!(id, [{ type: "user", text: "two", id: "l0" } as HistoryEvent]), 2);
  assert.deepEqual((await store.loadArchive!(id, 2))!.map((e: any) => e.text), ["two"]);
  // The exact same event again: skipped.
  assert.equal(await store.archive!(id, [{ type: "user", text: "two", id: "l0" } as HistoryEvent]), 0);

  const loopA = { type: "loop", loop: { id: "L1", step: 1 } } as any, loopB = { type: "loop", loop: { id: "L1", step: 2 } } as any;
  const r = new HistoryRecorder([{ type: "user", text: "a", id: "x1" } as HistoryEvent, loopA, { type: "text", delta: "b", id: "x2" } as HistoryEvent, { type: "user", text: "c", id: "x3" } as HistoryEvent]);
  const over = r.events().slice(0, 3);
  r.push(loopB); // replaces loopA in place (same loop id)
  assert.equal(r.dropArchived(over), 2);
  assert.deepEqual(r.events().map((e: any) => e.type === "loop" ? `loop${e.loop.step}` : e.text ?? e.delta), ["loop2", "c"], "the newer snapshot is kept");

  const back = new HistoryRecorder([], 3);
  let fail = true;
  back.setSpill((evs) => { void (fail ? Promise.reject(new Error("ENOSPC")) : Promise.resolve()).catch(() => back.restoreFront(evs)); });
  for (const t of ["m1", "m2", "m3", "m4"]) back.user(t);
  await wait(10);
  assert.deepEqual(back.events().map((e: any) => e.text), ["m1", "m2", "m3", "m4"], "nothing lost when the archive write fails");
  fail = false; void fail;
});

test("disk alarm: a notification that failed is retried in 15 minutes, not a day", () => {
  const a = createDiskAlarm();
  const t0 = 5_000_000;
  assert.equal(a.observe(80, t0).notify, true);
  a.failed(t0);
  assert.equal(a.observe(80, t0 + 10 * 60_000).notify, false);
  assert.equal(a.observe(80, t0 + 16 * 60_000).notify, true);
});
