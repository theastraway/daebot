// The canvas app route on a hosted gateway: an app's files under /canvas/view/<ticket>/<path>, served to the frame's opaque origin
// (no cookie, Origin: null) with CORS for module scripts and a policy limited to the ticket's own path; another signed-in user gets
// nothing even holding the link; traversal and unknown files are 404; a page ticket still serves one strict page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startGateway } from "../../src/gateway/index.ts";
import { CANVAS_PRELUDE } from "../../src/gateway/canvas.ts";
import { DailyCostCap } from "../../src/hosted.ts";
import { createAuthContext } from "../../src/auth/index.ts";
import { createRuntime } from "../../src/runtime.ts";
import { createFileStore } from "../../src/persist.ts";
import { BootCache } from "../../src/mind/boot-cache.ts";
import { baseCfg, FakeProvider } from "../core/helpers.ts";
import { startFakeMind } from "./fake-mind.ts";
import { http, tmpStatic } from "./helpers.ts";

const rnd = () => randomBytes(18).toString("hex"); // throwaway test values
const H = { host: "daebot.live", "x-forwarded-proto": "https" };
const cookieOf = (r: { headers: Record<string, string | string[] | undefined> }) =>
  String(([] as string[]).concat(r.headers["set-cookie"] as string[]).find((c) => c.startsWith("mc_session="))).split(";")[0];

const APP = [
  { path: "index.html", content: '<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><a href="about.html">About</a><script type="module" src="js/main.js"></script></body></html>' },
  { path: "about.html", content: "<!doctype html><p>About</p>" },
  { path: "style.css", content: "body{color:red}" },
  { path: "js/main.js", content: "import { n } from './util.mjs'; document.body.dataset.n = String(n);" },
  { path: "js/util.mjs", content: "export const n = 42;" },
];

test("hosted: an app's files are served per ticket, to the frame only, with CORS and a ticket-scoped policy", async () => {
  const keys = { alice: "mind_" + rnd(), bob: "mind_" + rnd() };
  const fake = await startFakeMind({ [keys.alice]: "alice", [keys.bob]: "bob" });
  const st = tmpStatic();
  const dir = mkdtempSync(join(tmpdir(), "daebot-canvas-"));
  const hostedOpts = { token: rnd(), allowedHosts: ["daebot.live", "localhost"] };
  const cfg = baseCfg({ mindBaseUrl: fake.base, mindApiKey: "server-owner-key-" + rnd() });
  const provider = new FakeProvider([{ text: "hi" }]);
  const globalCap = new DailyCostCap(50);
  const sessionStore = createFileStore(dir);
  const bootCache = new BootCache();
  const ownerRuntime = createRuntime(cfg, { provider, store: sessionStore, bootCache, hosted: { dailyUsdCap: 50, sharedCap: globalCap, exempt: true } });
  const env: NodeJS.ProcessEnv = { DATA_DIR: dir, DAEBOT_SECRET_KEY: rnd() + rnd(), MIND_OAUTH_BASE_URL: fake.url, DAEBOT_PUBLIC_URL: "https://daebot.live" };
  const auth = createAuthContext({ env, cfg, hosted: hostedOpts, ownerRuntime, globalCap, provider, sessionStore, bootCache });
  const gw = await startGateway({ runtime: ownerRuntime, port: 0, host: "127.0.0.1", staticDir: st.dir, hosted: hostedOpts, auth, sessionStore });
  try {
    const alice = cookieOf(await http(gw.url, "POST", "/auth/key", { headers: H, body: { key: keys.alice } }));
    const bob = cookieOf(await http(gw.url, "POST", "/auth/key", { headers: H, body: { key: keys.bob } }));
    assert.equal((await http(gw.url, "POST", "/canvas/ticket", { headers: H, body: { kind: "app", files: APP, title: "A" } })).status, 401, "minting needs a sign-in");
    const mint = await http(gw.url, "POST", "/canvas/ticket", { headers: { ...H, cookie: alice }, body: { kind: "app", files: APP, title: "A" } });
    assert.equal(mint.status, 200);
    const url = JSON.parse(mint.body).url as string;
    assert.match(url, /^\/canvas\/view\/[\w-]{20,}\/index\.html$/);
    const base = url.slice(0, -"index.html".length);

    // The frame's own requests: no cookie; module scripts carry Origin: null.
    const page = await http(gw.url, "GET", url, { headers: H });
    assert.equal(page.status, 200);
    assert.match(String(page.headers["content-type"]), /^text\/html/);
    const csp = String(page.headers["content-security-policy"]);
    assert.ok(csp.includes(`script-src 'unsafe-inline' https://daebot.live${base};`), csp);
    assert.match(csp, /connect-src 'none'/);
    assert.equal(page.headers["x-content-type-options"], "nosniff");
    const mod = await http(gw.url, "GET", `${base}js/util.mjs`, { headers: { ...H, origin: "null" } });
    assert.equal(mod.status, 200, "a module import from the opaque origin is not refused by the Origin check");
    assert.equal(mod.headers["access-control-allow-origin"], "*");
    assert.match(String(mod.headers["content-type"]), /^text\/javascript/);
    assert.equal(mod.body, "export const n = 42;");
    // An html file is served with the canvas prelude first (gateway/canvas.ts CANVAS_PRELUDE: storage that works in the opaque origin).
    assert.equal((await http(gw.url, "GET", `${base}about.html`, { headers: H })).body, `<!doctype html>${CANVAS_PRELUDE}<p>About</p>`);
    assert.match(String((await http(gw.url, "GET", `${base}style.css`, { headers: H })).headers["content-type"]), /^text\/css/);
    assert.equal((await http(gw.url, "GET", `${base}js/main.js`, { headers: { ...H, cookie: alice } })).status, 200, "the owner's own visit");

    // Nobody else, and nothing else.
    assert.equal((await http(gw.url, "GET", url, { headers: { ...H, cookie: bob } })).status, 404, "another signed-in user, even holding the link");
    for (const bad of ["../../health", "%2e%2e/%2e%2e/health", "js/../../index.html", ".git/config", "missing.js"]) {
      const r = await http(gw.url, "GET", `${base}${bad}`, { headers: H });
      assert.notEqual(r.status, 200, bad);
    }
    assert.equal((await http(gw.url, "GET", "/canvas/view/not-a-ticket/index.html", { headers: H })).status, 404);
    assert.equal((await http(gw.url, "POST", `${base}index.html`, { headers: H })).status, 405);
    const bare = await http(gw.url, "GET", base.slice(0, -1), { headers: H });
    assert.equal(bare.status, 302);
    assert.equal(bare.headers.location, url);

    // A plain page canvas is unchanged: one strict page, no files under it.
    const p = JSON.parse((await http(gw.url, "POST", "/canvas/ticket", { headers: { ...H, cookie: alice }, body: { kind: "html", content: "<p>hi</p>", title: "P" } })).body).url as string;
    assert.match(p, /^\/canvas\/view\/[\w-]+$/);
    const pg = await http(gw.url, "GET", p, { headers: H });
    assert.equal(pg.status, 200);
    assert.match(String(pg.headers["content-security-policy"]), /^default-src 'none'; script-src 'unsafe-inline'; style-src/);
    assert.equal(pg.headers["access-control-allow-origin"], undefined);
    assert.equal((await http(gw.url, "GET", `${p}/index.html`, { headers: H })).status, 404);
  } finally {
    await gw.close(); await fake.close();
  }
});
