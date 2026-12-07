// The one-line terminal install: public install scripts, the CLI manifest, self-update, terminal setup's files (shared with the desktop app),
// the sign-in's pasted-address fallback, and the splash.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startGateway } from "../../src/gateway/index.ts";
import { fakeRuntime, http } from "../gateway/helpers.ts";
import { autoUpdateAtLaunch, compareVersions, launchUpdateNotice, parseManifest, platformKey, readInstallRecord, selfUpdate, writeInstallRecord } from "../../src/setup/update.ts";
import { activeAccount, addAccount, dataDirFor, idForKey, readSetup, saveSetup } from "../../src/setup/store.ts";
import { applyDesktopChoice, readDesktopChoice } from "../../src/desktop-settings.ts";
import { parsePastedCallback, startSignIn } from "../../src/setup/oauth.ts";
import { FACES, canAnimate, palette, screenLines } from "../../src/setup/splash.ts";
import { stripAnsi } from "../../src/ui/ansi.ts";
// @ts-ignore: a plain .mjs script, no types
import { manifestText } from "../../scripts/release-cli.mjs";

const WEB = fileURLToPath(new URL("../../web/", import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "daebot-install-"));
const KEY = "mind_" + "a".repeat(40);
const KEY2 = "mind_" + "b".repeat(40);

test("install.sh and install.ps1 are public on daebot.live, as plain text", async () => {
  const gw = await startGateway({ runtime: fakeRuntime(), port: 0, host: "127.0.0.1", staticDir: WEB, hosted: { token: randomBytes(18).toString("hex"), allowedHosts: ["daebot.live"] } });
  try {
    const H = { host: "daebot.live", "x-forwarded-proto": "https" };
    for (const p of ["/install.sh", "/install.ps1"]) {
      const r = await http(gw.url, "GET", p, { headers: H });
      assert.equal(r.status, 200, p);
      assert.match(String(r.headers["content-type"]), /^text\/plain/);
    }
    assert.match((await http(gw.url, "GET", "/install.sh", { headers: H })).body, /Type daebot to start/);
    assert.equal((await http(gw.url, "GET", "/install.txt", { headers: H })).status, 401);
  } finally { await gw.close(); }
});

test("install.sh is valid shell and reads the manifest the release script writes", { skip: process.platform === "win32" }, () => {
  assert.equal(spawnSync("bash", ["-n", join(WEB, "install.sh")]).status, 0);
  const m = manifestText("0.3.86", {
    "darwin-arm64": { url: "https://download.m-i-n-d.ai/download/daebot/cli/0.3.86/daebot-darwin-arm64", sha256: "a".repeat(64), size: 5 },
    "linux-x64": { url: "https://download.m-i-n-d.ai/download/daebot/cli/0.3.86/daebot-linux-x64", sha256: "b".repeat(64), size: 6 },
  }, "2026-12-03T00:00:00.000Z");
  assert.deepEqual(parseManifest(JSON.parse(m)).files["linux-x64"].sha256, "b".repeat(64));
  // The same grep/sed the script uses, on the same text.
  const d = tmp();
  writeFileSync(join(d, "latest.json"), m);
  const sh = `L="$(grep -E '"linux-x64"[[:space:]]*:' "$1")"; printf '%s|' "$(printf '%s' "$L" | sed -nE 's/.*"url"[[:space:]]*:[[:space:]]*"([^"]+)".*/\\1/p')" "$(printf '%s' "$L" | sed -nE 's/.*"sha256"[[:space:]]*:[[:space:]]*"([0-9a-fA-F]{64})".*/\\1/p')" "$(sed -nE 's/.*"version"[[:space:]]*:[[:space:]]*"([0-9]+\\.[0-9]+\\.[0-9]+)".*/\\1/p' "$1" | head -n 1)"`;
  const out = execFileSync("bash", ["-c", sh, "x", join(d, "latest.json")], { encoding: "utf8" });
  assert.equal(out, `https://download.m-i-n-d.ai/download/daebot/cli/0.3.86/daebot-linux-x64|${"b".repeat(64)}|0.3.86|`);
});

test("manifest: only https files on the download host with a real sha256 are trusted", () => {
  const ok = { url: "https://download.m-i-n-d.ai/download/daebot/cli/1.0.0/daebot-linux-x64", sha256: "C".repeat(64) };
  const m = parseManifest({ version: "1.0.0", files: { "linux-x64": ok, "darwin-arm64": { ...ok, url: "http://download.m-i-n-d.ai/x" }, "windows-x64": { ...ok, url: "https://evil.example/x" }, "linux-arm64": { ...ok, sha256: "zz" } } });
  assert.deepEqual(Object.keys(m.files), ["linux-x64"]);
  assert.equal(m.files["linux-x64"].sha256, "c".repeat(64));
  assert.throws(() => parseManifest({ version: "latest", files: {} }));
  assert.equal(compareVersions("0.3.86", "0.3.85"), 1);
  assert.equal(compareVersions("0.3.85", "0.3.85"), 0);
  assert.equal(compareVersions("0.3.9", "0.3.10"), -1);
  assert.equal(platformKey("win32", "x64"), "windows-x64");
  assert.equal(platformKey("darwin", "arm64"), "darwin-arm64");
});

function fakeServer(files: Record<string, Buffer>, version: string, mutate?: (m: any) => void) {
  const m: any = { version, files: {} as Record<string, unknown> };
  for (const [k, b] of Object.entries(files)) m.files[k] = { url: `https://dl.test/${k}`, sha256: createHash("sha256").update(b).digest("hex"), size: b.length };
  mutate?.(m);
  const f = (async (url: string | URL) => {
    const u = String(url);
    if (u === "https://dl.test/latest.json") return new Response(JSON.stringify(m), { status: 200 });
    const k = u.replace("https://dl.test/", "");
    return files[k] ? new Response(new Uint8Array(files[k]), { status: 200 }) : new Response("no", { status: 404 });
  }) as typeof fetch;
  return f;
}

test("daebot update: downloads, checks the sha256, swaps the binary in place and records the version", async () => {
  const home = tmp();
  const env = { HOME: home, DAEBOT_HOME: join(home, ".daebot"), DAEBOT_CLI_MANIFEST: "https://dl.test/latest.json" };
  const bin = join(home, ".local", "bin", "daebot");
  mkdirSync(join(home, ".local", "bin"), { recursive: true });
  writeFileSync(bin, "OLD");
  writeInstallRecord({ path: bin, version: "0.3.85", installedAt: 1, from: "install.sh" }, env);
  const fetchImpl = fakeServer({ "darwin-arm64": Buffer.from("NEW-BUILD") }, "0.3.86");
  const r = await selfUpdate({ current: "0.3.85", env, fetchImpl, execPath: bin, kind: "standalone", platform: "darwin", arch: "arm64" });
  assert.equal(r.status, "updated");
  assert.equal(readFileSync(bin, "utf8"), "NEW-BUILD");
  assert.equal(readInstallRecord(env)?.version, "0.3.86");
  assert.equal((await selfUpdate({ current: "0.3.86", env, fetchImpl, execPath: bin, kind: "standalone", platform: "darwin", arch: "arm64" })).status, "current");
  assert.equal((await selfUpdate({ current: "0.3.85", env, fetchImpl, execPath: bin, kind: "app" })).status, "app");
  assert.equal((await selfUpdate({ current: "0.3.85", env, fetchImpl, execPath: bin, kind: "standalone", platform: "linux", arch: "x64" })).status, "no-build");
  // a tampered download changes nothing
  writeFileSync(bin, "OLD");
  const bad = fakeServer({ "darwin-arm64": Buffer.from("EVIL") }, "0.3.87", (m) => { m.files["darwin-arm64"].sha256 = "0".repeat(64); });
  await assert.rejects(selfUpdate({ current: "0.3.85", env, fetchImpl: bad, execPath: bin, kind: "standalone", platform: "darwin", arch: "arm64" }), /checksum/);
  assert.equal(readFileSync(bin, "utf8"), "OLD");
});

test("launch auto-update: a cached newer version installs before chat and returns the path to relaunch", async () => {
  const home = tmp();
  const env: Record<string, string> = { HOME: home, DAEBOT_HOME: join(home, ".daebot"), DAEBOT_CLI_MANIFEST: "https://dl.test/latest.json" };
  const bin = join(home, ".local", "bin", "daebot");
  mkdirSync(join(home, ".local", "bin"), { recursive: true });
  mkdirSync(env.DAEBOT_HOME, { recursive: true });
  writeFileSync(bin, "OLD");
  writeInstallRecord({ path: bin, version: "0.3.86", installedAt: 1, from: "install.sh" }, env);
  const fetchImpl = fakeServer({ "darwin-arm64": Buffer.from("NEW-BUILD") }, "0.3.89");
  const base = { env, fetchImpl, execPath: bin, kind: "standalone" as const, platform: "darwin", arch: "arm64" };
  // nothing cached yet: no network wait, start as is
  assert.equal(await autoUpdateAtLaunch({ current: "0.3.86", ...base }), undefined);
  writeFileSync(join(env.DAEBOT_HOME, "update-check.json"), JSON.stringify({ checkedAt: Date.now(), latest: "0.3.89" }));
  // opted out, app copy, or the relaunched child: untouched
  assert.equal(await autoUpdateAtLaunch({ current: "0.3.86", ...base, env: { ...env, DAEBOT_NO_AUTO_UPDATE: "1" } }), undefined);
  assert.equal(await autoUpdateAtLaunch({ current: "0.3.86", ...base, env: { ...env, DAEBOT_JUST_UPDATED: "1" } }), undefined);
  assert.equal(await autoUpdateAtLaunch({ current: "0.3.86", ...base, kind: "app" }), undefined);
  assert.equal(readFileSync(bin, "utf8"), "OLD");
  const lines: string[] = [];
  assert.equal(realpathSync(String(await autoUpdateAtLaunch({ current: "0.3.86", ...base, log: (l) => lines.push(l) }))), realpathSync(bin));
  assert.equal(readFileSync(bin, "utf8"), "NEW-BUILD");
  assert.match(lines[0], /0\.3\.86 -> 0\.3\.89/);
  // already current: nothing to do
  assert.equal(await autoUpdateAtLaunch({ current: "0.3.89", ...base }), undefined);
  // a failed download never blocks chat
  const down = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
  assert.equal(await autoUpdateAtLaunch({ current: "0.3.86", ...base, fetchImpl: down }), undefined);
});

test("the launch update check is quiet: a cached newer version gives one line, never a network wait", () => {
  const home = tmp();
  const env = { HOME: home, DAEBOT_HOME: join(home, ".daebot"), DAEBOT_CLI_MANIFEST: "https://dl.test/latest.json" };
  mkdirSync(env.DAEBOT_HOME, { recursive: true });
  let calls = 0;
  const fetchImpl = (async () => { calls++; return new Response("{}", { status: 500 }); }) as unknown as typeof fetch;
  writeFileSync(join(env.DAEBOT_HOME, "update-check.json"), JSON.stringify({ checkedAt: Date.now(), latest: "0.3.90" }));
  assert.match(String(launchUpdateNotice({ current: "0.3.86", env, fetchImpl, kind: "standalone" })), /0\.3\.90 is available.*daebot update/);
  assert.equal(calls, 0); // fresh cache: no network
  assert.equal(launchUpdateNotice({ current: "0.3.90", env, fetchImpl, kind: "standalone" }), undefined);
  assert.equal(launchUpdateNotice({ current: "0.3.86", env, fetchImpl, kind: "app" }), undefined);
  assert.equal(launchUpdateNotice({ current: "0.3.86", env: { ...env, DAEBOT_NO_UPDATE_CHECK: "1" }, fetchImpl, kind: "standalone" }), undefined);
});

test("terminal setup writes the desktop app's own files, and the CLI reads them back", () => {
  const home = tmp();
  const env = { HOME: home, DAEBOT_HOME: join(home, ".daebot") };
  mkdirSync(env.DAEBOT_HOME, { recursive: true });
  writeFileSync(join(env.DAEBOT_HOME, "desktop.json"), JSON.stringify({ shortcut: null, keepWorking: false }));
  const a = addAccount({ key: KEY, name: "ajc" }, env, 5);
  assert.equal(a.id, idForKey(KEY));
  assert.equal(a.legacy, false);
  assert.equal(readFileSync(join(env.DAEBOT_HOME, "mind-key"), "utf8").trim(), KEY);
  saveSetup({ done: true, model: "ollama/ornith-1.5:122b", home: "computer" }, env, 9);
  const j = JSON.parse(readFileSync(join(env.DAEBOT_HOME, "desktop.json"), "utf8"));
  assert.equal(j.keepWorking, false); // the app's other settings stay
  assert.deepEqual(j.setup, { done: true, model: "ollama/ornith-1.5:122b", home: "computer", at: 9 });
  assert.deepEqual(readSetup(env), j.setup);
  // what `daebot` (and the desktop app) then run on
  const c = readDesktopChoice(env);
  assert.equal(c.key, KEY);
  assert.equal(c.accountName, "ajc");
  assert.equal(c.model, "ollama/ornith-1.5:122b");
  assert.equal(c.home, "computer");
  assert.equal(c.dataDir, dataDirFor(a, env));
  const e: NodeJS.ProcessEnv = {};
  applyDesktopChoice(e, c);
  assert.equal(e.MINDCLAW_MODEL, "ollama/ornith-1.5:122b");
  assert.equal(e.DAEBOT_BILLING, "mind");
  // a second account becomes active; the same key again is one account
  addAccount({ key: KEY2, name: "other" }, env);
  addAccount({ key: KEY2, name: "other" }, env);
  assert.equal(activeAccount(env)?.name, "other");
  assert.equal(JSON.parse(readFileSync(join(env.DAEBOT_HOME, "accounts.json"), "utf8")).accounts.length, 2);
});

test("the desktop app's account store reads what terminal setup wrote", async () => {
  const home = tmp();
  const env = { HOME: home, DAEBOT_HOME: join(home, ".daebot") };
  addAccount({ key: KEY, name: "ajc" }, env);
  // @ts-ignore: the desktop app is plain JS
  const { AccountStore } = await import("../../desktop/src/lib/accounts.mjs");
  const s = new AccountStore(join(env.DAEBOT_HOME, "accounts.json"));
  assert.equal(s.active()?.id, idForKey(KEY));
  assert.equal(s.active()?.name, "ajc");
});

test("an older single-key sign-in keeps its data folder (legacy), like the desktop app", () => {
  const home = tmp();
  const env = { HOME: home, DAEBOT_HOME: join(home, ".daebot") };
  mkdirSync(env.DAEBOT_HOME, { recursive: true });
  writeFileSync(join(env.DAEBOT_HOME, "mind-key"), `${KEY}\n`);
  const a = addAccount({ key: KEY, name: "ajc" }, env);
  assert.equal(a.legacy, true);
  assert.equal(dataDirFor(a, env), join(env.DAEBOT_HOME, "data"));
});

test("sign-in from another device: the pasted 127.0.0.1 address is checked against this sign-in", () => {
  assert.deepEqual(parsePastedCallback("http://127.0.0.1:5000/callback?code=abc&state=S1", "S1"), { code: "abc" });
  assert.deepEqual(parsePastedCallback("code=abc&state=S1", "S1"), { code: "abc" });
  assert.match(String(parsePastedCallback("http://127.0.0.1:5000/callback?code=abc&state=OTHER", "S1").error), /did not come from this sign-in/);
  assert.match(String(parsePastedCallback("http://127.0.0.1:5000/callback?error=access_denied&state=S1", "S1").error), /cancelled/);
});

test("browser sign-in: MIND's redirect to the loopback listener ends with the key; a pasted address works too", async () => {
  const seen: string[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    seen.push(u);
    if (u.endsWith("/.well-known/oauth-authorization-server")) return new Response(JSON.stringify({ authorization_endpoint: "https://mind.test/authorize", token_endpoint: "https://mind.test/token", registration_endpoint: "https://mind.test/register" }));
    if (u === "https://mind.test/register") return new Response(JSON.stringify({ client_id: "cli-1" }), { status: 201 });
    if (u === "https://mind.test/token") { const b = new URLSearchParams(String(init?.body)); return new Response(JSON.stringify({ access_token: b.get("code") === "good" ? KEY : "x" })); }
    if (u.startsWith("http://127.0.0.1")) return fetch(url, init);
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const flow = await startSignIn({ mindBaseUrl: "https://mind.test/developer/v1", fetchImpl });
  const a = new URL(flow.url);
  assert.equal(a.searchParams.get("client_id"), "cli-1");
  assert.equal(a.searchParams.get("code_challenge_method"), "S256");
  const back = `${a.searchParams.get("redirect_uri")}?code=good&state=${a.searchParams.get("state")}`;
  const page = await fetch(back);
  assert.match(await page.text(), /signed in/);
  assert.equal(await flow.key, KEY);
  const flow2 = await startSignIn({ mindBaseUrl: "https://mind.test/developer/v1", fetchImpl });
  const a2 = new URL(flow2.url);
  assert.equal((await flow2.paste("http://127.0.0.1:1/callback?code=good&state=wrong")).ok, false);
  assert.deepEqual(await flow2.paste(`http://127.0.0.1:1/callback?code=good&state=${a2.searchParams.get("state")}`), { ok: true });
  assert.equal(await flow2.key, KEY);
});

test("splash: the LED face draws in a frame, and pipes or NO_COLOR get no animation", () => {
  const lines = screenLines(FACES.open, palette({ COLORTERM: "truecolor" }));
  assert.equal(lines.length, FACES.open.length + 2);
  const widths = new Set(lines.map((l) => stripAnsi(l).length));
  assert.equal(widths.size, 1, "every row the same width");
  assert.equal(canAnimate({ isTTY: false }, {}), false);
  assert.equal(canAnimate({ isTTY: true }, { NO_COLOR: "" }), false);
  assert.equal(canAnimate({ isTTY: true }, { TERM: "xterm-256color" }), true);
});

test("the download page leads its terminal section with the two one-line commands", () => {
  const html = readFileSync(join(WEB, "download", "index.html"), "utf8");
  const sec = html.slice(html.indexOf('class="dl-term"'));
  assert.ok(sec.indexOf("curl -fsSL https://daebot.live/install.sh | bash") > 0);
  assert.ok(sec.indexOf("irm https://daebot.live/install.ps1 | iex") > 0);
  assert.ok(sec.indexOf("curl -fsSL") < sec.indexOf("Install terminal command"));
  assert.ok(existsSync(join(WEB, "install.ps1")));
});
