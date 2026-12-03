// Sandboxed preload for the first-run setup window (src/setup/). Everything goes to main over IPC; main checks the sender is this window.
// A pasted key travels renderer -> main once and is never kept or logged here; nothing secret ever comes back.
const { contextBridge, ipcRenderer } = require("electron");

const s = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

contextBridge.exposeInMainWorld("daebotSetup", Object.freeze({
  state: () => ipcRenderer.invoke("setup:state"),
  signInMind: () => ipcRenderer.invoke("setup:signin-mind"),
  signInKey: (key) => ipcRenderer.invoke("setup:signin-key", s(key, 300)),
  models: () => ipcRenderer.invoke("setup:models"),
  save: (p) => {
    const o = p && typeof p === "object" ? p : {};
    return ipcRenderer.invoke("setup:save", {
      model: o.model === null ? null : s(o.model, 130) || undefined,
      home: o.home === "computer" || o.home === "cloud" ? o.home : undefined,
      done: o.done === true ? true : undefined,
    });
  },
  terminalStatus: () => ipcRenderer.invoke("setup:terminal-status"),
  installTerminal: () => ipcRenderer.invoke("setup:terminal-install"),
  copy: (text) => ipcRenderer.invoke("setup:copy", s(text, 200)),
  finish: () => ipcRenderer.send("setup:finish"),
  onBoot(cb) {
    if (typeof cb !== "function") return;
    ipcRenderer.on("setup:boot", (_e, m) => { try { cb(m); } catch { /* UI only */ } });
  },
}));
