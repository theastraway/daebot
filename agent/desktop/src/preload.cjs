// Sandboxed preload (must be CommonJS). Exposes the smallest possible surface to the web UI:
//   window.daebotDesktop.notify({ title, body })   optional hook the web UI MAY call; main validates, rate-limits
//                                                      and only honors it from the gateway origin.
//   window.daebotDesktop.signOut({ all })           signs out the ACTIVE account (another remembered one takes over); all:true signs out of every account
//   window.daebotDesktop.accounts.list() / switch(id) / add()   remembered accounts: ids and names only, never a key; switch restarts the gateway
//   window.daebotDesktop.accounts.portfolio() / open(id)   the Studio Portfolio: each account's counts (asked with its own key in main) and
//                                                      that account in a separate window. Neither changes the active account.
//                                                      as that account, add opens the sign-in window (all main-process, gateway origin only)
//   window.daebotDesktop.shortcuts.get() / set(accelerator)   the global Summon shortcut (main validates, registers, saves to desktop.json)
//   window.daebotDesktop.updates.get() / check() / install() / onChange(cb)   the in-window update control (main only
//                                                      answers the gateway origin; install() restarts into the new version)
//   window.daebotDesktop.screen.get() / set(on) / openSettings() / onChange(cb)   the "Let Daebot watch my screen" switch (off by default). get/set return
//                                                      { watching, permission, error, platform, canOpenSettings }; openSettings() opens the macOS Screen Recording pane (the USER grants
//                                                      the permission there); onChange(cb) fires on every change, including a stop from the tray.
//   window.daebotDesktop.calendar.call(op, args)    Mac only: Apple Calendar through the bundled EventKit helper -> { ok, result | error }.
//                                                      Absent on Windows and Linux, so the web UI sees no Calendar bridge there.
//   window.daebotDesktop.folder.choose()            the OS folder picker (routines: the folder to watch) -> { path } or null
//   window.daebotDesktop.titleBar.setTheme(dark)    sets the Windows/Linux window-button colors (no-op on the Mac)
//   window.daebotDesktop.platform / version         read-only strings
// Web code also runs in OLDER desktop shells that exposed this under its pre-rename name: web/shell.js aliases that to window.daebotDesktop.
// The desktop shell also watches confirm events itself, so the web UI does not need to call notify() at all.
const { contextBridge, ipcRenderer } = require("electron");

// localStorage across restarts. The window's partition is in-memory and the gateway port changes every launch, so Chromium
// forgets localStorage when the app quits (the Chat | Craft switch, theme, model and every other remembered choice reset).
// Main keeps a copy in ui-storage.json: seed it here, before the page's scripts run, then send changes back. Main answers only
// the gateway UI origin; any other page gets null and is left alone. Isolated worlds share the page's storage, so this is the
// same localStorage the web UI reads. sessionStorage (where the token lives) is never touched.
(() => {
  let ls;
  try { ls = window.localStorage; if (!ls || !/^https?:$/.test(location.protocol)) return; } catch { return; }
  const snapshot = () => { const o = {}; for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k !== null) o[k] = ls.getItem(k) ?? ""; } return o; };
  let saved = null;
  try { saved = ipcRenderer.sendSync("desktop:ui-storage-load"); } catch { saved = null; }
  if (saved && typeof saved === "object") {
    try {
      ls.clear(); // the file is the record: a key the UI removed last run must not come back
      for (const [k, v] of Object.entries(saved)) if (typeof v === "string") ls.setItem(k, v);
    } catch { /* storage full or blocked: the UI falls back to its defaults */ }
  }
  let last = saved && typeof saved === "object" ? JSON.stringify(snapshot()) : "";
  const flush = () => {
    try {
      const snap = snapshot();
      const json = JSON.stringify(snap);
      if (json === last) return;
      last = json;
      ipcRenderer.send("desktop:ui-storage-save", snap);
    } catch { /* storage blocked */ }
  };
  // Storage events do not fire in the page that wrote, so poll: a small JSON compare every 1.5 s, plus on hide and unload.
  setInterval(flush, 1500);
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
})();

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const CALENDAR_OPS = ["status", "request", "calendars", "events", "create", "update", "delete"];

contextBridge.exposeInMainWorld("daebotDesktop", Object.freeze({
  platform: process.platform,
  version: "0.2.0",
  signOut(opts) { ipcRenderer.send("desktop:signout", { all: !!(opts && typeof opts === "object" && opts.all === true) }); },
  accounts: Object.freeze({
    list: () => ipcRenderer.invoke("desktop:accounts-list"),
    switch: (id) => ipcRenderer.invoke("desktop:account-switch", typeof id === "string" ? id.slice(0, 64) : ""),
    add: () => ipcRenderer.invoke("desktop:account-add"),
    portfolio: () => ipcRenderer.invoke("desktop:accounts-portfolio"),   // counts per saved account; never switches the active one
    open: (id) => ipcRenderer.invoke("desktop:account-open", typeof id === "string" ? id.slice(0, 64) : ""), // that account in its own window
  }),
  setup: Object.freeze({        // Settings > Setup and terminal: model, where chats live, the `daebot` terminal command (src/setup/)
    open: () => ipcRenderer.invoke("desktop:setup-open"),
  }),
  shortcuts: Object.freeze({   // the global "Summon Daebot" shortcut (an Electron accelerator, e.g. CommandOrControl+Shift+Space)
    get: () => ipcRenderer.invoke("desktop:shortcut-get"),
    set: (acc) => ipcRenderer.invoke("desktop:shortcut-set", typeof acc === "string" ? acc.slice(0, 40) : null),
  }),
  updates: Object.freeze({
    get: () => ipcRenderer.invoke("desktop:update-get"),
    check: () => ipcRenderer.invoke("desktop:update-check"),
    install: () => ipcRenderer.invoke("desktop:update-install"),
    onChange(cb) {
      if (typeof cb !== "function") return;
      ipcRenderer.on("desktop:update-state", (_e, s) => { try { cb(s); } catch { /* UI bug must not break updates */ } });
    },
  }),
  titleBar: Object.freeze({    // Windows and Linux only: the window buttons are drawn over the page, in the page's colors
    setTheme: (dark) => ipcRenderer.send("desktop:titlebar-theme", dark === true),
  }),
  screen: Object.freeze({
    get: () => ipcRenderer.invoke("desktop:screen-get"),
    set: (on) => ipcRenderer.invoke("desktop:screen-set", on === true),
    openSettings: () => ipcRenderer.invoke("desktop:screen-open-settings"),
    onChange(cb) {
      if (typeof cb !== "function") return;
      ipcRenderer.on("desktop:screen-state", (_e, s) => { try { cb(s); } catch { /* UI bug must not break the feed */ } });
    },
  }),
  folder: Object.freeze({      // the OS folder picker for the routines "A file changes in a folder" trigger -> { path } or null
    choose: () => ipcRenderer.invoke("desktop:choose-folder"),
  }),
  browser: Object.freeze({    // where the browser pane's empty viewport sits, so main can place the page view over it
    setViewport: (rect) => {
      const r = rect && typeof rect === "object" ? rect : null;
      const n = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);
      ipcRenderer.send("desktop:browser-viewport", r ? { x: n(r.x), y: n(r.y), width: n(r.width), height: n(r.height) } : null);
    },
  }),
  ...(process.platform === "darwin" ? {
    calendar: Object.freeze({
      call: (op, args) => ipcRenderer.invoke("desktop:calendar", typeof op === "string" && CALENDAR_OPS.includes(op) ? op : "", args && typeof args === "object" && !Array.isArray(args) ? args : {}),
    }),
  } : {}),
  notify(payload) {
    const p = payload && typeof payload === "object" ? payload : {};
    ipcRenderer.send("desktop:notify", { title: str(p.title, 200), body: str(p.body, 600) });
  },
}));
