// What terminal setup writes, in exactly the desktop app's formats, so the app and the `daebot` command share one setup:
//   ~/.daebot/accounts.json  { v:1, active, accounts:[{ id, key, name, legacy, addedAt }], legacyName }  (desktop/src/lib/accounts.mjs)
//   ~/.daebot/mind-key       the active key, mirrored for older readers                                    (desktop/src/lib/credentials.mjs)
//   ~/.daebot/desktop.json   { ...other app keys, setup: { done, model, home, at } }                       (desktop/src/lib/config.mjs saveSetup)
//   <data dir>/local-llm.json { base } only when the chosen local server is not Ollama's default address   (src/provider/local-config.ts)
// Files are 0600 in a 0700 folder and written atomically. A key never reaches a log line.
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { daebotHome } from "../home.ts";

type Env = Record<string, string | undefined>;
export const KEY_RE = /^mind_[A-Za-z0-9_-]{8,200}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,127}$/;
export const MAX_ACCOUNTS = 200; // same as desktop/src/lib/accounts.mjs

export const idForKey = (key: string): string => "a_" + createHash("sha256").update("daebot-desktop-account:" + key.trim()).digest("hex").slice(0, 16);
const cleanName = (n: unknown): string => (typeof n === "string" ? n.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80) : "");

export interface Account { id: string; key: string; name: string; legacy: boolean; addedAt: number }
export interface AccountsFile { v: 1; active: string | null; accounts: Account[]; legacyName: string }

function writeSecret(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  try { chmodSync(tmp, 0o600); } catch { /* not supported on this filesystem */ }
  renameSync(tmp, path);
}

function readJson(path: string): Record<string, unknown> | undefined {
  try { const j = JSON.parse(readFileSync(path, "utf8")); return j && typeof j === "object" && !Array.isArray(j) ? j : undefined; } catch { return undefined; }
}

export function loadAccounts(env: Env = process.env): AccountsFile {
  const raw = readJson(join(daebotHome(env), "accounts.json"));
  const out: AccountsFile = { v: 1, active: null, accounts: [], legacyName: "" };
  if (!raw) return out;
  for (const a of Array.isArray(raw.accounts) ? (raw.accounts as Record<string, unknown>[]) : []) {
    if (!a || typeof a.key !== "string" || !KEY_RE.test(a.key.trim()) || out.accounts.length >= MAX_ACCOUNTS) continue;
    const key = a.key.trim();
    const id = idForKey(key);
    if (out.accounts.some((x) => x.id === id)) continue;
    out.accounts.push({ id, key, name: cleanName(a.name), legacy: a.legacy === true, addedAt: Number(a.addedAt) || 0 });
  }
  out.legacyName = cleanName(raw.legacyName);
  out.active = out.accounts.some((a) => a.id === raw.active) ? (raw.active as string) : out.accounts[0]?.id ?? null;
  return out;
}

export function activeAccount(env: Env = process.env): Account | undefined {
  const d = loadAccounts(env);
  return d.accounts.find((a) => a.id === d.active);
}

/** Same rules as the desktop's AccountStore.add: same key or same username = one account; it becomes the active one. Also mirrors mind-key. */
export function addAccount(o: { key: string; name?: string }, env: Env = process.env, now = Date.now()): Account {
  const k = o.key.trim();
  if (!KEY_RE.test(k)) throw new Error("That does not look like a MIND API key (it starts with mind_).");
  const home = daebotHome(env);
  const d = loadAccounts(env);
  const nm = cleanName(o.name);
  const id = idForKey(k);
  const prev = d.accounts.find((a) => a.id === id) ?? (nm ? d.accounts.find((a) => a.name && a.name.toLowerCase() === nm.toLowerCase()) : undefined);
  const rest = d.accounts.filter((a) => a !== prev);
  if (!prev && rest.length >= MAX_ACCOUNTS) throw new Error(`You can keep up to ${MAX_ACCOUNTS} accounts on this computer. Remove one in the Daebot app first.`);
  // An older single-key sign-in on this computer (mind-key, no account list yet) keeps the default data folder, exactly like the app does.
  let legacyKeyFile = false;
  try { legacyKeyFile = d.accounts.length === 0 && KEY_RE.test(readFileSync(join(home, "mind-key"), "utf8").trim()); } catch { /* none */ }
  const reclaim = !!nm && !!d.legacyName && d.legacyName.toLowerCase() === nm.toLowerCase();
  const acct: Account = { id, key: k, name: nm || prev?.name || "", legacy: legacyKeyFile || reclaim || prev?.legacy === true, addedAt: prev?.addedAt || now };
  const next: AccountsFile = { v: 1, active: id, accounts: [...rest, acct], legacyName: acct.legacy && acct.name ? acct.name : d.legacyName };
  writeSecret(join(home, "accounts.json"), JSON.stringify(next));
  writeSecret(join(home, "mind-key"), `${k}\n`);
  return acct;
}

/** The data folder for an account (desktop dataDirFor): the legacy account keeps ~/.daebot/data, every other one has its own. */
export function dataDirFor(a: Account | undefined, env: Env = process.env): string {
  if (!a || a.legacy) return (env.DATA_DIR ?? "").trim() || join(daebotHome(env), "data");
  return join(daebotHome(env), "accounts", a.id, "data");
}

export interface SetupBlock { done?: boolean; model?: string; home?: "cloud" | "computer"; at?: number }

export function readSetup(env: Env = process.env): SetupBlock {
  const s = readJson(join(daebotHome(env), "desktop.json"))?.setup as Record<string, unknown> | undefined;
  const out: SetupBlock = {};
  if (!s || typeof s !== "object") return out;
  if (s.done === true) out.done = true;
  if (typeof s.model === "string" && MODEL_RE.test(s.model.trim())) out.model = s.model.trim();
  if (s.home === "cloud" || s.home === "computer") out.home = s.home;
  if (Number.isFinite(s.at)) out.at = Number(s.at);
  return out;
}

/** desktop.json's saveSetup: merge (null clears a field), keep every other key the app wrote. */
export function saveSetup(patch: { done?: boolean; model?: string | null; home?: "cloud" | "computer" }, env: Env = process.env, now = Date.now()): SetupBlock {
  const path = join(daebotHome(env), "desktop.json");
  const existing = readJson(path) ?? {};
  const next: Record<string, unknown> = { ...readSetup(env) };
  for (const k of ["done", "model", "home"] as const) {
    if (!(k in patch)) continue;
    if (patch[k] === null) delete next[k]; else next[k] = patch[k];
  }
  next.at = now;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...existing, setup: next }, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, path);
  return readSetup(env);
}

/** Points the local model server at a non-default address (LM Studio, llama.cpp), keeping the rest of local-llm.json. */
export function saveLocalBase(dataDir: string, base: string | undefined, now = Date.now()): void {
  const p = join(dataDir, "local-llm.json");
  const cur = readJson(p) ?? {};
  if (!base && !("base" in cur)) return;
  const next = { ...cur, updatedAt: now } as Record<string, unknown>;
  if (base) next.base = base; else delete next.base;
  writeSecret(p, JSON.stringify(next, null, 2) + "\n");
}

/** True when the computer has a usable sign-in for the terminal (an account, the mind-key mirror, or a developer setup). */
export function hasSignIn(env: Env = process.env): boolean {
  if (activeAccount(env)) return true;
  const home = daebotHome(env);
  try { return KEY_RE.test(readFileSync(join(home, "mind-key"), "utf8").trim()); } catch { return false; }
}
