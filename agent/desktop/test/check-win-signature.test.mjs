import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseVerifyOutput, judge, checkFile, MS_ROOT } from "../scripts/check-win-signature.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Trimmed from the real `osslsigncode verify` of Daebot-Setup-0.3.110-x64.exe (sha256 380fdee8...67bb), Jan 1 2027.
const SIGNED_OK = `PE checksum   : 09D5D71F

Signature Index: 0  (Primary Signature)

Message digest algorithm  : SHA256
Current message digest    : 93E0FA8B4CDC9DFBD246A2AB18E2B57654501375495D91510EBE6F9D6F6948BA
Calculated message digest : 93E0FA8B4CDC9DFBD246A2AB18E2B57654501375495D91510EBE6F9D6F6948BA

Signer's certificate:
	------------------
	Signer #0:
		Subject: CN=Astra AI,O=Astra AI,L=billings,ST=Montana,C=US
		Issuer : CN=Microsoft ID Verified CS AOC CA 04,O=Microsoft Corporation,C=US
		Serial : 330011FCCDB5108EE9F83FA25000000011FCCD

Message digest algorithm: SHA256

Countersignatures:
	Timestamp time: Jan  1 17:19:25 2027 GMT
	Signing time: Jan  1 17:19:25 2027 GMT
	Issuer: CN=Microsoft Public RSA Timestamping CA 2020,O=Microsoft Corporation,C=US

Signing certificate chain verified using:
	------------------
	Signer #1:
		Subject: CN=Microsoft ID Verified CS AOC CA 04,O=Microsoft Corporation,C=US
		Issuer : CN=Microsoft ID Verified Code Signing PCA 2021,O=Microsoft Corporation,C=US

Signature CRL verification: ok
Signature verification: ok

Number of verified signatures: 1
Succeeded
`;

// The live MIND-3.14-Windows-x64-setup.exe, Jan 1 2027.
const UNSIGNED = `Current PE checksum   : 00000000
Calculated PE checksum: 00269EDA
Warning: invalid PE checksum
No signature found
Unable to extract existing signature
Failed
`;

test("a valid Astra AI Trusted Signing signature passes", () => {
  const p = parseVerifyOutput(SIGNED_OK);
  assert.equal(p.subject, "CN=Astra AI,O=Astra AI,L=billings,ST=Montana,C=US");
  assert.equal(p.issuer, "CN=Microsoft ID Verified CS AOC CA 04,O=Microsoft Corporation,C=US");
  assert.equal(p.timestamp, "Jan  1 17:19:25 2027 GMT");
  assert.deepEqual(judge(p), { ok: true, reasons: [] });
});

test("an unsigned installer fails", () => {
  const r = judge(parseVerifyOutput(UNSIGNED));
  assert.equal(r.ok, false);
  assert.match(r.reasons.join(), /not signed/);
});

test("a broken chain or tampered file fails even with the right signer", () => {
  const broken = SIGNED_OK.replace("Signature verification: ok", "Signature verification: failed").replace(/^Succeeded$/m, "Failed");
  const r = judge(parseVerifyOutput(broken));
  assert.equal(r.ok, false);
  assert.match(r.reasons.join(), /verification failed/);
});

test("another publisher, a non-Trusted-Signing issuer or a missing timestamp fails", () => {
  const other = judge(parseVerifyOutput(SIGNED_OK.replace("Subject: CN=Astra AI,O=Astra AI", "Subject: CN=Astra AI Labs,O=Someone")));
  assert.equal(other.ok, false);
  assert.match(other.reasons.join(), /expected CN=Astra AI/);
  const issuer = judge(parseVerifyOutput(SIGNED_OK.replace("Issuer : CN=Microsoft ID Verified CS AOC CA 04", "Issuer : CN=Sectigo Public Code Signing CA R36")));
  assert.equal(issuer.ok, false);
  assert.match(issuer.reasons.join(), /Azure Trusted Signing/);
  const nots = judge(parseVerifyOutput(SIGNED_OK.replace(/^\s*Timestamp time:.*$/m, "")));
  assert.equal(nots.ok, false);
  assert.match(nots.reasons.join(), /timestamp/);
});

test("the bundled Microsoft root is the Identity Verification Root CA 2020", () => {
  const pem = readFileSync(MS_ROOT, "utf8");
  assert.match(pem, /^-----BEGIN CERTIFICATE-----/);
  const r = spawnSync("openssl", ["x509", "-noout", "-fingerprint", "-sha1"], { input: pem, encoding: "utf8" });
  if (r.error) return; // no openssl on this host
  assert.match(r.stdout, /F4:00:42:E2:E5:F7:E8:EF:81:89:FE:D1:55:19:AE:CE:42:C3:BF:A2/);
});

test("checkFile runs osslsigncode and reports a missing tool or file plainly", () => {
  const dir = mkdtempSync(join(tmpdir(), "winsig-test-"));
  try {
    assert.match(checkFile(join(dir, "nope.exe")).reasons.join(), /file not found/);
    const exe = join(dir, "a.exe");
    writeFileSync(exe, "MZ");
    assert.match(checkFile(exe, { osslsigncode: join(dir, "no-such-osslsigncode") }).reasons.join(), /cannot run/);
    // fake osslsigncode that prints the real signed output: the whole path passes
    const fake = join(dir, "fake-ossl.sh");
    writeFileSync(join(dir, "out.txt"), SIGNED_OK);
    writeFileSync(fake, `#!/bin/sh\ncat "${join(dir, "out.txt")}"\n`);
    chmodSync(fake, 0o755);
    assert.equal(checkFile(exe, { osslsigncode: fake }).ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("publish-release.sh checks every Windows installer before uploading, with an explicit escape hatch", () => {
  const sh = readFileSync(join(root, "scripts", "publish-release.sh"), "utf8");
  const guard = sh.indexOf("check-win-signature.mjs");
  const upload = sh.indexOf("# ---------------------------------------------------------------- 2. upload");
  assert.ok(guard > 0 && guard < upload, "signature check must run before the upload step");
  assert.match(sh, /--allow-unsigned-windows\)/);
});

// Optional real-file check: WIN_SIG_FIXTURE=/path/to/Daebot-Setup-x.exe npm test
test("real installer passes (WIN_SIG_FIXTURE)", { skip: !process.env.WIN_SIG_FIXTURE || !existsSync(process.env.WIN_SIG_FIXTURE) }, () => {
  const r = checkFile(process.env.WIN_SIG_FIXTURE);
  assert.deepEqual(r.reasons, []);
  assert.equal(r.ok, true);
});
