// Sign node-pty's Windows binaries after pack. asar is false, so electron-builder's default walk
// does not see files nested under resources/app. signIf is the same hook the Azure Artifact Signing
// config uses: when that branch adds win.azureSignOptions, signIf prefers it. This file does not
// read those env vars and does nothing unless DAEBOT_WIN_SIGN=azure or jsign. It also signs resources/elevate.exe and the
// bundled daebot CLI (resources/bin/daebot-windows-<arch>.exe), which electron-builder's own walk skips.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PTY_WIN_SIGN_REL } from "../src/lib/pty-pack.mjs";

export async function signPtyWindows(context) {
  if (!["azure", "jsign"].includes(process.env.DAEBOT_WIN_SIGN)) return;
  if (!context || context.electronPlatformName !== "win32") return;
  if (typeof context.packager?.signIf !== "function") return;
  const roots = [
    join(context.appOutDir, "resources", "app", "node_modules", "node-pty"),
    join(context.appOutDir, "resources", "app.asar.unpacked", "node_modules", "node-pty"),
  ];
  const resources = join(context.appOutDir, "resources");
  const bin = join(resources, "bin");
  const extras = [join(resources, "elevate.exe")];
  if (existsSync(bin)) for (const name of readdirSync(bin)) if (/^daebot-windows-.*\.exe$/.test(name)) extras.push(join(bin, name));
  for (const file of extras) if (existsSync(file)) await context.packager.signIf(file);
  for (const root of roots) {
    for (const rel of PTY_WIN_SIGN_REL) {
      const file = join(root, rel);
      if (!existsSync(file)) continue;
      await context.packager.signIf(file);
    }
  }
}
