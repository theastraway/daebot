// The model that really answered is what the usage and transcript name. A stand-in model is never silent.
// Found 2026-12-03: a Claude bot was answered by a text-only fallback for weeks (the request had an invalid tool schema), its
// screenshots were stripped, and every usage line still said Claude.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOpenRouterProvider } from "../../src/provider/openrouter.ts";
import type { StreamEvent } from "../../src/types.ts";
import { baseCfg } from "../core/helpers.ts";

function sse(chunks: unknown[]): Response {
  const body = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

async function run(fetchImpl: typeof fetch, model: string): Promise<StreamEvent[]> {
  const p = createOpenRouterProvider(baseCfg(), fetchImpl, { backoffMs: 0 });
  const out: StreamEvent[] = [];
  for await (const ev of p.stream({ model, messages: [{ role: "user", content: "hi" }], tools: [] })) out.push(ev);
  return out;
}

test("a fallback answer names the fallback model and says why the chosen one could not answer", async () => {
  const f = (async (_u: string, init: any) => {
    const b = JSON.parse(init.body);
    if (b.model === "anthropic/claude-sonnet-5.5") return new Response(JSON.stringify({ error: { message: "tools.126.custom.input_schema: JSON schema is invalid" } }), { status: 400 });
    return sse([{ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }]);
  }) as unknown as typeof fetch;
  const evs = await run(f, "anthropic/claude-sonnet-5.5");
  const done = evs.find((e) => e.type === "done") as Extract<StreamEvent, { type: "done" }>;
  assert.equal(done.model, "m/fallback");
  assert.match(done.notice ?? "", /^anthropic\/claude-sonnet-5\.5 could not answer \(.*input_schema.*\); this answer came from m\/fallback\.$/);
});

test("the chosen model answering carries its own name and no notice", async () => {
  const f = (async () => sse([{ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }])) as unknown as typeof fetch;
  const evs = await run(f, "anthropic/claude-opus-5.5");
  const done = evs.find((e) => e.type === "done") as Extract<StreamEvent, { type: "done" }>;
  assert.equal(done.model, "anthropic/claude-opus-5.5");
  assert.equal(done.notice, undefined);
});
