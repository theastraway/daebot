// The God's Eye console features as gods_eye layers: air-quality, traffic, local-news, street-level (keyed: need MIND sign-in,
// sent to EarthMind with the user's MIND key), places (q) and passes (norad). All metered as a live layer read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGodsEyeTool, GODSEYE_CONSOLE_LAYERS, GODSEYE_LAYERS } from "../../src/tools/gods-eye.ts";
import type { RawRequest, Resolver, Transport } from "../../src/mcpconnect/ssrf.ts";

const ctx = { cwd: "/", sessionId: "s" };
const pub: Resolver = async () => [{ address: "93.184.216.34", family: 4 }];
const BASE = "https://earth.example";
const MIND = "https://mind.example/developer/v1";

function setup(key: string | undefined = "mind_testkey123") {
  const mindCalls: { path: string; body: Record<string, unknown> }[] = [];
  const earth: RawRequest[] = [];
  const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
    mindCalls.push({ path: String(url).slice(MIND.length), body: init?.body ? JSON.parse(String(init.body)) : {} });
    return new Response(JSON.stringify({ charged: 0.02, balance: 9.98 }), { status: 200 });
  }) as typeof fetch;
  const transport: Transport = async (r) => {
    earth.push(r);
    const layer = new URL(r.url).pathname.split("/").pop();
    return { status: 200, headers: { "content-type": "application/json" },
      body: Buffer.from(JSON.stringify({ layer, source: "test feed", fetched_at: "now", count: 1, items: [{ id: "1", name: "x", lat: 40.7, lng: -74, props: {} }] })) };
  };
  const tool = createGodsEyeTool({ baseUrl: BASE, resolve: pub, transport, fetchImpl, meter: { key: () => key, mindBase: () => MIND } });
  return { tool, mindCalls, earth };
}

test("the console layers are gods_eye layers", () => {
  for (const l of ["air-quality", "traffic", "local-news", "street-level", "places", "passes"]) {
    assert.ok((GODSEYE_CONSOLE_LAYERS as readonly string[]).includes(l), l);
    assert.ok((GODSEYE_LAYERS as readonly string[]).includes(l), l);
  }
});

test("air-quality is metered, then read from EarthMind with the user's MIND key", async () => {
  const s = setup();
  const r = await s.tool.run({ action: "layer", layer: "air-quality", lat: 40.7, lng: -74 }, ctx);
  assert.equal(r.ok, true, r.output);
  assert.deepEqual(s.mindCalls[0], { path: "/godseye/usage", body: { event: "layer_call", layer: "air-quality" } });
  const u = new URL(s.earth[0].url);
  assert.equal(u.pathname, "/api/godseye/air-quality");
  assert.equal(u.searchParams.get("lat"), "40.7");
  assert.equal(new Headers(s.earth[0].headers as HeadersInit).get("x-mind-key"), "mind_testkey123");
});

test("a keyed layer without MIND sign-in is refused before any request", async () => {
  const s = setup("");
  const r = await s.tool.run({ action: "layer", layer: "traffic", lat: 40.7, lng: -74 }, ctx);
  assert.equal(r.ok, false);
  assert.match(r.output, /signed in to MIND/);
  assert.equal(s.earth.length, 0);
});

test("places needs q, takes an optional place bias, and never sends the MIND key to EarthMind", async () => {
  const s = setup();
  assert.equal((await s.tool.run({ action: "layer", layer: "places" }, ctx)).ok, false);
  const r = await s.tool.run({ action: "layer", layer: "places", q: "Empire State Building", lat: 40.7, lng: -74 }, ctx);
  assert.equal(r.ok, true, r.output);
  const u = new URL(s.earth[0].url);
  assert.equal(u.searchParams.get("q"), "Empire State Building");
  assert.equal(new Headers(s.earth[0].headers as HeadersInit).get("x-mind-key"), null);
});

test("passes need a place and pass the NORAD id through", async () => {
  const s = setup();
  assert.equal((await s.tool.run({ action: "layer", layer: "passes" }, ctx)).ok, false);
  const r = await s.tool.run({ action: "layer", layer: "passes", lat: 40.7, lng: -74, norad: "20580" }, ctx);
  assert.equal(r.ok, true, r.output);
  assert.equal(new URL(s.earth[0].url).searchParams.get("norad"), "20580");
});

test("a view link keeps only layers the 3D world can draw", async () => {
  const s = setup();
  const r = await s.tool.run({ action: "view", layers: ["flights", "air-quality"], lat: 40.7, lng: -74 }, ctx);
  assert.equal(r.ok, true, r.output);
  assert.match(String((r.meta as { url: string }).url), /layers=flights(&|#|$)/);
});
