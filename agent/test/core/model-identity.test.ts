// "What model are you running on?" is answered from the runtime's own record (Dec 3 2026: a terminal Daebot read ~/.claude/settings.json
// and `ps` and said it was Claude Opus). The system prompt names the model that serves each call and the runtime with its version.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRuntime } from "../../src/runtime.ts";
import { daebotVersion, modelLine, routeOf, runtimeLabel, withServedModel } from "../../src/identity.ts";
import { FakeProvider, baseCfg, collect } from "./helpers.ts";
import type { Message, Provider, StreamEvent, ToolSpec } from "../../src/types.ts";

const offline = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
const modelLineOf = (p: string): string => p.split("\n").find((l) => l.startsWith("Model: you run on ")) ?? "";

test("identity: a local model is named with its local route and the CLI runtime, never MIND or OpenRouter", async () => {
  const p = new FakeProvider([{ text: "I run on ollama/ornith-1.5:122b in the Daebot CLI." }]);
  const rt = createRuntime(baseCfg({ models: { default: "ollama/ornith-1.5:122b", cheap: "m/cheap", fallback: [] } }), { provider: p, fetchImpl: offline });
  const s = await rt.openSession({ surface: "tui" });
  await collect(s.send("what model are you running on?"));
  const line = modelLineOf(p.requests[0].messages[0].content);
  assert.match(line, /^Model: you run on ollama\/ornith-1\.5:122b via the local Ollama server on this computer/);
  assert.match(line, new RegExp(`inside Daebot CLI ${daebotVersion().replace(/\./g, "\\.")}\\.`));
  assert.match(line, /answer in one line/);
  assert.match(line, /Never work your model out from other programs' settings files, processes or logs \(~\/\.claude\/settings\.json, ps/);
  assert.doesNotMatch(line, /OpenRouter|MIND's model gateway/);
  await s.close();
});

test("identity: the desktop app (DAEBOT_DESKTOP_PID) on a cloud model says the desktop runtime and the cloud route", async () => {
  const p = new FakeProvider([{ text: "ok" }]);
  const rt = createRuntime(baseCfg({ models: { default: "anthropic/claude-sonnet-5.5", cheap: "m/cheap", fallback: [] } }), { provider: p, fetchImpl: offline, env: { DAEBOT_DESKTOP_PID: "4242" } });
  const s = await rt.openSession({ surface: "desktop" });
  await collect(s.send("what model are you running on?"));
  const line = modelLineOf(p.requests[0].messages[0].content);
  assert.match(line, /^Model: you run on anthropic\/claude-sonnet-5\.5 via OpenRouter, inside Daebot desktop app \d/);
  await s.close();
});

test("identity: the line follows the model that actually served (provider fallback), not the one that was asked for", async () => {
  const requests: { model: string; messages: Message[] }[] = [];
  let n = 0;
  const provider: Provider = {
    name: "fallbacky",
    async *stream(req: { model: string; messages: Message[]; tools: ToolSpec[] }): AsyncIterable<StreamEvent> {
      requests.push({ model: req.model, messages: req.messages.map((m) => ({ ...m })) });
      n++;
      yield { type: "text", delta: `answer ${n}` };
      // The primary is down: the provider answered on its fallback and says so.
      yield { type: "done", usage: { promptTokens: 1, completionTokens: 1, costUsd: 0.001 }, finishReason: "stop", model: "vendor/fallback" };
    },
  };
  const rt = createRuntime(baseCfg({ models: { default: "vendor/primary", cheap: "m/cheap", fallback: ["vendor/fallback"] } }), { provider, fetchImpl: offline });
  const s = await rt.openSession({ surface: "headless" });
  const ev1 = await collect(s.send("one"));
  await collect(s.send("what model are you running on?"));
  assert.match(modelLineOf(requests[0].messages[0].content), /you run on vendor\/primary /, "before anything served, the requested model");
  assert.match(modelLineOf(requests[1].messages[0].content), /you run on vendor\/fallback /, "after a fallback, the model that really answered");
  assert.equal((ev1.find((e) => e.type === "usage") as { model?: string }).model, "vendor/fallback", "the usage line carries the served model");
  await s.close();
});

test("identity helpers: routes, runtime labels and in-place rewrite", () => {
  assert.match(routeOf("ollama/qwen3:14b"), /local Ollama/);
  assert.match(routeOf("minimax/minimax-m3", "MIND"), /MIND's model gateway/);
  assert.equal(routeOf("x/y"), "OpenRouter");
  assert.equal(runtimeLabel({ surface: "tui", version: "1.2.3" }), "Daebot CLI 1.2.3");
  assert.equal(runtimeLabel({ surface: "web", hosted: true, version: "1.2.3" }), "Daebot on MIND Cloud (daebot.live) 1.2.3");
  assert.equal(runtimeLabel({ surface: "desktop", desktopApp: true, version: "1.2.3" }), "Daebot desktop app 1.2.3");
  const prompt = ["You are Daebot.", modelLine({ model: "minimax/minimax-m3", via: "MIND", runtime: "Daebot CLI 1" }), "Surface: tui."].join("\n");
  const out = withServedModel(prompt, { model: "ollama/ornith-1.5:122b", via: "MIND", runtime: "Daebot CLI 1" });
  assert.equal(out.split("\n").length, 3, "replaced in place, one line");
  assert.match(out, /you run on ollama\/ornith-1\.5:122b via the local Ollama/);
  assert.doesNotMatch(out, /minimax/i);
  assert.equal(withServedModel("no identity line here", { model: "a/b" }), "no identity line here");
});
