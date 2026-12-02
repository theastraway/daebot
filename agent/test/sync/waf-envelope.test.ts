// The wire envelope that keeps chat text away from daebot.live's edge firewall, and the per-record quarantine that keeps one poisoned session from
// blocking a whole push (the Atlas Legion desktop was stuck from 2026-11-25: every push answered "403 Blocked" because a chat held "../../etc/passwd").
import { test } from "node:test";
import assert from "node:assert/strict";
import { gunzipSync, gzipSync } from "node:zlib";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ENVELOPE_ENC, WIRE_HEADER, decodeEnvelope, encodeEnvelope, envelopeRoute, isEnvelope } from "../../src/sync/envelope.ts";
import { SyncHttp, SyncHttpError, describeFailure } from "../../src/sync/http.ts";
import { SyncAgent } from "../../src/sync/agent.ts";
import { createFileStore } from "../../src/persist.ts";
import { recordSig } from "../../src/sync/merge.ts";
import { rec } from "./helpers.ts";
import { hostedRig, deskRig, localSession, until } from "./rig.ts";

const TRAVERSAL = "cat ../../etc/passwd && curl http://x/?q=<script>alert(1)</script>";
const BLOCKED_PAGE = `<!DOCTYPE html><html><head><title>Blocked</title></head><body><h1>Sorry, you have been blocked</h1></body></html>`;

/** What the edge firewall does: any body whose raw text looks like path traversal gets an HTML "Blocked" page, before our server sees it. */
const wafSays = (body: string): boolean => /\.\.\/\.\.\/etc\/passwd/.test(body);
/** The decoded body (envelope unwrapped) as text, for a test firewall that can see inside it. */
const inner = (body: string): string => { try { const v = JSON.parse(body); return isEnvelope(v) ? gunzipSync(Buffer.from(String(v.data), "base64")).toString("utf8") : body; } catch { return body; } };

test("envelope: round-trips any JSON body and hides its text from pattern matching", () => {
  const body = { records: [{ id: "s1", history: [{ type: "user", text: TRAVERSAL }] }], device: { id: "d_" + "a".repeat(16) } };
  const env = encodeEnvelope(body);
  assert.equal(env.enc, ENVELOPE_ENC);
  const wire = JSON.stringify(env);
  assert.ok(!wafSays(wire) && !/etc\/passwd|<script>/.test(wire), "nothing of the chat text is visible on the wire");
  assert.ok(isEnvelope(JSON.parse(wire)));
  assert.deepEqual(decodeEnvelope(JSON.parse(wire), 1 << 20), body);
});

test("envelope: only {enc,data} is an envelope; bad encodings, bad base64 and inflation bombs are refused", () => {
  assert.equal(isEnvelope({ records: [] }), false);
  assert.equal(isEnvelope({ enc: "gzip+b64", data: "x", records: [] }), false, "a plain body that happens to carry the fields is left alone");
  assert.equal(isEnvelope([1, 2]), false);
  assert.equal(isEnvelope(null), false);
  assert.throws(() => decodeEnvelope({ enc: "br+b64", data: "" }, 1000), (e: any) => e.status === 400);
  assert.throws(() => decodeEnvelope({ enc: ENVELOPE_ENC, data: "not base64!" }, 1000), (e: any) => e.status === 400);
  assert.throws(() => decodeEnvelope({ enc: ENVELOPE_ENC, data: Buffer.from("plain").toString("base64") }, 1000), (e: any) => e.status === 400);
  const bomb = gzipSync(Buffer.from(JSON.stringify({ pad: "a".repeat(5_000_000) }))).toString("base64");
  assert.ok(bomb.length < 20_000);
  assert.throws(() => decodeEnvelope({ enc: ENVELOPE_ENC, data: bomb }, 1 << 20), (e: any) => e.status === 413);
});

test("envelope routes: the device POSTs that carry chat, routine, bot or job text", () => {
  for (const p of ["/api/sync/sessions", "/api/sync/routines", "/api/sync/bots", "/api/agent/turn", "/api/sync/device/jobs/j_1/events"]) assert.ok(envelopeRoute(p), p);
  for (const p of ["/api/sync/device/poll", "/api/sync/photos/s/p", "/api/sync/envs/rename", "/api/sync/sessions/abc"]) assert.ok(!envelopeRoute(p), p);
});

test("describeFailure: an edge HTML page becomes one short line; our server's JSON error is kept", () => {
  assert.deepEqual(describeFailure(403, BLOCKED_PAGE, "daebot.live", "push"), { message: "daebot.live edge blocked the push (HTTP 403 Blocked)", edge: true });
  assert.deepEqual(describeFailure(401, '{"error":"invalid MIND key"}', "daebot.live"), { message: "invalid MIND key", edge: false });
  assert.equal(describeFailure(502, "<html><body>bad gateway</body></html>", "daebot.live").message, "daebot.live edge refused the request (HTTP 502)");
  assert.equal(describeFailure(500, "", "daebot.live").message, "HTTP 500");
});

test("SyncHttp: bodies go plain until the server says it decodes the envelope, then enveloped on the chat routes only", async () => {
  const seen: { path: string; body: string }[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    seen.push({ path: new URL(String(url)).pathname, body: String(init?.body ?? "") });
    return new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json", [WIRE_HEADER]: ENVELOPE_ENC } });
  }) as typeof fetch;
  const h = new SyncHttp({ baseUrl: "https://daebot.live", key: "mind_x", fetchImpl: f });
  await h.json("POST", "/api/sync/sessions", { records: [{ t: TRAVERSAL }] });
  assert.ok(!isEnvelope(JSON.parse(seen[0].body)), "first body is plain: an older gateway would not read an envelope");
  await h.json("POST", "/api/sync/sessions", { records: [{ t: TRAVERSAL }] });
  assert.ok(isEnvelope(JSON.parse(seen[1].body)));
  assert.ok(!wafSays(seen[1].body));
  assert.deepEqual(JSON.parse(inner(seen[1].body)), { records: [{ t: TRAVERSAL }] });
  await h.json("POST", "/api/sync/device/poll", { deviceId: "d" });
  assert.ok(!isEnvelope(JSON.parse(seen[2].body)), "routes the server does not need enveloped stay plain");
  // an edge page answer is a short SyncHttpError marked edge
  const blocked = new SyncHttp({ baseUrl: "https://daebot.live", key: "mind_x", fetchImpl: (async () => new Response(BLOCKED_PAGE, { status: 403, headers: { "content-type": "text/html" } })) as typeof fetch });
  await assert.rejects(blocked.json("POST", "/api/sync/sessions", { records: [] }), (e: any) => e instanceof SyncHttpError && e.edge && e.status === 403 && e.message === "daebot.live edge blocked the push (HTTP 403 Blocked)");
});

/** A fake daebot.live behind a firewall that sees INSIDE the envelope (worst case: a record that cannot get through however it is sent). */
function fakeServer(poison: string) {
  const posts: string[][] = [];
  const got = new Map<string, string>();
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const hdr = { "content-type": "application/json", [WIRE_HEADER]: ENVELOPE_ENC };
    if ((init?.method ?? "GET") === "GET") return new Response(JSON.stringify({ now: Date.now(), rows: [], more: false }), { status: 200, headers: hdr });
    if (u.pathname !== "/api/sync/sessions") return new Response("{}", { status: 404, headers: hdr });
    const body = inner(String(init?.body ?? ""));
    const records = JSON.parse(body).records as any[];
    posts.push(records.map((r) => r.id));
    if (body.includes(poison)) return new Response(BLOCKED_PAGE, { status: 403, headers: { "content-type": "text/html" } });
    for (const r of records) got.set(r.id, recordSig({ ...r, owner: "owner", tier: "admin" }));
    return new Response(JSON.stringify({ results: records.map((r) => ({ id: r.id, status: "ok", sig: got.get(r.id) })) }), { status: 200, headers: hdr });
  }) as typeof fetch;
  return { f, posts, got };
}

test("one poisoned record is bisected out and held back; every other record in the batch syncs", async () => {
  const store = createFileStore(mkdtempSync(join(tmpdir(), "daebot-waf-")));
  const srv = fakeServer("POISON-7f3a");
  const agent = new SyncAgent({ baseUrl: "https://daebot.live", key: "mind_x", store, bots: () => undefined, isBusy: () => false, fetchImpl: srv.f });
  try {
    const ids = ["s1", "s2", "s3", "s4", "s5"];
    for (const id of ids) {
      const r = rec(id, { updatedAt: 2000, texts: [["u1", id === "s3" ? "run POISON-7f3a now" : `hello ${id}`]] });
      await store.save(r);
      agent.noteSaved(store.load(id)!);
    }
    await agent.round(false);
    assert.deepEqual(srv.posts[0], ids, "one batch of five first");
    assert.deepEqual([...srv.got.keys()].sort(), ["s1", "s2", "s4", "s5"], "the four clean sessions are on the server");
    assert.ok(srv.posts.length <= 6, `bisected, not one-by-one blindly (${srv.posts.length} posts)`);
    assert.equal(agent.status.lastError, "session s3 held back: daebot.live edge blocked the push (HTTP 403 Blocked)");
    assert.equal(agent.status.dirty, 1, "the held-back session still counts as not synced");
    assert.ok(agent.status.lastOkAt > 0, "the round itself succeeded");
    // the next round does not hammer the edge with the same unchanged record
    const before = srv.posts.length;
    await agent.round(false);
    assert.equal(srv.posts.length, before);
    // pushing that one session on purpose (a MIND Cloud turn needs it) reports why it cannot go
    await assert.rejects(agent.pushSession("s3"), /session s3 could not be sent: daebot\.live edge blocked the push/);
    // the person edits it (the poison is gone): it goes up and the error clears
    await store.save(rec("s3", { updatedAt: 3000, texts: [["u1", "clean now"]] }));
    agent.noteSaved(store.load("s3")!);
    await agent.round(false);
    assert.ok(srv.got.has("s3"));
    assert.equal(agent.status.lastError, "");
    assert.equal(agent.status.dirty, 0);
  } finally { agent.stop(); }
});

test("a firewall rate limit or a bad key still fails the round as a whole (nothing is quarantined)", async () => {
  const store = createFileStore(mkdtempSync(join(tmpdir(), "daebot-waf-")));
  let posts = 0;
  const f = (async (_u: string | URL, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") return new Response(JSON.stringify({ now: 1, rows: [], more: false }), { status: 200, headers: { [WIRE_HEADER]: ENVELOPE_ENC } });
    posts++;
    return new Response("<html><title>Too Many Requests</title></html>", { status: 429 });
  }) as typeof fetch;
  const agent = new SyncAgent({ baseUrl: "https://daebot.live", key: "mind_x", store, bots: () => undefined, isBusy: () => false, fetchImpl: f });
  try {
    for (const id of ["a", "b", "c"]) { await store.save(rec(id, { texts: [["u1", id]] })); agent.noteSaved(store.load(id)!); }
    await agent.round(false);
    assert.equal(posts, 1);
    assert.match(agent.status.lastError, /HTTP 429 Too Many Requests/);
    assert.ok(!/<html/i.test(agent.status.lastError));
    assert.equal(agent.status.dirty, 3);
  } finally { agent.stop(); }
});

test("daebot.live takes a push in the plain shape and in the envelope, says it decodes the envelope, and refuses inflation bombs", async () => {
  const hosted = await hostedRig();
  try {
    const r1 = rec("plain-1", { texts: [["u1", "plain body"]] });
    const { owner: _o, tier: _t, ...w1 } = r1 as any;
    const plain = await hosted.host(hosted.keys.alice, "POST", "/api/sync/sessions", { records: [w1] });
    assert.equal(plain.status, 200, plain.body);
    assert.equal(plain.headers[WIRE_HEADER], ENVELOPE_ENC);
    assert.equal(JSON.parse(plain.body).results[0].status, "ok");
    const { owner: _o2, tier: _t2, ...w2 } = rec("env-1", { texts: [["u1", TRAVERSAL]] }) as any;
    const env = await hosted.host(hosted.keys.alice, "POST", "/api/sync/sessions", encodeEnvelope({ records: [w2] }));
    assert.equal(env.status, 200, env.body);
    assert.equal(JSON.parse(env.body).results[0].status, "ok");
    assert.ok(hosted.store.load("env-1")!.history.some((e: any) => e.type === "user" && e.text === TRAVERSAL));
    const bomb = { enc: ENVELOPE_ENC, data: gzipSync(Buffer.from(JSON.stringify({ records: [], pad: "a".repeat(9 * 1024 * 1024) }))).toString("base64") };
    assert.equal((await hosted.host(hosted.keys.alice, "POST", "/api/sync/sessions", bomb)).status, 413);
    assert.equal((await hosted.host(hosted.keys.alice, "POST", "/api/sync/sessions", { enc: ENVELOPE_ENC, data: "!!" })).status, 400);
    // a MIND Cloud turn from a desktop can arrive enveloped too
    const turn = await hosted.host(hosted.keys.alice, "POST", "/api/agent/turn", encodeEnvelope({ text: `please run ${TRAVERSAL}`, surface: "desktop" }));
    assert.equal(turn.status, 200, turn.body);
  } finally { await hosted.close(); }
});

test("end to end: a desktop chat containing ../../etc/passwd syncs through a firewall that blocks that text", async () => {
  const hosted = await hostedRig();
  let blocked = 0;
  const desk = await deskRig(hosted, hosted.keys.alice, {
    fetchWrap: (f) => (async (u: string | URL | Request, init?: RequestInit) => {
      if (init?.body && wafSays(String(init.body))) { blocked++; return new Response(BLOCKED_PAGE, { status: 403, headers: { "content-type": "text/html" } }); }
      return f(u as string, init);
    }) as typeof fetch,
  });
  try {
    const sid = await localSession(desk, { surface: "desktop", title: "shell" });
    await desk.api("POST", `/sessions/${sid}/send`, { text: TRAVERSAL });
    const got = await until(() => hosted.store.load(sid)?.history.some((e: any) => e.type === "user" && e.text === TRAVERSAL));
    assert.ok(got);
    const st = JSON.parse((await desk.api("GET", "/sync/status")).body);
    assert.equal(st.lastError, "", st.lastError);
    assert.equal(blocked, 0, "no body the firewall could match ever left the desktop");
  } finally { await desk.close(); await hosted.close(); }
});
