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
import { ApprovalsCache, approvalsFromMind } from "../../src/gateway/approvals.ts";
import { baseCfg, FakeProvider } from "../core/helpers.ts";
import { startFakeMind } from "./fake-mind.ts";
import { auth as bearer, fakeRuntime, http, tmpStatic } from "./helpers.ts";

const rnd = () => randomBytes(18).toString("hex");
const H = { host: "daebot.live", "x-forwarded-proto": "https" };
const row = (over: Record<string, unknown> = {}) => ({ notification_id: "n1", type: "evie_approval", title: 'Approve "Night market"?', message: "It posts to Instagram.", url: "https://evie.m-i-n-d.ai/pipeline/u1", read: false, created_at: "2026-12-28T10:00:00Z", ...over });
const shown = (over: Record<string, unknown> = {}) => ({ id: "n1", title: 'Approve "Night market"?', message: "It posts to Instagram.", url: "https://evie.m-i-n-d.ai/pipeline/u1", at: "2026-12-28T10:00:00Z", ...over });

async function hosted() {
  const keys = { alice: "mind_" + rnd(), bob: "mind_" + rnd() };
  const fake = await startFakeMind({ [keys.alice]: "alice", [keys.bob]: "bob" });
  fake.notifications = new Map();
  const st = tmpStatic();
  for (const [f, c] of [["login.html", "<!doctype html>"], ["login.js", "export {}"], ["login.css", "body{}"], ["favicon.svg", "<svg/>"]]) writeFileSync(join(st.dir, f), c);
  const dir = mkdtempSync(join(tmpdir(), "daebot-approvals-"));
  const provider = new FakeProvider([]);
  const hostedOpts = { token: rnd(), allowedHosts: ["daebot.live", "localhost"] };
  const cfg = baseCfg({ mindBaseUrl: fake.base, mindApiKey: "server-owner-key-" + rnd() });
  const globalCap = new DailyCostCap(50);
  const sessionStore = createFileStore(dir);
  const bootCache = new BootCache();
  const ownerRuntime = createRuntime(cfg, { provider, store: sessionStore, bootCache, hosted: { dailyUsdCap: 50, sharedCap: globalCap, exempt: true } });
  const env: NodeJS.ProcessEnv = { DATA_DIR: dir, DAEBOT_SECRET_KEY: rnd() + rnd(), DAEBOT_ADMINS: "", MIND_OAUTH_BASE_URL: fake.url, DAEBOT_PUBLIC_URL: "https://daebot.live" };
  const auth = createAuthContext({ env, cfg, hosted: hostedOpts, ownerRuntime, globalCap, provider, sessionStore, bootCache });
  const gw = await startGateway({ runtime: ownerRuntime, port: 0, host: "127.0.0.1", staticDir: st.dir, hosted: hostedOpts, auth, sessionStore });
  const signIn = async (key: string) => {
    const r = await http(gw.url, "POST", "/auth/key", { headers: H, body: { key } });
    return { ...H, cookie: String(([] as string[]).concat(r.headers["set-cookie"] as string[]).find((c) => c.startsWith("mc_session="))).split(";")[0] };
  };
  const asked = () => fake.seen.filter((s) => s.path.includes("/notifications"));
  return { gw, fake, keys, signIn, asked, close: async () => { await gw.close(); await fake.close(); } };
}

test("hosted: needs a session; each user gets their own rows, read with their own key; one MIND read per 30 seconds", async () => {
  const r = await hosted();
  try {
    r.fake.notifications!.set("alice", [row(), row({ notification_id: "n9", type: "agent", title: "Workflow failed" })]);
    r.fake.notifications!.set("bob", [row({ notification_id: "n2", title: "Bob's" })]);
    assert.equal((await http(r.gw.url, "GET", "/api/approvals", { headers: H })).status, 401);
    const alice = await r.signIn(r.keys.alice), bob = await r.signIn(r.keys.bob);
    const a = await http(r.gw.url, "GET", "/api/approvals", { headers: alice });
    assert.equal(a.status, 200);
    assert.deepEqual(JSON.parse(a.body), { approvals: [shown()] });
    assert.deepEqual(JSON.parse((await http(r.gw.url, "GET", "/api/approvals", { headers: bob })).body).approvals.map((x: { id: string }) => x.id), ["n2"]);
    await http(r.gw.url, "GET", "/api/approvals", { headers: alice });
    assert.deepEqual(r.asked().map((s) => s.key), [r.keys.alice, r.keys.bob]);
    assert.ok(r.asked().every((s) => s.method === "GET"), "Daebot only reads");
  } finally { await r.close(); }
});

test("hosted: a key without the scope (403) or a MIND error gives an empty list; nothing here can approve", async () => {
  for (const status of [403, 500]) {
    const r = await hosted();
    try {
      r.fake.notifications!.set("alice", [row()]);
      r.fake.notificationsStatus = status;
      const h = await r.signIn(r.keys.alice);
      const g = await http(r.gw.url, "GET", "/api/approvals", { headers: h });
      assert.equal(g.status, 200); assert.deepEqual(JSON.parse(g.body), { approvals: [] });
      assert.equal(r.asked().length, 1, "MIND was asked");
      for (const m of ["POST", "PUT", "DELETE"]) assert.equal((await http(r.gw.url, m, "/api/approvals", { headers: h, body: {} })).status, 405);
    } finally { await r.close(); }
  }
});

test("desktop: the local gateway asks MIND with the signed-in user's key; signed out of MIND is an empty list", async () => {
  const key = "mind_" + rnd();
  const fake = await startFakeMind({ [key]: "alice" });
  fake.notifications = new Map([["alice", [row()]]]);
  try {
    for (const [mindApiKey, want] of [[key, [shown()]], ["", []]] as const) {
      const gw = await startGateway({ runtime: fakeRuntime(), staticDir: tmpStatic().dir, port: 0, cfg: baseCfg({ mindBaseUrl: fake.base, mindApiKey }) });
      try {
        assert.equal((await http(gw.url, "GET", "/api/approvals")).status, 401);
        assert.deepEqual(JSON.parse((await http(gw.url, "GET", "/api/approvals", { headers: bearer(gw.token) })).body), { approvals: want });
      } finally { await gw.close(); }
    }
  } finally { await fake.close(); }
});

test("approvalsFromMind: other types and read rows dropped; a foreign or missing link becomes Evie's pipeline", () => {
  assert.deepEqual(approvalsFromMind({ notifications: [row({ type: "life_due" }), row({ read: true }), row({ notification_id: "" }), null] }), []);
  for (const url of ["https://evil.example/x", "https://evie.m-i-n-d.ai.evil.example/", "http://evie.m-i-n-d.ai/pipeline/u1", "javascript:alert(1)", undefined, null, 7])
    assert.equal(approvalsFromMind({ notifications: [row({ url })] })[0].url, "https://evie.m-i-n-d.ai/pipeline", String(url));
  for (const junk of [undefined, null, [], {}, { notifications: "x" }]) assert.deepEqual(approvalsFromMind(junk), []);
});

test("cache: asks again after 30 seconds; a network failure is an empty list", async () => {
  let t = 0, calls = 0;
  const c = new ApprovalsCache(() => t);
  const f = (async () => { calls++; if (calls === 2) throw new Error("offline"); return new Response(JSON.stringify({ notifications: [row()] })); }) as unknown as typeof fetch;
  assert.equal((await c.get("http://m", "k", f)).length, 1);
  t = 29_999; assert.equal((await c.get("http://m", "k", f)).length, 1); assert.equal(calls, 1);
  t = 30_000; assert.deepEqual(await c.get("http://m", "k", f), []); assert.equal(calls, 2);
});

test("the approvals module only reads: no write method in its source", () => {
  const src = readFileSync(new URL("../../src/gateway/approvals.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /method:\s*"(POST|PUT|PATCH|DELETE)"/);
});
