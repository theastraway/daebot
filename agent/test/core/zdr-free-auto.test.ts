import { test } from "node:test";
import assert from "node:assert/strict";
import { rewriteBody, zdrFetch, isOpenRouterCompletion, ZdrRewriteError, ZDR_LIST_URL } from "../../src/provider/zdr.ts";
import { createModelCatalog, FREE_AUTO_ID, FREE_AUTO_NAME } from "../../src/models.ts";

const ZDR = new Set(["qwen/qwen3.8-flash", "deepseek/deepseek-v4-flash"]);

test("rewriteBody: data_collection deny + zdr true, other provider keys kept, non-ZDR model swapped to the fallback", () => {
  const out = rewriteBody({ model: "nvidia/nemotron-3-ultra-550b-a55b:free", provider: { order: ["x"] }, messages: [] }, ZDR, "qwen/qwen3.8-flash");
  assert.deepEqual(out.provider, { order: ["x"], data_collection: "deny", zdr: true });
  assert.equal(out.model, "qwen/qwen3.8-flash");
  const kept = rewriteBody({ model: "deepseek/deepseek-v4-flash" }, ZDR, "qwen/qwen3.8-flash");
  assert.equal(kept.model, "deepseek/deepseek-v4-flash");
  const free = rewriteBody({ model: FREE_AUTO_ID }, ZDR, "qwen/qwen3.8-flash");
  assert.equal(free.model, "qwen/qwen3.8-flash", "the raw free router has no ZDR endpoint");
  const unknown = rewriteBody({ model: "a/b:free" }, undefined, "f");
  assert.equal(unknown.model, "a/b:free", "no list: model left, zdr still on");
  assert.equal((unknown.provider as any).zdr, true);
});

test("zdrFetch: only OpenRouter completion POSTs are rewritten; MIND's proxy and other hosts pass through untouched", async () => {
  const seen: { url: string; body?: string }[] = [];
  const base = (async (u: any, init?: any) => {
    const url = String(u);
    if (url === ZDR_LIST_URL) return new Response(JSON.stringify({ data: [...ZDR].map((model_id) => ({ model_id })) }), { status: 200 });
    seen.push({ url, body: init?.body });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const f = zdrFetch(base);
  await f("https://openrouter.ai/api/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "z-ai/glm-5.2:free" }) });
  const sent = JSON.parse(seen[0].body!);
  assert.equal(sent.model, "deepseek/deepseek-v4-flash", "the built-in ZDR fallback has ZDR endpoints with tools");
  assert.deepEqual(sent.provider, { data_collection: "deny", zdr: true });
  await f("https://mindapp.onrender.com/developer/v1/llm/chat/completions", { method: "POST", body: '{"model":"z-ai/glm-5.2:free"}' });
  assert.equal(seen[1].body, '{"model":"z-ai/glm-5.2:free"}', "MIND enforces ZDR on its own side");
  await f("https://openrouter.ai/api/v1/models");
  assert.equal(seen[2].body, undefined);
  await assert.rejects(f("https://openrouter.ai/api/v1/chat/completions", { method: "POST", body: "not json" }), ZdrRewriteError);
  assert.equal(seen.length, 3, "an unrewritable body is never sent");
  assert.equal(isOpenRouterCompletion("https://openrouter.ai/api/v1/completions", "post"), true);
});

test("catalog: Free Auto is always offered first, named as MIND names it, free on every plan", async () => {
  const mindRows = { models: [{ id: "qwen/qwen3.8-flash", name: "Qwen" }, { id: "nvidia/nemotron-3-ultra-550b-a55b:free", name: "Nemotron Ultra (free)" }] };
  const cfg: any = { mindBaseUrl: "https://mind.test/developer/v1", models: { default: "qwen/qwen3.8-flash", cheap: "", fallback: [] }, freeModel: FREE_AUTO_ID };
  const cat = createModelCatalog({ cfg, fetchImpl: (async () => new Response(JSON.stringify(mindRows), { status: 200 })) as any });
  const free = await cat.list("k", true);
  assert.equal(free.models[0].id, FREE_AUTO_ID);
  assert.equal(free.models[0].name, FREE_AUTO_NAME);
  assert.equal(free.models[0].allowed, true);
  assert.equal(free.models.filter((m) => m.id === FREE_AUTO_ID).length, 1);
  const offline = createModelCatalog({ cfg, fetchImpl: (async () => { throw new Error("down"); }) as any });
  assert.equal((await offline.list("k2", true)).models[0].id, FREE_AUTO_ID);
});
