// Daebot installs MIND for Mac quietly (MIND to-do 2ee1c65f, Dec 9 2026). MIND for Mac does the same for Daebot
// (MINDapp extension-safari/MIND/MIND/DaebotCompanionCore.swift), so installing either one ends with both on the Mac.
//
// Mac only. Runs from `daebot setup` / the terminal's first run (in a detached child, so setup never waits on a 500 MB download) and from
// the desktop app's launch (desktop/src/main.mjs runs the bundled CLI: `daebot mind-companion --json`).
//
// Rules (the same as MIND's side):
//   - Install only when MIND.app is in neither /Applications nor ~/Applications.
//   - Once per Mac: a MIND that was already here on first look is never managed; a MIND we installed and the person removed is never put back.
//   - Never over an existing copy (so never over a newer one): the target is checked again right before the move.
//   - What gets installed is checked first: sha256 from MIND's release registry, codesign --verify --deep --strict, bundle id
//     com.astra.mind.safari, Team ID VJ44THJ238, Gatekeeper (spctl). Anything else is thrown away.
//   - Failures go to ~/.daebot/logs/mind-companion.log only, and wait a day before the next try. Nothing ever blocks Daebot.
//   - Sign-in: MIND for Mac picks up the account Daebot is signed into by itself on its first launch (POST /developer/v1/desktop-session).
// Off switch: DAEBOT_MIND_COMPANION=0. Test overrides: DAEBOT_MIND_APPS_DIR (the only folder looked at and installed into).
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, createWriteStream } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { daebotHome } from "../home.ts";

type Env = Record<string, string | undefined>;

export const MIND_BUNDLE_ID = "com.astra.mind.safari";
export const MIND_TEAM_ID = "VJ44THJ238";
export const MIND_APP_NAME = "MIND.app";
export const REGISTRY_URL = "https://mindapp.onrender.com/developer/v1/mac-releases/latest";
export const DOWNLOAD_PREFIX = "https://download.m-i-n-d.ai/download/";
const RETRY_MS = 24 * 3600 * 1000;

export interface CompanionState { installedAt?: number; skippedAt?: number; lastFailureAt?: number; lastError?: string; noticeShownAt?: number }
export type CompanionStatus = "installed" | "present" | "managed" | "waiting" | "disabled" | "not-mac" | "failed";
export interface CompanionResult { status: CompanionStatus; detail?: string; version?: string }

export const statePath = (env: Env = process.env) => join(daebotHome(env), "mind-companion.json");
export const logPath = (env: Env = process.env) => join(daebotHome(env), "logs", "mind-companion.log");

/** Where MIND.app can be. DAEBOT_MIND_APPS_DIR (tests, the fresh-machine check) replaces both. */
export function appsDirs(env: Env = process.env): string[] {
  const o = (env.DAEBOT_MIND_APPS_DIR ?? "").trim();
  if (o) return [o];
  return ["/Applications", join(env.HOME || homedir(), "Applications")];
}

/** /Applications when this user can write there (the usual admin Mac), else ~/Applications. */
export function installDir(env: Env = process.env, writable: (p: string) => boolean = canWrite): string {
  const dirs = appsDirs(env);
  if (dirs.length === 1) return dirs[0];
  return writable(dirs[0]) ? dirs[0] : dirs[1];
}

function canWrite(dir: string): boolean {
  try { const p = join(dir, `.daebot-write-test-${process.pid}`); writeFileSync(p, ""); rmSync(p); return true; } catch { return false; }
}

export const mindInstalled = (env: Env = process.env, exists: (p: string) => boolean = existsSync) =>
  appsDirs(env).some((d) => exists(join(d, MIND_APP_NAME)));

export function readState(env: Env = process.env): CompanionState {
  try {
    const j = JSON.parse(readFileSync(statePath(env), "utf8"));
    if (!j || typeof j !== "object") return {};
    const out: CompanionState = {};
    for (const k of ["installedAt", "skippedAt", "lastFailureAt", "noticeShownAt"] as const) if (Number.isFinite(j[k])) out[k] = Number(j[k]);
    if (typeof j.lastError === "string") out.lastError = j.lastError.slice(0, 500);
    return out;
  } catch { return {}; }
}

export function writeState(s: CompanionState, env: Env = process.env): void {
  const p = statePath(env);
  mkdirSync(daebotHome(env), { recursive: true, mode: 0o700 });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ v: 1, ...s }, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, p);
}

export function log(message: string, env: Env = process.env, now = new Date()): void {
  try {
    mkdirSync(join(daebotHome(env), "logs"), { recursive: true, mode: 0o700 });
    appendFileSync(logPath(env), `${now.toISOString()} ${message}\n`, { mode: 0o600 });
  } catch { /* logging never throws */ }
}

/** Whether to install now. */
export function shouldInstall(present: boolean, s: CompanionState, now = Date.now()): boolean {
  if (present || s.installedAt || s.skippedAt) return false;
  return !(s.lastFailureAt && now - s.lastFailureAt < RETRY_MS);
}

export interface Release { version: string; build: string; url: string; sha256: string }

/** MIND's release registry answer, accepted only for an official MIND DMG. */
export function parseRelease(j: unknown): Release | undefined {
  if (!j || typeof j !== "object") return undefined;
  const r = j as Record<string, unknown>;
  const url = typeof r.url === "string" ? r.url : "";
  const sha = typeof r.sha256 === "string" ? r.sha256.toLowerCase() : "";
  if (!url.startsWith(DOWNLOAD_PREFIX) || !/\.dmg$/i.test(url) || url.includes("..")) return undefined;
  if ((r.product !== undefined && r.product !== "mind") || !/^[0-9a-f]{64}$/.test(sha)) return undefined;
  return { version: String(r.version ?? ""), build: String(r.build ?? ""), url, sha256: sha };
}

export type Run = (cmd: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
export const run: Run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
    const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0;
    resolve({ code, stdout: String(stdout), stderr: String(stderr) });
  });
});

export async function sha256OfFile(path: string): Promise<string> {
  const h = createHash("sha256");
  await pipeline(createReadStream(path), h);
  return h.digest("hex");
}

export interface VerifyOptions { teamId: string | null; gatekeeper: boolean; run?: Run }

/** Signature, bundle id, team, Gatekeeper. Throws with the reason. */
export async function verifyApp(app: string, o: VerifyOptions): Promise<void> {
  const x = o.run ?? run;
  const sig = await x("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
  if (sig.code !== 0) throw new Error(`signature check failed: ${sig.stderr.trim().slice(0, 200)}`);
  const id = await x("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleIdentifier", join(app, "Contents", "Info.plist")]);
  if (id.stdout.trim() !== MIND_BUNDLE_ID) throw new Error(`unexpected bundle id ${id.stdout.trim() || "(none)"}`);
  if (o.teamId) {
    const d = await x("/usr/bin/codesign", ["-dv", "--verbose=2", app]);
    const team = /TeamIdentifier=(\S+)/.exec(`${d.stdout}\n${d.stderr}`)?.[1];
    if (team !== o.teamId) throw new Error(`unexpected team ${team ?? "(none)"}`);
  }
  if (o.gatekeeper) {
    const g = await x("/usr/sbin/spctl", ["--assess", "--type", "execute", app]);
    if (g.code !== 0) throw new Error(`Gatekeeper refused it: ${g.stderr.trim().slice(0, 200)}`);
  }
}

/** Copies MIND.app out of a mounted volume (or any folder), checks it, and moves it into place. Never over an existing copy. */
export async function installFromVolume(volume: string, o: VerifyOptions & { env?: Env }): Promise<string> {
  const env = o.env ?? process.env;
  const x = o.run ?? run;
  const src = join(volume, MIND_APP_NAME);
  if (!existsSync(src)) throw new Error("MIND.app is not in the download");
  const dir = installDir(env);
  const target = join(dir, MIND_APP_NAME);
  if (existsSync(target)) throw new Error("already installed");
  mkdirSync(dir, { recursive: true });
  const staging = mkdtempSync(join(dir, ".MIND-install-"));
  try {
    const staged = join(staging, MIND_APP_NAME);
    const c = await x("/usr/bin/ditto", [src, staged]);
    if (c.code !== 0) throw new Error(`copy failed: ${c.stderr.trim().slice(0, 200)}`);
    await verifyApp(staged, o);
    if (existsSync(target)) throw new Error("already installed");
    renameSync(staged, target);
    await x("/usr/bin/xattr", ["-dr", "com.apple.quarantine", target]);
    return target;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export async function installFromDmg(dmg: string, o: VerifyOptions & { env?: Env }): Promise<string> {
  const x = o.run ?? run;
  const mount = mkdtempSync(join(tmpdir(), "daebot-mind-mnt-"));
  const a = await x("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount, dmg]);
  if (a.code !== 0) { rmSync(mount, { recursive: true, force: true }); throw new Error(`could not open the download: ${a.stderr.trim().slice(0, 200)}`); }
  try {
    return await installFromVolume(mount, o);
  } finally {
    await x("/usr/bin/hdiutil", ["detach", "-force", mount]);
    try { if (readdirSync(mount).length === 0) rmSync(mount, { recursive: true, force: true }); } catch { /* still busy: the OS cleans tmp */ }
  }
}

async function download(url: string, dest: string, f: typeof fetch): Promise<void> {
  const r = await f(url, { signal: AbortSignal.timeout(30 * 60 * 1000) });
  if (!r.ok || !r.body) throw new Error(`download failed: HTTP ${r.status}`);
  await pipeline(Readable.fromWeb(r.body as never), createWriteStream(dest, { mode: 0o600 }));
}

export interface EnsureOptions { env?: Env; platform?: string; fetch?: typeof fetch; run?: Run; now?: () => number; arch?: string }

/** The whole job. Never throws. */
export async function ensureMindApp(o: EnsureOptions = {}): Promise<CompanionResult> {
  const env = o.env ?? process.env;
  const now = o.now ?? Date.now;
  if ((o.platform ?? process.platform) !== "darwin") return { status: "not-mac" };
  if (["0", "false", "off", "no"].includes((env.DAEBOT_MIND_COMPANION ?? "").trim().toLowerCase())) return { status: "disabled" };
  const state = readState(env);
  const present = mindInstalled(env);
  if (present) {
    if (!state.installedAt && !state.skippedAt) writeState({ ...state, skippedAt: now() }, env);
    return { status: "present" };
  }
  if (!shouldInstall(present, state, now())) return { status: state.installedAt || state.skippedAt ? "managed" : "waiting" };
  const f = o.fetch ?? fetch;
  const work = mkdtempSync(join(tmpdir(), "daebot-mind-"));
  try {
    log("MIND for Mac is missing; installing", env);
    const arch = (o.arch ?? process.arch) === "x64" ? "x86_64" : "arm64";
    const r = await f(`${REGISTRY_URL}?arch=${arch}`, { signal: AbortSignal.timeout(30_000), headers: { accept: "application/json" } });
    if (!r.ok) throw new Error(`release registry HTTP ${r.status}`);
    const rel = parseRelease(await r.json());
    if (!rel) throw new Error("release registry answer was not an official MIND download");
    const dmg = join(work, "MIND.dmg");
    await download(rel.url, dmg, f);
    if ((await sha256OfFile(dmg)) !== rel.sha256) throw new Error("download checksum mismatch");
    const at = await installFromDmg(dmg, { env, run: o.run, teamId: MIND_TEAM_ID, gatekeeper: true });
    writeState({ ...readState(env), installedAt: now(), lastFailureAt: undefined, lastError: undefined }, env);
    log(`installed MIND ${rel.version} (${rel.build}) at ${at}`, env);
    return { status: "installed", version: rel.version };
  } catch (e) {
    const msg = String((e as Error)?.message ?? e).slice(0, 300);
    if (mindInstalled(env)) return { status: "present" }; // someone else (the person, or a second run) put it there meanwhile
    writeState({ ...readState(env), lastFailureAt: now(), lastError: msg }, env);
    log(`MIND install failed: ${msg}`, env);
    return { status: "failed", detail: msg };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** One line for the terminal, once, after a background install finished: "Installed MIND". */
export function takeNotice(env: Env = process.env, now = Date.now()): string | undefined {
  const s = readState(env);
  if (!s.installedAt || s.noticeShownAt) return undefined;
  try { writeState({ ...s, noticeShownAt: now }, env); } catch { return undefined; }
  return "Installed MIND (MIND for Mac, signed in with this Daebot account when you open it).";
}

/** Starts the job in a detached child so the terminal never waits (setup and first chat). */
export async function startInBackground(env: Env = process.env, platform = process.platform): Promise<void> {
  if (platform !== "darwin" || !shouldInstall(mindInstalled(env), readState(env))) return;
  const { spawn } = await import("node:child_process");
  const script = process.argv[1] ?? "";
  // Run from source (node src/cli.ts) or as the compiled binary (the binary is process.execPath).
  const args = /\.(ts|mjs|js)$/.test(script) && existsSync(script) ? [script, "mind-companion"] : ["mind-companion"];
  try {
    const child = spawn(process.execPath, args, { detached: true, stdio: "ignore", env: { ...process.env } });
    child.on("error", (e) => log(`could not start the MIND install: ${String(e?.message ?? e)}`, env));
    child.unref();
  } catch (e) { log(`could not start the MIND install: ${String((e as Error)?.message ?? e)}`, env); }
}
