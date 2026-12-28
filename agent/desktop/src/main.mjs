// Daebot desktop shell (Electron main process). Thin: it starts the gateway as a child, waits for /health,
// and shows the existing web UI. All decisions live in src/lib/* (unit-tested); this file is glue.
import { app, BrowserWindow, WebContentsView, Tray, Menu, powerSaveBlocker, globalShortcut, Notification, ipcMain, shell, nativeImage, nativeTheme, screen, session, dialog, systemPreferences, desktopCapturer, powerMonitor, protocol, clipboard } from "electron";
import { createRequire } from "node:module";
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { hostname, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ChildGateway, waitForHealth } from "./lib/child.mjs";
import { buildSpawnPlan, findBundledBinary, findNode } from "./lib/launcher.mjs";
import { clearKey, readConfigJson, readKey, resolveSignIn, saveKey, looksLikeMindKey } from "./lib/credentials.mjs";
import { AccountStore, accountsPath, dataDirFor } from "./lib/accounts.mjs";
import { fetchPortfolio, partitionFor, PORTFOLIO_URL } from "./lib/portfolio.mjs";
import { buildSignInPage } from "./lib/signin-page.mjs";
import { signInWithMind, DEFAULT_MIND_BASE_URL, migrateMindBaseUrl } from "./lib/mind-signin.mjs";
import { saveSetup } from "./lib/config.mjs";
import { APP_SCHEME, SETUP_URL, appProtocolHandler } from "./lib/app-protocol.mjs";
import { installTerminalCommand, recordCliPath, terminalStatus } from "./lib/terminal-cmd.mjs";
import { noteFor, runMindCompanion } from "./lib/mind-companion.mjs";
import { TENANT_PREFIX, menuAccounts, mintOwnedKey, ownedMinds } from "./lib/tenants.mjs";
import { setupModels } from "./lib/model-probe.mjs";
import { loadConfig, saveKernelMode, saveKeepWorking, saveShortcut, saveWatchScreen, isValidAccelerator, configPath, statePath, loadState, writeJson, resolveBounds, desktopHome } from "./lib/config.mjs";
import { isKernelMode } from "./lib/kernel.mjs";
import { migrateHome } from "./lib/home.mjs";
import { applyKeepWorking } from "./lib/keepworking.mjs";
import { installMediaPermissions } from "./lib/media-permission.mjs";
import { buildAppMenuTemplate, buildTrayTemplate } from "./lib/menu.mjs";
import { isOverlayPlatform, windowChromeOptions, titleBarOverlayFor, shortcutAction, runShortcut } from "./lib/winchrome.mjs";
import { buildLoadUrl, classifyUrl, originOf, redactUrl } from "./lib/allowlist.mjs";
import { buildConfirmNotification, createRateLimiter, shouldNotify, validateNotifyPayload } from "./lib/notify.mjs";
import { ConfirmWatcher } from "./lib/watcher.mjs";
import { keepWindowAlive } from "./lib/window-recovery.mjs";
import { canInstallUnattended, createUpdater, flushSyncBeforeRelaunch, idleInstallEnabled, makeWhenIdle } from "./lib/updater.mjs";
import { ScreenCapture } from "./lib/screen-capture.mjs";
import { createMacScreenGrab } from "./lib/screen-grab-mac.mjs";
import { createSurfaceGuard } from "./lib/surface-guard.mjs";
import { screenAccess, permissionSettingsUrl } from "./lib/screen-permission.mjs";
import { frameQuery, redDotBitmap } from "./lib/screen-frame.mjs";
import { CALENDAR_CHANNEL, createCalendarBridge, createCalendarHandler, findCalendarHelper } from "./lib/calendar.mjs";
import { devicesShotsFromArgv, ptyShotProbe, shotFilesFor, shotProbeFor } from "./lib/devices-shots.mjs";
import { createBrowserPane } from "./lib/browser-pane.mjs";
import { startBrowserChannel } from "./lib/browser-channel.mjs";
import { UI_STORAGE_LOAD, UI_STORAGE_SAVE, loadUiStorage, saveUiStorage, uiStoragePath } from "./lib/ui-storage.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SMOKE = process.argv.includes("--daebot-smoke");
// The app window's session partition. No "persist:" prefix: in-memory, so nothing about it is stored on disk.
const APP_PARTITION = "daebot";
// Screenshot flags are ignored unless this is the smoke process. A normal launch never sees them.
const DEVICE_SHOTS = devicesShotsFromArgv(process.argv, SMOKE);
const argValue = (name) => {
  const hit = process.argv.find((a) => a.startsWith(name + "="));
  return hit ? hit.slice(name.length + 1) : "";
};
// Persistence proof only. Visual panes use --daebot-devices-pane. Both are ignored without --daebot-smoke.
const BROWSER_PHASE = SMOKE ? argValue("--daebot-browser-phase") : "";
const BROWSER_PAGE = SMOKE ? argValue("--daebot-browser-page") : "";
const log = (...a) => process.stderr.write(`[daebot-desktop] ${a.join(" ")}\n`);

// --- process-level hygiene (before ready) ---
app.disableHardwareAcceleration(); // text UI: software rendering is plenty and drops the always-on GPU process (~70 MB)
app.commandLine.appendSwitch("use-mock-keychain"); // never touch the login keychain (no "Safe Storage" prompt)
// The setup and boot screens (src/setup/) are served from the app itself before any gateway exists (lib/app-protocol.mjs).
protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true } }]);
if (SMOKE) {
  // Browser shots reuse one userData so the partition can still be signed in on the second process.
  const browserShots = !!(DEVICE_SHOTS && !DEVICE_SHOTS.error && DEVICE_SHOTS.pane === "browser");
  const dir = browserShots ? join(DEVICE_SHOTS.dir, "userdata") : mkdtempSync(join(tmpdir(), "daebot-desktop-smoke-"));
  if (browserShots) mkdirSync(dir, { recursive: true });
  app.setPath("userData", dir);
  if (browserShots) process.env.DAEBOT_BROWSER_SHOTS = "1";
  app.setActivationPolicy?.("accessory");
  app.dock?.hide();
}
const gotLock = SMOKE ? true : app.requestSingleInstanceLock();
if (!gotLock) app.quit();
// Daebot's home is ~/.daebot. A pre-rename install has the legacy folder (lib/home.mjs LEGACY_HOME_DIR): move it once, here, before anything reads desktop.json, accounts.json or
// mind-key and before the gateway child starts (lib/home.mjs; if the move fails this run keeps using the legacy folder and the child follows).
if (!SMOKE && gotLock) migrateHome(process.env, log);

let config = loadConfig(SMOKE ? join(app.getPath("userData"), "desktop.json") : configPath());
const agentRoot = app.isPackaged ? join(process.resourcesPath, "agent") : resolve(here, "..", "..");
const entry = join(here, "child-entry.mjs");
const smokeHome = SMOKE ? app.getPath("userData") : null;
// The packaged app runs the bun-compiled binary from resources/bin; development falls back to node + child-entry.mjs.
const bundledBinary = app.isPackaged && !SMOKE ? findBundledBinary({ resourcesPath: process.resourcesPath }) : null;
let mindKey = null; // from the sign-in file; handed to the gateway child through its environment only, never logged
const accounts = new AccountStore(SMOKE ? join(app.getPath("userData"), "accounts.json") : accountsPath()); // every remembered MIND account (keys stay here)
let activeAcct = null; // the account the gateway child is running as; picks its own data directory

let win = null;
let winRecovery = null; // keeps the main window from ever staying blank (lib/window-recovery.mjs)
let uiLoads = 0; // loadUi() calls in progress
let tray = null;
let quitting = false;
let gatewayInfo = null; // { url, token, origin }
let browserPane = null;
let browserChannel = null;
let ptyHost = null;
let shotPtyPort = 0;
let watcher = null;
const notifyAllowed = createRateLimiter(5, 10_000);

const gateway = new ChildGateway({
  spawn,
  // The fake gateway seeds a real shell before it prints ready. The ordinary smoke run stays on the 20s default.
  readyTimeoutMs: DEVICE_SHOTS && !DEVICE_SHOTS.error ? DEVICE_SHOTS.readyTimeoutMs : undefined,
  plan: () => buildSpawnPlan({
    agentRoot, entry,
    binaryPath: bundledBinary,
    mindKey: (activeAcct ? activeAcct.key : mindKey) ?? undefined, // the key and the data folder always belong to the same account
    dataDir: dataDirFor(activeAcct),
    model: config.setup?.model,
    defaultHome: config.setup?.home,
    kernelMode: config.kernelMode,
    nodePath: findNode(),
    electronPath: process.execPath,
    baseEnv: process.env,
    fake: SMOKE,
    devicesShotsPane: DEVICE_SHOTS && !DEVICE_SHOTS.error ? DEVICE_SHOTS.pane : undefined,
    tokenPath: smokeHome ? join(smokeHome, "gateway-token") : undefined,
    ptyPort: shotPtyPort || undefined,
  }),
});
gateway.on("log", (s) => log("gateway:", s.trim().slice(0, 300)));

// ---------- window ----------
function bounds() {
  const areas = screen.getAllDisplays().map((d) => d.workArea);
  return resolveBounds(loadState(SMOKE ? join(smokeHome, "state.json") : statePath()).bounds, areas);
}

function saveBounds() {
  if (SMOKE || !win || win.isDestroyed()) return;
  try {
    const b = win.getNormalBounds();
    writeJson(statePath(), { ...loadState(), bounds: { ...b, maximized: win.isMaximized() } });
  } catch (e) { log("could not save window state:", String(e?.message ?? e)); }
}

function saveBrowserWidth(width) {
  if (SMOKE) return;
  try { writeJson(statePath(), { ...loadState(), browserPaneWidth: width }); }
  catch (e) { log("could not save browser width:", String(e?.message ?? e)); }
}

function createWindow() {
  const b = bounds();
  win = new BrowserWindow({
    ...b,
    minWidth: 480, minHeight: 360,
    show: false,
    title: "Daebot",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#14161c" : "#f6f6f4",
    ...windowChromeOptions(process.platform, nativeTheme.shouldUseDarkColors),
    webPreferences: {
      preload: join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false,
      partition: APP_PARTITION, // no "persist:" prefix: in-memory, so no cookie/keychain storage on disk
    },
  });
  if (b.maximized) win.maximize();
  const wc = win.webContents;
  if (isOverlayPlatform(process.platform)) {
    win.removeMenu();
    // No menu bar on Windows and Linux, so the shortcuts the menu gave us (copy, paste, reload, zoom, devtools...) live here.
    wc.on("before-input-event", (e, input) => {
      const action = shortcutAction(input, process.platform);
      if (!action) return;
      e.preventDefault();
      runShortcut(action, { wc, win, handlers });
    });
  }

  wc.setWindowOpenHandler(({ url }) => {
    if (classifyUrl(url, gatewayInfo?.origin) === "external") void shell.openExternal(url);
    return { action: "deny" };
  });
  const guard = (e, url) => {
    const kind = classifyUrl(url, gatewayInfo?.origin);
    if (kind === "internal") return;
    e.preventDefault();
    if (kind === "external") void shell.openExternal(url);
  };
  wc.on("will-navigate", guard);
  wc.on("will-redirect", guard);
  wc.on("will-attach-webview", (e) => e.preventDefault());
  winRecovery = keepWindowAlive({ wc, reload: loadUi, log, canCheck: () => uiLoads === 0 });

  win.on("close", (e) => {
    saveBounds();
    if (!quitting && !SMOKE) { e.preventDefault(); win.hide(); refreshTray(); }
  });
  win.on("show", () => { clearTimeout(trimTimer); refreshTray(); void winRecovery?.check(); void updater.windowShown(); });
  win.on("restore", () => void updater.windowShown());
  win.on("focus", () => void winRecovery?.check());
  win.on("hide", () => { scheduleTrim(); refreshTray(); });
  win.on("closed", () => { clearTimeout(trimTimer); win = null; });
  win.on("resized", saveBounds);
  win.on("moved", saveBounds);
  win.once("ready-to-show", () => { if (!SMOKE) win.show(); });
  try {
    try { browserPane?.destroy?.(); } catch { /* the previous window took its views with it */ }
    stopBrowserChannel();
    const savedWidth = !SMOKE && typeof loadState().browserPaneWidth === "number" ? loadState().browserPaneWidth : undefined;
    browserPane = createBrowserPane({
      WebContentsView,
      session,
      userData: app.getPath("userData"),
      log,
      contentView: win.contentView,
      getContentBounds: () => (win && !win.isDestroyed() ? win.getContentBounds() : { width: 1440, height: 900 }),
      getGatewayOrigin: () => gatewayInfo?.origin,
      initialWidth: savedWidth,
      onWidth: saveBrowserWidth,
    });
  } catch (e) { log("browser pane did not start:", String(e?.message ?? e)); }
  if (gatewayInfo) startBrowserChannelIfNeeded();
  return win;
}

// Idle RAM: a hidden window still holds a renderer + GPU process. Destroy it after idleTrimSeconds hidden;
// showWindow() recreates it. Sessions live in the gateway, so nothing but the on-screen transcript is lost.
let trimTimer = null;
function trimWindow() {
  if (!win || win.isDestroyed() || win.isVisible()) return;
  saveBounds();
  win.destroy();
  win = null;
  refreshTray();
}
function scheduleTrim() {
  clearTimeout(trimTimer);
  if (!config.idleTrimSeconds || quitting) return;
  trimTimer = setTimeout(trimWindow, config.idleTrimSeconds * 1000);
  trimTimer.unref?.();
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow(), void loadUi();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  app.focus?.({ steal: true });
}
const hideWindow = () => { if (win && !win.isDestroyed()) win.hide(); };
const toggleWindow = () => (win && !win.isDestroyed() && win.isVisible() && win.isFocused() ? hideWindow() : showWindow());

function newSession() {
  showWindow();
  win.webContents.executeJavaScript("document.getElementById('btn-new')?.click()", true).catch(() => {});
}

// ---------- loading the UI ----------
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function errorPage(message) {
  const dark = nativeTheme.shouldUseDarkColors;
  const html = `<!doctype html><meta charset=utf-8><title>Daebot</title><style>
  body{font:15px -apple-system,system-ui,sans-serif;margin:0;display:grid;place-items:center;height:100vh;background:${dark ? "#14161c" : "#f6f6f4"};color:${dark ? "#e8e8ea" : "#1c1c1e"}}
  main{max-width:520px;padding:32px}h1{font-size:20px;margin:0 0 8px}p{line-height:1.5;opacity:.8}code{font:13px ui-monospace,monospace}</style>
  <main><h1>Daebot could not start its gateway</h1><p>${esc(message)}</p><p>Fix the issue, then choose <b>Kernel mode</b> from the menu bar item (any mode) or quit and reopen the app.</p></main>`;
  return "data:text/html;charset=utf-8," + encodeURIComponent(html);
}

function ensureSmokeToken(path) {
  if (existsSync(path)) {
    const t = readFileSync(path, "utf8").trim();
    if (/^[0-9a-f]{64}$/.test(t)) return t;
  }
  const token = randomBytes(32).toString("hex");
  writeFileSync(path, token + "\n", { mode: 0o600 });
  try { chmodSync(path, 0o600); } catch { /* the write already used mode 0600 */ }
  return token;
}

async function ensurePtyHost(token) {
  if (ptyHost) return ptyHost;
  const { startPtyHost } = await import("./lib/pty-host.mjs");
  ptyHost = await startPtyHost({ token });
  return ptyHost;
}

function closePtyHost() {
  const host = ptyHost;
  ptyHost = null;
  shotPtyPort = 0;
  if (host) void host.close().catch(() => { /* already closed */ });
}

async function attachDesktopPty(info) {
  try {
    const host = await ensurePtyHost(info.token);
    const res = await fetch(new URL("/devices/pty", info.url), {
      method: "POST",
      headers: { authorization: `Bearer ${info.token}`, "content-type": "application/json" },
      body: JSON.stringify({ port: host.port }),
    });
    if (!res.ok) log("pty announce", res.status);
  } catch (e) {
    log("pty host did not attach:", String(e?.message ?? e).replace(/[0-9a-f]{32,}/gi, "[redacted]").slice(0, 180));
  }
}

async function startGateway() {
  // The pty shot seeds inside the gateway before it prints ready, so the host has to be up first.
  if (SMOKE && DEVICE_SHOTS && !DEVICE_SHOTS.error && DEVICE_SHOTS.pane === "pty" && smokeHome) {
    const token = ensureSmokeToken(join(smokeHome, "gateway-token"));
    const host = await ensurePtyHost(token);
    shotPtyPort = host.port;
  }
  const info = await gateway.start();
  await waitForHealth(info.url);
  gatewayInfo = { ...info, origin: originOf(info.url) };
  startWatcher();
  void resumeScreenAfterGateway();
  startBrowserChannelIfNeeded();
  if (!(DEVICE_SHOTS && !DEVICE_SHOTS.error && DEVICE_SHOTS.pane === "pty")) void attachDesktopPty(gatewayInfo);
  return gatewayInfo;
}

function stopBrowserChannel() {
  try { browserChannel?.stop(); } catch { /* ignore */ }
  browserChannel = null;
}

function startBrowserChannelIfNeeded() {
  if (!gatewayInfo || !browserPane || browserChannel) return;
  try {
    browserChannel = startBrowserChannel({ fetch: globalThis.fetch.bind(globalThis), origin: gatewayInfo.origin, token: gatewayInfo.token, pane: browserPane, log });
  } catch (e) { log("browser channel did not start:", String(e?.message ?? e)); }
}

async function loadUi() {
  if (!win || win.isDestroyed()) return;
  uiLoads += 1;
  try {
    // The M mascot's boot screen while the gateway starts (first launch of the day, an account switch); replaced by Daebot when it answers.
    if (!gatewayInfo && !SMOKE) void win.loadURL(`${SETUP_URL}?mode=boot`).catch(() => {});
    if (!gatewayInfo) await startGateway();
    log("loading", redactUrl(buildLoadUrl(gatewayInfo.url, gatewayInfo.token)));
    win.webContents.once("did-fail-load", (_e, c, d, u) => log("did-fail-load", c, d, redactUrl(u)));
    await win.loadURL(buildLoadUrl(gatewayInfo.url, gatewayInfo.token));
    if (SMOKE) log("smoke: loaded");
  } catch (e) {
    log("startup failed:", String(e?.message ?? e));
    if (win && !win.isDestroyed()) await win.loadURL(errorPage(String(e?.message ?? e))).catch(() => {});
    if (SMOKE) smokeFail(String(e?.message ?? e));
  } finally {
    uiLoads -= 1;
  }
}

// ---------- confirm-event watcher -> native notification ----------
function startWatcher() {
  stopWatcher();
  if (!gatewayInfo) return;
  const { url, token } = gatewayInfo;
  const wsUrl = new URL("/ws", url);
  wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
  wsUrl.searchParams.set("token", token);
  watcher = new ConfirmWatcher({
    listSessions: async () => {
      const r = await fetch(new URL("/sessions", url), { headers: { authorization: `Bearer ${token}` } });
      if (!r.ok) throw new Error(`sessions ${r.status}`);
      return (await r.json()).sessions ?? [];
    },
    connect: () => {
      const ws = new WebSocket(wsUrl.toString());
      const s = {
        onmessage: null, onclose: null,
        send: (t) => { if (ws.readyState === 1) ws.send(t); },
        close: () => { try { ws.close(); } catch { /* ignore */ } },
      };
      const pending = [];
      ws.onopen = () => { for (const t of pending.splice(0)) ws.send(t); };
      const rawSend = s.send;
      s.send = (t) => (ws.readyState === 0 ? pending.push(t) : rawSend(t));
      ws.onmessage = (ev) => s.onmessage?.(typeof ev.data === "string" ? ev.data : String(ev.data));
      ws.onclose = () => s.onclose?.();
      ws.onerror = () => {};
      return s;
    },
    onConfirm: (event) => {
      const focused = !!win && !win.isDestroyed() && win.isVisible() && win.isFocused();
      if (!shouldNotify(event, { visible: !!win && win.isVisible(), focused })) return;
      showNotification(buildConfirmNotification(event));
    },
  });
  watcher.start();
}
function stopWatcher() { watcher?.stop(); watcher = null; }

function showNotification({ title, body }) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  n.on("click", showWindow);
  n.show();
}

ipcMain.on("desktop:signout", (e, opts) => {
  if (classifyUrl(e.senderFrame?.url ?? "", gatewayInfo?.origin) !== "internal") return; // only our own UI
  void signOut({ all: !!(opts && typeof opts === "object" && opts.all === true) });
});

// Remembered accounts. The UI sees { id, name, active } only; keys never leave this process.
ipcMain.handle("desktop:accounts-list", async (e) => {
  if (!fromOurUi(e)) return [];
  const mine = accounts.publicList(), a = accounts.active();
  if (!a) return mine;
  try { return menuAccounts(mine, await ownedMinds({ key: a.key, base: mindBaseUrl() })); } catch { return mine; } // MIND unreachable: the remembered accounts still show
});
ipcMain.handle("desktop:account-switch", async (e, id) => (fromOurUi(e) && typeof id === "string" ? switchAccount(id) : { ok: false }));
ipcMain.handle("desktop:account-add", async (e) => (fromOurUi(e) ? addAccount() : { ok: false }));
// The Portfolio (lib/portfolio.mjs): every saved account's counts, each asked with its own key, and "Open" in a window of its own.
// Neither ever switches the active account (the Daebot Engineer dispatches into whichever account is active).
ipcMain.handle("desktop:accounts-portfolio", async (e) => (fromOurUi(e) ? fetchPortfolio({ store: accounts, base: (process.env.DAEBOT_SYNC_URL ?? "").trim() || "https://daebot.m-i-n-d.ai" }) : []));
const portfolioWins = new Map();
ipcMain.handle("desktop:account-open", (e, id) => {
  if (!fromOurUi(e) || typeof id !== "string") return { ok: false };
  const a = accounts.publicList().find((x) => x.id === id);
  if (!a) return { ok: false, error: "That account is not remembered on this computer." };
  const open = portfolioWins.get(id);
  if (open && !open.isDestroyed()) { open.show(); open.focus(); return { ok: true }; }
  const w = new BrowserWindow({ width: 1280, height: 860, title: `Daebot: ${a.name}`, webPreferences: { partition: partitionFor(id), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); return { action: "deny" }; });
  w.on("page-title-updated", (ev) => { ev.preventDefault(); w.setTitle(`Daebot: ${a.name}`); });
  w.on("closed", () => portfolioWins.delete(id));
  portfolioWins.set(id, w);
  keepWindowAlive({ wc: w.webContents, reload: () => w.loadURL(PORTFOLIO_URL), log });
  void w.loadURL(PORTFOLIO_URL);
  return { ok: true };
});

// In-window update control (the Updates bar in the sidebar). Same controller as the tray and app menu.
// The web UI tells us when its theme flips (the in-app toggle can differ from the OS), so the window buttons keep matching.
ipcMain.on("desktop:titlebar-theme", (e, dark) => {
  if (!isOverlayPlatform(process.platform) || !fromOurUi(e) || typeof dark !== "boolean") return;
  if (win && !win.isDestroyed() && e.sender === win.webContents) { try { win.setTitleBarOverlay(titleBarOverlayFor(dark)); } catch { /* window closing */ } }
});

const fromOurUi = (e) => classifyUrl(e.senderFrame?.url ?? "", gatewayInfo?.origin) === "internal";
ipcMain.on("desktop:browser-viewport", (e, rect) => { if (fromOurUi(e)) browserPane?.setViewport(rect); });
// The UI's localStorage survives a restart through ui-storage.json (see lib/ui-storage.mjs). Load is sync: the preload seeds
// localStorage before the page's own scripts read it. null = nothing saved yet (or not our UI), so the preload leaves storage as is.
const uiStorageFile = () => (SMOKE && smokeHome ? join(smokeHome, "ui-storage.json") : uiStoragePath());
ipcMain.on(UI_STORAGE_LOAD, (e) => { e.returnValue = fromOurUi(e) ? loadUiStorage(uiStorageFile()) : null; });
ipcMain.on(UI_STORAGE_SAVE, (e, items) => {
  if (!fromOurUi(e)) return;
  try { if (!saveUiStorage(items, uiStorageFile())) log("ui storage: snapshot rejected (shape or size)"); }
  catch (err) { log("could not save ui storage:", String(err?.message ?? err)); }
});
// Apple Calendar (Mac only): the bundled EventKit helper, run once per call and answered to our own window only. On other systems the channel
// does not exist and the preload exposes no `calendar`, so the web UI sees no Calendar bridge.
if (process.platform === "darwin") {
  const helperPath = findCalendarHelper({ resourcesPath: app.isPackaged ? process.resourcesPath : undefined, devDir: join(here, "..", "build", "bin") });
  ipcMain.handle(CALENDAR_CHANNEL, createCalendarHandler({ bridge: createCalendarBridge({ helperPath, spawn }), isOurUi: fromOurUi }));
}
const publicUpdateState = (s) => ({ enabled: updater.enabled, status: s.status, currentVersion: s.currentVersion, nextVersion: s.nextVersion, percent: s.percent, error: s.error ? String(s.error).slice(0, 300) : null });
function sendUpdateState(s) { try { if (win && !win.isDestroyed()) win.webContents.send("desktop:update-state", publicUpdateState(s)); } catch { /* window going away */ } }
ipcMain.handle("desktop:shortcut-get", (e) => (fromOurUi(e) ? config.shortcut : null));
ipcMain.handle("desktop:shortcut-set", (e, acc) => (fromOurUi(e) && (acc === null || typeof acc === "string") ? setShortcut(acc) : { ok: false }));
ipcMain.handle("desktop:update-get", (e) => (fromOurUi(e) ? publicUpdateState(updater.getState()) : null));
ipcMain.handle("desktop:update-check", async (e) => (fromOurUi(e) ? publicUpdateState(await updater.check("window", { manual: true })) : null));
ipcMain.handle("desktop:update-install", async (e) => (fromOurUi(e) ? updater.install() : false));

ipcMain.on("desktop:notify", (e, payload) => {
  if (classifyUrl(e.senderFrame?.url ?? "", gatewayInfo?.origin) !== "internal") return; // only our own UI
  const p = validateNotifyPayload(payload);
  if (!p || !notifyAllowed()) return;
  showNotification(p);
});

// ---------- sign-in (first run): one pasted MIND API key ----------
/** X-MIND-Client for the desktop app's own calls to MIND (the engine it starts sends the same surface): MIND's integration scoreboard. */
const mindClient = () => `daebot-desktop@${app.getVersion()}`;
const mindBaseUrl = () => (process.env.MIND_BASE_URL || migrateMindBaseUrl(readConfigJson(join(desktopHome(), "config.json")).mindBaseUrl) || DEFAULT_MIND_BASE_URL).replace(/\/+$/, "");

/** Asks MIND whether the key works. Resolves { ok } or { ok:false, error }; the key is never echoed in the error. */
async function checkKey(key) {
  if (!looksLikeMindKey(key)) return { ok: false, error: "That does not look like a MIND API key. It starts with mind_." };
  try {
    const r = await fetch(`${mindBaseUrl()}/profile`, { headers: { "X-API-Key": key.trim(), accept: "application/json", "X-MIND-Client": mindClient() }, signal: AbortSignal.timeout(15_000) });
    if (r.status === 401 || r.status === 403) return { ok: false, error: "MIND did not accept that key." };
    if (!r.ok) return { ok: false, error: "MIND could not check that key right now. Try again in a moment." };
    const j = await r.json().catch(() => ({}));
    return { ok: true, username: typeof j?.username === "string" ? j.username.slice(0, 80) : "" };
  } catch {
    return { ok: false, error: "Could not reach MIND. Check your connection and try again." };
  }
}

/** Shows the sign-in window and resolves with the saved key, or null if the window was closed. */
function promptForKey() {
  return new Promise((resolve) => {
    const w = new BrowserWindow({
      width: 460, height: 500, resizable: false, minimizable: false, maximizable: false, show: false, title: "Sign in to Daebot",
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#0c0b0a" : "#fbf6ee",
      webPreferences: { preload: join(here, "signin-preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false, partition: "daebot-signin" },
    });
    let done = false;
    const browserFlow = new AbortController();
    const finish = (v) => { if (done) return; done = true; browserFlow.abort(); ipcMain.removeHandler("daebot:signin"); ipcMain.removeHandler("daebot:signin-mind"); if (!w.isDestroyed()) w.destroy(); resolve(v); };
    let mindFlowRunning = false;
    ipcMain.handle("daebot:signin-mind", async (e) => {
      if (e.sender !== w.webContents) return { ok: false, error: "Sign-in failed." };
      if (mindFlowRunning) return { ok: false, error: "Sign-in is already open in your browser." };
      mindFlowRunning = true;
      try {
        const key = await signInWithMind({ mindBaseUrl: mindBaseUrl(), openExternal: (url) => shell.openExternal(url), signal: browserFlow.signal });
        const c = await checkKey(key);
        if (!c.ok) return c;
        try { saveKey(key); } catch { return { ok: false, error: "Could not save your sign-in on this computer." }; }
        if (!w.isDestroyed()) { w.show(); w.focus(); }
        setTimeout(() => finish(key.trim()), 400);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Sign-in failed." };
      } finally {
        mindFlowRunning = false;
      }
    });
    ipcMain.handle("daebot:signin", async (e, key) => {
      if (e.sender !== w.webContents || typeof key !== "string") return { ok: false, error: "Sign-in failed." };
      const c = await checkKey(key);
      if (!c.ok) return c;
      try { saveKey(key); } catch { return { ok: false, error: "Could not save the key on this computer." }; }
      setTimeout(() => finish(key.trim()), 400);
      return { ok: true };
    });
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (e) => e.preventDefault());
    w.on("closed", () => finish(null));
    w.once("ready-to-show", () => { w.show(); w.focus(); });
    void w.loadURL(buildSignInPage({ dark: nativeTheme.shouldUseDarkColors }));
  });
}

/** Resolves the billing mode and, on first run, asks for the key. Returns false if the user closed the prompt. */
async function ensureSignedIn() {
  if (SMOKE) return true;
  // A remembered account wins: its key is the active one, and the legacy key file mirrors it.
  const a = accounts.active();
  if (a) {
    activeAcct = a;
    mindKey = a.key;
    if (readKey() !== a.key) { try { saveKey(a.key); } catch { /* the store still has it */ } }
    return true;
  }
  const saved = readKey();
  const r = resolveSignIn({ env: process.env, saved, config: readConfigJson(join(desktopHome(), "config.json")) });
  if (r.mode === "mind") {
    mindKey = r.key ?? null;
    // First run with accounts: the key that was already signed in becomes the first remembered account and keeps its existing chats (default data directory).
    if (saved && r.key) { await registerAccount(saved, { legacy: true }); }
    return true;
  }
  if (r.mode === "openrouter") { mindKey = null; return true; }
  // First run: the setup window (boot animation, sign in, model, where chats live, terminal command). It signs in and registers the account itself.
  await openSetup("first");
  const a2 = accounts.active();
  if (a2) { activeAcct = a2; mindKey = a2.key; return true; }
  const k = readKey();
  if (k) { mindKey = k; await registerAccount(k); return true; }
  return false;
}

// ---------- first-run setup, and Settings > Setup and terminal (src/setup/, setup-preload.cjs) ----------
let setupWin = null;
let setupDone = null; // resolves the open setup window's promise
let setupFlow = null; // AbortController of a running browser sign-in
let setupMode = "first"; // "settings": opened from Settings while Daebot runs; signing in there would switch accounts, so it is refused
const fromSetup = (e) => !!setupWin && !setupWin.isDestroyed() && e.sender === setupWin.webContents;
const computerName = () => { const h = hostname().replace(/\.(local|lan|home)$/i, "").replace(/[-_]+/g, " ").trim(); return h ? h.slice(0, 40) : "This computer"; };

async function signedInWith(key) {
  const c = await checkKey(key);
  if (!c.ok) return c;
  try { saveKey(key); } catch { return { ok: false, error: "Could not save your sign-in on this computer." }; }
  const reg = await registerAccount(key.trim());
  if (!reg.ok) { const a = accounts.active(); if (a) { try { saveKey(a.key); } catch { /* mirror only */ } } return reg; }
  mindKey = key.trim();
  return { ok: true, name: c.username || "" };
}

ipcMain.handle("setup:state", async (e) => {
  if (!fromSetup(e)) return null;
  const a = accounts.active();
  return { signedIn: !!(a || mindKey), accountName: a?.name || "", setup: config.setup ?? {}, computerName: computerName(), platform: process.platform };
});
ipcMain.handle("setup:signin-mind", async (e) => {
  if (!fromSetup(e)) return { ok: false, error: "Sign-in failed." };
  if (setupMode !== "first") return { ok: false, error: "To use another account, choose Switch account in the account menu." };
  if (setupFlow) return { ok: false, error: "Sign-in is already open in your browser." };
  setupFlow = new AbortController();
  try {
    const key = await signInWithMind({ mindBaseUrl: mindBaseUrl(), openExternal: (url) => shell.openExternal(url), signal: setupFlow.signal });
    const r = await signedInWith(key);
    if (r.ok && setupWin && !setupWin.isDestroyed()) { setupWin.show(); setupWin.focus(); }
    return r;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Sign-in failed." };
  } finally { setupFlow = null; }
});
ipcMain.handle("setup:signin-key", async (e, key) => (fromSetup(e) && setupMode === "first" && typeof key === "string" ? signedInWith(key) : { ok: false, error: setupMode !== "first" ? "To use another account, choose Switch account in the account menu." : "Sign-in failed." }));
ipcMain.handle("setup:models", async (e) => {
  if (!fromSetup(e)) return { local: [], cloud: [] };
  return setupModels({ key: mindKey ?? accounts.active()?.key ?? readKey(), mindBaseUrl: mindBaseUrl(), client: mindClient() });
});
ipcMain.handle("setup:save", async (e, patch) => {
  if (!fromSetup(e) || !patch || typeof patch !== "object") return { ok: false };
  const clean = {};
  if (patch.model === null || (typeof patch.model === "string" && patch.model)) clean.model = patch.model;
  if (patch.home === "cloud" || patch.home === "computer") clean.home = patch.home;
  if (patch.done === true) clean.done = true;
  try {
    const saved = SMOKE ? { ...(config.setup ?? {}), ...clean } : saveSetup(clean);
    config = { ...config, setup: saved };
    return { ok: true };
  } catch (err) { log("could not save setup:", String(err?.message ?? err)); return { ok: false }; }
});
ipcMain.handle("setup:terminal-status", async (e) => (fromSetup(e) ? terminalStatus() : null));
ipcMain.handle("setup:terminal-install", async (e) => {
  if (!fromSetup(e)) return { ok: false };
  try { recordCliPath({ binaryPath: cliBinary(), version: app.getVersion() }); } catch (err) { log("could not record the terminal command's path:", String(err?.code ?? err?.message ?? err)); }
  if (!cliBinary()) return { ok: false, error: "This build has no terminal command (development run). Install Daebot from daebot.live/download." };
  return installTerminalCommand();
});
ipcMain.handle("setup:copy", (e, text) => { if (fromSetup(e) && typeof text === "string") clipboard.writeText(text.slice(0, 200)); return true; });
ipcMain.on("setup:finish", (e) => { if (fromSetup(e)) { const d = setupDone; setupDone = null; d?.(true); } });
// Settings > Setup and terminal (web/account.js): the same window, starting at the model step.
ipcMain.handle("desktop:setup-open", async (e) => {
  if (!fromOurUi(e)) return false;
  void openSetup("settings");
  return true;
});

// macOS: a message box or file picker without a parent window runs an app-modal loop that stops the main process until somebody answers,
// while the page keeps drawing frames nobody takes (the 540 GB graphics helper, Dec 28 2026). Every dialog hangs on a visible window.
function dialogParent() {
  for (const w of [setupWin, win]) if (w && !w.isDestroyed() && w.isVisible()) return w;
  return null;
}

async function confirmRestartForSetup() {
  if (!dialogParent()) showWindow(); // the person just closed Setup, so bringing Daebot up to ask is expected
  const parent = dialogParent();
  if (!parent) { log("restart question not shown, no window on screen: the new settings apply next time Daebot opens"); return; }
  const r = await dialog.showMessageBox(parent, {
    type: "question", buttons: ["Restart now", "Later"], defaultId: 1, cancelId: 1, noLink: true,
    message: "Use the new settings now?",
    detail: "Daebot restarts its engine to switch model or where chats live. Anything it is working on right now stops. Choose Later to switch the next time Daebot opens. The terminal command uses the new settings right away.",
  }).catch(() => ({ response: 1 }));
  if (r.response === 0) await restartAsActive().catch((err) => log("restart failed:", String(err?.message ?? err)));
}

/** The CLI binary this app bundles (packaged builds only). */
function cliBinary() { return app.isPackaged ? findBundledBinary({ resourcesPath: process.resourcesPath }) : null; }

/** Opens the setup window and resolves when it is finished (true) or closed (false). Settings mode restarts the gateway if a choice changed. */
function openSetup(mode = "first") {
  if (setupWin && !setupWin.isDestroyed()) { setupWin.show(); setupWin.focus(); return Promise.resolve(false); }
  setupMode = mode;
  const before = JSON.stringify({ m: config.setup?.model ?? null, h: config.setup?.home ?? null });
  const ses = session.fromPartition("daebot-setup");
  return new Promise((resolve) => {
    setupWin = new BrowserWindow({
      width: 900, height: 620, minWidth: 640, minHeight: 520, show: false, title: mode === "first" ? "Welcome to Daebot" : "Setup and terminal",
      backgroundColor: "#0c0c0c", resizable: true, fullscreenable: false, maximizable: false,
      ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 16 } } : {}),
      webPreferences: { preload: join(here, "setup-preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false, session: ses },
    });
    const w = setupWin;
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      setupFlow?.abort();
      if (!w.isDestroyed()) w.destroy();
      setupWin = null;
      resolve(ok);
      const after = JSON.stringify({ m: config.setup?.model ?? null, h: config.setup?.home ?? null });
      // The gateway reads the model and home at start (DAEBOT_MODEL, DAEBOT_DEFAULT_HOME): a change from Settings restarts it.
      // Restarting stops whatever Daebot is doing (the engineer may be mid-run), so it is the person's call: now, or at the next launch.
      if (mode === "settings" && after !== before && gatewayInfo) void confirmRestartForSetup();
    };
    setupDone = finish;
    w.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); return { action: "deny" }; });
    w.webContents.on("will-navigate", (ev) => ev.preventDefault());
    w.on("closed", () => finish(false));
    w.once("ready-to-show", () => { w.show(); w.focus(); });
    void w.loadURL(`${SETUP_URL}?mode=${mode === "settings" ? "settings" : "first"}`);
  });
}


/** Remembers a key as an account (name looked up from MIND, best effort) and makes it the active one. */
async function registerAccount(key, { legacy = false } = {}) {
  let name = "";
  try { const c = await checkKey(key); if (c.ok) name = c.username ?? ""; } catch { /* the name is cosmetic */ }
  try { accounts.add({ key, name, legacy }); } catch (e) { const error = String(e?.message ?? e); log("could not remember the account:", error); return { ok: false, error }; }
  activeAcct = accounts.active() ?? null;
  return { ok: true };
}

/** Restarts the gateway child as the (new) active account and reloads the window. Nothing of the previous account stays loaded. */
async function restartAsActive() {
  stopWatcher();
  screenCapture.stop(); // no gateway to feed: stop capturing (the saved switch is kept; it resumes when the next gateway is up)
  stopBrowserChannel();
  gatewayInfo = null;
  await gateway.stop();
  if (win && !win.isDestroyed()) await loadUi();
}

async function switchAccount(id) {
  if (id.startsWith(TENANT_PREFIX)) { // a MIND this person owns, opened here for the first time: MIND issues a key for it, then it is a remembered account like any other
    const username = id.slice(TENANT_PREFIX.length), from = accounts.active();
    if (!from) return { ok: false, error: "Sign in first." };
    let k;
    try { k = await mintOwnedKey({ key: from.key, base: mindBaseUrl(), username }); } catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
    const c = await checkKey(k);
    if (!c.ok || c.username !== username) return { ok: false, error: "MIND issued a key for a different account." };
    const reg = await registerAccount(k);
    if (!reg.ok) return reg;
    id = accounts.active().id;
  }
  const a = accounts.switchTo(id);
  if (!a) return { ok: false, error: "That account is not remembered on this computer." };
  try { saveKey(a.key); } catch (e) { log("could not mirror the sign-in:", String(e?.message ?? e)); }
  activeAcct = a;
  mindKey = a.key;
  await restartAsActive();
  return { ok: true, name: a.name };
}

let addingAccount = false;
async function addAccount() {
  if (addingAccount) return { ok: false, error: "Sign-in is already open." };
  addingAccount = true;
  const prevKey = readKey();
  try {
    const k = await promptForKey();
    if (!k) { // closed without signing in: put the previous mirror back (promptForKey saved the new key only on success)
      if (prevKey && readKey() !== prevKey) { try { saveKey(prevKey); } catch { /* mirror only */ } }
      return { ok: false, cancelled: true };
    }
    // Not remembered = no data folder of its own. Running anyway would put this sign-in on the previous account's bots and chats, so it stops here.
    const reg = await registerAccount(k);
    if (!reg.ok) { if (prevKey) { try { saveKey(prevKey); } catch { /* mirror only */ } } return reg; }
    mindKey = k;
    await restartAsActive();
    return { ok: true };
  } finally { addingAccount = false; }
}

async function signOut(opts = {}) {
  const cur = accounts.active();
  // Sign out of the ACTIVE account only; another remembered account takes over. "Sign out of all" (or the last account) goes to the sign-in window.
  if (cur && opts.all !== true) {
    const next = accounts.remove(cur.id);
    if (next) {
      try { saveKey(next.key); } catch { /* mirror only */ }
      activeAcct = next;
      mindKey = next.key;
      await restartAsActive();
      return;
    }
  }
  accounts.clear();
  activeAcct = null;
  clearKey();
  mindKey = null;
  stopWatcher();
  screenCapture.stop(); // no gateway to feed: stop capturing (the saved switch is kept; it resumes when the next gateway is up)
  stopBrowserChannel();
  gatewayInfo = null;
  await gateway.stop();
  if (win && !win.isDestroyed()) win.hide();
  if (!(await ensureSignedIn())) return app.quit();
  showWindow();
}

// ---------- kernel mode ----------
async function setKernelMode(mode) {
  if (!isKernelMode(mode) || mode === config.kernelMode) return refreshTray();
  config = { ...config, kernelMode: mode };
  if (!SMOKE) { try { saveKernelMode(mode); } catch (e) { log("could not save kernel mode:", String(e?.message ?? e)); } }
  stopWatcher();
  screenCapture.stop(); // no gateway to feed: stop capturing (the saved switch is kept; it resumes when the next gateway is up)
  stopBrowserChannel();
  gatewayInfo = null;
  try {
    await gateway.stop();
  } finally {
    refreshTray();
  }
  await loadUi();
}

// ---------- screen watching ("Let Daebot watch my screen") ----------
// OFF by default; only the user turns it on (account menu in the window, or the tray). While it is on the tray icon is a red dot and the first tray
// item stops it. Capture runs here in the main process (desktopCapturer); frames go to the local gateway's in-memory ring buffer and nowhere else.
// macOS Screen Recording permission is the USER's to grant in System Settings; we only read its state and open that pane when they click the button.
let screenState = { watching: false, permission: "unknown", error: undefined };
// Daebot's own window covers what the agent is trying to see or click. Each frame tells the gateway whether the window is showing; when a tool
// asks, the gateway's reply says hide and the window is minimized (the user brings it back from the taskbar, Dock or tray). The minimize
// animation counts as still showing, so the agent waits for a frame without the window in it.
const MINIMIZE_SETTLE_MS = 500;
let ownHiddenAt = 0;
const ownWindowShowing = () => (!!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()) || Date.now() - ownHiddenAt < MINIMIZE_SETTLE_MS;
function hideOwnWindowForAgent() {
  if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
  ownHiddenAt = Date.now();
  if (win.isMinimizable()) win.minimize(); else win.hide();
  log("minimized the Daebot window so the agent can see and use the screen");
}
const screenGatewayPut = async (body) => {
  if (!gatewayInfo) return;
  try {
    await fetch(new URL("/screen/state", gatewayInfo.url), { method: "PUT", headers: { authorization: `Bearer ${gatewayInfo.token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (e) { log("could not tell the gateway about the screen feed:", String(e?.message ?? e)); }
};
const screenCapture = new ScreenCapture({
  desktopCapturer, screen,
  // macOS: frames come from a short-lived screencapture process; desktopCapturer in this process leaked WindowServer IOSurfaces (see screen-grab-mac.mjs).
  grab: process.platform === "darwin" ? createMacScreenGrab({ nativeImage }) : undefined,
  // Locked screen: no capture. getSystemIdleState reports "locked" for the lock screen and for a shut lid kept awake by caffeinate.
  isLocked: () => { try { return powerMonitor.getSystemIdleState(1) === "locked"; } catch { return false; } },
  getAccess: () => screenAccess({ platform: process.platform, status: process.platform === "darwin" ? systemPreferences.getMediaAccessStatus("screen") : undefined }),
  post: async (f) => {
    if (!gatewayInfo) return;
    const r = await fetch(new URL(`/screen/frame?${frameQuery(f)}&own=${ownWindowShowing() ? 1 : 0}`, gatewayInfo.url), { method: "POST", headers: { authorization: `Bearer ${gatewayInfo.token}`, "content-type": "image/jpeg" }, body: f.jpeg });
    if (!r.ok && r.status !== 409) throw new Error(`gateway refused the frame (${r.status})`);
    if (r.status === 200) { const j = await r.json().catch(() => ({})); if (j && j.hide === true) hideOwnWindowForAgent(); }
  },
  report: (s) => {
    screenState = { watching: s.watching, permission: s.permission, error: s.error };
    void screenGatewayPut({ watching: s.watching, permission: s.permission, fps: s.fps, error: s.error ?? "" });
    applyScreenIndicator();
  },
  log,
});
// Belt and braces for the leak above: if the system-wide IOSurface count nears the point where WindowServer aborts, stop the feed first.
const surfaceGuard = process.platform === "darwin" ? createSurfaceGuard({
  active: () => screenCapture.running,
  onHigh: (n) => {
    screenCapture.halt(`Stopped watching the screen: macOS is running low on screen buffers (${n} in use). Restart Daebot before turning it back on.`);
    applyScreenIndicator();
    try { if (Notification.isSupported()) new Notification({ title: "Daebot stopped watching your screen", body: "macOS was running low on screen buffers. Restart Daebot before turning it back on." }).show(); } catch { /* ignore */ }
  },
  log,
}) : null;
surfaceGuard?.start();
function applyScreenIndicator() {
  if (!SMOKE && tray && !tray.isDestroyed()) {
    const watching = screenState.watching && screenState.permission === "granted";
    if (watching) {
      const dot = nativeImage.createFromBitmap(redDotBitmap(32), { width: 32, height: 32, scaleFactor: 2 });
      tray.setImage(dot);
      tray.setToolTip("Daebot is watching your screen. Click the menu to stop.");
    } else {
      tray.setImage(trayIdleImage());
      tray.setToolTip("Daebot");
    }
  }
  refreshTray();
  if (win && !win.isDestroyed()) win.webContents.send("desktop:screen-state", publicScreenState());
}
const publicScreenState = () => ({
  watching: screenState.watching, permission: screenState.permission, error: screenState.error ?? null,
  platform: process.platform, canOpenSettings: !!permissionSettingsUrl(process.platform) && screenState.permission === "needs-permission",
});
async function setWatchScreen(on) {
  on = !!on;
  config = { ...config, watchScreen: on };
  if (!SMOKE) { try { saveWatchScreen(on); } catch (e) { log("could not save the screen switch:", String(e?.message ?? e)); } }
  if (on) await screenCapture.start(); else screenCapture.stop();
  applyScreenIndicator();
  return publicScreenState();
}
/** The gateway (re)started: it has no memory of the switch, so tell it, and resume capture if the user left it on. */
async function resumeScreenAfterGateway() {
  if (SMOKE) return;
  if (config.watchScreen) { screenCapture.stop(); await screenCapture.start(); } else await screenGatewayPut({ watching: false, permission: screenState.permission });
}
ipcMain.handle("desktop:screen-get", (e) => (fromOurUi(e) ? publicScreenState() : null));
ipcMain.handle("desktop:screen-set", (e, on) => (fromOurUi(e) && typeof on === "boolean" ? setWatchScreen(on) : null));
ipcMain.handle("desktop:screen-open-settings", async (e) => {
  const url = permissionSettingsUrl(process.platform);
  if (!fromOurUi(e) || !url) return { ok: false };
  try { await shell.openExternal(url); return { ok: true }; } catch { return { ok: false }; }
});

// The routines "Choose folder" button: the OS folder picker. Returns { path } or null (cancelled). Our own UI only.
ipcMain.handle("desktop:choose-folder", async (e) => {
  if (!fromOurUi(e)) return null;
  try {
    if (!dialogParent()) showWindow(); // asked from our own UI, so the window is normally up already
    const parent = dialogParent();
    if (!parent) return null;
    const r = await dialog.showOpenDialog(parent, { title: "Choose the folder Daebot should watch", properties: ["openDirectory"] });
    return r.canceled || !r.filePaths[0] ? null : { path: r.filePaths[0] };
  } catch { return null; }
});

// ---------- tray + menus ----------
let keepWorkingId = null;
function setKeepWorking(on) {
  config = { ...config, keepWorking: !!on };
  if (!SMOKE) { try { saveKeepWorking(!!on); } catch (e) { log("could not save keep-working:", String(e?.message ?? e)); } }
  keepWorkingId = applyKeepWorking({ powerSaveBlocker, enabled: config.keepWorking, current: keepWorkingId });
  refreshTray();
}
const handlers = { toggle: toggleWindow, newSession, setKernelMode, setKeepWorking, setWatchScreen, signOut, quit: () => app.quit(), hideWindow };

// Auto-update (electron-updater, generic feed; see lib/updater.mjs). Off in --daebot-smoke and in unpackaged runs.
const updater = createUpdater({
  loadAutoUpdater: () => createRequire(import.meta.url)("electron-updater").autoUpdater, // CJS; loaded only when updates are on
  dialog, platform: process.platform, arch: process.arch, version: app.getVersion(), env: process.env,
  isPackaged: app.isPackaged, smoke: SMOKE,
  log,
  promptWindow: () => (win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() ? win : null),
  revealWindow: () => showWindow(),
  // quitAndInstall must not be blocked by the hide-on-close window or the before-quit handler: flag the quit, stop the gateway
  // ourselves, and the window "close" / "before-quit" guards then step aside.
  prepareForInstall: async () => {
    quitting = true;
    await flushSyncBeforeRelaunch({ gateway: () => gatewayInfo, log }); // queued sync goes up before the gateway stops
    stopWatcher();
    saveBounds();
    await Promise.race([gateway.stop(), new Promise((r) => setTimeout(r, 5000))]);
  },
  onInstallAborted: () => { quitting = false; void loadUi(); },
  // Always-on machines never quit, so a staged update would wait forever: with Keep working on (or DAEBOT_IDLE_INSTALL=1) it installs itself
  // once nothing is running and nobody has used the machine for a while (lib/updater.mjs).
  idleInstall: () => !SMOKE && idleInstallEnabled({ keepWorking: config.keepWorking, env: process.env }),
  whenIdle: makeWhenIdle({ idleSeconds: () => powerMonitor.getSystemIdleTime(), gateway: () => gatewayInfo }),
  // An all-users install (Program Files) needs a UAC click: never quit into that with nobody there; Restart now / quit still install it.
  unattended: () => canInstallUnattended({ platform: process.platform, execPath: process.execPath, fs: { writeFileSync, unlinkSync }, path: { dirname, join } }),
  onChange: (s) => { refreshTray(); applyAppMenu(); sendUpdateState(s); },
});

function applyAppMenu() {
  if (SMOKE) return;
  if (isOverlayPlatform(process.platform)) { Menu.setApplicationMenu(null); return; } // clean window: no File / Edit / View bar
  Menu.setApplicationMenu(Menu.buildFromTemplate(buildAppMenuTemplate({ handlers, isMac: process.platform === "darwin", update: updater.menuItem() })));
}

function refreshTray() {
  if (!tray || tray.isDestroyed()) return;
  tray.setContextMenu(Menu.buildFromTemplate(buildTrayTemplate({
    windowVisible: !!win && !win.isDestroyed() && win.isVisible(),
    kernelMode: config.kernelMode, shortcut: config.shortcut, handlers, update: updater.menuItem(), keepWorking: config.keepWorking,
    watchingScreen: screenState.watching,
  })));
}

function trayIdleImage() {
  const img = nativeImage.createFromPath(join(here, "assets", "trayTemplate.png"));
  img.setTemplateImage(true);
  return img;
}

function createTray() {
  tray = new Tray(trayIdleImage());
  tray.setToolTip("Daebot");
  tray.on("click", toggleWindow);
  refreshTray();
  applyScreenIndicator();
}

/** Rebind the global summon shortcut from the web UI's Keyboard shortcuts card. Keeps the old one if the new one is invalid or taken. */
function setShortcut(acc) {
  const next = acc === null || acc === "" ? null : acc;
  if (next !== null && !isValidAccelerator(next)) return { ok: false, error: "That shortcut is not valid." };
  const prev = config.shortcut;
  if (next === prev) return { ok: true, shortcut: prev };
  try { if (prev) globalShortcut.unregister(prev); } catch { /* not registered */ }
  config = { ...config, shortcut: next };
  if (next) {
    let ok = false;
    try { ok = globalShortcut.register(next, showWindow); } catch { ok = false; }
    if (!ok) {
      config = { ...config, shortcut: prev };
      registerShortcut();
      refreshTray();
      return { ok: false, error: `${next} is taken by another app.` };
    }
  }
  if (!SMOKE) { try { saveShortcut(next); } catch (e) { log("could not save shortcut:", String(e?.message ?? e)); } }
  refreshTray();
  return { ok: true, shortcut: next };
}

function registerShortcut() {
  if (!config.shortcut) return;
  try {
    if (!globalShortcut.register(config.shortcut, showWindow)) log(`shortcut ${config.shortcut} is taken by another app; not registered`);
  } catch (e) { log("invalid shortcut:", String(e?.message ?? e)); }
}

// ---------- lifecycle ----------
gateway.on("crashed", async ({ code, signal }) => {
  if (quitting) return;
  log(`gateway exited unexpectedly (${code ?? signal}); restarting`);
  closePtyHost();
  stopWatcher();
  screenCapture.stop(); // no gateway to feed: stop capturing (the saved switch is kept; it resumes when the next gateway is up)
  stopBrowserChannel();
  gatewayInfo = null;
  await loadUi();
});

app.on("second-instance", showWindow);
app.on("activate", showWindow);
app.on("window-all-closed", () => {}); // menu bar app: keep running
app.on("will-quit", () => { keepWorkingId = applyKeepWorking({ powerSaveBlocker, enabled: false, current: keepWorkingId }); updater.stop(); globalShortcut.unregisterAll(); });
app.on("before-quit", (e) => {
  if (quitting) return;
  quitting = true;
  e.preventDefault();
  closePtyHost();
  screenCapture.stop();
  stopBrowserChannel();
  stopWatcher();
  saveBounds();
  // A downloaded update is applied on the way out (electron-updater's quit hook may not run after app.exit).
  Promise.race([gateway.stop(), new Promise((r) => setTimeout(r, 5000))]).finally(() => {
    if (updater.installOnQuit()) setTimeout(() => app.exit(0), 15_000).unref?.();
    else app.exit(0);
  });
});
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => app.quit());

// ---------- smoke (headless: hidden window, no tray, no shortcut, no Dock) ----------
function smokeFail(msg) {
  try { writeFileSync(join(smokeOut(), "result.json"), JSON.stringify({ ok: false, error: msg }, null, 2)); } catch { /* ignore */ }
  quitting = true;
  gateway.stop().finally(() => app.exit(1));
}
const smokeOut = () => { const d = join(here, "..", "smoke"); mkdirSync(d, { recursive: true }); return d; };

async function runSmoke() {
  const hard = setTimeout(() => { log("smoke: hard timeout"); try { gateway.child?.kill("SIGKILL"); } catch { /* ignore */ } app.exit(2); }, 20_000);
  hard.unref?.();
  log("smoke: start");
  const probe = `({ title: document.title, hasNew: !!document.getElementById('btn-new'), bodyText: document.body.innerText.slice(0, 200), api: typeof window.daebotDesktop, sandboxed: typeof require, url: location.origin })`;
  let state = null;
  for (let i = 0; i < 30; i++) {
    state = await Promise.race([win.webContents.executeJavaScript(probe, true).catch((e) => ({ err: String(e) })), new Promise((r) => setTimeout(() => r({ err: "exec timeout" }), 2000))]);
    if (i === 0) log("smoke: first probe", JSON.stringify(state));
    if (state?.hasNew) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  log("smoke: probed", JSON.stringify(state));
  await new Promise((r) => setTimeout(r, 800)); // let the first paint and session list settle
  log("smoke: capturing");
  const img = await win.webContents.capturePage();
  const png = img.toPNG();
  const out = smokeOut();
  writeFileSync(join(out, "ui.png"), png);
  // Memory: sum Electron processes (working set, KB) + the gateway child (rss via ps, our own pid only).
  const measure = () => {
    const metrics = app.getAppMetrics();
    const electronMb = metrics.reduce((s, m) => s + (m.memory?.workingSetSize ?? 0), 0) / 1024;
    let childMb = null;
    try { childMb = Number(execFileSync("ps", ["-o", "rss=", "-p", String(gateway.child.pid)], { encoding: "utf8" }).trim()) / 1024; } catch { /* ignore */ }
    return {
      electronProcesses: metrics.map((m) => ({ type: m.type, mb: Math.round((m.memory?.workingSetSize ?? 0) / 1024) })),
      electronMb: Math.round(electronMb), gatewayChildMb: childMb === null ? null : Math.round(childMb), totalMb: Math.round(electronMb + (childMb ?? 0)),
    };
  };
  const loaded = measure();
  // Idle scenario: destroy the (hidden) window like idle-trim does, give Chromium a moment, measure again.
  trimWindow();
  await new Promise((r) => setTimeout(r, 4000));
  const idle = measure();
  const result = {
    idleAfterTrim: idle,
    ok: !!state?.hasNew && png.length > 5000,
    state, pngBytes: png.length, size: img.getSize(),
    windowLoaded: loaded,
    electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
  };
  writeFileSync(join(out, "result.json"), JSON.stringify(result, null, 2));
  clearTimeout(hard);
  quitting = true;
  await gateway.stop();
  app.exit(result.ok ? 0 : 1);
}

async function typeIntoPty(wc, text) {
  try { win?.focus(); } catch { /* the smoke window is already up */ }
  try { wc.focus(); } catch { /* focus is best-effort; the textarea focus below is what xterm reads */ }
  const focused = await wc.executeJavaScript(`(() => { const el = document.querySelector(".xterm-helper-textarea"); if (!el) return false; el.focus(); return document.activeElement === el; })()`, true);
  if (!focused) throw new Error("xterm is not focused");
  // A char event inserts the glyph into the focused helper textarea. xterm's input handler
  // sends that to the pty, including uppercase and symbols keyDown will not accept.
  for (const ch of text) {
    wc.sendInputEvent({ type: "char", keyCode: ch });
    await new Promise((r) => setTimeout(r, 28));
  }
  wc.sendInputEvent({ type: "keyDown", keyCode: "Return" });
  wc.sendInputEvent({ type: "keyUp", keyCode: "Return" });
}

// Dev-only: open one device pane in the smoke window and write PNGs. A pane adds a branch in shotFilesFor
// and a probe in shotProbeFor. Flags without --daebot-smoke never reach this function.
// The browser pane composites the child view itself (capturePage misses it): shots-browser.mjs.
async function runDeviceShots(spec) {
  const browser = spec.pane === "browser";
  const hard = setTimeout(() => {
    log("shots: hard timeout");
    try { gateway.child?.kill("SIGKILL"); } catch { /* ignore */ }
    app.exit(2);
  }, browser ? 120_000 : 90_000);
  hard.unref?.();
  const finish = async (code, result) => {
    clearTimeout(hard);
    try { mkdirSync(spec.dir, { recursive: true }); writeFileSync(join(spec.dir, "result.json"), JSON.stringify(result, null, 2)); }
    catch (e) { log("shots: could not write result:", String(e?.message ?? e)); }
    quitting = true;
    closePtyHost();
    await gateway.stop();
    app.exit(code);
  };
  const plan = shotFilesFor(spec.pane, process.env);
  if (plan.error) { await finish(1, { ok: false, pane: spec.pane, error: plan.error }); return; }
  if (browser) {
    try {
      const { runBrowserShots } = await import("./lib/shots-browser.mjs");
      const outcome = await runBrowserShots({
        win, pane: browserPane, gatewayInfo, shotsDir: spec.dir, log,
        phase: BROWSER_PHASE || "capture", pageUrl: BROWSER_PAGE, nativeImage,
      });
      if (!outcome?.ok) {
        await finish(1, { ok: false, pane: "browser", phase: outcome?.phase || BROWSER_PHASE || "capture", error: outcome?.error || "browser shots failed" });
        return;
      }
      clearTimeout(hard);
      quitting = true;
      stopBrowserChannel();
      try { await browserPane?.flush?.(); } catch { /* ignore */ }
      try { browserPane?.destroy?.(); } catch { /* release the cookie database before the next process */ }
      await gateway.stop();
      app.exit(0);
    } catch (e) {
      await finish(1, { ok: false, pane: "browser", error: String(e?.message ?? e).slice(0, 300) });
    }
    return;
  }
  mkdirSync(spec.dir, { recursive: true });
  try {
    win.webContents.setZoomLevel(0);
    // The simulator shot has to show the chat column beside a 420px pane, on the Xvfb screen the script uses.
    // The PTY pane is wider than the read-only one so a full-screen program fits; the window grows with it.
    if (spec.pane === "ios-sim") win.setSize(1440, 900);
    else win.setContentSize(spec.pane === "pty" ? 1440 : 1360, spec.pane === "pty" ? 880 : 860);
    win.show();
    await new Promise((r) => setTimeout(r, 300));
    const shots = [];
    for (const file of plan.files) {
      const probe = shotProbeFor(spec.pane, file);
      if (probe.error) { await finish(1, { ok: false, pane: spec.pane, file, error: probe.error }); return; }
      if (spec.pane === "pty" && file === "typed.png") {
        const ready = await Promise.race([
          win.webContents.executeJavaScript(ptyShotProbe("arm"), true).catch((e) => ({ ok: false, error: String(e?.message ?? e) })),
          new Promise((r) => setTimeout(() => r({ ok: false, error: "probe timeout" }), 25_000)),
        ]);
        log("shots:", "arm", JSON.stringify(ready).slice(0, 400));
        if (!ready?.ok) { await finish(1, { ok: false, pane: spec.pane, step: "arm", state: ready }); return; }
        await typeIntoPty(win.webContents, "echo USER-TYPED-OK cols=$(tput cols)");
      }
      const state = await Promise.race([
        win.webContents.executeJavaScript(probe.script, true).catch((e) => ({ ok: false, error: String(e?.message ?? e) })),
        new Promise((r) => setTimeout(() => r({ ok: false, error: "probe timeout" }), probe.timeoutMs)),
      ]);
      log("shots:", file, JSON.stringify(state).slice(0, 400));
      if (!state?.ok) { await finish(1, { ok: false, pane: spec.pane, step: file, state }); return; }
      await new Promise((r) => setTimeout(r, 350));
      const img = await captureShot(probe);
      const png = img.toPNG();
      if (png.length < 5000) throw new Error(`${file} is only ${png.length} bytes`);
      writeFileSync(join(spec.dir, file), png);
      shots.push({ file, bytes: png.length, tail: String(state.tail ?? "").slice(0, 180) });
    }
    await finish(0, { ok: true, pane: spec.pane, shots });
  } catch (e) {
    await finish(1, { ok: false, pane: spec.pane, error: String(e?.message ?? e).slice(0, 300) });
  }
}

// A rect copies the current page. capturePage() with no rect can return a stale frame when the
// smoke window was hidden while the pane opened. Terminal shots show the window first and keep the no-rect call.
async function captureShot(probe) {
  if (probe.clip) {
    const rect = await win.webContents.executeJavaScript(
      `(() => { const n = document.getElementById(${JSON.stringify(probe.clip)}); const r = n.getBoundingClientRect(); return { x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)), width: Math.max(1, Math.round(r.width)), height: Math.max(1, Math.round(r.height)) }; })()`,
      true,
    );
    await win.webContents.capturePage(rect);
    return win.webContents.capturePage(rect);
  }
  if (probe.fullRect) {
    const box = await win.webContents.executeJavaScript(
      "({ x: 0, y: 0, width: document.documentElement.clientWidth, height: document.documentElement.clientHeight })",
      true,
    );
    await win.webContents.capturePage(box);
    return win.webContents.capturePage(box);
  }
  return win.webContents.capturePage();
}

/** macOS asks the user once (then remembers); a "denied" in System Settings stays denied until they change it there. */
async function askMicAccess() {
  if (process.platform !== "darwin") return true;
  const status = systemPreferences.getMediaAccessStatus("microphone");
  if (status === "granted") return true;
  if (status === "denied" || status === "restricted") return false;
  return systemPreferences.askForMediaAccess("microphone");
}

app.whenReady().then(async () => {
  // Sleep, lid shut, screen locked: stop capturing outright, start again on wake/unlock (Dec 17 2026: ~30 stacked consent alerts on wake).
  for (const ev of ["suspend", "lock-screen"]) powerMonitor.on(ev, () => screenCapture.pause(ev));
  for (const ev of ["resume", "unlock-screen"]) powerMonitor.on(ev, () => screenCapture.resume(ev));
  if (!gotLock) return;
  if (DEVICE_SHOTS?.error) { log("shots:", DEVICE_SHOTS.error); smokeFail(DEVICE_SHOTS.error); return; }
  nativeTheme.themeSource = "system";
  const ses = session.fromPartition(APP_PARTITION);
  // Everything is denied except the microphone for our own UI (mic button, hands-free). On macOS this shows the system prompt.
  installMediaPermissions(ses, { getOrigin: () => gatewayInfo?.origin, askOs: askMicAccess, log });
  if (!SMOKE) {
    applyAppMenu();
    createTray();
    keepWorkingId = applyKeepWorking({ powerSaveBlocker, enabled: config.keepWorking, current: keepWorkingId });
    registerShortcut();
  }
  // Serve the setup and boot screens (lib/app-protocol.mjs) on the sessions that show them.
  const appRoot = join(here, "setup");
  for (const part of ["daebot-setup", APP_PARTITION]) { try { session.fromPartition(part).protocol.handle(APP_SCHEME, appProtocolHandler(appRoot)); } catch (e) { log("setup screens unavailable:", String(e?.message ?? e)); } }
  // Where the terminal command finds the CLI: refreshed every launch, so `daebot` keeps working after an auto-update or an app move.
  if (!SMOKE) { try { recordCliPath({ binaryPath: cliBinary(), version: app.getVersion() }); } catch (e) { log("could not record the terminal command's path:", String(e?.code ?? e?.message ?? e)); } }
  if (!(await ensureSignedIn())) return app.quit();
  createWindow();
  const loading = loadUi();
  void updater.start().catch((e) => log("updater did not start:", String(e?.message ?? e)));
  // MIND for Mac comes along with Daebot (lib/mind-companion.mjs): in the background, once per Mac; the only UI is one small note.
  if (!SMOKE) {
    void runMindCompanion({ binary: cliBinary(), log: (m) => log(m) }).then((r) => {
      const n = noteFor(r);
      if (n && Notification.isSupported()) new Notification({ title: n.title, body: n.body, silent: true }).show();
    });
  }
  if (SMOKE) {
    await loading;
    if (gatewayInfo) {
      if (DEVICE_SHOTS) await runDeviceShots(DEVICE_SHOTS);
      else await runSmoke();
    }
  }
});
