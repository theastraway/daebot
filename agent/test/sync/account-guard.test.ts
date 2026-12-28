import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACCOUNT_HEADER, FolderAccount } from "../../src/sync/account.ts";
import { SyncHttp } from "../../src/sync/http.ts";
import { deskRig, hostedRig, localSession, sleep, until } from "./rig.ts";

const file = () => join(mkdtempSync(join(tmpdir(), "daebot-acct-")), "sync-account.json");
const fakeFetch = (name: string | undefined, log: string[]): typeof fetch => (async (u: string | URL | Request, init?: RequestInit) => {
  log.push(`${init?.method} ${new URL(String(u)).pathname}`);
  return new Response("{}", { status: 200, headers: { "content-type": "application/json", ...(name ? { [ACCOUNT_HEADER]: encodeURIComponent(name) } : {}) } });
}) as typeof fetch;

test("a folder keeps its first account, whatever the letter case, and refuses another one for good", () => {
  const f = file();
  new FolderAccount(f).see("Alice");
  const again = new FolderAccount(f);
  again.see("alice");
  assert.equal(again.username, "Alice");
  assert.throws(() => again.see("bob"), /belongs to Alice, but you are signed in as bob/);
  assert.throws(() => again.see("Alice"), /Sync is off/);
  assert.equal(JSON.parse(readFileSync(f, "utf8")).username, "Alice");
});

test("no data leaves before the key's account is known, and nothing at all after a refusal", async () => {
  const f = file(), log: string[] = [];
  writeFileSync(f, JSON.stringify({ v: 1, username: "alice" }));
  const account = new FolderAccount(f);
  const make = () => new SyncHttp({ baseUrl: "https://daebot.live", key: "k", account, fetchImpl: fakeFetch("bob", log) });
  await assert.rejects(make().json("POST", "/api/sync/sessions", { records: [1] }), /Sync is off/);
  await assert.rejects(make().sse("/api/agent/turn", {}, () => {}), /Sync is off/);
  await assert.rejects(make().json("GET", "/x"), /Sync is off/);
  assert.deepEqual(log, ["GET /api/sync/sessions"]);
});

test("the right account is asked for once; an older server that sends no name still syncs", async () => {
  for (const name of ["alice", undefined]) {
    const log: string[] = [];
    const http = new SyncHttp({ baseUrl: "https://daebot.live", key: "k", account: new FolderAccount(file()), fetchImpl: fakeFetch(name, log) });
    await http.json("POST", "/a", {});
    await http.json("POST", "/b", {});
    assert.deepEqual(log, ["GET /api/sync/sessions", "POST /a", "POST /b"]);
  }
});

test("Dec 28 2026: one account's key on another account's folder moves nothing in either direction", async () => {
  const rig = await hostedRig();
  let desk = await deskRig(rig, rig.keys.alice);
  try {
    const mine = await localSession(desk, { title: "Alice private" });
    await desk.api("POST", `/sessions/${mine}/send`, { text: "hello" });
    const alice = await rig.as(rig.keys.alice), bob = await rig.as(rig.keys.bob);
    await until(async () => (await alice("GET", "/sessions")).body.includes(mine));
    const theirs = JSON.parse((await bob("POST", "/sessions", { title: "Bob private" })).body).sessionId as string;
    await bob("POST", `/sessions/${theirs}/send`, { text: "hi" });
    await until(async () => (await bob("GET", "/sessions")).body.includes(theirs));
    const dir = desk.dir;
    await desk.close();
    desk = await deskRig(rig, rig.keys.bob, { dir }); // the crossover: Bob's key on Alice's folder
    await until(async () => /belongs to alice/i.test((await desk.api("GET", "/sync/status")).body));
    await sleep(800);
    const local = (await desk.api("GET", "/sessions")).body;
    assert.ok(local.includes(mine), "Alice's chat stays on her computer");
    assert.ok(!local.includes(theirs), "Bob's chat never lands in Alice's folder");
    assert.ok(!(await bob("GET", "/sessions")).body.includes(mine), "Alice's chat never reaches Bob's cloud");
    assert.ok((await alice("GET", "/sessions")).body.includes(mine), "Alice's cloud is untouched");
    await desk.close();
    desk = await deskRig(rig, rig.keys.alice, { dir }); // the right key again: sync works
    await until(async () => { const s = JSON.parse((await desk.api("GET", "/sync/status")).body); return s.rounds > 0 && !s.lastError; });
  } finally { await desk.close(); await rig.gw.close(); }
});
