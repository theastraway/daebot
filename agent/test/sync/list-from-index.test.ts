import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileStore } from "../../src/persist.ts";
import { recordSig } from "../../src/sync/merge.ts";
import { SyncService } from "../../src/sync/service.ts";
import { toWire } from "../../src/sync/wire.ts";
import { CLOUD_ENV } from "../../src/env.ts";
import { RoutineHub, MAIN_BOT_ID } from "../../src/routines/store.ts";
import { rec } from "./helpers.ts";

test("a sync list is served from the session index: no transcript is read or parsed, and the row is the same as before", async () => {
  const store = createFileStore(mkdtempSync(join(tmpdir(), "synclist-")));
  const r = { ...rec("s1", { title: "Claims triage", texts: [["u1", "q"], ["a1", "a"]] }), owner: "alice" };
  await store.save(r);
  let reads = 0;
  const counted = { ...store, load: (id: string) => { reads++; return store.load(id); }, loadShared: (id: string) => { reads++; return store.loadShared!(id); } };
  const svc = new SyncService({ store: counted, bots: () => undefined, isBusy: () => false, tierOf: () => "staff" });
  const out = svc.list("alice", 0);
  assert.equal(reads, 0, "the index answered");
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0]!.sig, recordSig(r), "same signature a full read gives");
  assert.equal(out.rows[0]!.title, "Claims triage");
  // A save refreshes the index, so the next list sees the new signature without a read either.
  const r2 = { ...r, updatedAt: r.updatedAt + 5, history: [...r.history, { type: "text", id: "a2", text: "more" } as never] };
  await store.save(r2);
  assert.equal(svc.list("alice", 0).rows[0]!.sig, recordSig(r2));
  assert.equal(reads, 0);
});

test("the async routines scan finds the same books as the old one, re-reads only an owner whose bots.json changed, and finds a new bot", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rscan-"));
  const seg = "u_alice";
  const botsFile = join(dir, "bots", seg, "bots.json");
  mkdirSync(join(dir, "bots", seg, "b_00000000000a"), { recursive: true });
  writeFileSync(botsFile, JSON.stringify({ bots: { b_00000000000a: {} } }));
  mkdirSync(join(dir, "bots", seg, MAIN_BOT_ID), { recursive: true });
  writeFileSync(join(dir, "bots", seg, MAIN_BOT_ID, "routines.json"), JSON.stringify({ v: 1, routines: [] }));
  const hub = new RoutineHub(dir);
  const ids = (bs: { botId: string }[]) => bs.map((b) => b.botId).sort();
  const sync = ids(new RoutineHub(dir).scan((s) => s));
  assert.deepEqual(ids(await hub.scanAsync((s) => s)), sync);
  assert.deepEqual(sync, ["b_000000000000", "b_00000000000a"]);
  // Unchanged: a torn bots.json with the same mtime is not re-read (the cached ids stand).
  const t = new Date(Date.now() - 60_000);
  utimesSync(botsFile, t, t);
  await hub.scanAsync((s) => s);
  writeFileSync(botsFile, "{torn"); utimesSync(botsFile, t, t);
  assert.deepEqual(ids(await hub.scanAsync((s) => s)), sync, "same mtime: cached");
  // Changed: a new bot appears.
  writeFileSync(botsFile, JSON.stringify({ bots: { b_00000000000a: {}, b_00000000000b: {} } }));
  mkdirSync(join(dir, "bots", seg, "b_00000000000b"), { recursive: true });
  assert.deepEqual(ids(await hub.scanAsync((s) => s)), ["b_000000000000", "b_00000000000a", "b_00000000000b"]);
  assert.deepEqual(ids(await hub.scanAsync(() => undefined)), [], "an owner that is no longer live is skipped");
});

test("a desktop re-pushing an unchanged session is answered 'same' from the index: no transcript read, no merge, no write", async () => {
  const store = createFileStore(mkdtempSync(join(tmpdir(), "syncpush-")));
  let reads = 0, saves = 0;
  const counted = { ...store, load: (id: string) => { reads++; return store.load(id); }, loadAsync: (id: string) => { reads++; return store.loadAsync!(id); }, save: (r: never, o?: never) => { saves++; return store.save(r, o); } };
  const svc = new SyncService({ store: counted, bots: () => undefined, isBusy: () => false, tierOf: () => "staff" });
  const r = { ...rec("p1", { title: "Weekly plan", texts: [["u1", "plan my week"], ["a1", "done"]] }), env: CLOUD_ENV };
  const w = toWire(r, undefined)!;
  assert.equal((await svc.push("alice", [w]))[0]!.status, "ok");
  reads = 0; saves = 0;
  const again = (await svc.push("alice", [w]))[0]!;
  assert.equal(again.status, "same");
  assert.equal(again.sig, recordSig(r));
  assert.equal(reads, 0, "answered from the index");
  assert.equal(saves, 0);
  // A real change still takes the full path and is merged and saved.
  const w2 = toWire({ ...r, updatedAt: r.updatedAt + 10, history: [...r.history, { type: "text", id: "a2", text: "and Friday" } as never] }, undefined)!;
  assert.equal((await svc.push("alice", [w2]))[0]!.status, "ok");
  assert.equal(saves, 1);
  // Someone else's session id is never answered from the index.
  assert.notEqual((await svc.push("bob", [w2]))[0]!.status, "same");
});

test("the session store: list() is sorted once until the index changes, callers get their own array; loadAsync matches load", async () => {
  const store = createFileStore(mkdtempSync(join(tmpdir(), "slist-")));
  await store.save({ ...rec("a", { title: "A" }), updatedAt: 1 });
  await store.save({ ...rec("b", { title: "B" }), updatedAt: 2 });
  const l1 = store.list();
  assert.deepEqual(l1.map((m) => m.id), ["b", "a"]);
  l1.pop();
  assert.equal(store.list().length, 2, "a caller's change never leaks into the cache");
  await store.save({ ...rec("a", { title: "A" }), updatedAt: 3 });
  assert.deepEqual(store.list().map((m) => m.id), ["a", "b"], "a save re-sorts");
  assert.deepEqual(await store.loadAsync!("a"), store.load("a"));
  assert.equal(await store.loadAsync!("missing"), undefined);
});
