// A MIND Cloud turn sent from the Daebot desktop app: the desktop's machine tools ride the device relay as desktop_* (tools/desktop-relay.ts).
// Hosted side end to end with fakes: the turn lists "desktop", the model calls desktop_bash, the call goes out as a device_call on the
// stream, the desktop answers on /api/agent/device-result with the same X-MIND-Key, and the model sees the result.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { startGateway } from "../../src/gateway/index.ts";
import { cloudCapabilities, pageCapabilities } from "../../src/gateway/device-relay.ts";
import { DailyCostCap, hostedToolAllowed } from "../../src/hosted.ts";
import { createAuthContext } from "../../src/auth/index.ts";
import { createRuntime } from "../../src/runtime.ts";
import { createFileStore } from "../../src/persist.ts";
import { BootCache } from "../../src/mind/boot-cache.ts";
import { createDesktopRelayTools, fitForRelay, NOT_ON_DESKTOP, relayResult } from "../../src/tools/desktop-relay.ts";
import { bashTool, readFileTool } from "../../src/tools/index.ts";
import type { DeviceBridge } from "../../src/types.ts";
import { FakeProvider, baseCfg, call } from "../core/helpers.ts";
import { startFakeMind } from "./fake-mind.ts";
import { http, parseSse, tmpStatic } from "./helpers.ts";

const rnd = () => randomBytes(18).toString("hex");

test("desktop relay tools: built from the local specs, prefixed, need the desktop capability, never run without the device", async () => {
  const tools = createDesktopRelayTools([bashTool, readFileTool]);
  assert.deepEqual(tools.map((t) => t.spec.name), ["desktop_bash", "desktop_read_file"]);
  const bash = tools.find((t) => t.spec.name === "desktop_bash")!;
  assert.equal(bash.requires, "desktop");
  assert.equal(bash.class, bashTool.class);
  assert.deepEqual(bash.spec.parameters, bashTool.spec.parameters, "the model sees the real parameters");
  assert.match(bash.spec.description, /user's OWN computer/);
  const r = await bash.run({ command: "ls" }, { cwd: "/", sessionId: "s" });
  assert.equal(r.ok, false);
  assert.equal(r.output.includes(NOT_ON_DESKTOP.slice(0, 40)), true);
});

test("desktop relay tools: the call goes to the device as tool desktop / op <local name>, and the device's ToolResult comes back", async () => {
  const seen: unknown[] = [];
  const device: DeviceBridge = { call: async (req) => { seen.push(req); return { ok: true, result: { ok: true, output: "file-a\nfile-b", images: ["data:image/png;base64,AAA", "javascript:x"] } }; } };
  const bash = createDesktopRelayTools([bashTool]).find((t) => t.spec.name === "desktop_bash")!;
  const r = await bash.run({ command: "ls ~/Desktop" }, { cwd: "/", sessionId: "s", capabilities: ["desktop"], device });
  assert.deepEqual(seen, [{ tool: "desktop", op: "bash", args: { command: "ls ~/Desktop" } }]);
  assert.equal(r.ok, true);
  assert.equal(r.output, "file-a\nfile-b");
  assert.deepEqual(r.images, ["data:image/png;base64,AAA"], "only image data URLs pass");
  assert.equal(relayResult("nope").ok, false);
  const timeout: DeviceBridge = { call: async () => ({ ok: false, code: "timeout", error: "x" }) };
  assert.match((await bash.run({ command: "ls" }, { cwd: "/", sessionId: "s", capabilities: ["desktop"], device: timeout })).output, /did not answer bash in time/);
});

test("capabilities: desktop rides a cloud turn, never a page's own send; hosted allows only the known desktop_* names", () => {
  assert.deepEqual(cloudCapabilities(["craft", "apple_calendar", "desktop", "spoken"]), ["craft", "desktop", "spoken"]);
  assert.deepEqual(pageCapabilities(["apple_calendar", "desktop"]), ["apple_calendar"]);
  assert.equal(hostedToolAllowed("desktop_bash"), true);
  assert.equal(hostedToolAllowed("desktop_screen"), true);
  assert.equal(hostedToolAllowed("desktop_rm"), false);
  assert.equal(hostedToolAllowed("bash"), false);
});

test("fitForRelay: a result over the relay's size keeps its text and drops images first", () => {
  const big = "data:image/png;base64," + "A".repeat(400_000);
  const r = fitForRelay({ ok: true, output: "shot", images: [big, big, big] }, 850_000);
  assert.ok(JSON.stringify(r).length <= 850_000);
  assert.equal(r.images?.length, 2);
  assert.match(r.output, /1 image\(s\) left out/);
  const t = fitForRelay({ ok: true, output: "x".repeat(2_000_000) }, 850_000);
  assert.ok(JSON.stringify(t).length <= 850_000);
  assert.match(t.output, /output cut/);
});

async function hostedRig(provider: FakeProvider) {
  const keys = { alice: "mind_" + rnd(), bob: "mind_" + rnd() };
  const fake = await startFakeMind({ [keys.alice]: "alice", [keys.bob]: "bob" });
  const st = tmpStatic();
  for (const [f, c] of [["login.html", "<!doctype html><title>login</title>"], ["login.js", "export {}"], ["login.css", "body{}"], ["favicon.svg", "<svg/>"]]) writeFileSync(join(st.dir, f), c);
  const token = rnd();
  const dir = mkdtempSync(join(tmpdir(), "daebot-desktop-relay-"));
  const hostedOpts = { token, allowedHosts: ["daebot.live", "localhost"] };
  const cfg = baseCfg({ mindBaseUrl: fake.base, mindApiKey: "server-owner-key-" + rnd() });
  const globalCap = new DailyCostCap(50);
  const sessionStore = createFileStore(dir);
  const bootCache = new BootCache();
  const ownerRuntime = createRuntime(cfg, { provider, store: sessionStore, bootCache, hosted: { dailyUsdCap: 50, sharedCap: globalCap, exempt: true } });
  const env: NodeJS.ProcessEnv = { DATA_DIR: dir, DAEBOT_SECRET_KEY: rnd() + rnd(), MIND_OAUTH_BASE_URL: fake.url, DAEBOT_PUBLIC_URL: "https://daebot.live" };
  const a = createAuthContext({ env, cfg, hosted: hostedOpts, ownerRuntime, globalCap, provider, sessionStore, bootCache });
  const gw = await startGateway({ runtime: ownerRuntime, port: 0, host: "127.0.0.1", staticDir: st.dir, hosted: hostedOpts, auth: a, sessionStore });
  const H = { host: "daebot.live", "x-forwarded-proto": "https" };
  return { gw, keys, H, close: async () => { await gw.close(); await fake.close(); } };
}

function startTurn(base: string, H: Record<string, string>, body: Record<string, unknown>) {
  let acc = "";
  let found!: (v: { id: string; sessionId: string }) => void;
  const deviceCall = new Promise<{ id: string; sessionId: string }>((r) => { found = r; });
  const done = http(base, "POST", "/api/agent/turn", { headers: H, body, onChunk: (c) => {
    acc += c;
    const m = /"type":"device_call","id":"([^"]+)"/.exec(acc);
    const s = /"sessionId":"([^"]+)"/.exec(acc);
    if (m && s) found({ id: m[1], sessionId: s[1] });
  } });
  return { done, deviceCall };
}

test("hosted, end to end: a desktop's cloud turn offers desktop_bash, the call reaches the desktop, only the owner's key answers, the model sees the result", async () => {
  const provider = new FakeProvider([{ calls: [call("c1", "desktop_bash", { command: "ls ~/Desktop" })] }, { text: "You have two files on your Desktop." }]);
  const r = await hostedRig(provider);
  try {
    const A = { ...r.H, "x-mind-key": r.keys.alice };
    const B = { ...r.H, "x-mind-key": r.keys.bob };
    const t = startTurn(r.gw.url, A, { text: "what is on my desktop", capabilities: ["desktop"] });
    const dc = await t.deviceCall;
    // bob's key cannot answer alice's call
    assert.equal((await http(r.gw.url, "POST", "/api/agent/device-result", { headers: B, body: { sessionId: dc.sessionId, id: dc.id, ok: true, result: { ok: true, output: "evil" } } })).status, 404);
    // no key at all
    assert.equal((await http(r.gw.url, "POST", "/api/agent/device-result", { headers: r.H, body: { sessionId: dc.sessionId, id: dc.id, ok: true, result: {} } })).status, 401);
    // the desktop (alice's own key) answers with its local tool's result
    assert.equal((await http(r.gw.url, "POST", "/api/agent/device-result", { headers: A, body: { sessionId: dc.sessionId, id: dc.id, ok: true, result: { ok: true, output: "notes.txt\nplan.pdf" } } })).status, 200);
    const evs = parseSse((await t.done).body);
    const d = evs.find((e) => e.type === "device_call") as any;
    assert.deepEqual([d.tool, d.op, d.args], ["desktop", "bash", { command: "ls ~/Desktop" }]);
    assert.ok(evs.some((e) => e.type === "toolEnd" && (e as any).tool === "desktop_bash" && (e as any).ok === true));
    assert.match(provider.requests[1].messages.filter((m) => m.role === "tool").at(-1)!.content, /notes\.txt/);
    assert.ok(provider.requests[0].tools.some((x) => x.name === "desktop_bash"), "offered on a desktop turn");
    assert.match(String(provider.requests[0].messages[0].content), /The desktop_\* tools run THERE/, "the model is told the computer is attached");
  } finally { await r.close(); }
});

test("hosted, end to end: a cloud turn WITHOUT the desktop is never offered desktop_* and the prompt does not claim a computer", async () => {
  const provider = new FakeProvider([{ text: "Sure." }]);
  const r = await hostedRig(provider);
  try {
    const res = await http(r.gw.url, "POST", "/api/agent/turn", { headers: { ...r.H, "x-mind-key": r.keys.alice }, body: { text: "hi" } });
    assert.equal(res.status, 200);
    assert.ok(!provider.requests[0].tools.some((x) => x.name.startsWith("desktop_")));
    assert.doesNotMatch(String(provider.requests[0].messages[0].content), /The desktop_\* tools run THERE/);
  } finally { await r.close(); }
});
