// My news: the person's private daily news scroll, kept by MIND (MINDapp backend/routes/my_news_routes.py). Every call goes to MIND with
// the SIGNED-IN USER'S OWN key; MIND decides whether the feature is on ({ enabled: false } when it is not) and builds the news.
//   GET  /apps/news?peek=1         { enabled } only: whether to show the tab (MIND does not count it as an open)
//   GET  /apps/news?page=&topic=   { enabled, items, topics, from_setup, building, last_built_at, refresh_in_min, has_more }
//   POST /apps/news/refresh        look for news now (MIND allows it every 30 minutes)
//   POST /apps/news/topics         { topics: [...] } the person's own topics
//   POST /apps/news/dismiss        { id } hide one story
import type { Principal } from "../auth/users.ts";

export interface NewsAnswer { status: number; body: Record<string, unknown> }
export interface MyNewsOptions {
  /** MIND's developer API base (.../developer/v1); /my-news lives next to it. */
  baseUrl: string;
  keyFor: (p: Principal) => string | undefined;
  fetchImpl?: typeof fetch;
}

const OFF: NewsAnswer = { status: 200, body: { enabled: false } };
const FAILED: NewsAnswer = { status: 502, body: { error: "MIND could not be reached. Try again in a moment." } };

export class MyNews {
  private o: MyNewsOptions;
  private root: string;

  constructor(o: MyNewsOptions) {
    this.o = o;
    this.root = o.baseUrl.replace(/\/+$/, "").replace(/\/developer\/v1$/, "");
  }

  handles(path: string): boolean { return path === "/apps/news" || path.startsWith("/apps/news/"); }

  private async call(key: string, method: string, path: string, body?: unknown): Promise<NewsAnswer> {
    try {
      const r = await (this.o.fetchImpl ?? fetch)(`${this.root}${path}`, {
        method, headers: { "X-API-Key": key, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20_000),
      });
      const j = await r.json().catch(() => ({})) as Record<string, unknown>;
      if (r.ok) return { status: 200, body: j };
      const why = typeof j.detail === "string" ? j.detail : "That did not go through. Try again in a moment.";
      return { status: r.status >= 500 ? 502 : r.status, body: { error: why } };
    } catch { return FAILED; }
  }

  async handle(p: Principal, method: string, path: string, body: Record<string, unknown>, query?: URLSearchParams): Promise<NewsAnswer> {
    const key = this.o.keyFor(p);
    const read = method === "GET";
    if (!read && method !== "POST") return { status: 405, body: { error: "method not allowed" } };
    if (!key) return OFF; // not signed in with MIND: there is no news to show, and no tab
    if (path === "/apps/news" && read) {
      const q = new URLSearchParams();
      if (query?.get("peek")) return this.call(key, "GET", "/my-news?peek=true");
      const page = Number(query?.get("page") ?? "1");
      if (Number.isInteger(page) && page > 1) q.set("page", String(page));
      const topic = (query?.get("topic") ?? "").slice(0, 80);
      if (topic) q.set("topic", topic);
      return this.call(key, "GET", `/my-news${q.size ? `?${q}` : ""}`);
    }
    if (read) return { status: 405, body: { error: "method not allowed" } };
    if (path === "/apps/news/refresh") return this.call(key, "POST", "/my-news/refresh");
    if (path === "/apps/news/topics") {
      const topics = Array.isArray(body.topics) ? body.topics.filter((t): t is string => typeof t === "string").slice(0, 50) : [];
      return this.call(key, "PUT", "/my-news/topics", { topics });
    }
    if (path === "/apps/news/dismiss") {
      const id = typeof body.id === "string" ? body.id : "";
      if (!/^news_[a-f0-9]{24}$/.test(id)) return { status: 400, body: { error: "unknown story" } };
      return this.call(key, "POST", `/my-news/${id}/feedback`, { action: "dismiss" });
    }
    return { status: 404, body: { error: "not found" } };
  }
}
