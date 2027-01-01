import { test } from "node:test";
import assert from "node:assert/strict";
import { MyNews } from "../../src/gateway/my-news.ts";

const alice = { id: "u_alice", username: "alice", tier: "staff" as const, owner: false };

function rig(answers: Record<string, [number, unknown]>, key: string | null = "mind_k") {
  const calls: { url: string; method: string; key: string; body: any }[] = [];
  const fetchImpl = (async (url: string, init: any) => {
    const u = new URL(url);
    calls.push({ url: u.pathname + u.search, method: init.method, key: init.headers["X-API-Key"], body: init.body ? JSON.parse(init.body) : undefined });
    const [status, body] = answers[`${init.method} ${u.pathname}`] ?? [404, { detail: "no" }];
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { n: new MyNews({ baseUrl: "https://mind.test/developer/v1", keyFor: () => key ?? undefined, fetchImpl }), calls };
}

test("my news: reads MIND with the person's own key, page and topic passed on", async () => {
  const r = rig({ "GET /my-news": [200, { enabled: true, items: [{ id: "news_1" }] }] });
  assert.ok(r.n.handles("/apps/news") && r.n.handles("/apps/news/refresh") && !r.n.handles("/apps/newsletter"));
  const a = await r.n.handle(alice, "GET", "/apps/news", {}, new URLSearchParams("page=2&topic=Mets trade rumors"));
  assert.equal(a.status, 200);
  assert.equal(a.body.enabled, true);
  assert.equal(r.calls[0].url, "/my-news?page=2&topic=Mets+trade+rumors");
  assert.equal(r.calls[0].key, "mind_k");
  await r.n.handle(alice, "GET", "/apps/news", {}, new URLSearchParams("peek=1"));
  assert.equal(r.calls[1].url, "/my-news?peek=true");
});

test("my news: not signed in with MIND means no tab, and nothing is sent", async () => {
  const r = rig({}, null);
  assert.deepEqual((await r.n.handle(alice, "GET", "/apps/news", {})).body, { enabled: false });
  assert.deepEqual((await r.n.handle(alice, "POST", "/apps/news/refresh", {})).body, { enabled: false });
  assert.equal(r.calls.length, 0);
});

test("my news: topics, refresh and dismiss go to the right MIND routes", async () => {
  const r = rig({
    "PUT /my-news/topics": [200, { enabled: true, topics: ["Mets"] }],
    "POST /my-news/refresh": [429, { detail: "Your news was just updated. Try again in 12 min." }],
    "POST /my-news/news_0123456789abcdef01234567/feedback": [200, { status: "ok" }],
  });
  assert.deepEqual((await r.n.handle(alice, "POST", "/apps/news/topics", { topics: ["Mets", 5, "Radiohead tour"] })).body.topics, ["Mets"]);
  assert.deepEqual(r.calls[0].body, { topics: ["Mets", "Radiohead tour"] });
  assert.equal(r.calls[0].method, "PUT");
  const wait = await r.n.handle(alice, "POST", "/apps/news/refresh", {});
  assert.equal(wait.status, 429);
  assert.match(String(wait.body.error), /Try again in 12 min/);
  assert.equal((await r.n.handle(alice, "POST", "/apps/news/dismiss", { id: "news_0123456789abcdef01234567" })).status, 200);
  assert.deepEqual(r.calls[2].body, { action: "dismiss" });
  // An id that is not a story id never reaches MIND (no path tricks).
  assert.equal((await r.n.handle(alice, "POST", "/apps/news/dismiss", { id: "../tester-account/reset" })).status, 400);
  assert.equal(r.calls.length, 3);
  assert.equal((await r.n.handle(alice, "DELETE", "/apps/news", {})).status, 405);
});

test("my news: MIND down is a plain error", async () => {
  const n = new MyNews({ baseUrl: "https://mind.test/developer/v1", keyFor: () => "k", fetchImpl: (async () => { throw new Error("down"); }) as unknown as typeof fetch });
  assert.equal((await n.handle(alice, "GET", "/apps/news", {})).status, 502);
});
