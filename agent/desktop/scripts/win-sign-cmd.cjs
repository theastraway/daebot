// electron-builder custom Windows signer for DAEBOT_WIN_SIGN=jsign (sign on a Mac, no Windows host, no GitHub Actions).
// electron-builder calls this for the app exe, every signExts file, the node-pty and bin files (scripts/sign-pty-win.mjs),
// the NSIS uninstaller and the installer. It hands each file to DAEBOT_WIN_SIGN_CMD <file>, a signer that signs the file in
// place with an RFC3161 timestamp and exits non-zero on failure (on the M5: ~/.claude/scripts/azure-win-sign.sh, jsign +
// Azure Artifact Signing, profile astra-ai-public). No credentials are read here.
// A file that is not a Windows PE (node-pty's build/Release/pty.node is a Mach-O in a Mac cross-build) or that already
// carries a signature (Microsoft's d3dcompiler_47.dll, conpty.dll, OpenConsole.exe) is skipped, so a vendor signature is never replaced.
const { spawnSync } = require("node:child_process");
const { closeSync, openSync, readSync } = require("node:fs");

/** "not-pe" | "signed" | "unsigned", from the PE security data directory (index 4). */
function peSignatureState(file) {
  const fd = openSync(file, "r");
  try {
    const head = Buffer.alloc(64);
    if (readSync(fd, head, 0, 64, 0) < 64 || head.toString("latin1", 0, 2) !== "MZ") return "not-pe";
    const peOffset = head.readUInt32LE(0x3c);
    const pe = Buffer.alloc(24 + 112 + 8 * 5);
    if (readSync(fd, pe, 0, pe.length, peOffset) < pe.length || pe.toString("latin1", 0, 4) !== "PE\0\0") return "not-pe";
    const magic = pe.readUInt16LE(24);
    const dirs = magic === 0x20b ? 24 + 112 : magic === 0x10b ? 24 + 96 : -1;
    if (dirs < 0) return "not-pe";
    return pe.readUInt32LE(dirs + 4 * 8 + 4) > 0 ? "signed" : "unsigned";
  } finally {
    closeSync(fd);
  }
}

async function sign(configuration) {
  const file = configuration.path;
  const state = peSignatureState(file);
  if (state !== "unsigned") {
    console.log(`  win-sign: skip ${file} (${state})`);
    return;
  }
  const cmd = process.env.DAEBOT_WIN_SIGN_CMD;
  if (!cmd) throw new Error("DAEBOT_WIN_SIGN=jsign needs DAEBOT_WIN_SIGN_CMD (a signer: <cmd> <file> signs in place)");
  const r = spawnSync(cmd, [file], { stdio: "inherit" });
  if (r.status !== 0) throw new Error(`DAEBOT_WIN_SIGN_CMD failed (${r.status ?? r.error}) for ${file}`);
}

module.exports = sign;
module.exports.default = sign;
module.exports.peSignatureState = peSignatureState;
