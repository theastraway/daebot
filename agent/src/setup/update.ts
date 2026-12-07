// The standalone `daebot` command (installed by https://daebot.live/install.sh or install.ps1) updates itself from the CLI manifest on the
// download server. The desktop app's bundled copy never does: the app updates itself, and `daebot update` says so.
//
//   https://download.m-i-n-d.ai/download/daebot/cli/latest.json
//     { "version": "0.3.86", "files": { "darwin-arm64": { "url": ".../cli/0.3.86/daebot-darwin-arm64", "sha256": "<hex>", "size": 123 }, ... } }
//   ~/.daebot/cli-install.json   { v: 1, path, version, installedAt, from }   written by the install scripts and by `daebot update`
//   ~/.daebot/update-check.json  { checkedAt, latest }                       the quiet launch check's cache (one network call a day at most)
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { daebotHome } from "../home.ts";
import { embeddedVersion } from "../embedded.ts";

type Env = Record<string, string | undefined>;
type Fetch = typeof fetch;

export const MANIFEST_URL = "https://download.m-i-n-d.ai/download/daebot/cli/latest.json";
const DAY = 24 * 60 * 60_000;
/** How old the cached "latest version" may get before the launch check refreshes it in the background. */
const CHECK_EVERY = 6 * 60 * 60_000;
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const SHA_RE = /^[0-9a-f]{64}$/;

export interface ManifestFile { url: string; sha256: string; size?: number }
export interface Manifest { version: string; files: Record<string, ManifestFile> }
export interface InstallRecord { v: 1; path: string; version: string; installedAt: number; from: string }

export const manifestUrl = (env: Env = process.env): string => (env.DAEBOT_CLI_MANIFEST ?? "").trim() || MANIFEST_URL;
export const installRecordPath = (env: Env = process.env): string => join(daebotHome(env), "cli-install.json");
const checkCachePath = (env: Env = process.env): string => join(daebotHome(env), "update-check.json");

/** "darwin-arm64", "linux-x64", "windows-x64" ... the manifest key for this computer. */
export function platformKey(platform: string = process.platform, arch: string = process.arch): string {
  const os = platform === "win32" ? "windows" : platform;
  return `${os}-${arch}`;
}

/** -1, 0 or 1. Non-numeric parts count as 0, so a junk version never looks newer. */
export function compareVersions(a: string, b: string): number {
  const pa = String(a).split(".").map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** A clean manifest or an Error: only https URLs on the download host, lowercase hex sha256, a dotted version. */
export function parseManifest(raw: unknown, allowHost = "download.m-i-n-d.ai"): Manifest {
  const j = raw as Record<string, unknown>;
  if (!j || typeof j !== "object" || typeof j.version !== "string" || !VERSION_RE.test(j.version)) throw new Error("The update list is not readable.");
  const files: Record<string, ManifestFile> = {};
  const src = (j.files && typeof j.files === "object" ? j.files : {}) as Record<string, Record<string, unknown>>;
  for (const [k, f] of Object.entries(src)) {
    if (!/^[a-z0-9]+-[a-z0-9]+$/.test(k) || !f || typeof f.url !== "string" || typeof f.sha256 !== "string") continue;
    let u: URL;
    try { u = new URL(f.url); } catch { continue; }
    if (u.protocol !== "https:" || (allowHost && u.hostname !== allowHost)) continue;
    const sha = f.sha256.toLowerCase();
    if (!SHA_RE.test(sha)) continue;
    files[k] = { url: u.toString(), sha256: sha, ...(Number.isFinite(f.size) ? { size: Number(f.size) } : {}) };
  }
  return { version: j.version, files };
}

export async function fetchManifest(o: { env?: Env; fetchImpl?: Fetch; timeoutMs?: number } = {}): Promise<Manifest> {
  const env = o.env ?? process.env;
  const url = manifestUrl(env);
  const r = await (o.fetchImpl ?? fetch)(url, { headers: { accept: "application/json", "cache-control": "no-cache" }, signal: AbortSignal.timeout(o.timeoutMs ?? 15_000) });
  if (!r.ok) throw new Error(`The update server answered ${r.status}.`);
  // A test or self-hosted manifest (DAEBOT_CLI_MANIFEST) may name its own host; the default only trusts the download host.
  return parseManifest(await r.json(), (env.DAEBOT_CLI_MANIFEST ?? "").trim() ? "" : "download.m-i-n-d.ai");
}

export function readInstallRecord(env: Env = process.env): InstallRecord | undefined {
  try {
    const j = JSON.parse(readFileSync(installRecordPath(env), "utf8"));
    if (j && typeof j.path === "string" && j.path) return { v: 1, path: j.path, version: String(j.version ?? ""), installedAt: Number(j.installedAt) || 0, from: String(j.from ?? "") };
  } catch { /* not installed by the script */ }
  return undefined;
}

export function writeInstallRecord(rec: Omit<InstallRecord, "v">, env: Env = process.env): void {
  const p = installRecordPath(env);
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ v: 1, ...rec }, null, 2) + "\n", { mode: 0o644 });
  renameSync(tmp, p);
}

const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };

/** How this running binary was installed. "standalone": by the install script (it may update itself). "app": inside the Daebot app. "source": node/bun on the .ts files. */
export function installKind(o: { execPath?: string; isCompiled?: boolean } = {}): "standalone" | "app" | "source" {
  const exec = o.execPath ?? process.execPath;
  const compiled = o.isCompiled ?? isCompiledBinary();
  if (!compiled) return "source";
  if (/[\\/]Contents[\\/]Resources[\\/]bin[\\/]|[\\/]resources[\\/]bin[\\/]|[\\/]\.daebot[\\/]bin[\\/]daebot-linux-/i.test(exec)) return "app";
  // Installed by the script, or copied by hand: either way it is not part of an app bundle and updates itself in place.
  return "standalone";
}

/** True inside a release binary (scripts/build-bin.mjs bakes the version in; a run from source has none). */
export const isCompiledBinary = (): boolean => !!embeddedVersion();

export interface UpdateResult { status: "updated" | "current" | "app" | "source" | "no-build"; from: string; to?: string; path?: string }

/** `daebot update`: download the newest build for this computer, check its sha256, swap it in place. Throws a plain message on failure. */
export async function selfUpdate(o: { current: string; env?: Env; fetchImpl?: Fetch; execPath?: string; kind?: ReturnType<typeof installKind>; platform?: string; arch?: string; force?: boolean; log?: (s: string) => void }): Promise<UpdateResult> {
  const env = o.env ?? process.env;
  const exec = o.execPath ?? process.execPath;
  const kind = o.kind ?? installKind({ execPath: exec });
  if (kind === "app") return { status: "app", from: o.current };
  if (kind === "source") return { status: "source", from: o.current };
  const m = await fetchManifest({ env, fetchImpl: o.fetchImpl });
  writeCheckCache({ checkedAt: Date.now(), latest: m.version }, env);
  if (!o.force && compareVersions(m.version, o.current) <= 0) return { status: "current", from: o.current, to: m.version };
  const key = platformKey(o.platform, o.arch);
  const f = m.files[key];
  if (!f) return { status: "no-build", from: o.current, to: m.version };
  o.log?.(`Downloading Daebot ${m.version} for ${key}...`);
  const r = await (o.fetchImpl ?? fetch)(f.url, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!r.ok) throw new Error(`The download failed (${r.status}). Try again in a moment.`);
  const buf = Buffer.from(await r.arrayBuffer());
  const sha = createHash("sha256").update(buf).digest("hex");
  if (sha !== f.sha256) throw new Error("The download did not match its checksum, so nothing was changed. Try again in a moment.");
  const target = real(exec);
  const tmp = `${target}.new-${process.pid}`;
  writeFileSync(tmp, buf, { mode: 0o755 });
  try { chmodSync(tmp, 0o755); } catch { /* Windows */ }
  if ((o.platform ?? process.platform) === "win32") {
    // A running .exe cannot be overwritten, but it can be renamed out of the way; the old copy is removed on the next update.
    const old = `${target}.old`;
    try { rmSync(old, { force: true }); } catch { /* still in use from a previous update */ }
    if (existsSync(target)) renameSync(target, old);
  }
  renameSync(tmp, target);
  const rec = readInstallRecord(env);
  writeInstallRecord({ path: rec?.path || target, version: m.version, installedAt: Date.now(), from: "update" }, env);
  return { status: "updated", from: o.current, to: m.version, path: target };
}

function readCheckCache(env: Env): { checkedAt: number; latest: string } | undefined {
  try {
    const j = JSON.parse(readFileSync(checkCachePath(env), "utf8"));
    if (Number.isFinite(j?.checkedAt) && typeof j?.latest === "string" && VERSION_RE.test(j.latest)) return { checkedAt: j.checkedAt, latest: j.latest };
  } catch { /* never checked */ }
  return undefined;
}

function writeCheckCache(v: { checkedAt: number; latest: string }, env: Env): void {
  try {
    const p = checkCachePath(env);
    mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
    writeFileSync(p, JSON.stringify(v) + "\n", { mode: 0o644 });
  } catch { /* a read-only home: the check simply runs again next time */ }
}

/**
 * The quiet launch check: returns a one-line notice when a newer build is known, and refreshes the cache in the background at most once a day.
 * Never throws, never waits on the network. Off with DAEBOT_NO_UPDATE_CHECK=1, and for the app's bundled copy.
 */
export function launchUpdateNotice(o: { current: string; env?: Env; fetchImpl?: Fetch; now?: number; kind?: ReturnType<typeof installKind> }): string | undefined {
  const env = o.env ?? process.env;
  if (/^(1|true)$/i.test(env.DAEBOT_NO_UPDATE_CHECK ?? "")) return undefined;
  const kind = o.kind ?? installKind();
  if (kind !== "standalone") return undefined;
  const now = o.now ?? Date.now();
  const cached = readCheckCache(env);
  if (!cached || now - cached.checkedAt > CHECK_EVERY) {
    fetchManifest({ env, fetchImpl: o.fetchImpl, timeoutMs: 5000 }).then((m) => writeCheckCache({ checkedAt: Date.now(), latest: m.version }, env), () => writeCheckCache({ checkedAt: Date.now(), latest: cached?.latest ?? o.current }, env));
  }
  if (cached && compareVersions(cached.latest, o.current) > 0) return `Daebot ${cached.latest} is available (you have ${o.current}). Run: daebot update`;
  return undefined;
}

/**
 * Auto-update at launch: a standalone `daebot` that already knows (from the cached check) that a newer build exists installs it before chat
 * starts, so nobody is left on an old build with old screens. Returns the path to relaunch, or undefined to carry on with this build.
 * Never throws. Off with DAEBOT_NO_AUTO_UPDATE=1 (or DAEBOT_NO_UPDATE_CHECK=1), for the app's bundled copy, and in the relaunched child.
 */
export async function autoUpdateAtLaunch(o: { current: string; env?: Env; fetchImpl?: Fetch; kind?: ReturnType<typeof installKind>; execPath?: string; platform?: string; arch?: string; log?: (s: string) => void }): Promise<string | undefined> {
  const env = o.env ?? process.env;
  if (/^(1|true)$/i.test(env.DAEBOT_NO_AUTO_UPDATE ?? "") || /^(1|true)$/i.test(env.DAEBOT_NO_UPDATE_CHECK ?? "") || env.DAEBOT_JUST_UPDATED === "1") return undefined;
  const kind = o.kind ?? installKind({ execPath: o.execPath });
  if (kind !== "standalone") return undefined;
  const cached = readCheckCache(env);
  if (!cached || compareVersions(cached.latest, o.current) <= 0) return undefined;
  try {
    o.log?.(`Updating Daebot ${o.current} -> ${cached.latest}...`);
    const r = await selfUpdate({ current: o.current, env, fetchImpl: o.fetchImpl, execPath: o.execPath, kind, platform: o.platform, arch: o.arch });
    return r.status === "updated" ? r.path : undefined;
  } catch (e) {
    o.log?.(`Could not update now (${(e as Error).message}). Starting ${o.current}; run daebot update later.`);
    return undefined;
  }
}
