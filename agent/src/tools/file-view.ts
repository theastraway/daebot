// canvas_open: opens a real file in the Workspace beside the chat (web/canvas.js, web/fileview.js): a PDF, a picture, text, CSV, a page.
//
// Found Jan 1 2027: asked to open three invoice PDFs, Daebot could only run `open` on the Mac and say they were on screen when they were not,
// because canvas_show takes text only. The file is kept in the chat's own attachment store (photos.ts), so it survives a reload, follows the
// chat to every device and is read by the owner alone; the tool's result carries its reference (meta.file) and the page draws it.
//
// Where it comes from: a path on the user's computer (this machine, or through the desktop app attached to a MIND Cloud turn), an https link,
// or an attachment already in the chat. Nothing is sent anywhere: opening is a read.
import { open as openFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";
import type { ShownFile, Tool, ToolContext, ToolResult } from "../types.ts";
import { createSafeFetch, responseFinalUrl, type SafeFetch } from "../mcpconnect/ssrf.ts";
import { MAX_DOC_BYTES, isPhotoId, isTextMime, type PhotoMeta, type PhotoStore } from "../photos.ts";
import { pdfText } from "../pdf.ts";
import { DESKTOP_CAPABILITY, DESKTOP_DEVICE_TOOL } from "./desktop-relay.ts";
import { quoteUntrusted } from "./untrusted.ts";
import { errMsg, fail, resolvePath } from "./util.ts";

/** The device call a desktop app answers with one piece of a file, as base64 (its replies are capped under 900 KB). */
export const FILE_BYTES_OP = "file_bytes";
export const CHUNK_BYTES = 500_000;
const MAX_TEXT = 6_000;

const expandHome = (p: string): string => (p === "~" ? homedir() : /^~[\\/]/.test(p) ? join(homedir(), p.slice(2)) : p);
const baseName = (p: string): string => win32.basename(posix.basename(p)) || "file";

/** Desktop side: bytes [offset, offset + CHUNK_BYTES) of one file on this computer. */
export async function readFileChunk(args: Record<string, unknown>, cwd = homedir()): Promise<ToolResult> {
  const p = typeof args.path === "string" ? resolvePath(cwd, expandHome(args.path.trim())) : undefined;
  if (!p) return fail("path is required");
  const offset = Math.max(0, Math.floor(Number(args.offset) || 0));
  try {
    const st = await stat(p);
    if (!st.isFile()) return fail(st.isDirectory() ? `${p} is a folder, not a file` : `${p} is not a regular file`);
    if (st.size > MAX_DOC_BYTES) return fail(`the file is ${(st.size / 1048576).toFixed(1)} MB; the Workspace opens files up to ${MAX_DOC_BYTES / 1048576} MB`);
    const fh = await openFile(p, "r");
    try {
      const buf = Buffer.alloc(Math.min(CHUNK_BYTES, Math.max(0, st.size - offset)));
      const { bytesRead } = await fh.read(buf, 0, buf.length, offset);
      return { ok: true, output: buf.subarray(0, bytesRead).toString("base64"), meta: { size: st.size } };
    } finally { await fh.close(); }
  } catch (e) { return fail(errMsg(e)); }
}

/** A whole file, piece by piece, through `chunk` (this machine's disk, or the desktop relay). */
async function readWhole(chunk: (offset: number) => Promise<ToolResult>): Promise<Buffer | string> {
  const parts: Buffer[] = [];
  let got = 0;
  for (;;) {
    const r = await chunk(got);
    if (!r.ok) return r.output;
    const size = Number(r.meta?.size);
    const b = Buffer.from(r.output, "base64");
    if (!Number.isFinite(size) || size > MAX_DOC_BYTES) return "the computer sent something that is not a file";
    parts.push(b); got += b.length;
    if (got >= size) return got === size ? Buffer.concat(parts) : "the file changed while it was being read; try again";
    if (!b.length) return "the file changed while it was being read; try again";
  }
}

/** Checks the reference a tool put in meta.file before it reaches the transcript. */
export function shownFile(v: unknown): ShownFile | undefined {
  const f = v as ShownFile | undefined;
  return f && typeof f === "object" && isPhotoId(f.id) && typeof f.name === "string" && typeof f.title === "string" && typeof f.mime === "string"
    ? { id: f.id, name: f.name, title: f.title.slice(0, 120), mime: f.mime, bytes: Number(f.bytes) || 0, ...(f.pages ? { pages: Number(f.pages) } : {}) } : undefined;
}

/** What the file says, for the model: it must know WHICH file it just put in front of the user. */
function inside(meta: PhotoMeta, data: Buffer): string {
  let text = "";
  if (meta.mime === "application/pdf") { const r = pdfText(data); text = (r.pages.length ? r.pages.join("\n\n") : r.text).trim(); }
  else if (isTextMime(meta.mime)) text = data.toString("utf8").trim();
  if (!text) return meta.kind === "file" ? "It cannot be previewed; the user can download it from the Workspace." : "It has no text this tool can read.";
  return quoteUntrusted(`What "${meta.name}" says`, text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n[cut: ${text.length - MAX_TEXT} more characters]` : text);
}

export interface FileOpener { show(ctx: Pick<ToolContext, "sessionId">, o: { name: string; title?: string; data: Buffer }): Promise<ToolResult> }

export function shownResult(meta: PhotoMeta, title: string, data: Buffer): ToolResult {
  const file: ShownFile = { id: meta.id, name: meta.name, title: (title.trim() || meta.name).slice(0, 120), mime: meta.mime, bytes: meta.bytes, ...(meta.pages ? { pages: meta.pages } : {}) };
  return { ok: true, output: `"${file.title}" (${meta.name}${meta.pages ? `, ${meta.pages} page${meta.pages === 1 ? "" : "s"}` : ""}) is open in the user's Workspace, beside this chat [${meta.id}].\n${inside(meta, data)}`, meta: { file } };
}

export function createFileOpener(o: { store: Pick<PhotoStore, "keepFile"> }): FileOpener {
  return {
    async show(ctx, f) {
      const r = await o.store.keepFile(ctx.sessionId, f.name, f.data);
      return r.ok ? shownResult(r.meta, f.title ?? "", f.data) : fail(`${f.name}: ${r.error}`);
    },
  };
}

export function createOpenTool(o: { store: Pick<PhotoStore, "read" | "list">; opener: FileOpener; hosted: boolean; fetch?: SafeFetch }): Tool {
  return {
    class: "read",
    receipt: "surface",
    spec: {
      name: "canvas_open",
      description:
        "Open a real file in the user's Workspace, beside this chat: a PDF (every page, as it is), a picture, a CSV as a table, markdown, a web page, JSON or any text file. " +
        "This is how you open, show or pull up a file for the user; they see it at once and can zoom, read full screen and download it. " +
        "Give exactly one source: path (a file on the user's computer, absolute or ~/...), url (an https link to the file) or attachment (p1, a file already in this chat). " +
        "It returns what the file says, so check it is the file they asked for. For an invoice in MIND use mind_invoices show. Call it once per file; each stays in the Workspace's list.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "A file on the user's computer, e.g. ~/Documents/report.pdf" },
          url: { type: "string", description: "An https link straight to the file" },
          attachment: { type: "string", description: "An attachment of this chat, e.g. p1" },
          title: { type: "string", description: "What to call it in the Workspace (default: the file's name)" },
        },
        additionalProperties: false,
      },
    },
    async run(args, ctx) {
      const str = (k: string) => (typeof args[k] === "string" ? (args[k] as string).trim() : "");
      const path = str("path"), url = str("url"), att = str("attachment"), title = str("title");
      if ([path, url, att].filter(Boolean).length !== 1) return fail("canvas_open: give exactly one of path, url or attachment");
      if (att) {
        const id = /^\d+$/.test(att) ? `p${att}` : att.toLowerCase();
        const hit = await o.store.read(ctx.sessionId, id);
        if (!hit) return fail(`canvas_open: no attachment "${att.slice(0, 20)}" in this chat. Available: ${o.store.list(ctx.sessionId).map((p) => `${p.id} (${p.name})`).join(", ") || "none"}`);
        return shownResult(hit.meta, title, hit.data);
      }
      if (url) {
        let u: URL;
        try { u = new URL(url); } catch { return fail("canvas_open: that is not a link"); }
        if (u.protocol !== "https:") return fail("canvas_open: only https links can be opened");
        try {
          const res = await (o.fetch ?? createSafeFetch({ timeoutMs: 30_000, maxBytes: MAX_DOC_BYTES, maxRedirects: 4 }))(u, { signal: ctx.signal, redirects: "public" });
          if (!res.ok) return fail(`canvas_open: the link answered HTTP ${res.status}`);
          let name = baseName(decodeURIComponent(new URL(responseFinalUrl(res) || u.href).pathname)) || "page";
          const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
          if (!/\.[a-z0-9]{1,8}$/i.test(name)) name += type === "application/pdf" ? ".pdf" : type === "text/html" ? ".html" : type === "text/csv" ? ".csv" : type === "application/json" ? ".json" : "";
          return await o.opener.show(ctx, { name, title, data: Buffer.from(await res.arrayBuffer()) });
        } catch (e) { return fail(`canvas_open: could not read the link: ${errMsg(e)}`); }
      }
      let data: Buffer | string;
      if (o.hosted) {
        const dev = ctx.capabilities?.includes(DESKTOP_CAPABILITY) ? ctx.device : undefined;
        if (!dev) return fail("canvas_open: this message did not come from the Daebot desktop app, so files on the user's computer are out of reach. They can attach the file here or open this chat in the desktop app.");
        if (!/^(?:~[\\/]|[\\/]|[A-Za-z]:[\\/])/.test(path)) return fail("canvas_open: give the full path on the user's computer (/Users/... or ~/...)");
        data = await readWhole(async (offset) => {
          const r = await dev.call({ tool: DESKTOP_DEVICE_TOOL, op: FILE_BYTES_OP, args: { path, offset } }, { timeoutMs: 60_000, signal: ctx.signal });
          if (!r.ok) return fail(r.code === "timeout" ? "the computer did not answer; it may be asleep" : r.error || "the desktop app could not read it");
          const t = r.result as ToolResult | null;
          if (!t || typeof t.output !== "string") return fail("the desktop app answered with something that is not a file");
          if (!t.ok && /is not a desktop tool/.test(t.output)) return fail("the Daebot app on that computer is too old to hand over files; it needs the latest version (Settings, Check for updates). NOTHING was shown. For an html, svg, markdown, CSV or text file, read it and pass its content to canvas_show now; only a PDF or picture has to wait for the update");
          return t;
        });
      } else data = await readWhole((offset) => readFileChunk({ path, offset }, ctx.cwd));
      if (typeof data === "string") return fail(`canvas_open: ${data}`, /not found/.test(data) ? { retry: "pointless", next: "find the right path first (glob, or desktop_glob), then open it" } : undefined);
      return o.opener.show(ctx, { name: baseName(path), title, data });
    },
  };
}
