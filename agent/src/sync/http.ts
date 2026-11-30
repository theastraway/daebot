// Tiny JSON client for the device-to-daebot.live channel (session sync + remote bots). Header-authenticated with the user's own MIND key.
// POST bodies to the routes in envelopeRoute() travel in the wire envelope (src/sync/envelope.ts) so the host's edge firewall cannot block them for
// the shell commands and paths an agent chat legitimately contains.
import { ENVELOPE_ENC, WIRE_HEADER, encodeEnvelope, envelopeRoute } from "./envelope.ts";

export class SyncHttpError extends Error {
  status: number;
  /** The answer was not JSON from our server (an HTML page from the edge firewall or a proxy): the request never reached daebot.live's code. */
  edge: boolean;
  constructor(status: number, message: string, edge = false) { super(message); this.status = status; this.edge = edge; }
}

/** A short, readable reason for a failed answer: the server's own `error` when it sent JSON, else what the edge page says (never raw HTML). */
export function describeFailure(status: number, text: string, host: string, verb = "request"): { message: string; edge: boolean } {
  try { const j = JSON.parse(text); if (typeof j?.error === "string") return { message: j.error, edge: false }; if (j && typeof j === "object") return { message: `HTTP ${status}`, edge: false }; } catch { /* not JSON */ }
  const t = text.trim();
  if (!t) return { message: `HTTP ${status}`, edge: false };
  if (/^<(!doctype|html|head|body)/i.test(t) || /<\/(html|body|title)>/i.test(t)) {
    const title = (t.match(/<title[^>]*>([^<]{0,120})<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
    const what = status === 403 || /blocked|denied|forbidden/i.test(title) ? "blocked" : "refused";
    return { message: `${host} edge ${what} the ${verb} (HTTP ${status}${title ? " " + title : ""})`, edge: true };
  }
  return { message: `HTTP ${status}: ${t.replace(/\s+/g, " ").slice(0, 120)}`, edge: true };
}

export interface SyncHttpOptions { baseUrl: string; key: string; fetchImpl?: typeof fetch; timeoutMs?: number }

export class SyncHttp {
  private base: string;
  private key: string;
  private f: typeof fetch;
  private timeoutMs: number;
  constructor(o: SyncHttpOptions) {
    this.base = o.baseUrl.replace(/\/+$/, "");
    this.key = o.key;
    this.f = o.fetchImpl ?? fetch;
    this.timeoutMs = o.timeoutMs ?? 20_000;
  }
  get url(): string { return this.base; }
  /** The server said it decodes the envelope (the WIRE_HEADER on any answer). Until then bodies go plain: an older gateway would read an envelope as
   *  a body with no fields. daebot.live sends the header on every /api/sync answer, and a round always starts with a GET. */
  private envelopeOk = false;
  private note(res: Response): void { if (!this.envelopeOk && res.headers?.get?.(WIRE_HEADER) === ENVELOPE_ENC) this.envelopeOk = true; }

  /** The body to send: enveloped on the routes the server decodes (unless the envelope would be much larger, e.g. already-compressed photo data). */
  private wire(path: string, body: unknown): { text: string; enveloped: boolean } {
    const plain = JSON.stringify(body);
    if (!this.envelopeOk || !envelopeRoute(path)) return { text: plain, enveloped: false };
    const env = JSON.stringify(encodeEnvelope(body));
    return env.length <= plain.length * 1.1 + 1024 ? { text: env, enveloped: true } : { text: plain, enveloped: false };
  }

  private get host(): string { try { return new URL(this.base).host; } catch { return "the server"; } }

  private failure(status: number, text: string, method: string): SyncHttpError {
    const d = describeFailure(status, text, this.host, method === "POST" ? "push" : "request");
    return new SyncHttpError(status, d.message, d.edge);
  }

  async json<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown, timeoutMs?: number, signal?: AbortSignal): Promise<T> {
    const w = body !== undefined && method === "POST" ? this.wire(path, body) : body !== undefined ? { text: JSON.stringify(body), enveloped: false } : undefined;
    const send = (text: string | undefined) => this.f(this.base + path, {
      method,
      headers: { "x-mind-key": this.key, accept: "application/json", ...(text !== undefined ? { "content-type": "application/json" } : {}) },
      ...(text !== undefined ? { body: text } : {}),
      signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs ?? this.timeoutMs), signal]) : AbortSignal.timeout(timeoutMs ?? this.timeoutMs),
    });
    const res = await send(w?.text);
    this.note(res);
    const text = await res.text();
    if (!res.ok) throw this.failure(res.status, text, method);
    try { return JSON.parse(text) as T; } catch { throw new SyncHttpError(502, "bad JSON from the server"); }
  }

  /** POST that answers with a server-sent-event stream (one JSON object per `data:` line). Resolves when the stream ends; no overall timeout (a turn can run long), only `signal`. */
  async sse(path: string, body: unknown, onData: (obj: unknown) => void, signal?: AbortSignal): Promise<void> {
    const w = this.wire(path, body);
    const send = (text: string) => this.f(this.base + path, { method: "POST", headers: { "x-mind-key": this.key, accept: "text/event-stream", "content-type": "application/json" }, body: text, ...(signal ? { signal } : {}) });
    const res = await send(w.text);
    this.note(res);
    if (!res.ok) throw this.failure(res.status, await res.text().catch(() => ""), "POST");
    const reader = res.body?.getReader();
    if (!reader) return;
    const dec = new TextDecoder();
    let buf = "";
    const flushBlock = (block: string): void => {
      const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
      if (!data) return;
      try { onData(JSON.parse(data)); } catch { /* a malformed frame is skipped */ }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (value) buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n\n")) !== -1) { flushBlock(buf.slice(0, i)); buf = buf.slice(i + 2); }
      if (done) break;
    }
    if (buf.trim()) flushBlock(buf);
  }
}
