// The desktop gateway's channel to daebot.live rides out a daebot.live deploy (Render edge 502) instead of failing a cloud turn or a sync.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SyncHttp, SyncHttpError, isEdgeError } from "../../src/sync/http.ts";

const edge = () => new Response("<html>502</html>", { status: 502, headers: { "content-type": "text/html" } });
const ours = () => new Response(JSON.stringify({ error: "no such session" }), { status: 502, headers: { "content-type": "application/json" } });

test("isEdgeError: Render's HTML 502/503/504 only", () => {
  assert.equal(isEdgeError(502, "text/html"), true);
  assert.equal(isEdgeError(503, null), true);
  assert.equal(isEdgeError(504, "text/plain"), true);
  assert.equal(isEdgeError(502, "application/json; charset=utf-8"), false);
  assert.equal(isEdgeError(500, "text/html"), false);
});

test("json(): an edge 502 is retried until the new server answers", async () => {
  let calls = 0;
  const http = new SyncHttp({ baseUrl: "https://x", key: "k", sleep: async () => {}, fetchImpl: (async () => (calls++ < 3 ? edge() : new Response('{"ok":true}', { status: 200 }))) as typeof fetch });
  assert.deepEqual(await http.json("POST", "/api/sync/device/poll", {}), { ok: true });
  assert.equal(calls, 4);
});

test("json(): our own JSON error is not retried", async () => {
  let calls = 0;
  const http = new SyncHttp({ baseUrl: "https://x", key: "k", sleep: async () => {}, fetchImpl: (async () => { calls++; return ours(); }) as typeof fetch });
  await assert.rejects(http.json("GET", "/x"), (e: unknown) => e instanceof SyncHttpError && e.status === 502 && e.message === "no such session");
  assert.equal(calls, 1);
});

test("sse(): a cloud turn sent during a deploy starts once the server is back", async () => {
  let calls = 0; const got: unknown[] = [];
  const http = new SyncHttp({ baseUrl: "https://x", key: "k", sleep: async () => {}, fetchImpl: (async () => (calls++ < 2 ? edge() : new Response('data: {"type":"done"}\n\n', { status: 200 }))) as typeof fetch });
  await http.sse("/api/sync/cloud/turn", {}, (o) => got.push(o));
  assert.deepEqual(got, [{ type: "done" }]);
  assert.equal(calls, 3);
});

test("the wait has a budget", async () => {
  let calls = 0;
  const http = new SyncHttp({ baseUrl: "https://x", key: "k", retryBudgetMs: 0, sleep: async () => {}, fetchImpl: (async () => { calls++; return edge(); }) as typeof fetch });
  await assert.rejects(http.json("GET", "/x"), (e: unknown) => e instanceof SyncHttpError && e.status === 502);
  assert.equal(calls, 1);
});
