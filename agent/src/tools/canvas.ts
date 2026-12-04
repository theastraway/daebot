// canvas_show: Daebot builds something and SHOWS it, on the Workspace canvas next to the chat (web/canvas.js), the way an artifact does:
// a page, a mockup, a chart, a dashboard, a one-pager, a diagram, a styled document. The content travels in the tool call itself (it is
// in the session's history, so the canvas comes back on reload and on every device); the browser asks the gateway for a one-time view
// ticket (gateway/canvas.ts) and shows the page in a sandboxed frame with its own strict policy. Nothing is sent anywhere, nothing is
// published: it is shown to the user only, which is why the tool is class read.
import type { Tool, ToolResult } from "../types.ts";
import { done, failed } from "./contract.ts";

/** Largest canvas body the tool accepts (it is stored in the session's history). */
export const MAX_CANVAS_CHARS = 120_000;
export const CANVAS_KINDS = ["html", "markdown", "svg"] as const;
export type CanvasKind = (typeof CANVAS_KINDS)[number];

export interface CanvasDoc { title: string; kind: CanvasKind; content: string; id: string }

/** Validates and normalises a canvas_show call. Returns an error string for the model when the call is unusable. */
export function canvasFromArgs(args: Record<string, unknown>): CanvasDoc | string {
  const title = String(args.title ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 120);
  const kind = String(args.kind ?? "html").toLowerCase() as CanvasKind;
  const content = typeof args.content === "string" ? args.content : "";
  const id = String(args.id ?? "").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  if (!title) return "give the canvas a short title";
  if (!CANVAS_KINDS.includes(kind)) return `kind must be ${CANVAS_KINDS.join(", ")}`;
  if (!content.trim()) return "content is empty";
  if (content.length > MAX_CANVAS_CHARS) return `content is ${content.length} characters; the canvas takes at most ${MAX_CANVAS_CHARS}. Trim it or split it into two canvases.`;
  if (kind === "svg" && !/<svg[\s>]/i.test(content)) return "kind svg needs an <svg> element";
  return { title, kind, content, id: id || title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "canvas" };
}

export function createCanvasTool(): Tool {
  return {
    spec: {
      name: "canvas_show",
      description: [
        "Show the user something you built, on the canvas in their Workspace beside the chat (like an artifact): a web page or app mockup, a dashboard, a chart, a styled one-pager or report, a diagram, a table that is too wide for chat.",
        "kind html: a COMPLETE self-contained HTML document (inline <style> and <script>; images as data: or https URLs; it cannot call any API or load other scripts). Make it polished: real layout, good typography, responsive, light and dark friendly.",
        "kind markdown: a document. kind svg: one <svg> drawing.",
        "Use the same id again to update a canvas in place (a new version); a new id adds another canvas.",
        "Keep the chat reply short: say what you put on the canvas, do not paste the content into the chat too.",
      ].join(" "),
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short title shown on the canvas tab" },
          kind: { type: "string", enum: [...CANVAS_KINDS], description: "html (default), markdown or svg" },
          content: { type: "string", description: `The full document (at most ${MAX_CANVAS_CHARS} characters)` },
          id: { type: "string", description: "Optional stable id (letters, digits, dashes); reuse it to update the same canvas" },
        },
        required: ["title", "content"],
      },
    },
    class: "read",
    async run(args): Promise<ToolResult> {
      const c = canvasFromArgs(args);
      if (typeof c === "string") return failed(c);
      return done(`Shown on the canvas: "${c.title}" (${c.kind}, ${Math.round(c.content.length / 100) / 10}k characters, id ${c.id}). The user sees it in their Workspace now.`, { next: "tell the user in one line what is on the canvas; update it with the same id if they ask for changes" });
    },
  };
}
