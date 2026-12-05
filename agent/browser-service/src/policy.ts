// What the gateway (and the user's take-over input) may ask a hosted browser to do. The browser tool in the gateway
// already enforces the model-facing rules (no evaluate action, password and payment fields refused, the danger gate).
// This is the second fence: even a confused or compromised caller can only send these CDP methods, Runtime.evaluate only
// carries the gateway's own marked constants, and top-level navigation is http(s) only.

/** CDP methods the gateway's driver (agent/src/browser/driver.ts) sends. Nothing else is forwarded. */
export const ALLOWED_CDP = new Set([
  "Runtime.evaluate",
  "Input.dispatchMouseEvent",
  "Input.dispatchKeyEvent",
  "Input.insertText",
  "Page.captureScreenshot",
  "Page.enable",
]);

export type Check = { ok: true } | { ok: false; reason: string };

export function cdpAllowed(method: unknown, params: unknown): Check {
  if (typeof method !== "string" || !ALLOWED_CDP.has(method)) return { ok: false, reason: `CDP method ${String(method).slice(0, 60)} is not allowed` };
  const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
  if (method === "Runtime.evaluate") {
    // driver.ts marks every expression it sends; the model never writes one.
    if (typeof p.expression !== "string" || !p.expression.startsWith("/*DAEBOT:")) return { ok: false, reason: "only Daebot's own page readers may run" };
    if (p.expression.length > 20_000) return { ok: false, reason: "expression too long" };
    if (p.includeCommandLineAPI === true) return { ok: false, reason: "command line API is not allowed" };
  }
  if (method === "Input.insertText" && (typeof p.text !== "string" || p.text.length > 8_000)) return { ok: false, reason: "text too long" };
  return { ok: true };
}

const REFUSED_PROTOCOL = new Set(["file:", "chrome:", "chrome-extension:", "devtools:", "view-source:", "javascript:", "data:", "blob:", "filesystem:", "ws:", "wss:"]);

/** Top-level navigation. about:blank is allowed so a new tab can exist before it loads. */
export function navigationAllowed(url: unknown): Check {
  let u: URL;
  try { u = new URL(String(url ?? "")); } catch { return { ok: false, reason: "That URL is not valid." }; }
  if (u.protocol === "about:" && u.href.split("#")[0] === "about:blank") return { ok: true };
  if (REFUSED_PROTOCOL.has(u.protocol) || (u.protocol !== "http:" && u.protocol !== "https:")) return { ok: false, reason: `Navigation to ${u.protocol} URLs is refused.` };
  if (u.username || u.password) return { ok: false, reason: "URLs with a user name or password in them are refused." };
  return { ok: true };
}

/** Keys the user's take-over keyboard may press (single characters go through insertText). */
const NAMED_KEYS = new Set(["Enter", "Tab", "Escape", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Space"]);

export function keyAllowed(key: unknown): boolean {
  return typeof key === "string" && (NAMED_KEYS.has(key) || /^[\x20-\x7e]$/.test(key));
}

/** A user/session key: what the gateway names a user by (an opaque hash, never a username). */
export function validKey(k: unknown): k is string {
  return typeof k === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(k);
}
