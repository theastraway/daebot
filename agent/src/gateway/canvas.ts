// The canvas viewer. A canvas is untrusted, model-written HTML: it must never run inside the app's own page (it would see the session
// token and the user's chats). The app POSTs the canvas it already has to /canvas/ticket (authenticated as usual) and gets a one-time
// ticket; the sandboxed frame then loads /canvas/view/<ticket>, which is served with its own strict policy (no network at all, no
// forms, no parent access) and an opaque origin (the frame's sandbox has no allow-same-origin). A ticket works for a short while and
// for one owner's canvas only, so a script that reads its own URL learns nothing useful. Bounded in memory: tickets expire, and the
// book holds at most MAX_TICKETS (oldest dropped first), so thousands of users cannot grow it without bound.
import { randomBytes } from "node:crypto";
import { MAX_CANVAS_CHARS } from "../tools/canvas.ts";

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

export function createCanvasBook(now: () => number = Date.now) {
  const book = new Map<string, Ticket>();
  const sweep = () => {
    const t = now();
    for (const [k, v] of book) if (v.exp <= t) book.delete(k);
    while (book.size > MAX_TICKETS) { const first = book.keys().next().value; if (first === undefined) break; book.delete(first); }
  };
  return {
    /** A ticket for one canvas of this owner. Returns an error string when the canvas is unusable. */
    issue(owner: string, c: { kind?: unknown; content?: unknown; title?: unknown }): { ticket: string } | { error: string } {
      const kind = String(c.kind ?? "html");
      const content = typeof c.content === "string" ? c.content : "";
      if (kind !== "html" && kind !== "svg") return { error: "only html and svg canvases are served in a frame" };
      if (!content.trim()) return { error: "empty canvas" };
      if (content.length > MAX_CANVAS_CHARS) return { error: "canvas too large" };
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
