// Tester-only deployments (sandbox.daebot.live): DAEBOT_ACCESS_ALLOWLIST gates every page and API, DAEBOT_ENV labels the deployment.
// Production (both unset) must behave exactly as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startGateway } from "../../src/gateway/index.ts";
import { DailyCostCap, issueSession } from "../../src/hosted.ts";
import { createAuthContext } from "../../src/auth/index.ts";
import { createRuntime } from "../../src/runtime.ts";
import { createFileStore } from "../../src/persist.ts";
import { BootCache } from "../../src/mind/boot-cache.ts";
import { accessGateFromEnv, accessOpenPath, accessSelfAuthPath, deploymentEnv, injectEnvBanner, accessDeniedPage } from "../../src/access.ts";
import { OWNER } from "../../src/auth/users.ts";
import { baseCfg, FakeProvider } from "../core/helpers.ts";
import { startFakeMind } from "./fake-mind.ts";
import type { FakeMind } from "./fake-mind.ts";
import { http, tmpStatic } from "./helpers.ts";

const rnd = () => randomBytes(18).toString("hex"); // throwaway test values
const H = { host: "sandbox.daebot.live", "x-forwarded-proto": "https" };
const PAGE = { ...H, accept: "text/html,application/xhtml+xml" };
const cookieOf = (r: { headers: Record<string, string | string[] | undefined> }) =>
  String(([] as string[]).concat(r.headers["set-cookie"] as string[]).find((c) => c.startsWith("mc_session="))).split(";")[0];

interface Rig {
  gw: Awaited<ReturnType<typeof startGateway>>;
  fake: FakeMind;
  token: string;
  keys: { alice: string; bob: string; boss: string };
  close(): Promise<void>;
}

async function rig(env: Record<string, string> = {}, o: { token?: string; dir?: string; secret?: string } = {}): Promise<Rig> {
  const keys = { alice: "mind_" + rnd(), bob: "mind_" + rnd(), boss: "mind_" + rnd() };
  const fake = await startFakeMind({ [keys.alice]: "alice", [keys.bob]: "bob", [keys.boss]: "boss" });
  const st = tmpStatic();
  writeFileSync(join(st.dir, "index.html"), "<!doctype html><html><head><title>Daebot</title></head><body><header>app</header></body></html>");
  for (const [f, c] of [["login.html", "<!doctype html><html><head><title>Sign in · Daebot</title></head><body class=\"login-body\">login</body></html>"], ["login.js", "export {}"], ["login.css", "body{}"], ["favicon.svg", "<svg/>"]]) writeFileSync(join(st.dir, f), c);
  const token = o.token ?? rnd();
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), "daebot-access-"));
  const provider = new FakeProvider([{ text: "hi there" }]);
  const hostedOpts = { token, allowedHosts: ["sandbox.daebot.live", "localhost"] };
  const cfg = baseCfg({ mindBaseUrl: fake.base, mindApiKey: "server-owner-key-" + rnd() });
  const globalCap = new DailyCostCap(50);
  const sessionStore = createFileStore(dir);
  const bootCache = new BootCache();
  const ownerRuntime = createRuntime(cfg, { provider, store: sessionStore, bootCache, hosted: { dailyUsdCap: 50, sharedCap: globalCap, exempt: true } });
  const fullEnv: NodeJS.ProcessEnv = { DATA_DIR: dir, DAEBOT_SECRET_KEY: o.secret ?? rnd() + rnd(), DAEBOT_ADMINS: "boss", MIND_OAUTH_BASE_URL: fake.url, DAEBOT_PUBLIC_URL: "https://sandbox.daebot.live", ...env };
  const auth = createAuthContext({ env: fullEnv, cfg, hosted: hostedOpts, ownerRuntime, globalCap, provider, sessionStore, bootCache });
  const gw = await startGateway({
    runtime: ownerRuntime, port: 0, host: "127.0.0.1", staticDir: st.dir, hosted: hostedOpts, auth, sessionStore,
    access: accessGateFromEnv(fullEnv) ?? null, deployEnv: deploymentEnv(fullEnv) ?? null,
  });
  return { gw, fake, token, keys, close: async () => { await gw.close(); await fake.close(); } };
}

const keyLogin = (r: Rig, key: string) => http(r.gw.url, "POST", "/auth/key", { headers: H, body: { key } });

// ---------- pure helpers ----------
test("deploymentEnv: a short lowercase label; unset, production names and junk mean production", () => {
  assert.equal(deploymentEnv({}), undefined);
  assert.equal(deploymentEnv({ DAEBOT_ENV: "" }), undefined);
  assert.equal(deploymentEnv({ DAEBOT_ENV: "production" }), undefined);
  assert.equal(deploymentEnv({ DAEBOT_ENV: "Prod" }), undefined);
  assert.equal(deploymentEnv({ DAEBOT_ENV: " Sandbox " }), "sandbox");
  assert.equal(deploymentEnv({ DAEBOT_ENV: "staging-2" }), "staging-2");
  assert.equal(deploymentEnv({ DAEBOT_ENV: "<script>" }), undefined);
  assert.equal(deploymentEnv({ DAEBOT_ENV: "x".repeat(40) }), undefined);
});

test("accessGateFromEnv: off when unset; the list plus DAEBOT_ADMINS, case-insensitive; the owner login always passes", () => {
  assert.equal(accessGateFromEnv({}), undefined);
  assert.equal(accessGateFromEnv({ DAEBOT_ACCESS_ALLOWLIST: " , " }), undefined);
  const g = accessGateFromEnv({ DAEBOT_ACCESS_ALLOWLIST: "Alice, carol", DAEBOT_ADMINS: "Boss" })!;
  assert.ok(g.allowsUsername("alice") && g.allowsUsername("ALICE") && g.allowsUsername("carol") && g.allowsUsername("boss"));
  assert.ok(!g.allowsUsername("bob"));
  assert.ok(g.allows(OWNER));
  assert.ok(!g.allows({ id: "u_x", username: "bob", tier: "staff", owner: false }));
});

test("open and self-authenticating paths are exactly the sign-in flow, health and the key/secret routes", () => {
  for (const p of ["/health", "/robots.txt", "/login", "/auth/mind/start", "/auth/mind/callback", "/auth/key", "/logout"]) assert.ok(accessOpenPath(p), p);
  for (const p of ["/", "/sessions", "/auth/me", "/ws", "/bots", "/admin/mistakes"]) assert.ok(!accessOpenPath(p), p);
  for (const p of ["/api/agent/turn", "/api/sync/x", "/hooks/abc", "/canvas/view/t", "/mcp/oauth/callback"]) assert.ok(accessSelfAuthPath(p), p);
  for (const p of ["/sessions", "/", "/apps/x"]) assert.ok(!accessSelfAuthPath(p), p);
});

test("injectEnvBanner: banner after <body>, stylesheet in <head>, title prefixed; denied page escapes the username", () => {
  const out = injectEnvBanner("<html><head><title>Daebot</title></head><body class=\"a\"><p>x</p></body></html>", "sandbox");
  assert.match(out, /<title>\[SANDBOX\] Daebot<\/title>/);
  assert.match(out, /<link rel="stylesheet" href="\/env-banner.css"><\/head>/);
  assert.match(out, /<body class="a"><div class="daebot-env-banner"[^>]*>SANDBOX<\/div>/);
  assert.equal(injectEnvBanner("no body here", "sandbox"), "no body here");
  const page = accessDeniedPage("sandbox", "<b>evil</b>");
  assert.ok(!page.includes("<b>evil</b>"));
  assert.match(page, /Access is limited to approved testers/);
});

// ---------- the gateway ----------
test("sandbox: /health reports the env; sign-in page carries the banner and the testers notice; noindex everywhere", async () => {
  const r = await rig({ DAEBOT_ENV: "sandbox", DAEBOT_ACCESS_ALLOWLIST: "alice" });
  try {
    const h = await http(r.gw.url, "GET", "/health", { headers: H });
    assert.equal(h.status, 200);
    assert.equal(JSON.parse(h.body).env, "sandbox");
    assert.match(String(h.headers["x-robots-tag"]), /noindex/);
    const root = await http(r.gw.url, "GET", "/", { headers: PAGE });
    assert.equal(root.status, 200);
    assert.match(root.body, /class="daebot-env-banner"[^>]*>SANDBOX</);
    assert.match(root.body, /<title>\[SANDBOX\] Sign in/);
    assert.match(String(root.headers["x-robots-tag"]), /noindex/);
    const css = await http(r.gw.url, "GET", "/env-banner.css", { headers: H });
    assert.equal(css.status, 200);
    assert.match(String(css.headers["content-type"]), /text\/css/);
    const m = JSON.parse((await http(r.gw.url, "GET", "/auth/methods", { headers: H })).body);
    assert.equal(m.testers, true);
    assert.equal(m.env, "sandbox");
  } finally { await r.close(); }
});

test("sandbox: signed out, every page and API except sign-in and health is refused", async () => {
  const r = await rig({ DAEBOT_ENV: "sandbox", DAEBOT_ACCESS_ALLOWLIST: "alice" });
  try {
    for (const p of ["/sessions", "/bots", "/auth/me", "/apps/integrations", "/admin/mistakes", "/app.js"]) {
      const res = await http(r.gw.url, "GET", p, { headers: H });
      assert.equal(res.status, 401, p);
    }
    const page = await http(r.gw.url, "GET", "/studio-page", { headers: PAGE });
    assert.equal(page.status, 302);
    assert.equal(page.headers.location, "/");
    // The key-authenticated agent API applies the gate to the key's MIND username.
    const turn = await http(r.gw.url, "POST", "/api/agent/turn", { headers: { ...H, "x-mind-key": r.keys.bob }, body: { text: "hi" } });
    assert.equal(turn.status, 403);
    assert.match(turn.body, /approved testers/);
  } finally { await r.close(); }
});

test("sandbox: a MIND account not on the list cannot sign in; an allowlisted one and an admin can, and see the app with the banner", async () => {
  const r = await rig({ DAEBOT_ENV: "sandbox", DAEBOT_ACCESS_ALLOWLIST: "alice" });
  try {
    const bob = await keyLogin(r, r.keys.bob);
    assert.equal(bob.status, 403);
    assert.match(bob.body, /approved testers/);
    for (const key of [r.keys.alice, r.keys.boss]) {
      const ok = await keyLogin(r, key);
      assert.equal(ok.status, 200, ok.body);
      const cookie = cookieOf(ok);
      const app = await http(r.gw.url, "GET", "/", { headers: { ...PAGE, cookie } });
      assert.equal(app.status, 200);
      assert.match(app.body, /<header>app<\/header>/);
      assert.match(app.body, />SANDBOX</);
      assert.equal((await http(r.gw.url, "GET", "/sessions", { headers: { ...H, cookie } })).status, 200);
      assert.equal((await http(r.gw.url, "GET", "/auth/me", { headers: { ...H, cookie } })).status, 200);
    }
  } finally { await r.close(); }
});

test("sandbox: removing a user from the list locks out their existing session with the testers-only page; they can still sign out", async () => {
  const same = { token: rnd(), dir: mkdtempSync(join(tmpdir(), "daebot-access-")), secret: rnd() + rnd() };
  let cookie: string;
  const before = await rig({ DAEBOT_ENV: "sandbox", DAEBOT_ACCESS_ALLOWLIST: "alice,bob" }, same);
  try {
    const ok = await keyLogin(before, before.keys.bob);
    assert.equal(ok.status, 200, ok.body);
    cookie = cookieOf(ok);
    assert.equal((await http(before.gw.url, "GET", "/sessions", { headers: { ...H, cookie } })).status, 200);
  } finally { await before.close(); }
  // Same data dir, token and key: only the list changed (bob removed), as after editing DAEBOT_ACCESS_ALLOWLIST and redeploying.
  const after = await rig({ DAEBOT_ENV: "sandbox", DAEBOT_ACCESS_ALLOWLIST: "alice" }, same);
  try {
    const api = await http(after.gw.url, "GET", "/sessions", { headers: { ...H, cookie } });
    assert.equal(api.status, 403);
    assert.match(api.body, /approved testers/);
    const page = await http(after.gw.url, "GET", "/", { headers: { ...PAGE, cookie } });
    assert.equal(page.status, 403);
    assert.match(page.body, /This is the Daebot sandbox\. Access is limited to approved testers\./);
    assert.match(page.body, /signed in as <b>bob<\/b>/);
    assert.match(String(page.headers["content-security-policy"]), /default-src 'self'/);
    assert.equal((await http(after.gw.url, "GET", "/ws", { headers: { ...H, cookie } })).status, 403);
    const out = await http(after.gw.url, "POST", "/logout", { headers: { ...H, cookie }, body: {} });
    assert.equal(out.status, 200);
  } finally { await after.close(); }
});

test("sandbox: the owner access-code login always passes the gate", async () => {
  const r = await rig({ DAEBOT_ENV: "sandbox", DAEBOT_ACCESS_ALLOWLIST: "alice" });
  try {
    const owner = `mc_session=${issueSession(r.token).value}`;
    assert.equal((await http(r.gw.url, "GET", "/sessions", { headers: { ...H, cookie: owner } })).status, 200);
    const app = await http(r.gw.url, "GET", "/", { headers: { ...PAGE, cookie: owner } });
    assert.equal(app.status, 200);
    assert.match(app.body, /<header>app<\/header>/);
  } finally { await r.close(); }
});

test("production (no DAEBOT_ENV, no DAEBOT_ACCESS_ALLOWLIST): no banner, no env in /health, any MIND account may sign in", async () => {
  const r = await rig({});
  try {
    const h = JSON.parse((await http(r.gw.url, "GET", "/health", { headers: H })).body);
    assert.equal(h.env, undefined);
    const root = await http(r.gw.url, "GET", "/", { headers: PAGE });
    assert.equal(root.status, 200);
    assert.ok(!root.body.includes("daebot-env-banner"));
    assert.match(root.body, /<title>Sign in · Daebot<\/title>/);
    assert.equal((await http(r.gw.url, "GET", "/env-banner.css", { headers: H })).status, 401, "not served (and not public) in production");
    const m = JSON.parse((await http(r.gw.url, "GET", "/auth/methods", { headers: H })).body);
    assert.equal(m.testers, undefined);
    assert.equal(m.env, undefined);
    const bob = await keyLogin(r, r.keys.bob);
    assert.equal(bob.status, 200);
    assert.equal((await http(r.gw.url, "GET", "/sessions", { headers: { ...H, cookie: cookieOf(bob) } })).status, 200);
  } finally { await r.close(); }
});

test("a label without a gate (DAEBOT_ENV only) shows the banner but lets any MIND account in", async () => {
  const r = await rig({ DAEBOT_ENV: "staging" });
  try {
    assert.equal(JSON.parse((await http(r.gw.url, "GET", "/health", { headers: H })).body).env, "staging");
    assert.match((await http(r.gw.url, "GET", "/", { headers: PAGE })).body, />STAGING</);
    assert.equal((await keyLogin(r, r.keys.bob)).status, 200);
  } finally { await r.close(); }
});
