// daebot-browser: isolated hosted browsers for daebot.live, one per signed-in user.
// A Render private service: no public URL. Only the Daebot gateway calls it, over the private network, with
// Authorization: Bearer BROWSER_SERVICE_TOKEN. Users never reach it directly; their frames and clicks go through the
// gateway's signed-in routes.
//
//   GET    /health                       no auth: { ok, sessions, max, rssMb, ... }
//   GET    /v1/s/:key/state              snapshot
//   POST   /v1/s/:key/call   {op, args}  { ok, result, state } — the gateway's browser tool and pane controls
//   POST   /v1/s/:key/input  {kind, ...} { ok, state } — the person's own clicks and keys (take-over)
//   GET    /v1/s/:key/stream             SSE: event state | frame (JPEG base64 screencast of the active tab)
//   DELETE /v1/s/:key                    end the session now (profile wiped)

import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { timingSafeEqual, createHash } from "node:crypto";
import { startEgress } from "./egress.ts";
import { BusyError, Pool, UserError, limitsFromEnv } from "./pool.ts";
import { validKey } from "./policy.ts";

const MAX_BODY = 256 * 1024;

function tokenOk(header: string | undefined, token: string): boolean {
  const m = /^Bearer (.+)$/.exec(header ?? "");
  if (!m) return false;
  const a = createHash("sha256").update(m[1]).digest();
  const b = createHash("sha256").update(token).digest();
  return timingSafeEqual(a, b);
}

function send(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new UserError("body too large");
    chunks.push(c as Buffer);
  }
  if (!size) return {};
  const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

export async function main(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const token = (env.BROWSER_SERVICE_TOKEN ?? "").trim();
  if (token.length < 24) { process.stderr.write("BROWSER_SERVICE_TOKEN (at least 24 characters) is required. Refusing to start.\n"); process.exit(1); }
  const egress = await startEgress({ log: (l) => process.stdout.write(`${l}\n`) });
  const pool = new Pool({ proxyPort: egress.port, limits: limitsFromEnv(env) });

  const server = createServer((req, res) => { void handle(req, res); });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://x");
    const method = req.method ?? "GET";
    if (url.pathname === "/health") { send(res, 200, { ok: true, ...pool.health(), egressRefused: egress.refused() }); return; }
    if (!tokenOk(req.headers.authorization, token)) { send(res, 401, { error: "unauthorized" }); return; }
    const m = /^\/v1\/s\/([^/]+)(?:\/(state|call|input|stream))?$/.exec(url.pathname);
    if (!m || !validKey(m[1])) { send(res, 404, { error: "not found" }); return; }
    const key = m[1];
    const what = m[2] ?? "";
    try {
      if (what === "" && method === "DELETE") { send(res, 200, { ok: await pool.end(key, "You closed the hosted browser. Its tabs and sign-ins were wiped.") }); return; }
      if (what === "state" && method === "GET") { send(res, 200, pool.snapshot(key)); return; }
      if (what === "call" && method === "POST") {
        const b = await readJson(req);
        const op = typeof b.op === "string" ? b.op : "";
        const args = b.args && typeof b.args === "object" ? b.args as Record<string, unknown> : {};
        const result = await pool.call(key, op, args);
        send(res, 200, { ok: true, result, state: pool.snapshot(key) });
        return;
      }
      if (what === "input" && method === "POST") {
        await pool.input(key, await readJson(req));
        send(res, 200, { ok: true, state: pool.snapshot(key) });
        return;
      }
      if (what === "stream" && method === "GET") {
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
        res.write(": open\n\n");
        const unsub = pool.subscribe(key, (ev) => {
          if (res.writableEnded || res.destroyed) return;
          // Frames are dropped while the socket is backed up, so a slow phone never makes the service buffer video.
          if (ev.type === "frame" && res.writableLength > 2 * 1024 * 1024) return;
          res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev.data)}\n\n`);
        });
        const hb = setInterval(() => { if (!res.writableEnded) res.write(": ping\n\n"); }, 15_000);
        req.on("close", () => { clearInterval(hb); unsub(); });
        return;
      }
      send(res, 405, { error: "method not allowed" });
    } catch (e) {
      if (e instanceof BusyError) { send(res, 503, { ok: false, error: e.message, busy: true }); return; }
      const msg = String((e as Error)?.message ?? e).split("\n")[0].slice(0, 300);
      send(res, e instanceof UserError || e instanceof SyntaxError ? 400 : 500, { ok: false, error: msg, state: pool.snapshot(key) });
    }
  }

  const port = Number(env.PORT) || 10000;
  // A private service listens on every interface (Render's private network). Embedded in the gateway (agent/src/browser/embedded.ts) it is loopback only.
  const bind = (env.BROWSER_BIND ?? "").trim() || "0.0.0.0";
  server.listen(port, bind, () => process.stdout.write(`daebot-browser listening on ${port} (max ${pool.limits.maxSessions} sessions, idle ${pool.limits.idleMs / 60_000} min, max ${pool.limits.maxSessionMs / 60_000} min, ${pool.limits.maxRssMb} MB each)\n`));
  const stop = () => { void pool.closeAll().finally(() => { void egress.close(); server.close(); process.exit(0); }); setTimeout(() => process.exit(0), 8000).unref(); };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

if (import.meta.url === `file://${process.argv[1]}`) void main();
