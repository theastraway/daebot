// Nightly release of one hosted web app ("CC" below), replacing an n8n workflow. Which app it is lives in the server's settings, never
// in this public repo: DAEBOT_CC_RELEASE_TARGETS (see DEPLOY.md).
//
// Rule (Nov 16 2026): production updates only between 2 AM and 6 AM Eastern, and tell anyone logged in to save their
// work first. CC's DEPLOY_WINDOW.md documents the setup: Vercel builds production from the `release` branch, Render
// has auto-deploy off for the API, and this job moves `release` and deploys that exact commit.
//
// Every night at 3:15 AM America/New_York (DAEBOT_CC_RELEASE_SCHEDULE):
//   1. read the main head and compare release...main; nothing new, stop. release not an ancestor of main, refuse (and alert).
//   2. turn the save-your-work notice on (POST /api/internal/maintenance, X-Internal-Key), 3. wait 10 minutes,
//   4. move release to the main SHA (PATCH the ref, force: false, after checking again that it is a fast-forward),
//   5. deploy that commit on Render, 6. poll Render until live or failed (25 minutes),
//   7. wait for the web app to serve the new build (the Vercel API when VERCEL_TOKEN is set, else the production page itself),
//   8. turn the notice off, ALWAYS (finally), 9. on any failure, email an alert (MIND mail with this server's MIND key, to
//      DAEBOT_CC_RELEASE_ALERT_TO) and log it loudly.
//
// DAEBOT_CC_RELEASE_MODE: off (default: nothing runs, no timer), dry_run (step 1 and the step 7 checks, read-only; logs what it WOULD
// write), live (only when set explicitly). DAEBOT_CC_RELEASE_TARGET: production (default) or staging.
// A lock file stops two runs at once; the schedule slot is claimed on disk before a run, so a restart cannot fire it twice; a re-run
// after a half-finished night picks up where it stopped (release already moved, a Render deploy of that commit already live or building).
// Secrets are read from the environment, sent only as request headers, and scrubbed from every log line and alert.

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { envOf } from "../env-names.ts";
import { nextRun, parseTiming, validTz, wallOf } from "../routines/clock.ts";

export type Mode = "off" | "dry_run" | "live";
type Env = Record<string, string | undefined>;

export interface Target {
  name: string;
  /** GitHub owner/name. */
  repo: string;
  /** The branch with the new work (main). */
  sourceBranch: string;
  /** The branch this job moves (release: Vercel production builds from it). */
  releaseBranch: string;
  /** The CC API (maintenance notice, /api/system/maintenance). */
  apiUrl: string;
  /** The CC web app whose build the frontend check watches. Empty: no frontend check. */
  webUrl: string;
  renderServiceId: string;
  vercelProjectId?: string;
  vercelTeamId?: string;
  /** Production keeps to the 2-6 AM Eastern window even on a manual run. */
  enforceWindow: boolean;
}

/** What is the same for every install. The app itself (repo, URLs, service ids) comes from DAEBOT_CC_RELEASE_TARGETS. */
const TARGET_DEFAULTS: Record<"production" | "staging", Target> = {
  production: { name: "production", repo: "", sourceBranch: "main", releaseBranch: "release", apiUrl: "", webUrl: "", renderServiceId: "", enforceWindow: true },
  // Never `release` here: that would ship the production frontend. No webUrl: the frontend check is off.
  staging: { name: "staging", repo: "", sourceBranch: "main", releaseBranch: "staging", apiUrl: "", webUrl: "", renderServiceId: "", enforceWindow: false },
};
const TARGET_KEYS = ["repo", "sourceBranch", "releaseBranch", "apiUrl", "webUrl", "renderServiceId", "vercelProjectId", "vercelTeamId"] as const;

/** Both targets, from the DAEBOT_CC_RELEASE_TARGETS JSON: {"production": {...}, "staging": {...}}. The window rule is not settable. */
function readTargets(raw: string | undefined, errors: string[]): Record<"production" | "staging", Target> {
  const out = { production: { ...TARGET_DEFAULTS.production }, staging: { ...TARGET_DEFAULTS.staging } };
  if (raw === undefined) return out;
  let j: any;
  try { j = JSON.parse(raw); } catch { errors.push("DAEBOT_CC_RELEASE_TARGETS is not valid JSON"); return out; }
  for (const name of ["production", "staging"] as const)
    for (const k of TARGET_KEYS) {
      const v = j?.[name]?.[k];
      if (typeof v === "string" && v.trim()) out[name][k] = v.trim();
    }
  return out;
}

export interface CcReleaseConfig {
  mode: Mode;
  target: Target;
  schedule: string;
  tz: string;
  githubToken?: string;
  renderApiKey?: string;
  internalKey?: string;
  vercelToken?: string;
  /** Who gets the failure email. Unset: the alert is only logged. */
  alertTo?: string;
  noticeWaitMs: number;
  noticeMinutes: number;
  renderTimeoutMs: number;
  frontendTimeoutMs: number;
  pollMs: number;
  /** Problems with the settings (bad mode, unknown target, staging pointed at release): the job does not run while there are any. */
  errors: string[];
}

const MIN = 60_000;
const s = (env: Env, name: string): string | undefined => { const v = envOf(env, name)?.trim(); return v ? v : undefined; };
const num = (env: Env, name: string, dflt: number, lo: number, hi: number): number => {
  const raw = s(env, name);
  const v = Number(raw);
  return raw !== undefined && Number.isFinite(v) && v >= lo && v <= hi ? v : dflt;
};
const trimSlash = (u: string): string => u.replace(/\/+$/, "");

/** Every setting, from DAEBOT_CC_RELEASE_* (secrets: DAEBOT_CC_RELEASE_GITHUB_TOKEN, DAEBOT_CC_RELEASE_RENDER_API_KEY, DAEBOT_CC_INTERNAL_PROVISION_KEY, VERCEL_TOKEN). */
export function loadCcReleaseConfig(env: Env = process.env): CcReleaseConfig {
  const errors: string[] = [];
  const rawMode = (s(env, "CC_RELEASE_MODE") ?? "off").toLowerCase().replace("-", "_");
  let mode: Mode = "off";
  if (rawMode === "off" || rawMode === "dry_run" || rawMode === "live") mode = rawMode;
  else errors.push(`DAEBOT_CC_RELEASE_MODE "${rawMode.slice(0, 20)}" is not off, dry_run or live`);
  const rawTarget = (s(env, "CC_RELEASE_TARGET") ?? "production").toLowerCase();
  const rawTargets = s(env, "CC_RELEASE_TARGETS");
  const TARGETS = readTargets(rawTargets, errors);
  const base = rawTarget === "production" || rawTarget === "staging" ? TARGETS[rawTarget] : undefined;
  if (!base) errors.push(`DAEBOT_CC_RELEASE_TARGET "${rawTarget.slice(0, 20)}" is not production or staging`);
  const t: Target = { ...(base ?? TARGETS.production) };
  const over = (k: keyof Target, name: string): void => { const v = s(env, name); if (v !== undefined) (t as unknown as Record<string, unknown>)[k] = v; };
  over("repo", "CC_RELEASE_REPO");
  over("sourceBranch", "CC_RELEASE_SOURCE_BRANCH");
  over("releaseBranch", "CC_RELEASE_BRANCH");
  over("apiUrl", "CC_RELEASE_API_URL");
  over("webUrl", "CC_RELEASE_WEB_URL");
  over("renderServiceId", "CC_RELEASE_RENDER_SERVICE_ID");
  over("vercelProjectId", "CC_RELEASE_VERCEL_PROJECT_ID");
  over("vercelTeamId", "CC_RELEASE_VERCEL_TEAM_ID");
  t.apiUrl = trimSlash(t.apiUrl); t.webUrl = trimSlash(t.webUrl);
  // Off and never set up is a normal install, not a problem. Anything else must name the app in full.
  const setUp = mode !== "off" || rawTargets !== undefined;
  if (setUp && !t.apiUrl) errors.push("no API URL: set DAEBOT_CC_RELEASE_TARGETS");
  // Staging is only safe when it can be compared with production.
  if (setUp && t.name !== "production" && !(TARGETS.production.repo && TARGETS.production.renderServiceId))
    errors.push("DAEBOT_CC_RELEASE_TARGETS must describe production too, so a staging run can be checked against it");
  if (t.name !== "production" && t.releaseBranch === TARGETS.production.releaseBranch && t.repo && t.repo.toLowerCase() === TARGETS.production.repo.toLowerCase())
    errors.push(`target ${t.name} would move ${t.repo}@${t.releaseBranch}, which is what production Vercel builds; set DAEBOT_CC_RELEASE_BRANCH to a test branch`);
  if (t.name !== "production" && t.renderServiceId && t.renderServiceId === TARGETS.production.renderServiceId) errors.push(`target ${t.name} points at the production Render service`);
  if (t.sourceBranch === t.releaseBranch) errors.push("source and release branch are the same");
  if (setUp && !/^[\w.-]+\/[\w.-]+$/.test(t.repo)) errors.push(`DAEBOT_CC_RELEASE_REPO "${t.repo.slice(0, 60)}" is not owner/name`);
  for (const b of [t.sourceBranch, t.releaseBranch]) if (!/^[\w./-]+$/.test(b) || b.includes("..")) errors.push(`branch "${b.slice(0, 60)}" is not a plain branch name`);
  if (setUp && !/^srv-[a-z0-9]+$/.test(t.renderServiceId)) errors.push(`Render service id "${t.renderServiceId.slice(0, 40)}" is not srv-...`);
  for (const [k, u] of [["api", t.apiUrl], ["web", t.webUrl]] as const) if (u && !/^https:\/\/[^\s/]+/.test(u)) errors.push(`${k} URL must be https`);
  const schedule = s(env, "CC_RELEASE_SCHEDULE") ?? "15 3 * * *";
  try { parseTiming(schedule); } catch (e) { errors.push(`DAEBOT_CC_RELEASE_SCHEDULE: ${(e as Error).message}`); }
  const tz = s(env, "CC_RELEASE_TZ") ?? "America/New_York";
  if (!validTz(tz)) errors.push(`DAEBOT_CC_RELEASE_TZ "${String(tz).slice(0, 40)}" is not a time zone`);
  return {
    mode, target: t, schedule, tz,
    githubToken: s(env, "CC_RELEASE_GITHUB_TOKEN"),
    renderApiKey: s(env, "CC_RELEASE_RENDER_API_KEY"),
    internalKey: s(env, "CC_INTERNAL_PROVISION_KEY"),
    vercelToken: (env.VERCEL_TOKEN ?? "").trim() || undefined,
    alertTo: s(env, "CC_RELEASE_ALERT_TO"),
    noticeWaitMs: num(env, "CC_RELEASE_NOTICE_WAIT_MINUTES", 10, 0, 60) * MIN,
    noticeMinutes: 75,
    renderTimeoutMs: num(env, "CC_RELEASE_RENDER_TIMEOUT_MINUTES", 25, 1, 120) * MIN,
    frontendTimeoutMs: num(env, "CC_RELEASE_FRONTEND_TIMEOUT_MINUTES", 30, 1, 120) * MIN,
    pollMs: num(env, "CC_RELEASE_POLL_SECONDS", 60, 5, 600) * 1000,
    errors,
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Running one night.

export interface CcReleaseDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  log: (line: string) => void;
  /** Sends the failure alert email. The job has already logged it loudly; a throw here is logged and swallowed. */
  alert: (to: string, subject: string, body: string) => Promise<void>;
  /** Where the lock file lives. */
  stateDir: string;
  /** Manual runs: allow a live production run outside 2-6 AM Eastern. */
  ignoreWindow?: boolean;
}

export type Outcome = "off" | "config_error" | "locked" | "outside_window" | "nothing" | "refused" | "would_release" | "released" | "failed";
export interface RunResult {
  outcome: Outcome;
  detail: string;
  mode: Mode;
  target: string;
  targetSha?: string;
  previousSha?: string;
  /** live: the notice was turned on and then off (or the off call failed: noticeOffOk false). */
  noticeOn?: boolean;
  noticeOffOk?: boolean;
  /** Every write the job made (live) or would have made (dry_run): "POST <url>" lines, no secrets. */
  writes: string[];
}

interface Resp { status: number; ok: boolean; json: any; text: string; headers: Headers }

const RENDER_FAILED = new Set(["build_failed", "update_failed", "canceled", "deactivated", "pre_deploy_failed"]);
const RENDER_IN_PROGRESS = new Set(["created", "queued", "build_in_progress", "update_in_progress", "pre_deploy_in_progress"]);
const LOCK_STALE_MS = 3 * 60 * MIN;
const short = (sha?: string): string => (sha ?? "").slice(0, 7);

class StepError extends Error {}

/** Removes every configured secret, and anything shaped like a GitHub, Render or MIND key, from a line. */
export function scrubSecrets(cfg: Pick<CcReleaseConfig, "githubToken" | "renderApiKey" | "internalKey" | "vercelToken">, line: string): string {
  let out = line;
  for (const k of [cfg.githubToken, cfg.renderApiKey, cfg.internalKey, cfg.vercelToken]) if (k && k.length >= 4) out = out.split(k).join("[secret]");
  return out.replace(/\b(gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|rnd_[A-Za-z0-9]{16,}|mind_[A-Za-z0-9]{12,})\b/g, "[secret]");
}

/** True when a live run may write now: inside 2-6 AM Eastern, or a target without the window, or a manual override. */
function windowOpen(t: Target, now: number, ignore?: boolean): boolean {
  if (!t.enforceWindow || ignore) return true;
  const h = wallOf(now, "America/New_York").h;
  return h >= 2 && h < 6;
}

export async function runCcRelease(cfg: CcReleaseConfig, deps: CcReleaseDeps): Promise<RunResult> {
  const t = cfg.target;
  const writes: string[] = [];
  const result = (outcome: Outcome, detail: string, extra: Partial<RunResult> = {}): RunResult => ({ outcome, detail, mode: cfg.mode, target: t.name, writes, ...extra });
  const scrub = (line: string): string => scrubSecrets(cfg, line);
  const log = (line: string): void => deps.log(scrub(`[cc-release] ${cfg.mode} ${t.name}: ${line}`));
  const alert = async (subject: string, body: string): Promise<void> => {
    const subj = scrub(`CC nightly release (${t.name}): ${subject}`);
    const text = scrub(body);
    deps.log(`[cc-release] !!!!!!!! ALERT !!!!!!!! ${subj}\n${text}`);
    if (!cfg.alertTo) { log("DAEBOT_CC_RELEASE_ALERT_TO is not set; the alert above is the only record"); return; }
    try { await deps.alert(cfg.alertTo, subj, text); log("alert email sent"); }
    catch (e) { log(`ALERT EMAIL FAILED (${scrub(String((e as Error)?.message ?? e)).slice(0, 200)}); the alert above is the only record`); }
  };

  if (cfg.errors.length) {
    log(`settings problem, not running: ${cfg.errors.join("; ")}`);
    if (cfg.mode === "live") await alert("not run: settings problem", cfg.errors.join("\n"));
    return result("config_error", cfg.errors.join("; "));
  }
  if (cfg.mode === "off") { log("mode off, nothing to do"); return result("off", "mode off"); }

  // ---- lock
  let lock: ReturnType<typeof acquireLock>;
  try { lock = acquireLock(deps.stateDir, deps.now(), (l) => log(l)); }
  catch (e) {
    const d = `could not take the lock in ${deps.stateDir}: ${scrub(String((e as Error)?.message ?? e)).slice(0, 200)}`;
    log(d);
    if (cfg.mode === "live") await alert("not run: lock unavailable", d);
    return result("failed", d);
  }
  if (!lock) { log("another run holds the lock, not starting a second one"); return result("locked", "another run is in progress"); }
  try {
    if (cfg.mode === "live" && !windowOpen(t, deps.now(), deps.ignoreWindow)) {
      log(`it is ${wallOf(deps.now(), "America/New_York").h}:xx in New York, outside the 2-6 AM window; not releasing`);
      return result("outside_window", "outside 2-6 AM Eastern");
    }
    const missing: string[] = [];
    if (!cfg.githubToken) missing.push("DAEBOT_CC_RELEASE_GITHUB_TOKEN");
    if (cfg.mode === "live" && !cfg.renderApiKey) missing.push("DAEBOT_CC_RELEASE_RENDER_API_KEY");
    if (cfg.mode === "live" && !cfg.internalKey) missing.push("DAEBOT_CC_INTERNAL_PROVISION_KEY");
    if (missing.length) {
      log(`missing ${missing.join(", ")}; not running`);
      if (cfg.mode === "live") await alert("not run: missing settings", `Missing: ${missing.join(", ")}`);
      return result("failed", `missing ${missing.join(", ")}`);
    }

    const http = async (method: string, url: string, headers: Record<string, string>, body?: unknown, timeoutMs = 60_000): Promise<Resp> => {
      const init: RequestInit = { method, headers: { ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, signal: AbortSignal.timeout(timeoutMs) };
      if (body !== undefined) init.body = JSON.stringify(body);
      let res: Response;
      try { res = await deps.fetch(url, init); }
      catch (e) { log(`${method} ${url} -> network error ${scrub(String((e as Error)?.message ?? e)).slice(0, 120)}`); return { status: 0, ok: false, json: undefined, text: "", headers: new Headers() }; }
      const text = await res.text().catch(() => "");
      let json: any;
      try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
      log(`${method} ${url} -> ${res.status}`);
      return { status: res.status, ok: res.ok, json, text, headers: res.headers };
    };
    const why = (r: Resp): string => r.status === 0 ? "network error" : `HTTP ${r.status}${r.json?.message ? ` ${String(r.json.message).slice(0, 160)}` : ""}`;
    const gh = { Accept: "application/vnd.github+json", "User-Agent": "astra-cc-nightly", "X-GitHub-Api-Version": "2022-11-28", Authorization: `Bearer ${cfg.githubToken}` };
    const ghApi = `https://api.github.com/repos/${t.repo}`;
    const render = { Accept: "application/json", Authorization: `Bearer ${cfg.renderApiKey ?? ""}` };
    const renderApi = `https://api.render.com/v1/services/${t.renderServiceId}`;
    const internal = { "X-Internal-Key": cfg.internalKey ?? "" };
    const compare = (base: string, head: string): Promise<Resp> => http("GET", `${ghApi}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`, gh);

    // ---- step 1: what is there to release?
    log(`step 1: read ${t.sourceBranch} head and compare ${t.releaseBranch}...${t.sourceBranch} on ${t.repo}`);
    const head = await http("GET", `${ghApi}/branches/${encodeURIComponent(t.sourceBranch)}`, gh);
    const targetSha: string | undefined = head.json?.commit?.sha;
    if (!head.ok || !targetSha) {
      const d = `could not read ${t.sourceBranch} head (${why(head)})`;
      log(d);
      if (cfg.mode === "live") await alert("failed before starting", d);
      return result("failed", d);
    }
    const cmp = await compare(t.releaseBranch, targetSha);
    if (!cmp.ok || !cmp.json) {
      const d = `could not compare ${t.releaseBranch}...${short(targetSha)} (${why(cmp)})`;
      log(d);
      if (cfg.mode === "live") await alert("failed before starting", d);
      return result("failed", d, { targetSha });
    }
    const ahead = Number(cmp.json.ahead_by ?? 0), behind = Number(cmp.json.behind_by ?? 0);
    const previousSha: string | undefined = cmp.json.base_commit?.sha;
    const titles: string[] = (cmp.json.commits ?? []).map((c: any) => String(c?.commit?.message ?? "").split("\n")[0]).slice(-40);
    log(`${t.sourceBranch} ${short(targetSha)}, ${t.releaseBranch} ${short(previousSha)}: ahead ${ahead}, behind ${behind}`);
    // release already equals main. Usually nothing to do, but a night cut off between the ref move and the Render deploy (a restart)
    // also looks like this: compare the commit Render serves with the release head before stopping.
    let resume = false;
    if (ahead === 0 && behind === 0) {
      if (!cfg.renderApiKey) { log("nothing to release (no Render key, so the backend commit was not checked); stopping"); return result("nothing", "nothing new", { targetSha, previousSha }); }
      const list = await http("GET", `${renderApi}/deploys?limit=10`, render);
      const deploys: any[] = (Array.isArray(list.json) ? list.json : []).map((x: any) => x?.deploy ?? x);
      if (!list.ok) {
        const d = `${t.releaseBranch} equals ${t.sourceBranch} but Render's deploys are unreadable (${why(list)}); cannot tell whether the backend is on ${short(targetSha)}`;
        log(d);
        if (cfg.mode === "live") await alert("could not check the backend", d);
        return result("failed", d, { targetSha, previousSha });
      }
      const liveDeploy = deploys.find((d) => d?.status === "live");
      const liveSha: string = String(liveDeploy?.commit?.id ?? "");
      const building = deploys.find((d) => d?.commit?.id === targetSha && RENDER_IN_PROGRESS.has(d.status));
      if (liveSha === targetSha) { log(`nothing to release; Render is live on ${short(targetSha)} too; stopping`); return result("nothing", "nothing new", { targetSha, previousSha }); }
      // Only finish the night when the backend is BEHIND the release head; never roll a newer backend back.
      const rc = liveSha ? await compare(liveSha, targetSha) : undefined;
      const behindRelease = !!building || (!!rc?.ok && Number(rc.json?.ahead_by ?? 0) > 0 && Number(rc.json?.behind_by ?? 0) === 0);
      if (!behindRelease) {
        const d = `${t.releaseBranch} is ${short(targetSha)} but Render is live on ${short(liveSha) || "nothing"}, which is not an ancestor of it; not deploying (that could roll the backend back)`;
        log(d);
        if (cfg.mode === "live") await alert("backend and release differ", `${d}.\nCheck by hand: DEPLOY_WINDOW.md.`);
        return result("refused", d, { targetSha, previousSha });
      }
      resume = true;
      log(`${t.releaseBranch} is already ${short(targetSha)} but Render is live on ${short(liveSha)}: a night that stopped half way; finishing it (deploy only)`);
    } else if (behind > 0) {
      const d = `${t.releaseBranch} has ${behind} commit(s) ${t.sourceBranch} does not have (not an ancestor); refusing to move it`;
      log(d);
      if (cfg.mode === "live") await alert("refused: release is not an ancestor of main", `${d}.\n${t.sourceBranch} ${targetSha}\n${t.releaseBranch} ${previousSha ?? "?"}\nNothing was changed. See DEPLOY_WINDOW.md.`);
      return result("refused", d, { targetSha, previousSha });
    }
    for (const title of titles) log(`  + ${title.slice(0, 120)}`);
    const files: any[] = Array.isArray(cmp.json.files) ? cmp.json.files : [];
    const frontendChanged = files.length >= 300 || files.length === 0 || files.some((f) => String(f?.filename ?? "").startsWith("frontend/"));

    const front0 = frontendCheck(cfg, http, log);
    // Resuming: Vercel built when release moved, before the cut-off. The Vercel check reads state and still works; the page check
    // compares with a baseline taken now, so it would only wait out its timeout.
    const front = resume && front0?.name === "web" ? undefined : front0;
    if (resume && front0 && !front) log("resuming: the web page check is skipped (the frontend built when release moved)");
    const baseline = front ? await front.baseline() : undefined;

    // ---- dry run: read-only checks, then say what would be written
    if (cfg.mode === "dry_run") {
      const plan = [
        `POST ${t.apiUrl}/api/internal/maintenance {active: true, target_sha: ${targetSha}, starts_at: <now + ${cfg.noticeWaitMs / MIN} min>, minutes: ${cfg.noticeMinutes}} (X-Internal-Key ${cfg.internalKey ? "set" : "MISSING"})`,
        `wait ${cfg.noticeWaitMs / MIN} minutes`,
        resume ? `no PATCH: ${t.releaseBranch} is already ${short(targetSha)} (finishing a half-done night)` : `PATCH ${ghApi}/git/refs/heads/${t.releaseBranch} {sha: ${targetSha}, force: false} (${short(previousSha)} -> ${short(targetSha)}, fast-forward of ${ahead})`,
        `POST ${renderApi}/deploys {commitId: ${targetSha}, clearCache: do_not_clear} (Render key ${cfg.renderApiKey ? "set" : "MISSING"})`,
        `poll Render until live or failed (${cfg.renderTimeoutMs / MIN} min), then the frontend (${front ? front.name : "no check"}${frontendChanged ? "" : ", no frontend/ changes"})`,
        `POST ${t.apiUrl}/api/internal/maintenance {active: false, reason: <done|failed|timeout>} (always)`,
      ];
      for (const p of plan) { writes.push(p); log(`WOULD ${p}`); }
      if (cfg.renderApiKey) {
        const svc = await http("GET", renderApi, render);
        log(svc.ok ? `Render service ${svc.json?.name ?? t.renderServiceId} readable (auto-deploy ${svc.json?.autoDeploy ?? "?"}, branch ${svc.json?.branch ?? "?"})` : `Render service not readable (${why(svc)})`);
      }
      if (front) {
        const now = await front.state(targetSha, baseline, deps.now());
        log(`step 7 check now: ${front.name} ${now.detail}`);
      } else log("step 7: no frontend check for this target (no web URL)");
      return result("would_release", resume ? `would deploy ${short(targetSha)} on Render (release already there)` : `would release ${short(previousSha)} -> ${short(targetSha)} (${ahead} commits)`, { targetSha, previousSha });
    }

    // ---- live
    let state: "done" | "failed" | "timeout" = "failed";
    let detail = "";
    let noticeOn = false, noticeOffOk = false;
    const t0 = deps.now();
    try {
      log("step 2: notice on (save your work)");
      const startsAt = new Date(deps.now() + cfg.noticeWaitMs).toISOString();
      writes.push(`POST ${t.apiUrl}/api/internal/maintenance active=true`);
      noticeOn = true; // from here the finally block turns it off, even if this call only half-worked
      const on = await http("POST", `${t.apiUrl}/api/internal/maintenance`, internal, { active: true, target_sha: targetSha, starts_at: startsAt, minutes: cfg.noticeMinutes });
      if (!on.ok) log(`notice on did not work (${why(on)}); going on without it, as the n8n job did`);

      log(`step 3: give people ${cfg.noticeWaitMs / MIN} minutes`);
      await deps.sleep(cfg.noticeWaitMs);

      log(`step 4: move ${t.releaseBranch} to ${short(targetSha)} (fast-forward only)`);
      if (!windowOpen(t, deps.now(), deps.ignoreWindow)) throw new StepError(`the 2-6 AM Eastern window closed before ${t.releaseBranch} was moved; nothing moved or deployed`);
      const again = await compare(t.releaseBranch, targetSha);
      if (!again.ok || !again.json) throw new StepError(`could not re-check ${t.releaseBranch} before moving it (${why(again)})`);
      const ahead2 = Number(again.json.ahead_by ?? 0), behind2 = Number(again.json.behind_by ?? 0);
      if (behind2 > 0) throw new StepError(`${t.releaseBranch} moved meanwhile and is no longer an ancestor of ${short(targetSha)}; refused`);
      let movedAt = deps.now();
      if (ahead2 === 0) log(`${t.releaseBranch} is already at ${short(targetSha)} (a re-run); not moving it`);
      else {
        writes.push(`PATCH ${ghApi}/git/refs/heads/${t.releaseBranch}`);
        const mv = await http("PATCH", `${ghApi}/git/refs/heads/${encodeURIComponent(t.releaseBranch)}`, gh, { sha: targetSha, force: false });
        if (!mv.ok) throw new StepError(`could not move ${t.releaseBranch} (${why(mv)})`);
        movedAt = deps.now();
      }

      log(`step 5: deploy ${short(targetSha)} on Render ${t.renderServiceId}`);
      let deployId: string | undefined;
      let renderStatus = "unknown";
      const listDeploys = async (): Promise<any[]> => {
        const r = await http("GET", `${renderApi}/deploys?limit=5`, render);
        return (Array.isArray(r.json) ? r.json : []).map((x: any) => x?.deploy ?? x);
      };
      const same = (await listDeploys()).find((d: any) => d?.commit?.id === targetSha && (d.status === "live" || RENDER_IN_PROGRESS.has(d.status)));
      if (same) { deployId = same.id; renderStatus = same.status; log(`Render already has deploy ${deployId} of this commit (${renderStatus}); not starting another`); }
      else {
        writes.push(`POST ${renderApi}/deploys`);
        const dep = await http("POST", `${renderApi}/deploys`, render, { commitId: targetSha, clearCache: "do_not_clear" });
        if (!dep.ok) throw new StepError(`Render did not start the deploy (${why(dep)})`);
        deployId = dep.json?.id;
        renderStatus = dep.json?.status ?? "created";
        if (!deployId) deployId = (await listDeploys()).find((d: any) => d?.commit?.id === targetSha)?.id;
        if (!deployId) throw new StepError("Render accepted the deploy but returned no deploy id");
      }

      log(`step 6: wait for Render deploy ${deployId} (up to ${cfg.renderTimeoutMs / MIN} min)`);
      const renderStart = deps.now();
      while (renderStatus !== "live") {
        if (RENDER_FAILED.has(renderStatus)) throw new StepError(`Render deploy ${deployId} ${renderStatus}. Render keeps the old backend serving`);
        if (deps.now() - renderStart > cfg.renderTimeoutMs) { state = "timeout"; throw new StepError(`Render deploy ${deployId} not live after ${Math.round(cfg.renderTimeoutMs / MIN)} min (last status ${renderStatus})`); }
        await deps.sleep(cfg.pollMs);
        const st = await http("GET", `${renderApi}/deploys/${encodeURIComponent(deployId!)}`, render);
        if (st.ok && st.json?.status) renderStatus = st.json.status;
        log(`Render ${deployId}: ${renderStatus} (${Math.round((deps.now() - t0) / MIN)} min in)`);
      }
      const be = await http("GET", `${t.apiUrl}/api/system/maintenance`, {});
      const beCommit = String(be.json?.commit ?? "");
      log(beCommit && targetSha.startsWith(beCommit) ? `backend serves ${beCommit}` : `backend reports commit "${beCommit.slice(0, 12)}" (expected ${targetSha.slice(0, 12)}); Render says live, going on`);

      if (front) {
        log(`step 7: wait for the web app to serve the new build (${front.name}, up to ${Math.round(cfg.frontendTimeoutMs / MIN)} min after the move)`);
        for (;;) {
          const fs = await front.state(targetSha, baseline, movedAt);
          log(`frontend: ${fs.detail}`);
          if (fs.live) break;
          if (fs.failed) throw new StepError(`frontend build failed: ${fs.detail}`);
          if (deps.now() - movedAt > cfg.frontendTimeoutMs) {
            if (!frontendChanged && front.name === "web") { log("no frontend/ files changed in this release, so an unchanged page is expected; accepting"); break; }
            state = "timeout";
            throw new StepError(`web app not on the new build ${Math.round(cfg.frontendTimeoutMs / MIN)} min after the move (${fs.detail})`);
          }
          await deps.sleep(cfg.pollMs);
        }
      } else log("step 7: no frontend check for this target (no web URL)");
      state = "done";
      detail = resume ? `finished a half-done night: Render deployed ${short(targetSha)}` : `released ${short(previousSha)} -> ${short(targetSha)} (${ahead} commits)`;
    } catch (e) {
      detail = String((e as Error)?.message ?? e);
      if (!(e instanceof StepError)) detail = `unexpected error: ${detail}`;
      log(`FAILED: ${detail}`);
    } finally {
      if (noticeOn) {
        log(`step 8: notice off (${state})`);
        writes.push(`POST ${t.apiUrl}/api/internal/maintenance active=false`);
        for (let i = 0; i < 3 && !noticeOffOk; i++) {
          try {
            const off = await http("POST", `${t.apiUrl}/api/internal/maintenance`, internal, { active: false, reason: state });
            noticeOffOk = off.ok;
          } catch (e) { log(`notice off threw: ${scrub(String((e as Error)?.message ?? e)).slice(0, 120)}`); }
          if (!noticeOffOk && i < 2) await deps.sleep(5_000).catch(() => {});
        }
        if (!noticeOffOk) log("notice off FAILED three times; CC clears it itself at expires_at or when the new build serves");
      }
    }
    if (state !== "done") {
      await alert(`${state}: ${detail}`.slice(0, 160), [
        `CC nightly release ${state}: ${detail}`,
        `target ${t.name}: ${t.repo} ${t.releaseBranch} ${previousSha ?? "?"} -> ${targetSha}`,
        `notice: ${noticeOn ? (noticeOffOk ? "turned off" : "OFF CALL FAILED (CC clears it at expires_at)") : "never turned on"}`,
        `writes made: ${writes.join(" | ") || "none"}`,
        "Render keeps the old backend serving on a failed deploy. Rollback and emergency steps: DEPLOY_WINDOW.md in the app's repo.",
      ].join("\n"));
      return result("failed", detail, { targetSha, previousSha, noticeOn, noticeOffOk });
    }
    if (!noticeOffOk) await alert("released, but the notice did not turn off", `${detail}. The notice off call failed; CC clears it itself at expires_at.`);
    log(`${detail}; done in ${Math.round((deps.now() - t0) / MIN)} min`);
    return result("released", detail, { targetSha, previousSha, noticeOn, noticeOffOk });
  } finally {
    lock.release();
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Frontend check: the Vercel API when VERCEL_TOKEN is set (same check as the n8n job), else the production page itself.
// The CC frontend embeds no commit id. What changes on a new Vercel production build: the hashed entry assets in index.html
// (/assets/index-<hash>.js) when frontend code changed, and Last-Modified (Vercel sets it to the deployment time).

type Http = (method: string, url: string, headers: Record<string, string>, body?: unknown, timeoutMs?: number) => Promise<Resp>;
export interface FrontendState { live: boolean; failed?: boolean; detail: string }
export interface FrontendCheck { name: "vercel" | "web"; baseline(): Promise<unknown>; state(targetSha: string, baseline: unknown, movedAt: number): Promise<FrontendState> }

export function frontendCheck(cfg: CcReleaseConfig, http: Http, log: (l: string) => void): FrontendCheck | undefined {
  const t = cfg.target;
  if (cfg.vercelToken && t.vercelProjectId) {
    const url = `https://api.vercel.com/v6/deployments?projectId=${encodeURIComponent(t.vercelProjectId)}${t.vercelTeamId ? `&teamId=${encodeURIComponent(t.vercelTeamId)}` : ""}&target=production&limit=1`;
    return {
      name: "vercel",
      async baseline() { return undefined; },
      async state(targetSha) {
        const r = await http("GET", url, { Authorization: `Bearer ${cfg.vercelToken}` });
        if (!r.ok) return { live: false, detail: `Vercel API ${r.status}` };
        const v = r.json?.deployments?.[0] ?? {};
        const sha = String(v?.meta?.githubCommitSha ?? "");
        const st = String(v?.readyState ?? v?.state ?? "unknown");
        return { live: sha === targetSha && st === "READY", failed: sha === targetSha && (st === "ERROR" || st === "CANCELED"), detail: `Vercel ${st} ${short(sha)}` };
      },
    };
  }
  if (!t.webUrl) return undefined;
  let n = 0;
  const read = async (): Promise<{ assets: string; lastModified?: number; ok: boolean; status: number }> => {
    // A query string skips the edge cache of the HTML (every path is rewritten to index.html).
    const r = await http("GET", `${t.webUrl}/?cc_release_check=${Date.now().toString(36)}${(n++).toString(36)}`, { Accept: "text/html", "Cache-Control": "no-cache" });
    const assets = [...new Set(r.text.match(/\/assets\/[A-Za-z0-9._-]+\.(?:js|css)/g) ?? [])].sort().join(" ");
    const lm = Date.parse(r.headers.get("last-modified") ?? "");
    return { assets, ok: r.ok, status: r.status, ...(Number.isFinite(lm) ? { lastModified: lm } : {}) };
  };
  return {
    name: "web",
    async baseline() {
      const b = await read();
      log(`frontend baseline: ${b.ok ? `${b.assets || "no assets found"}${b.lastModified ? `, built ${new Date(b.lastModified).toISOString()}` : ""}` : `HTTP ${b.status}`}`);
      return b;
    },
    async state(_sha, baseline, movedAt) {
      const b = (baseline ?? {}) as { assets?: string; lastModified?: number };
      const cur = await read();
      if (!cur.ok) return { live: false, detail: `web app HTTP ${cur.status}` };
      const newAssets = !!cur.assets && !!b.assets && cur.assets !== b.assets;
      // Last-Modified at or after the move (a minute of clock slack), and newer than before, means a deployment built from the moved branch.
      const newer = cur.lastModified !== undefined && cur.lastModified >= movedAt - MIN && (b.lastModified === undefined || cur.lastModified > b.lastModified);
      return { live: newAssets || newer, detail: `${newAssets ? "new assets" : "same assets"} ${cur.assets.split(" ")[0] ?? ""}${cur.lastModified ? `, built ${new Date(cur.lastModified).toISOString()}` : ", no Last-Modified"}` };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Lock: a file created with O_EXCL. A lock older than 3 hours is from a crashed run and is taken over.

export function acquireLock(dir: string, now: number, log: (l: string) => void = () => {}): { release: () => void } | undefined {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "cc-release.lock");
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx");
      writeFileSync(fd, JSON.stringify({ pid: process.pid, at: now }));
      closeSync(fd);
      let released = false;
      return { release: () => { if (!released) { released = true; try { rmSync(path, { force: true }); } catch { /* gone */ } } } };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      let at = 0;
      try { at = Number(JSON.parse(readFileSync(path, "utf8")).at) || statSync(path).mtimeMs; } catch { try { at = statSync(path).mtimeMs; } catch { at = 0; } }
      if (now - at < LOCK_STALE_MS) return undefined;
      log(`taking over a stale lock from ${new Date(at).toISOString()}`);
      try { rmSync(path, { force: true }); } catch { return undefined; }
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The clock: one unref'd timer in the gateway process (like the workflow clock). The next due slot is kept on disk and moved forward
// BEFORE the run starts, so a restart cannot run the same night twice. A slot missed by more than graceMs (the server was down) is
// skipped, so a late start never releases outside the window.

export interface ClockDeps extends CcReleaseDeps { tickMs?: number; graceMs?: number; run?: typeof runCcRelease }

export class CcReleaseClock {
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  private cfg: CcReleaseConfig;
  private d: ClockDeps;
  /** The next slot, kept in memory too: when /data cannot be written the process still never runs a slot twice. */
  private memNext?: number;
  private diskWarned = false;
  constructor(cfg: CcReleaseConfig, d: ClockDeps) { this.cfg = cfg; this.d = d; }

  private say(line: string): void { try { this.d.log(scrubSecrets(this.cfg, `[cc-release] ${line}`)); } catch { /* logging never throws out of the clock */ } }
  private async shout(subject: string, body: string): Promise<void> {
    const subj = scrubSecrets(this.cfg, `CC nightly release (${this.cfg.target.name}): ${subject}`), text = scrubSecrets(this.cfg, body);
    this.say(`!!!!!!!! ALERT !!!!!!!! ${subj}\n${text}`);
    if (!this.cfg.alertTo) return;
    try { await this.d.alert(this.cfg.alertTo, subj, text); } catch (e) { this.say(`ALERT EMAIL FAILED (${scrubSecrets(this.cfg, String((e as Error)?.message ?? e)).slice(0, 200)})`); }
  }
  private statePath(): string { return join(this.d.stateDir, "cc-release-state.json"); }
  private readState(): { nextDueAt?: number; claimedSlot?: number; lastRun?: { slot?: number }; [k: string]: unknown } {
    try { return JSON.parse(readFileSync(this.statePath(), "utf8")); } catch { return {}; }
  }
  /** Never throws: a full or missing /data is logged (and alerted once), and the clock goes on from memory. */
  private writeState(v: object): boolean {
    try {
      mkdirSync(this.d.stateDir, { recursive: true });
      const tmp = `${this.statePath()}.tmp`;
      writeFileSync(tmp, JSON.stringify(v, null, 1));
      renameSync(tmp, this.statePath());
      return true;
    } catch (e) {
      const m = String((e as Error)?.message ?? e).slice(0, 200);
      this.say(`could not save the clock state in ${this.d.stateDir}: ${m}`);
      if (!this.diskWarned) { this.diskWarned = true; void this.shout("clock state not saved", `Writing ${this.statePath()} failed: ${m}. Slots are not claimed on disk, so no run starts until this is fixed.`); }
      return false;
    }
  }

  start(): boolean {
    if (this.timer || this.cfg.mode === "off") return false;
    try {
      const st = this.readState();
      const next = st.nextDueAt ?? nextRun(this.cfg.schedule, this.cfg.tz, this.d.now());
      this.memNext = next;
      if (st.nextDueAt === undefined) this.writeState({ ...st, nextDueAt: next });
      this.say(`clock on: mode ${this.cfg.mode}, target ${this.cfg.target.name}, "${this.cfg.schedule}" ${this.cfg.tz}, next ${next ? new Date(next).toISOString() : "never"}${this.cfg.errors.length ? `; settings problem: ${this.cfg.errors.join("; ")}` : ""}`);
      // A run cut off by a restart or crash leaves its lock, or a claimed slot with no result. Say so now; the next run finishes the
      // night (a release head Render is not on yet is deployed, inside the window).
      if (existsSync(join(this.d.stateDir, "cc-release.lock"))) void this.shout("a run was cut off", `The lock ${join(this.d.stateDir, "cc-release.lock")} is still there at startup: a run stopped half way (restart or crash). Check the notice, the release branch and Render; the next run finishes the night, and a lock older than 3 hours is taken over.`);
      else if (st.claimedSlot !== undefined && st.lastRun?.slot !== st.claimedSlot) void this.shout("a run was cut off", `The ${new Date(st.claimedSlot).toISOString()} slot was claimed but never recorded a result: a run stopped half way. The next run finishes the night.`);
    } catch (e) { this.say(`clock start problem (going on): ${String((e as Error)?.message ?? e).slice(0, 200)}`); }
    this.timer = setInterval(() => { this.tick().catch((e) => this.say(`tick failed: ${String((e as Error)?.message ?? e).slice(0, 200)}`)); }, this.d.tickMs ?? 30_000);
    this.timer.unref?.();
    return true;
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  /** One look at the clock. Returns the run's result when it started one. Never rejects. */
  async tick(): Promise<RunResult | undefined> {
    if (this.busy || this.cfg.mode === "off") return undefined;
    this.busy = true;
    try {
      const now = this.d.now();
      const st = this.readState();
      const disk = st.nextDueAt;
      const due = disk !== undefined && this.memNext !== undefined ? Math.max(disk, this.memNext) : disk ?? this.memNext ?? nextRun(this.cfg.schedule, this.cfg.tz, now);
      if (due === undefined || due > now) { this.memNext = due; if (disk === undefined) this.writeState({ ...st, nextDueAt: due }); return undefined; }
      const next = nextRun(this.cfg.schedule, this.cfg.tz, now);
      this.memNext = next; // claimed in memory first: this process never runs the slot twice
      if (!this.writeState({ ...st, nextDueAt: next, claimedSlot: due, claimedAt: now })) { this.say(`slot ${new Date(due).toISOString()} not run: it could not be claimed on disk`); return undefined; }
      if (now - due > (this.d.graceMs ?? 30 * MIN)) {
        this.say(`missed the ${new Date(due).toISOString()} slot by ${Math.round((now - due) / MIN)} min (server was down); skipping it, next ${next ? new Date(next).toISOString() : "never"}`);
        this.writeState({ ...this.readState(), lastRun: { slot: due, at: now, outcome: "skipped", detail: "missed: the server was down at the slot" } });
        return undefined;
      }
      let r: RunResult;
      try { r = await (this.d.run ?? runCcRelease)(this.cfg, this.d); }
      catch (e) {
        // runCcRelease handles its own failures; this is a bug. Log loudly and alert (scrubbed).
        const m = scrubSecrets(this.cfg, String((e as Error)?.message ?? e)).slice(0, 300);
        await this.shout("run crashed", m);
        r = { outcome: "failed", detail: m, mode: this.cfg.mode, target: this.cfg.target.name, writes: [] };
      }
      this.writeState({ ...this.readState(), lastRun: { slot: due, at: this.d.now(), outcome: r.outcome, detail: r.detail.slice(0, 300) } });
      return r;
    } catch (e) {
      this.say(`tick failed: ${scrubSecrets(this.cfg, String((e as Error)?.message ?? e)).slice(0, 200)}`);
      return undefined;
    } finally { this.busy = false; }
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Wiring for the gateway and the CLI: real fetch and timers, state under DATA_DIR, the alert through MIND mail with this server's
// own MIND key (POST /email/send on MIND's backend, the route send_email uses).

export async function defaultDeps(env: NodeJS.ProcessEnv = process.env, log: (l: string) => void = (l) => process.stderr.write(`${l}\n`)): Promise<CcReleaseDeps> {
  const [{ dataDir }, { loadConfig }, { createMindClient }] = await Promise.all([import("../persist.ts"), import("../config.ts"), import("../mind/client.ts")]);
  return {
    fetch: (...a) => fetch(...a),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    log,
    stateDir: join(dataDir(env), "cc-release"),
    async alert(to, subject, body) {
      const cfg = loadConfig(env);
      if (!cfg.mindApiKey) throw new Error("no MIND_API_KEY on this server, so no email route");
      await createMindClient(cfg, undefined, { timeoutMs: 60_000 }).call("email", { action: "send", to: to.split(",").map((x) => x.trim()).filter(Boolean), subject, body_text: body });
    },
  };
}

/** The gateway's entry point: undefined (no timer, nothing read) unless DAEBOT_CC_RELEASE_MODE is dry_run or live. */
export async function startCcReleaseClock(env: NodeJS.ProcessEnv = process.env): Promise<CcReleaseClock | undefined> {
  const cfg = loadCcReleaseConfig(env);
  if (cfg.mode === "off" && !cfg.errors.length) return undefined;
  const deps = await defaultDeps(env);
  if (cfg.mode === "off") { deps.log(`[cc-release] not started: ${cfg.errors.join("; ")}`); return undefined; }
  const clock = new CcReleaseClock(cfg, deps);
  clock.start();
  return clock;
}
