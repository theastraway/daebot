// The page a likeness round photographs. The loop serves it itself instead of trusting a helper's "PREVIEW:" line: a helper's server
// dies with the helper (or was never started: a write-mode helper has no shell), and the capture then hangs on a dead URL until it
// times out. Write mode: the draft IS the page (one HTML document) and is served from memory. Build mode: the helper's PREVIEW URL
// when it answers, else the checkout's index.html (root, dist/, build/, out/, public/, site/) served as static files.
// Bound to 127.0.0.1 on a free port, GET/HEAD only, never outside the served folder; closed after the round's capture.
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";

export interface Preview { url: string; close(): Promise<void> }

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".woff": "font/woff",
  ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf", ".txt": "text/plain; charset=utf-8",
};

/** The HTML page in a write-mode draft: the largest ```html fenced block, else the document from <!doctype html> or <html> to </html>. */
export function extractHtml(text: string): string | undefined {
  const s = String(text ?? "");
  let best = "";
  for (const m of s.matchAll(/```(?:html|htm)?[ \t]*\r?\n([\s\S]*?)```/gi)) {
    const body = m[1].trim();
    if (/<(?:!doctype\s+html|html|body|head)\b/i.test(body) && body.length > best.length) best = body;
  }
  if (best) return best;
  const start = s.search(/<!doctype\s+html|<html[\s>]/i);
  if (start < 0) return undefined;
  const end = s.toLowerCase().lastIndexOf("</html>");
  return end > start ? s.slice(start, end + 7) : s.slice(start).trim();
}

/** The folder of a checkout that holds the built page (index.html), first match wins; undefined when there is none. */
export function staticRoot(cwd: string): string | undefined {
  for (const d of ["", "dist", "build", "out", "public", "site", "docs"]) {
    const dir = join(cwd, d);
    try { if (statSync(join(dir, "index.html")).isFile()) return dir; } catch { /* next */ }
  }
  return undefined;
}

function listen(server: Server): Promise<Preview> {
  return new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const a = server.address();
      const port = a && typeof a === "object" ? a.port : 0;
      ok({ url: `http://127.0.0.1:${port}/`, close: () => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }) });
    });
  });
}

/** Serves one HTML document at / (any other path is a 404). */
export function serveHtml(html: string): Promise<Preview> {
  const body = Buffer.from(html, "utf8");
  return listen(createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if ((req.method !== "GET" && req.method !== "HEAD") || (path !== "/" && path !== "/index.html")) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": TYPES[".html"], "content-length": body.length, "cache-control": "no-store" });
    res.end(req.method === "HEAD" ? undefined : body);
  }));
}

/** Serves a folder as static files (index.html for a directory). Paths that leave the folder, symlinks included, are refused. */
export function serveDir(dir: string): Promise<Preview> {
  const root = realpathSync(resolve(dir));
  return listen(createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
    let rel: string;
    try { rel = decodeURIComponent((req.url ?? "/").split("?")[0].split("#")[0]); } catch { res.writeHead(400).end(); return; }
    let file = resolve(root, `.${rel.startsWith("/") ? rel : `/${rel}`}`);
    try {
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
      const real = realpathSync(file);
      if (real !== root && !real.startsWith(root + sep)) { res.writeHead(403).end(); return; }
      const body = readFileSync(real);
      res.writeHead(200, { "content-type": TYPES[extname(real).toLowerCase()] ?? "application/octet-stream", "content-length": body.length, "cache-control": "no-store" });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch { res.writeHead(404).end(); }
  }));
}

/** True when the URL answers (any status below 500) within `ms`. A dead helper server fails fast here instead of hanging the capture. */
export async function answers(url: string, ms = 3000, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try { const r = await fetchImpl(url, { method: "GET", signal: ac.signal, redirect: "follow" }); return r.status < 500; } catch { return false; } finally { clearTimeout(t); }
}

/**
 * The page to photograph for one round. Write mode: the draft's HTML. Build mode: the helper's PREVIEW URL if it answers, else the
 * checkout's static index.html. `note` says why there is nothing to photograph.
 */
export async function previewFor(o: { mode: "build" | "write"; report: string; cwd?: string; claimed?: string; check?: (url: string) => Promise<boolean> }): Promise<{ url?: string; preview?: Preview; note?: string }> {
  if (o.mode === "write") {
    const html = extractHtml(o.report);
    if (!html) return { note: "not measured: the draft has no HTML page" };
    const p = await serveHtml(html);
    return { url: p.url, preview: p };
  }
  if (o.claimed && (await (o.check ?? answers)(o.claimed))) return { url: o.claimed };
  const root = o.cwd ? staticRoot(o.cwd) : undefined;
  if (root) { const p = await serveDir(root); return { url: p.url, preview: p }; }
  return { note: o.claimed ? `not measured: nothing answers at ${o.claimed.slice(0, 80)} and the checkout has no index.html` : "not measured: the build gave no preview URL and the checkout has no index.html" };
}
