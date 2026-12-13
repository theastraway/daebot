// End to end over HTTP (hosted gateway + a desktop gateway with a real SyncAgent): a long thread stays capped on both sides and nothing is
// lost, and an old desktop re-sending its full copy does not refill daebot.live (to-do 3c1a5d57, Dec 13 2026: 3.5 MB hot routine threads).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileStore } from "../../src/persist.ts";
import { HOT_HISTORY_LIMIT } from "../../src/hot.ts";
import { eventKeys } from "../../src/sync/merge.ts";
import { toWire } from "../../src/sync/wire.ts";
import type { HistoryEvent } from "../../src/types.ts";
import { hostedRig, deskRig, until } from "./rig.ts";
import { rec } from "./helpers.ts";

function runs(n: number, from = 0): HistoryEvent[] {
  const out: HistoryEvent[] = [];
  for (let i = from; i < from + n; i++) {
    out.push({ type: "user", text: `routine run ${i}`, id: `u${i}` });
    out.push({ type: "thinking", delta: `thinking ${i}` } as HistoryEvent);
    out.push({ type: "toolEnd", receiptId: `r${i}`, tool: "bash", ok: true, preview: "y".repeat(200) } as HistoryEvent);
    out.push({ type: "text", delta: `done ${i}`, id: `a${i}` } as HistoryEvent);
  }
  return out;
}
const env = { id: "cloud", kind: "cloud" as const, name: "MIND Cloud" };

async function everything(store: ReturnType<typeof createFileStore>, id: string): Promise<HistoryEvent[]> {
  const out: HistoryEvent[] = [];
  for (let s = 1; s <= store.archiveInfo!(id).segments; s++) out.push(...((await store.loadArchive!(id, s)) ?? []));
  return [...out, ...store.load(id)!.history];
}

test("over HTTP: daebot.live caps a long synced thread and an old desktop's full re-push answers 'same' without refilling it", async () => {
  const hosted = await hostedRig();
  try {
    const key = hosted.keys.alice;
    const id = "rt_" + "a".repeat(32);
    const full = runs(150); // 600 events
    const push = async (history: HistoryEvent[], updatedAt: number) => {
      const r = await hosted.host(key, "POST", "/api/sync/sessions", { records: [toWire({ ...rec(id, { env, envAt: 1, envBy: "default" as never }), surface: "web", history, updatedAt }, undefined)] });
      assert.equal(r.status, 200, r.body);
      return JSON.parse(r.body).results[0].status as string;
    };
    assert.equal(await push(full, 2000), "ok");
    assert.equal(await push([...full, ...runs(1, 150)], 3000), "ok", "a newer copy: merged, then capped");
    const hot = hosted.store.load(id)!.history.length;
    assert.ok(hot <= HOT_HISTORY_LIMIT.events, `hot ${hot}`);
    // The old desktop still has all 604 and keeps sending them (older change time): never refills the hot copy.
    assert.equal(await push([...full, ...runs(1, 150)], 2500), "same");
    assert.equal(await push([...full, ...runs(1, 150)], 2500), "same");
    assert.equal(hosted.store.load(id)!.history.length, hot);
    const all = await everything(hosted.store, id);
    assert.deepEqual(new Set(eventKeys(all)), new Set(eventKeys([...full, ...runs(1, 150)])), "archive + hot = every event, once");
  } finally { await hosted.close(); }
});

test("over HTTP: a desktop holding a 600-event thread converges with daebot.live; both copies capped, nothing lost on either side", async () => {
  const hosted = await hostedRig();
  const dir = mkdtempSync(join(tmpdir(), "daebot-desk-hot-"));
  const id = "rt_" + "b".repeat(32);
  const full = runs(150);
  await createFileStore(dir).save({ ...rec(id, { env, envAt: 1, envBy: "default" as never }), history: full, updatedAt: 5000 });
  const desk = await deskRig(hosted, hosted.keys.alice, { dir });
  try {
    await until(() => hosted.store.load(id), 15000);
    // The cloud receives it whole (a new record), then the next exchange caps both sides.
    await desk.api("POST", "/sync/now");
    await hosted.host(hosted.keys.alice, "POST", "/api/sync/sessions", { records: [toWire({ ...hosted.store.load(id)!, history: [...hosted.store.load(id)!.history, ...runs(1, 150)], updatedAt: 9000 }, undefined)] });
    await until(async () => { await desk.api("POST", "/sync/now"); const d = desk.store.load(id)!.history.length, h = hosted.store.load(id)!.history.length; return d <= HOT_HISTORY_LIMIT.events && h <= HOT_HISTORY_LIMIT.events && desk.store.load(id)!.history.some((e: any) => e.id === "u150"); }, 15000);
    const want = new Set(eventKeys([...full, ...runs(1, 150)]));
    for (const [name, store] of [["desktop", desk.store], ["hosted", hosted.store]] as const) {
      const got = new Set(eventKeys(await everything(store as never, id)));
      for (const k of want) assert.ok(got.has(k), `${name} kept ${k}`);
    }
    // Settled: more rounds change nothing.
    const before = [desk.store.load(id)!.history.length, hosted.store.load(id)!.history.length];
    await desk.api("POST", "/sync/now"); await desk.api("POST", "/sync/now");
    assert.deepEqual([desk.store.load(id)!.history.length, hosted.store.load(id)!.history.length], before);
  } finally { await desk.close(); await hosted.close(); }
});
