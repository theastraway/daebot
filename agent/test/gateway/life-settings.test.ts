// Settings > "Work my MIND to-dos" (the LIFE engineer): OFF by default on the desktop, turned on and off by the owner, stop route;
// a gateway without the engineer (and the hosted one) answers available:false.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startGateway } from "../../src/gateway/index.ts";
import { fakeRuntime, http, tmpStatic } from "./helpers.ts";

test("desktop: GET /settings/life is off by default; PUT turns it on and off; junk refused; stop with nothing running", async () => {
  const dir = mkdtempSync(join(tmpdir(), "daebot-life-gw-"));
  const st = tmpStatic();
  let fetched = 0;
  const gw = await startGateway({ runtime: fakeRuntime(), port: 0, staticDir: st.dir, tokenPath: join(dir, "tok"), engineer: { enabled: true, dir: join(dir, "engineer"), lifeDir: join(dir, "life"), accounts: () => [], fetchImpl: (async () => { fetched++; return new Response("{}"); }) as unknown as typeof fetch } });
  const A = { authorization: `Bearer ${readFileSync(join(dir, "tok"), "utf8").trim()}` };
  try {
    const g = JSON.parse((await http(gw.url, "GET", "/settings/life", { headers: A })).body);
    assert.equal(g.available, true);
    assert.equal(g.enabled, false, "off by default");
    assert.equal(g.state, "off");
    const on = JSON.parse((await http(gw.url, "PUT", "/settings/life", { headers: A, body: { enabled: true } })).body);
    assert.equal(on.enabled, true);
    assert.equal(on.state, "signed_out", "on, but no MIND account signed in");
    const saved = JSON.parse(readFileSync(join(dir, "life", "state.json"), "utf8"));
    assert.equal(saved.enabled, true, "the switch is persisted");
    const off = JSON.parse((await http(gw.url, "PUT", "/settings/life", { headers: A, body: { enabled: false } })).body);
    assert.equal(off.enabled, false);
    assert.equal((await http(gw.url, "PUT", "/settings/life", { headers: A, body: { enabled: "yes" } })).status, 400);
    const picked = JSON.parse((await http(gw.url, "PUT", "/settings/life", { headers: A, body: { claudeModel: "sonnet" } })).body);
    assert.equal(picked.claudeModel, "sonnet");
    assert.equal(picked.enabled, false, "choosing a model never switches the to-dos on");
    assert.equal((await http(gw.url, "PUT", "/settings/life", { headers: A, body: { claudeModel: "gpt-6" } })).status, 400);
    assert.equal((await http(gw.url, "PUT", "/settings/life", { headers: A, body: { claudeModel: "opus", enabled: "yes" } })).status, 400);
    assert.equal(JSON.parse((await http(gw.url, "GET", "/settings/life", { headers: A })).body).claudeModel, "sonnet", "a refused request saves nothing");
    assert.equal(JSON.parse((await http(gw.url, "PUT", "/settings/life", { headers: A, body: { claudeModel: "" } })).body).claudeModel, undefined);
    assert.equal(JSON.parse((await http(gw.url, "POST", "/settings/life/stop", { headers: A, body: {} })).body).ok, false);
    assert.equal((await http(gw.url, "GET", "/settings/life/stop", { headers: A })).status, 405);
    assert.equal(fetched, 0, "signed out: MIND is never polled");
  } finally { await gw.close(); }
});

test("no engineer (embedded window or hosted): available false and no stop route", async () => {
  const dir = mkdtempSync(join(tmpdir(), "daebot-life-gw2-"));
  const st = tmpStatic();
  const gw = await startGateway({ runtime: fakeRuntime(), port: 0, staticDir: st.dir, tokenPath: join(dir, "tok") });
  const A = { authorization: `Bearer ${readFileSync(join(dir, "tok"), "utf8").trim()}` };
  try {
    assert.equal(JSON.parse((await http(gw.url, "GET", "/settings/life", { headers: A })).body).available, false);
    assert.equal((await http(gw.url, "POST", "/settings/life/stop", { headers: A, body: {} })).status, 404);
  } finally { await gw.close(); }
  const gw2 = await startGateway({ runtime: fakeRuntime(), port: 0, staticDir: st.dir, hosted: { token: "t".repeat(40), allowedHosts: ["daebot.live"] }, engineer: { enabled: true, dir: join(dir, "e2"), lifeDir: join(dir, "l2") } });
  try {
    const r = await http(gw2.url, "GET", "/settings/life", { headers: { host: "daebot.live", authorization: `Bearer ${"t".repeat(40)}` } });
    if (r.status === 200) assert.equal(JSON.parse(r.body).available, false);
  } finally { await gw2.close(); }
});
