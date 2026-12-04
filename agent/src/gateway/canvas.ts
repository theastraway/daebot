// The canvas viewer. A canvas is untrusted, model-written HTML: it must never run inside the app's own page (it would see the session
// token and the user's chats). The app POSTs the canvas it already has to /canvas/ticket (authenticated as usual) and gets a one-time
// ticket; the sandboxed frame then loads /canvas/view/<ticket>, which is served with its own strict policy (no network at all, no
// forms, no parent access) and an opaque origin (the frame's sandbox has no allow-same-origin). A ticket works for a short while and
// for one owner's canvas only, so a script that reads its own URL learns nothing useful. Bounded in memory: tickets expire, and the
// book holds at most MAX_TICKETS (oldest dropped first), so thousands of users cannot grow it without bound.
import { randomBytes } from "node:crypto";
import { MAX_CANVAS_CHARS, canvasFiles, type CanvasFile } from "../tools/canvas.ts";

export const CANVAS_TICKET_MS = 10 * 60_000;
export const MAX_TICKETS = 2_000;
/** The frame's own policy: inline style and script only, images and fonts from data: or https, no fetch/XHR/websocket, no forms, no plugins. */
export const CANVAS_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https: blob:; font-src data: https:; media-src data: https: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";

interface Ticket { owner: string; html: string; exp: number }

/** Wraps a canvas body into a full document: svg is centred on a plain page; html is served as written (a fragment gets a minimal shell). */
export function canvasDocument(kind: string, content: string, title: string): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const shell = (body: string, extraCss = "") => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>html,body{margin:0;min-height:100%;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color-scheme:light dark}${extraCss}</style></head><body>${body}</body></html>`;
  if (kind === "svg") return shell(content, "body{display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}svg{max-width:100%;height:auto}");
  return /<html[\s>]/i.test(content) || /<!doctype/i.test(content) ? content : shell(content, "body{padding:20px;line-height:1.5}");
}

/** A multi-file app as ONE document for the sandboxed frame (which has no network at all): the entry page with its local stylesheets,
 *  scripts and images inlined. Links to other pages and ES module imports are left as they are (they do not load in the preview). */
export function inlineApp(files: CanvasFile[], entry: string): string {
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const dir = entry.includes("/") ? entry.slice(0, entry.lastIndexOf("/") + 1) : "";
  const resolve = (ref: string): string | undefined => {
    const r = ref.trim().split(/[?#]/)[0];
    if (!r || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(r)) return undefined;
    const parts: string[] = [];
    for (const seg of (r.startsWith("/") ? r.slice(1) : dir + r).split("/")) { if (!seg || seg === ".") continue; if (seg === "..") parts.pop(); else parts.push(seg); }
    const p = parts.join("/");
    return byPath.has(p) ? p : undefined;
  };
  const attr = (tag: string, name: string): string | undefined => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag); return m ? (m[1] ?? m[2] ?? m[3]) : undefined; };
  const MIME: Record<string, string> = { svg: "image/svg+xml", json: "application/json", txt: "text/plain", css: "text/css", js: "text/javascript" };
  let html = byPath.get(entry) ?? "";
  html = html.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/rel\s*=\s*["']?stylesheet/i.test(tag)) return tag;
    const p = resolve(attr(tag, "href") ?? "");
    return p ? `<style data-file="${p}">\n${byPath.get(p)!.replace(/<\/style/gi, "<\\/style")}\n</style>` : tag;
  });
  html = html.replace(/<script\b([^>]*)>\s*<\/script>/gi, (whole, attrs: string) => {
    const p = resolve(attr(` ${attrs}`, "src") ?? "");
    if (!p) return whole;
    const rest = attrs.replace(/\ssrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, "");
    return `<script${rest} data-file="${p}">\n${byPath.get(p)!.replace(/<\/script/gi, "<\\/script")}\n</script>`;
  });
  html = html.replace(/(<(?:img|source|image)\b[^>]*?\s(?:src|href)\s*=\s*)(["'])([^"']*)\2/gi, (whole, pre: string, q: string, ref: string) => {
    const p = resolve(ref);
    if (!p) return whole;
    const ext = p.split(".").pop()!.toLowerCase();
    if (!MIME[ext]) return whole; // binary images cannot travel as text: left as they are
    return `${pre}${q}data:${MIME[ext]};base64,${Buffer.from(byPath.get(p)!, "utf8").toString("base64")}${q}`;
  });
  return html;
}

export function createCanvasBook(now: () => number = Date.now) {
  const book = new Map<string, Ticket>();
  const sweep = () => {
    const t = now();
    for (const [k, v] of book) if (v.exp <= t) book.delete(k);
    while (book.size > MAX_TICKETS) { const first = book.keys().next().value; if (first === undefined) break; book.delete(first); }
  };
  return {
    /** A ticket for one canvas of this owner. Returns an error string when the canvas is unusable. */
    issue(owner: string, c: { kind?: unknown; content?: unknown; title?: unknown; files?: unknown; entry?: unknown }): { ticket: string } | { error: string } {
      let kind = String(c.kind ?? "html");
      const app = kind === "app";
      let content = typeof c.content === "string" ? c.content : "";
      if (kind === "app") {
        // A multi-file app: its entry page with the local files inlined, then served like any html canvas.
        const files = canvasFiles(c.files);
        if (typeof files === "string") return { error: files };
        const entry = (typeof c.entry === "string" && files.find((f) => f.path === c.entry)?.path) || files.find((f) => f.path === "index.html")?.path || files.find((f) => /\.html?$/i.test(f.path))?.path;
        if (!entry) return { error: "the app has no html page" };
        content = inlineApp(files, entry);
        kind = "html";
      }
      if (kind !== "html" && kind !== "svg") return { error: "only html, svg and app canvases are served in a frame" };
      if (!content.trim()) return { error: "empty canvas" };
      if (content.length > MAX_CANVAS_CHARS * (app ? 2 : 1)) return { error: "canvas too large" }; // an inlined app grows a little (base64 images)
      sweep();
      const ticket = randomBytes(18).toString("base64url");
      book.set(ticket, { owner, html: canvasDocument(kind, content, String(c.title ?? "Canvas").slice(0, 120)), exp: now() + CANVAS_TICKET_MS });
      return { ticket };
    },
    /** The document behind a ticket, or undefined when it is unknown or expired. */
    view(ticket: string): string | undefined {
      const t = book.get(ticket);
      if (!t) return undefined;
      if (t.exp <= now()) { book.delete(ticket); return undefined; }
      return t.html;
    },
    size: () => book.size,
  };
}
