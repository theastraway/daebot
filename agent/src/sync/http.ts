// Tiny JSON client for the device-to-daebot.live channel (session sync + remote bots). Header-authenticated with the user's own MIND key.
export class SyncHttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export interface SyncHttpOptions { baseUrl: string; key: string; fetchImpl?: typeof fetch; timeoutMs?: number; /** how long to wait out a daebot.live deploy (default 90 s) */ retryBudgetMs?: number; sleep?: (ms: number) => Promise<void> }

/** daebot.live keeps its data on a Render disk, so a deploy stops the old server before the new one is up: for 30-60 s Render's edge
 *  answers 502/503/504 with its own HTML page. Such a request never reached Daebot, so it is safe to send again, even a POST. */
export function isEdgeError(status: number, contentType: string | null): boolean {
  return (status === 502 || status === 503 || status === 504) && !/application\/json/i.test(contentType ?? "");
}
const edgeBackoff = (attempt: number): number => Math.min(500 * 2 ** attempt, 3000);

export class SyncHttp {
  private base: string;
  private key: string;
  private f: typeof fetch;
  private timeoutMs: number;
  private retryBudgetMs: number;
  private sleep: (ms: number) => Promise<void>;
  constructor(o: SyncHttpOptions) {
    this.base = o.baseUrl.replace(/\/+$/, "");
    this.key = o.key;
    this.f = o.fetchImpl ?? fetch;
    this.timeoutMs = o.timeoutMs ?? 20_000;
    this.retryBudgetMs = o.retryBudgetMs ?? 90_000;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }
  /** One request, sent again while daebot.live's edge says the server is restarting (see isEdgeError). */
  private async send(make: () => Promise<Response>, signal?: AbortSignal): Promise<Response> {
    const start = Date.now();
    for (let attempt = 0; ; attempt++) {
      const res = await make();
      if (!isEdgeError(res.status, res.headers.get("content-type")) || signal?.aborted || Date.now() - start + edgeBackoff(attempt) > this.retryBudgetMs) return res;
      await res.body?.cancel().catch(() => {});
      await this.sleep(edgeBackoff(attempt));
    }
  }
  get url(): string { return this.base; }
  async json<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown, timeoutMs?: number, signal?: AbortSignal): Promise<T> {
    const res = await this.send(() => this.f(this.base + path, {
      method,
      headers: { "x-mind-key": this.key, accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs ?? this.timeoutMs), signal]) : AbortSignal.timeout(timeoutMs ?? this.timeoutMs),
    }), signal);
    const text = await res.text();
    if (!res.ok) {
      let msg = text.slice(0, 200);
      try { const j = JSON.parse(text); if (typeof j?.error === "string") msg = j.error; } catch { /* not JSON */ }
      throw new SyncHttpError(res.status, msg || `HTTP ${res.status}`);
    }
    try { return JSON.parse(text) as T; } catch { throw new SyncHttpError(502, "bad JSON from the server"); }
  }

  /** POST that answers with a server-sent-event stream (one JSON object per `data:` line). Resolves when the stream ends; no overall timeout (a turn can run long), only `signal`. */
  async sse(path: string, body: unknown, onData: (obj: unknown) => void, signal?: AbortSignal): Promise<void> {
    const res = await this.send(() => this.f(this.base + path, { method: "POST", headers: { "x-mind-key": this.key, accept: "text/event-stream", "content-type": "application/json" }, body: JSON.stringify(body), ...(signal ? { signal } : {}) }), signal);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let msg = text.slice(0, 200);
      try { const j = JSON.parse(text); if (typeof j?.error === "string") msg = j.error; } catch { /* not JSON */ }
      throw new SyncHttpError(res.status, msg || `HTTP ${res.status}`);
    }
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
