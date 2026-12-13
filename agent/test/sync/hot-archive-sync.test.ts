// Device sync must respect the per-thread archive (to-do 3c1a5d57). On Dec 13 2026 the two busiest autopilot routine threads on daebot.live
// stayed at 3.5 MB / 2.7 MB hot after #690: the cloud archived their older events, then the Mac's Daebot desktop (which still had them)
// pushed its full copy, the append-only merge put them all back, and the next turn re-archived them (204 duplicate segments).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileStore, fileNameFor, type StoredSession } from "../../src/persist.ts";
import { keepHot, HOT_HISTORY_LIMIT } from "../../src/hot.ts";
import { SyncService } from "../../src/sync/service.ts";
import { eventKeys } from "../../src/sync/merge.ts";
import { toWire } from "../../src/sync/wire.ts";
import { CLOUD_ENV } from "../../src/env.ts";
import type { HistoryEvent } from "../../src/types.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "daebot-hotsync-"));

/** n routine runs: user message, an id-less thinking + usage line, a tool call, a reply. 5 events per run. */
function runs(n: number, from = 0): HistoryEvent[] {
  const out: HistoryEvent[] = [];
  for (let i = from; i < from + n; i++) {
    out.push({ type: "user", text: `[Routine "Health check" started by its timer, run ${i}]`, id: `u${i}` });
    out.push({ type: "thinking", delta: `checking things for run ${i}` } as HistoryEvent);
    out.push({ type: "usage", usage: { promptTokens: 1000 + i, completionTokens: 10, costUsd: 0.001 }, totalCostUsd: i / 1000 } as HistoryEvent);
    out.push({ type: "toolEnd", receiptId: `r${i}`, tool: "bash", ok: true, preview: "x".repeat(300) } as HistoryEvent);
    out.push({ type: "text", delta: `all good ${i}`, id: `a${i}` } as HistoryEvent);
  }
  return out;
}

function rec(id: string, history: HistoryEvent[], updatedAt = 1000): StoredSession {
  return { v: 1, id, surface: "web", title: "Routine: Health check", tier: "admin", owner: "alice", createdAt: 1, updatedAt, env: CLOUD_ENV,
    state: { messages: [{ role: "user", content: "hi" }], receiptCounter: 0, totalCostUsd: 0, userMessageIndex: 1 } as any, violations: [], history };
}

async function allArchived(store: ReturnType<typeof createFileStore>, id: string): Promise<HistoryEvent[]> {
  const out: HistoryEvent[] = [];
  for (let s = 1; s <= store.archiveInfo!(id).segments; s++) out.push(...((await store.loadArchive!(id, s)) ?? []));
  return out;
}

test("keepHot: over the cap the oldest move to the archive; events the other side sent that are archived here stay out; nothing is lost", async () => {
  const store = createFileStore(tmp());
  const full = runs(120); // 600 events
  const hot1 = await keepHot(store, "t1", full, full);
  assert.ok(hot1.length <= HOT_HISTORY_LIMIT.events, `hot ${hot1.length}`);
  const arch = await allArchived(store, "t1");
  assert.deepEqual([...arch, ...hot1], full, "archive + hot = everything, in order");

  // The desktop still has all 600 (+ one new run): the merge is the union; keepHot leaves out what the archive holds, keeps the new run.
  const desktop = [...full, ...runs(1, 120)];
  const merged = [...desktop]; // union of hot1 and desktop, in desktop order
  const hot2 = await keepHot(store, "t1", merged, hot1);
  assert.deepEqual(hot2, [...hot1, ...runs(1, 120)]);
  assert.equal(store.archiveInfo!("t1").segments, 1, "nothing archived twice");
});

test("keepHot never leaves out an event this side already had, even one equal to an archived id-less event", async () => {
  const store = createFileStore(tmp());
  const notice = { type: "notice", level: "info", text: "Compacted 12 earlier messages into a summary" } as HistoryEvent;
  await store.archive!("t2", [notice, ...runs(2)]);
  const local = [...runs(1, 5), { ...notice }];
  const merged = [...local, ...runs(2)];
  const hot = await keepHot(store, "t2", merged, local);
  assert.deepEqual(hot, local, "the local notice stays; the archived runs the other side re-sent stay out");
});

test("archivedMask reads indexes written before keys were hashed, and an archive that cannot be read keeps everything hot", async () => {
  const dir = tmp();
  const store = createFileStore(dir);
  await store.archive!("t3", runs(3));
  // Rewrite index.json with the old long key form for the same events: still recognised.
  const stem = fileNameFor("t3").slice(0, -".json".length);
  const adir = [join(dir, "archive", stem), join(dir, "sessions", "archive", stem)].find((d) => existsSync(join(d, "index.json")))!;
  const { createHash } = await import("node:crypto");
  const long = runs(3).filter((e: any) => e.id || e.receiptId).map((e: any) => `${e.id ? `i:${e.id}` : `r:${e.type}:${e.receiptId}`}#${createHash("sha256").update(JSON.stringify(e)).digest("hex").slice(0, 16)}`);
  writeFileSync(join(adir, "index.json"), JSON.stringify({ v: 1, segments: [{ n: 1, events: 15, bytes: 1 }], keys: long }));
  const fresh = createFileStore(dir);
  const mask = fresh.archivedMask!("t3", runs(3));
  assert.deepEqual(mask.filter(Boolean).length, 9, "user + toolEnd + text of 3 runs (id-less ones were never keyed in the old form)");
  // Broken store: archive throws -> nothing leaves the hot transcript.
  const broken = { archivedMask: () => { throw new Error("EIO"); }, archive: async () => { throw new Error("ENOSPC"); } };
  const many = runs(120);
  assert.deepEqual(await keepHot(broken as any, "t4", many, []), many);
});

test("sync push: an old desktop re-sending the full transcript does not refill the cloud's hot copy, and its repeats are answered cheaply", async () => {
  const store = createFileStore(tmp());
  let reads = 0, saves = 0;
  const counted = { ...store, load: (id: string) => { reads++; return store.load(id); }, loadAsync: (id: string) => { reads++; return store.loadAsync!(id); }, save: (r: never, o?: never) => { saves++; return store.save(r, o); } };
  const svc = new SyncService({ store: counted, bots: () => undefined, isBusy: () => false, tierOf: () => "staff" });
  const full = runs(120);
  // The cloud ran the thread and capped it (as runtime.ts does between turns).
  const hot = await keepHot(store, "rt_1", full, full);
  await store.save(rec("rt_1", hot, 2000));
  const cloudLen = hot.length;

  // The desktop pushes its full 600-event copy (older change time): merged = union, but the archived part stays out -> "same", no write.
  const desk = toWire(rec("rt_1", full, 1500), undefined)!;
  saves = 0;
  const r1 = (await svc.push("alice", [desk]))[0]!;
  assert.equal(r1.status, "same");
  assert.equal(saves, 0);
  assert.equal(store.load("rt_1")!.history.length, cloudLen, "hot copy not refilled");
  // The same copy again (every sync round of an old desktop): answered without reading the transcript.
  reads = 0;
  assert.equal((await svc.push("alice", [desk]))[0]!.status, "same");
  assert.equal(reads, 0, "answered from memory");
  assert.notEqual((await svc.push("bob", [desk]))[0]!.status, "same", "never for another owner");

  // The desktop adds a run: only that run is new on the cloud; still bounded, nothing lost.
  const desk2 = toWire(rec("rt_1", [...full, ...runs(1, 120)], 3000), undefined)!;
  assert.equal((await svc.push("alice", [desk2]))[0]!.status, "ok");
  const after = store.load("rt_1")!.history;
  assert.ok(after.length <= HOT_HISTORY_LIMIT.events, `hot ${after.length}`);
  const everything = [...(await allArchived(store, "rt_1")), ...after];
  const have = new Set(eventKeys(everything));
  for (const k of eventKeys([...full, ...runs(1, 120)])) assert.ok(have.has(k), `kept ${k}`);
  assert.equal(new Set(eventKeys(everything)).size, eventKeys(everything).length, "no event both hot and archived");
});
