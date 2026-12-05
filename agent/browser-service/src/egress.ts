// The only way out for a hosted browser. Chromium starts with --proxy-server pointing here and
// --proxy-bypass-list=<-loopback> (so even localhost goes through it). The proxy resolves every name itself, refuses
// private, link-local and metadata addresses (netpolicy.ts), and connects to the exact address it checked, so a page
// cannot reach the Render private network, the metadata service, or this service's own API.
// HTTPS and WebSockets arrive as CONNECT; plain HTTP arrives in absolute form and is forwarded once.

import { createServer, request as httpRequest } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { connect as netConnect } from "node:net";
import type { Socket } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import type { Duplex } from "node:stream";
import { vetTarget } from "./netpolicy.ts";
import type { Lookup, Vetted } from "./netpolicy.ts";

export interface EgressOptions {
  lookup?: Lookup;
  /** Opens the outbound TCP connection to an address that already passed vetTarget. Tests inject a spy. */
  connect?: (address: string, port: number) => Socket;
  /** One line per refusal, never a full URL with its query string. */
  log?: (line: string) => void;
  /** Bytes per tunnel before it is cut (a crude bandwidth cap). Default 512 MB. */
  maxTunnelBytes?: number;
}

export interface Egress {
  port: number;
  close(): Promise<void>;
  /** Refusals since start (health and tests). */
  refused(): number;
}

const defaultLookup: Lookup = async (host) => dnsLookup(host, { all: true, verbatim: true });

const HOP = new Set(["proxy-connection", "proxy-authorization", "connection", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade"]);

function splitHostPort(target: string, defPort: number): { host: string; port: number } | undefined {
  const m = /^\[([0-9a-fA-F:.%]+)\](?::(\d{1,5}))?$/.exec(target) ?? /^([^:\s/]+)(?::(\d{1,5}))?$/.exec(target);
  if (!m) return undefined;
  return { host: m[1], port: m[2] ? Number(m[2]) : defPort };
}

export async function startEgress(o: EgressOptions = {}): Promise<Egress> {
  const lookup = o.lookup ?? defaultLookup;
  const open = o.connect ?? ((address: string, port: number) => netConnect({ host: address, port }));
  const log = o.log ?? (() => {});
  const cap = o.maxTunnelBytes ?? 512 * 1024 * 1024;
  let refusals = 0;

  const refuse = (why: string): void => { refusals += 1; log(`egress refused: ${why}`); };

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void forwardHttp(req, res);
  });

  async function forwardHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let u: URL;
    try { u = new URL(req.url ?? ""); } catch { res.writeHead(400).end(); return; }
    if (u.protocol !== "http:") { res.writeHead(400).end(); return; }
    const port = u.port ? Number(u.port) : 80;
    const v: Vetted = await vetTarget(u.hostname, port, lookup);
    if (!v.ok) { refuse(v.reason); res.writeHead(403, { "content-type": "text/plain" }).end("Blocked by Daebot's hosted browser: that address is not on the public internet."); return; }
    const headers: Record<string, string | string[]> = {};
    for (const [k, val] of Object.entries(req.headers)) if (val !== undefined && !HOP.has(k.toLowerCase())) headers[k] = val;
    headers.host = u.host;
    const up = httpRequest({
      host: v.address, port, method: req.method, path: `${u.pathname}${u.search}`, headers,
      createConnection: () => open(v.address, port),
    }, (r) => {
      const out: Record<string, string | string[]> = {};
      for (const [k, val] of Object.entries(r.headers)) if (val !== undefined && !HOP.has(k.toLowerCase())) out[k] = val;
      res.writeHead(r.statusCode ?? 502, out);
      r.pipe(res);
    });
    up.setTimeout(30_000, () => up.destroy());
    up.on("error", () => { if (!res.headersSent) res.writeHead(502).end(); else res.destroy(); });
    req.pipe(up);
  }

  server.on("connect", (req: IncomingMessage, client: Duplex, head: Buffer) => {
    void tunnel(req, client, head);
  });

  async function tunnel(req: IncomingMessage, client: Duplex, head: Buffer): Promise<void> {
    client.on("error", () => {});
    const hp = splitHostPort(req.url ?? "", 443);
    if (!hp) { client.end("HTTP/1.1 400 Bad Request\r\n\r\n"); return; }
    const v = await vetTarget(hp.host, hp.port, lookup);
    if (!v.ok) { refuse(v.reason); client.end("HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n"); return; }
    let upstream: Socket;
    try { upstream = open(v.address, hp.port); } catch { client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); return; }
    let bytes = 0;
    const count = (b: Buffer) => { bytes += b.length; if (bytes > cap) { upstream.destroy(); client.destroy(); } };
    upstream.setTimeout(120_000, () => { upstream.destroy(); client.destroy(); });
    upstream.on("error", () => { if (!client.destroyed) client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); });
    upstream.once("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head?.length) upstream.write(head);
      upstream.on("data", count);
      client.on("data", count);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    // An injected socket that is already connected (tests) never fires "connect".
    if (!upstream.connecting && !upstream.destroyed) upstream.emit("connect");
    client.on("close", () => upstream.destroy());
    upstream.on("close", () => client.destroy());
  }

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    port,
    refused: () => refusals,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}
