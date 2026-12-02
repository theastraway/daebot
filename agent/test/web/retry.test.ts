// A deploy of daebot.live (Render edge 502 for up to a minute) must not surface as "HTTP 502" on an old session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const r: any = await import(new URL("../../web/retry.js", import.meta.url).href);
const edge = (status = 502) => new Response("<html>Bad Gateway</html>", { status, headers: { "content-type": "text/html" } });
const ours = (status = 502) => new Response(JSON.stringify({ error: "MIND could not be reached" }), { status, headers: { "content-type": "application/json" } });
const ok = () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
function clock() { let t = 0; return { now: () => t, sleep: async (ms: number) => { t += ms; } }; }

test("an edge 502/503/504 is transient; our own JSON 502 is not", () => {
  assert.equal(r.isEdgeError(edge(502)), true);
  assert.equal(r.isEdgeError(edge(503)), true);
  assert.equal(r.isEdgeError(edge(504)), true);
  assert.equal(r.isEdgeError(ours(502)), false);
  assert.equal(r.isEdgeError(new Response("", { status: 500 })), false);
  assert.equal(r.isEdgeError(ok()), false);
});

test("reads retry; a POST only on an edge error and never the turn-starting /send", () => {
  for (const m of ["GET", "HEAD", "PATCH", "PUT", "DELETE"]) assert.equal(r.canRetry(m, "/sessions/x", { edge: false }), true, m);
  assert.equal(r.canRetry("POST", "/sessions", { edge: true }), true);
  assert.equal(r.canRetry("POST", "/sessions", { edge: false }), false);
  assert.equal(r.canRetry("POST", "/sessions/abc/send", { edge: true }), false);
  assert.equal(r.canRetry("POST", "/api/agent/turn?x=1", { edge: true }), false);
});

test("opening an old session during a deploy waits for the server instead of failing", async () => {
  const c = clock(); const seq = [edge(), edge(), edge(503), ok()]; let calls = 0; const waits: unknown[] = [];
  const res = await r.fetchRetrying(async () => seq[calls++], { method: "GET", path: "/sessions/old/history", onWait: (on: boolean, back?: boolean) => waits.push([on, back]), ...c });
  assert.equal(res.status, 200);
  assert.equal(calls, 4);
  assert.deepEqual(waits, [[true, undefined], [false, true]]);
});

test("a gateway restart (connection refused) is waited out for reads", async () => {
  const c = clock(); let calls = 0;
  const res = await r.fetchRetrying(async () => { if (calls++ < 2) throw new TypeError("Failed to fetch"); return ok(); }, { method: "GET", path: "/sessions", ...c });
  assert.equal(res.status, 200);
});

test("gives up after the budget and hands back the last answer", async () => {
  const c = clock(); let calls = 0; const waits: unknown[] = [];
  const res = await r.fetchRetrying(async () => { calls++; return edge(); }, { method: "GET", path: "/x", budgetMs: 10_000, onWait: (on: boolean, back?: boolean) => waits.push([on, back]), ...c });
  assert.equal(res.status, 502);
  assert.ok(calls > 3 && calls < 10, `calls ${calls}`);
  assert.deepEqual(waits.at(-1), [false, false]);
});

test("never retries /send, our own errors, or an abort", async () => {
  const c = clock(); let calls = 0;
  assert.equal((await r.fetchRetrying(async () => { calls++; return edge(); }, { method: "POST", path: "/sessions/a/send", ...c })).status, 502);
  assert.equal((await r.fetchRetrying(async () => { calls++; return ours(); }, { method: "GET", path: "/bots", ...c })).status, 502);
  await assert.rejects(r.fetchRetrying(async () => { calls++; throw Object.assign(new Error("aborted"), { name: "AbortError" }); }, { method: "GET", path: "/x", ...c }));
  await assert.rejects(r.fetchRetrying(async () => { calls++; throw new TypeError("Failed to fetch"); }, { method: "POST", path: "/sessions/a/send", ...c }));
  assert.equal(calls, 4);
});

test("app.js sends every request through fetchRetrying", () => {
  const src = readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
  const api = src.slice(src.indexOf("async function api("), src.indexOf("async function json("));
  assert.match(api, /fetchRetrying\(\(\) => fetch\(path/);
  assert.match(src, /import \{ fetchRetrying \} from "\/retry\.js";/);
});
