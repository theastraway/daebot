// First-run setup: config block, gateway env, model probe, app protocol, terminal command install, and the mascot copies staying identical.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeConfig, normalizeSetup, saveSetup, loadConfig } from "../src/lib/config.mjs";
import { buildSpawnPlan } from "../src/lib/launcher.mjs";
import { cloudModels, localModels, setupModels, describeModel, RECOMMENDED, FREE_AUTO_ID, FREE_AUTO_NAME, DAEBOT_DEFAULT_MODEL } from "../src/lib/model-probe.mjs";
import { createModelCatalog } from "../../src/models.ts";
import { groupModels, normalizeModels } from "../src/setup/models.js";
import { initialModel, modelToSave, stepTarget } from "../src/setup/model-pick.js";
import { resolveAppPath } from "../src/lib/app-protocol.mjs";
import { chooseDir, installTerminalCommand, rcFilesFor, recordCliPath, shimText, terminalStatus, SHIM_MARK, RC_MARK } from "../src/lib/terminal-cmd.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "daebot-setup-"));

test("setup block: valid fields survive, junk is dropped, other desktop.json keys are kept", () => {
  assert.deepEqual(normalizeSetup({ done: true, model: "ollama/qwen3:14b", home: "computer", at: 5 }), { done: true, model: "ollama/qwen3:14b", home: "computer", at: 5 });
  assert.equal(normalizeSetup({ model: "x; rm -rf /", home: "moon" }), undefined);
  assert.equal(normalizeConfig({ setup: "nope" }).setup, undefined);
  const d = tmp(), p = join(d, "desktop.json");
  writeFileSync(p, JSON.stringify({ shortcut: null, keepWorking: false }));
  saveSetup({ model: "anthropic/claude-haiku-5.5", home: "cloud" }, p, undefined, 10);
  saveSetup({ done: true, model: null }, p, undefined, 11);
  const j = JSON.parse(readFileSync(p, "utf8"));
  assert.equal(j.keepWorking, false);
  assert.equal(j.shortcut, null);
  assert.deepEqual(j.setup, { done: true, home: "cloud", at: 11 });
  assert.deepEqual(loadConfig(p).setup, { done: true, home: "cloud", at: 11 });
});

test("the gateway child gets the setup model and home; an explicit environment still wins", () => {
  const base = { agentRoot: "/a", entry: "/a/e.mjs", kernelMode: "enforced", nodePath: "/n", electronPath: "/e", binaryPath: "/b" };
  const p = buildSpawnPlan({ ...base, baseEnv: {}, model: "ollama/llama3.1", defaultHome: "computer" });
  assert.equal(p.env.DAEBOT_MODEL, "ollama/llama3.1");
  assert.equal(p.env.DAEBOT_DEFAULT_HOME, "computer");
  const q = buildSpawnPlan({ ...base, baseEnv: { DAEBOT_MODEL: "x/y" }, model: "ollama/llama3.1" });
  assert.equal(q.env.DAEBOT_MODEL, "x/y");
  const r = buildSpawnPlan({ ...base, baseEnv: {} });
  assert.equal(r.env.DAEBOT_MODEL, undefined);
  assert.equal(r.env.DAEBOT_DEFAULT_HOME, undefined);
});

const fakeFetch = (routes) => async (url, init) => {
  const hit = routes[url];
  if (!hit) throw new Error("refused");
  if (hit.needsKey && init?.headers?.["X-API-Key"] !== hit.needsKey) return new Response("{}", { status: 401 });
  return new Response(JSON.stringify(hit.body), { status: 200 });
};

test("local models: Ollama tags and OpenAI-compatible servers, embeddings dropped, labelled (this computer)", async () => {
  const f = fakeFetch({
    "http://127.0.0.1:11434/api/tags": { body: { models: [{ name: "ornith-1.5:122b" }, { name: "nomic-embed-text:latest" }] } },
    "http://127.0.0.1:1234/v1/models": { body: { data: [{ id: "qwen3-8b" }] } },
  });
  const rows = await localModels({ fetchImpl: f, env: {} });
  assert.deepEqual(rows.map((r) => [r.id, r.name, r.server]), [["ollama/ornith-1.5:122b", "ornith-1.5:122b (this computer)", "Ollama"], ["ollama/qwen3-8b", "qwen3-8b (this computer)", "LM Studio"]]);
});

test("cloud models: MIND's list with the key in a header; disabled models are locked; failure is an empty list", async () => {
  const f = fakeFetch({ "https://m/dev/profile/models": { needsKey: "mind_k", body: { models: [
    { id: "anthropic/claude-haiku-5.5", name: "Anthropic: Claude Haiku 5.5", tier: "budget", best_for: ["Fast answers"], enabled: true },
    { id: "openai/gpt-5.2", name: "OpenAI: GPT-5.2", enabled: false },
  ] } } });
  const rows = await cloudModels({ key: "mind_k", mindBaseUrl: "https://m/dev/", fetchImpl: f });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].hint, "Fast answers");
  assert.equal(rows[1].allowed, false);
  assert.deepEqual(await cloudModels({ key: "mind_wrong", mindBaseUrl: "https://m/dev", fetchImpl: f }), []);
});

test("cloud models: sends X-MIND-Client when given (desktop attribution), and none when not", async () => {
  const seen = [];
  const f = async (url, init) => { seen.push(new Headers(init?.headers)); return new Response(JSON.stringify({ models: [] }), { status: 200, headers: { "content-type": "application/json" } }); };
  await cloudModels({ key: "mind_k", mindBaseUrl: "https://m/dev", fetchImpl: f, client: "daebot-desktop@0.3.98" });
  await cloudModels({ key: "mind_k", mindBaseUrl: "https://m/dev", fetchImpl: f });
  assert.equal(seen[0].get("x-mind-client"), "daebot-desktop@0.3.98");
  assert.equal(seen[0].get("x-api-key"), "mind_k");
  assert.equal(seen[1].get("x-mind-client"), null);
});

test("app protocol serves only the setup folder", () => {
  const root = "/app/src/setup";
  assert.equal(resolveAppPath("daebot-app://setup/index.html?mode=boot", root), "/app/src/setup/index.html");
  assert.equal(resolveAppPath("daebot-app://setup/brand/daebot-head.webp", root), "/app/src/setup/brand/daebot-head.webp");
  assert.equal(resolveAppPath("daebot-app://setup/", root), "/app/src/setup/index.html");
  assert.equal(resolveAppPath("daebot-app://setup/../main.mjs", root), null);
  assert.equal(resolveAppPath("daebot-app://setup/%2e%2e/%2e%2e/etc/passwd", root), null);
  assert.equal(resolveAppPath("daebot-app://other/index.html", root), null);
  assert.equal(resolveAppPath("daebot-app://setup/secret.json", root), null);
  assert.equal(resolveAppPath("https://setup/index.html", root), null);
});

test("the mascot files in the setup screen are the website's own (no hand-drawn copies drift)", () => {
  const web = join(here, "..", "..", "web", "brand");
  const setup = join(here, "..", "src", "setup", "brand");
  for (const [a, b] of [["mbot.js", "mbot.js"], ["mfaces.js", "mfaces.js"], ["daebot-head.webp", "daebot-head.webp"], ["mind-flame.png", "mind-flame.png"], ["fonts/bricolage-latin.woff2", "bricolage-latin.woff2"]]) {
    assert.ok(readFileSync(join(web, a)).equals(readFileSync(join(setup, b))), `${b} differs from web/brand/${a}`);
  }
});

test("chooseDir: /usr/local/bin only when writable and on PATH; else ~/.local/bin with a PATH line when needed", () => {
  const env = { HOME: "/Users/x" };
  assert.deepEqual(chooseDir({ platform: "darwin", env, pathStr: "/usr/local/bin:/usr/bin", canWrite: () => true }), { dir: "/usr/local/bin", needsPath: false });
  assert.deepEqual(chooseDir({ platform: "darwin", env, pathStr: "/usr/local/bin:/usr/bin", canWrite: () => false }), { dir: "/Users/x/.local/bin", needsPath: true });
  assert.deepEqual(chooseDir({ platform: "linux", env, pathStr: "/Users/x/.local/bin:/usr/bin", canWrite: () => false }), { dir: "/Users/x/.local/bin", needsPath: false });
  assert.deepEqual(rcFilesFor({ env: { HOME: "/h", SHELL: "/bin/zsh" }, platform: "darwin" }), ["/h/.zshrc"]);
  assert.deepEqual(rcFilesFor({ env: { HOME: "/h", SHELL: "/bin/bash" }, platform: "darwin" }), ["/h/.bash_profile", "/h/.bashrc"]);
});

test("windows launcher reads the recorded path and passes every argument", () => {
  const t = shimText({ platform: "win32", cliPath: "C:\\Users\\José\\.daebot\\cli-path", userProfile: "C:\\Users\\José" });
  assert.ok(/^[\x00-\x7f]*$/.test(t), "the .cmd file is plain ASCII");
  assert.ok(t.includes('set "DAEBOT_CLI_PATH_FILE=%USERPROFILE%\\.daebot\\cli-path"'));
  assert.ok(t.includes("chcp 65001 >nul"));
  assert.ok(t.includes(SHIM_MARK));
  assert.ok(t.includes('"%P%" %*'));
  assert.ok(t.includes("\r\n"));
});

test("install on Mac/Linux: launcher on PATH, PATH line once, an existing foreign daebot moved aside, runs the recorded CLI", { skip: process.platform === "win32" }, async () => {
  const home = tmp();
  const env = { HOME: home, SHELL: "/bin/zsh", DAEBOT_HOME: join(home, ".daebot"), PATH: "/usr/bin:/bin" };
  // the app recorded its CLI: a fake binary that prints its arguments
  const bin = join(home, "App", "daebot-darwin-arm64");
  mkdirSync(dirname(bin), { recursive: true });
  writeFileSync(bin, '#!/bin/sh\necho "cli:$*"\n', { mode: 0o755 });
  assert.equal(recordCliPath({ binaryPath: bin, env, platform: "darwin" }), bin);
  // somebody's own wrapper is already there
  mkdirSync(join(home, ".local", "bin"), { recursive: true });
  writeFileSync(join(home, ".local", "bin", "daebot"), "#!/bin/sh\necho mine\n", { mode: 0o755 });
  const run = (_cmd, _args, _o, cb) => cb(null, "\n__DAEBOT_PATH__/usr/bin:/bin\n");
  const r = await installTerminalCommand({ env, platform: "darwin", run, canWrite: () => false });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.path, join(home, ".local", "bin", "daebot"));
  assert.equal(r.newTerminal, true);
  assert.deepEqual(r.rcFiles, [join(home, ".zshrc")]);
  assert.equal(readFileSync(join(home, ".local", "bin", "daebot.before-daebot"), "utf8"), "#!/bin/sh\necho mine\n");
  assert.ok(readFileSync(join(home, ".zshrc"), "utf8").includes(RC_MARK));
  assert.ok(statSync(r.path).mode & 0o100);
  // again: no second PATH line, the backup is not overwritten by our own launcher
  const r2 = await installTerminalCommand({ env, platform: "darwin", run, canWrite: () => false });
  assert.deepEqual(r2.rcFiles, []);
  assert.equal(readFileSync(join(home, ".zshrc"), "utf8").split(RC_MARK).length, 2);
  assert.equal(readFileSync(join(home, ".local", "bin", "daebot.before-daebot"), "utf8"), "#!/bin/sh\necho mine\n");
  // the launcher runs the recorded CLI with every argument
  const out = execFileSync(r.path, ["run", "say hi"], { env: { ...env }, encoding: "utf8" });
  assert.equal(out.trim(), "cli:run say hi");
  // an auto-update moved the binary: the app records the new path at launch and the same launcher follows it
  const bin2 = join(home, "App2", "daebot-darwin-arm64");
  mkdirSync(dirname(bin2), { recursive: true });
  writeFileSync(bin2, '#!/bin/sh\necho "new:$*"\n', { mode: 0o755 });
  recordCliPath({ binaryPath: bin2, env, platform: "darwin" });
  assert.equal(execFileSync(r.path, ["status"], { env, encoding: "utf8" }).trim(), "new:status");
  const s = await terminalStatus({ env, platform: "darwin", pathStr: `${join(home, ".local", "bin")}:/usr/bin` });
  assert.deepEqual(s, { installed: true, path: r.path, onPath: true, cliReady: true, command: "daebot" });
});

test("AppImage: the CLI is copied out of the temporary mount and the copy is recorded", { skip: process.platform === "win32" }, () => {
  const home = tmp();
  const env = { HOME: home, DAEBOT_HOME: join(home, ".daebot"), APPIMAGE: "/x/Daebot.AppImage" };
  const bin = join(home, "mnt", "daebot-linux-x64");
  mkdirSync(dirname(bin), { recursive: true });
  writeFileSync(bin, "#!/bin/sh\necho hi\n", { mode: 0o755 });
  const p = recordCliPath({ binaryPath: bin, env, platform: "linux", version: "0.3.84" });
  assert.equal(p, join(home, ".daebot", "bin", "daebot-linux-x64"));
  assert.ok(existsSync(p));
  assert.equal(readFileSync(join(home, ".daebot", "cli-path"), "utf8").trim(), p);
  // an update with the same size (and an old file time) still replaces the copy: the version decides
  writeFileSync(bin, "#!/bin/sh\necho ho\n", { mode: 0o755 });
  recordCliPath({ binaryPath: bin, env, platform: "linux", version: "0.3.84" });
  assert.equal(readFileSync(p, "utf8"), "#!/bin/sh\necho hi\n", "same version: kept");
  recordCliPath({ binaryPath: bin, env, platform: "linux", version: "0.3.85" });
  assert.equal(readFileSync(p, "utf8"), "#!/bin/sh\necho ho\n", "new version: replaced");
});

test("one-line installer present: Install terminal command leaves the standalone daebot alone (no shim, nothing moved aside)", { skip: process.platform === "win32" }, async () => {
  const home = tmp();
  const env = { HOME: home, SHELL: "/bin/zsh", DAEBOT_HOME: join(home, ".daebot") };
  const bin = join(home, ".local", "bin", "daebot");
  mkdirSync(dirname(bin), { recursive: true });
  writeFileSync(bin, "STANDALONE-BINARY", { mode: 0o755 });
  mkdirSync(env.DAEBOT_HOME, { recursive: true });
  writeFileSync(join(env.DAEBOT_HOME, "cli-install.json"), JSON.stringify({ v: 1, path: bin, version: "0.3.86", installedAt: 1, from: "install.sh" }));
  const run = (_cmd, _args, _o, cb) => cb(null, `\n__DAEBOT_PATH__${join(home, ".local", "bin")}:/usr/bin\n`);
  const r = await installTerminalCommand({ env, platform: "darwin", run, canWrite: () => true });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.standalone, true);
  assert.equal(r.path, bin);
  assert.equal(r.newTerminal, false);
  assert.equal(readFileSync(bin, "utf8"), "STANDALONE-BINARY");
  assert.equal(existsSync(`${bin}.before-daebot`), false);
  assert.equal(existsSync(join(home, ".zshrc")), false);
  const s = await terminalStatus({ env, platform: "darwin", pathStr: `${join(home, ".local", "bin")}:/usr/bin` });
  assert.deepEqual(s, { installed: true, path: bin, onPath: true, cliReady: true, command: "daebot" });
  // the record names a file that is gone (removed by hand): the app installs its own launcher as before
  rmSync(bin);
  const r2 = await installTerminalCommand({ env, platform: "darwin", run, canWrite: () => false });
  assert.equal(r2.standalone, undefined);
  assert.ok(readFileSync(r2.path, "utf8").includes(SHIM_MARK));
});

// ---- Setup's model step uses the chat picker's lineup (Dec 14 2026: "this list is not our current list", "it doesnt organize models").
const mindRows = [
  { id: "deepseek/deepseek-chat-v3.1", name: "DeepSeek: Chat V3.1", tier: "budget", speed: "fast", best_for: ["Chat", "Coding"], provider: "DeepSeek", input_cost_per_million: 0.25, output_cost_per_million: 0.95 },
  { id: "deepseek/deepseek-v4-pro", name: "DeepSeek: V4 Pro", tier: "standard", speed: "medium", best_for: ["Long documents", "Complex coding"], provider: "DeepSeek", input_cost_per_million: 0.45, output_cost_per_million: 1.54 },
  { id: "deepseek/deepseek-v4-flash", name: "DeepSeek: V4 Flash", tier: "budget", speed: "fast", best_for: ["Long documents", "Fast responses"], provider: "DeepSeek", input_cost_per_million: 0.0798, output_cost_per_million: 0.1596 },
  { id: "anthropic/claude-sonnet-5.5", name: "Anthropic: Claude Sonnet 5.5", tier: "premium", speed: "medium", best_for: ["Coding", "Writing"], provider: "Anthropic", input_cost_per_million: 2, output_cost_per_million: 10 },
  { id: "anthropic/claude-opus-5.5", name: "Anthropic: Claude Opus 5.5", tier: "premium", speed: "medium", best_for: ["Complex reasoning"], provider: "Anthropic", input_cost_per_million: 4, output_cost_per_million: 20 },
  { id: "openai/gpt-6-luna", name: "OpenAI: GPT-6 Luna", tier: "budget", speed: "fast", best_for: ["Fast responses"], provider: "OpenAI", input_cost_per_million: 0.1, output_cost_per_million: 0.5 },
  { id: "qwen/qwen3.8-flash", name: "Qwen: Qwen3.8 Flash", tier: "budget", speed: "fast", best_for: [], provider: "Qwen", input_cost_per_million: 0.15, output_cost_per_million: 0.47 },
  { id: "openrouter/free", name: "Free Auto — best free model", tier: "free", speed: "medium", best_for: ["Everyday chat", "Unlimited use"], provider: "Auto", input_cost_per_million: 0, output_cost_per_million: 0 },
  { id: "google/gemma-4-31b-it:free", name: "Google: Gemma 4 31B (free)", tier: "free", speed: "medium", best_for: ["Everyday chat"], provider: "Google" },
];
const mindAt = (rows, base = "https://m/dev") => async (url) => (url === `${base}/profile/models` ? new Response(JSON.stringify({ models: rows }), { status: 200 }) : (() => { throw new Error("refused"); })());

test("setup's model module is the chat picker's own file (agent/web/models.js), byte for byte", () => {
  const web = readFileSync(join(here, "..", "..", "web", "models.js"));
  const setup = readFileSync(join(here, "..", "src", "setup", "models.js"));
  assert.ok(web.equals(setup), "agent/desktop/src/setup/models.js differs from agent/web/models.js: copy it over (cp agent/web/models.js agent/desktop/src/setup/models.js)");
});

test("setup's lineup constants match the gateway's (Free Auto in agent/src/models.ts, the default in agent/src/config.ts)", () => {
  const models = readFileSync(join(here, "..", "..", "src", "models.ts"), "utf8");
  const config = readFileSync(join(here, "..", "..", "src", "config.ts"), "utf8");
  assert.ok(models.includes(`export const FREE_AUTO_ID = "${FREE_AUTO_ID}";`), "FREE_AUTO_ID drifted from agent/src/models.ts");
  assert.ok(models.includes(`export const FREE_AUTO_NAME = "${FREE_AUTO_NAME}";`), "FREE_AUTO_NAME drifted from agent/src/models.ts");
  assert.ok(config.includes(`defaultModel: "${DAEBOT_DEFAULT_MODEL}",`), "DAEBOT_DEFAULT_MODEL drifted from DEFAULTS.defaultModel in agent/src/config.ts");
});

test("setup lists exactly the MIND models the chat picker lists, in the same order (one source: MIND /profile/models)", async () => {
  const fetchImpl = mindAt(mindRows);
  const setup = await setupModels({ key: "mind_k", mindBaseUrl: "https://m/dev", fetchImpl, env: {}, servers: [] });
  const cat = createModelCatalog({ cfg: { mindBaseUrl: "https://m/dev", freeModel: "openrouter/free", models: { default: DAEBOT_DEFAULT_MODEL, cheap: DAEBOT_DEFAULT_MODEL, fallback: [] } }, fetchImpl });
  const picker = await cat.list("mind_k", false);
  assert.equal(picker.source, "mind");
  assert.deepEqual(setup.cloud.map((r) => r.id), picker.models.map((r) => r.id));
  assert.deepEqual(setup.cloud.map((r) => r.name), picker.models.map((r) => r.name));
  assert.equal(setup.cloud[0].id, FREE_AUTO_ID, "Free Auto first, as in the chat picker");
});

test("setup without Free Auto from MIND still offers it first, like the chat picker", async () => {
  const setup = await setupModels({ key: "mind_k", mindBaseUrl: "https://m/dev", fetchImpl: mindAt(mindRows.filter((r) => r.id !== "openrouter/free")), env: {}, servers: [] });
  assert.equal(setup.cloud[0].id, FREE_AUTO_ID);
  assert.equal(setup.cloud[0].name, FREE_AUTO_NAME);
  assert.equal(setup.cloud.filter((r) => r.id === FREE_AUTO_ID).length, 1);
});

test("Recommended: the default first, only models really in the list, never Opus", async () => {
  assert.equal(RECOMMENDED[0].id, DAEBOT_DEFAULT_MODEL);
  assert.ok(!RECOMMENDED.some((r) => /opus/i.test(r.id)), "Opus is never recommended (client tenants never run on Opus)");
  const all = await setupModels({ key: "mind_k", mindBaseUrl: "https://m/dev", fetchImpl: mindAt(mindRows), env: {}, servers: [] });
  assert.deepEqual(all.recommended.map((r) => r.id), ["deepseek/deepseek-v4-flash", "deepseek/deepseek-v4-pro", "anthropic/claude-sonnet-5.5", "openrouter/free"]);
  assert.equal(all.default, DAEBOT_DEFAULT_MODEL);
  assert.equal(all.fallback, undefined);
  const fewer = await setupModels({ key: "mind_k", mindBaseUrl: "https://m/dev", fetchImpl: mindAt(mindRows.filter((r) => r.id !== "deepseek/deepseek-v4-pro")), env: {}, servers: [] });
  assert.ok(!fewer.recommended.some((r) => r.id === "deepseek/deepseek-v4-pro"), "a model MIND dropped leaves Recommended too");
  const down = await setupModels({ key: "mind_k", mindBaseUrl: "https://m/dev", fetchImpl: async () => { throw new Error("down"); }, env: {}, servers: [] });
  assert.deepEqual([down.cloud, down.recommended, down.fallback], [[], [], DAEBOT_DEFAULT_MODEL]);
});

test("each MIND model gets one plain line: good for, speed, cost; and a price", async () => {
  assert.equal(describeModel(mindRows[2]), "Long documents, fast responses · Fast · Low cost");
  assert.equal(describeModel(mindRows[3]), "Coding, writing · Balanced speed · Higher cost");
  assert.equal(describeModel(mindRows[6]), "Fast · Low cost");
  assert.equal(describeModel(mindRows[8]), "Everyday chat · Balanced speed · Free");
  const rows = await cloudModels({ key: "mind_k", mindBaseUrl: "https://m/dev", fetchImpl: mindAt(mindRows) });
  assert.equal(rows.find((r) => r.id === "anthropic/claude-sonnet-5.5").price_hint, "$2 / $10 per 1M tokens");
  assert.equal(rows.find((r) => r.id === "openrouter/free").price_hint, undefined);
});

test("setup groups by LLM company with the chat picker's own grouping", async () => {
  const s = await setupModels({ key: "mind_k", mindBaseUrl: "https://m/dev", fetchImpl: mindAt(mindRows), env: {}, servers: [] });
  const { rows } = normalizeModels({ models: s.cloud.map((m) => ({ id: m.id, name: m.name, free: m.free, allowed: m.allowed })) });
  assert.deepEqual(groupModels(rows).map((g) => g.provider), ["Auto", "OpenAI", "Anthropic", "Google", "DeepSeek", "Qwen"]);
});

test("setup page: Recommended on top with the default preselected, search box, no pill tags, default saves as no override", () => {
  const html = readFileSync(join(here, "..", "src", "setup", "index.html"), "utf8");
  const js = readFileSync(join(here, "..", "src", "setup", "setup.js"), "utf8");
  const css = readFileSync(join(here, "..", "src", "setup", "setup.css"), "utf8");
  assert.match(html, /id="model-search"/);
  assert.match(js, /from "\.\/models\.js"/);
  assert.match(js, /group\("Recommended"/);
  assert.match(js, /modelToSave\(\)/);
  assert.doesNotMatch(css, /\.model \.tag/, "no pill tags on model rows");
  assert.match(js, /from "\.\/model-pick\.js"/);
});

test("model step choice: default preselected, a saved model survives an outage, a locked one gives way, default saves as no override", () => {
  const rows = [{ id: "openrouter/free" }, { id: "deepseek/deepseek-v4-flash" }, { id: "anthropic/claude-sonnet-5.5" }, { id: "anthropic/claude-opus-5.5", allowed: false }, { id: "ollama/llama3.1:latest" }];
  const def = "deepseek/deepseek-v4-flash", recommended = ["deepseek/deepseek-v4-flash", "anthropic/claude-sonnet-5.5", "openrouter/free"];
  // new user: Daebot's default, never the first local model
  assert.equal(initialModel({ def, recommended, rows }), def);
  // saved and still offered: kept
  assert.equal(initialModel({ saved: "anthropic/claude-sonnet-5.5", def, recommended, rows }), "anthropic/claude-sonnet-5.5");
  // saved but missing right now (MIND down, Ollama stopped): kept, never reset to the default
  assert.equal(initialModel({ saved: "anthropic/claude-sonnet-5.5", def, recommended, rows: [{ id: def }] }), "anthropic/claude-sonnet-5.5");
  assert.equal(initialModel({ saved: "ollama/qwen3:14b", def, recommended, rows }), "ollama/qwen3:14b");
  // saved but the plan no longer allows it: the default is shown selected instead
  assert.equal(initialModel({ saved: "anthropic/claude-opus-5.5", def, recommended, rows }), def);
  // default missing: first allowed Recommended, then the first allowed row
  assert.equal(initialModel({ def: "x/gone", recommended: recommended.slice(1), rows }), "anthropic/claude-sonnet-5.5");
  assert.equal(initialModel({ def: "x/gone", recommended: [], rows }), "openrouter/free");
  assert.equal(initialModel({ rows: [] }), "");
  // saving: the default saves no override; anything else saves its id; a kept saved model saves itself unchanged
  assert.equal(modelToSave(def, def), null);
  assert.equal(modelToSave("", def), null);
  assert.equal(modelToSave("anthropic/claude-sonnet-5.5", def), "anthropic/claude-sonnet-5.5");
  assert.equal(modelToSave("ollama/qwen3:14b", def), "ollama/qwen3:14b");
});

test("model step keys: arrows step over a model repeated in Recommended and its company group; Home/End jump", () => {
  const ids = ["a", "b", "free", "free", "c", "d"]; // Recommended ends with Free Auto, the Auto group starts with it
  assert.equal(stepTarget(ids, 2, "ArrowDown"), 4);
  assert.equal(stepTarget(ids, 3, "ArrowUp"), 1);
  assert.equal(stepTarget(ids, 0, "ArrowUp"), 0);
  assert.equal(stepTarget(ids, 5, "ArrowDown"), 5);
  assert.equal(stepTarget(ids, 3, "Home"), 0);
  assert.equal(stepTarget(ids, 0, "End"), 5);
  assert.equal(stepTarget(ids, 0, "Tab"), -1);
});
