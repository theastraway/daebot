// The Workspace Simulator tab: browse every simulator on the user's Mac, add the current Apple devices, start one and watch it live.
// It is global to the user's Mac, never to a chat: GET /simulator (the catalog), POST /simulator {action, ...}, and
// GET /simulator/stream?udid= (frames over SSE) / GET /simulator/frame?udid= (one JPEG).
// Local (Mac desktop, `daebot serve`): simctl on this Mac. Hosted (daebot.live): every action is a relay job for the user's own
// paired Mac (devices/simulator-hosted.ts); admins and the owner may fall back to the shared build host. Nobody else ever sees it.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { SimulatorService } from "../devices/simulator-service.ts";
import type { SimHost } from "../devices/simulator-hosted.ts";
import { MSG_HOST_OFFLINE } from "../devices/simulator-hosted.ts";
import { catalogFromList } from "../devices/simulator-catalog.ts";
import type { SimCatalog } from "../devices/simulator-catalog.ts";
import type { ToolResult } from "../types.ts";

export const TAB_PATHS = new Set(["/simulator", "/simulator/stream", "/simulator/frame"]);
export function isSimulatorTabPath(path: string): boolean { return TAB_PATHS.has(path); }

/** Where a web user without a paired Mac gets Daebot for Mac (the download page lists the current signed build). */
export const DAEBOT_MAC_DOWNLOAD = "/download";
export const MSG_TAB_NO_MAC = "The iOS Simulator runs on your Mac. Install Daebot for Mac and sign in with this MIND account; its simulators then show here and start from this tab.";

/** What the tab may ask for. Erase is local only (irreversible; never sent over the relay). */
export const TAB_ACTIONS = new Set(["boot", "shutdown", "erase", "create", "home", "rotate", "appearance", "openurl", "install", "open_app", "screenshot"]);

const SSE_HEADERS: Record<string, string> = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-store, no-transform",
  connection: "keep-alive",
  "x-accel-buffering": "no",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};
const UDID_RE = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

function writeEvent(res: ServerResponse, event: string, body: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(body)}\n\n`);
}

const str = (v: unknown, max = 2000): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);

/** The tool arguments for one tab action, from the request body. Only the fields that action uses. */
export function tabArgs(body: Record<string, unknown>): { action: string; args: Record<string, unknown> } | { error: string } {
  const action = str(body.action, 40) ?? "";
  if (!TAB_ACTIONS.has(action)) return { error: "unknown simulator action" };
  const args: Record<string, unknown> = {};
  if (action === "create") {
    args.type = str(body.type, 200) ?? "";
    args.runtime = str(body.runtime, 200) ?? "";
    return { action, args };
  }
  const udid = str(body.udid, 60);
  if (!udid || !UDID_RE.test(udid)) return { error: "pick a simulator first" };
  args.udid = udid;
  if (action === "appearance") { const m = str(body.mode, 10); if (m === "light" || m === "dark") args.mode = m; }
  if (action === "openurl") { const u = str(body.url); if (!u) return { error: "enter a URL to open" }; args.url = u; }
  if (action === "install") { const a = str(body.app, 1000); if (!a) return { error: "enter the path of a .app on your Mac" }; args.app = a; }
  return { action, args };
}

function plain(r: ToolResult): string {
  // A relayed result is quoted as untrusted text; the tab only needs the sentence.
  let t = String(r.output ?? "");
  if (/^\[[^\n]*UNTRUSTED[^\n]*\]\n/.test(t)) t = t.slice(t.indexOf("\n") + 1).replace(/^> ?/gm, "");
  // The tab names devices by name; a udid in parentheses is noise there.
  return t.replace(/\s*\(?[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\)?/g, "").replace(/,\s*\./g, ".").replace(/\s+/g, " ").trim().slice(0, 400);
}

// ---------------------------------------------------------------- local (this Mac)

export interface LocalTabCtx {
  viewer: boolean;
  service: SimulatorService;
  /** Where an install path is resolved from (the user's home). */
  cwd: string;
  sendJson(res: ServerResponse, status: number, body: unknown): void;
  readJson(req: IncomingMessage): Promise<Record<string, unknown>>;
  /** Milliseconds between frames. Default 250. */
  frameMs?: number;
}

export async function localCatalog(service: SimulatorService): Promise<SimCatalog> {
  if (service.catalog) return service.catalog();
  // The shots fixture has no catalog: its device list stands in.
  const st = await service.status();
  if (!st.available) return { available: false, note: st.note, runtimes: [], devices: [], lineup: [], iosRuntime: false, idb: false, source: "list" };
  return { ...catalogFromList(st.devices.map((d) => ({ udid: d.udid, state: d.state, name: d.name, runtime: d.runtime }))), note: st.note };
}

export async function simulatorTabApi(req: IncomingMessage, res: ServerResponse, path: string, query: URLSearchParams, method: string, ctx: LocalTabCtx): Promise<boolean> {
  if (!isSimulatorTabPath(path)) return false;
  if (ctx.viewer) { ctx.sendJson(res, 403, { error: "forbidden", message: "The iOS Simulator is only visible to its owner." }); return true; }
  if (path === "/simulator") {
    if (method === "GET") {
      const cat = await localCatalog(ctx.service);
      const st = await ctx.service.status().catch(() => undefined);
      ctx.sendJson(res, 200, { ...cat, hosted: false, recording: !!st?.recording, ...(st?.fixture ? { fixture: true } : {}) });
      return true;
    }
    if (method !== "POST") { ctx.sendJson(res, 405, { error: "method not allowed" }); return true; }
    const parsed = tabArgs(await ctx.readJson(req));
    if ("error" in parsed) { ctx.sendJson(res, 400, { error: parsed.error }); return true; }
    const r = parsed.action === "boot" || parsed.action === "shutdown"
      ? await (parsed.action === "boot" ? ctx.service.boot(parsed.args) : ctx.service.shutdown(parsed.args)).then((x): ToolResult => (x.ok ? { ok: true, output: x.output } : { ok: false, output: x.error }))
      : await ctx.service.run({ action: parsed.action, ...parsed.args }, { cwd: ctx.cwd });
    if (!r.ok) { ctx.sendJson(res, 409, { error: plain(r) }); return true; }
    const cat = await localCatalog(ctx.service);
    ctx.sendJson(res, 200, { ok: true, message: plain(r), ...(typeof r.meta?.udid === "string" ? { udid: r.meta.udid } : {}), ...(r.images?.[0] ? { image: r.images[0] } : {}), catalog: { ...cat, hosted: false } });
    return true;
  }
  if (method !== "GET") { ctx.sendJson(res, 405, { error: "method not allowed" }); return true; }
  const udid = query.get("udid") ?? "";
  if (!UDID_RE.test(udid)) { ctx.sendJson(res, 400, { error: "udid required" }); return true; }
  if (path === "/simulator/frame") {
    const shot = await ctx.service.screenshot({ udid });
    if (!shot.ok) { ctx.sendJson(res, 409, { error: shot.error }); return true; }
    res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(shot.jpeg);
    return true;
  }
  // stream: one device's screen, a frame as fast as simctl takes it (with a floor), until the tab closes or the device stops.
  const frameMs = Math.min(5000, Math.max(100, ctx.frameMs ?? 250));
  res.writeHead(200, SSE_HEADERS);
  let closed = false;
  res.on("close", () => { closed = true; });
  let misses = 0;
  while (!closed && !res.writableEnded && !res.destroyed) {
    const shot = await ctx.service.screenshot({ udid });
    if (closed) break;
    if (shot.ok) { misses = 0; writeEvent(res, "frame", { udid, image: shot.jpeg.toString("base64") }); }
    else {
      writeEvent(res, "state", { udid, error: shot.error.slice(0, 300) });
      if (++misses >= 3) break;
      await new Promise((r) => setTimeout(r, 1500));
    }
    await new Promise((r) => setTimeout(r, frameMs));
  }
  if (!res.writableEnded) res.end();
  return true;
}

// ---------------------------------------------------------------- hosted (daebot.live)

export interface HostedTabCtx {
  viewer: boolean;
  host(): SimHost | undefined;
  catalog(): Promise<SimCatalog | { error: string }>;
  run(action: string, args: Record<string, unknown>): Promise<ToolResult>;
  sendJson(res: ServerResponse, status: number, body: unknown): void;
  readJson(req: IncomingMessage): Promise<Record<string, unknown>>;
  /** Pause between relayed screenshots. Default 1000. */
  frameMs?: number;
}

/** What the tab shows on the web. The shared build host is named only as "the shared Mac build host" (admins only reach it). */
export async function hostedTabState(ctx: HostedTabCtx): Promise<Record<string, unknown>> {
  const host = ctx.host();
  const base = { hosted: true, runtimes: [], devices: [], lineup: [], iosRuntime: false, idb: false, source: "catalog" };
  if (!host) return { ...base, available: false, noMac: true, note: MSG_TAB_NO_MAC, download: DAEBOT_MAC_DOWNLOAD };
  const where = host.shared ? "the shared Mac build host" : `your Mac "${host.mac.name}"`;
  if (!host.mac.online) return { ...base, available: false, offline: true, where, note: host.shared ? "The shared Mac build host is offline right now." : MSG_HOST_OFFLINE(host.mac.name) };
  const cat = await ctx.catalog();
  if ("error" in cat) return { ...base, available: false, where, note: cat.error };
  return { ...cat, hosted: true, where, shared: host.shared };
}

export async function hostedSimulatorTabApi(req: IncomingMessage, res: ServerResponse, path: string, query: URLSearchParams, method: string, ctx: HostedTabCtx): Promise<boolean> {
  if (!isSimulatorTabPath(path)) return false;
  if (ctx.viewer) { ctx.sendJson(res, 403, { error: "forbidden", message: "The iOS Simulator is only visible to its owner." }); return true; }
  if (path === "/simulator") {
    if (method === "GET") { ctx.sendJson(res, 200, await hostedTabState(ctx)); return true; }
    if (method !== "POST") { ctx.sendJson(res, 405, { error: "method not allowed" }); return true; }
    const parsed = tabArgs(await ctx.readJson(req));
    if ("error" in parsed) { ctx.sendJson(res, 400, { error: parsed.error }); return true; }
    if (parsed.action === "erase") { ctx.sendJson(res, 409, { error: "Erasing a simulator deletes its data, so it is done in the Daebot Mac app, not from the web." }); return true; }
    if (!ctx.host()) { ctx.sendJson(res, 409, { error: MSG_TAB_NO_MAC }); return true; }
    const r = await ctx.run(parsed.action, parsed.args);
    if (!r.ok) { ctx.sendJson(res, 409, { error: plain(r) }); return true; }
    ctx.sendJson(res, 200, { ok: true, message: plain(r), ...(r.images?.[0] ? { image: r.images[0] } : {}), catalog: await hostedTabState(ctx) });
    return true;
  }
  if (method !== "GET") { ctx.sendJson(res, 405, { error: "method not allowed" }); return true; }
  const udid = query.get("udid") ?? "";
  if (!UDID_RE.test(udid)) { ctx.sendJson(res, 400, { error: "udid required" }); return true; }
  if (!ctx.host()) { ctx.sendJson(res, 409, { error: MSG_TAB_NO_MAC }); return true; }
  const shoot = async (): Promise<string | { error: string }> => {
    const r = await ctx.run("screenshot", { udid });
    const img = r.images?.[0];
    if (!r.ok || !img) return { error: plain(r) || "no picture" };
    return img.replace(/^data:image\/(jpeg|png);base64,/, "");
  };
  if (path === "/simulator/frame") {
    const shot = await shoot();
    if (typeof shot !== "string") { ctx.sendJson(res, 409, { error: shot.error }); return true; }
    res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(Buffer.from(shot, "base64"));
    return true;
  }
  // Over the relay each picture is one job on the user's Mac, so the web view refreshes about once a second.
  res.writeHead(200, SSE_HEADERS);
  let closed = false;
  res.on("close", () => { closed = true; });
  const ms = Math.min(10_000, Math.max(300, ctx.frameMs ?? 1000));
  let misses = 0;
  while (!closed && !res.writableEnded && !res.destroyed) {
    const shot = await shoot();
    if (closed) break;
    if (typeof shot === "string") { misses = 0; writeEvent(res, "frame", { udid, image: shot }); }
    else { writeEvent(res, "state", { udid, error: shot.error.slice(0, 300) }); if (++misses >= 3) break; }
    await new Promise((r) => setTimeout(r, ms));
  }
  if (!res.writableEnded) res.end();
  return true;
}
