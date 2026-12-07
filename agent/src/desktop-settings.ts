// The `daebot` terminal command runs on what the person chose in the desktop app (first-run setup, Settings > Setup and terminal):
// the active MIND account, the model and where new chats live. Nothing has to be exported by hand.
//
//   ~/.daebot/accounts.json  every signed-in account; `active` names the one in use (the desktop overwrites the legacy `mind-key`
//                            mirror on every switch, so the store is read first and the mirror is only a fallback)
//   ~/.daebot/desktop.json   { setup: { model, home } } written by the desktop app
//
// The environment always wins: a variable that is already set is never replaced, so scripts, CI and hosted deploys keep working as before.
// Pure: the reader is injected, nothing is written, a key never reaches a log line.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { daebotHome } from "./home.ts";
import { envName, envOf, envUnset } from "./env-names.ts";

const KEY_RE = /^mind_[A-Za-z0-9_-]{8,200}$/;
const ID_RE = /^a_[0-9a-f]{16}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,127}$/;

export type HomeChoice = "cloud" | "computer";
export interface DesktopChoice {
  /** The active account's key (never printed). */
  key?: string;
  /** Where that key came from: the account store, or the legacy mirror file. */
  keySource?: "accounts" | "mind-key";
  accountName?: string;
  /** DATA_DIR of the active account, when it is not the default directory (a non-legacy account). */
  dataDir?: string;
  model?: string;
  home?: HomeChoice;
  /** A developer setup (OPENROUTER_API_KEY, or openrouterKey/billing in config.json): the app's account, billing and data folder are not injected. */
  devSetup?: boolean;
}

type Read = (path: string) => string;
const realRead: Read = (p) => readFileSync(p, "utf8");

function json(read: Read, path: string): Record<string, unknown> | undefined {
  try {
    const j = JSON.parse(read(path));
    return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>) : undefined;
  } catch { return undefined; }
}

/** What the desktop app chose, read from Daebot's home folder. Missing or torn files read as "nothing chosen". */
export function readDesktopChoice(env: NodeJS.ProcessEnv = process.env, read: Read = realRead): DesktopChoice {
  const home = daebotHome(env);
  const out: DesktopChoice = {};
  const store = json(read, join(home, "accounts.json"));
  const list = Array.isArray(store?.accounts) ? (store!.accounts as Record<string, unknown>[]) : [];
  const valid = list.filter((a) => a && typeof a.key === "string" && KEY_RE.test(a.key.trim()) && typeof a.id === "string" && ID_RE.test(a.id));
  const active = valid.find((a) => a.id === store?.active) ?? valid[0];
  if (active) {
    out.key = String(active.key).trim();
    out.keySource = "accounts";
    if (typeof active.name === "string" && active.name.trim()) out.accountName = active.name.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80);
    // Same rule as the desktop (desktop/src/lib/accounts.mjs dataDirFor): the legacy account keeps the default directory.
    if (active.legacy !== true) out.dataDir = join(home, "accounts", String(active.id), "data");
  } else {
    try {
      const k = read(join(home, "mind-key")).trim();
      if (KEY_RE.test(k)) { out.key = k; out.keySource = "mind-key"; }
    } catch { /* not signed in on this computer */ }
  }
  const conf = json(read, (envOf(env, "CONFIG") ?? "").trim() || join(home, "config.json"));
  if ((env.OPENROUTER_API_KEY ?? "").trim() || (typeof conf?.openrouterKey === "string" && conf.openrouterKey.trim()) || (typeof conf?.billing === "string" && conf.billing.trim())) out.devSetup = true;
  const setup = json(read, join(home, "desktop.json"))?.setup as Record<string, unknown> | undefined;
  if (setup && typeof setup === "object") {
    if (typeof setup.model === "string" && MODEL_RE.test(setup.model.trim())) out.model = setup.model.trim();
    if (setup.home === "computer" || setup.home === "cloud") out.home = setup.home;
  }
  return out;
}

const unset = (env: NodeJS.ProcessEnv, k: string) => (env[k] ?? "").trim() === "";

/**
 * Fills the variables the CLI reads from the desktop's choice, only where they are unset. Returns the names it set (for `daebot status`).
 * A key makes billing go through MIND (DAEBOT_BILLING=mind), exactly like the desktop's own gateway.
 */
export function applyDesktopChoice(env: NodeJS.ProcessEnv, c: DesktopChoice): string[] {
  const set: string[] = [];
  const put = (k: string, v: string | undefined) => { if (v && unset(env, k)) { env[k] = v; set.push(k); } };
  // A key set in the environment is a different account: its data directory is not the desktop's.
  const ownKey = unset(env, "MIND_API_KEY");
  if (!c.devSetup) {
    put("MIND_API_KEY", c.key);
    if (ownKey && c.key) { put("DAEBOT_BILLING", "mind"); put("DATA_DIR", c.dataDir); }
  }
  if (c.model && envUnset(env, "MODEL")) { env[envName("MODEL")] = c.model; set.push(envName("MODEL")); } // the legacy name counts as set too
  put("DAEBOT_DEFAULT_HOME", c.home);
  return set;
}

/** "mind_abcd...wxyz" -> "mind_…wxyz": enough to tell two keys apart, never enough to use one. */
export const maskKey = (k: string | undefined): string => (k && k.length > 9 ? `mind_…${k.slice(-4)}` : k ? "mind_…" : "");
