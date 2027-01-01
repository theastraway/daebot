#!/usr/bin/env node
// Refuse to publish a Windows installer that is not signed by the Astra AI Azure Trusted Signing identity.
//
// Why: SmartScreen and antivirus reputation (McAfee blocked Daebot 0.3.0 unsigned and 0.3.110 as a new file, Jan 1 2027) builds up
// on the signing identity. Every release signed by the same publisher adds to it; one unsigned release starts from zero and is
// what McAfee / SmartScreen block first. So publish-release.sh runs this on every .exe before anything is uploaded.
//
//   node scripts/check-win-signature.mjs <file.exe> [more.exe ...]   # exit 0 only if every file passes
//
// A file passes when osslsigncode verifies the Authenticode signature against the system roots plus Microsoft's
// "Identity Verification Root Certificate Authority 2020" (scripts/certs, not in macOS cert.pem; sha1 F4:00:42:E2:...:BF:A2),
// the signer is CN=Astra AI issued by a "Microsoft ID Verified CS" CA (Azure Trusted Signing), and it carries an RFC3161
// timestamp (Trusted Signing certificates live 3 days; without a timestamp the signature dies with the certificate).
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const EXPECTED_SIGNER_CN = "Astra AI";
export const EXPECTED_ISSUER_PREFIX = "CN=Microsoft ID Verified CS ";
export const MS_ROOT = join(here, "certs", "ms-identity-verification-root-2020.pem");

/** Reads `osslsigncode verify` output: the primary signer, its issuer, the timestamp and whether verification passed. */
export function parseVerifyOutput(text) {
  const out = String(text || "");
  const signerBlock = out.split(/^Signer's certificate:/m)[1] || "";
  const firstSigner = signerBlock.split(/^\S/m)[0];
  const subject = (firstSigner.match(/^\s*Subject:\s*(.+)$/m) || [])[1]?.trim() || null;
  const issuer = (firstSigner.match(/^\s*Issuer\s*:\s*(.+)$/m) || [])[1]?.trim() || null;
  const timestamp = (out.match(/^\s*Timestamp time:\s*(.+)$/m) || [])[1]?.trim() || null;
  return {
    noSignature: /No signature found/i.test(out),
    verified: /^Signature verification: ok\s*$/m.test(out) && /^Succeeded\s*$/m.test(out),
    subject,
    issuer,
    timestamp,
  };
}

/** Pass/fail with the reasons, from parsed verify output. */
export function judge(parsed) {
  const reasons = [];
  if (parsed.noSignature) return { ok: false, reasons: ["not signed at all"] };
  if (!parsed.verified) reasons.push("Authenticode verification failed (bad digest, broken chain or revoked certificate)");
  const cn = (parsed.subject || "").match(/(?:^|,)\s*CN=([^,]+)/);
  if (!cn || cn[1].trim() !== EXPECTED_SIGNER_CN) reasons.push(`signer is ${parsed.subject || "unknown"}, expected CN=${EXPECTED_SIGNER_CN}`);
  if (!(parsed.issuer || "").startsWith(EXPECTED_ISSUER_PREFIX)) reasons.push(`issuer is ${parsed.issuer || "unknown"}, expected ${EXPECTED_ISSUER_PREFIX}... (Azure Trusted Signing)`);
  if (!parsed.timestamp) reasons.push("no RFC3161 timestamp");
  return { ok: reasons.length === 0, reasons };
}

/** Runs osslsigncode on one file. Returns { ok, reasons, parsed }. */
export function checkFile(file, { osslsigncode = process.env.OSSLSIGNCODE || "osslsigncode", systemRoots = "/etc/ssl/cert.pem" } = {}) {
  if (!existsSync(file)) return { ok: false, reasons: ["file not found"], parsed: null };
  const tmp = mkdtempSync(join(tmpdir(), "winsig-"));
  try {
    const bundle = join(tmp, "ca.pem");
    const roots = existsSync(systemRoots) ? readFileSync(systemRoots, "utf8") : "";
    writeFileSync(bundle, roots + "\n" + readFileSync(MS_ROOT, "utf8"));
    const r = spawnSync(osslsigncode, ["verify", "-CAfile", bundle, "-TSA-CAfile", bundle, "-in", file], { encoding: "utf8" });
    if (r.error) return { ok: false, reasons: [`cannot run ${osslsigncode}: ${r.error.message} (brew install osslsigncode)`], parsed: null };
    const parsed = parseVerifyOutput(`${r.stdout}\n${r.stderr}`);
    return { ...judge(parsed), parsed };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const files = process.argv.slice(2);
  if (!files.length) { console.error("usage: check-win-signature.mjs <file.exe> [...]"); process.exit(2); }
  let bad = 0;
  for (const f of files) {
    const r = checkFile(f);
    if (r.ok) console.log(`    signed ok: ${f}  (${r.parsed.subject}; timestamp ${r.parsed.timestamp})`);
    else { bad++; console.error(`    NOT OK:    ${f}: ${r.reasons.join("; ")}`); }
  }
  process.exit(bad ? 1 : 0);
}
