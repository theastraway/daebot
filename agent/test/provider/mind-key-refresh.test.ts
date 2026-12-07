// A model call MIND refused with 401 (key revoked by another device's sign-in) refreshes the key and retries once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { withKeyRefresh } from "../../src/provider/mind.ts";

const fakeMind = (good: string, seen: string[]) => (async (_u: unknown, init?: RequestInit) => {
  const k = (init?.headers as Record<string, string>)["X-API-Key"];
  seen.push(k);
  return new Response(k === good ? "ok" : '{"detail":"Invalid or revoked API key."}', { status: k === good ? 200 : 401 });
}) as typeof fetch;

test("401 on a model call: refresh, then retry with the new key", async () => {
  let key = "old"; let refreshes = 0; const seen: string[] = [];
  const f = withKeyRefresh(fakeMind("new", seen), () => key, async () => { refreshes++; key = "new"; return true; });
  const res = await f("https://m/llm/chat/completions", { method: "POST", headers: { "X-API-Key": key }, body: "{}" });
  assert.equal(res.status, 200);
  assert.deepEqual(seen, ["old", "new"]);
  assert.equal(refreshes, 1);
});

test("key already rotated by another call: retry with it, no second refresh", async () => {
  let key = "old"; let refreshes = 0; const seen: string[] = [];
  const f = withKeyRefresh(fakeMind("new", seen), () => key, async () => { refreshes++; return true; });
  const p = f("u", { headers: { "X-API-Key": "old" }, body: "{}" });
  key = "new";
  assert.equal((await p).status, 200);
  assert.equal(refreshes, 0);
});

test("refresh fails: the original 401 is returned, one call only", async () => {
  const seen: string[] = [];
  const f = withKeyRefresh(fakeMind("new", seen), () => "old", async () => false);
  assert.equal((await f("u", { headers: { "X-API-Key": "old" } })).status, 401);
  assert.deepEqual(seen, ["old"]);
});

test("no refresher (API-key sign-in): fetch is unchanged", async () => {
  const base = fakeMind("x", []);
  assert.equal(withKeyRefresh(base, () => "k", undefined), base);
});
