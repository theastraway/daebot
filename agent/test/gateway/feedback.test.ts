import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startGateway } from "../../src/gateway/index.ts";
import { DailyCostCap } from "../../src/hosted.ts";
import { createAuthContext } from "../../src/auth/index.ts";
import { createRuntime } from "../../src/runtime.ts";
import { createFileStore } from "../../src/persist.ts";
import { BootCache } from "../../src/mind/boot-cache.ts";
import { alertOwner, ASK_EVERY_MS, FIRST_ASK_MS, FeedbackStore, MAX_PER_DAY } from "../../src/gateway/feedback.ts";
import { baseCfg, FakeProvider } from "../core/helpers.ts";
import { startFakeMind } from "./fake-mind.ts";
import { fakeRuntime, http, tmpStatic } from "./helpers.ts";

const rnd = () => randomBytes(18).toString("hex");
const H = { host: "daebot.live", "x-forwarded-proto": "https" };
const tmp = () => mkdtempSync(join(tmpdir(), "daebot-feedback-"));

async function hosted() {
  const filed: any[] = [];
  const mind = { remember: async (a: any) => { filed.push(a); return "saved entry e" + filed.length; }, call: async () => "{}" };
  const keys = { alice: "mind_" + rnd(), bob: "mind_" + rnd() };
  const fake = await startFakeMind({ [keys.alice]: "alice", [keys.bob]: "bob" });
  const st = tmpStatic();
  for (const [f, c] of [["login.html", "<!doctype html>"], ["login.js", "export {}"], ["login.css", "body{}"], ["favicon.svg", "<svg/>"]]) writeFileSync(join(st.dir, f), c);
  const dir = mkdtempSync(join(tmpdir(), "daebot-feedback-"));
  const provider = new FakeProvider([]);
  const hostedOpts = { token: rnd(), allowedHosts: ["daebot.live", "localhost"] };
  const cfg = baseCfg({ mindBaseUrl: fake.base, mindApiKey: "server-owner-key-" + rnd() });
  const globalCap = new DailyCostCap(50);
  const sessionStore = createFileStore(dir);
  const bootCache = new BootCache();
  const ownerRuntime = createRuntime(cfg, { provider, store: sessionStore, bootCache, hosted: { dailyUsdCap: 50, sharedCap: globalCap, exempt: true } });
  const env: NodeJS.ProcessEnv = { DATA_DIR: dir, DAEBOT_SECRET_KEY: rnd() + rnd(), DAEBOT_ADMINS: "", MIND_OAUTH_BASE_URL: fake.url, DAEBOT_PUBLIC_URL: "https://daebot.live" };
  const auth = createAuthContext({ env, cfg, hosted: hostedOpts, ownerRuntime, globalCap, provider, sessionStore, bootCache });
  const gw = await startGateway({ runtime: ownerRuntime, port: 0, host: "127.0.0.1", staticDir: st.dir, hosted: hostedOpts, auth, sessionStore, adminLog: { dir, mindClient: mind as never } });
  const signIn = async (key: string) => {
    const r = await http(gw.url, "POST", "/auth/key", { headers: H, body: { key } });
    return { ...H, cookie: String(([] as string[]).concat(r.headers["set-cookie"] as string[]).find((c) => c.startsWith("mc_session="))).split(";")[0] };
  };
  return { gw, dir, filed, keys, signIn, close: async () => { await gw.close(); await fake.close(); } };
}

test("the ask: not in the first two days, then at most every two weeks, and quiet after an answer", () => {
  let t = 1_800_000_000_000;
  const dir = tmp(), s = new FeedbackStore(dir, null, () => t);
  assert.equal(s.ask("ann"), false);
  t += FIRST_ASK_MS - 1; assert.equal(s.ask("ann"), false);
  t += 1; assert.equal(s.ask("ann"), true);
  s.later("ann"); assert.equal(s.ask("ann"), false);
  t += ASK_EVERY_MS; assert.equal(s.ask("ann"), true);
  s.add("ann", { message: "good" }); assert.equal(s.ask("ann"), false);
  assert.equal(new FeedbackStore(dir, null, () => t + ASK_EVERY_MS).ask("ann"), true, "the clock survives a restart");
  assert.equal(s.ask("bob"), false, "each person has their own clock");
});

test("feedback is on disk before MIND is asked, and an entry MIND refused is filed later", async () => {
  const dir = tmp(); let up = false; const got: any[] = [];
  const mind = { remember: async (a: any) => { if (!up) throw new Error("down"); got.push(a); return `saved entry e${got.length}`; } };
  const s = new FeedbackStore(dir, mind as never);
  s.add("ann", { message: "first", kind: "problem", where: "Studio" });
  assert.equal(JSON.parse(readFileSync(join(dir, "admin", "feedback.json"), "utf8")).items[0].message, "first");
  await s.file(); assert.equal(got.length, 0);
  up = true; await new FeedbackStore(dir, mind as never).file();
  assert.equal(got.length, 1); assert.equal(got[0].type, "entry"); assert.match(got[0].content, /Kind: problem\nWhere: Studio/); assert.match(got[0].content, /first$/);
  await new FeedbackStore(dir, mind as never).file(); assert.equal(got.length, 1, "never filed twice");
});

test("each item reaches the owner's notifications once, after it is filed, and a failed notification loses nothing", async () => {
  const dir = tmp(), got: string[] = []; let ok = true;
  const mind = { remember: async () => "saved entry e1" };
  const s = new FeedbackStore(dir, mind as never, Date.now, async (i) => { got.push(i.message); if (!ok) throw new Error("down"); });
  s.add("ann", { message: "first" }); await s.file();
  ok = false; s.add("ann", { message: "second" }); await s.file(); await s.file();
  assert.deepEqual(got, ["first", "second"]);
  assert.ok(JSON.parse(readFileSync(join(dir, "admin", "feedback.json"), "utf8")).items.every((i: any) => i.filed));
  const sent: any[] = [];
  await alertOwner("https://mind.test", { id: "f_1", at: 0, user: "ann", kind: "problem", message: "It froze", where: "Studio", filed: true }, (async (u: string, o: any) => { sent.push([u, JSON.parse(o.body)]); return new Response("{}"); }) as never);
  assert.deepEqual(sent, [["https://mind.test/api/feedback", { app: "Daebot", category: "bug", message: "ann (problem, Studio): It froze" }]]);
  await assert.rejects(alertOwner("https://mind.test", { id: "f_1", at: 0, user: "a", kind: "idea", message: "x", where: "", filed: true }, (async () => new Response("", { status: 429 })) as never), /429/);
});

test("limits: too short, too long, too many in a day; an unreadable file is never overwritten", () => {
  const dir = tmp(), s = new FeedbackStore(dir, null);
  assert.throws(() => s.add("a", { message: " x " }), /few words/); assert.throws(() => s.add("a", { message: "x".repeat(4001) }), /under/);
  for (let i = 0; i < MAX_PER_DAY; i++) s.add("a", { message: `note ${i}` });
  assert.throws(() => s.add("a", { message: "one more" }), /tomorrow/);
  writeFileSync(join(dir, "admin", "feedback.json"), "{broken"); assert.throws(() => new FeedbackStore(dir, null));
});

test("hosted: needs a session, takes the name from the sign-in and never from the body, and a desktop key reaches the same list", async () => {
  const r = await hosted();
  try {
    assert.equal((await http(r.gw.url, "POST", "/api/feedback", { headers: H, body: { message: "hello there" } })).status, 401);
    const alice = await r.signIn(r.keys.alice);
    assert.deepEqual(JSON.parse((await http(r.gw.url, "GET", "/api/feedback", { headers: alice })).body), { ask: false });
    assert.equal((await http(r.gw.url, "POST", "/api/feedback", { headers: alice, body: { message: "x" } })).status, 400);
    assert.deepEqual(JSON.parse((await http(r.gw.url, "POST", "/api/feedback", { headers: alice, body: { message: "Love the Studio", kind: "praise", user: "bob" } })).body), { ok: true });
    const d = await http(r.gw.url, "POST", "/api/sync/feedback", { headers: { ...H, "x-mind-key": r.keys.bob }, body: { message: "From my Mac", kind: "idea" } });
    assert.equal(d.status, 200, d.body);
    assert.deepEqual(JSON.parse(readFileSync(join(r.dir, "admin", "feedback.json"), "utf8")).items.map((i: any) => [i.user, i.message]), [["alice", "Love the Studio"], ["bob", "From my Mac"]]);
    assert.equal(r.filed.length, 2);
  } finally { await r.close(); }
});

test("a desktop with no MIND sign-in is told so, and is never asked", async () => {
  const st = tmpStatic(), token = rnd();
  const gw = await startGateway({ runtime: fakeRuntime() as never, port: 0, host: "127.0.0.1", staticDir: st.dir, token } as never);
  try {
    const h = { authorization: `Bearer ${gw.token ?? token}` };
    assert.deepEqual(JSON.parse((await http(gw.url, "GET", "/api/feedback", { headers: h })).body), { ask: false });
    assert.equal((await http(gw.url, "POST", "/api/feedback", { headers: h, body: { message: "hello there" } })).status, 409);
  } finally { await gw.close(); }
});
