// canvas_show: Daebot builds something and SHOWS it, on the Workspace canvas next to the chat (web/canvas.js), the way an artifact does:
// a page, a mockup, a chart, a dashboard, a one-pager, a diagram, a styled document. The content travels in the tool call itself (it is
// in the session's history, so the canvas comes back on reload and on every device); the browser asks the gateway for a one-time view
// ticket (gateway/canvas.ts) and shows the page in a sandboxed frame with its own strict policy. Nothing is sent anywhere, nothing is
// published: it is shown to the user only, which is why the tool is class read.
import type { Tool, ToolResult } from "../types.ts";
import { mindBrandProblem } from "./mind-brand-check.ts";
import { done, failed } from "./contract.ts";

/** Largest canvas body the tool accepts (it is stored in the session's history). */
export const MAX_CANVAS_CHARS = 120_000;
export const CANVAS_KINDS = ["html", "markdown", "svg", "app"] as const;
export type CanvasKind = (typeof CANVAS_KINDS)[number];
export const MAX_CANVAS_FILES = 40;

export interface CanvasFile { path: string; content: string }
export interface CanvasDoc { title: string; kind: CanvasKind; content: string; id: string; files?: CanvasFile[]; entry?: string }

/** A multi-file app's files: repo-relative paths (no "..", no absolute, no .git), text content, at most MAX_CANVAS_FILES and MAX_CANVAS_CHARS in all.
 *  Returns [] when there are none, an error string when they are unusable. */
export function canvasFiles(raw: unknown): CanvasFile[] | string {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return "files must be a list of {path, content}";
  if (raw.length > MAX_CANVAS_FILES) return `an app takes at most ${MAX_CANVAS_FILES} files`;
  const out: CanvasFile[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const r of raw) {
    const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    const p = typeof o.path === "string" ? o.path.trim() : "";
    const parts = p.split("/").filter((x) => x && x !== ".");
    if (!p || p.length > 200 || p.startsWith("/") || p.includes("\\") || /[\u0000-\u001f]/.test(p) || !parts.length || parts.some((x) => x === ".." || x === ".git")) return `"${p.slice(0, 60)}" is not a relative file path`;
    const path = parts.join("/");
    if (seen.has(path)) return `${path} is listed twice`;
    seen.add(path);
    const content = typeof o.content === "string" ? o.content : "";
    total += content.length;
    out.push({ path, content });
  }
  if (total > MAX_CANVAS_CHARS) return `the files are ${total} characters in all; the canvas takes at most ${MAX_CANVAS_CHARS}`;
  return out;
}

/**
 * The outside scripts a page asks for: <script src> on another host, and ES module imports from a URL. The canvas frame's policy refuses
 * every one of them (no network), so a page that draws its content with a library from a CDN comes up as its static header and nothing
 * else (Dec 5 2026, a costed plan on the sandbox). canvas_show refuses such a page and tells the model to put the code inline instead.
 */
export function outsideScripts(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/<script\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const src = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(src) && !/^data:/i.test(src)) out.add(src);
  }
  for (const m of html.matchAll(/\b(?:import\s*\(\s*|import\b[^;'"()]*?\bfrom\s*|import\s+)["']((?:https?:)?\/\/[^"']+)["']/g)) out.add(m[1]);
  return [...out];
}

const outsideNote = (where: string, urls: string[]): string =>
  `${where} loads ${urls.length === 1 ? "a script" : "scripts"} from the web (${urls.slice(0, 3).join(", ")}${urls.length > 3 ? ", ..." : ""}). The canvas has no network, so ${urls.length === 1 ? "it" : "they"} would not load and the page would come up blank under its header. Write the code inline in a <script> (no CDN libraries: draw charts with inline SVG or CSS), or put the content in the page as plain HTML (tables, lists), and call canvas_show again.`;

/** Markdown sent as an html page (kind html is the default): plain text with markdown structure and no tags at all. */
export function looksLikeMarkdown(content: string): boolean {
  if (/<[a-z!/][^>]*>/i.test(content)) return false;
  return /^\s{0,3}#{1,6}\s+\S/m.test(content) || /^\s*\|.*\|\s*$/m.test(content) && /^\s*\|?\s*:?-{3,}/m.test(content) || /^\s*(?:[-*]|\d+\.)\s+\S/m.test(content);
}

/** Validates and normalises a canvas_show call. Returns an error string for the model when the call is unusable. */
export function canvasFromArgs(args: Record<string, unknown>): CanvasDoc | string {
  const title = String(args.title ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 120);
  const kind = String(args.kind ?? "html").toLowerCase() as CanvasKind;
  const content = typeof args.content === "string" ? args.content : "";
  const id = String(args.id ?? "").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  if (!title) return "give the canvas a short title";
  const autoId = id || title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "canvas";
  if (kind === "app" || Array.isArray(args.files)) {
    const files = canvasFiles(args.files);
    if (typeof files === "string") return files;
    if (!files.length) return "kind app needs files: [{path, content}], with an index.html";
    const want = typeof args.entry === "string" ? args.entry.trim().replace(/^\.\//, "") : "";
    const entry = (want && files.find((f) => f.path === want)) || files.find((f) => f.path === "index.html") || files.find((f) => /\.html?$/i.test(f.path));
    if (!entry) return "an app needs an HTML entry page (index.html)";
    for (const f of files) {
      if (!/\.(?:html?|m?js)$/i.test(f.path)) continue;
      const urls = outsideScripts(/\.m?js$/i.test(f.path) ? `<script>${f.content}</script>` : f.content);
      if (urls.length) return outsideNote(f.path, urls);
    }
    return { title, kind: "app", content: "", id: autoId, files, entry: entry.path };
  }
  if (!CANVAS_KINDS.includes(kind)) return `kind must be ${CANVAS_KINDS.join(", ")}`;
  if (!content.trim()) return "content is empty";
  if (content.length > MAX_CANVAS_CHARS) return `content is ${content.length} characters; the canvas takes at most ${MAX_CANVAS_CHARS}. Trim it or split it into two canvases.`;
  if (kind === "svg" && !/<svg[\s>]/i.test(content)) return "kind svg needs an <svg> element";
  if (kind === "html") {
    const urls = outsideScripts(content);
    if (urls.length) return outsideNote("The page", urls);
    const brand = mindBrandProblem(content);
    if (brand) return brand;
    // Markdown under the default kind would be shown as raw text in a frame: show it as the document it is.
    if (looksLikeMarkdown(content)) return { title, kind: "markdown", content, id: autoId };
  }
  return { title, kind, content, id: autoId };
}

export function createCanvasTool(): Tool {
  return {
    spec: {
      name: "canvas_show",
      description: [
        "Show the user something you built, on the canvas in their Workspace beside the chat (like an artifact): a web page or app mockup, a dashboard, a chart, a styled one-pager or report, a diagram, a table that is too wide for chat.",
        "kind html: a COMPLETE self-contained HTML document (inline <style> and <script>; images as data: or https URLs; it cannot call any API or load other scripts). Make it polished: real layout, good typography, responsive. A branded page has one look, the brand's own (no prefers-color-scheme version); anything else works in light and dark. Never invent a testimonial, quote or statistic.",
        "kind markdown: a document. kind svg: one <svg> drawing.",
        "kind app: a small multi-file site or app as files [{path, content}] with an index.html (entry picks another page); its files are served together, so pages link to each other (<a href=about.html>), <script type=module> files import each other (import x from './util.js'), and stylesheets and svg images load by path. Like a page it cannot fetch or call anything outside its own files. Keep it under 40 files.",
        "The user can save any canvas into their own MIND (a page becomes a MIND document, an app a MIND repo) and publish it from the Workspace; you cannot publish it. To keep an app's code in their MIND yourself, use mind_repos.",
        "Use the same id again to update a canvas in place (a new version); a new id adds another canvas.",
        "Keep the chat reply short: say what you put on the canvas, do not paste the content into the chat too.",
      ].join(" "),
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short title shown on the canvas tab" },
          kind: { type: "string", enum: [...CANVAS_KINDS], description: "html (default), markdown, svg, or app (multi-file, with files)" },
          content: { type: "string", description: `The full document (at most ${MAX_CANVAS_CHARS} characters). Not used for kind app.` },
          files: { type: "array", items: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] }, description: "kind app: the app's files, e.g. index.html, style.css, app.js" },
          entry: { type: "string", description: "kind app: the page to open (default index.html)" },
          id: { type: "string", description: "Optional stable id (letters, digits, dashes); reuse it to update the same canvas" },
        },
        required: ["title"],
      },
    },
    class: "read",
    async run(args): Promise<ToolResult> {
      const c = canvasFromArgs(args);
      if (typeof c === "string") return failed(c);
      const size = c.files ? `${c.files.length} files, ${Math.round(c.files.reduce((n, f) => n + f.content.length, 0) / 100) / 10}k characters` : `${Math.round(c.content.length / 100) / 10}k characters`;
      return done(`Shown on the canvas: "${c.title}" (${c.kind}, ${size}, id ${c.id}). The user sees it in their Workspace now.`, { next: "tell the user in one line what is on the canvas; update it with the same id if they ask for changes" });
    },
  };
}
