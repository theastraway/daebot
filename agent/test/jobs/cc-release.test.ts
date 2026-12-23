// Nightly release job (src/jobs/cc-release.ts): every branch with mocked HTTP. No real network: fetch is a fake router
// that fails the test on any URL it does not know.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CcReleaseClock, acquireLock, loadCcReleaseConfig, runCcRelease } from "../../src/jobs/cc-release.ts";
import type { CcReleaseConfig, CcReleaseDeps, RunResult } from "../../src/jobs/cc-release.ts";

const GH_TOKEN = "ghp_FAKEtokenFAKEtokenFAKEtoken0001";
const RENDER_KEY = "rnd_FAKErenderFAKErenderKEY0002";
const INTERNAL = "internal-FAKE-provision-key-0003";
const MAIN = "a".repeat(40);
const REL = "b".repeat(40);
const GH = "https://api.github.com/repos/acme/widgets";
const RENDER = "https://api.render.com/v1/services/srv-prod0001";
const API = "https://widgets-api.example.com";
const WEB = "https://widgets.example.com";
const TARGETS_JSON = JSON.stringify({
  production: { repo: "acme/widgets", apiUrl: API, webUrl: WEB, renderServiceId: "srv-prod0001", vercelProjectId: "prj_test", vercelTeamId: "team_test" },
  staging: { repo: "acme/widgets", apiUrl: "https://widgets-staging.example.com", renderServiceId: "srv-stage0002" },
});
// 3:15 AM in New York on Dec 21 2026 (EST, UTC-5)
const T315 = Date.parse("2026-12-21T08:15:00Z");

interface Call { method: string; url: string; body?: any; headers: Record<string, string> }
type Reply = { status?: number; json?: unknown; text?: string; headers?: Record<string, string> } | (() => { status?: number; json?: unknown; text?: string; headers?: Record<string, string> });

function env(extra: Record<string, string> = {}): Record<string, string> {
  return { DAEBOT_CC_RELEASE_MODE: "live", DAEBOT_CC_RELEASE_TARGETS: TARGETS_JSON, DAEBOT_CC_RELEASE_GITHUB_TOKEN: GH_TOKEN, DAEBOT_CC_RELEASE_RENDER_API_KEY: RENDER_KEY, DAEBOT_CC_INTERNAL_PROVISION_KEY: INTERNAL, DAEBOT_CC_RELEASE_ALERT_TO: "ops@example.com", ...extra };
}

function rig(cfgEnv: Record<string, string>, routes: Record<string, Reply>, o: { start?: number; stateDir?: string } = {}) {
  const calls: Call[] = [];
  const logs: string[] = [];
  const alerts: { to: string; subject: string; body: string }[] = [];
  let now = o.start ?? T315;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body, headers });
    const bare = url.replace(/\?cc_release_check=[a-z0-9]+$/, "?cc_release_check");
    const key = Object.keys(routes).find((k) => k === `${method} ${bare}`);
    if (!key) throw new Error(`unexpected request ${method} ${url}`);
    const rr = routes[key]!;
    const r = typeof rr === "function" ? rr() : rr;
    if ((r as { throw?: string }).throw) throw new Error((r as { throw?: string }).throw);
    const text = r.text ?? (r.json !== undefined ? JSON.stringify(r.json) : "");
    return new Response(text, { status: r.status ?? 200, headers: r.headers ?? {} });
  }) as typeof fetch;
  const deps: CcReleaseDeps = {
    fetch: fetchImpl,
    sleep: async (ms) => { now += ms; },
    now: () => now,
    log: (l) => logs.push(l),
    alert: async (to, subject, body) => { alerts.push({ to, subject, body }); },
    stateDir: o.stateDir ?? mkdtempSync(join(tmpdir(), "cc-release-")),
  };
  const cfg = loadCcReleaseConfig(cfgEnv);
  return { cfg, deps, calls, logs, alerts, run: () => runCcRelease(cfg, deps), writesMade: () => calls.filter((c) => c.method !== "GET") };
}

const page = (asset: string, lastModified?: string) => ({ text: `<!doctype html><script type="module" src="/assets/index-${asset}.js"></script><link rel="stylesheet" href="/assets/index-${asset}.css">`, headers: { "content-type": "text/html", ...(lastModified ? { "last-modified": lastModified } : {}) } });

function seq<T>(...items: T[]): () => T { let i = 0; return () => items[Math.min(i++, items.length - 1)]!; }

/** The routes of a night with one commit to release; each test overrides what it needs. */
function happy(over: Record<string, Reply> = {}): Record<string, Reply> {
  return {
    [`GET ${GH}/branches/main`]: { json: { name: "main", commit: { sha: MAIN } } },
    [`GET ${GH}/compare/release...${MAIN}`]: seq({ json: { status: "ahead", ahead_by: 2, behind_by: 0, base_commit: { sha: REL }, commits: [{ commit: { message: "Fix the thing\n\nbody" } }, { commit: { message: "Add the other" } }], files: [{ filename: "frontend/src/App.tsx" }, { filename: "backend/main.py" }] } }),
    [`POST ${API}/api/internal/maintenance`]: { json: { active: true } },
    [`PATCH ${GH}/git/refs/heads/release`]: { json: { ref: "refs/heads/release", object: { sha: MAIN } } },
    [`GET ${RENDER}/deploys?limit=5`]: { json: [{ deploy: { id: "dep-old", status: "live", commit: { id: REL } }, cursor: "x" }] },
    [`POST ${RENDER}/deploys`]: { status: 201, json: { id: "dep-new", status: "created", commit: { id: MAIN } } },
    [`GET ${RENDER}/deploys/dep-new`]: seq({ json: { id: "dep-new", status: "build_in_progress" } }, { json: { id: "dep-new", status: "update_in_progress" } }, { json: { id: "dep-new", status: "live" } }),
    [`GET ${API}/api/system/maintenance`]: { json: { active: false, commit: MAIN.slice(0, 12) } },
    [`GET ${WEB}/?cc_release_check`]: seq(page("OLD111", "Sun, 20 Dec 2026 09:10:46 GMT"), page("OLD111", "Sun, 20 Dec 2026 09:10:46 GMT"), page("NEW222", "Mon, 21 Dec 2026 08:31:00 GMT")),
    [`GET ${RENDER}`]: { json: { name: "widgets-api", autoDeploy: "no", branch: "main" } },
    ...over,
  };
}

const noSecrets = (logs: string[], alerts: { body: string; subject: string }[]) => {
  const all = logs.join("\n") + alerts.map((a) => a.subject + a.body).join("\n");
  for (const s of [GH_TOKEN, RENDER_KEY, INTERNAL]) assert.ok(!all.includes(s), `a secret leaked into the logs`);
};

// ---------------------------------------------------------------------------------------------------------------------------------
// settings

test("settings: off by default, production target, n8n's schedule; live only when set", () => {
  const c = loadCcReleaseConfig({});
  assert.equal(c.mode, "off");
  assert.equal(c.target.name, "production");
  assert.equal(c.target.releaseBranch, "release");
  assert.equal(c.target.renderServiceId, "", "the app is not named in the code");
  assert.equal(c.schedule, "15 3 * * *");
  assert.equal(c.tz, "America/New_York");
  assert.equal(c.noticeWaitMs, 10 * 60_000);
  assert.equal(c.renderTimeoutMs, 25 * 60_000);
  assert.equal(c.alertTo, undefined);
  assert.deepEqual(c.errors, []);
  assert.equal(loadCcReleaseConfig({ DAEBOT_CC_RELEASE_MODE: "dry-run" }).mode, "dry_run");
  assert.equal(loadCcReleaseConfig({ DAEBOT_CC_RELEASE_MODE: "LIVE" }).mode, "live");
  const bad = loadCcReleaseConfig({ DAEBOT_CC_RELEASE_MODE: "yes" });
  assert.equal(bad.mode, "off");
  assert.equal(bad.errors.length, 1);
});

test("settings: staging target is the staging service and never moves release", () => {
  const c = loadCcReleaseConfig({ DAEBOT_CC_RELEASE_TARGETS: TARGETS_JSON, DAEBOT_CC_RELEASE_TARGET: "staging" });
  assert.equal(c.target.renderServiceId, "srv-stage0002");
  assert.equal(c.target.apiUrl, "https://widgets-staging.example.com");
  assert.equal(c.target.releaseBranch, "staging");
  assert.equal(c.target.enforceWindow, false);
  assert.deepEqual(c.errors, []);
  assert.match(loadCcReleaseConfig({ DAEBOT_CC_RELEASE_TARGETS: TARGETS_JSON, DAEBOT_CC_RELEASE_TARGET: "staging", DAEBOT_CC_RELEASE_BRANCH: "release" }).errors.join(), /production Vercel/);
  assert.match(loadCcReleaseConfig({ DAEBOT_CC_RELEASE_TARGETS: TARGETS_JSON, DAEBOT_CC_RELEASE_TARGET: "staging", DAEBOT_CC_RELEASE_RENDER_SERVICE_ID: "srv-prod0001" }).errors.join(), /production Render/);
  assert.match(loadCcReleaseConfig({ DAEBOT_CC_RELEASE_TARGET: "prod" }).errors.join(), /not production or staging/);
  const o = loadCcReleaseConfig({ DAEBOT_CC_RELEASE_TARGETS: TARGETS_JSON, DAEBOT_CC_RELEASE_TARGET: "staging", DAEBOT_CC_RELEASE_BRANCH: "cc-release-test", DAEBOT_CC_RELEASE_WEB_URL: "https://x.vercel.app/" });
  assert.equal(o.target.releaseBranch, "cc-release-test");
  assert.equal(o.target.webUrl, "https://x.vercel.app");
});

test("settings: a job that is on but does not know its app does not run", async () => {
  for (const extra of [{ DAEBOT_CC_RELEASE_TARGETS: "" }, { DAEBOT_CC_RELEASE_TARGETS: "{nope" }, { DAEBOT_CC_RELEASE_TARGETS: "{}" }]) {
    const r = rig(env(extra), {});
    assert.equal((await r.run()).outcome, "config_error");
    assert.equal(r.calls.length, 0);
  }
  const stagingOnly = JSON.stringify({ staging: JSON.parse(TARGETS_JSON).staging });
  assert.match(loadCcReleaseConfig(env({ DAEBOT_CC_RELEASE_TARGETS: stagingOnly, DAEBOT_CC_RELEASE_TARGET: "staging" })).errors.join(), /describe production too/);
  const p = JSON.parse(TARGETS_JSON); p.production.enforceWindow = false;
  assert.equal(loadCcReleaseConfig(env({ DAEBOT_CC_RELEASE_TARGETS: JSON.stringify(p) })).target.enforceWindow, true);
});

test("a settings problem never runs, even in live", async () => {
  const r = rig(env({ DAEBOT_CC_RELEASE_TARGET: "staging", DAEBOT_CC_RELEASE_BRANCH: "release" }), {});
  const out = await r.run();
  assert.equal(out.outcome, "config_error");
  assert.equal(r.calls.length, 0);
  assert.equal(r.alerts.length, 1);
});

test("mode off does nothing at all", async () => {
  const r = rig(env({ DAEBOT_CC_RELEASE_MODE: "off" }), {});
  assert.equal((await r.run()).outcome, "off");
  assert.equal(r.calls.length, 0);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// step 1

const IDENTICAL = { json: { status: "identical", ahead_by: 0, behind_by: 0, base_commit: { sha: MAIN }, commits: [] } };

test("nothing to release: reads main, the compare and Render's live commit, then stops without writing", async () => {
  const r = rig(env(), happy({ [`GET ${GH}/compare/release...${MAIN}`]: IDENTICAL, [`GET ${RENDER}/deploys?limit=10`]: { json: [{ deploy: { id: "dep-x", status: "live", commit: { id: MAIN } } }] } }));
  const out = await r.run();
  assert.equal(out.outcome, "nothing");
  assert.deepEqual(r.calls.map((c) => `${c.method} ${c.url}`), [`GET ${GH}/branches/main`, `GET ${GH}/compare/release...${MAIN}`, `GET ${RENDER}/deploys?limit=10`]);
  assert.equal(r.alerts.length, 0);
  assert.equal(r.calls[0]!.headers.Authorization, `Bearer ${GH_TOKEN}`);
  assert.equal(r.calls[0]!.headers["User-Agent"], "astra-cc-nightly");
  assert.ok(r.logs.some((l) => /nothing to release/.test(l)));
  noSecrets(r.logs, r.alerts);
});

test("release not an ancestor of main: refused, nothing written, alert sent", async () => {
  const r = rig(env(), happy({ [`GET ${GH}/compare/release...${MAIN}`]: { json: { status: "diverged", ahead_by: 3, behind_by: 1, base_commit: { sha: REL }, commits: [] } } }));
  const out = await r.run();
  assert.equal(out.outcome, "refused");
  assert.equal(r.writesMade().length, 0);
  assert.equal(r.alerts.length, 1);
  assert.match(r.alerts[0]!.subject, /not an ancestor/);
  assert.equal(r.alerts[0]!.to, "ops@example.com");
});

test("release moved between the check and the move (no longer an ancestor): refused, notice off, alert", async () => {
  const r = rig(env(), happy({
    [`GET ${GH}/compare/release...${MAIN}`]: seq({ json: { ahead_by: 2, behind_by: 0, base_commit: { sha: REL }, commits: [], files: [] } }, { json: { ahead_by: 2, behind_by: 1, base_commit: { sha: REL } } }),
  }));
  const out = await r.run();
  assert.equal(out.outcome, "failed");
  assert.match(out.detail, /no longer an ancestor/);
  assert.ok(!r.calls.some((c) => c.method === "PATCH"));
  assert.ok(!r.calls.some((c) => c.method === "POST" && c.url.startsWith("https://api.render.com")));
  const notices = r.calls.filter((c) => c.url.endsWith("/api/internal/maintenance"));
  assert.deepEqual(notices.map((c) => c.body.active), [true, false]);
  assert.equal(r.alerts.length, 1);
});

test("GitHub unreadable: failed before starting, no writes, alert in live", async () => {
  const r = rig(env(), happy({ [`GET ${GH}/branches/main`]: { status: 401, json: { message: "Bad credentials" } } }));
  const out = await r.run();
  assert.equal(out.outcome, "failed");
  assert.equal(r.writesMade().length, 0);
  assert.equal(r.alerts.length, 1);
});

test("missing secrets in live: not run, alert", async () => {
  const e = env();
  delete (e as Record<string, string | undefined>).DAEBOT_CC_INTERNAL_PROVISION_KEY;
  const r = rig(e, happy());
  const out = await r.run();
  assert.equal(out.outcome, "failed");
  assert.match(out.detail, /DAEBOT_CC_INTERNAL_PROVISION_KEY/);
  assert.equal(r.calls.length, 0);
  assert.equal(r.alerts.length, 1);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// the whole night

test("live, happy path: notice on, wait 10 min, fast-forward release, deploy, poll, frontend, notice off (done)", async () => {
  const r = rig(env(), happy());
  const out = await r.run();
  assert.equal(out.outcome, "released", out.detail);
  assert.equal(out.targetSha, MAIN);
  assert.equal(out.previousSha, REL);
  const w = r.writesMade();
  assert.deepEqual(w.map((c) => `${c.method} ${c.url}`), [
    `POST ${API}/api/internal/maintenance`,
    `PATCH ${GH}/git/refs/heads/release`,
    `POST ${RENDER}/deploys`,
    `POST ${API}/api/internal/maintenance`,
  ]);
  // n8n's payloads and headers
  assert.equal(w[0]!.headers["X-Internal-Key"], INTERNAL);
  assert.deepEqual(Object.keys(w[0]!.body).sort(), ["active", "minutes", "starts_at", "target_sha"]);
  assert.equal(w[0]!.body.active, true);
  assert.equal(w[0]!.body.target_sha, MAIN);
  assert.equal(w[0]!.body.minutes, 75);
  assert.equal(Date.parse(w[0]!.body.starts_at), T315 + 10 * 60_000); // 3:25 AM ET
  assert.deepEqual(w[1]!.body, { sha: MAIN, force: false });
  assert.deepEqual(w[2]!.body, { commitId: MAIN, clearCache: "do_not_clear" });
  assert.equal(w[2]!.headers.Authorization, `Bearer ${RENDER_KEY}`);
  assert.deepEqual(w[3]!.body, { active: false, reason: "done" });
  // the move happened only after the 10 minute wait: the sleep advanced the fake clock first
  assert.ok(r.logs.findIndex((l) => /step 3/.test(l)) < r.logs.findIndex((l) => /step 4/.test(l)));
  assert.equal(r.alerts.length, 0);
  for (const step of [1, 2, 3, 4, 5, 6, 7, 8]) assert.ok(r.logs.some((l) => l.includes(`step ${step}:`)), `step ${step} logged`);
  noSecrets(r.logs, r.alerts);
});

test("Render deploy fails: notice still turned off (failed), alert sent, nothing more", async () => {
  const r = rig(env(), happy({ [`GET ${RENDER}/deploys/dep-new`]: seq({ json: { status: "build_in_progress" } }, { json: { status: "build_failed" } }) }));
  const out = await r.run();
  assert.equal(out.outcome, "failed");
  assert.match(out.detail, /build_failed/);
  assert.equal(out.noticeOffOk, true);
  const off = r.calls.filter((c) => c.url.endsWith("/api/internal/maintenance")).at(-1)!;
  assert.deepEqual(off.body, { active: false, reason: "failed" });
  assert.equal(r.alerts.length, 1);
  assert.match(r.alerts[0]!.body, /build_failed/);
  assert.match(r.alerts[0]!.body, /turned off/);
  noSecrets(r.logs, r.alerts);
});

test("Render refuses to start the deploy: notice off, alert", async () => {
  const r = rig(env(), happy({ [`POST ${RENDER}/deploys`]: { status: 500, json: { message: "boom" } } }));
  const out = await r.run();
  assert.equal(out.outcome, "failed");
  assert.match(out.detail, /did not start/);
  assert.deepEqual(r.calls.filter((c) => c.url.endsWith("/api/internal/maintenance")).map((c) => c.body.active), [true, false]);
  assert.equal(r.alerts.length, 1);
});

test("the ref move is refused by GitHub (not a fast-forward): no deploy, notice off, alert", async () => {
  const r = rig(env(), happy({ [`PATCH ${GH}/git/refs/heads/release`]: { status: 422, json: { message: "Update is not a fast forward" } } }));
  const out = await r.run();
  assert.equal(out.outcome, "failed");
  assert.match(out.detail, /not a fast forward/);
  assert.ok(!r.calls.some((c) => c.method === "POST" && c.url.startsWith("https://api.render.com")));
  assert.deepEqual(r.calls.filter((c) => c.url.endsWith("/api/internal/maintenance")).map((c) => c.body.active), [true, false]);
});

test("Render never gets live: timeout after 25 min, notice off with reason timeout", async () => {
  const r = rig(env(), happy({ [`GET ${RENDER}/deploys/dep-new`]: { json: { status: "build_in_progress" } } }));
  const out = await r.run();
  assert.equal(out.outcome, "failed");
  assert.match(out.detail, /not live after 25 min/);
  assert.deepEqual(r.calls.filter((c) => c.url.endsWith("/api/internal/maintenance")).at(-1)!.body, { active: false, reason: "timeout" });
});

test("the notice is turned off even on an unexpected error (and when notice-on itself failed)", async () => {
  const r = rig(env(), happy({ [`POST ${API}/api/internal/maintenance`]: seq({ status: 500 }, { status: 200, json: {} }) }));
  let sleeps = 0;
  r.deps.sleep = async () => { sleeps++; throw new Error("timer exploded"); };
  const out = await r.run();
  assert.equal(out.outcome, "failed");
  assert.match(out.detail, /unexpected error: timer exploded/);
  assert.ok(sleeps >= 1);
  const notices = r.calls.filter((c) => c.url.endsWith("/api/internal/maintenance"));
  assert.deepEqual(notices.map((c) => c.body.active), [true, false]);
  assert.equal(out.noticeOffOk, true);
  assert.ok(!r.calls.some((c) => c.method === "PATCH"));
});

test("notice off is retried, and a notice that will not turn off is alerted", async () => {
  const r = rig(env(), happy({ [`POST ${API}/api/internal/maintenance`]: seq({ status: 200, json: {} }, { status: 502 }, { status: 502 }, { status: 502 }) }));
  const out = await r.run();
  assert.equal(out.outcome, "released");
  assert.equal(out.noticeOffOk, false);
  assert.equal(r.calls.filter((c) => c.url.endsWith("/api/internal/maintenance") && c.body.active === false).length, 3);
  assert.equal(r.alerts.length, 1);
  assert.match(r.alerts[0]!.subject, /did not turn off/);
});

test("a network error carrying a secret is scrubbed from the logs", async () => {
  const r = rig(env(), happy({ [`GET ${GH}/branches/main`]: () => { throw new Error(`connect failed for Bearer ${GH_TOKEN}`); } }));
  const out = await r.run();
  assert.equal(out.outcome, "failed");
  assert.ok(r.logs.some((l) => l.includes("[secret]")));
  noSecrets(r.logs, r.alerts);
});

test("half-finished night: release already at main but Render still on the old commit, so it deploys (no move, no page wait)", async () => {
  // The real state after a restart between the ref move and the Render deploy: ahead 0, Render live on the previous release.
  const r = rig(env(), happy({
    [`GET ${GH}/compare/release...${MAIN}`]: IDENTICAL,
    [`GET ${RENDER}/deploys?limit=10`]: { json: [{ deploy: { id: "dep-old", status: "live", commit: { id: REL } } }] },
    [`GET ${GH}/compare/${REL}...${MAIN}`]: { json: { ahead_by: 2, behind_by: 0 } },
  }));
  const out = await r.run();
  assert.equal(out.outcome, "released", out.detail);
  assert.match(out.detail, /half-done night/);
  assert.ok(!r.calls.some((c) => c.method === "PATCH"));
  assert.deepEqual(r.writesMade().map((c) => `${c.method} ${c.url}`), [`POST ${API}/api/internal/maintenance`, `POST ${RENDER}/deploys`, `POST ${API}/api/internal/maintenance`]);
  assert.ok(!r.calls.some((c) => c.url.startsWith(WEB)), "no page baseline or wait when resuming");
  assert.equal(r.alerts.length, 0);
});

test("half-finished night in dry_run: logs the deploy it would make, writes nothing", async () => {
  const r = rig(env({ DAEBOT_CC_RELEASE_MODE: "dry_run" }), happy({
    [`GET ${GH}/compare/release...${MAIN}`]: IDENTICAL,
    [`GET ${RENDER}/deploys?limit=10`]: { json: [{ deploy: { status: "live", commit: { id: REL } } }] },
    [`GET ${GH}/compare/${REL}...${MAIN}`]: { json: { ahead_by: 2, behind_by: 0 } },
  }));
  const out = await r.run();
  assert.equal(out.outcome, "would_release");
  assert.equal(r.writesMade().length, 0);
  assert.ok(r.logs.some((l) => /WOULD no PATCH/.test(l)));
});

test("release equals main but Render is on a commit that is not behind it: no deploy (no rollback), alert", async () => {
  const NEWER = "c".repeat(40);
  const r = rig(env(), happy({
    [`GET ${GH}/compare/release...${MAIN}`]: IDENTICAL,
    [`GET ${RENDER}/deploys?limit=10`]: { json: [{ deploy: { status: "live", commit: { id: NEWER } } }] },
    [`GET ${GH}/compare/${NEWER}...${MAIN}`]: { json: { ahead_by: 0, behind_by: 3 } },
  }));
  const out = await r.run();
  assert.equal(out.outcome, "refused");
  assert.equal(r.writesMade().length, 0);
  assert.equal(r.alerts.length, 1);
  assert.match(r.alerts[0]!.subject, /backend and release differ/);
});

test("release equals main and Render's deploys are unreadable: failed with an alert, nothing written", async () => {
  const r = rig(env(), happy({ [`GET ${GH}/compare/release...${MAIN}`]: IDENTICAL, [`GET ${RENDER}/deploys?limit=10`]: { status: 503 } }));
  assert.equal((await r.run()).outcome, "failed");
  assert.equal(r.writesMade().length, 0);
  assert.equal(r.alerts.length, 1);
});

test("the window closes during the 10 minute wait: release is not moved, nothing deployed, notice off", async () => {
  const r = rig(env(), happy(), { start: Date.parse("2026-12-21T10:55:00Z") }); // 5:55 AM ET; the move would be at 6:05
  const out = await r.run();
  assert.equal(out.outcome, "failed");
  assert.match(out.detail, /window closed/);
  assert.ok(!r.calls.some((c) => c.method === "PATCH"));
  assert.ok(!r.calls.some((c) => c.method === "POST" && c.url.startsWith("https://api.render.com")));
  assert.deepEqual(r.calls.filter((c) => c.url.endsWith("/api/internal/maintenance")).map((c) => c.body.active), [true, false]);
});

test("a Render deploy of the commit already building is adopted, not duplicated", async () => {
  const r = rig(env(), happy({ [`GET ${RENDER}/deploys?limit=5`]: { json: [{ deploy: { id: "dep-new", status: "build_in_progress", commit: { id: MAIN } } }] } }));
  const out = await r.run();
  assert.equal(out.outcome, "released", out.detail);
  assert.ok(!r.calls.some((c) => c.method === "POST" && c.url.startsWith("https://api.render.com")));
});

test("frontend changed but the page never shows a new build: timeout, notice off, alert", async () => {
  const r = rig(env(), happy({ [`GET ${WEB}/?cc_release_check`]: page("OLD111", "Sun, 20 Dec 2026 09:10:46 GMT") }));
  const out = await r.run();
  assert.equal(out.outcome, "failed");
  assert.match(out.detail, /web app not on the new build/);
  assert.deepEqual(r.calls.filter((c) => c.url.endsWith("/api/internal/maintenance")).at(-1)!.body, { active: false, reason: "timeout" });
});

test("frontend: a newer Last-Modified after the move counts as the new build even with the same assets", async () => {
  const r = rig(env(), happy({ [`GET ${WEB}/?cc_release_check`]: seq(page("SAME", "Sun, 20 Dec 2026 09:10:46 GMT"), page("SAME", "Mon, 21 Dec 2026 08:40:00 GMT")) }));
  assert.equal((await r.run()).outcome, "released");
});

test("frontend: with VERCEL_TOKEN the Vercel API is the check (READY on the target commit); a Vercel ERROR fails the night", async () => {
  const VURL = "https://api.vercel.com/v6/deployments?projectId=prj_test&teamId=team_test&target=production&limit=1";
  const ok = rig(env({ VERCEL_TOKEN: "vercel-FAKE-token-0004" }), happy({ [`GET ${VURL}`]: seq({ json: { deployments: [{ readyState: "BUILDING", meta: { githubCommitSha: MAIN } }] } }, { json: { deployments: [{ readyState: "READY", meta: { githubCommitSha: MAIN } }] } }) }));
  assert.equal((await ok.run()).outcome, "released");
  assert.ok(!ok.calls.some((c) => c.url.startsWith(WEB)));
  assert.ok(!ok.logs.join("\n").includes("vercel-FAKE-token-0004"));
  const bad = rig(env({ VERCEL_TOKEN: "vercel-FAKE-token-0004" }), happy({ [`GET ${VURL}`]: { json: { deployments: [{ readyState: "ERROR", meta: { githubCommitSha: MAIN } }] } } }));
  const out = await bad.run();
  assert.equal(out.outcome, "failed");
  assert.match(out.detail, /frontend build failed/);
});

test("live production outside 2-6 AM Eastern is refused (no calls); a manual run can override", async () => {
  const noon = Date.parse("2026-12-21T17:00:00Z");
  const r = rig(env(), happy(), { start: noon });
  assert.equal((await r.run()).outcome, "outside_window");
  assert.equal(r.calls.length, 0);
  const o = rig(env(), happy(), { start: noon });
  o.deps.ignoreWindow = true;
  assert.equal((await o.run()).outcome, "released");
});

test("staging target runs at any hour against the staging service", async () => {
  const S = "https://api.render.com/v1/services/srv-stage0002";
  const SAPI = "https://widgets-staging.example.com";
  const r = rig(env({ DAEBOT_CC_RELEASE_TARGET: "staging" }), {
    [`GET ${GH}/branches/main`]: { json: { commit: { sha: MAIN } } },
    [`GET ${GH}/compare/staging...${MAIN}`]: { json: { ahead_by: 1, behind_by: 0, base_commit: { sha: REL }, commits: [] } },
    [`POST ${SAPI}/api/internal/maintenance`]: { json: {} },
    [`PATCH ${GH}/git/refs/heads/staging`]: { json: {} },
    [`GET ${S}/deploys?limit=5`]: { json: [] },
    [`POST ${S}/deploys`]: { status: 201, json: { id: "dep-s", status: "created" } },
    [`GET ${S}/deploys/dep-s`]: { json: { status: "live" } },
    [`GET ${SAPI}/api/system/maintenance`]: { json: { commit: MAIN.slice(0, 12) } },
  }, { start: Date.parse("2026-12-21T17:00:00Z") });
  const out = await r.run();
  assert.equal(out.outcome, "released", out.detail);
  assert.ok(!r.calls.some((c) => c.url.includes("refs/heads/release") || c.url.includes("srv-prod0001")));
});

// ---------------------------------------------------------------------------------------------------------------------------------
// dry run

test("dry_run writes nothing: only GETs, and logs every write it would make", async () => {
  const r = rig(env({ DAEBOT_CC_RELEASE_MODE: "dry_run" }), happy());
  const out = await r.run();
  assert.equal(out.outcome, "would_release");
  assert.equal(r.writesMade().length, 0);
  assert.ok(r.calls.every((c) => c.method === "GET"));
  assert.deepEqual([...new Set(r.calls.map((c) => c.url.replace(/\?cc_release_check=.*/, "")))], [`${GH}/branches/main`, `${GH}/compare/release...${MAIN}`, `${WEB}/`, RENDER]);
  assert.equal(out.writes.length, 6);
  assert.equal(r.logs.filter((l) => / WOULD /.test(l)).length, 6);
  assert.ok(r.logs.some((l) => /WOULD PATCH .*refs\/heads\/release .*force: false/.test(l)));
  assert.ok(r.logs.some((l) => /step 7 check now: web/.test(l)));
  assert.equal(r.alerts.length, 0);
  noSecrets(r.logs, r.alerts);
});

test("dry_run needs only the GitHub token, and never alerts", async () => {
  const r = rig({ DAEBOT_CC_RELEASE_MODE: "dry_run", DAEBOT_CC_RELEASE_TARGETS: TARGETS_JSON, DAEBOT_CC_RELEASE_GITHUB_TOKEN: GH_TOKEN, DAEBOT_CC_RELEASE_ALERT_TO: "ops@example.com" }, happy({ [`GET ${GH}/compare/release...${MAIN}`]: { json: { ahead_by: 1, behind_by: 2, base_commit: { sha: REL } } } }));
  const out = await r.run();
  assert.equal(out.outcome, "refused");
  assert.equal(r.writesMade().length, 0);
  assert.equal(r.alerts.length, 0);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// lock and clock

test("lock: a second run while one holds the lock does not start; a 3-hour-old lock is taken over", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cc-lock-"));
  const held = acquireLock(dir, T315)!;
  assert.ok(held);
  const r = rig(env(), happy(), { stateDir: dir });
  assert.equal((await r.run()).outcome, "locked");
  assert.equal(r.calls.length, 0);
  held.release();
  assert.equal((await r.run()).outcome, "released");
  assert.ok(!existsSync(join(dir, "cc-release.lock")), "the lock is released after a run");
  writeFileSync(join(dir, "cc-release.lock"), JSON.stringify({ pid: 1, at: T315 - 4 * 3600_000 }));
  const r2 = rig(env(), happy(), { stateDir: dir });
  assert.equal((await r2.run()).outcome, "released");
});

test("clock: runs once at 3:15 AM ET, claims the slot before the run, never twice, skips a slot missed by the server", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cc-clock-"));
  let now = Date.parse("2026-12-21T08:00:00Z"); // 3:00 AM ET
  const runs: number[] = [];
  const cfg: CcReleaseConfig = loadCcReleaseConfig(env());
  const mk = () => new CcReleaseClock(cfg, {
    fetch: (async () => { throw new Error("no fetch in clock test"); }) as typeof fetch, sleep: async () => {}, now: () => now, log: () => {}, alert: async () => {}, stateDir: dir,
    run: async (c): Promise<RunResult> => {
      // the slot is already claimed on disk while the run is going on
      assert.ok(JSON.parse(readFileSync(join(dir, "cc-release-state.json"), "utf8")).nextDueAt > now);
      runs.push(now); return { outcome: "nothing", detail: "", mode: c.mode, target: c.target.name, writes: [] };
    },
  });
  const clock = mk();
  assert.equal(await clock.tick(), undefined);
  assert.equal(JSON.parse(readFileSync(join(dir, "cc-release-state.json"), "utf8")).nextDueAt, T315);
  now = T315 + 20_000;
  assert.equal((await clock.tick())?.outcome, "nothing");
  assert.equal((await clock.tick()), undefined);
  assert.equal(await mk().tick(), undefined, "a restarted process does not run the same night again");
  assert.deepEqual(runs, [T315 + 20_000]);
  // the server was down from before 3:15 until 5:00 the next night: that slot is skipped, not run late
  now = Date.parse("2026-12-22T10:00:00Z");
  assert.equal(await mk().tick(), undefined);
  assert.equal(runs.length, 1);
  assert.equal(JSON.parse(readFileSync(join(dir, "cc-release-state.json"), "utf8")).nextDueAt, Date.parse("2026-12-23T08:15:00Z"));
  // a clock with mode off never starts
  const offDeps = { fetch: (async () => { throw new Error("no fetch"); }) as typeof fetch, sleep: async () => {}, now: () => now, log: () => {}, alert: async () => {}, stateDir: dir };
  assert.equal(new CcReleaseClock(loadCcReleaseConfig({}), offDeps).start(), false);
});

test("clock: a broken /data never throws out of start() or tick(), and no run starts without a claimed slot", async () => {
  const base = mkdtempSync(join(tmpdir(), "cc-broken-"));
  const notADir = join(base, "file");
  writeFileSync(notADir, "x"); // stateDir under a FILE: every mkdir/write fails
  const logs: string[] = [];
  const alerts: string[] = [];
  let runs = 0;
  const clock = new CcReleaseClock(loadCcReleaseConfig(env()), {
    fetch: (async () => { throw new Error("no fetch"); }) as typeof fetch, sleep: async () => {}, now: () => T315 + 1000, log: (l) => logs.push(l),
    alert: async (_to, subject) => { alerts.push(subject); }, stateDir: join(notADir, "cc-release"), tickMs: 3_600_000,
    run: async (c) => { runs++; return { outcome: "nothing", detail: "", mode: c.mode, target: c.target.name, writes: [] }; },
  });
  assert.equal(clock.start(), true);
  clock.stop();
  const r = await clock.tick();
  assert.equal(r, undefined);
  assert.equal(runs, 0);
  assert.ok(logs.some((l) => /could not save the clock state/.test(l)));
  await new Promise((res) => setImmediate(res));
  assert.equal(alerts.filter((a) => /clock state not saved/.test(a)).length, 1, "alerted once");
});

test("clock: a crashing run is alerted with secrets scrubbed, and the slot is still recorded", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cc-crash-"));
  writeFileSync(join(dir, "cc-release-state.json"), JSON.stringify({ nextDueAt: T315 }));
  const logs: string[] = [];
  const alerts: { subject: string; body: string }[] = [];
  const clock = new CcReleaseClock(loadCcReleaseConfig(env()), {
    fetch: (async () => { throw new Error("no fetch"); }) as typeof fetch, sleep: async () => {}, now: () => T315 + 1000, log: (l) => logs.push(l),
    alert: async (_to, subject, body) => { alerts.push({ subject, body }); }, stateDir: dir,
    run: async () => { throw new Error(`boom with ${GH_TOKEN} and ${INTERNAL}`); },
  });
  const r = await clock.tick();
  assert.equal(r?.outcome, "failed");
  assert.equal(alerts.length, 1);
  noSecrets(logs, alerts);
  assert.equal(JSON.parse(readFileSync(join(dir, "cc-release-state.json"), "utf8")).lastRun.slot, T315);
});

test("clock start: a leftover lock or a claimed slot with no result raises a 'run was cut off' alert", async () => {
  const mk = (dir: string, alerts: string[]) => new CcReleaseClock(loadCcReleaseConfig(env()), {
    fetch: (async () => { throw new Error("no fetch"); }) as typeof fetch, sleep: async () => {}, now: () => T315 - 3600_000, log: () => {},
    alert: async (_to, subject) => { alerts.push(subject); }, stateDir: dir, tickMs: 3_600_000,
  });
  const d1 = mkdtempSync(join(tmpdir(), "cc-cut1-"));
  writeFileSync(join(d1, "cc-release.lock"), JSON.stringify({ pid: 1, at: T315 }));
  const a1: string[] = []; const c1 = mk(d1, a1); c1.start(); c1.stop();
  const d2 = mkdtempSync(join(tmpdir(), "cc-cut2-"));
  writeFileSync(join(d2, "cc-release-state.json"), JSON.stringify({ nextDueAt: T315 + 86_400_000, claimedSlot: T315, lastRun: { slot: T315 - 86_400_000 } }));
  const a2: string[] = []; const c2 = mk(d2, a2); c2.start(); c2.stop();
  const d3 = mkdtempSync(join(tmpdir(), "cc-cut3-"));
  writeFileSync(join(d3, "cc-release-state.json"), JSON.stringify({ nextDueAt: T315 + 86_400_000, claimedSlot: T315, lastRun: { slot: T315 } }));
  const a3: string[] = []; const c3 = mk(d3, a3); c3.start(); c3.stop();
  await new Promise((res) => setImmediate(res));
  assert.equal(a1.filter((a) => /cut off/.test(a)).length, 1);
  assert.equal(a2.filter((a) => /cut off/.test(a)).length, 1);
  assert.equal(a3.length, 0, "a finished run raises nothing");
});
