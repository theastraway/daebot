import { test } from "node:test";
import assert from "node:assert/strict";
import { createAgentSession } from "../../src/loop.ts";
import { baseCfg, FakeKernel, FakeProvider, FakeSync } from "./helpers.ts";

// An autopilot turn has nobody watching the tokens arrive: the provider call is marked background, so it is routed for price
// (MIND's proxy: Cohere/DeepInfra for DeepSeek v4 flash) instead of latency. A person's turn and a peer bot's turn stay live.
async function first(text: string, opts: Record<string, unknown>) {
  const provider = new FakeProvider([{ text: "done" }]);
  const s = createAgentSession({ id: "s1", surface: "web", provider, kernel: new FakeKernel() as any, tools: [], sync: new FakeSync(), cfg: baseCfg(), cwd: "/", systemPrompt: "SYS", bootContext: "booted" });
  for await (const ev of s.send(text, opts as any)) { if ((ev as any).type === "done") break; }
  return provider.requests[0] as any;
}

test("autopilot lane turns send background: true; user and plain bot turns do not", async () => {
  assert.equal((await first("cycle work", { origin: "bot", lane: "autopilot" })).background, true);
  assert.equal((await first("hi", {})).background, undefined);
  assert.equal((await first("peer ask", { origin: "bot" })).background, undefined);
  // the lane is a bot-turn thing only: a user turn that claims it is still live
  assert.equal((await first("hi", { lane: "autopilot" })).background, undefined);
});
