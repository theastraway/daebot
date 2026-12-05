import { test } from "node:test";
import assert from "node:assert/strict";
import { zdrToolModels, checkZdrTools, DEFAULT_ZDR_FALLBACK, ZDR_LIST_URL } from "../../src/provider/zdr.ts";
import { loadConfig } from "../../src/config.ts";
import { DEFAULT_POLICY } from "../../src/provider/policy.ts";
import { DEFAULT_VISION } from "../../src/tools/photo.ts";

// Shape of GET https://openrouter.ai/api/v1/endpoints/zdr on Dec 3 and Dec 5 2026 for the models that matter here. Not listed (no ZDR
// endpoint at all on Dec 5 2026, and MIND answers "model_not_available"): qwen/qwen3.7-flash, anthropic/claude-fable-5.2,
// google/gemini-2.5-flash-lite, the old reflex, frontier and speech/vision models.
const ROWS = [
  { model_id: "qwen/qwen3.8-flash", provider_name: "Featherless", supported_parameters: ["max_tokens", "temperature"] },
  { model_id: "deepseek/deepseek-v4-flash", provider_name: "DeepInfra", supported_parameters: ["tools", "tool_choice"] },
  { model_id: "deepseek/deepseek-v4.1-flash", provider_name: "Fireworks", supported_parameters: ["tools"] },
  { model_id: "anthropic/claude-haiku-5.5", provider_name: "Google", supported_parameters: ["tools", "tool_choice", "reasoning"] },
  { model_id: "anthropic/claude-haiku-5.5", provider_name: "Amazon Bedrock", supported_parameters: ["tools", "tool_choice", "reasoning"] },
  { model_id: "anthropic/claude-opus-5.5", provider_name: "Amazon Bedrock", supported_parameters: ["tools", "tool_choice", "reasoning"] },
  { model_id: "anthropic/claude-opus-5.5", provider_name: "Google", supported_parameters: ["tools", "tool_choice", "reasoning"] },
  { model_id: "openai/gpt-6-luna", provider_name: "OpenAI", supported_parameters: ["tools", "tool_choice", "reasoning"] },
  { model_id: "openai/gpt-6-luna", provider_name: "Azure", supported_parameters: ["tools", "tool_choice"] },
];
const NO_ZDR = ["qwen/qwen3.7-flash", "anthropic/claude-fable-5.2", "google/gemini-2.5-flash-lite"];
const list = (rows: unknown[]) => (async (u: any) => String(u) === ZDR_LIST_URL ? new Response(JSON.stringify({ data: rows })) : new Response("", { status: 404 })) as typeof fetch;

test("zdrToolModels: only models with a ZDR endpoint that takes tools", () => {
  assert.deepEqual([...zdrToolModels(ROWS)].sort(), ["anthropic/claude-haiku-5.5", "anthropic/claude-opus-5.5", "deepseek/deepseek-v4-flash", "deepseek/deepseek-v4.1-flash", "openai/gpt-6-luna"]);
  assert.ok(!zdrToolModels(ROWS).has("qwen/qwen3.8-flash"), "a ZDR endpoint without tools does not count");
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

test("tier, speech and vision models all have ZDR endpoints with tools (reflex, frontier, speech, vision and its fallback)", () => {
  const c = loadConfig({ MINDCLAW_CONFIG: "/nonexistent.json" });
  const ok = zdrToolModels(ROWS);
  const vision = c.vision;
  assert.ok(vision, "config has a vision block");
  const picks: Record<string, string> = {
    reflex: DEFAULT_POLICY.reflex.model,
    frontier: DEFAULT_POLICY.frontier.model,
    speech: c.speechModel ?? c.models.cheap,
    vision: vision.model,
    "vision fallback": vision.fallback[0],
    "view_photo default": DEFAULT_VISION.model,
    "view_photo default fallback": DEFAULT_VISION.fallback[0],
  };
  for (const [role, m] of Object.entries(picks)) {
    assert.ok(m, `${role} has a model`);
    assert.ok(ok.has(m), `${role} model ${m} needs a ZDR+tools endpoint`);
    assert.ok(!NO_ZDR.includes(m), `${role} must not use ${m} (no ZDR endpoint)`);
  }
  assert.notEqual(vision.fallback[0], vision.model, "the vision fallback is a different model");
  assert.equal(vision.model, DEFAULT_VISION.model, "config and view_photo agree on the vision model");
});

test("models with no ZDR endpoint fail the check (the old reflex, frontier and speech/vision picks)", async () => {
  for (const m of NO_ZDR) assert.equal(await checkZdrTools(m, list(ROWS)), false, m);
});
