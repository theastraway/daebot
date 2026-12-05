// The Workspace Browser tab on hosted Daebot (daebot.live): the signed-in user's own isolated browser in the
// daebot-browser private service. The user watches a live screencast, clicks, types and takes over; every request is
// the user's own signed-in session, and the service is only ever called by this gateway (src/browser/remote.ts).
//
//   GET  /sessions/:id/browser          state (plan-gated users get gated: "plan" and the reason)
//   GET  /sessions/:id/browser/stream   SSE: state + frame events (JPEG screencast of the active tab)
//   POST /sessions/:id/browser/control  { action: "take" | "give", tab? }
//   POST /sessions/:id/browser/input    { kind: click|scroll|key|text|open|navigate|back|forward|reload|tab, ... }
//   POST /sessions/:id/browser/pane     { open }: the person opened or closed the tab (Daebot opening a page opens it)
//   POST /sessions/:id/browser/end      closes the browser now; its profile is wiped
// A shared-thread guest is refused (403), as on the desktop.

import type { IncomingMessage, ServerResponse } from "node:http";
import type { RemoteBrowserHost, RemoteSnapshot } from "../browser/remote.ts";
import { BrowserServiceError } from "../browser/remote.ts";
import { navigationAllowed } from "../browser/policy.ts";

export type SessionAccess = "ok" | "forbidden" | "missing";

export interface HostedBrowserCtx {
  viewer: boolean;
  access(sessionId: string): SessionAccess;
  host: RemoteBrowserHost;
  /** A plan refusal (the hosted browser is a paid-plan feature), or undefined. */
  gate(): Promise<string | undefined>;
  sendJson(res: ServerResponse, status: number, body: unknown): void;
  readJson(req: IncomingMessage): Promise<Record<string, unknown>>;
}

const RE = /^\/sessions\/([^/]+)\/browser(?:\/(stream|control|input|pane|end))?$/;

const SSE_HEADERS: Record<string, string> = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-store, no-transform",
  connection: "keep-alive",
  "x-accel-buffering": "no",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

const INPUT_KINDS = new Set(["click", "scroll", "key", "text", "open", "navigate", "back", "forward", "reload", "tab"]);

/** Only the fields a kind needs, with bounds; the service checks again. */
export function cleanInput(b: Record<string, unknown>, gatewayOrigin: string): { ok: true; body: Record<string, unknown> } | { ok: false; error: string } {
  const kind = typeof b.kind === "string" ? b.kind : "";
  if (!INPUT_KINDS.has(kind)) return { ok: false, error: "unknown input" };
  const n = (v: unknown, lo: number, hi: number) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : 0; };
  const out: Record<string, unknown> = { kind };
  if (typeof b.tab === "string" && /^t\d{1,6}$/.test(b.tab)) out.tab = b.tab;
  if (kind === "click" || kind === "scroll") { out.x = n(b.x, 0, 4000); out.y = n(b.y, 0, 4000); }
  if (kind === "scroll") { out.dx = n(b.dx, -3000, 3000); out.dy = n(b.dy, -3000, 3000); }
  if (kind === "key") { if (typeof b.key !== "string" || b.key.length > 12) return { ok: false, error: "bad key" }; out.key = b.key; }
  if (kind === "text") { if (typeof b.text !== "string" || !b.text || b.text.length > 2000) return { ok: false, error: "text must be 1 to 2000 characters" }; out.text = b.text; }
  if (kind === "open" || kind === "navigate") {
    let url = typeof b.url === "string" ? b.url.trim() : "";
    if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
    const nav = navigationAllowed(url, gatewayOrigin);
    if (!nav.ok) return { ok: false, error: nav.reason ?? "That URL is not allowed." };
    out.url = url;
  }
  return { ok: true, body: out };
}

function gatedState(reason: string, host: RemoteBrowserHost): RemoteSnapshot {
  return { ...host.snapshot(), connected: false, tabs: [], gated: "plan", notice: { kind: "info", text: reason } };
}

/** true when the path belongs to the hosted browser and a response has been sent (or a stream is open). */
export async function hostedBrowserApi(req: IncomingMessage, res: ServerResponse, path: string, method: string, ctx: HostedBrowserCtx): Promise<boolean> {
  const m = RE.exec(path);
  if (!m) return false;
  let sessionId: string;
  try { sessionId = decodeURIComponent(m[1]); } catch { ctx.sendJson(res, 400, { error: "bad id" }); return true; }
  if (ctx.viewer || ctx.access(sessionId) === "forbidden") {
    ctx.sendJson(res, 403, { error: "forbidden", message: "The browser is only visible to the owner of this chat." });
    return true;
  }
  if (ctx.access(sessionId) === "missing") { ctx.sendJson(res, 404, { error: "no such session" }); return true; }
  const what = m[2] ?? "";
  const host = ctx.host;
  const gated = await ctx.gate();

  if (what === "") {
    if (method !== "GET") { ctx.sendJson(res, 405, { error: "method not allowed" }); return true; }
    if (gated) { ctx.sendJson(res, 200, gatedState(gated, host)); return true; }
    try { await host.refresh(); ctx.sendJson(res, 200, host.snapshot()); }
    catch { ctx.sendJson(res, 200, { ...host.snapshot(), connected: false, gated: "down", notice: { kind: "info", text: "The hosted browser service cannot be reached right now." } }); }
    return true;
  }
  if (what === "stream") {
    if (method !== "GET") { ctx.sendJson(res, 405, { error: "method not allowed" }); return true; }
    res.writeHead(200, SSE_HEADERS);
    res.write(": open\n\n");
    if (gated) { res.write(`event: state\ndata: ${JSON.stringify(gatedState(gated, host))}\n\n`); return true; }
    const ctl = new AbortController();
    res.on("close", () => ctl.abort());
    try {
      const up = await host.stream(ctl.signal);
      const reader = up.body!.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done || res.destroyed || res.writableEnded) break;
        // A phone on a slow link: skip a chunk rather than buffer video in this process.
        if (res.writableLength > 4 * 1024 * 1024) continue;
        res.write(value);
      }
    } catch { /* the viewer left or the service restarted */ }
    if (!res.writableEnded) res.end();
    ctl.abort();
    return true;
  }
  if (method !== "POST") { ctx.sendJson(res, 405, { error: "method not allowed" }); return true; }
  if (gated) { ctx.sendJson(res, 402, { error: gated, gated: "plan" }); return true; }
  const b = await ctx.readJson(req);
  try {
    if (what === "pane") { if (typeof b.open === "boolean") host.setPane(b.open); ctx.sendJson(res, 200, host.snapshot()); return true; }
    if (what === "end") { await host.end(); ctx.sendJson(res, 200, host.snapshot()); return true; }
    if (what === "control") {
      const action = b.action === "take" ? "user" : b.action === "give" ? "agent" : "";
      if (!action) { ctx.sendJson(res, 400, { error: "action must be take or give" }); return true; }
      const tab = typeof b.tab === "string" ? b.tab : "";
      await host.call("setControl", { tabId: tab, control: action }, 5000);
      ctx.sendJson(res, 200, host.snapshot());
      return true;
    }
    const clean = cleanInput(b, host.snapshot().gatewayOrigin);
    if (!clean.ok) { ctx.sendJson(res, 400, { error: clean.error }); return true; }
    ctx.sendJson(res, 200, await host.input(clean.body));
  } catch (e) {
    const status = e instanceof BrowserServiceError ? (e.status === 503 ? 503 : e.status >= 500 ? 502 : 400) : 500;
    ctx.sendJson(res, status, { error: String((e as Error)?.message ?? e).replace(/^browser:\s*/, "").slice(0, 300), state: host.snapshot() });
  }
  return true;
}
