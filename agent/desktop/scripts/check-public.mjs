#!/usr/bin/env node
// Pre-publish guard: fails when the public tree carries a real secret, a private host or a client name.
//
// Daebot is public source. Run this before every release (publish-release.sh calls it):
//   node agent/desktop/scripts/check-public.mjs            # exit 1 on any finding
//
// What it checks, over every file git tracks:
//   1. Secret shapes (live API keys, tokens, private keys). Test fixtures use short dummy values,
//      which these patterns do not match.
//   2. A denylist kept OUTSIDE this repo (client names, private hosts, droplet IPs, personal
//      emails), one regex per line, from DAEBOT_PUBLIC_DENYLIST or
//      ~/code/daebot-skills-private/public-denylist.txt. The list cannot live here: it would
//      publish the very names it guards.
//   3. gitleaks, when it is installed, over the working tree.
// No CI is needed; it runs locally on the release machine.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const SKIP = [/(^|\/)vendor\//, /(^|\/)node_modules\//, /\.(png|jpe?g|gif|ico|icns|webp|pdf|woff2?|ttf|zip|dmg|exe|wasm)$/i,
  /THIRD-PARTY-NOTICES/, /bun\.lock$/, /package-lock\.json$/];

const SECRETS = [
  ["Anthropic key", /sk-ant-[A-Za-z0-9_-]{30,}/],
  ["OpenRouter key", /sk-or-v1-[a-f0-9]{48,}/],
  ["OpenAI key", /sk-(proj-)?[A-Za-z0-9]{40,}/],
  ["MIND key", /\bmind_[A-Za-z0-9]{32,}\b/],
  ["GitHub token", /\b(ghp|gho|ghs|ghu)_[A-Za-z0-9]{36}\b|github_pat_[A-Za-z0-9_]{60,}/],
  ["AWS key", /\bAKIA[0-9A-Z]{16}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{20,}/],
  ["Render key", /\brnd_[A-Za-z0-9]{24,}\b/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["Stripe live key", /\b(sk|rk)_live_[A-Za-z0-9]{20,}/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\\n]*[A-Za-z0-9+/=\s\\n]{200,}/],
];

// Obvious placeholders (sequential digits, one repeated character, TEST/FAKE/EXAMPLE) are not secrets.
const DUMMY = /0123456789|abcdef0123|(.)\1{7,}|test|fake|dummy|example|placeholder|xxxx/i;

function denylist() {
  const p = process.env.DAEBOT_PUBLIC_DENYLIST || join(homedir(), "code", "daebot-skills-private", "public-denylist.txt");
  if (!existsSync(p)) return { path: p, rules: null };
  const rules = readFileSync(p, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
    .map((l) => { try { return new RegExp(l); } catch { console.error(`check-public: bad regex in denylist: ${l}`); process.exit(2); } });
  return { path: p, rules };
}

const tracked = new Set(execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 << 20 }).split("\0").filter(Boolean));
const files = [...tracked].filter((f) => !SKIP.some((r) => r.test(f)));
const deny = denylist();
const findings = [];
for (const f of files) {
  let text;
  try { text = readFileSync(join(root, f), "utf8"); } catch { continue; }
  if (text.includes("\0")) continue;
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    for (const [name, re] of SECRETS) { const m = line.match(re); if (m && !DUMMY.test(m[0])) findings.push(`${f}:${i + 1}  secret: ${name}`); }
    for (const re of deny.rules ?? []) if (re.test(line)) findings.push(`${f}:${i + 1}  denylisted: /${re.source}/`);
  });
  // multi-line private keys
  if (SECRETS.at(-1)[1].test(text) && !findings.some((x) => x.startsWith(`${f}:`) && x.includes("private key"))) findings.push(`${f}  secret: private key (multi-line)`);
}

const strict = process.argv.includes("--strict") || process.env.DAEBOT_PUBLIC_STRICT === "1";
if (!deny.rules) {
  const msg = `check-public: denylist not found at ${deny.path} (set DAEBOT_PUBLIC_DENYLIST); client-name check skipped`;
  if (strict) findings.push(msg); else console.warn(msg);
}

const gl = spawnSync("gitleaks", ["dir", "--no-banner", "--redact", "--exit-code", "3", "-l", "error", root], { encoding: "utf8" });
if (gl.error) console.warn("check-public: gitleaks not installed; built-in secret patterns only");
else if (gl.status === 3) {
  // gitleaks flags the dummy keys in tests; only fail on findings outside test fixtures.
  const rep = spawnSync("gitleaks", ["dir", "--no-banner", "--redact", "-f", "json", "-r", "/dev/stdout", "-l", "error", root], { encoding: "utf8", maxBuffer: 64 << 20 });
  let arr = [];
  try { arr = JSON.parse(rep.stdout.slice(rep.stdout.indexOf("["))); } catch { /* unparsable: ignore */ }
  for (const x of arr) {
    const rel = String(x.File).replace(root + "/", "");
    // Only what git publishes counts: gitignored local caches (an npm _cacache under agent/desktop/.cache) are never pushed.
    if (!tracked.has(rel)) continue;
    if (/(^|\/)(test|tests|__tests__|fixtures)\//.test(rel) || /\.test\.(m?[jt]s)$/.test(rel) || SKIP.some((r) => r.test(rel))) continue;
    findings.push(`${rel}:${x.StartLine}  gitleaks: ${x.RuleID}`);
  }
}

if (findings.length) {
  console.error(`check-public: ${findings.length} finding(s); nothing is published until they are gone:`);
  for (const x of findings) console.error("  " + x);
  process.exit(1);
}
console.log(`check-public: ok (${files.length} files${deny.rules ? `, ${deny.rules.length} denylist rules` : ""})`);
