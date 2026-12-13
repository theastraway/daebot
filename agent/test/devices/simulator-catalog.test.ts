import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildCatalog, catalogFromList, MSG_NO_IOS_RUNTIME, osFromRuntimeId, platformOf, productLine, sanitizeCatalog } from "../../src/devices/simulator-catalog.ts";
// @ts-expect-error plain browser module
import { activityLine, groupDevices, matchesFilter, runningDevices, startChatText } from "../../web/simulator-pane.js";

const RAW = readFileSync(fileURLToPath(new URL("./fixtures/simctl-catalog.json", import.meta.url)), "utf8");

test("simctl JSON: every device with its platform, OS and model, and the installed runtimes", () => {
  const c = buildCatalog(RAW, { idb: false });
  assert.equal(c.available, true);
  assert.equal(c.iosRuntime, true);
  assert.equal(c.hint, undefined);
  assert.equal(c.devices.length, 12);
  assert.deepEqual(c.runtimes.map((r) => r.name), ["iOS 26.5"]);
  const pro = c.devices.find((d) => d.name === "iPhone 17 Pro")!;
  assert.equal(pro.platform, "iphone");
  assert.equal(pro.os, "iOS 26.5");
  assert.match(pro.typeId, /SimDeviceType\.iPhone-17-Pro$/);
  assert.equal(c.devices.filter((d) => d.platform === "ipad").length, 6);
});

test("the Apple lineup: newest model per product line, a stock device stands for it, a missing model is offered to add", () => {
  const c = buildCatalog(RAW);
  const names = c.lineup.map((l) => l.typeName);
  for (const n of ["iPhone 17 Pro", "iPhone 17 Pro Max", "iPhone Air", "iPhone 17", "iPhone 17e", "iPad Pro 13-inch (M5)", "iPad Pro 11-inch (M5)", "iPad Air 13-inch (M4)", "iPad Air 11-inch (M4)", "iPad (A16)", "iPad mini (A17 Pro)"]) assert.ok(names.includes(n), n);
  // Older generations and memory variants are not the current lineup.
  for (const n of ["iPhone 16 Pro", "iPhone 15", "iPad Pro 13-inch (M4)", "iPad Pro 13-inch (M5) (16GB)", "iPad Air 13-inch (M3)"]) assert.ok(!names.includes(n), n);
  const pro = c.lineup.find((l) => l.typeName === "iPhone 17 Pro")!;
  assert.equal(c.devices.find((d) => d.udid === pro.udid)?.name, "iPhone 17 Pro", "the stock device, not a custom-named copy");
  const plus = c.lineup.find((l) => l.typeName === "iPhone 16 Plus")!;
  assert.equal(plus.udid, undefined, "no device yet: the tab offers Add");
  assert.match(plus.runtime, /SimRuntime\.iOS-26-5$/);
  assert.equal(c.lineup[0].platform, "iphone");
});

test("no iOS runtime: the catalog still lists what is there and carries the install step, never a download", () => {
  const j = JSON.parse(RAW);
  j.runtimes = [];
  const c = buildCatalog(JSON.stringify(j));
  assert.equal(c.iosRuntime, false);
  assert.equal(c.hint, MSG_NO_IOS_RUNTIME);
  assert.equal(c.lineup.length, 0);
  assert.throws(() => buildCatalog("not json"));
});

test("names, platforms and runtimes", () => {
  assert.equal(productLine("iPhone 17 Pro"), productLine("iPhone 16 Pro"));
  assert.notEqual(productLine("iPhone 17e"), productLine("iPhone 17"));
  assert.equal(productLine("iPad Pro 13-inch (M5)"), productLine("iPad Pro 13-inch (M4)"));
  assert.notEqual(productLine("iPad Pro 13-inch (M5)"), productLine("iPad Pro 11-inch (M5)"));
  assert.equal(osFromRuntimeId("com.apple.CoreSimulator.SimRuntime.iOS-26-5"), "iOS 26.5");
  assert.equal(osFromRuntimeId("com.apple.CoreSimulator.SimRuntime.xrOS-2-0"), "visionOS 2.0");
  assert.equal(platformOf("Apple Watch"), "watch");
  assert.equal(platformOf("Apple TV"), "tv");
  assert.equal(platformOf("Apple Vision"), "vision");
  assert.equal(platformOf("", "iPad mini", ""), "ipad");
});

test("an older Mac app's list lines become a device-only catalog; a relayed catalog is re-validated", () => {
  const c = catalogFromList([
    { udid: "7B6E12C1-AEE8-4EAE-B677-C11D8D188266", state: "Booted", name: "iPhone 17 Pro", runtime: "com.apple.CoreSimulator.SimRuntime.iOS-26-5" },
    { udid: "not-a-udid", state: "Shutdown", name: "x", runtime: "y" },
  ]);
  assert.equal(c.devices.length, 1);
  assert.equal(c.devices[0].os, "iOS 26.5");
  assert.equal(c.source, "list");
  assert.equal(c.lineup.length, 0);
  assert.match(c.note, /Update the Daebot Mac app/);
  const s = sanitizeCatalog({
    available: true, note: "ok", idb: true,
    devices: [{ udid: "7b6e12c1-aee8-4eae-b677-c11d8d188266", name: "A".repeat(500), state: "Booted", platform: "toaster", runtime: "r", os: "iOS 26.5", typeId: "evil" }, { udid: "../../x" }],
    lineup: [{ typeId: "com.apple.CoreSimulator.SimDeviceType.iPhone-17", runtime: "com.apple.CoreSimulator.SimRuntime.iOS-26-5", typeName: "iPhone 17", platform: "iphone" }, { typeId: "nope", runtime: "nope" }],
  })!;
  assert.equal(s.devices.length, 1);
  assert.equal(s.devices[0].udid, "7B6E12C1-AEE8-4EAE-B677-C11D8D188266");
  assert.equal(s.devices[0].name.length, 80);
  assert.equal(s.devices[0].platform, "other");
  assert.equal(s.devices[0].typeId, "");
  assert.equal(s.lineup.length, 1);
  assert.equal(sanitizeCatalog("x"), undefined);
});

test("the tab groups devices by platform then OS (newest first), filters, and names running devices", () => {
  const devs = [
    { udid: "1", name: "iPhone 17", platform: "iphone", os: "iOS 26.5", state: "Shutdown" },
    { udid: "2", name: "iPhone 16", platform: "iphone", os: "iOS 18.6", state: "Booted" },
    { udid: "3", name: "iPad (A16)", platform: "ipad", os: "iOS 26.5", state: "Shutdown" },
    { udid: "4", name: "Apple Watch Series 11 (46mm)", platform: "watch", os: "watchOS 26.0", state: "Shutdown" },
    { udid: "5", name: "iPhone 17 Pro", platform: "iphone", os: "iOS 26.5", state: "Booted" },
  ];
  const g = groupDevices(devs);
  assert.deepEqual(g.map((x: { platform: string }) => x.platform), ["iphone", "ipad", "watch"]);
  assert.deepEqual(g[0].runtimes.map((r: { os: string }) => r.os), ["iOS 26.5", "iOS 18.6"]);
  assert.deepEqual(g[0].runtimes[0].devices.map((d: { name: string }) => d.name), ["iPhone 17", "iPhone 17 Pro"]);
  assert.equal(matchesFilter(devs[3], "watch 46"), true);
  assert.equal(matchesFilter(devs[0], "ipad"), false);
  assert.equal(matchesFilter(devs[2], "iPad 26.5"), true);
  assert.deepEqual(runningDevices({ devices: devs }).map((d: { udid: string }) => d.udid), ["2", "5"]);
  assert.match(startChatText({ name: "iPhone 17 Pro", os: "iOS 26.5", udid: "5" }), /"iPhone 17 Pro" \(iOS 26\.5, udid 5\)/);
  assert.equal(activityLine({ args: { action: "boot", name: "iPhone 17" }, status: "ok" }), "Started iPhone 17");
  assert.equal(activityLine({ args: { action: "tap", udid: "7B6E12C1-AEE8" }, status: "fail" }), "Tapped 7B6E12C1 (failed)");
});
