// The `daebot` terminal command runs on the desktop app's choices: active account (not the mind-key mirror), model, where chats live.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyDesktopChoice, maskKey, readDesktopChoice } from "../../src/desktop-settings.ts";
import { newSessionHome, CLOUD_ENV } from "../../src/env.ts";
import { statusText } from "../../src/cli.ts";
import { loadConfig } from "../../src/config.ts";

const A = "mind_aaaaaaaaaaaaaaaaaaaa1111";
const B = "mind_bbbbbbbbbbbbbbbbbbbb2222";
const home = () => mkdtempSync(join(tmpdir(), "daebot-desk-"));
const write = (dir: string, name: string, v: unknown) => writeFileSync(join(dir, name), typeof v === "string" ? v : JSON.stringify(v));

test("the active account in accounts.json wins over the mind-key mirror (account switch never breaks the terminal)", () => {
  const h = home();
  write(h, "accounts.json", { v: 1, active: "a_00000000000000bb", accounts: [
    { id: "a_00000000000000aa", key: A, name: "first", legacy: true },
    { id: "a_00000000000000bb", key: B, name: "second" },
  ] });
  write(h, "mind-key", `${A}\n`); // a stale mirror
  const c = readDesktopChoice({ DAEBOT_HOME: h });
  assert.equal(c.key, B);
  assert.equal(c.keySource, "accounts");
  assert.equal(c.accountName, "second");
  assert.equal(c.dataDir, join(h, "accounts", "a_00000000000000bb", "data"));
});

test("the legacy account keeps the default data directory; no accounts file falls back to the mirror", () => {
  const h = home();
  write(h, "accounts.json", { v: 1, active: "a_00000000000000aa", accounts: [{ id: "a_00000000000000aa", key: A, legacy: true }] });
  assert.equal(readDesktopChoice({ DAEBOT_HOME: h }).dataDir, undefined);
  const h2 = home();
  write(h2, "mind-key", `${B}\n`);
  const c = readDesktopChoice({ DAEBOT_HOME: h2 });
  assert.equal(c.key, B);
  assert.equal(c.keySource, "mind-key");
});

test("setup model and home are read; junk is ignored", () => {
  const h = home();
  write(h, "desktop.json", { shortcut: null, setup: { done: true, model: "ollama/qwen3:14b", home: "computer" } });
  assert.deepEqual(readDesktopChoice({ DAEBOT_HOME: h }), { model: "ollama/qwen3:14b", home: "computer" });
  write(h, "desktop.json", { setup: { model: "bad model; rm -rf", home: "mars" } });
  assert.deepEqual(readDesktopChoice({ DAEBOT_HOME: h }), {});
  write(h, "desktop.json", "{torn");
  assert.deepEqual(readDesktopChoice({ DAEBOT_HOME: h }), {});
});

test("apply fills only unset variables; a key from the app turns on MIND billing", () => {
  const env: NodeJS.ProcessEnv = {};
  const set = applyDesktopChoice(env, { key: B, keySource: "accounts", dataDir: "/x/data", model: "ollama/llama3.1", home: "computer" });
  assert.deepEqual(set.sort(), ["DAEBOT_BILLING", "DAEBOT_DEFAULT_HOME", "DATA_DIR", "MINDCLAW_MODEL", "MIND_API_KEY"]);
  assert.equal(env.DAEBOT_BILLING, "mind");
  const own: NodeJS.ProcessEnv = { MIND_API_KEY: A, MINDCLAW_MODEL: "deepseek/deepseek-v4-flash" };
  const set2 = applyDesktopChoice(own, { key: B, dataDir: "/x/data", model: "ollama/llama3.1" });
  assert.deepEqual(set2, []);
  assert.equal(own.MIND_API_KEY, A);
  assert.equal(own.DATA_DIR, undefined, "another account's key never gets the desktop account's data");
  assert.equal(own.MINDCLAW_MODEL, "deepseek/deepseek-v4-flash");
});

test("a developer setup (OpenRouter key or billing in config.json) keeps its billing and data folder", () => {
  const h = home();
  write(h, "accounts.json", { v: 1, active: "a_00000000000000bb", accounts: [{ id: "a_00000000000000bb", key: B }] });
  write(h, "config.json", { openrouterKey: "sk-or-x" });
  const c = readDesktopChoice({ DAEBOT_HOME: h });
  assert.equal(c.devSetup, true);
  const env: NodeJS.ProcessEnv = {};
  assert.deepEqual(applyDesktopChoice(env, { ...c, model: "ollama/llama3.1" }), ["MINDCLAW_MODEL"]);
  assert.equal(readDesktopChoice({ DAEBOT_HOME: h, OPENROUTER_API_KEY: "x" }).devSetup, true);
  const h2 = home();
  assert.equal(readDesktopChoice({ DAEBOT_HOME: h2 }).devSetup, undefined);
});

test("new plain sessions: MIND Cloud by default, this computer when the person chose it", () => {
  const me = { id: "dev1", kind: "machine" as const, name: "Mac" };
  assert.deepEqual(newSessionHome(me, {}), { env: CLOUD_ENV, by: "default" });
  assert.deepEqual(newSessionHome(me, { DAEBOT_DEFAULT_HOME: "computer" }), { env: me, by: "user" });
  assert.deepEqual(newSessionHome(CLOUD_ENV, { DAEBOT_DEFAULT_HOME: "computer" }), { env: CLOUD_ENV, by: "default" });
  const srv = { id: "s1", kind: "server" as const, name: "droplet" };
  assert.deepEqual(newSessionHome(srv, {}), { env: srv, by: "default" });
});

test("status names account, model and where chats live, and never prints the key", () => {
  const env: NodeJS.ProcessEnv = { MINDCLAW_CONFIG: "/nonexistent/config.json" };
  const fromDesktop = applyDesktopChoice(env, { key: B, accountName: "second", model: "ollama/ornith-1.5:122b", home: "computer" });
  const cfg = loadConfig(env);
  const out = statusText({ version: "9.9.9", cfg, env, fromDesktop, accountName: "second", keySource: "accounts" });
  assert.match(out, /Daebot 9\.9\.9/);
  assert.match(out, /Account: +second \(mind_…2222, from the desktop app\)/);
  assert.match(out, /Billing: +your MIND plan/);
  assert.match(out, /Model: +ollama\/ornith-1\.5:122b \(this computer\) +\[from the desktop app\]/);
  assert.match(out, /Chats live: This computer/);
  assert.ok(!out.includes(B));
  assert.equal(maskKey(B), "mind_…2222");
});
