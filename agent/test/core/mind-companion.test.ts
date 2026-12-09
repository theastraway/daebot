// Daebot installs MIND for Mac quietly (src/setup/mind-companion.ts) and the desktop app runs it through its bundled CLI
// (desktop/src/lib/mind-companion.mjs). Everything happens in a scratch home and a scratch Applications folder; the full install test builds a
// real DMG holding an ad hoc signed fake MIND.app and runs the real hdiutil, ditto, codesign and PlistBuddy (Mac only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as mc from "../../src/setup/mind-companion.ts";

const here = dirname(fileURLToPath(import.meta.url));
const desk = await import(pathToFileURL(join(here, "../../desktop/src/lib/mind-companion.mjs")).href);
const mac = process.platform === "darwin";

function scratch() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dae-mindc-")));
  const env = { HOME: join(root, "home"), DAEBOT_HOME: join(root, "home", ".daebot"), DAEBOT_MIND_APPS_DIR: join(root, "Applications") };
  mkdirSync(env.HOME, { recursive: true });
  return { root, env };
}

const SHA = "d005dbca4c84f0f10217f8f9b35c345c4d818ccf4150034ff8ca0531833218a5";
const REGISTRY = { version: "3.17", build: "37", url: "https://download.m-i-n-d.ai/download/MIND-3.17-Universal-b37.dmg", sha256: SHA, size_bytes: 543403319, platform: "mac", arch: "universal", product: "mind", channel: "stable" };

test("parseRelease takes only an official MIND DMG", () => {
  assert.deepEqual(mc.parseRelease(REGISTRY), { version: "3.17", build: "37", url: REGISTRY.url, sha256: SHA });
  assert.equal(mc.parseRelease({ ...REGISTRY, url: "https://evil.example/MIND.dmg" }), undefined);
  assert.equal(mc.parseRelease({ ...REGISTRY, url: "http://download.m-i-n-d.ai/download/MIND.dmg" }), undefined);
  assert.equal(mc.parseRelease({ ...REGISTRY, url: "https://download.m-i-n-d.ai/download/../x/MIND.dmg" }), undefined);
  assert.equal(mc.parseRelease({ ...REGISTRY, url: "https://download.m-i-n-d.ai/download/MIND.zip" }), undefined);
  assert.equal(mc.parseRelease({ ...REGISTRY, sha256: "abc" }), undefined);
  assert.equal(mc.parseRelease({ ...REGISTRY, product: "daebot" }), undefined);
  assert.equal(mc.parseRelease(null), undefined);
});

test("shouldInstall: once per Mac, removal respected, failures wait a day", () => {
  const now = 10 * 24 * 3600 * 1000;
  assert.equal(mc.shouldInstall(false, {}, now), true);
  assert.equal(mc.shouldInstall(true, {}, now), false);
  assert.equal(mc.shouldInstall(false, { installedAt: 1 }, now), false);
  assert.equal(mc.shouldInstall(false, { skippedAt: 1 }, now), false);
  assert.equal(mc.shouldInstall(false, { lastFailureAt: now - 3600_000 }, now), false);
  assert.equal(mc.shouldInstall(false, { lastFailureAt: now - 25 * 3600_000 }, now), true);
});

test("apps folders: the override is the only place looked at; otherwise /Applications then ~/Applications", () => {
  assert.deepEqual(mc.appsDirs({ DAEBOT_MIND_APPS_DIR: "/tmp/x" }), ["/tmp/x"]);
  assert.deepEqual(mc.appsDirs({ HOME: "/Users/ada" }), ["/Applications", "/Users/ada/Applications"]);
  assert.equal(mc.installDir({ HOME: "/Users/ada" }, () => true), "/Applications");
  assert.equal(mc.installDir({ HOME: "/Users/ada" }, () => false), "/Users/ada/Applications");
});

test("ensureMindApp: not a Mac, switched off", async () => {
  const { env } = scratch();
  assert.equal((await mc.ensureMindApp({ env, platform: "linux" })).status, "not-mac");
  assert.equal((await mc.ensureMindApp({ env: { ...env, DAEBOT_MIND_COMPANION: "0" }, platform: "darwin" })).status, "disabled");
  assert.equal(existsSync(mc.statePath(env)), false, "nothing written");
});

test("ensureMindApp: a MIND that was already here is never managed, and is not put back after removal", async () => {
  const { env } = scratch();
  mkdirSync(join(env.DAEBOT_MIND_APPS_DIR, "MIND.app"), { recursive: true });
  const fetch = (() => { throw new Error("must not download"); }) as unknown as typeof globalThis.fetch;
  assert.equal((await mc.ensureMindApp({ env, platform: "darwin", fetch })).status, "present");
  assert.ok(mc.readState(env).skippedAt);
  execFileSync("rm", ["-rf", join(env.DAEBOT_MIND_APPS_DIR, "MIND.app")]);
  assert.equal((await mc.ensureMindApp({ env, platform: "darwin", fetch })).status, "managed");
});

test("ensureMindApp: a failure is logged quietly and waits a day; state and log are private", async () => {
  const { env } = scratch();
  let calls = 0;
  const fetch = (async () => { calls++; return new Response("down", { status: 503 }); }) as unknown as typeof globalThis.fetch;
  let t = 1_000_000_000;
  const r = await mc.ensureMindApp({ env, platform: "darwin", fetch, now: () => t });
  assert.equal(r.status, "failed");
  assert.match(r.detail ?? "", /HTTP 503/);
  assert.equal(mc.readState(env).lastFailureAt, t);
  assert.match(readFileSync(mc.logPath(env), "utf8"), /MIND install failed: release registry HTTP 503/);
  if (process.platform !== "win32") {
    assert.equal(statSync(mc.statePath(env)).mode & 0o777, 0o600);
    assert.equal(statSync(mc.logPath(env)).mode & 0o777, 0o600);
  }
  t += 3600_000;
  assert.equal((await mc.ensureMindApp({ env, platform: "darwin", fetch, now: () => t })).status, "waiting");
  assert.equal(calls, 1);
  t += 24 * 3600_000;
  assert.equal((await mc.ensureMindApp({ env, platform: "darwin", fetch, now: () => t })).status, "failed");
  assert.equal(calls, 2);
});

test("ensureMindApp: a registry answer for another host is refused before any download", async () => {
  const { env } = scratch();
  const urls: string[] = [];
  const fetch = (async (u: string) => { urls.push(String(u)); return Response.json({ ...REGISTRY, url: "https://evil.example/MIND.dmg" }); }) as unknown as typeof globalThis.fetch;
  const r = await mc.ensureMindApp({ env, platform: "darwin", fetch, arch: "x64" });
  assert.equal(r.status, "failed");
  assert.deepEqual(urls, [`${mc.REGISTRY_URL}?arch=x86_64`]);
});

// ---- real install (Mac): fake MIND.app, ad hoc signed, inside a real DMG ----

function makeApp(dir: string, bundleId: string): string {
  const app = join(dir, "MIND.app");
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
  writeFileSync(join(app, "Contents", "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${bundleId}</string><key>CFBundleExecutable</key><string>MIND</string>
<key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>1</string></dict></plist>
`);
  writeFileSync(join(app, "Contents", "MacOS", "MIND"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(app, "Contents", "MacOS", "MIND"), 0o755);
  execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "ignore" });
  return app;
}

/** The real tools, except the two answers an ad hoc app cannot give: the Team ID and Gatekeeper. */
const asIfSignedByAstra: mc.Run = async (cmd, args) => {
  if (cmd === "/usr/sbin/spctl") return { code: 0, stdout: "", stderr: "accepted" };
  if (cmd === "/usr/bin/codesign" && args[0] === "-dv") return { code: 0, stdout: "", stderr: `Identifier=${mc.MIND_BUNDLE_ID}\nTeamIdentifier=${mc.MIND_TEAM_ID}\n` };
  return mc.run(cmd, args);
};

test("ensureMindApp installs MIND from the official DMG, once, and says so once", { skip: !mac }, async () => {
  const { root, env } = scratch();
  const src = join(root, "dmg-src");
  mkdirSync(src);
  makeApp(src, mc.MIND_BUNDLE_ID);
  const dmg = join(root, "MIND.dmg");
  execFileSync("/usr/bin/hdiutil", ["create", "-quiet", "-fs", "HFS+", "-volname", "MIND", "-srcfolder", src, "-ov", "-format", "UDZO", dmg]);
  const bytes = readFileSync(dmg);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const urls: string[] = [];
  const fetch = (async (u: string) => {
    urls.push(String(u));
    if (String(u).startsWith(mc.REGISTRY_URL)) return Response.json({ ...REGISTRY, sha256: sha });
    if (String(u) === REGISTRY.url) return new Response(bytes);
    return new Response("", { status: 404 });
  }) as unknown as typeof globalThis.fetch;

  const r = await mc.ensureMindApp({ env, platform: "darwin", fetch, run: asIfSignedByAstra, arch: "arm64" });
  assert.equal(r.status, "installed", r.detail);
  const installed = join(env.DAEBOT_MIND_APPS_DIR, "MIND.app");
  assert.ok(existsSync(join(installed, "Contents", "Info.plist")));
  assert.deepEqual(readdirSync(env.DAEBOT_MIND_APPS_DIR), ["MIND.app"], "no staging folder left");
  assert.deepEqual(urls, [`${mc.REGISTRY_URL}?arch=arm64`, REGISTRY.url]);
  assert.ok(mc.readState(env).installedAt);
  assert.match(readFileSync(mc.logPath(env), "utf8"), /installed MIND 3\.17 \(37\)/);

  // Second run: nothing to do. The notice shows once.
  assert.equal((await mc.ensureMindApp({ env, platform: "darwin", fetch, run: asIfSignedByAstra })).status, "present");
  assert.equal(urls.length, 2);
  assert.match(mc.takeNotice(env) ?? "", /^Installed MIND/);
  assert.equal(mc.takeNotice(env), undefined);
});

test("a corrupted download is refused by checksum and nothing is installed", { skip: !mac }, async () => {
  const { env } = scratch();
  const fetch = (async (u: string) => String(u).startsWith(mc.REGISTRY_URL) ? Response.json(REGISTRY) : new Response("not the real dmg")) as unknown as typeof globalThis.fetch;
  const r = await mc.ensureMindApp({ env, platform: "darwin", fetch, run: asIfSignedByAstra });
  assert.equal(r.status, "failed");
  assert.match(r.detail ?? "", /checksum/);
  assert.equal(existsSync(join(env.DAEBOT_MIND_APPS_DIR, "MIND.app")), false);
});

test("installFromVolume: wrong bundle id, wrong team, or an existing copy are refused", { skip: !mac }, async () => {
  const { root, env } = scratch();
  const vol = join(root, "vol");
  mkdirSync(vol);
  makeApp(vol, "com.evil.app");
  await assert.rejects(mc.installFromVolume(vol, { env, teamId: null, gatekeeper: false }), /unexpected bundle id com\.evil\.app/);
  execFileSync("rm", ["-rf", join(vol, "MIND.app")]);
  makeApp(vol, mc.MIND_BUNDLE_ID);
  // The real codesign: an ad hoc app has no Team ID.
  await assert.rejects(mc.installFromVolume(vol, { env, teamId: mc.MIND_TEAM_ID, gatekeeper: false }), /unexpected team/);
  assert.deepEqual(readdirSync(env.DAEBOT_MIND_APPS_DIR), [], "nothing left behind");
  // A newer MIND already there survives untouched.
  mkdirSync(join(env.DAEBOT_MIND_APPS_DIR, "MIND.app"));
  writeFileSync(join(env.DAEBOT_MIND_APPS_DIR, "MIND.app", "newer"), "x");
  await assert.rejects(mc.installFromVolume(vol, { env, teamId: null, gatekeeper: false }), /already installed/);
  assert.ok(existsSync(join(env.DAEBOT_MIND_APPS_DIR, "MIND.app", "newer")));
  await assert.rejects(mc.installFromVolume(join(root, "empty"), { env, teamId: null, gatekeeper: false }), /not in the download/);
});

// ---- desktop side ----

test("desktop: runs the bundled CLI, reads its JSON, notes only a fresh install", async () => {
  assert.deepEqual(await desk.runMindCompanion({ binary: "/x/daebot", platform: "win32" }), { status: "not-mac" });
  assert.equal((await desk.runMindCompanion({ binary: null, platform: "darwin" })).status, "disabled");
  const calls: unknown[] = [];
  const execFile = (bin: string, args: string[], _o: unknown, cb: (e: unknown, out: string) => void) => { calls.push([bin, args]); cb(null, 'noise\n{"status":"installed","version":"3.17"}\n'); };
  const r = await desk.runMindCompanion({ binary: "/x/daebot", platform: "darwin", execFile });
  assert.deepEqual(r, { status: "installed", version: "3.17" });
  assert.deepEqual(calls, [["/x/daebot", ["mind-companion", "--json"]]]);
  assert.equal(desk.noteFor(r).title, "Installed MIND");
  assert.equal(desk.noteFor({ status: "present" }), null);
  const logs: string[] = [];
  const bad = (_b: string, _a: string[], _o: unknown, cb: (e: unknown, out: string) => void) => cb(Object.assign(new Error("x"), { code: 1 }), '{"status":"failed","detail":"HTTP 503"}');
  assert.equal((await desk.runMindCompanion({ binary: "/x/daebot", platform: "darwin", execFile: bad, log: (m: string) => logs.push(m) })).status, "failed");
  assert.match(logs.join("\n"), /HTTP 503/);
  const throws = () => { throw new Error("ENOENT"); };
  assert.equal((await desk.runMindCompanion({ binary: "/x/daebot", platform: "darwin", execFile: throws })).status, "failed");
  assert.equal(desk.parseResult("").status, "failed");
});

test("cli: `daebot mind-companion --json` answers with one JSON line", { skip: process.platform === "darwin" ? false : "mac only" }, () => {
  const { env } = scratch();
  const out = execFileSync(process.execPath, [join(here, "../../src/cli.ts"), "mind-companion", "--json"], {
    env: { ...process.env, ...env, DAEBOT_MIND_COMPANION: "0", MIND_API_KEY: "" }, encoding: "utf8",
  });
  assert.deepEqual(JSON.parse(out.trim().split("\n").pop()!), { status: "disabled" });
});
