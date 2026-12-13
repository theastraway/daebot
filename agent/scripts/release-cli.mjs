#!/usr/bin/env node
// Publishes the standalone `daebot` terminal command for one release: the files the one-line installers download
// (https://daebot.live/install.sh, install.ps1) and `daebot update` reads.
//
//   node scripts/release-cli.mjs                      build every target into dist/cli/<version>/, sign + notarize the Mac builds, write the manifest
//   node scripts/release-cli.mjs --upload             ...then upload to the download server and flip cli/latest.json last
//   node scripts/release-cli.mjs --skip-build --upload   upload what dist/cli/<version>/ already holds
//   --no-sign      skip Mac signing and notarization (local testing only; never publish an unsigned Mac build)
//   --targets a,b  only these (bun-darwin-arm64, bun-darwin-x64, bun-linux-x64, bun-linux-arm64, bun-windows-x64, bun-windows-arm64)
//
// Mac signing: Developer ID + hardened runtime + the JIT entitlements in scripts/cli-entitlements.plist, identity DAEBOT_SIGN_HASH (sha1) or
// the "Developer ID Application" certificate in the keychain; DAEBOT_SIGN_KEYCHAIN=<kit keychain path> adds --keychain. Notarization: APPLE_API_KEY (.p8 path) + APPLE_API_KEY_ID + APPLE_API_ISSUER
// (the release kit env.sh). A bare Mach-O cannot be stapled; Gatekeeper checks its notarization ticket online.
// Upload: DAEBOT_RELEASE_HOST (user@host) + DAEBOT_SSH_KEY, into /var/www/evie/download/daebot/cli/ (public https://download.m-i-n-d.ai/download/daebot/cli/).
//
// Layout:   cli/<version>/daebot-<os>-<arch>[.exe]   cli/<version>/manifest.json   cli/latest.json (a copy of the newest manifest)
// Manifest: { "version", "released", "files": { "<os>-<arch>": { "url", "sha256", "size" } } }, one file per line (install.sh reads it without jq).
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { outName } from "./build-bin.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const ALL_TARGETS = ["bun-darwin-arm64", "bun-darwin-x64", "bun-linux-x64", "bun-linux-arm64", "bun-windows-x64", "bun-windows-arm64"];
export const PUBLIC_BASE = "https://download.m-i-n-d.ai/download/daebot/cli";
const REMOTE_DIR = "/var/www/evie/download/daebot/cli";

/** "bun-darwin-arm64" -> "darwin-arm64" (the manifest key; the same as src/setup/update.ts platformKey). */
export const keyFor = (target) => target.replace(/^bun-/, "");

/** The manifest text: stable key order, one file per line. */
export function manifestText(version, files, released = new Date().toISOString()) {
  const keys = Object.keys(files).sort();
  const lines = keys.map((k, i) => `    ${JSON.stringify(k)}: ${JSON.stringify(files[k])}${i < keys.length - 1 ? "," : ""}`);
  return `{\n  "version": ${JSON.stringify(version)},\n  "released": ${JSON.stringify(released)},\n  "files": {\n${lines.join("\n")}\n  }\n}\n`;
}

const sha256 = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: opts.capture ? "pipe" : "inherit", encoding: "utf8", ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args[0] ?? ""} failed${opts.capture ? `: ${(r.stderr || r.stdout || "").slice(0, 600)}` : ""}`);
  return r.stdout ?? "";
}

/** codesign arguments for one Mac binary. DAEBOT_SIGN_KEYCHAIN (a kit keychain path, unlocked beforehand) pins where the identity
 *  is looked up, so codesign never searches a locked keychain that would raise a password dialog. */
export function signArgs(file, env = process.env) {
  const identity = env.DAEBOT_SIGN_HASH || "Developer ID Application: ANTHONY JOSEPH CONTI (VJ44THJ238)";
  const keychain = env.DAEBOT_SIGN_KEYCHAIN ? ["--keychain", env.DAEBOT_SIGN_KEYCHAIN] : [];
  return ["--force", "--options", "runtime", "--timestamp", ...keychain, "--entitlements", join(root, "scripts", "cli-entitlements.plist"), "--identifier", "live.daebot.cli", "--sign", identity, file];
}

function signMac(file) {
  run("codesign", signArgs(file));
  run("codesign", ["--verify", "--strict", "--verbose=2", file]);
}

function notarize(files, workDir) {
  const { APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER } = process.env;
  if (!APPLE_API_KEY || !APPLE_API_KEY_ID || !APPLE_API_ISSUER) throw new Error("Notarization needs APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER (source the release kit env.sh).");
  const zip = join(workDir, "daebot-cli-mac-notarize.zip");
  rmSync(zip, { force: true });
  const stage = join(workDir, "notarize-stage");
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  for (const f of files) run("cp", [f, stage]);
  run("ditto", ["-c", "-k", "--keepParent", stage, zip]);
  console.log("notarizing (Apple can take a few minutes)...");
  const out = run("xcrun", ["notarytool", "submit", zip, "--key", APPLE_API_KEY, "--key-id", APPLE_API_KEY_ID, "--issuer", APPLE_API_ISSUER, "--wait", "--output-format", "json"], { capture: true });
  const j = JSON.parse(out);
  console.log(`notarization ${j.status} (${j.id})`);
  if (j.status !== "Accepted") {
    try { console.error(run("xcrun", ["notarytool", "log", j.id, "--key", APPLE_API_KEY, "--key-id", APPLE_API_KEY_ID, "--issuer", APPLE_API_ISSUER], { capture: true })); } catch { /* best effort */ }
    throw new Error(`notarization was ${j.status}`);
  }
  rmSync(stage, { recursive: true, force: true });
  rmSync(zip, { force: true });
  return j.id;
}

function main(argv) {
  const has = (f) => argv.includes(f);
  const get = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
  const targets = (get("--targets")?.split(",").map((s) => s.trim()).filter(Boolean)) ?? ALL_TARGETS;
  for (const t of targets) if (!ALL_TARGETS.includes(t)) throw new Error(`unknown target ${t}`);
  const outdir = join(root, "dist", "cli", version);
  mkdirSync(outdir, { recursive: true });

  if (!has("--skip-build")) {
    for (const t of targets) {
      const r = spawnSync(process.execPath, [join(root, "scripts", "build-bin.mjs"), "--target", t, "--outdir", outdir], { stdio: "inherit" });
      if (r.status !== 0) throw new Error(`build failed for ${t}`);
    }
    const mac = targets.filter((t) => t.includes("darwin")).map((t) => join(outdir, outName(t)));
    if (mac.length && !has("--no-sign")) {
      if (process.platform !== "darwin") throw new Error("Mac builds are signed on a Mac. Run this on a Mac, or pass --targets without the darwin ones.");
      for (const f of mac) signMac(f);
      const id = notarize(mac, join(root, "dist", "cli"));
      writeFileSync(join(outdir, "notarization.txt"), `${id}\n`);
    }
  }

  const files = {};
  for (const t of targets) {
    const name = outName(t);
    const p = join(outdir, name);
    if (!existsSync(p)) throw new Error(`missing ${p}: build it first`);
    files[keyFor(t)] = { url: `${PUBLIC_BASE}/${version}/${name}`, sha256: sha256(p), size: statSync(p).size };
  }
  const manifest = manifestText(version, files);
  writeFileSync(join(outdir, "manifest.json"), manifest);
  console.log(manifest);

  if (has("--upload")) {
    const host = process.env.DAEBOT_RELEASE_HOST;
    if (!host) throw new Error("set DAEBOT_RELEASE_HOST=user@host (source the release kit env.sh)");
    const key = process.env.DAEBOT_SSH_KEY || join(process.env.HOME ?? "", ".ssh", "droplet_170_key");
    const ssh = ["-i", key, "-o", "BatchMode=yes", "-o", "ConnectTimeout=15"];
    const dir = `${REMOTE_DIR}/${version}`;
    run("ssh", [...ssh, host, `mkdir -p '${dir}'`]);
    run("scp", [...ssh, ...Object.keys(files).map((k) => join(outdir, outName(`bun-${k}`))), join(outdir, "manifest.json"), `${host}:${dir}/`]);
    // Every file is checked on the server before latest.json moves, and latest.json is replaced atomically.
    const checks = Object.entries(files).map(([k, f]) => `echo '${f.sha256}  ${dir}/${outName(`bun-${k}`)}'`).join("; ");
    run("ssh", [...ssh, host, `(${checks}) | sha256sum -c - && chmod 644 '${dir}'/* && cp '${dir}/manifest.json' '${REMOTE_DIR}/latest.json.tmp' && mv -f '${REMOTE_DIR}/latest.json.tmp' '${REMOTE_DIR}/latest.json'`]);
    console.log(`published: ${PUBLIC_BASE}/latest.json -> ${version}`);
  }
  return 0;
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  try { process.exit(main(process.argv.slice(2))); } catch (e) { console.error(`release-cli: ${e.message}`); process.exit(1); }
}
