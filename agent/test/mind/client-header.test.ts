import { test } from "node:test";
import assert from "node:assert/strict";
import { clientValue, isMindUrl, surfaceFor, withClientHeader, withMindClient } from "../../src/mind/client-header.ts";

function recorder() {
  const seen: { url: string; headers: Headers }[] = [];
  const base = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
    seen.push({ url, headers: new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)) });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  return { base, seen };
}

test("surfaceFor: hosted is web, desktop engine is desktop, else cli", () => {
  assert.equal(surfaceFor({ hosted: true, env: { DAEBOT_DESKTOP_PID: "123" } }), "daebot-web");
  assert.equal(surfaceFor({ hosted: false, env: { DAEBOT_DESKTOP_PID: "123" } }), "daebot-desktop");
  assert.equal(surfaceFor({ hosted: false, env: {} }), "daebot-cli");
});

test("clientValue: surface@version, version dropped when MIND would reject it", () => {
  assert.equal(clientValue("daebot-web", "0.3.98"), "daebot-web@0.3.98");
  assert.equal(clientValue("daebot-cli", "unknown"), "daebot-cli");
  assert.equal(clientValue("daebot-cli", undefined), "daebot-cli");
});

test("isMindUrl: m-i-n-d.ai and subdomains, the configured base origin, nothing else", () => {
  assert.ok(isMindUrl("https://m-i-n-d.ai/developer/v1/profile"));
  assert.ok(isMindUrl("https://sandbox.m-i-n-d.ai/mcp"));
  assert.ok(isMindUrl("http://localhost:8000/developer/v1/x", "http://localhost:8000/developer/v1"));
  assert.ok(!isMindUrl("https://openrouter.ai/api/v1/chat/completions", "https://m-i-n-d.ai/developer/v1"));
  assert.ok(!isMindUrl("https://evil-m-i-n-d.ai/x"));
  assert.ok(!isMindUrl("https://m-i-n-d.ai.evil.com/x"));
  assert.ok(!isMindUrl("not a url"));
});

test("withClientHeader: MIND calls get the header, keeping the caller's own headers", async () => {
  const { base, seen } = recorder();
  const f = withClientHeader(base, { surface: "daebot-web", version: "0.3.98" });
  await f("https://m-i-n-d.ai/developer/v1/profile", { headers: { "X-API-Key": "mind_x", Accept: "application/json" } });
  assert.equal(seen[0].headers.get("x-mind-client"), "daebot-web@0.3.98");
  assert.equal(seen[0].headers.get("x-api-key"), "mind_x");
  assert.equal(seen[0].headers.get("accept"), "application/json");
});

test("withClientHeader: other hosts are untouched", async () => {
  const { base, seen } = recorder();
  const f = withClientHeader(base, { surface: "daebot-web", version: "1.0.0" });
  await f("https://openrouter.ai/api/v1/chat/completions", { headers: { Authorization: "Bearer x" } });
  assert.equal(seen[0].headers.get("x-mind-client"), null);
});

test("withClientHeader: a header the caller set wins", async () => {
  const { base, seen } = recorder();
  const f = withClientHeader(base, { surface: "daebot-cli", version: "1.0.0" });
  await f("https://m-i-n-d.ai/developer/v1/x", { headers: { "X-MIND-Client": "daebot-desktop@2.0.0" } });
  assert.equal(seen[0].headers.get("x-mind-client"), "daebot-desktop@2.0.0");
});

test("withClientHeader: Request input, URL input and array headers", async () => {
  const { base, seen } = recorder();
  const f = withClientHeader(base, { surface: "daebot-desktop", version: "1.0.0" });
  await f(new Request("https://m-i-n-d.ai/mcp", { headers: { "X-API-Key": "mind_r" } }));
  await f(new URL("https://m-i-n-d.ai/developer/v1/llm/chat/completions"), { method: "POST", headers: [["X-API-Key", "mind_a"]] });
  assert.equal(seen[0].headers.get("x-mind-client"), "daebot-desktop@1.0.0");
  assert.equal(seen[0].headers.get("x-api-key"), "mind_r");
  assert.equal(seen[1].headers.get("x-mind-client"), "daebot-desktop@1.0.0");
  assert.equal(seen[1].headers.get("x-api-key"), "mind_a");
});

test("withMindClient: calls inside the scope (across awaits) are daebot-engineer; outside it the process surface", async () => {
  const { base, seen } = recorder();
  const f = withClientHeader(base, { surface: "daebot-desktop", version: "1.0.0" });
  await withMindClient("daebot-engineer", async () => {
    await new Promise((r) => setTimeout(r, 1));
    await f("https://m-i-n-d.ai/developer/v1/todos");
  });
  await f("https://m-i-n-d.ai/developer/v1/todos");
  assert.equal(seen[0].headers.get("x-mind-client"), "daebot-engineer@1.0.0");
  assert.equal(seen[1].headers.get("x-mind-client"), "daebot-desktop@1.0.0");
});
