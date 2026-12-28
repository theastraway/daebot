import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { CHECK_INTERVAL_MS, FEED_URL, FIRST_CHECK_DELAY_MS, IDLE_INSTALL_MINUTES, IDLE_POLL_MS, canInstallUnattended, createUpdater, feedChannel, flushSyncBeforeRelaunch, idleInstallEnabled, makeWhenIdle, updaterDisabledReason } from "../src/lib/updater.mjs";
import { buildAppMenuTemplate, buildTrayTemplate, flatten } from "../src/lib/menu.mjs";

const WIN = { name: "the window" };
function rig(over = {}) {
  const au = new EventEmitter();
  au.calls = [];
  au.setFeedURL = (o) => au.calls.push(["setFeedURL", o]);
  au.checkForUpdates = async () => { au.calls.push(["check"]); if (au.onCheck) await au.onCheck(); return { downloadPromise: Promise.resolve() }; };
  au.quitAndInstall = (...a) => { au.calls.push(["quitAndInstall", ...a]); if (au.installThrows) throw new Error("boom"); };
  const dialogs = [];
  const dialog = { async showMessageBox(...a) { dialogs.push(a.at(-1)); dialog.windows.push(a.length > 1 ? a[0] : null); return { response: dialog.answer ?? 1 }; }, windows: [] };
  const timers = { fires: [], intervals: [], cleared: [], setTimeout: (f, ms) => { timers.fires.push([f, ms]); return { unref() {} }; }, setInterval: (f, ms) => { timers.intervals.push([f, ms]); return { unref() {} }; }, clearTimeout: (t) => timers.cleared.push(t), clearInterval: (t) => timers.cleared.push(t) };
  const events = { prepared: 0, aborted: [], changes: [] };
  const u = createUpdater({
    loadAutoUpdater: async () => au, dialog, platform: "darwin", arch: "arm64", version: "0.2.0", env: {}, isPackaged: true, smoke: false,
    prepareForInstall: async () => { events.prepared++; }, onInstallAborted: (m) => events.aborted.push(m), onChange: (s) => events.changes.push(s.status), timers, promptWindow: () => WIN,
    ...over,
  });
  return { au, u, dialog, dialogs, timers, events };
}
const downloaded = (au, v = "0.3.0") => { au.emit("update-available", { version: v }); au.emit("update-downloaded", { version: v }); };
const tick = () => new Promise((r) => setImmediate(r));

test("channel: only Windows on ARM leaves latest.yml; the feed is the daebot download folder", () => {
  assert.equal(feedChannel({ platform: "win32", arch: "arm64" }), "latest-arm64");
  for (const [platform, arch] of [["win32", "x64"], ["darwin", "arm64"], ["darwin", "x64"], ["linux", "x64"]]) assert.equal(feedChannel({ platform, arch }), "latest");
  assert.equal(FEED_URL, "https://download.m-i-n-d.ai/download/daebot/");
});

test("disabled in smoke, unpackaged, opt-out, a .deb and unknown platforms; enabled for packaged mac/win/AppImage", () => {
  const base = { isPackaged: true, smoke: false, platform: "darwin", env: {} };
  assert.equal(updaterDisabledReason(base), null);
  assert.equal(updaterDisabledReason({ ...base, platform: "win32" }), null);
  assert.match(updaterDisabledReason({ ...base, smoke: true }), /smoke/);
  assert.match(updaterDisabledReason({ ...base, isPackaged: false }), /packaged/);
  assert.match(updaterDisabledReason({ ...base, env: { DAEBOT_DISABLE_UPDATES: "1" } }), /DISABLE/);
  assert.match(updaterDisabledReason({ ...base, platform: "linux" }), /AppImage/);
  assert.equal(updaterDisabledReason({ ...base, platform: "linux", env: { APPIMAGE: "/x/Daebot.AppImage" } }), null);
  assert.match(updaterDisabledReason({ ...base, platform: "freebsd" }), /unsupported/);
});

test("a disabled updater never loads electron-updater, never schedules, and has no menu item", async () => {
  let loaded = 0;
  const { u, timers } = rig({ smoke: true, loadAutoUpdater: async () => { loaded++; } });
  assert.equal(await u.start(), false);
  assert.equal(loaded, 0);
  assert.equal(timers.fires.length + timers.intervals.length, 0);
  assert.equal(u.menuItem(), null);
  assert.equal(u.getState().status, "disabled");
  assert.equal(await u.install(), false);
  assert.equal(u.installOnQuit(), false);
});

test("start: background download + install on quit, feed set per arch, check at 20 s then every 6 h", async () => {
  const { au, u, timers } = rig({ platform: "win32", arch: "arm64" });
  assert.equal(await u.start(), true);
  assert.equal(au.autoDownload, true);
  assert.equal(au.autoInstallOnAppQuit, true);
  assert.equal(au.allowDowngrade, false);
  assert.deepEqual(au.calls[0], ["setFeedURL", { provider: "generic", url: FEED_URL, channel: "latest-arm64" }]);
  assert.equal(timers.fires[0][1], FIRST_CHECK_DELAY_MS);
  assert.equal(FIRST_CHECK_DELAY_MS, 20_000);
  assert.equal(timers.intervals[0][1], CHECK_INTERVAL_MS);
  assert.equal(CHECK_INTERVAL_MS, 3600 * 1000);
  await u.start(); // idempotent
  assert.equal(timers.fires.length, 1);
  timers.fires[0][0]();
  await tick();
  assert.deepEqual(au.calls.filter((c) => c[0] === "check").length, 1);
  assert.equal(timers.intervals[1][1], IDLE_POLL_MS, "the install-when-idle pass runs on its own timer");
  u.stop();
  assert.equal(timers.cleared.length, 3);
});

test("scheduled checks are silent when up to date; the menu check says so", async () => {
  const { au, u, dialogs } = rig();
  await u.start();
  au.onCheck = async () => { au.emit("checking-for-update"); au.emit("update-not-available", { version: "0.2.0" }); };
  await u.check("timer");
  assert.equal(dialogs.length, 0);
  assert.equal(u.getState().status, "not-available");
  await u.check("menu", { manual: true });
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].message, /up to date/);
});

test("a manual check that fails says so; a scheduled failure is only recorded", async () => {
  const { au, u, dialogs } = rig();
  await u.start();
  au.checkForUpdates = async () => { throw new Error("net down"); };
  await u.check("timer");
  assert.equal(dialogs.length, 0);
  assert.equal(u.getState().status, "error");
  await u.check("menu", { manual: true });
  assert.match(dialogs[0].message, /Could not check/);
  assert.match(dialogs[0].detail, /net down/);
});

test("progress updates the menu text; downloaded asks Restart now / Later once per version", async () => {
  const { au, u, dialogs } = rig();
  await u.start();
  assert.equal(u.menuItem().label, "Check for updates...");
  au.emit("checking-for-update");
  assert.equal(u.menuItem().label, "Checking for updates...");
  au.emit("update-available", { version: "0.3.0" });
  au.emit("download-progress", { percent: 41.6 });
  assert.equal(u.menuItem().label, "Downloading update 0.3.0... 42%");
  assert.equal(u.menuItem().enabled, false);
  au.emit("update-downloaded", { version: "0.3.0" });
  await tick();
  assert.equal(dialogs.length, 1);
  assert.deepEqual(dialogs[0].buttons, ["Restart now", "Later"]);
  assert.match(dialogs[0].message, /Daebot 0\.3\.0 is ready/);
  assert.equal(u.menuItem().label, "Restart to Update to 0.3.0...");
  au.emit("update-downloaded", { version: "0.3.0" }); // same version again: no second prompt
  await tick();
  assert.equal(dialogs.length, 1);
});

test("Restart now: prepares the app first, then quitAndInstall (silent + run-after on Windows)", async () => {
  for (const [platform, args] of [["darwin", [false, true]], ["win32", [true, true]]]) {
    const { au, u, dialog, events } = rig({ platform });
    dialog.answer = 0;
    await u.start();
    downloaded(au);
    await tick(); await tick();
    assert.equal(events.prepared, 1);
    assert.deepEqual(au.calls.at(-1), ["quitAndInstall", ...args]);
  }
});

test("order: the app is quiesced before quitAndInstall runs (so the hide-on-close window and before-quit cannot block it)", async () => {
  const order = [];
  const { au, u, dialog } = rig({ prepareForInstall: async () => { await tick(); order.push("prepared"); } });
  au.quitAndInstall = () => order.push("quitAndInstall");
  dialog.answer = 0;
  await u.start();
  downloaded(au);
  await tick(); await tick(); await tick();
  assert.deepEqual(order, ["prepared", "quitAndInstall"]);
});

test("Later: nothing installs now; the menu item and installOnQuit still apply it later", async () => {
  const { au, u, dialog, events } = rig();
  dialog.answer = 1;
  await u.start();
  downloaded(au);
  await tick();
  assert.equal(events.prepared, 0);
  assert.equal(au.calls.some((c) => c[0] === "quitAndInstall"), false);
  assert.equal(u.installOnQuit(), true);
  assert.deepEqual(au.calls.at(-1), ["quitAndInstall", true, false]);
  assert.equal(u.installOnQuit(), false); // already installing
});

test("macOS: a message always hangs on the window, because one without a window stops the whole app until it is answered", async () => {
  let shown = null;
  const { au, u, dialog, dialogs } = rig({ promptWindow: () => shown, revealWindow: () => { shown = WIN; } });
  await u.start();
  downloaded(au); await tick();
  assert.equal(dialogs.length, 0, "nothing is asked while the window is hidden");
  assert.match(u.menuItem().label, /Restart to Update/);
  shown = WIN;
  await u.windowShown(); await u.windowShown();
  assert.equal(dialogs.length, 1, "asked once when the window is back");
  shown = null;
  await u.check("menu", { manual: true });
  assert.equal(dialogs.length, 2, "a check from the menu brings the window up and answers");
  assert.deepEqual(dialog.windows, [WIN, WIN]);
});

test("macOS: with no window at all nothing is shown, rather than a message that stops the app", async () => {
  const { au, u, dialogs } = rig({ promptWindow: () => null });
  await u.start();
  downloaded(au); await tick();
  await u.check("menu", { manual: true });
  assert.equal(dialogs.length, 0);
  assert.equal(u.getState().status, "downloaded");
});

test("Windows: the message needs no window, as before", async () => {
  const { au, u, dialog, dialogs } = rig({ platform: "win32", promptWindow: () => null });
  await u.start();
  downloaded(au); await tick();
  assert.equal(dialogs.length, 1);
  assert.deepEqual(dialog.windows, [null]);
});

test("the menu item installs a downloaded update, and a manual check re-asks after Later", async () => {
  const { au, u, dialog, dialogs, events } = rig();
  dialog.answer = 1;
  await u.start();
  downloaded(au);
  await tick();
  await u.check("menu", { manual: true });
  assert.equal(dialogs.length, 2);
  dialog.answer = 0;
  u.menuItem().click();
  await tick(); await tick();
  assert.equal(events.prepared, 1);
});

test("a failed quitAndInstall hands the app back instead of leaving it half stopped", async () => {
  const { au, u, dialog, events } = rig();
  dialog.answer = 0;
  au.installThrows = true;
  await u.start();
  downloaded(au);
  await tick(); await tick();
  assert.deepEqual(events.aborted, ["boom"]);
  // an async installer error after quitAndInstall was accepted is handled the same way
  au.installThrows = false;
  assert.equal(await u.install(), true);
  au.emit("error", new Error("squirrel failed"));
  assert.deepEqual(events.aborted, ["boom", "squirrel failed"]);
  assert.equal(u.getState().status, "downloaded");
});

test("a download error shows as error and a later check can recover", async () => {
  const { au, u } = rig();
  await u.start();
  au.emit("update-available", { version: "0.3.0" });
  au.emit("error", new Error("sha512 mismatch"));
  assert.equal(u.getState().status, "error");
  assert.equal(u.menuItem().label, "Check for updates...");
  await u.check("timer");
  assert.equal(au.calls.filter((c) => c[0] === "check").length, 1);
});

test("menu builders: the update item is placed in the tray and the Mac app menu, and absent when null", () => {
  const h = { toggle() {}, newSession() {}, quit() {}, hideWindow() {}, setKernelMode() {}, signOut() {} };
  const item = { label: "Check for updates...", enabled: true, click() {} };
  assert.ok(flatten(buildTrayTemplate({ windowVisible: true, kernelMode: "shadow", shortcut: null, handlers: h, update: item })).some((i) => i.path === "Check for updates..."));
  assert.ok(flatten(buildAppMenuTemplate({ handlers: h, isMac: true, update: item })).some((i) => i.path === "Daebot > Check for updates..."));
  assert.equal(flatten(buildTrayTemplate({ windowVisible: true, kernelMode: "shadow", shortcut: null, handlers: h, update: null })).some((i) => /update/i.test(i.path)), false);
  assert.equal(flatten(buildAppMenuTemplate({ handlers: h, isMac: true })).some((i) => /update/i.test(i.path)), false);
});

// ---- Always-on machines (a client's always-on box, Nov 2026: 0.3.61 staged on Nov 27, never checked again, still on 0.3.60 with the feed at 0.3.69) ----

test("a staged update does not stop the hourly check: a newer feed version is downloaded in its place", async () => {
  const { au, u, dialogs } = rig();
  await u.start();
  downloaded(au, "0.3.61");
  await tick();
  assert.equal(u.getState().status, "downloaded");
  // the hourly timer fires: it must reach the feed (before the fix it returned early on "downloaded")
  au.onCheck = async () => { au.emit("checking-for-update"); au.emit("update-available", { version: "0.3.69" }); au.emit("download-progress", { percent: 50 }); };
  await u.check("timer");
  assert.equal(au.calls.filter((c) => c[0] === "check").length, 1);
  assert.equal(u.getState().status, "downloading");
  assert.equal(u.getState().nextVersion, "0.3.69");
  au.emit("update-downloaded", { version: "0.3.69" });
  await tick();
  assert.equal(u.getState().status, "downloaded");
  assert.equal(u.getState().nextVersion, "0.3.69");
  assert.equal(u.menuItem().label, "Restart to Update to 0.3.69...");
  assert.equal(dialogs.length, 2, "the newer version is offered too");
});

test("a re-check that finds nothing newer (or fails) keeps the staged update ready to install", async () => {
  const { au, u } = rig();
  await u.start();
  downloaded(au, "0.3.61");
  await tick();
  au.onCheck = async () => { au.emit("checking-for-update"); assert.equal(u.getState().status, "downloaded", "no flicker to checking"); au.emit("update-not-available", { version: "0.3.61" }); };
  await u.check("timer");
  assert.deepEqual([u.getState().status, u.getState().nextVersion], ["downloaded", "0.3.61"]);
  // the same version again (electron-updater re-announces what is cached): stays downloaded
  au.onCheck = async () => { au.emit("update-available", { version: "0.3.61" }); au.emit("update-downloaded", { version: "0.3.61" }); };
  await u.check("timer");
  assert.equal(u.getState().status, "downloaded");
  // network down, or a newer download failing: the staged one is still there
  au.checkForUpdates = async () => { throw new Error("net down"); };
  await u.check("timer");
  assert.deepEqual([u.getState().status, u.getState().nextVersion], ["downloaded", "0.3.61"]);
  au.checkForUpdates = async () => { au.emit("update-available", { version: "0.3.69" }); au.emit("error", new Error("sha512 mismatch")); return {}; };
  await u.check("timer");
  assert.deepEqual([u.getState().status, u.getState().nextVersion], ["downloaded", "0.3.61"]);
  assert.equal(await u.install(), true);
});

test("install when idle: on with Keep working or DAEBOT_IDLE_INSTALL=1, off with DAEBOT_IDLE_INSTALL=0", () => {
  assert.equal(idleInstallEnabled({ keepWorking: true, env: {} }), true);
  assert.equal(idleInstallEnabled({ keepWorking: false, env: {} }), false);
  assert.equal(idleInstallEnabled({ keepWorking: false, env: { DAEBOT_IDLE_INSTALL: "1" } }), true);
  assert.equal(idleInstallEnabled({ keepWorking: true, env: { DAEBOT_IDLE_INSTALL: "0" } }), false);
});

test("install when idle: a staged update relaunches once idle (prepared first, silent + run-after), and is logged", async () => {
  const lines = [];
  let idle = { idle: false, reason: "1 turn(s) running" };
  const { au, u, timers, events } = rig({ platform: "win32", idleInstall: () => true, whenIdle: async () => idle, log: (l) => lines.push(l) });
  await u.start();
  const idleTimer = timers.intervals[1][0];
  assert.equal(await u.idleTick(), false, "nothing staged: nothing to do");
  downloaded(au, "0.3.69");
  await tick();
  assert.equal(await u.idleTick(), false);
  assert.ok(lines.some((l) => /idle install of 0\.3\.69 waits: 1 turn\(s\) running/.test(l)));
  assert.equal(events.prepared, 0);
  idle = { idle: true, reason: "nothing running" };
  idleTimer();
  await tick(); await tick(); await tick();
  assert.equal(events.prepared, 1);
  assert.deepEqual(au.calls.at(-1), ["quitAndInstall", true, true]);
  assert.ok(lines.some((l) => /idle install 0\.3\.69 \(from 0\.2\.0\)/.test(l)));
});

test("install when idle: off means the staged update waits for Restart or quit, as before", async () => {
  let asked = 0;
  const { au, u, events } = rig({ idleInstall: () => false, whenIdle: async () => { asked++; return { idle: true }; } });
  await u.start();
  downloaded(au);
  await tick();
  assert.equal(await u.idleTick(), false);
  assert.equal(asked, 0);
  assert.equal(events.prepared, 0);
});

test("install when idle: never while a newer version is still downloading, and a failing idle check is only a wait", async () => {
  const { au, u, events } = rig({ idleInstall: () => true, whenIdle: async () => { throw new Error("gateway gone"); } });
  await u.start();
  downloaded(au, "0.3.61");
  await tick();
  assert.equal(await u.idleTick(), false);
  au.emit("update-available", { version: "0.3.69" });
  au.emit("download-progress", { percent: 10 });
  assert.equal(await u.idleTick(), false);
  assert.equal(events.prepared, 0);
});

test("makeWhenIdle: needs the person away N minutes and the gateway to report nothing running", async () => {
  const calls = [];
  let gw = { idle: false, reason: "1 remote job(s)" };
  const f = async (url, init) => { calls.push([String(url), init.headers.authorization]); return new Response(JSON.stringify(gw), { status: 200 }); };
  let away = 60;
  const when = makeWhenIdle({ idleSeconds: () => away, gateway: () => ({ url: "http://127.0.0.1:5555", token: "tok" }), fetchImpl: f });
  assert.deepEqual(await when(), { idle: false, reason: `user active 1 min ago (needs ${IDLE_INSTALL_MINUTES})` });
  assert.equal(calls.length, 0, "the gateway is not asked while the person is at the machine");
  away = IDLE_INSTALL_MINUTES * 60;
  assert.deepEqual(await when(), { idle: false, reason: "1 remote job(s)" });
  assert.deepEqual(calls[0], ["http://127.0.0.1:5555/desktop/idle", "Bearer tok"]);
  gw = { idle: true, reason: "nothing running" };
  assert.equal((await when()).idle, true);
  assert.deepEqual(await makeWhenIdle({ idleSeconds: () => 99999, gateway: () => null, fetchImpl: f })(), { idle: false, reason: "gateway not running" });
});

test("flushSyncBeforeRelaunch: pushes queued sync through the gateway; a failure is logged, never thrown", async () => {
  const lines = [];
  const seen = [];
  const ok = await flushSyncBeforeRelaunch({ gateway: () => ({ url: "http://127.0.0.1:1", token: "t" }), log: (l) => lines.push(l), fetchImpl: async (url, init) => { seen.push([String(url), init.method]); return new Response(JSON.stringify({ dirty: 0, lastError: "" }), { status: 200 }); } });
  assert.deepEqual(seen, [["http://127.0.0.1:1/sync/now", "POST"]]);
  assert.equal(ok.ok, true);
  assert.match(lines[0], /0 session\(s\) still to send/);
  const bad = await flushSyncBeforeRelaunch({ gateway: () => ({ url: "http://127.0.0.1:1", token: "t" }), log: (l) => lines.push(l), fetchImpl: async () => { throw new Error("ECONNREFUSED"); } });
  assert.equal(bad.ok, false);
  assert.match(lines.at(-1), /next launch resends them/);
  assert.equal((await flushSyncBeforeRelaunch({ gateway: () => null })).ok, false);
});

test("the relaunch pushes sync before the app stops: prepareForInstall awaits the flush (main.mjs wiring)", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/main.mjs", import.meta.url), "utf8");
  const prep = src.slice(src.indexOf("prepareForInstall: async () => {"), src.indexOf("onInstallAborted:"));
  assert.ok(prep.indexOf("await flushSyncBeforeRelaunch") > -1 && prep.indexOf("await flushSyncBeforeRelaunch") < prep.indexOf("gateway.stop()"));
  assert.match(src, /idleInstall: \(\) => !SMOKE && idleInstallEnabled\(\{ keepWorking: config\.keepWorking/);
  assert.match(src, /whenIdle: makeWhenIdle\(\{ idleSeconds: \(\) => powerMonitor\.getSystemIdleTime\(\)/);
  assert.match(src, /unattended: \(\) => canInstallUnattended\(\{ platform: process\.platform, execPath: process\.execPath/);
});

test("install when idle: an install folder that needs admin rights (Program Files) never quits into an unanswered UAC prompt", async () => {
  const lines = [];
  let ok = false;
  const { au, u, events } = rig({ platform: "win32", idleInstall: () => true, whenIdle: async () => ({ idle: true }), log: (l) => lines.push(l),
    unattended: () => (ok ? { ok: true } : { ok: false, reason: "install folder C:\\Program Files\\Daebot needs admin rights (EPERM)" }) });
  await u.start();
  downloaded(au, "0.3.96");
  await tick();
  assert.equal(await u.idleTick(), false);
  assert.equal(await u.idleTick(), false);
  assert.equal(events.prepared, 0, "Daebot keeps running");
  assert.ok(!au.calls.some((c) => c[0] === "quitAndInstall"));
  assert.equal(lines.filter((l) => /idle install of 0\.3\.96 skipped: install folder .*admin rights/.test(l)).length, 1, "logged once per version");
  // A person can still install it: Restart now goes ahead (they are there to answer the prompt).
  assert.equal(await u.install(), true);
  assert.deepEqual(au.calls.at(-1), ["quitAndInstall", true, true]);
});

test("install when idle: a throwing unattended check is a skip, not an install", async () => {
  const { au, u, events } = rig({ platform: "win32", idleInstall: () => true, whenIdle: async () => ({ idle: true }), unattended: () => { throw new Error("probe crashed"); } });
  await u.start();
  downloaded(au);
  await tick();
  assert.equal(await u.idleTick(), false);
  assert.equal(events.prepared, 0);
});

test("canInstallUnattended: Windows probes the install folder; mac/linux always ok", () => {
  const path = { dirname: (p) => p.replace(/\\[^\\]+$/, ""), join: (a, b) => `${a}\\${b}` };
  const written = [], removed = [];
  const okFs = { writeFileSync: (p) => written.push(p), unlinkSync: (p) => removed.push(p) };
  assert.deepEqual(canInstallUnattended({ platform: "win32", execPath: "C:\\Users\\a\\AppData\\Local\\Programs\\Daebot\\Daebot.exe", fs: okFs, path }), { ok: true });
  assert.equal(written.length, 1);
  assert.match(written[0], /Programs\\Daebot\\\.daebot-write-probe-/);
  assert.deepEqual(removed, written, "the probe file is removed");
  const denied = { writeFileSync: () => { const e = new Error("EPERM: operation not permitted"); e.code = "EPERM"; throw e; }, unlinkSync: () => {} };
  const r = canInstallUnattended({ platform: "win32", execPath: "C:\\Program Files\\Daebot\\Daebot.exe", fs: denied, path });
  assert.equal(r.ok, false);
  assert.match(r.reason, /C:\\Program Files\\Daebot needs admin rights \(EPERM\)/);
  for (const platform of ["darwin", "linux"]) assert.deepEqual(canInstallUnattended({ platform, execPath: "/x/y", fs: denied, path }), { ok: true });
});
