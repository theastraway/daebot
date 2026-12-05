// The canvas viewer. A canvas is untrusted, model-written HTML: it must never run inside the app's own page (it would see the session
// token and the user's chats). The app POSTs the canvas it already has to /canvas/ticket (authenticated as usual) and gets a one-time
// ticket; the sandboxed frame then loads /canvas/view/<ticket>, which is served with its own strict policy (no network at all, no
// forms, no parent access) and an opaque origin (the frame's sandbox has no allow-same-origin). A ticket works for a short while and
// for one owner's canvas only, so a script that reads its own URL learns nothing useful. Bounded in memory: tickets expire, and the
// book holds at most MAX_TICKETS (oldest dropped first), so thousands of users cannot grow it without bound.
//
// A multi-file app (kind app) is served as its files, not as one page: /canvas/view/<ticket>/<path> answers each file of that app only,
// so its pages link to each other and its ES modules import each other the way they would on a real site. The frame's origin is opaque,
// so its module scripts are CORS requests with Origin: null: those ticketed files (and nothing else) answer Access-Control-Allow-Origin *.
// Their policy allows scripts, styles and images from that ticket's own path and nowhere else on Daebot; still no fetch, forms or plugins.
import { randomBytes } from "node:crypto";
import { MAX_CANVAS_CHARS, canvasFiles, type CanvasFile } from "../tools/canvas.ts";

export const CANVAS_TICKET_MS = 10 * 60_000;
/** An app is browsed (page to page) for longer than a page is looked at: its ticket lasts an hour. */
export const CANVAS_APP_TICKET_MS = 60 * 60_000;
export const MAX_TICKETS = 2_000;
/** All the tickets' text together, at most (oldest dropped first): 2,000 full apps would otherwise hold a quarter of a gigabyte. */
export const MAX_BOOK_CHARS = 40_000_000;
/** The same sandbox the Workspace's frame has, also in the policy itself: "Open full page" (a tab of its own, not a frame) still runs
 *  in an opaque origin, never as Daebot. */
export const CANVAS_SANDBOX = "allow-scripts allow-popups allow-modals allow-popups-to-escape-sandbox";
/** The frame's own policy: inline style and script only, images and fonts from data: or https, no fetch/XHR/websocket, no forms, no plugins. */
export const CANVAS_CSP = `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https: blob:; font-src data: https:; media-src data: https: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox ${CANVAS_SANDBOX}`;

/** The policy of one ticketed app file: the same as a canvas, plus this ticket's own path (base, ending in "/") for scripts, styles,
 *  images, fonts and media. Nothing else on Daebot is reachable from the app. */
export function canvasAppCsp(base: string): string {
  const b = base.replace(/[\s;,'"]/g, "");
  return `default-src 'none'; script-src 'unsafe-inline' ${b}; style-src 'unsafe-inline' ${b}; img-src data: https: blob: ${b}; font-src data: https: ${b}; media-src data: https: blob: ${b}; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox ${CANVAS_SANDBOX}`;
}

/** The type each app file is served with (text only: an app's files are text). Unknown extensions are plain text, never sniffed. */
export const APP_TYPES: Record<string, string> = {
  html: "text/html", htm: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript", cjs: "text/javascript",
  json: "application/json", map: "application/json", webmanifest: "application/manifest+json", svg: "image/svg+xml", xml: "application/xml",
  txt: "text/plain", md: "text/markdown", csv: "text/csv",
};
export const appType = (path: string): string => `${APP_TYPES[path.split(".").pop()!.toLowerCase()] ?? "text/plain"}; charset=utf-8`;

/** A request path inside an app ("js/app.js", "docs/", "a%20b.html") as the file it names, or undefined when it cannot name one. */
export function appFilePath(raw: string): string | undefined {
  let p: string;
  try { p = raw.split("/").map((s) => decodeURIComponent(s)).join("/"); } catch { return undefined; }
  if (p.includes("\\") || /[\u0000-\u001f]/.test(p)) return undefined;
  const parts = p.split("/");
  const dir = !parts[parts.length - 1];
  const segs = parts.filter((x) => x && x !== ".");
  if (segs.some((x) => x === ".." || x === ".git" || x.includes("/"))) return undefined;
  if (dir) segs.push("index.html");
  return segs.length ? segs.join("/") : undefined;
}

interface Ticket { owner: string; html?: string; files?: Map<string, string>; entry?: string; exp: number; chars: number }
export type CanvasView = { kind: "page"; html: string; owner: string } | { kind: "app"; entry: string; owner: string };

/**
 * A short script put first in every canvas page the frame serves (not in what is saved or published). Found Dec 5 2026 on the sandbox: a
 * costed plan page showed its title, subtitle and first heading, and nothing under them, at 390 and 1440 alike. The page built its body
 * in script, and that script died on its first line: the frame has an opaque origin (no allow-same-origin, on purpose), so reading
 * localStorage, sessionStorage or document.cookie THROWS there, and a page that remembers a theme or a choice never gets past it (a
 * script from a CDN, refused by the frame's policy, ends the same way). The prelude:
 *  - gives the page working in-memory localStorage and sessionStorage, and an empty cookie, where reading them would throw, so a
 *    page written for a normal tab runs to the end (nothing is kept, and nothing is shared with Daebot: the origin stays opaque);
 *  - shows a small note at the foot of the page when a script still fails (an error, or an outside script the policy refused), so a
 *    half-drawn page says what went wrong instead of ending in blank space;
 *  - fits diagrams to the frame: an SVG sized only by its own width/height attributes (width="600") or left at the browser's 300px
 *    fallback (or collapsed to nothing inside a shrink-to-fit box) stays that small in a wide frame and overflows a phone (Dec 5 2026, sandbox at 1440: an "Active Projects" map drew at
 *    about 40% of the canvas, tiny and unreadable). Such an SVG (160px or wider, not sized by the page's own CSS, not inside another
 *    SVG) gets a viewBox if it has none and takes its container's width, its height following, at most the frame's height. Icons and
 *    SVGs the page sized itself are left as they are;
 *  - draws connector lines as lines: an SVG <path> with an arrow marker, a stroked open <path> (no Z: a line, not a shape) or a
 *    stroked <polyline>, with no fill anywhere, takes SVG's
 *    default black fill, so an elbow connector becomes a black wedge (the sandbox lookbook diagram, Dec 5 2026). Such a line whose
 *    fill is still that default gets fill="none". A fill the page set (attribute, style or CSS) is kept.
 */
export const CANVAS_PRELUDE = `<script data-canvas-prelude>(function(){
function mem(){var m=new Map();return{get length(){return m.size},key:function(i){var k=Array.from(m.keys())[i];return k===undefined?null:k},getItem:function(k){k=String(k);return m.has(k)?m.get(k):null},setItem:function(k,v){m.set(String(k),String(v))},removeItem:function(k){m.delete(String(k))},clear:function(){m.clear()}}}
["localStorage","sessionStorage"].forEach(function(n){try{void window[n]}catch(e){try{Object.defineProperty(window,n,{value:mem(),configurable:true})}catch(_){}}});
try{void document.cookie}catch(e){try{Object.defineProperty(document,"cookie",{get:function(){return""},set:function(){},configurable:true})}catch(_){}}
var said={};function note(t){if(said[t])return;said[t]=1;var put=function(){var d=document.createElement("div");d.setAttribute("data-canvas-note","");d.setAttribute("role","status");d.textContent=t;d.style.cssText="position:sticky;bottom:0;margin:16px 0 0;padding:10px 14px;font:13px/1.4 system-ui,sans-serif;background:#fff4e5;color:#5c3b00;border-top:1px solid #f0c987;z-index:2147483647";document.body.appendChild(d)};if(document.body)put();else document.addEventListener("DOMContentLoaded",put)}
document.addEventListener("securitypolicyviolation",function(e){if(String(e.effectiveDirective||e.violatedDirective).indexOf("script-src")===0&&e.blockedURI&&e.blockedURI!=="inline")note("Part of this page could not load: it asks for a script from the web ("+String(e.blockedURI).slice(0,80)+"), and pages on the canvas cannot load outside scripts. Ask Daebot to rebuild it with the code inline.")});
window.addEventListener("error",function(e){if(e&&e.message)note("Part of this page did not finish drawing: "+String(e.message).slice(0,160))});
function fit(){var list=document.querySelectorAll("svg");for(var i=0;i<list.length;i++){var s=list[i];if(s.hasAttribute("data-canvas-fit")||s.parentElement&&s.parentElement.closest("svg"))continue;var r=s.getBoundingClientRect(),aw=parseFloat(s.getAttribute("width")),ah=parseFloat(s.getAttribute("height"));if(s.style.width||/%/.test(s.getAttribute("width")||""))continue;var vb=(s.getAttribute("viewBox")||"").replace(/,/g," ").split(" ").filter(Boolean).map(Number),vw=vb.length===4?vb[2]:0;var fixed=aw>=160&&Math.abs(r.width-aw)<1,fallback=!s.hasAttribute("width")&&vw>0&&Math.abs(r.width-300)<1,collapsed=!s.hasAttribute("width")&&vw>=160&&r.width<1&&s.getClientRects().length>0;if(!fixed&&!fallback&&!collapsed)continue;if(!s.hasAttribute("viewBox")){if(!(aw>0&&ah>0))continue;s.setAttribute("viewBox","0 0 "+aw+" "+ah)}s.setAttribute("data-canvas-fit","");if(collapsed){var a=s.parentElement;while(a&&a.clientWidth<1)a=a.parentElement;var cs=a?getComputedStyle(a):null,w=a?a.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight):innerWidth-32;s.style.width=Math.max(160,Math.round(w))+"px";s.style.height="auto";s.style.maxHeight="calc(100vh - 32px)";continue}s.style.width="100%";s.style.maxWidth="100%";s.style.height="auto";s.style.maxHeight="calc(100vh - 32px)"}}
function lines(){var list=document.querySelectorAll("svg path,svg polyline");for(var i=0;i<list.length;i++){var p=list[i];if(p.hasAttribute("fill")||p.style.fill)continue;var marked=p.hasAttribute("marker-end")||p.hasAttribute("marker-start")||p.hasAttribute("marker-mid")||!!(p.style.markerEnd||p.style.markerStart||p.style.markerMid),stroked=p.hasAttribute("stroke")||!!p.style.stroke,poly=p.tagName.toLowerCase()==="polyline"&&stroked,open=p.tagName.toLowerCase()==="path"&&stroked&&!/[Zz]/.test(p.getAttribute("d")||"Z");if(!marked&&!poly&&!open)continue;if(getComputedStyle(p).fill!=="rgb(0, 0, 0)")continue;p.setAttribute("fill","none")}}
function tidy(){fit();lines()}
document.addEventListener("DOMContentLoaded",tidy);window.addEventListener("load",function(){tidy();setTimeout(tidy,400);setTimeout(tidy,1500)});
})();</script>`;

/** A served canvas page with the prelude first: right after <head> (or <html>, or the doctype), so it runs before any of the page's own scripts. */
export function withCanvasPrelude(html: string): string {
  if (html.includes("data-canvas-prelude")) return html;
  const at = /<head\b[^>]*>/i.exec(html) ?? /<html\b[^>]*>/i.exec(html) ?? /<!doctype[^>]*>/i.exec(html);
  if (!at) return CANVAS_PRELUDE + html;
  const i = at.index + at[0].length;
  return html.slice(0, i) + CANVAS_PRELUDE + html.slice(i);
}

/** Wraps a canvas body into a full document: svg is centred on a plain page; html is served as written (a fragment gets a minimal shell). */
export function canvasDocument(kind: string, content: string, title: string): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const shell = (body: string, extraCss = "") => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>html,body{margin:0;min-height:100%;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color-scheme:light dark}${extraCss}</style></head><body>${body}</body></html>`;
  if (kind === "svg") return shell(content, "body{display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}svg{max-width:100%;height:auto}");
  return /<html[\s>]/i.test(content) || /<!doctype/i.test(content) ? content : shell(content, "body{padding:20px;line-height:1.5}");
}

/** A multi-file app as ONE document (Save to MIND on a MIND without repos, and Publish, which share one page): the entry page with its
 *  local stylesheets, scripts and images inlined. Links to other pages and ES module imports are left as they are. The preview does not
 *  use this: it serves the app's files (createCanvasBook().file). */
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
  let chars = 0;
  const drop = (k: string) => { const t = book.get(k); if (t) { chars -= t.chars; book.delete(k); } };
  const put = (k: string, t: Ticket) => { book.set(k, t); chars += t.chars; };
  const live = (ticket: string): Ticket | undefined => {
    const t = book.get(ticket);
    if (!t) return undefined;
    if (t.exp <= now()) { drop(ticket); return undefined; }
    return t;
  };
  const sweep = () => {
    const t = now();
    for (const [k, v] of book) if (v.exp <= t) drop(k);
    while (book.size > MAX_TICKETS || (chars > MAX_BOOK_CHARS && book.size > 1)) { const first = book.keys().next().value; if (first === undefined) break; drop(first); }
  };
  return {
    /** A ticket for one canvas of this owner. Returns an error string when the canvas is unusable. */
    issue(owner: string, c: { kind?: unknown; content?: unknown; title?: unknown; files?: unknown; entry?: unknown }): { ticket: string; entry?: string } | { error: string } {
      const kind = String(c.kind ?? "html");
      const content = typeof c.content === "string" ? c.content : "";
      if (kind === "app") {
        // A multi-file app: its files, each served at its own path under the ticket (see file()).
        const files = canvasFiles(c.files);
        if (typeof files === "string") return { error: files };
        const entry = (typeof c.entry === "string" && files.find((f) => f.path === c.entry)?.path) || files.find((f) => f.path === "index.html")?.path || files.find((f) => /\.html?$/i.test(f.path))?.path;
        if (!entry) return { error: "the app has no html page" };
        if (!/\.html?$/i.test(entry)) return { error: "the app's entry must be an html page" };
        sweep();
        const ticket = randomBytes(18).toString("base64url");
        put(ticket, { owner, files: new Map(files.map((f) => [f.path, f.content])), entry, exp: now() + CANVAS_APP_TICKET_MS, chars: files.reduce((n, f) => n + f.content.length + f.path.length, 0) });
        sweep();
        return { ticket, entry };
      }
      if (kind !== "html" && kind !== "svg") return { error: "only html, svg and app canvases are served in a frame" };
      if (!content.trim()) return { error: "empty canvas" };
      if (content.length > MAX_CANVAS_CHARS) return { error: "canvas too large" };
      sweep();
      const ticket = randomBytes(18).toString("base64url");
      const html = withCanvasPrelude(canvasDocument(kind, content, String(c.title ?? "Canvas").slice(0, 120)));
      put(ticket, { owner, html, exp: now() + CANVAS_TICKET_MS, chars: html.length });
      sweep();
      return { ticket };
    },
    /** What a ticket shows (a page, or an app and its entry), or undefined when it is unknown or expired. */
    view(ticket: string): CanvasView | undefined {
      const t = live(ticket);
      if (!t) return undefined;
      return t.files ? { kind: "app", entry: t.entry!, owner: t.owner } : { kind: "page", html: t.html!, owner: t.owner };
    },
    /** One file of an app ticket, by its request path (already split from the ticket), or undefined: unknown ticket, not an app, or
     *  no such file. Never anything outside that app's own files. */
    file(ticket: string, rawPath: string): { path: string; content: string; type: string; owner: string } | undefined {
      const t = live(ticket);
      if (!t?.files) return undefined;
      const p = appFilePath(rawPath);
      if (!p || !t.files.has(p)) return undefined;
      const content = t.files.get(p)!;
      return { path: p, content: /\.html?$/i.test(p) ? withCanvasPrelude(content) : content, type: appType(p), owner: t.owner };
    },
    size: () => book.size,
    chars: () => chars,
  };
}
