// daebot-app://setup/... serves the bundled setup and boot screen (src/setup/) before any gateway exists. Read-only, one folder, a fixed
// list of file types; anything else is a 404. /brand/* maps to src/setup/brand/ so the M mascot's own absolute asset paths work unchanged.
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";

export const APP_SCHEME = "daebot-app";
export const SETUP_URL = `${APP_SCHEME}://setup/index.html`;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".webp": "image/webp", ".png": "image/png", ".woff2": "font/woff2", ".svg": "image/svg+xml" };

/** The file a daebot-app URL names inside `root`, or null (wrong host, unknown type, or an escape attempt). */
export function resolveAppPath(url, root) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== `${APP_SCHEME}:` || u.hostname !== "setup") return null;
  let p;
  try { p = decodeURIComponent(u.pathname); } catch { return null; }
  if (p.includes("\0") || p.includes("\\")) return null;
  const rel = normalize(p.replace(/^\/+/, "") || "index.html");
  if (rel.startsWith("..") || rel.split(/[\\/]/).includes("..")) return null;
  const file = join(root, rel);
  if (!(file === root || file.startsWith(root.endsWith(sep) ? root : root + sep))) return null;
  return TYPES[extname(file).toLowerCase()] ? file : null;
}

export const contentType = (file) => TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";

/** The protocol handler for a session: (request) => Response. */
export function appProtocolHandler(root) {
  return async (request) => {
    const file = resolveAppPath(request.url, root);
    if (!file) return new Response("not found", { status: 404 });
    try {
      const body = await readFile(file);
      return new Response(body, { status: 200, headers: { "content-type": contentType(file), "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    } catch { return new Response("not found", { status: 404 }); }
  };
}
