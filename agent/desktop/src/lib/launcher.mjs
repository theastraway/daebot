// Builds the spawn plan for the gateway child. This is the ONE place that decides how the gateway runs:
//   1. the per-platform bun-compiled `daebot` binary bundled in the app's resources (packaged builds), else
//   2. a system `node` running child-entry.mjs against the agent source (development), else
//   3. Electron's own Node (ELECTRON_RUN_AS_NODE) running the same entry.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { envForKernelMode } from "./kernel.mjs";
import { envOf } from "./env-names.mjs";

const NODE_CANDIDATES = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"];

/** Locate a system `node` >= 22.18 is the caller's concern; here we only find an executable. */
export function findNode({ env = process.env, exists = existsSync, platform = process.platform } = {}) {
  const pinned = envOf(env, "NODE");
  if (pinned && exists(pinned)) return pinned;
  const exe = platform === "win32" ? "node.exe" : "node";
  for (const dir of (env.PATH || "").split(delimiter).filter(Boolean)) {
    const p = join(dir, exe);
    if (exists(p)) return p;
  }
  for (const p of NODE_CANDIDATES) if (exists(p)) return p;
  return null;
}

/** File name of the bundled binary for a platform/arch, matching agent/scripts/build-bin.mjs (daebot-<os>-<arch>[.exe]). */
export function binaryName(platform = process.platform, arch = process.arch) {
  const os = platform === "win32" ? "windows" : platform;
  return `daebot-${os}-${arch}${platform === "win32" ? ".exe" : ""}`;
}

/** The bundled binary under <resources>/bin, or null (development runs, or a build without it). */
export function findBundledBinary({ resourcesPath, platform = process.platform, arch = process.arch, exists = existsSync } = {}) {
  if (!resourcesPath) return null;
  const p = join(resourcesPath, "bin", binaryName(platform, arch));
  return exists(p) ? p : null;
}

/**
 * @param {object} o
 * @param {string} o.agentRoot  directory holding src/ (the agent core) and web/ (used by the node path)
 * @param {string} o.entry      absolute path of child-entry.mjs (used by the node path)
 * @param {string} o.kernelMode enforced | shadow | off
 * @param {string|null} [o.binaryPath] bundled bun binary; when set it wins over node
 * @param {string|null} o.nodePath system node, or null to fall back to ELECTRON_RUN_AS_NODE with `electronPath`
 * @param {string} o.electronPath process.execPath of Electron
 * @param {Record<string,string|undefined>} o.baseEnv
 * @param {string} [o.mindKey] MIND API key for DAEBOT_BILLING=mind; goes into the child's env only
 * @param {string} [o.dataDir] DATA_DIR for this account's sessions/bots/permissions (absent = the default directory)
 * @param {string} [o.model] default model chosen in setup (DAEBOT_MODEL)
 * @param {"cloud"|"computer"} [o.defaultHome] where new chats live, chosen in setup (DAEBOT_DEFAULT_HOME)
 * @param {boolean} [o.fake] use the scripted fake runtime (smoke test only; node path)
 * @param {string} [o.devicesShotsPane] smoke-only: which device pane the fake gateway should seed (ignored unless fake)
 * @param {string} [o.tokenPath] override token file (smoke test only; node path)
 * @param {number} [o.ptyPort] smoke-only: loopback port of the desktop PTY host (ignored unless fake)
 * @param {string} [o.home] working directory for the binary (the user's home by default)
 */
export function buildSpawnPlan(o) {
  // DAEBOT_DESKTOP_PID: this (Electron main) process owns the Daebot window; the computer tool minimizes it before it looks or clicks.
  const env = { ...o.baseEnv, ...envForKernelMode(o.kernelMode), DAEBOT_AGENT_ROOT: o.agentRoot, DAEBOT_PARENT_PIPE: "1", DAEBOT_DESKTOP_PID: String(o.desktopPid ?? process.pid) };
  if (o.mindKey) { env.DAEBOT_BILLING = "mind"; env.MIND_API_KEY = o.mindKey; }
  if (o.dataDir) env.DATA_DIR = o.dataDir;
  // First-run setup's choices (desktop.json setup): the default model and where new chats live. An explicit value in the environment still wins.
  if (o.model && !envOf(env, "MODEL")) env.DAEBOT_MODEL = o.model;
  if (o.defaultHome && !env.DAEBOT_DEFAULT_HOME) env.DAEBOT_DEFAULT_HOME = o.defaultHome;
  // Match daebot.live: Bots (Sessions | Bots toggle, bot_talk) is on in the app. An explicit value in the environment still wins.
  if (env.DAEBOT_BOTS_ENABLED === undefined) env.DAEBOT_BOTS_ENABLED = "1";
  if (o.fake) env.DAEBOT_DESKTOP_FAKE = "1";
  // The shots seed stays off unless this is the fake smoke gateway.
  if (o.devicesShotsPane && o.fake) {
    env.DAEBOT_DEVICES_SHOTS_PANE = String(o.devicesShotsPane);
    // The fixture phone exists only for the ios-sim shot. needs-mac must see the real Linux gateway.
    if (o.devicesShotsPane === "ios-sim") {
      if (env.DAEBOT_IOS_SIM_SHOT_MODE === "needs-mac") {
        delete env.DAEBOT_SIMULATOR_FAKE;
        delete env.DAEBOT_DEV_SHOTS;
      } else {
        env.DAEBOT_SIMULATOR_FAKE = "1";
        env.DAEBOT_DEV_SHOTS = "1";
      }
    }
  }
  if (o.fake && o.ptyPort) env.DAEBOT_PTY_PORT = String(o.ptyPort);
  if (o.tokenPath) env.DAEBOT_DESKTOP_TOKEN_PATH = o.tokenPath;
  let plan;
  if (o.binaryPath && !o.fake) {
    // The compiled binary serves its own embedded web UI; `--port 0` picks a free loopback port and the ready line carries it.
    plan = { command: o.binaryPath, args: ["serve", "--port", "0", "--host", "127.0.0.1"], cwd: o.home ?? homedir() };
  } else {
    let command = o.nodePath;
    if (!command) {
      command = o.electronPath; // Electron's bundled Node (>= 22.18 on Electron 43) runs the entry; no Dock icon.
      env.ELECTRON_RUN_AS_NODE = "1";
    }
    plan = { command, args: [o.entry], cwd: o.agentRoot };
  }
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  return { ...plan, env };
}
