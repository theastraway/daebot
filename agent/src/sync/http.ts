// Tiny JSON client for the device-to-daebot.live channel (session sync + remote bots). Header-authenticated with the user's own MIND key.
// POST bodies to the routes in envelopeRoute() travel in the wire envelope (src/sync/envelope.ts) so the host's edge firewall cannot block them for
// the shell commands and paths an agent chat legitimately contains.
import { ENVELOPE_ENC, WIRE_HEADER, encodeEnvelope, envelopeRoute } from "./envelope.ts";

import { ACCOUNT_HEADER, type FolderAccount } from "./account.ts";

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

export interface SyncHttpOptions { /** the account this device's data folder belongs to: a key of any other account is refused */ account?: FolderAccount; baseUrl: string; /** tried in order when baseUrl cannot be reached at all (DNS, TLS, refused); the first that answers sticks */ fallbackUrls?: string[]; key: string; fetchImpl?: typeof fetch; timeoutMs?: number; /** how long to wait out a daebot.live deploy (default 90 s) */ retryBudgetMs?: number; sleep?: (ms: number) => Promise<void> }

/** daebot.live keeps its data on a Render disk, so a deploy stops the old server before the new one is up: for 30-60 s Render's edge
 *  answers 502/503/504 with its own HTML page. Such a request never reached Daebot, so it is safe to send again, even a POST. */
export function isEdgeError(status: number, contentType: string | null): boolean {
  return (status === 502 || status === 503 || status === 504) && !/application\/json/i.test(contentType ?? "");
}
const edgeBackoff = (attempt: number): number => Math.min(500 * 2 ** attempt, 3000);

export class SyncHttp {
  private base: string;
  /** Every origin this client may use, primary first (baseUrl, then fallbackUrls). */
  private origins: string[];
  private key: string;
  private account?: FolderAccount;
  private f: typeof fetch;
  private timeoutMs: number;
  private retryBudgetMs: number;
  private sleep: (ms: number) => Promise<void>;
  constructor(o: SyncHttpOptions) {
    this.base = o.baseUrl.replace(/\/+$/, "");
    this.origins = [this.base, ...(o.fallbackUrls ?? []).map((u) => u.replace(/\/+$/, "")).filter((u) => u && u !== this.base)];
    this.key = o.key;
    this.account = o.account;
    this.f = o.fetchImpl ?? fetch;
    this.timeoutMs = o.timeoutMs ?? 20_000;
    this.retryBudgetMs = o.retryBudgetMs ?? 90_000;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }
  /** One request, sent again while daebot.live's edge says the server is restarting (see isEdgeError). */
  private async send(make: () => Promise<Response>, signal?: AbortSignal): Promise<Response> {
    const start = Date.now();
    for (let attempt = 0; ; attempt++) {
      const res = await this.reach(make, signal);
      if (!isEdgeError(res.status, res.headers.get("content-type")) || signal?.aborted || Date.now() - start + edgeBackoff(attempt) > this.retryBudgetMs) return res;
      await res.body?.cancel().catch(() => {});
      await this.sleep(edgeBackoff(attempt));
    }
  }
  /** make() once; when the host cannot be reached at all (a network error, not an HTTP answer), try the next origin in turn (wrapping
   *  around), each at most once per request. The one that answers stays current. A filtered network (daebot.live blocked by a router)
   *  then still syncs through the other host, and a short outage on one host never strands the client on the other for good. */
  private async reach(make: () => Promise<Response>, signal?: AbortSignal): Promise<Response> {
    for (let tried = 1; ; tried++) {
      try { return await make(); } catch (e) {
        const name = (e as Error)?.name;
        if (signal?.aborted || name === "TimeoutError" || name === "AbortError" || tried >= this.origins.length) throw e;
        this.base = this.origins[(this.origins.indexOf(this.base) + 1) % this.origins.length];
      }
    }
  }
  get url(): string { return this.base; }
  /** The server said it decodes the envelope (the WIRE_HEADER on any answer). Until then bodies go plain: an older gateway would read an envelope as
   *  a body with no fields. daebot.live sends the header on every /api/sync answer, and a round always starts with a GET. */
  private envelopeOk = false;
  private note(res: Response): void {
    if (this.account) { this.account.see(res.headers?.get?.(ACCOUNT_HEADER)); if (res.ok) this.account.asked = true; }
    if (!this.envelopeOk && res.headers?.get?.(WIRE_HEADER) === ENVELOPE_ENC) this.envelopeOk = true;
  }
  /** Before anything leaves this device: the key must be known to belong to this folder's account, so the first request is always one that carries no data. */
  private async mayTalk(method: string): Promise<void> {
    if (!this.account) return;
    this.account.assertOk();
    if (!this.account.asked && method !== "GET") await this.json("GET", `/api/sync/sessions?since=${Date.now()}&limit=1`);
  }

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
    await this.mayTalk(method);
    const w = body !== undefined && method === "POST" ? this.wire(path, body) : body !== undefined ? { text: JSON.stringify(body), enveloped: false } : undefined;
    const textBody = w?.text;
    const res = await this.send(() => this.f(this.base + path, {
      method,
      headers: { "x-mind-key": this.key, accept: "application/json", ...(textBody !== undefined ? { "content-type": "application/json" } : {}) },
      ...(textBody !== undefined ? { body: textBody } : {}),
      signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs ?? this.timeoutMs), signal]) : AbortSignal.timeout(timeoutMs ?? this.timeoutMs),
    }), signal);
    this.note(res);
    const text = await res.text();
    if (!res.ok) throw this.failure(res.status, text, method);
    try { return JSON.parse(text) as T; } catch { throw new SyncHttpError(502, "bad JSON from the server"); }
  }

  /** POST that answers with a server-sent-event stream (one JSON object per `data:` line). Resolves when the stream ends; no overall timeout (a turn can run long), only `signal`. */
  async sse(path: string, body: unknown, onData: (obj: unknown) => void, signal?: AbortSignal): Promise<void> {
    await this.mayTalk("POST");
    const w = this.wire(path, body);
    const res = await this.send(() => this.f(this.base + path, { method: "POST", headers: { "x-mind-key": this.key, accept: "text/event-stream", "content-type": "application/json" }, body: w.text, ...(signal ? { signal } : {}) }), signal);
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
