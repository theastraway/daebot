import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { startGateway } from "../../src/gateway/index.ts";
import { createSimulatorService } from "../../src/devices/simulator-service.ts";
import type { SimSpawn } from "../../src/devices/simulator-service.ts";
import type { SimExec } from "../../src/devices/simulator-mac.ts";
import { DAEBOT_MAC_DOWNLOAD, MSG_TAB_NO_MAC, tabArgs } from "../../src/gateway/simulator-tab.ts";
import { auth, fakeRuntime, http, tmpStatic } from "./helpers.ts";
import { hostedRig, until } from "../sync/rig.ts";

const RAW = readFileSync(fileURLToPath(new URL("../devices/fixtures/simctl-catalog.json", import.meta.url)), "utf8");
const JPEG = Buffer.from("/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYxLjE5LjEwMQD/2wBDAAgGBgcGBwgICAgICAkJCQoKCgkJCQkKCgoKCgoMDAwKCgoKCgoKDAwMDA0ODQ0NDA0ODg8PDxISEREVFRUZGR//xABMAAEBAAAAAAAAAAAAAAAAAAAABwEBAQAAAAAAAAAAAAAAAAAAAAEQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAAIAAgDASIAAhEAAxEA/9oADAMBAAIRAxEAPwCNgKP/2Q==", "base64");
const PRO = "7B6E12C1-AEE8-4EAE-B677-C11D8D188266";
const NEW = "11111111-2222-3333-4444-555555555555";

function macService(calls: string[][]) {
  let state = JSON.parse(RAW);
  const exec: SimExec = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === "xcode-select") return { code: 0, stdout: "/Applications/Xcode.app/Contents/Developer\n", stderr: "" };
    if (cmd === "xcrun" && args[0] === "--find") return { code: 0, stdout: "/usr/bin/simctl\n", stderr: "" };
    if (cmd === "xcrun" && args[1] === "list") return { code: 0, stdout: JSON.stringify(state), stderr: "" };
    if (cmd === "which") return { code: 1, stdout: "", stderr: "" };
    if (cmd === "xcrun" && args[1] === "boot") {
      for (const list of Object.values(state.devices) as { udid: string; state: string }[][]) for (const d of list) if (d.udid === args[2]) d.state = "Booted";
      return { code: 0, stdout: "", stderr: "" };
    }
    if (cmd === "xcrun" && args[1] === "create") {
      state = JSON.parse(JSON.stringify(state));
      state.devices[args[4]].push({ udid: NEW, name: args[2], state: "Shutdown", isAvailable: true, deviceTypeIdentifier: args[3] });
      return { code: 0, stdout: `${NEW}\n`, stderr: "" };
    }
    if (args.includes("screenshot")) { writeFileSync(args[args.length - 1], JPEG); return { code: 0, stdout: "", stderr: "" }; }
    return { code: 0, stdout: "", stderr: "" };
  };
  const spawn: SimSpawn = () => ({ pid: 1, kill() {}, exited: Promise.resolve({ code: null, signal: "SIGINT" }) });
  return createSimulatorService({ platform: "darwin", exec, spawn, mediaDir: mkdtempSync(join(tmpdir(), "sim-tab-media-")), now: () => 2 });
}

test("tab arguments: only known actions, a real udid, and only the fields each action uses", () => {
  assert.deepEqual(tabArgs({ action: "boot", udid: PRO, url: "x" }), { action: "boot", args: { udid: PRO } });
  assert.deepEqual(tabArgs({ action: "create", type: "t", runtime: "r", udid: PRO }), { action: "create", args: { type: "t", runtime: "r" } });
  assert.ok("error" in tabArgs({ action: "tap", udid: PRO }));
  assert.ok("error" in tabArgs({ action: "boot", udid: "../etc" }));
  assert.ok("error" in tabArgs({ action: "openurl", udid: PRO }));
  assert.deepEqual(tabArgs({ action: "appearance", udid: PRO, mode: "dark" }), { action: "appearance", args: { udid: PRO, mode: "dark" } });
});

test("local tab (no chat needed): catalog, start, a live frame over SSE, add a missing Apple device; 401 without the token", async () => {
  const home = mkdtempSync(join(tmpdir(), "sim-tab-"));
  const calls: string[][] = [];
  const gw = await startGateway({ runtime: fakeRuntime(), port: 0, staticDir: tmpStatic().dir, tokenPath: join(home, "tok"), simulator: macService(calls), simulatorFrameMs: 100 });
  try {
    assert.equal((await http(gw.url, "GET", "/simulator")).status, 401);
    const headers = auth(gw.token);
    const cat = JSON.parse((await http(gw.url, "GET", "/simulator", { headers })).body);
    assert.equal(cat.available, true);
    assert.equal(cat.hosted, false);
    assert.equal(cat.devices.length, 12);
    assert.ok(cat.lineup.some((l: { typeName: string; udid?: string }) => l.typeName === "iPhone 16 Plus" && !l.udid));

    const boot = await http(gw.url, "POST", "/simulator", { headers, body: { action: "boot", udid: PRO } });
    assert.equal(boot.status, 200, boot.body);
    const after = JSON.parse(boot.body);
    assert.equal(after.catalog.devices.find((d: { udid: string }) => d.udid === PRO).state, "Booted");
    assert.ok(calls.some((c) => c.join(" ") === `xcrun simctl boot ${PRO}`));

    const frame = await http(gw.url, "GET", `/simulator/frame?udid=${PRO}`, { headers });
    assert.equal(frame.status, 200);
    assert.match(String(frame.headers["content-type"]), /jpeg/);
    const ac = new AbortController();
    const sse = await fetch(`${gw.url}/simulator/stream?udid=${PRO}`, { headers, signal: ac.signal });
    assert.equal(sse.status, 200);
    const reader = sse.body!.getReader();
    let text = "";
    await until(async () => { const { value } = await reader.read(); text += new TextDecoder().decode(value); return /event: frame/.test(text); }, 4000);
    ac.abort();
    assert.ok(text.includes(`"udid":"${PRO}"`));

    const add = await http(gw.url, "POST", "/simulator", { headers, body: { action: "create", type: "com.apple.CoreSimulator.SimDeviceType.iPhone-16-Plus", runtime: "com.apple.CoreSimulator.SimRuntime.iOS-26-5" } });
    assert.equal(add.status, 200, add.body);
    assert.match(JSON.parse(add.body).message, /Added iPhone 16 Plus \(iOS 26\.5\)/);
    assert.ok(calls.some((c) => c.slice(0, 3).join(" ") === "xcrun simctl create" && c[3] === "iPhone 16 Plus"));
    const plus = JSON.parse(add.body).catalog.lineup.find((l: { typeName: string }) => l.typeName === "iPhone 16 Plus");
    assert.equal(plus.udid, NEW);

    const bad = await http(gw.url, "POST", "/simulator", { headers, body: { action: "create", type: "com.apple.CoreSimulator.SimDeviceType.iPhone-16-Plus", runtime: "com.apple.CoreSimulator.SimRuntime.iOS-99-0" } });
    assert.equal(bad.status, 409);
    assert.equal((await http(gw.url, "POST", "/simulator", { headers, body: { action: "describe", udid: PRO } })).status, 400);
  } finally { await gw.close(); }
});

test("hosted with no paired Mac: the tab explains the Simulator runs on your Mac and links Daebot for Mac; nothing is sent", async () => {
  const st = tmpStatic();
  writeFileSync(join(st.dir, "login.html"), "<!doctype html><title>login</title>");
  const token = randomBytes(18).toString("hex");
  const gw = await startGateway({ runtime: fakeRuntime(), port: 0, host: "127.0.0.1", staticDir: st.dir, hosted: { token, allowedHosts: ["daebot.live", "localhost"] } });
  try {
    const H = { host: "daebot.live", "x-forwarded-proto": "https" };
    const lr = await http(gw.url, "POST", "/login", { headers: H, body: { token } });
    const cookie = String(([] as string[]).concat(lr.headers["set-cookie"] as string[])[0]).split(";")[0];
    const headers = { ...H, cookie };
    const r = await http(gw.url, "GET", "/simulator", { headers });
    assert.equal(r.status, 200, r.body);
    const body = JSON.parse(r.body);
    assert.equal(body.hosted, true);
    assert.equal(body.available, false);
    assert.equal(body.noMac, true);
    assert.equal(body.note, MSG_TAB_NO_MAC);
    assert.equal(body.download, DAEBOT_MAC_DOWNLOAD);
    const boot = await http(gw.url, "POST", "/simulator", { headers, body: { action: "boot", udid: PRO } });
    assert.equal(boot.status, 409);
    const erase = await http(gw.url, "POST", "/simulator", { headers, body: { action: "erase", udid: PRO } });
    assert.equal(erase.status, 409);
    assert.match(erase.body, /Mac app/);
  } finally { await gw.close(); }
});

test("hosted with the user's paired Mac: the catalog comes from that Mac; an older Mac app's list lines still show its devices", async () => {
  const rig = await hostedRig();
  try {
    const mac = "d_" + "a".repeat(16);
    const poll = () => rig.host(rig.keys.alice, "POST", "/api/sync/device/poll", { deviceId: mac, name: "Studio Mac", os: "mac", kind: "machine", wait: 0, bots: [] });
    assert.equal((await poll()).status, 200);
    const web = await rig.as(rig.keys.alice);
    const answer = async (reply: (action: string) => { events: unknown[]; error?: string }) => {
      const jobs = await until(async () => { const j = JSON.parse((await poll()).body).jobs as { id: string; simulator?: { action: string } }[]; return j.length ? j : undefined; }) as { id: string; simulator?: { action: string } }[];
      for (const j of jobs) {
        const r = reply(j.simulator!.action);
        await rig.host(rig.keys.alice, "POST", `/api/sync/device/jobs/${j.id}/events`, { events: r.events, done: true, ...(r.error ? { error: r.error } : {}) });
      }
      return jobs.map((j) => j.simulator!.action);
    };
    // A current Mac app answers `catalog` with JSON.
    const cat = JSON.stringify({ ...JSON.parse(JSON.stringify(await import("../../src/devices/simulator-catalog.ts").then((m) => m.buildCatalog(RAW)))) });
    const pending = web("GET", "/simulator");
    assert.deepEqual(await answer(() => ({ events: [{ type: "notice", level: "info", text: cat }] })), ["catalog"]);
    const got = JSON.parse((await pending).body);
    assert.equal(got.available, true, JSON.stringify(got).slice(0, 300));
    assert.equal(got.hosted, true);
    assert.equal(got.where, 'your Mac "Studio Mac"');
    assert.equal(got.devices.length, 12);
    assert.ok(got.lineup.length > 5);

    // A Mac app from before the tab does not know `catalog`: its `list` lines give the devices.
    await new Promise((r) => setTimeout(r, 4100)); // past the short catalog cache
    const pending2 = web("GET", "/simulator");
    assert.deepEqual(await answer(() => ({ events: [], error: "simulator: action must be list, boot, shutdown" })), ["catalog"]);
    assert.deepEqual(await answer(() => ({ events: [{ type: "notice", level: "info", text: `${PRO}  Booted    iPhone 17 Pro  com.apple.CoreSimulator.SimRuntime.iOS-26-5` }] })), ["list"]);
    const old = JSON.parse((await pending2).body);
    assert.equal(old.available, true);
    assert.equal(old.source, "list");
    assert.equal(old.devices[0].name, "iPhone 17 Pro");
    assert.equal(old.devices[0].state, "Booted");
    assert.match(old.note, /Update the Daebot Mac app/);
  } finally { await rig.close(); }
});
