// God's Eye costs MIND credits: the tool meters through MIND before it reads, links carry a billing ticket, and the
// permission card states the cost (Allow once / Always allow / Deny) until the user picks Always allow.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGodsEyeTool } from "../../src/tools/gods-eye.ts";
import { noteGodsEyeBalance, setGodsEyePrices } from "../../src/tools/gods-eye-cost.ts";
import { PermissionService, factsOf } from "../../src/permissions/index.ts";
import type { Resolver, Transport } from "../../src/mcpconnect/ssrf.ts";

const ctx = { cwd: "/", sessionId: "s" };
const pub: Resolver = async () => [{ address: "93.184.216.34", family: 4 }];
const BASE = "https://earth.example";
const MIND = "https://mind.example/developer/v1";

function setup(mind: (path: string, body: Record<string, unknown>) => { status: number; body: Record<string, unknown> }, key = "mind_testkey123") {
  const mindCalls: { path: string; body: Record<string, unknown>; key: string | null }[] = [];
  const earth: string[] = [];
  const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const path = u.slice(MIND.length);
    mindCalls.push({ path, body, key: new Headers(init?.headers).get("x-api-key") });
    const r = mind(path, body);
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as typeof fetch;
  const transport: Transport = async (r) => {
    earth.push(String(r.url));
    return { status: 200, headers: { "content-type": "application/json" }, body: Buffer.from(JSON.stringify({ layer: "flights", source: "adsb.lol", fetched_at: "now", count: 0, items: [] })) };
  };
  const tool = createGodsEyeTool({ baseUrl: BASE, resolve: pub, transport, fetchImpl, meter: { key: () => key, mindBase: () => MIND } });
  return { tool, mindCalls, earth };
}

test("a live layer read is billed through MIND before the feed is read", async () => {
  const s = setup(() => ({ status: 200, body: { charged: 0.02, balance: 9.98 } }));
  const r = await s.tool.run({ action: "layer", layer: "flights", lat: 40.7, lng: -74 }, ctx);
  assert.equal(r.ok, true, r.output);
  assert.deepEqual(s.mindCalls.map((c) => [c.path, c.body, c.key]), [["/godseye/usage", { event: "layer_call", layer: "flights" }, "mind_testkey123"]]);
  assert.equal(s.earth.length, 1);
  assert.equal(r.meta?.credits_charged, 0.02);
});

test("402 from MIND: the feed is never read and the user is told the balance and the price", async () => {
  const s = setup(() => ({ status: 402, body: { error: "insufficient_credits", credits_remaining: 0.01 } }));
  const r = await s.tool.run({ action: "layer", layer: "quakes" }, ctx);
  assert.equal(r.ok, false);
  assert.match(r.output, /0\.01 credits left/);
  assert.match(r.output, /0\.02 per live layer read/);
  assert.equal(s.earth.length, 0);
});

test("no MIND key (self-host, signed out): nothing is metered, the free public read still works", async () => {
  const s = setup(() => ({ status: 500, body: {} }), "");
  const r = await s.tool.run({ action: "layer", layer: "quakes" }, ctx);
  assert.equal(r.ok, true);
  assert.equal(s.mindCalls.length, 0);
});

test("a view link carries the user's billing ticket; nothing is charged until the 3D world opens", async () => {
  const s = setup(() => ({ status: 200, body: { ticket: "TKT", photoreal_session: { credits: 0.5 }, layer_call: { credits: 0.02 } } }));
  const r = await s.tool.run({ action: "view", lat: 40.758, lng: -73.9855, layers: ["flights"] }, ctx);
  assert.equal(r.ok, true);
  const url = new URL(String(r.meta?.url));
  assert.equal(url.searchParams.get("t"), "TKT");
  assert.equal(s.mindCalls[0].path, "/godseye/ticket");
  assert.match(r.output, /Nothing is charged until the 3D world is opened/);
});

test("a view link with too few credits opens the free preview and says so", async () => {
  const s = setup(() => ({ status: 402, body: { error: "insufficient_credits", credits_remaining: 0.2 } }));
  const r = await s.tool.run({ action: "view", lat: 1, lng: 2 }, ctx);
  assert.equal(r.ok, true);
  assert.equal(new URL(String(r.meta?.url)).searchParams.get("t"), null);
  assert.match(r.output, /free preview/);
});

test("permission card: God's Eye asks in every mode, states the cost and balance, and Always allow stops the asking", async () => {
  setGodsEyePrices({ photoreal: 0.5, layer: 0.02 });
  noteGodsEyeBalance(12.345);
  const svc = new PermissionService({ dir: mkdtempSync(join(tmpdir(), "perm-")), owner: "u1" });
  const args = { action: "layer", layer: "flights", place: "Times Square" };
  const f = factsOf("gods_eye", "read", args, "/p");
  for (const mode of ["everything", "writes", "risky"] as const) { svc.setMode(mode); assert.equal(svc.needsPrompt(f), true, mode); }
  assert.equal(svc.needsPrompt(factsOf("gods_eye", "read", { action: "osint", kind: "whois", q: "a.com" }, "/p")), false, "osint is free: no card");
  assert.equal(svc.needsPrompt(factsOf("gods_eye", "read", { action: "health" }, "/p")), false);
  assert.equal(svc.needsPrompt(f, "bypass"), false);

  const req = svc.open({ sessionId: "s", facts: f, args });
  const ev = req.event as Extract<typeof req.event, { type: "permission" }>;
  assert.match(ev.title, /uses MIND credits/);
  const rows = Object.fromEntries(ev.detail.map((d) => [d.label, d.value]));
  assert.match(rows.Cost, /0\.02 MIND credits/);
  assert.equal(rows.Balance, "12.35 MIND credits");
  assert.equal(rows.Layer, "flights");
  const any = ev.allowOptions.find((o) => /any request/.test(o.label));
  assert.ok(any, "Always allow offers all of God's Eye");
  const w = req.wait();
  assert.equal(svc.decide(req.id, { decision: "allow", remember: "always", scope: any!.id }).ok, true);
  assert.equal((await w).allow, true);
  const view = factsOf("gods_eye", "read", { action: "view", lat: 1, lng: 2 }, "/p");
  assert.equal(svc.evaluate(view).effect, "allow", "the saved rule covers the next God's Eye call, so no second card");
});
