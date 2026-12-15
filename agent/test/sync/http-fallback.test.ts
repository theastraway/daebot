// A local Daebot reaches hosted Daebot on daebot.m-i-n-d.ai and moves to daebot.live only when the primary cannot be reached at all.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SyncHttp } from "../../src/sync/http.ts";
import { CLOUD_FALLBACK_URL, CLOUD_URL, cloudFallbacks, cloudUrl } from "../../src/cloud.ts";

test("cloudUrl: daebot.m-i-n-d.ai by default with daebot.live as fallback; DAEBOT_SYNC_URL pins one URL and drops the fallback", () => {
  assert.equal(CLOUD_URL, "https://daebot.m-i-n-d.ai");
  assert.equal(cloudUrl({}), CLOUD_URL);
  assert.deepEqual(cloudFallbacks({}), [CLOUD_FALLBACK_URL]);
  assert.equal(cloudUrl({ DAEBOT_SYNC_URL: "https://sandbox.example/ " }), "https://sandbox.example");
  assert.deepEqual(cloudFallbacks({ DAEBOT_SYNC_URL: "https://sandbox.example" }), []);
});

test("SyncHttp: a network failure on the primary moves to the fallback for good; an HTTP answer never does", async () => {
  const seen: string[] = [];
  const fetchImpl = (async (url: string) => {
    seen.push(url);
    if (url.startsWith("https://a.example")) throw new TypeError("fetch failed"); // DNS hijacked / TLS mismatch
    return new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  const http = new SyncHttp({ baseUrl: "https://a.example", fallbackUrls: ["https://b.example/"], key: "k", fetchImpl });
  assert.deepEqual(await http.json("GET", "/api/sync/x"), { ok: true });
  assert.equal(http.url, "https://b.example");
  await http.json("GET", "/api/sync/y");
  assert.deepEqual(seen, ["https://a.example/api/sync/x", "https://b.example/api/sync/x", "https://b.example/api/sync/y"]);

  // A 4xx/5xx JSON answer from the primary is a real answer: no failover.
  let calls = 0;
  const h2 = new SyncHttp({ baseUrl: "https://a.example", fallbackUrls: ["https://b.example"], key: "k", fetchImpl: (async () => { calls++; return new Response('{"error":"nope"}', { status: 403, headers: { "content-type": "application/json" } }); }) as typeof fetch });
  await assert.rejects(h2.json("GET", "/x"));
  assert.equal(h2.url, "https://a.example");
  assert.equal(calls, 1);

  // A blip later on the fallback rotates back to the primary (never stranded); when every origin fails, the error surfaces.
  let primaryUp = true, fallbackUp = true;
  const seen2: string[] = [];
  const flaky = (async (url: string) => {
    seen2.push(url);
    if ((url.startsWith("https://a.example") && !primaryUp) || (url.startsWith("https://b.example") && !fallbackUp)) throw new TypeError("fetch failed");
    return new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  const h4 = new SyncHttp({ baseUrl: "https://a.example", fallbackUrls: ["https://b.example"], key: "k", fetchImpl: flaky });
  primaryUp = false;
  await h4.json("GET", "/1");
  assert.equal(h4.url, "https://b.example");
  primaryUp = true; fallbackUp = false;
  await h4.json("GET", "/2");
  assert.equal(h4.url, "https://a.example", "rotated back to the primary");
  primaryUp = false;
  await assert.rejects(h4.json("GET", "/3"), TypeError);
  assert.deepEqual(seen2.slice(-2), ["https://a.example/3", "https://b.example/3"], "each origin tried once per request");

  // No fallback configured: the network error surfaces as before.
  const h3 = new SyncHttp({ baseUrl: "https://a.example", key: "k", fetchImpl });
  await assert.rejects(h3.json("GET", "/x"), TypeError);
});
