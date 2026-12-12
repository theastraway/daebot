#!/usr/bin/env node
// Notarizes and staples the Mac disk image itself, then re-writes latest-mac.yml so the feed matches the final DMG.
//
// Why (Dec 2 2026): scripts/notarize.cjs (afterSign) notarizes and staples the .app before it goes into the DMG, so the app
// opens cleanly, but the .dmg file had no ticket of its own: `xcrun stapler validate <dmg>` failed and Gatekeeper's check of
// the downloaded disk image had to go online. electron-builder signs the DMG (dmg.sign) but has no notarize step for it.
//
// Runs after `electron-builder --mac` (see the dist:mac script). Does nothing unless DAEBOT_SIGN=1. Same credentials and the
// same DAEBOT_NOTARIZE_STRICT rule as notarize.cjs: without strict mode a failure is logged and the build still succeeds
// (the release report must then say the DMG is not stapled).
//
// Stapling changes the DMG's bytes, so the DMG entry in latest-mac.yml (sha512 and size) is re-hashed here. The zip entry and
// `path` are untouched: Mac in-app updates download the zip. The .dmg.blockmap still describes the pre-staple image; nothing
// reads it (the Mac updater uses the zip and its blockmap), and publish-release.sh only needs the file to exist.
//
// Usage: node scripts/notarize-dmg.mjs [distDir] [version]   (defaults: ./dist and the version in package.json)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hashFile } from "./feed-yml.mjs";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));

/** Replace the sha512 and size of one file entry in a latest*.yml text. Pure, unit tested. */
export function updateFeedEntry(text, url, { sha512, size }) {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.trim() === `- url: ${url}`);
  if (at < 0) throw new Error(`${url} is not in the feed`);
  for (let i = at + 1; i < lines.length && /^    \S/.test(lines[i]); i++) {
    if (lines[i].startsWith("    sha512: ")) lines[i] = `    sha512: ${sha512}`;
    else if (lines[i].startsWith("    size: ")) lines[i] = `    size: ${size}`;
  }
  return lines.join("\n");
}

/**
 * codesign arguments for the DMG when the build signs from a kit keychain (DAEBOT_SIGN_KEYCHAIN), or undefined when electron-builder
 * already signed it (dmg.sign). Pure, unit tested. A kit keychain without DAEBOT_SIGN_HASH is refused: signing by name could match a
 * same-named certificate elsewhere.
 */
export function dmgSignArgs(env, dmg) {
  if (!env.DAEBOT_SIGN_KEYCHAIN) return undefined;
  if (!env.DAEBOT_SIGN_HASH) throw new Error("DAEBOT_SIGN_KEYCHAIN is set but DAEBOT_SIGN_HASH is not: pin the certificate SHA-1");
  return ["--sign", env.DAEBOT_SIGN_HASH, "--keychain", env.DAEBOT_SIGN_KEYCHAIN, "--force", "--timestamp", dmg];
}

async function stapleWithRetry(file, tries = 6, waitMs = 20000) {
  for (let i = 1; ; i++) {
    try {
      execFileSync("xcrun", ["stapler", "staple", file], { stdio: "inherit" });
      return;
    } catch (err) {
      if (i >= tries) throw err;
      console.log(`[notarize-dmg] staple attempt ${i}/${tries} failed, retrying in ${waitMs / 1000}s...`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

async function main() {
  if (process.platform !== "darwin") return;
  if (process.env.DAEBOT_SIGN !== "1") {
    console.log("[notarize-dmg] DAEBOT_SIGN is not 1; skipping");
    return;
  }
  const dir = resolve(process.argv[2] || join(here, "..", "dist"));
  const version = process.argv[3] || JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")).version;
  const name = `Daebot-${version}-mac-universal.dmg`;
  const dmg = join(dir, name);
  const feed = join(dir, "latest-mac.yml");
  if (!existsSync(dmg)) throw new Error(`missing ${dmg}`);

  const signArgs = dmgSignArgs(process.env, dmg);
  if (signArgs) {
    execFileSync("codesign", signArgs, { stdio: "inherit" });
    console.log("[notarize-dmg] signed the DMG from the kit keychain");
  }

  const { notarize } = require("@electron/notarize");
  const { resolveNotarizeAuth } = require("./notarize.cjs");
  const auth = resolveNotarizeAuth();
  try {
    console.log(`[notarize-dmg] submitting ${dmg} via ${auth.mode}...`);
    await notarize({ appPath: dmg, ...auth.options });
    await stapleWithRetry(dmg);
    execFileSync("xcrun", ["stapler", "validate", dmg], { stdio: "inherit" });
    console.log("[notarize-dmg] SUCCESS - disk image is notarized and stapled.");
  } catch (err) {
    console.error(`[notarize-dmg] FAILED via ${auth.mode} - exact error below:`);
    console.error(err && err.message ? err.message : err);
    if (process.env.DAEBOT_NOTARIZE_STRICT === "1") throw err;
    console.error('[notarize-dmg] shipping the DMG unstapled (DAEBOT_NOTARIZE_STRICT is not 1). The release report must say so.');
    return;
  } finally {
    auth.cleanup();
  }

  if (existsSync(feed)) {
    const hashed = await hashFile(dmg);
    writeFileSync(feed, updateFeedEntry(readFileSync(feed, "utf8"), name, hashed));
    console.log(`[notarize-dmg] latest-mac.yml: ${name} re-hashed after stapling (${hashed.size} bytes)`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
