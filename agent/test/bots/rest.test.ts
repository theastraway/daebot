// REST for bots, models and bot-aware sessions: hosted (two users + the owner login) and local mode. Fake MIND on localhost only.
process.env.DAEBOT_FOCUSED_CONTEXT = "0"; // these assertions are about the full (pre-focus) prompt and tool set; test/core/focused-context.test.ts covers the focused path
process.env.DAEBOT_BOTS_ENABLED = "1"; // the Bots feature flag (default off)
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAuthContext } from "../../src/auth/index.ts";
import { startGateway } from "../../src/gateway/index.ts";
import { DailyCostCap } from "../../src/hosted.ts";
import { createRuntime } from "../../src/runtime.ts";
import { createFileStore } from "../../src/persist.ts";
import { MindCredits } from "../../src/provider/mind.ts";
import { BootCache } from "../../src/mind/boot-cache.ts";
import { FakeProvider, baseCfg } from "../core/helpers.ts";
import { startFakeMind } from "../gateway/fake-mind.ts";
import { auth as bearer, http, parseSse, tmpStatic } from "../gateway/helpers.ts";

const rnd = () => randomBytes(18).toString("hex");
const H = { host: "daebot.live", "x-forwarded-proto": "https" };
const cookieOf = (r: { headers: Record<string, string | string[] | undefined> }) =>
  String(([] as string[]).concat(r.headers["set-cookie"] as string[]).find((c) => c.startsWith("mc_session="))).split(";")[0];

const MODELS = [
  { id: "vendor/big", name: "Big paid model", tier: "premium" },
  { id: "vendor/small", name: "Small paid model", tier: "budget" },
  { id: "vendor/free-one:free", name: "A free model", tier: "free" },
];

async function rig() {
  const keys = { alice: "mind_" + rnd(), bob: "mind_" + rnd() };
  const fake = await startFakeMind({ [keys.alice]: "alice", [keys.bob]: "bob" });
  fake.models = MODELS;
  const st = tmpStatic();
  for (const [f, c] of [["login.html", "<!doctype html><title>login</title>"], ["login.js", "export {}"], ["login.css", "body{}"], ["favicon.svg", "<svg/>"]]) writeFileSync(join(st.dir, f), c);
  const dir = mkdtempSync(join(tmpdir(), "bots-rest-"));
  const token = rnd();
  const provider = new FakeProvider([{ text: "hi there" }]);
  const hostedOpts = { token, allowedHosts: ["daebot.live", "localhost"] };
  const cfg = baseCfg({ mindBaseUrl: fake.base, mindApiKey: "server-owner-key-" + rnd(), freeModel: "vendor/free-one:free" });
  const globalCap = new DailyCostCap(50);
  const sessionStore = createFileStore(dir);
  const bootCache = new BootCache();
  const credits = new MindCredits({ mindBaseUrl: fake.base });
  const bots = { dir, bus: {} };
  const ownerRuntime = createRuntime(cfg, { provider, store: sessionStore, bootCache, bots, hosted: { dailyUsdCap: 50, sharedCap: globalCap, exempt: true } });
  const env: NodeJS.ProcessEnv = { DATA_DIR: dir, DAEBOT_SECRET_KEY: rnd() + rnd(), MIND_OAUTH_BASE_URL: fake.url, DAEBOT_PUBLIC_URL: "https://daebot.live" };
  const authCtx = createAuthContext({ env, cfg, hosted: hostedOpts, ownerRuntime, globalCap, provider, sessionStore, bootCache, credits, bots });
  const gw = await startGateway({ runtime: ownerRuntime, cfg, port: 0, host: "127.0.0.1", staticDir: st.dir, hosted: hostedOpts, auth: authCtx, sessionStore, bots });
  const login = async (key: string) => {
    const r = await http(gw.url, "POST", "/auth/key", { headers: H, body: { key } });
    assert.equal(r.status, 200, r.body);
    return { ...H, cookie: cookieOf(r) };
  };
  const call = async (who: Record<string, string>, method: string, path: string, body?: unknown) => {
    const r = await http(gw.url, method, path, { headers: who, body });
    return { status: r.status, json: r.body && r.headers["content-type"]?.toString().includes("json") ? JSON.parse(r.body) : r.body, raw: r.body };
  };
  return { gw, fake, keys, provider, credits, cfg, dir, login, call, authCtx, close: async () => { await gw.close(); await fake.close(); } };
}

test("bots REST happy path: create, list, patch, instructions, sessions by bot, delete; keys never appear", async () => {
  const r = await rig();
  try {
    const alice = await r.login(r.keys.alice);
    const c = await r.call(alice, "POST", "/bots", { slug: "sales", name: "Sales", purpose: "pipeline", color: "#aabbcc" });
    assert.equal(c.status, 201, c.raw);
    const bot = c.json.bot;
    assert.match(bot.id, /^b_[0-9a-f]{12}$/);
    assert.equal(bot.slug, "sales");
    assert.equal(bot.color, "#aabbcc");
    assert.ok(r.fake.bots.get("alice")!.has("sales"), "MIND was asked to create the workspace first");
    const post = r.fake.seen.find((x) => x.method === "POST" && x.path === "/developer/v1/bots")!;
    assert.equal(post.key, r.keys.alice, "created with the user's MAIN key");
    assert.deepEqual(post.body, { slug: "sales", label: "Sales" });
    assert.equal(post.bot, undefined);

    let list = await r.call(alice, "GET", "/bots");
    assert.deepEqual(list.json.bots.map((b: any) => b.slug), ["sales"]);

    const p = await r.call(alice, "PATCH", `/bots/${bot.id}`, { name: "Sales Lead", purpose: "owns revenue" });
    assert.equal(p.status, 200);
    assert.equal(p.json.bot.name, "Sales Lead");
    assert.equal((await r.call(alice, "GET", `/bots/${bot.id}`)).json.bot.purpose, "owns revenue");

    assert.equal((await r.call(alice, "GET", `/bots/${bot.id}/instructions`)).json.instructions, "");
    const put = await r.call(alice, "PUT", `/bots/${bot.id}/instructions`, { instructions: "# Sales\nBe brief." });
    assert.equal(put.status, 200);
    assert.equal((await r.call(alice, "GET", `/bots/${bot.id}/instructions`)).json.instructions, "# Sales\nBe brief.");

    // a thread of the bot: hidden from the default list, shown with ?bot=
    const plain = await r.call(alice, "POST", "/sessions", { surface: "web" });
    const bt = await r.call(alice, "POST", "/sessions", { surface: "web", bot: bot.id, title: "Deals" });
    assert.equal(bt.status, 200, bt.raw);
    for (const id of [plain.json.sessionId, bt.json.sessionId]) {
      const send = await http(r.gw.url, "POST", `/sessions/${id}/send`, { headers: alice, body: { text: "hello" } });
      assert.equal(send.status, 200);
      assert.equal(parseSse(send.body).at(-1)!.type, "done");
    }
    const all = await r.call(alice, "GET", "/sessions");
    assert.deepEqual(all.json.sessions.map((s: any) => s.id), [plain.json.sessionId], "bot threads are not in the default list");
    const mine = await r.call(alice, "GET", `/sessions?bot=${bot.id}`);
    assert.deepEqual(mine.json.sessions.map((s: any) => [s.id, s.bot]), [[bt.json.sessionId, bot.id]]);
    assert.deepEqual((await r.call(alice, "GET", "/sessions?bot=b_000000000000")).json.sessions, []);
    // the bot thread read the BOT's MIND at boot
    assert.ok(r.fake.seen.some((x) => x.path === "/developer/v1/context" && x.bot === "sales" && x.key === r.keys.alice));

    const del = await r.call(alice, "DELETE", `/bots/${bot.id}`);
    assert.equal(del.status, 200);
    assert.ok(!r.fake.bots.get("alice")!.has("sales"), "MIND deleted the workspace");
    assert.equal((await r.call(alice, "GET", "/bots")).json.bots.length, 0);
    assert.equal((await r.call(alice, "GET", `/bots/${bot.id}`)).status, 404);

    // nothing in any response leaks a key
    for (const text of [c.raw, list.raw, p.raw, put.raw, all.raw, mine.raw]) assert.ok(!/mind_[A-Za-z0-9_-]{12,}/.test(text) && !text.includes(r.keys.alice));
  } finally { await r.close(); }
});

test("bots REST errors: 401, bad slug, duplicate, plan limit 402 (with upgrade info), too-large DAEBOT.md, bad bodies", async () => {
  const r = await rig();
  try {
    assert.equal((await r.call(H, "GET", "/bots")).status, 401);
    assert.equal((await r.call(H, "POST", "/bots", { slug: "x" })).status, 401);
    const alice = await r.login(r.keys.alice);
    for (const slug of ["Bad Slug", "main", "", "x".repeat(33)]) {
      const e = await r.call(alice, "POST", "/bots", slug === "" ? {} : { slug });
      assert.equal(e.status, 400, slug);
      assert.equal(e.json.error, slug === "" ? "name_required" : "bad_slug");
    }
    assert.equal((await r.call(alice, "POST", "/bots", { slug: "ops" })).status, 201);
    const dup = await r.call(alice, "POST", "/bots", { slug: "ops" });
    assert.equal(dup.status, 409);
    assert.equal(dup.json.error, "duplicate");
    r.fake.botLimit = 1;
    const lim = await r.call(alice, "POST", "/bots", { slug: "second" });
    assert.equal(lim.status, 402);
    assert.deepEqual([lim.json.error, lim.json.limit, lim.json.tier, lim.json.upgradeUrl], ["bot_limit", 1, "free", "https://m-i-n-d.ai/#/billing"]);
    assert.equal((await r.call(alice, "GET", "/bots")).json.bots.length, 1, "nothing was created locally");
    const id = (await r.call(alice, "GET", "/bots")).json.bots[0].id;
    const big = await r.call(alice, "PUT", `/bots/${id}/instructions`, { instructions: "x".repeat(8 * 1024 + 1) });
    assert.equal(big.status, 413);
    assert.equal((await r.call(alice, "PUT", `/bots/${id}/instructions`, { instructions: 5 })).status, 400);
    assert.equal((await r.call(alice, "PATCH", `/bots/${id}`, { color: "red" })).status, 400);
    // faces: allowlisted personality ids only, on create and on edit; old bots report face null
    assert.equal((await r.call(alice, "GET", `/bots/${id}`)).json.bot.face, null);
    const badFace = await r.call(alice, "PATCH", `/bots/${id}`, { face: "evil" });
    assert.equal(badFace.status, 400);
    assert.equal(badFace.json.error, "bad_face");
    assert.equal((await r.call(alice, "PATCH", `/bots/${id}`, { face: "coach", color: "#2dd4bf" })).json.bot.face, "coach");
    assert.equal((await r.call(alice, "GET", "/bots")).json.bots[0].face, "coach");
    assert.equal((await r.call(alice, "PATCH", `/bots/${id}`, { face: "" })).json.bot.face, null);
    assert.equal((await r.call(alice, "PATCH", `/bots/${id}`, { name: "  " })).status, 400);
    assert.equal((await r.call(alice, "PUT", "/bots", {})).status, 405);
    assert.equal((await r.call(alice, "POST", "/sessions", { surface: "web", bot: "b_000000000000" })).status, 404);
    // MIND down: the list falls back to the local view
    r.fake.botsDown = true;
    assert.equal((await r.call(alice, "GET", "/bots")).json.bots.length, 1);
  } finally { await r.close(); }
});

test("ownership over REST: user B cannot see, read, change, delete or open a session on user A's bot (404)", async () => {
  const r = await rig();
  try {
    const alice = await r.login(r.keys.alice);
    const bob = await r.login(r.keys.bob);
    const bot = (await r.call(alice, "POST", "/bots", { slug: "secret", name: "Secret" })).json.bot;
    await r.call(alice, "PUT", `/bots/${bot.id}/instructions`, { instructions: "alice only" });
    assert.deepEqual((await r.call(bob, "GET", "/bots")).json.bots, []);
    for (const [m, path, body] of [
      ["GET", `/bots/${bot.id}`], ["PATCH", `/bots/${bot.id}`, { name: "pwn" }], ["DELETE", `/bots/${bot.id}`],
      ["GET", `/bots/${bot.id}/instructions`], ["PUT", `/bots/${bot.id}/instructions`, { instructions: "pwn" }],
    ] as [string, string, unknown?][]) {
      const x = await r.call(bob, m, path, body);
      assert.equal(x.status, 404, `${m} ${path}`);
      assert.ok(!x.raw.includes("alice only"));
    }
    assert.equal((await r.call(bob, "POST", "/sessions", { surface: "web", bot: bot.id })).status, 404);
    // bob creates his own bot with the same slug: allowed (per-user namespace), and it does not touch alice's
    assert.equal((await r.call(bob, "POST", "/bots", { slug: "secret" })).status, 201);
    assert.equal((await r.call(alice, "GET", `/bots/${bot.id}/instructions`)).json.instructions, "alice only");
    // and a bot thread of alice's is invisible / forbidden for bob
    const t = await r.call(alice, "POST", "/sessions", { surface: "web", bot: bot.id });
    assert.equal((await r.call(bob, "POST", "/sessions", { surface: "web", resumeId: t.json.sessionId })).status, 403);
    assert.deepEqual((await r.call(bob, "GET", `/sessions?bot=${bot.id}`)).json.sessions, []);
  } finally { await r.close(); }
});

test("models: GET /models proxies MIND's list with free/allowed flags; per-session model on open and PATCH; per-user default", async () => {
  const r = await rig();
  try {
    const alice = await r.login(r.keys.alice);
    const m = await r.call(alice, "GET", "/models");
    assert.equal(m.status, 200);
    assert.equal(m.json.source, "mind");
    assert.deepEqual(m.json.models, [
      { id: "openrouter/free", name: "Free Auto — best free model", free: true, allowed: true },
      { id: "vendor/big", name: "Big paid model", free: false, allowed: true },
      { id: "vendor/small", name: "Small paid model", free: false, allowed: true },
      { id: "vendor/free-one:free", name: "A free model", free: true, allowed: true },
    ]);
    assert.equal(m.json.default, "m/default");
    assert.equal(r.fake.seen.filter((x) => x.path === "/developer/v1/profile/models")[0].key, r.keys.alice);

    const s = await r.call(alice, "POST", "/sessions", { surface: "web", model: "vendor/big" });
    assert.equal(s.status, 200, s.raw);
    const id = s.json.sessionId;
    await http(r.gw.url, "POST", `/sessions/${id}/send`, { headers: alice, body: { text: "one" } });
    assert.equal(r.provider.requests.at(-1)!.model, "vendor/big");
    const patch = await r.call(alice, "PATCH", `/sessions/${id}`, { model: "vendor/small" });
    assert.equal(patch.status, 200, patch.raw);
    await http(r.gw.url, "POST", `/sessions/${id}/send`, { headers: alice, body: { text: "two" } });
    assert.equal(r.provider.requests.at(-1)!.model, "vendor/small", "the next turn runs on the new model");
    assert.equal((await r.call(alice, "GET", "/sessions")).json.sessions.find((x: any) => x.id === id).model, "vendor/small");
    await r.call(alice, "PATCH", `/sessions/${id}`, { model: null });
    await http(r.gw.url, "POST", `/sessions/${id}/send`, { headers: alice, body: { text: "three" } });
    assert.equal(r.provider.requests.at(-1)!.model, "m/default", "null = back to the default");
    // Continue with MIND Free: the switch is saved into the thread as a notice (it survives a reload); a plain pick says nothing
    assert.equal((await r.call(alice, "PATCH", `/sessions/${id}`, { model: "vendor/free-one:free", announce: "mind_free" })).status, 200);
    const notes = (await r.call(alice, "GET", `/sessions/${id}/history`)).json.events.filter((e: any) => e.type === "notice").map((e: any) => e.text);
    assert.ok(notes.includes("Switched to vendor/free-one:free. You're on MIND Free: free models are unlimited."), JSON.stringify(notes));
    await r.call(alice, "PATCH", `/sessions/${id}`, { model: "vendor/small" });
    assert.equal((await r.call(alice, "GET", `/sessions/${id}/history`)).json.events.filter((e: any) => e.type === "notice").length, notes.length);

    // errors
    assert.equal((await r.call(alice, "POST", "/sessions", { surface: "web", model: "not/in-the-list" })).status, 400);
    assert.equal((await r.call(alice, "POST", "/sessions", { surface: "web", model: "bad model!" })).status, 400);
    assert.equal((await r.call(alice, "PATCH", `/sessions/${id}`, {})).status, 400);
    assert.equal((await r.call(alice, "PATCH", "/sessions/nope", { model: "vendor/big" })).status, 404);
    const bob = await r.login(r.keys.bob);
    assert.equal((await r.call(bob, "PATCH", `/sessions/${id}`, { model: "vendor/big" })).status, 403);

    // the per-user default lives in the user's settings file and applies to new sessions
    assert.equal((await r.call(alice, "PUT", "/models/default", { model: "vendor/small" })).status, 200);
    assert.equal((await r.call(alice, "GET", "/models")).json.default, "vendor/small");
    assert.equal((await r.call(bob, "GET", "/models")).json.default, "m/default", "bob's default is his own");
    const fresh = await r.call(alice, "POST", "/sessions", { surface: "web" });
    await http(r.gw.url, "POST", `/sessions/${fresh.json.sessionId}/send`, { headers: alice, body: { text: "x" } });
    assert.equal(r.provider.requests.at(-1)!.model, "vendor/small");
    assert.equal((await r.call(alice, "PUT", "/models/default", { model: null })).status, 200);
    assert.equal((await r.call(alice, "PUT", "/models/default", { model: "ghost/model" })).status, 400);
    assert.equal((await r.call(alice, "GET", "/models")).json.default, "m/default");
  } finally { await r.close(); }
});

test("free plan with free usage left: paid models are allowed and the picker is told what is left", async () => {
  const r = await rig();
  try {
    const alice = await r.login(r.keys.alice);
    r.credits.note(r.keys.alice, { tier: "free", creditsRemaining: 10, upgradeUrl: "https://m-i-n-d.ai/#/billing" });
    const m = await r.call(alice, "GET", "/models");
    assert.equal(m.json.plan, "free_usage");
    assert.equal(m.json.freeUsage.left, 10);
    assert.ok(m.json.models.every((x: any) => x.allowed), "every model runs while free usage lasts");
    assert.equal((await r.call(alice, "POST", "/sessions", { surface: "web", model: "vendor/big" })).status, 200);
  } finally { await r.close(); }
});

test("free plan, free usage spent: only free models are allowed; anything else is a 402 with the upgrade link", async () => {
  const r = await rig();
  try {
    const alice = await r.login(r.keys.alice);
    r.credits.note(r.keys.alice, { tier: "free", creditsRemaining: 0, upgradeUrl: "https://m-i-n-d.ai/#/billing" });
    const m = await r.call(alice, "GET", "/models");
    assert.equal(m.json.plan, "free");
    assert.equal(m.json.freeUsage.left, 0);
    assert.deepEqual(m.json.models.map((x: any) => [x.id, x.allowed]), [["openrouter/free", true], ["vendor/big", false], ["vendor/small", false], ["vendor/free-one:free", true]]);
    const bad = await r.call(alice, "POST", "/sessions", { surface: "web", model: "vendor/big" });
    assert.equal(bad.status, 402);
    assert.equal(bad.json.error, "model_not_in_plan");
    assert.match(bad.json.message, /free plan/);
    assert.equal(bad.json.upgradeUrl, "https://m-i-n-d.ai/#/billing");
    assert.equal(bad.json.upgrade_url, "https://m-i-n-d.ai/#/billing");
    const ok = await r.call(alice, "POST", "/sessions", { surface: "web", model: "vendor/free-one:free" });
    assert.equal(ok.status, 200);
    assert.equal((await r.call(alice, "PATCH", `/sessions/${ok.json.sessionId}`, { model: "vendor/small" })).status, 403, "PATCH answers 403 for a locked model");
    assert.equal((await r.call(alice, "PUT", "/models/default", { model: "vendor/big" })).status, 402);
    assert.equal((await r.call(alice, "PUT", "/models/default", { model: "vendor/free-one:free" })).status, 200);
  } finally { await r.close(); }
});

test("MIND's model list unreachable: the catalog falls back to the configured models and the free model", async () => {
  const r = await rig();
  try {
    r.fake.models = undefined; // /profile/models now answers the generic {ok:true}
    const alice = await r.login(r.keys.alice);
    const m = await r.call(alice, "GET", "/models");
    assert.equal(m.json.source, "config");
    assert.deepEqual(m.json.models.map((x: any) => x.id).sort(), ["openrouter/free", "m/cheap", "m/default", "m/fallback", "vendor/free-one:free"].sort());
    assert.equal(m.json.models.find((x: any) => x.id === "vendor/free-one:free").free, true);
  } finally { await r.close(); }
});

test("local (non-hosted) mode: the owner principal works the same, bearer-token auth, bot_talk bus is wired", async () => {
  const key = "mind_" + rnd();
  const fake = await startFakeMind({ [key]: "pat" });
  const dir = mkdtempSync(join(tmpdir(), "bots-local-"));
  const provider = new FakeProvider([{ text: "hello" }]);
  const cfg = baseCfg({ mindBaseUrl: fake.base, mindApiKey: key });
  const bots: import("../../src/bots/types.ts").BotsContext = { dir, bus: {} };
  const runtime = createRuntime(cfg, { provider, store: createFileStore(dir), bots });
  const st = tmpStatic();
  const gw = await startGateway({ runtime, cfg, port: 0, staticDir: st.dir, tokenPath: join(dir, "tok"), bots });
  try {
    assert.ok(bots.bus.current, "startGateway set the late-bound bus");
    const a = bearer(gw.token);
    const c = await http(gw.url, "POST", "/bots", { headers: a, body: { slug: "helper", name: "Helper" } });
    assert.equal(c.status, 201, c.body);
    const id = JSON.parse(c.body).bot.id;
    assert.equal((await http(gw.url, "GET", "/bots")).status, 401);
    assert.deepEqual(JSON.parse((await http(gw.url, "GET", "/bots", { headers: a })).body).bots.map((b: any) => b.slug), ["helper"]);
    const s = JSON.parse((await http(gw.url, "POST", "/sessions", { headers: a, body: { surface: "web", bot: id } })).body);
    assert.ok(s.sessionId);
    assert.equal((await http(gw.url, "GET", `/sessions?bot=${id}`, { headers: a })).status, 200);
    // a gateway started WITHOUT a bots context answers 404 for the bots routes (no half-working feature)
    const bare = await startGateway({ runtime: createRuntime(cfg, { provider }), cfg, port: 0, staticDir: st.dir, tokenPath: join(dir, "tok2") });
    assert.equal((await http(bare.url, "GET", "/bots", { headers: bearer(bare.token) })).status, 404);
    await bare.close();
  } finally { await gw.close(); await fake.close(); }
});

test("the web UI's REST shapes: name-only create (slug derived), instructions {text,updatedAt}, live/busy, price_hint, 402 upgrade_url", async () => {
  const r = await rig();
  try {
    r.fake.models = [{ id: "vendor/big", name: "Big", tier: "premium", input_cost_per_million: 3, output_cost_per_million: 15 } as never, { id: "v/f:free", name: "F", tier: "free" }];
    const alice = await r.login(r.keys.alice);
    const a = await r.call(alice, "POST", "/bots", { name: "Quinn the Triager", purpose: "claims", instructions: "# Role\nTriage." });
    assert.equal(a.status, 201, a.raw);
    assert.equal(a.json.bot.slug, "quinn-the-triager");
    const b = await r.call(alice, "POST", "/bots", { name: "Quinn the Triager" });
    assert.equal(b.json.bot.slug, "quinn-the-triager-2", "a second bot with the same name gets a unique slug");
    assert.equal((await r.call(alice, "POST", "/bots", { name: "  " })).json.error, "name_required");
    const ins = await r.call(alice, "GET", `/bots/${a.json.bot.id}/instructions`);
    assert.equal(ins.json.text, "# Role\nTriage.");
    assert.equal(typeof ins.json.updatedAt, "number");
    const put = await r.call(alice, "PUT", `/bots/${a.json.bot.id}/instructions`, { text: "é".repeat(4097) });
    assert.equal(put.status, 413, "8 KB counted in UTF-8 bytes");
    assert.equal(put.json.error, "instructions_too_long");
    assert.equal((await r.call(alice, "PUT", `/bots/${a.json.bot.id}/instructions`, { text: "ok" })).status, 200);
    const t = await r.call(alice, "POST", "/sessions", { surface: "web", bot: a.json.bot.id });
    const rows = (await r.call(alice, "GET", "/bots")).json.bots;
    assert.deepEqual(rows.map((x: any) => [x.slug, x.live, x.busy]), [["quinn-the-triager", true, false], ["quinn-the-triager-2", false, false]]);
    for (const k of ["id", "slug", "name", "purpose", "color", "updatedAt"]) assert.ok(k in rows[0], k);
    const m = await r.call(alice, "GET", "/models");
    assert.equal(m.json.models.find((x: any) => x.id === "vendor/big").price_hint, "$3 / $15 per 1M");
    assert.equal(m.json.models.find((x: any) => x.id === "v/f:free").price_hint, undefined);
    r.fake.botLimit = 2;
    const lim = await r.call(alice, "POST", "/bots", { name: "Third" });
    assert.equal(lim.status, 402);
    assert.deepEqual([lim.json.error, lim.json.limit, lim.json.tier, lim.json.upgrade_url], ["bot_limit", 2, "free", "https://m-i-n-d.ai/#/billing"]);
    void t;
  } finally { await r.close(); }
});

test("DAEBOT_BOTS_ENABLED off: /bots* is 404, bot sessions refused, bot_talk and mind_tenants not offered, health says bots:false; /models still works", async () => {
  let on = true;
  const prev = process.env.DAEBOT_BOTS_ENABLED;
  const key = "mind_" + rnd();
  const fake = await startFakeMind({ [key]: "pat" });
  fake.models = MODELS;
  const dir = mkdtempSync(join(tmpdir(), "bots-flag-"));
  const provider = new FakeProvider([{ text: "ok" }]);
  const cfg = baseCfg({ mindBaseUrl: fake.base, mindApiKey: key });
  const bots = { dir, bus: {} };
  const runtime = createRuntime(cfg, { provider, store: createFileStore(dir), bots, botsEnabled: () => on });
  const st = tmpStatic();
  const gw = await startGateway({ runtime, cfg, port: 0, staticDir: st.dir, tokenPath: join(dir, "tok"), bots, botsEnabled: () => on });
  const a = bearer(gw.token);
  try {
    const health = async () => JSON.parse((await http(gw.url, "GET", "/health")).body).bots;
    assert.equal(await health(), true);
    const bot = JSON.parse((await http(gw.url, "POST", "/bots", { headers: a, body: { name: "Helper" } })).body).bot;
    const toolNames = async () => {
      const { sessionId } = JSON.parse((await http(gw.url, "POST", "/sessions", { headers: a, body: { surface: "web" } })).body);
      await http(gw.url, "POST", `/sessions/${sessionId}/send`, { headers: a, body: { text: "hi" } });
      return provider.requests.at(-1)!.tools.map((t) => t.name);
    };
    const onTools = await toolNames();
    assert.ok(onTools.includes("bot_talk") && onTools.includes("mind_tenants"));

    on = false;
    assert.equal(await health(), false);
    for (const [m, p, body] of [["GET", "/bots"], ["POST", "/bots", { name: "x" }], ["GET", `/bots/${bot.id}`], ["PUT", `/bots/${bot.id}/instructions`, { text: "x" }]] as [string, string, unknown?][]) {
      assert.equal((await http(gw.url, m, p, { headers: a, body })).status, 404, `${m} ${p}`);
    }
    assert.equal((await http(gw.url, "POST", "/sessions", { headers: a, body: { surface: "web", bot: bot.id } })).status, 404);
    const offTools = await toolNames();
    assert.ok(!offTools.includes("bot_talk") && !offTools.includes("mind_tenants"));
    assert.ok(offTools.includes("mind_query"), "the rest of the tools are untouched");
    const models = await http(gw.url, "GET", "/models", { headers: a });
    assert.equal(models.status, 200, "the model picker does not depend on the flag");
    assert.ok(JSON.parse(models.body).models.length >= 3);
    const sid = JSON.parse((await http(gw.url, "POST", "/sessions", { headers: a, body: { surface: "web", model: "vendor/big" } })).body).sessionId;
    assert.equal((await http(gw.url, "PATCH", `/sessions/${sid}`, { headers: a, body: { model: "vendor/small" } })).status, 200);
    on = true;
    assert.equal((await http(gw.url, "GET", "/bots", { headers: a })).status, 200, "flipping it back on needs no restart");
  } finally { process.env.DAEBOT_BOTS_ENABLED = prev; await gw.close(); await fake.close(); }
});

test("the flag defaults OFF when the env var is unset", async () => {
  const { botsEnabled } = await import("../../src/bots/flag.ts");
  assert.equal(botsEnabled({}), false);
  assert.equal(botsEnabled({ DAEBOT_BOTS_ENABLED: "0" }), false);
  assert.equal(botsEnabled({ DAEBOT_BOTS_ENABLED: "1" }), true);
  assert.equal(botsEnabled({ DAEBOT_BOTS_ENABLED: "true" }), true);
});

test("delete a session (purge): removes it and its saved transcript for the owner only; another user gets 403; unknown id 404; works after the live session is gone", async () => {
  const r = await rig();
  try {
    const alice = await r.login(r.keys.alice);
    const bob = await r.login(r.keys.bob);
    const mk = async (title: string) => {
      const s = await r.call(alice, "POST", "/sessions", { surface: "web", title });
      const send = await http(r.gw.url, "POST", `/sessions/${s.json.sessionId}/send`, { headers: alice, body: { text: "hello " + title } });
      assert.equal(send.status, 200);
      return s.json.sessionId as string;
    };
    const a = await mk("keep me"), b = await mk("delete me");
    assert.deepEqual((await r.call(alice, "GET", "/sessions")).json.sessions.map((s: any) => s.id).sort(), [a, b].sort());
    // another user: forbidden, and nothing is deleted
    assert.equal((await r.call(bob, "DELETE", `/sessions/${b}?purge=1`)).status, 403);
    assert.ok((await r.call(alice, "GET", `/sessions/${b}/history`)).json.events.length > 0);
    // the owner deletes it (live session)
    const d = await r.call(alice, "DELETE", `/sessions/${b}?purge=1`);
    assert.equal(d.status, 200, d.raw);
    assert.deepEqual((await r.call(alice, "GET", "/sessions")).json.sessions.map((s: any) => s.id), [a]);
    assert.equal((await r.call(alice, "GET", `/sessions/${b}/history`)).status, 404, "the transcript is gone, not just hidden");
    assert.equal((await r.call(alice, "DELETE", `/sessions/${b}?purge=1`)).status, 404, "deleting twice is a clean 404");
    assert.equal((await r.call(alice, "DELETE", `/sessions/nope-123?purge=1`)).status, 404);
    // a saved (not live) session can be deleted too
    await r.call(alice, "DELETE", `/sessions/${a}`); // plain DELETE only closes the live session
    assert.equal((await r.call(alice, "GET", "/sessions")).json.sessions.length, 1, "closing keeps the saved transcript");
    assert.equal((await r.call(bob, "DELETE", `/sessions/${a}?purge=1`)).status, 403);
    assert.equal((await r.call(alice, "DELETE", `/sessions/${a}?purge=1`)).status, 200);
    assert.deepEqual((await r.call(alice, "GET", "/sessions")).json.sessions, []);
  } finally { await r.close(); }
});

test("bot update + delete over REST: a new bot is on the latest; POST /bots/:id/update is idempotent and keeps DAEBOT.md; other users get 404; delete removes the bot MIND", async () => {
  const r = await rig();
  try {
    const alice = await r.login(r.keys.alice);
    const bob = await r.login(r.keys.bob);
    const bot = (await r.call(alice, "POST", "/bots", { slug: "ops", name: "Ops", instructions: "my own rules" })).json.bot;
    assert.equal(bot.updateAvailable, false);
    assert.equal(bot.version, bot.latestVersion);
    const up = await r.call(alice, "POST", `/bots/${bot.id}/update`);
    assert.equal(up.status, 200, up.raw);
    assert.equal(up.json.bot.updateAvailable, false);
    assert.equal((await r.call(alice, "GET", `/bots/${bot.id}/instructions`)).json.instructions, "my own rules", "the owner's DAEBOT.md is untouched");
    assert.equal((await r.call(alice, "GET", "/bots")).json.bots[0].latestVersion, bot.latestVersion);
    assert.equal((await r.call(bob, "POST", `/bots/${bot.id}/update`)).status, 404);
    assert.equal((await r.call(alice, "GET", `/bots/${bot.id}/update`)).status, 405);
    // delete: MIND is asked to delete the bot workspace (its data), the bot is gone from the list
    assert.ok(r.fake.bots.get("alice")!.has("ops"));
    assert.equal((await r.call(alice, "DELETE", `/bots/${bot.id}`)).status, 200);
    assert.ok(!r.fake.bots.get("alice")!.has("ops"), "the bot MIND was deleted");
    assert.deepEqual((await r.call(alice, "GET", "/bots")).json.bots, []);
  } finally { await r.close(); }
});

test("bot model override over REST: validated against the model list, pinned to that bot's threads only, header PATCH refused on a pinned thread, clearing works", async () => {
  const r = await rig();
  try {
    const alice = await r.login(r.keys.alice), bob = await r.login(r.keys.bob);
    const sales = (await r.call(alice, "POST", "/bots", { slug: "sales", name: "Sales" })).json.bot;
    const ops = (await r.call(alice, "POST", "/bots", { slug: "ops", name: "Ops" })).json.bot;
    assert.equal(sales.model, null);
    // validation: unknown to the list, malformed, wrong type
    assert.equal((await r.call(alice, "PATCH", `/bots/${sales.id}`, { model: "not/in-the-list" })).status, 400);
    assert.equal((await r.call(alice, "PATCH", `/bots/${sales.id}`, { model: "bad model!" })).status, 400);
    assert.equal((await r.call(alice, "PATCH", `/bots/${sales.id}`, { model: 5 })).status, 400);
    assert.equal((await r.call(alice, "GET", `/bots/${sales.id}`)).json.bot.model, null, "a refused model changes nothing");
    // another owner cannot set it
    assert.equal((await r.call(bob, "PATCH", `/bots/${sales.id}`, { model: "vendor/big" })).status, 404);
    // set it
    const set = await r.call(alice, "PATCH", `/bots/${sales.id}`, { model: "vendor/big" });
    assert.equal(set.status, 200, set.raw);
    assert.equal(set.json.bot.model, "vendor/big");
    assert.equal((await r.call(alice, "GET", "/bots")).json.bots.find((b: any) => b.id === sales.id).model, "vendor/big");
    // a rename keeps it
    assert.equal((await r.call(alice, "PATCH", `/bots/${sales.id}`, { name: "Sales 2" })).json.bot.model, "vendor/big");
    const turn = async (id: string, text: string) => { await http(r.gw.url, "POST", `/sessions/${id}/send`, { headers: alice, body: { text } }); return r.provider.requests.at(-1)!.model; };
    const botThread = (await r.call(alice, "POST", "/sessions", { surface: "web", bot: sales.id })).json.sessionId;
    const opsThread = (await r.call(alice, "POST", "/sessions", { surface: "web", bot: ops.id, model: "vendor/small" })).json.sessionId;
    const main = (await r.call(alice, "POST", "/sessions", { surface: "web", model: "vendor/small" })).json.sessionId;
    assert.equal(await turn(botThread, "a"), "vendor/big", "the bot thread runs on the bot's model");
    assert.equal(await turn(opsThread, "b"), "vendor/small", "another bot is unaffected");
    assert.equal(await turn(main, "c"), "vendor/small", "the main session follows the header choice");
    // the header cannot move a pinned thread
    const pin = await r.call(alice, "PATCH", `/sessions/${botThread}`, { model: "vendor/small" });
    assert.equal(pin.status, 409);
    assert.equal(pin.json.error, "model_set_by_bot");
    assert.equal(await turn(botThread, "d"), "vendor/big");
    // the main session can still be changed freely
    assert.equal((await r.call(alice, "PATCH", `/sessions/${main}`, { model: "vendor/big" })).status, 200);
    // clear it: the thread follows the normal choice again
    const clear = await r.call(alice, "PATCH", `/bots/${sales.id}`, { model: null });
    assert.equal(clear.json.bot.model, null);
    assert.equal(await turn(botThread, "e"), "m/default");
    assert.equal((await r.call(alice, "PATCH", `/sessions/${botThread}`, { model: "vendor/small" })).status, 200, "unpinned again");
    assert.equal(await turn(botThread, "f"), "vendor/small");
  } finally { await r.close(); }
});

test("signing in again with a key keeps the live runtime (a second sign-in never kills in-flight turns or routine runs)", async () => {
  const r = await rig();
  try {
    const evicted: string[] = [];
    const real = r.authCtx.evict.bind(r.authCtx);
    r.authCtx.evict = (uid: string) => { evicted.push(uid); real(uid); };
    const realRekey = r.authCtx.rekey?.bind(r.authCtx);
    const alice = await r.login(r.keys.alice);
    assert.equal(evicted.length, 1, "first sign-in builds fresh");
    assert.equal((await r.call(alice, "POST", "/bots", { slug: "ops", name: "Ops", purpose: "p" })).status, 201); // the runtime is live now
    await r.login(r.keys.alice);
    await r.login(r.keys.alice);
    assert.equal(evicted.length, 1, "the same key again does not evict");
    // another key of the same user is swapped in place while the runtime is live
    const second = "mind_" + rnd();
    r.fake.keys.set(second, "alice");
    let swapped = 0;
    r.authCtx.rekey = (uid: string, key: string) => { swapped++; return realRekey ? realRekey(uid, key) : false; };
    const res = await http(r.gw.url, "POST", "/auth/key", { headers: H, body: { key: second } });
    assert.equal(res.status, 200, res.body);
    assert.equal(swapped, 1);
    assert.equal(evicted.length, 1, "another key of the same user is swapped in, not rebuilt");
  } finally { await r.close(); }
});
