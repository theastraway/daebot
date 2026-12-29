import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const sign = require("../scripts/win-sign-cmd.cjs");
const { peSignatureState } = sign;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Minimal PE image: MZ header, PE signature, COFF header, optional header magic and the security data directory size. */
function fakePe({ pe32plus = true, securitySize = 0 } = {}) {
  const buf = Buffer.alloc(512);
  buf.write("MZ", 0, "latin1");
  buf.writeUInt32LE(0x80, 0x3c);
  buf.write("PE\0\0", 0x80, "latin1");
  buf.writeUInt16LE(pe32plus ? 0x20b : 0x10b, 0x80 + 24);
  const dirs = 0x80 + 24 + (pe32plus ? 112 : 96);
  buf.writeUInt32LE(securitySize ? 0x1000 : 0, dirs + 4 * 8);
  buf.writeUInt32LE(securitySize, dirs + 4 * 8 + 4);
  return buf;
}

test("peSignatureState tells unsigned, signed and non-PE files apart (PE32 and PE32+)", () => {
  const dir = mkdtempSync(join(tmpdir(), "winsign-"));
  try {
    const cases = {
      "a.exe": [fakePe(), "unsigned"],
      "b.dll": [fakePe({ securitySize: 9000 }), "signed"],
      "c.exe": [fakePe({ pe32plus: false }), "unsigned"],
      "d.dll": [fakePe({ pe32plus: false, securitySize: 40 }), "signed"],
      "pty.node": [Buffer.from([0xcf, 0xfa, 0xed, 0xfe, ...Buffer.alloc(300)]), "not-pe"],
      "tiny.exe": [Buffer.from("MZ"), "not-pe"],
    };
    for (const [name, [bytes, want]] of Object.entries(cases)) {
      writeFileSync(join(dir, name), bytes);
      assert.equal(peSignatureState(join(dir, name)), want, name);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("sign hands only unsigned PE files to DAEBOT_WIN_SIGN_CMD and fails the build when the signer fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "winsign-"));
  const prev = process.env.DAEBOT_WIN_SIGN_CMD;
  try {
    const log = join(dir, "calls.log");
    const ok = join(dir, "ok.sh");
    writeFileSync(ok, `#!/bin/sh\necho "$1" >> "${log}"\n`);
    const bad = join(dir, "bad.sh");
    writeFileSync(bad, "#!/bin/sh\nexit 3\n");
    chmodSync(ok, 0o755); chmodSync(bad, 0o755);
    writeFileSync(join(dir, "app.exe"), fakePe());
    writeFileSync(join(dir, "vendor.dll"), fakePe({ securitySize: 100 }));
    writeFileSync(join(dir, "pty.node"), Buffer.alloc(200));

    delete process.env.DAEBOT_WIN_SIGN_CMD;
    await assert.rejects(sign({ path: join(dir, "app.exe") }), /DAEBOT_WIN_SIGN_CMD/);

    process.env.DAEBOT_WIN_SIGN_CMD = ok;
    for (const f of ["app.exe", "vendor.dll", "pty.node"]) await sign({ path: join(dir, f) });
    assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), [join(dir, "app.exe")]);

    process.env.DAEBOT_WIN_SIGN_CMD = bad;
    await assert.rejects(sign({ path: join(dir, "app.exe") }), /failed \(3\)/);
  } finally {
    if (prev === undefined) delete process.env.DAEBOT_WIN_SIGN_CMD;
    else process.env.DAEBOT_WIN_SIGN_CMD = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

function loadConfig(env) {
  const code = `const c = (await import(${JSON.stringify(join(root, "electron-builder.config.mjs"))})).default;
    console.log(JSON.stringify({ signtoolOptions: c.win.signtoolOptions ?? null, signExts: c.win.signExts ?? null, azure: c.win.azureSignOptions }));`;
  const clean = { ...process.env };
  for (const k of ["DAEBOT_WIN_SIGN", "DAEBOT_WIN_SIGN_CMD"]) delete clean[k];
  return spawnSync(process.execPath, ["--input-type=module", "-e", code, "--", "--win"], { env: { ...clean, ...env }, encoding: "utf8" });
}

test("DAEBOT_WIN_SIGN=jsign wires the custom signer for a Windows build and needs DAEBOT_WIN_SIGN_CMD", () => {
  const missing = loadConfig({ DAEBOT_WIN_SIGN: "jsign" });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /DAEBOT_WIN_SIGN=jsign Windows build is missing: DAEBOT_WIN_SIGN_CMD/);

  const on = loadConfig({ DAEBOT_WIN_SIGN: "jsign", DAEBOT_WIN_SIGN_CMD: "/bin/true" });
  assert.equal(on.status, 0, on.stderr);
  const cfg = JSON.parse(on.stdout);
  assert.deepEqual(cfg.signtoolOptions, { sign: "scripts/win-sign-cmd.cjs", signingHashAlgorithms: ["sha256"] });
  assert.equal(cfg.signtoolOptions.publisherName, undefined);
  assert.deepEqual(cfg.signExts, [".exe", ".dll", ".node"]);
  assert.equal(cfg.azure, null);

  const off = loadConfig({});
  assert.equal(off.status, 0, off.stderr);
  assert.deepEqual(JSON.parse(off.stdout), { signtoolOptions: null, signExts: null, azure: null });
});
