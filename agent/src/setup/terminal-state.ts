// The terminal's own choices: ~/.daebot/terminal.json { v: 1, onboarded, model, home, at }.
// Terminal onboarding runs the first time `daebot` opens chat in a terminal, even when the desktop app already signed this computer in,
// and what it picks (model, where chats live) applies to the terminal only when the desktop app is on this computer: the app (and the
// engineer jobs it runs) keeps its own model. On a computer with no desktop app, setup also writes desktop.json so a later app install adopts it.
// Precedence for the terminal: --model, then the environment, then terminal.json, then the desktop app's setup, then Daebot's default.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { daebotHome } from "../home.ts";
import { envName, envUnset } from "../env-names.ts";

type Env = Record<string, string | undefined>;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,127}$/;

export interface TerminalState { onboarded?: boolean; model?: string; home?: "cloud" | "computer"; /** The account the terminal uses (an id in accounts.json). Absent = the active account. Never changes the desktop app's active account. */ accountId?: string; at?: number }

const path = (env: Env) => join(daebotHome(env), "terminal.json");

export function readTerminalState(env: Env = process.env): TerminalState {
  let j: Record<string, unknown> | undefined;
  try { const x = JSON.parse(readFileSync(path(env), "utf8")); if (x && typeof x === "object" && !Array.isArray(x)) j = x; } catch { /* none yet */ }
  const out: TerminalState = {};
  if (!j) return out;
  if (j.onboarded === true) out.onboarded = true;
  if (typeof j.model === "string" && MODEL_RE.test(j.model.trim())) out.model = j.model.trim();
  if (j.home === "cloud" || j.home === "computer") out.home = j.home;
  if (typeof j.accountId === "string" && /^a_[0-9a-f]{16}$/.test(j.accountId)) out.accountId = j.accountId;
  if (Number.isFinite(j.at)) out.at = Number(j.at);
  return out;
}

/** Merge (null clears model), atomic, 0600. */
export function saveTerminalState(patch: { onboarded?: boolean; model?: string | null; home?: "cloud" | "computer"; accountId?: string | null }, env: Env = process.env, now = Date.now()): TerminalState {
  const next: Record<string, unknown> = { v: 1, ...readTerminalState(env) };
  if (patch.onboarded !== undefined) next.onboarded = patch.onboarded;
  if (patch.model === null) delete next.model; else if (patch.model) next.model = patch.model;
  if (patch.home) next.home = patch.home;
  if (patch.accountId === null) delete next.accountId; else if (patch.accountId) next.accountId = patch.accountId;
  next.at = now;
  const p = path(env);
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, p);
  return readTerminalState(env);
}

/** Where the desktop app installs itself (Mac, Windows per-user and per-machine, Linux deb). */
export function desktopAppPaths(env: Env = process.env, platform = process.platform): string[] {
  const home = env.HOME ?? env.USERPROFILE ?? "";
  if (platform === "darwin") return ["/Applications/Daebot.app", join(home, "Applications", "Daebot.app")];
  if (platform === "win32") return [join(env.LOCALAPPDATA ?? "", "Programs", "Daebot", "Daebot.exe"), join(env.ProgramFiles ?? "C:\\Program Files", "Daebot", "Daebot.exe")];
  return ["/opt/Daebot/daebot", "/usr/bin/daebot-desktop"];
}

/**
 * The Daebot desktop app is on this computer: its app is installed, or its own settings file holds keys only the app writes
 * (terminal setup writes just `setup` there). Terminal choices then stay terminal-only and the app does device sync.
 */
export function desktopAppPresent(env: Env = process.env, exists: (p: string) => boolean = existsSync, platform = process.platform): boolean {
  const forced = (env.DAEBOT_DESKTOP_APP ?? "").trim();
  if (/^(0|no|off|false)$/i.test(forced)) return false; // a terminal-only setup on a computer that also has the app installed (tests, shared machines)
  if (/^(1|yes|on|true)$/i.test(forced)) return true;
  if (desktopAppPaths(env, platform).some((p) => p && exists(p))) return true;
  try {
    const j = JSON.parse(readFileSync(join(daebotHome(env), "desktop.json"), "utf8"));
    return !!j && typeof j === "object" && Object.keys(j).some((k) => k !== "setup");
  } catch { return false; }
}

/** Fills DAEBOT_MODEL / DAEBOT_DEFAULT_HOME from terminal.json where still unset. Returns the names it set. Run before the desktop choice. */
export function applyTerminalState(env: NodeJS.ProcessEnv, s: TerminalState, accounts?: { id: string; key: string; legacy: boolean }[], home?: string): string[] {
  const set: string[] = [];
  const put = (k: string, v: string | undefined) => { if (v && (env[k] ?? "").trim() === "") { env[k] = v; set.push(k); } };
  // The terminal's own account (switched in `daebot config`): its key, MIND billing and its data folder, unless the environment set a key.
  const a = s.accountId && accounts ? accounts.find((x) => x.id === s.accountId) : undefined;
  if (a && (env.MIND_API_KEY ?? "").trim() === "") {
    put("MIND_API_KEY", a.key); put("DAEBOT_BILLING", "mind");
    if (!a.legacy && home) put("DATA_DIR", join(home, "accounts", a.id, "data"));
  }
  if (s.model && envUnset(env, "MODEL")) { env[envName("MODEL")] = s.model; set.push(envName("MODEL")); } // the legacy name counts as set too
  put("DAEBOT_DEFAULT_HOME", s.home);
  return set;
}

/** Plain `daebot` runs onboarding when the terminal has never been set up, or the computer has no sign-in. Never for scripts or hosted. */
export function needsOnboarding(o: { cmd: string; interactive: boolean; hosted: boolean; signedIn: boolean; devSetup: boolean; onboarded: boolean }): boolean {
  if (o.cmd !== "chat" || !o.interactive || o.hosted) return false;
  if (!o.signedIn && !o.devSetup) return true;
  return !o.onboarded && !o.devSetup;
}
