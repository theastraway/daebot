// Compiles the Daebot gateway binary (bun build --compile, web UI embedded) for the platform being packaged and leaves it in
// desktop/build/bin/, where electron-builder picks it up as extraResources.
//   node scripts/stage-bin.mjs mac      -> daebot-darwin-arm64 + daebot-darwin-x64 (both ship in the universal app)
//   node scripts/stage-bin.mjs win      -> daebot-windows-x64.exe + daebot-windows-arm64.exe
//   node scripts/stage-bin.mjs linux    -> daebot-linux-x64
//   node scripts/stage-bin.mjs host     -> just this machine's binary
// The mac build also compiles daebot-calendar (the universal EventKit helper behind Apple Calendar) into the same folder.
// Needs `bun` on PATH (bun.sh). bun cross-compiles every target from any host.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCalendarHelper } from "./build-calendar-helper.mjs";
import { buildHandsHelper } from "./build-hands-helper.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const agent = join(here, "..", "..");
const outdir = join(here, "..", "build", "bin");
const TARGETS = {
  mac: ["bun-darwin-arm64", "bun-darwin-x64"],
  win: ["bun-windows-x64", "bun-windows-arm64"],
  linux: ["bun-linux-x64"],
};

export function targetsFor(platform) {
  if (platform === "host") {
    const os = process.platform === "win32" ? "windows" : process.platform;
    return [`bun-${os}-${process.arch}`];
  }
  return TARGETS[platform];
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const targets = targetsFor(process.argv[2] ?? "host");
  if (!targets) { console.error("usage: stage-bin.mjs mac|win|linux|host"); process.exit(1); }
  rmSync(outdir, { recursive: true, force: true });
  mkdirSync(outdir, { recursive: true });
  for (const t of targets) {
    const r = spawnSync(process.execPath, [join(agent, "scripts", "build-bin.mjs"), "--target", t, "--outdir", outdir], { stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
  const platform = process.argv[2] ?? "host";
  // A mac release without the helper would ship a Calendar button that cannot work: that build fails. A local host build only warns.
  if (platform === "mac" || (platform === "host" && process.platform === "darwin")) {
    try { buildCalendarHelper({ outDir: outdir, required: platform === "mac" }); } catch (e) { console.error(String(e.message || e)); process.exit(1); }
    try { buildHandsHelper({ outDir: outdir, required: platform === "mac" }); } catch (e) { console.error(String(e.message || e)); process.exit(1); }
  }
}
