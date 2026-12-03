// "What model are you running on?" is answered from the runtime's own record (Dec 3 2026: a terminal Daebot read ~/.claude/settings.json
// and `ps` and said it was Claude Opus). The system prompt names the model that serves each call and the runtime with its version.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRuntime } from "../../src/runtime.ts";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { daebotVersion, modelLine, routeOf, runtimeLabel, selfCard, withServedModel } from "../../src/identity.ts";
import { accountDefaultModel } from "../../src/bots/model.ts";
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
  assert.equal(out.split("\n").length, 5, "replaced in place, plus one reminder just above the closing Surface line");
  assert.equal(out.split("\n").at(-1), "Surface: tui.", "the dated Surface line stays last (stable, cacheable prefix)");
  assert.match(out, /you run on ollama\/ornith-1\.5:122b via the local Ollama/);
  assert.match(out.split("\n").at(-3)!, /^Identity reminder: you are Daebot answering on ollama\/ornith-1\.5:122b inside Daebot CLI 1\. MIND documents above that mention Claude Code/);
  assert.doesNotMatch(out, /minimax/i);
  const again = withServedModel(out + "\n\nboot context appended later", { model: "x/y", runtime: "Daebot CLI 1" });
  assert.equal(again.match(/Identity reminder:/g)!.length, 1, "one reminder, always last");
  assert.match(again.split("\n").at(-1)!, /answering on x\/y/);
  assert.equal(withServedModel("no identity line here", { model: "a/b" }), "no identity line here");
});

test("self card: who and where, the device's other accounts by name only (never keys), the chosen model", async () => {
  const home = mkdtempSync(join(tmpdir(), "dae-self-"));
  writeFileSync(join(home, "accounts.json"), JSON.stringify({ v: 1, active: "a_1", accounts: [
    { id: "a_1", key: "mind_SECRETSECRET", name: "anthonyjconti" }, { id: "a_2", key: "mind_OTHERSECRET", name: "AnthonyFico" }] }));
  const p = new FakeProvider([{ text: "ok" }]);
  const rt = createRuntime(baseCfg({ models: { default: "ollama/ornith-1.5:122b", cheap: "m/cheap", fallback: [] } }), { provider: p, fetchImpl: offline, env: { DAEBOT_HOME: home, DATA_DIR: join(home, "data") } });
  const s = await rt.openSession({ surface: "tui" });
  await collect(s.send("where are you running and which account?"));
  const sys = p.requests[0].messages[0].content;
  assert.match(sys, /## Who and where you are/);
  assert.match(sys, /- You: Daebot CLI \S+, surface tui, the main Daebot\./);
  assert.match(sys, /- Running on: this computer, /);
  assert.match(sys, /- MIND account: anthonyjconti \(the active Daebot account on this device\)\. Other Daebot accounts signed in on this device: AnthonyFico\./);
  assert.match(sys, /- Model: chosen ollama\/ornith-1\.5:122b;/);
  assert.doesNotMatch(sys, /SECRETSECRET|OTHERSECRET/, "keys never reach the prompt");
  await s.close();
});

test("self card on MIND Cloud: says MIND Cloud, not the user's computer, and no data folder", () => {
  const card = selfCard({ runtime: "Daebot on MIND Cloud (daebot.live) 1.0", surface: "web", hosted: true, account: "anthonyjconti", plan: "pro", chosenModel: "deepseek/deepseek-v4-flash", bots: 3, apps: true }).join("\n");
  assert.match(card, /Running on: MIND Cloud \(daebot\.live servers\), not the user's computer\./);
  assert.match(card, /MIND account: anthonyjconti, plan pro\./);
  assert.match(card, /Bots: 3 in this account/);
  assert.doesNotMatch(card, /Data folder/);
});

test("model precedence: an explicit MINDCLAW_MODEL on a local runtime beats the MIND account's model; platform keys never inherit it", () => {
  assert.equal(accountDefaultModel({ keySource: "byo", accountModel: "minimax/minimax-m3", envPinned: true }), undefined);
  assert.equal(accountDefaultModel({ keySource: "platform", accountModel: "minimax/minimax-m3" }), undefined);
  assert.equal(accountDefaultModel({ keySource: "byo", accountModel: "minimax/minimax-m3" }), "minimax/minimax-m3");
  assert.equal(accountDefaultModel({ keySource: "byo", accountModel: "not a model!" }), undefined);
});

test("identity: when the router or a fallback answers instead of the chosen model, the line names both", () => {
  const line = modelLine({ model: "vendor/fallback", chosen: "ollama/ornith-1.5:122b", runtime: "Daebot CLI 1" });
  assert.match(line, /you run on vendor\/fallback via OpenRouter, inside Daebot CLI 1\. The chosen model is ollama\/ornith-1\.5:122b, but vendor\/fallback is the one answering/);
});
