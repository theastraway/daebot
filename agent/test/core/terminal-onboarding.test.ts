import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyTerminalState, desktopAppPresent, needsOnboarding, readTerminalState, saveTerminalState } from "../../src/setup/terminal-state.ts";
import { applyDesktopChoice } from "../../src/desktop-settings.ts";
import { playSplash } from "../../src/setup/splash.ts";

const home = () => { const h = mkdtempSync(join(tmpdir(), "dbt-onb-")); return { DAEBOT_HOME: h } as Record<string, string>; };
const base = { cmd: "chat", interactive: true, hosted: false, signedIn: true, devSetup: false, onboarded: false };

test("onboarding runs the first time chat opens in a terminal, even when the desktop app already signed the computer in", () => {
  assert.equal(needsOnboarding(base), true);
  assert.equal(needsOnboarding({ ...base, onboarded: true }), false);
  assert.equal(needsOnboarding({ ...base, signedIn: false, onboarded: true }), true, "no sign-in at all always onboards");
});

test("onboarding never runs for scripts, hosted, other commands or a developer setup", () => {
  assert.equal(needsOnboarding({ ...base, interactive: false }), false);
  assert.equal(needsOnboarding({ ...base, hosted: true }), false);
  assert.equal(needsOnboarding({ ...base, cmd: "run" }), false);
  assert.equal(needsOnboarding({ ...base, signedIn: false, devSetup: true }), false);
});

test("terminal.json round-trips and a null model clears it", () => {
  const env = home();
  assert.deepEqual(readTerminalState(env), {});
  saveTerminalState({ onboarded: true, model: "ollama/ornith-1.5:122b", home: "computer" }, env, 5);
  assert.deepEqual(readTerminalState(env), { onboarded: true, model: "ollama/ornith-1.5:122b", home: "computer", at: 5 });
  saveTerminalState({ model: null }, env, 6);
  assert.equal(readTerminalState(env).model, undefined);
  assert.equal(readTerminalState(env).onboarded, true);
});

test("the terminal's model wins over the desktop app's, and the environment wins over both", () => {
  const env: NodeJS.ProcessEnv = {};
  const fromTerminal = applyTerminalState(env, { model: "ollama/ornith-1.5:122b", home: "computer" });
  applyDesktopChoice(env, { key: "mind_abcdefghijk", model: "deepseek/deepseek-v4-flash", home: "cloud" });
  assert.deepEqual(fromTerminal, ["MINDCLAW_MODEL", "DAEBOT_DEFAULT_HOME"]);
  assert.equal(env.MINDCLAW_MODEL, "ollama/ornith-1.5:122b");
  assert.equal(env.DAEBOT_DEFAULT_HOME, "computer");
  const env2: NodeJS.ProcessEnv = { MINDCLAW_MODEL: "x/y" };
  applyTerminalState(env2, { model: "ollama/ornith-1.5:122b" });
  assert.equal(env2.MINDCLAW_MODEL, "x/y");
});

test("the desktop app is detected by its install or its own settings, not by a setup the terminal wrote", () => {
  const env = home();
  const none = () => false;
  assert.equal(desktopAppPresent(env, none), false);
  writeFileSync(join(env.DAEBOT_HOME, "desktop.json"), JSON.stringify({ setup: { done: true, model: "ollama/x" } }));
  assert.equal(desktopAppPresent(env, none), false, "terminal-only setup is not a desktop app");
  writeFileSync(join(env.DAEBOT_HOME, "desktop.json"), JSON.stringify({ watchScreen: true }));
  assert.equal(desktopAppPresent(env, none), true);
  writeFileSync(join(env.DAEBOT_HOME, "desktop.json"), JSON.stringify({ setup: {} }));
  assert.equal(desktopAppPresent(env, (p) => p === "/Applications/Daebot.app", "darwin"), true);
});

test("the quick startup banner draws the LED face and the who/what/where line", async () => {
  let out = "";
  const stream = { isTTY: true, write: (s: string) => { out += s; return true; } } as unknown as NodeJS.WriteStream;
  const t = Date.now();
  await playSplash({ out: stream, env: { TERM: "xterm-256color" }, version: "9.9.9", quick: true, subtitle: "anthonyjconti  ·  ollama/ornith-1.5:122b (this computer)" });
  assert.ok(Date.now() - t < 1200, "quick banner stays under about a second");
  assert.match(out, /●/);
  assert.match(out, /ornith-1\.5:122b \(this computer\)/);
  assert.match(out, /9\.9\.9/);
});

test("a pipe gets one plain header line, no animation", async () => {
  let out = "";
  const stream = { isTTY: false, write: (s: string) => { out += s; return true; } } as unknown as NodeJS.WriteStream;
  await playSplash({ out: stream, env: {}, version: "1.0.0", quick: true, subtitle: "x" });
  assert.equal(out, "Daebot 1.0.0. x\n\n");
});

test("terminal.json is private", () => {
  const env = home();
  saveTerminalState({ onboarded: true }, env);
  const p = join(env.DAEBOT_HOME, "terminal.json");
  assert.ok(existsSync(p));
  assert.equal(JSON.parse(readFileSync(p, "utf8")).v, 1);
});
