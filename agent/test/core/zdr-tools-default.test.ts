import { test } from "node:test";
import assert from "node:assert/strict";
import { zdrToolModels, checkZdrTools, DEFAULT_ZDR_FALLBACK, ZDR_LIST_URL } from "../../src/provider/zdr.ts";
import { loadConfig } from "../../src/config.ts";
import { DEFAULT_POLICY } from "../../src/provider/policy.ts";

// Shape of GET https://openrouter.ai/api/v1/endpoints/zdr on Dec 3 2026 for the models that matter here.
const ROWS = [
  { model_id: "qwen/qwen3.8-flash", provider_name: "Featherless", supported_parameters: ["max_tokens", "temperature"] },
  { model_id: "deepseek/deepseek-v4-flash", provider_name: "DeepInfra", supported_parameters: ["tools", "tool_choice"] },
  { model_id: "deepseek/deepseek-v4.1-flash", provider_name: "Fireworks", supported_parameters: ["tools"] },
];
const list = (rows: unknown[]) => (async (u: any) => String(u) === ZDR_LIST_URL ? new Response(JSON.stringify({ data: rows })) : new Response("", { status: 404 })) as typeof fetch;

test("zdrToolModels: only models with a ZDR endpoint that takes tools", () => {
  assert.deepEqual([...zdrToolModels(ROWS)].sort(), ["deepseek/deepseek-v4-flash", "deepseek/deepseek-v4.1-flash"]);
});

test("checkZdrTools: qwen3.8-flash (Featherless, no tools) fails; the deepseek default passes; unreadable list and local models are unknown", async () => {
  assert.equal(await checkZdrTools("qwen/qwen3.8-flash", list(ROWS)), false);
  assert.equal(await checkZdrTools("deepseek/deepseek-v4-flash", list(ROWS)), true);
  assert.equal(await checkZdrTools("deepseek/deepseek-v4-flash", list([])), undefined);
  assert.equal(await checkZdrTools("deepseek/deepseek-v4-flash", (async () => { throw new Error("offline"); }) as typeof fetch), undefined);
  assert.equal(await checkZdrTools("ollama/qwen3.8-flash-next:125b-mlx", list(ROWS)), undefined);
});

test("built-in chat models all have ZDR endpoints with tools (default, cheap, fallback, light tier, ZDR fallback)", () => {
  const c = loadConfig({ MINDCLAW_CONFIG: "/nonexistent.json" });
  const ok = zdrToolModels(ROWS);
  for (const m of [c.models.default, c.models.cheap, ...c.models.fallback, DEFAULT_POLICY.light.model, DEFAULT_ZDR_FALLBACK]) assert.ok(ok.has(m), `${m} needs a ZDR+tools endpoint`);
  assert.notEqual(c.models.fallback[0], c.models.default, "the fallback is a different model");
});
