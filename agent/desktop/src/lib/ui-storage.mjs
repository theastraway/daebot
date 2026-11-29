// The web UI's localStorage, kept across app restarts.
// The window uses the in-memory "mindclaw" partition (no cookies or keychain on disk) and the gateway listens on a new random
// loopback port every launch, so Chromium's own localStorage is gone after every restart: the composer's Chat | Craft switch,
// theme, model pick, bots view, hotkeys and the rest all reset. The preload mirrors localStorage into ui-storage.json in the
// desktop home instead: main hands the saved snapshot to the preload before page scripts run, and the preload sends changes back.
// Only localStorage is mirrored. The gateway token lives in sessionStorage (mc_token) and never reaches this file.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { desktopHome, writeJson } from "./config.mjs";

export const UI_STORAGE_LOAD = "desktop:ui-storage-load";
export const UI_STORAGE_SAVE = "desktop:ui-storage-save";
/** Characters across all keys and values; Chromium allows about 5M per origin, the UI uses a few KB. */
export const UI_STORAGE_MAX_CHARS = 2_000_000;
export const UI_STORAGE_MAX_KEYS = 2000;

export const uiStoragePath = (env = process.env) => join(desktopHome(env), "ui-storage.json");

/** A clean { key: string } map, or null when the input is not a usable snapshot (wrong shape or too large). Never throws. */
export function normalizeUiStorage(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = {};
  let chars = 0;
  let keys = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== "string" || k.length === 0) continue;
    chars += k.length + v.length;
    if (++keys > UI_STORAGE_MAX_KEYS || chars > UI_STORAGE_MAX_CHARS) return null;
    out[k] = v;
  }
  return out;
}

/** The saved snapshot, or null when there is none yet (first run) or the file is unreadable. */
export function loadUiStorage(path = uiStoragePath(), read = readFileSync) {
  try {
    const j = JSON.parse(read(path, "utf8"));
    return normalizeUiStorage(j && typeof j === "object" ? j.items : null);
  } catch {
    return null;
  }
}

/** Saves a snapshot from the preload. Returns false (and writes nothing) for a bad or oversized one. */
export function saveUiStorage(raw, path = uiStoragePath(), io) {
  const items = normalizeUiStorage(raw);
  if (!items) return false;
  writeJson(path, { version: 1, items }, io);
  return true;
}
