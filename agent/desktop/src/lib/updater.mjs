// Auto-update controller (testable: every side effect is injected). main.mjs only wires it to Electron.
//
// Feed: electron-updater "generic" provider on the same static folder the installers are served from:
//   https://download.m-i-n-d.ai/download/daebot/   latest-mac.yml (+ zip), latest.yml (win x64), latest-arm64.yml (win arm64),
//   latest-linux.yml (AppImage). Windows x64 and arm64 would both write latest.yml, so arm64 builds publish under the
//   channel "latest-arm64" and the app picks its channel by process.arch (feedChannel()).
// Behaviour: background download (autoDownload), install on quit (autoInstallOnAppQuit), a check ~20 s after launch and then
// every hour, a "Check for updates..." menu item plus the same control inside the window (preload `updates`), and a
// "Restart now / Later" dialog once an update is downloaded.
// Always-on machines (Nov 2026: a client's always-on Windows box downloaded 0.3.61 on Nov 27, stopped checking because an update was staged, and stayed on
// 0.3.60 for days because a 24/7 box never quits): a staged update does not stop the hourly check (a newer feed version replaces it), and with
// install-when-idle on (Keep working in the background, or DAEBOT_IDLE_INSTALL=1) a staged update is applied with a clean relaunch once nothing is
// running and nobody has touched the machine for IDLE_INSTALL_MINUTES.

export const FEED_URL = "https://download.m-i-n-d.ai/download/daebot/";
export const FIRST_CHECK_DELAY_MS = 20_000;
export const CHECK_INTERVAL_MS = 60 * 60 * 1000;
export const IDLE_POLL_MS = 5 * 60 * 1000;
export const IDLE_INSTALL_MINUTES = 15;

/** Whether a staged update may install itself when the machine is idle: on with Keep working in the background (an always-on box), or when
 *  DAEBOT_IDLE_INSTALL=1; DAEBOT_IDLE_INSTALL=0 turns it off. */
export function idleInstallEnabled({ keepWorking, env = {} }) {
  if (env.DAEBOT_IDLE_INSTALL === "0") return false;
  return env.DAEBOT_IDLE_INSTALL === "1" || !!keepWorking;
}

/** electron-updater channel for this machine: latest.yml everywhere, latest-arm64.yml for Windows on ARM. */
export function feedChannel({ platform, arch }) {
  return platform === "win32" && arch === "arm64" ? "latest-arm64" : "latest";
}

/** Why the updater must stay off, or null when it may run. Smoke runs and unpackaged dev runs never touch the network. */
export function updaterDisabledReason({ isPackaged, smoke, platform, env = {} }) {
  if (smoke) return "smoke run";
  if (!isPackaged) return "not a packaged app";
  if (env.DAEBOT_DISABLE_UPDATES === "1") return "DAEBOT_DISABLE_UPDATES=1";
  if (platform === "linux") return env.APPIMAGE ? null : "Linux updates need the AppImage (a .deb is updated with the package manager)";
  if (platform !== "darwin" && platform !== "win32") return `unsupported platform ${platform}`;
  return null;
}

const noopLog = () => {};

/**
 * The shell's idle check for install-when-idle: the person has been away `minutes` (system idle time) and the local gateway reports nothing running
 * (GET /desktop/idle: no turn, routine run, MIND Cloud turn or remote job). `gateway()` is { url, token } or null.
 */
export function makeWhenIdle({ idleSeconds, gateway, fetchImpl = globalThis.fetch, minutes = IDLE_INSTALL_MINUTES }) {
  return async () => {
    const away = Number(idleSeconds()) || 0;
    if (away < minutes * 60) return { idle: false, reason: `user active ${Math.floor(away / 60)} min ago (needs ${minutes})` };
    const g = gateway();
    if (!g) return { idle: false, reason: "gateway not running" };
    const r = await fetchImpl(new URL("/desktop/idle", g.url), { headers: { authorization: `Bearer ${g.token}` }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return { idle: false, reason: `gateway idle check HTTP ${r.status}` };
    const j = await r.json();
    return j?.idle === true ? { idle: true, reason: "nothing running" } : { idle: false, reason: String(j?.reason ?? "busy") };
  };
}

/**
 * Can a staged update install with nobody at the machine? On Windows an install under a folder this user cannot write (C:\\Program Files, an
 * all-users install) makes the NSIS installer ask for admin rights on the secure desktop. With nobody there that prompt waits forever, and Daebot
 * has already quit (Dec 10 2026: a client's always-on Windows box quit 0.3.95 into the 0.3.96 installer and sat behind an unanswered UAC prompt for two days, bots
 * offline). So the idle install only runs when the install folder takes a test file; otherwise the update waits for Restart now or quit, when a
 * person is there to answer the prompt. macOS and Linux: always unattended-safe here (the bundle or AppImage is swapped in place).
 */
export function canInstallUnattended({ platform, execPath, fs, path }) {
  if (platform !== "win32") return { ok: true };
  const dir = path.dirname(execPath);
  const probe = path.join(dir, `.daebot-write-probe-${process.pid}`);
  try {
    fs.writeFileSync(probe, "");
    try { fs.unlinkSync(probe); } catch { /* best effort */ }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: `install folder ${dir} needs admin rights (${e?.code ?? e?.message ?? e}); the update installs on Restart now or quit` };
  }
}

/**
 * Before a relaunch: push queued session sync now (POST /sync/now, bounded) so nothing waits in memory. What cannot go now is not lost: the
 * sessions and pending deletes are on disk, and the first full round after launch finds every session that differs from daebot.live again.
 */
export async function flushSyncBeforeRelaunch({ gateway, fetchImpl = globalThis.fetch, log = noopLog, timeoutMs = 20_000 }) {
  const g = gateway();
  if (!g) return { ok: false, reason: "gateway not running" };
  try {
    const r = await fetchImpl(new URL("/sync/now", g.url), { method: "POST", headers: { authorization: `Bearer ${g.token}` }, signal: AbortSignal.timeout(timeoutMs) });
    if (r.status === 404) return { ok: true, reason: "sync off" };
    const j = await r.json().catch(() => ({}));
    log(`sync flushed before relaunch: ${j?.dirty ?? "?"} session(s) still to send${j?.lastError ? ` (${String(j.lastError).slice(0, 120)})` : ""}`);
    return { ok: r.ok, dirty: j?.dirty, lastError: j?.lastError };
  } catch (e) {
    log(`sync flush before relaunch failed: ${e?.message ?? e} (sessions are on disk; the next launch resends them)`);
    return { ok: false, reason: String(e?.message ?? e) };
  }
}

export function createUpdater({
  loadAutoUpdater, // async () => electron-updater's autoUpdater (loaded only when enabled)
  dialog, // { showMessageBox([window], opts) -> Promise<{ response }> }
  // macOS: a message box without a window runs a modal loop that stops the whole main process until somebody answers. The page keeps drawing
  // meanwhile, nobody takes the frames, and memory grows by gigabytes a minute (540 GB in 2.3 h, Dec 28 2026). So there it hangs on the window.
  // promptWindow(): the window to hang it on, or null when none is on screen; then the question waits for windowShown().
  promptWindow = () => null,
  revealWindow = () => {}, // a check from the menu answers now, so it brings the window up first
  platform, arch, version, env = {}, isPackaged, smoke = false,
  prepareForInstall = async () => {}, // quiesce the app (stop the gateway, let windows close) before quitAndInstall
  onInstallAborted = () => {}, // quitAndInstall failed after prepareForInstall: bring the app back
  onChange = () => {}, // state changed: rebuild the menus
  log = noopLog,
  timers = { setTimeout, clearTimeout, setInterval, clearInterval },
  feedUrl = FEED_URL,
  // Install when idle. idleInstall(): is it on right now (see idleInstallEnabled). whenIdle(): resolves { idle, reason } — idle only when no turn,
  // routine or remote job is running, the user has been away IDLE_INSTALL_MINUTES, and queued sync work is safely pushed.
  idleInstall = () => false,
  whenIdle = async () => ({ idle: false, reason: "no idle check" }),
  idlePollMs = IDLE_POLL_MS,
  // unattended(): { ok, reason } — false when installing would stop on a prompt nobody can answer (see canInstallUnattended).
  unattended = () => ({ ok: true }),
}) {
  const disabledReason = updaterDisabledReason({ isPackaged, smoke, platform, env });
  const enabled = disabledReason === null;
  let au = null;
  let started = false;
  let installing = false;
  let promptedVersion = null;
  let firstTimer = null;
  let intervalTimer = null;
  let idleTimer = null;
  let idleChecking = false;
  let unattendedNoted = null; // the version we already logged "needs admin rights" for (log once, not every 5 minutes)
  let staged = null; // the version sitting downloaded in the updater cache (survives a re-check that finds nothing newer)
  const state = { status: enabled ? "idle" : "disabled", currentVersion: version, nextVersion: null, percent: 0, error: null, lastCheckedAt: null };

  const set = (patch) => { Object.assign(state, patch); try { onChange({ ...state }); } catch { /* menus must never break updates */ } };
  const needsWindow = platform === "darwin";
  const say = async (opts) => {
    try {
      if (!needsWindow) return await dialog.showMessageBox(opts); // dialog-parent: ok, Windows/Linux only (no app-modal loop there)
      if (!promptWindow()) await revealWindow();
      const w = promptWindow();
      if (w) return await dialog.showMessageBox(w, opts);
      log(`not shown, no window on screen: ${opts.message}`);
    } catch { /* same as Later */ }
    return { response: 1 };
  };

  async function promptRestart({ manual = false } = {}) {
    if (installing || state.status !== "downloaded" || promptedVersion === state.nextVersion) return;
    if (needsWindow && !manual && !promptWindow()) return; // asked when the window is next on screen (windowShown); the menus offer it already
    promptedVersion = state.nextVersion;
    const { response } = await say({
      type: "info", buttons: ["Restart now", "Later"], defaultId: 0, cancelId: 1,
      title: "Update ready", message: `Daebot ${state.nextVersion} is ready`,
      detail: "Restart Daebot to finish updating. If you choose Later, the update installs the next time you quit Daebot.",
    });
    if (response === 0) await install();
  }

  function wire() {
    au.autoDownload = true;
    au.autoInstallOnAppQuit = true;
    au.allowDowngrade = false;
    au.allowPrerelease = false;
    au.autoRunAppAfterInstall = true;
    au.setFeedURL({ provider: "generic", url: feedUrl, channel: feedChannel({ platform, arch }) });
    au.logger = { info: (m) => log(`info ${m}`), warn: (m) => log(`warn ${m}`), error: (m) => log(`error ${m}`), debug: () => {} };
    // While an update is staged, a re-check stays "downloaded" unless the feed has something newer (then it downloads that one instead).
    au.on("checking-for-update", () => { if (!staged) set({ status: "checking", error: null }); });
    au.on("update-available", (i) => {
      log(`update-available ${i?.version}`);
      if (staged && i?.version === staged) { set({ lastCheckedAt: Date.now() }); return; } // the one already downloaded: nothing new
      set({ status: "available", nextVersion: i?.version ?? null, percent: 0, lastCheckedAt: Date.now() });
    });
    au.on("update-not-available", () => {
      if (staged) { set({ status: "downloaded", nextVersion: staged, lastCheckedAt: Date.now() }); return; }
      set({ status: "not-available", nextVersion: null, percent: 0, lastCheckedAt: Date.now() });
    });
    au.on("download-progress", (p) => set({ status: "downloading", percent: Math.round(p?.percent ?? 0) }));
    au.on("update-downloaded", (i) => {
      log(`update-downloaded ${i?.version}${staged && staged !== i?.version ? ` (replaces staged ${staged})` : ""}`);
      staged = i?.version ?? state.nextVersion ?? staged;
      set({ status: "downloaded", nextVersion: i?.version ?? state.nextVersion, percent: 100, lastCheckedAt: Date.now() });
      void promptRestart();
    });
    au.on("error", (e) => {
      const message = String(e?.message ?? e);
      log(`error ${message}`);
      const wasInstalling = installing;
      installing = false;
      // A failed download leaves nothing new to install (an older staged one still can be); a failed install leaves the update staged.
      set({ status: wasInstalling || staged ? "downloaded" : "error", ...(staged && !wasInstalling ? { nextVersion: staged } : {}), error: message, lastCheckedAt: Date.now() });
      if (wasInstalling) { try { onInstallAborted(message); } catch { /* ignore */ } }
    });
  }

  /** Check now. `manual` (menu click) reports the outcome in a dialog; the scheduled checks stay silent. */
  async function check(reason = "timer", { manual = false } = {}) {
    if (!enabled || !au) return { ...state };
    if (state.status === "downloaded" && manual) { promptedVersion = null; await promptRestart({ manual: true }); return { ...state }; }
    if (state.status === "checking" || state.status === "downloading" || installing) return { ...state };
    log(`check (${reason}) from ${state.currentVersion}`);
    try {
      const res = await au.checkForUpdates();
      res?.downloadPromise?.catch?.(() => {}); // the "error" event already reports a failed download
    } catch (e) {
      const message = String(e?.message ?? e);
      log(`check failed: ${message}`);
      set({ status: staged ? "downloaded" : "error", ...(staged ? { nextVersion: staged } : {}), error: message, lastCheckedAt: Date.now() });
    }
    if (manual) {
      if (state.status === "not-available") await say({ type: "info", buttons: ["OK"], title: "Check for updates", message: "Daebot is up to date", detail: `You have the latest version (${state.currentVersion}).` });
      else if (state.status === "error") await say({ type: "warning", buttons: ["OK"], title: "Check for updates", message: "Could not check for updates", detail: state.error ?? "Try again in a moment." });
      else if (state.status === "available" || state.status === "downloading") await say({ type: "info", buttons: ["OK"], title: "Check for updates", message: `Daebot ${state.nextVersion} is downloading`, detail: "It downloads in the background. You will be asked to restart when it is ready." });
    }
    return { ...state };
  }

  /** Restart now: quiesce the app, then quitAndInstall. Returns false when nothing is downloaded. */
  async function install() {
    if (!enabled || !au || state.status !== "downloaded" || installing) return false;
    installing = true;
    log(`install ${state.nextVersion}`);
    try {
      await prepareForInstall();
      // Windows runs the NSIS installer silently and relaunches; macOS swaps the bundle (Squirrel.Mac) and reopens.
      au.quitAndInstall(platform === "win32", true);
      return true;
    } catch (e) {
      installing = false;
      log(`install failed: ${e?.message ?? e}`);
      try { onInstallAborted(String(e?.message ?? e)); } catch { /* ignore */ }
      return false;
    }
  }

  /** One idle-install pass: a staged update, install-when-idle on, and the machine idle (nothing running, nobody there, sync pushed) → relaunch into it. */
  async function idleTick() {
    if (!enabled || !au || installing || idleChecking || state.status !== "downloaded") return false;
    let on = false;
    try { on = !!idleInstall(); } catch { on = false; }
    if (!on) return false;
    let u;
    try { u = unattended(); } catch (e) { u = { ok: false, reason: String(e?.message ?? e) }; }
    if (!u?.ok) {
      if (unattendedNoted !== state.nextVersion) { unattendedNoted = state.nextVersion; log(`idle install of ${state.nextVersion} skipped: ${u?.reason ?? "not unattended-safe"}`); }
      return false;
    }
    idleChecking = true;
    try {
      let r;
      try { r = await whenIdle(); } catch (e) { r = { idle: false, reason: String(e?.message ?? e) }; }
      if (!r?.idle) { log(`idle install of ${state.nextVersion} waits: ${r?.reason ?? "busy"}`); return false; }
      if (state.status !== "downloaded" || installing) return false; // a newer download started meanwhile
      log(`idle install ${state.nextVersion} (from ${state.currentVersion}): nothing running, user away; relaunching`);
      return await install();
    } finally { idleChecking = false; }
  }

  /** Called from the app's before-quit once it has stopped the gateway: apply a downloaded update on the way out. */
  function installOnQuit() {
    if (!enabled || !au || state.status !== "downloaded" || installing) return false;
    installing = true;
    log(`install on quit ${state.nextVersion}`);
    try { au.quitAndInstall(true, false); return true; } catch (e) { installing = false; log(`install on quit failed: ${e?.message ?? e}`); return false; }
  }

  async function start() {
    if (!enabled) { log(`updates off: ${disabledReason}`); return false; }
    if (started) return true;
    started = true;
    au = await loadAutoUpdater();
    wire();
    log(`ready: v${version} ${platform}-${arch} channel ${feedChannel({ platform, arch })}, first check in ${FIRST_CHECK_DELAY_MS / 1000}s, then every ${CHECK_INTERVAL_MS / 3_600_000}h`);
    firstTimer = timers.setTimeout(() => { void check("launch"); }, FIRST_CHECK_DELAY_MS);
    intervalTimer = timers.setInterval(() => { void check("timer"); }, CHECK_INTERVAL_MS);
    idleTimer = timers.setInterval(() => { void idleTick(); }, idlePollMs);
    firstTimer?.unref?.(); intervalTimer?.unref?.(); idleTimer?.unref?.();
    return true;
  }

  function stop() {
    if (firstTimer) timers.clearTimeout(firstTimer);
    if (intervalTimer) timers.clearInterval(intervalTimer);
    if (idleTimer) timers.clearInterval(idleTimer);
    firstTimer = intervalTimer = idleTimer = null;
  }

  /** The menu entry for the current state, or null when updates are off (smoke, dev, a .deb). Same shape the menu builders take. */
  function menuItem() {
    if (!enabled) return null;
    switch (state.status) {
      case "downloaded": return { label: `Restart to Update to ${state.nextVersion}...`, enabled: true, click: () => { void install(); } };
      case "available": case "downloading": return { label: state.percent > 0 ? `Downloading update ${state.nextVersion}... ${state.percent}%` : `Downloading update ${state.nextVersion}...`, enabled: false };
      case "checking": return { label: "Checking for updates...", enabled: false };
      default: return { label: "Check for updates...", enabled: true, click: () => { void check("menu", { manual: true }); } };
    }
  }

  return { enabled, disabledReason, windowShown: () => promptRestart(), start, stop, check, install, installOnQuit, idleTick, menuItem, getState: () => ({ ...state }) };
}
