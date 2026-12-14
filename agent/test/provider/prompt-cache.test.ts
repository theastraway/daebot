// Prompt caching: Claude turns carry OpenRouter's top-level cache marker (automatic caching); models that cache on their
// own (DeepSeek, Qwen, ...) and local servers get no extra field; the provider's cached-token count reaches the usage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOpenRouterProvider, wantsCacheControl } from "../../src/provider/openrouter.ts";
import type { StreamEvent } from "../../src/types.ts";
import { baseCfg } from "../core/helpers.ts";

function sse(chunks: unknown[]): Response {
  const body = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function capture(usage: Record<string, unknown> = { prompt_tokens: 5, completion_tokens: 1, cost: 0 }) {
  const sent: any[] = [];
  const fetchImpl = (async (_u: string, init: any) => {
    sent.push(JSON.parse(init.body));
    return sse([{ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }], usage }]);
  }) as unknown as typeof fetch;
  return { sent, fetchImpl };
}

async function drain(it: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const ev of it) out.push(ev);
  return out;
}

test("wantsCacheControl: Claude ids (and OpenRouter's ~ aliases) only", () => {
  for (const m of ["anthropic/claude-opus-5.5", "anthropic/claude-sonnet-5.5", "anthropic/claude-haiku-5.5", "~anthropic/claude-sonnet-latest"]) assert.equal(wantsCacheControl(m), true, m);
  for (const m of ["deepseek/deepseek-v4-flash", "qwen/qwen3.8-flash", "openai/gpt-6.2-sol", "openrouter/free", "llama3.2", ""]) assert.equal(wantsCacheControl(m), false, m);
});

test("openrouter: a Claude call sends top-level cache_control ephemeral; a DeepSeek call sends none", async () => {
  const { sent, fetchImpl } = capture();
  const p = createOpenRouterProvider(baseCfg(), fetchImpl);
  await drain(p.stream({ model: "anthropic/claude-opus-5.5", pinModel: true, messages: [{ role: "system", content: "sys" }, { role: "user", content: "hi" }], tools: [] }));
  await drain(p.stream({ model: "deepseek/deepseek-v4-flash", pinModel: true, messages: [{ role: "user", content: "hi" }], tools: [] }));
  assert.deepEqual(sent[0].cache_control, { type: "ephemeral" });
  assert.equal(sent[0].model, "anthropic/claude-opus-5.5");
  assert.equal("cache_control" in sent[1], false);
  // The message bodies are unchanged: no per-block markers, so the prompt text and its order stay byte-identical.
  assert.deepEqual(sent[0].messages, [{ role: "system", content: "sys" }, { role: "user", content: "hi" }]);
});

test("mind provider name keeps the marker (MIND's proxy forwards the body to OpenRouter); a local server never gets it", async () => {
  const mind = capture();
  await drain(createOpenRouterProvider(baseCfg(), mind.fetchImpl, { name: "mind", url: "https://mind.example/llm/chat/completions", headers: () => ({}) })
    .stream({ model: "anthropic/claude-sonnet-5.5", pinModel: true, messages: [{ role: "user", content: "hi" }], tools: [] }));
  assert.deepEqual(mind.sent[0].cache_control, { type: "ephemeral" });
  const local = capture();
  await drain(createOpenRouterProvider(baseCfg(), local.fetchImpl, { name: "ollama", url: "http://127.0.0.1:11434/v1/chat/completions", headers: () => ({}) })
    .stream({ model: "anthropic/claude-sonnet-5.5", pinModel: true, messages: [{ role: "user", content: "hi" }], tools: [] }));
  assert.equal("cache_control" in local.sent[0], false);
});

test("usage carries cachedTokens from prompt_tokens_details, and leaves it out when nothing was cached", async () => {
  const hit = capture({ prompt_tokens: 80_000, completion_tokens: 400, cost: 0.05, prompt_tokens_details: { cached_tokens: 76_000 } });
  const evs = await drain(createOpenRouterProvider(baseCfg(), hit.fetchImpl).stream({ model: "anthropic/claude-opus-5.5", pinModel: true, messages: [{ role: "user", content: "hi" }], tools: [] }));
  const done = evs.find((e) => e.type === "done") as any;
  assert.deepEqual(done.usage, { promptTokens: 80_000, completionTokens: 400, costUsd: 0.05, cachedTokens: 76_000 });
  const miss = capture({ prompt_tokens: 10, completion_tokens: 2, cost: 0, prompt_tokens_details: { cached_tokens: 0 } });
  const evs2 = await drain(createOpenRouterProvider(baseCfg(), miss.fetchImpl).stream({ model: "deepseek/deepseek-v4-flash", pinModel: true, messages: [{ role: "user", content: "hi" }], tools: [] }));
  assert.deepEqual((evs2.find((e) => e.type === "done") as any).usage, { promptTokens: 10, completionTokens: 2, costUsd: 0 });
});


test("provider sort: a live call asks for the fastest endpoint; a background (autopilot) call sends no provider object", async () => {
  const { sent, fetchImpl } = capture();
  const p = createOpenRouterProvider(baseCfg(), fetchImpl, { name: "mind", url: "https://mind.example/llm/chat/completions", headers: () => ({}) });
  await drain(p.stream({ model: "deepseek/deepseek-v4-flash", pinModel: true, messages: [{ role: "user", content: "hi" }], tools: [] }));
  await drain(p.stream({ model: "deepseek/deepseek-v4-flash", pinModel: true, background: true, messages: [{ role: "user", content: "hi" }], tools: [] }));
  assert.deepEqual(sent[0].provider, { sort: "latency" });
  // MIND's proxy applies its cheaper provider order (Cohere, DeepInfra) only when the caller sent no `provider` at all.
  assert.equal("provider" in sent[1], false);
});
