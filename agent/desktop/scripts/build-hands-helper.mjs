// Builds astra-hands (native/hands), the Mac helper behind Hands, as one universal binary. Same steps as build-calendar-helper.mjs.
//   node scripts/build-hands-helper.mjs [--out DIR]    -> DIR/astra-hands (default build/bin)
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const HANDS_NAME = "astra-hands";
export const HANDS_SRC = join(here, "..", "native", "hands");
const ARCHS = ["arm64", "x86_64"];

export function handsHelperPlan({ srcDir = HANDS_SRC, outDir, tmpDir, files = readdirSync(srcDir).filter((f) => f.endsWith(".swift")).sort() }) {
  const out = join(outDir, HANDS_NAME);
  const slices = ARCHS.map((a) => join(tmpDir, `${HANDS_NAME}-${a}`));
  return {
    out,
    steps: [
      ...ARCHS.map((arch, i) => ["xcrun", ["swiftc", "-O", "-swift-version", "5", "-module-name", "AstraHands", "-target", `${arch}-apple-macos12.0`, "-o", slices[i], ...files.map((f) => join(srcDir, f)),
        "-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", join(srcDir, "Info.plist")]]),
      ["xcrun", ["lipo", "-create", ...slices, "-output", out]],
      ["codesign", ["--force", "--sign", "-", out]], // ad hoc: no keychain. The app build re-signs it.
    ],
  };
}

/** Returns the output path. With required:false a failure is a warning and null, and Hands says it is unavailable in that build. */
export function buildHandsHelper({ outDir = join(here, "..", "build", "bin"), run = spawnSync, platform = process.platform, required = true, log = console.error } = {}) {
  const tmpDir = mkdtempSync(join(tmpdir(), "astra-hands-"));
  try {
    if (platform !== "darwin") throw new Error("astra-hands can only be built on a Mac");
    mkdirSync(outDir, { recursive: true });
    const plan = handsHelperPlan({ outDir, tmpDir });
    for (const [cmd, args] of plan.steps) {
      const r = run(cmd, args, { stdio: ["ignore", "inherit", "inherit"] });
      if (r.error || r.status !== 0) throw new Error(`${cmd} ${args[0]} failed${r.error ? `: ${r.error.message}` : ` (exit ${r.status})`}`);
    }
    return plan.out;
  } catch (e) {
    if (required) throw e;
    log(`warning: Hands helper not built (${e.message})`);
    return null;
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const i = process.argv.indexOf("--out");
  try { console.log(buildHandsHelper(i > 0 ? { outDir: process.argv[i + 1] } : {})); } catch (e) { console.error(String(e.message || e)); process.exit(1); }
}
