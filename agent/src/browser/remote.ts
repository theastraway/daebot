// The hosted browser, as the gateway sees it: an isolated Chromium for ONE user in the daebot-browser private
// service (agent/browser-service). Same BrowserHost contract as the desktop pane, so the same `browser` tool (no
// evaluate action, password and payment fields refused, page text untrusted, the danger gate and per-site cards)
// drives it. The service is reached over Render's private network with BROWSER_SERVICE_TOKEN; users never reach it.
//
// Config (hosted gateway only): DAEBOT_BROWSER_URL (e.g. http://daebot-browser:10000) and DAEBOT_BROWSER_TOKEN.
// Users are named to the service by an HMAC of their id, never by username.

import { createHmac } from "node:crypto";
import type { BrowserNotice, BrowserSnapshot, BrowserTabState } from "./bridge.ts";
import type { BrowserHost } from "./host.ts";
import { createLiveStore } from "./live.ts";
import type { LiveStore } from "./live.ts";

export interface RemoteBrowserConfig { url: string; token: string }

export function remoteBrowserConfig(env: NodeJS.ProcessEnv = process.env): RemoteBrowserConfig | undefined {
  const url = (env.DAEBOT_BROWSER_URL ?? "").trim().replace(/\/+$/, "");
  const token = (env.DAEBOT_BROWSER_TOKEN ?? "").trim();
  if (!url || token.length < 24) return undefined;
  if (!/^https?:\/\/[^/\s]+$/i.test(url)) return undefined;
  return { url, token };
}

export interface RemoteSnapshot extends BrowserSnapshot {
  remote: true;
  connected: boolean;
  started?: boolean;
  viewport?: { width: number; height: number };
  idleEndsAt?: number;
  endsAt?: number;
  /** Set by the gateway when the user may not use the hosted browser (plan), with the reason in notice. */
  gated?: "plan" | "busy" | "down";
}

export interface RemoteBrowserHost extends BrowserHost {
  readonly key: string;
  readonly live: LiveStore;
  snapshot(): RemoteSnapshot;
  refresh(): Promise<void>;
  /** The person's own click, key, text or scroll (take-over). */
  input(body: Record<string, unknown>): Promise<RemoteSnapshot>;
  /** Ends the session now; the service wipes its profile. */
  end(): Promise<void>;
  /** Whether the Workspace Browser tab should be open: Daebot opening a page opens it; the person closing it closes it. */
  setPane(open: boolean): void;
  /** The service's SSE stream (state + frame events) for the Workspace Browser tab. */
  stream(signal: AbortSignal): Promise<Response>;
}

export class BrowserServiceError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

export function userKey(userId: string, token: string): string {
  return createHmac("sha256", token).update(`daebot-browser:${userId}`).digest("base64url").slice(0, 32);
}

const EMPTY = (origin: string): RemoteSnapshot => ({
  remote: true, connected: true, started: false, partition: "hosted", gatewayOrigin: origin, pane: { open: false, width: 0 }, tabs: [], notice: null,
});

function cleanTabs(v: unknown): BrowserTabState[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((t) => {
    if (!t || typeof t !== "object") return [];
    const o = t as Record<string, unknown>;
    if (typeof o.id !== "string") return [];
    return [{ id: o.id.slice(0, 40), url: typeof o.url === "string" ? o.url.slice(0, 2000) : "", title: typeof o.title === "string" ? o.title.slice(0, 200) : "", active: o.active === true, control: o.control === "user" ? "user" as const : "agent" as const }];
  });
}

function cleanNotice(n: unknown): BrowserNotice | null {
  if (!n || typeof n !== "object") return null;
  const o = n as Record<string, unknown>;
  const kind = o.kind === "refusal" || o.kind === "approval" ? o.kind : "info";
  return typeof o.text === "string" && o.text ? { kind, text: o.text.slice(0, 400) } : null;
}

export function createRemoteBrowserHost(o: { cfg: RemoteBrowserConfig; userId: string; gatewayOrigin?: string; fetchImpl?: typeof fetch }): RemoteBrowserHost {
  const f = o.fetchImpl ?? fetch;
  const key = userKey(o.userId, o.cfg.token);
  const origin = o.gatewayOrigin ?? "";
  const live = createLiveStore();
  let snap: RemoteSnapshot = EMPTY(origin);
  let localNotice: BrowserNotice | null = null;
  let paneOpen = false;
  const base = `${o.cfg.url}/v1/s/${key}`;
  const headers = { authorization: `Bearer ${o.cfg.token}`, "content-type": "application/json" };

  const absorb = (raw: unknown): RemoteSnapshot => {
    if (!raw || typeof raw !== "object") return snap;
    const r = raw as Record<string, unknown>;
    snap = {
      remote: true, connected: true, started: r.started === true, partition: "hosted", gatewayOrigin: origin,
      pane: { open: paneOpen, width: 0 }, tabs: cleanTabs(r.tabs), notice: cleanNotice(r.notice) ?? localNotice,
      ...(r.viewport && typeof r.viewport === "object" ? { viewport: r.viewport as { width: number; height: number } } : {}),
      ...(typeof r.idleEndsAt === "number" ? { idleEndsAt: r.idleEndsAt } : {}),
      ...(typeof r.endsAt === "number" ? { endsAt: r.endsAt } : {}),
    };
    if (!snap.started) live.reset();
    return snap;
  };

  async function req(method: string, path: string, body?: unknown, timeoutMs = 30_000): Promise<Record<string, unknown>> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    t.unref?.();
    let res: Response;
    try {
      res = await f(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal });
    } catch (e) {
      throw new BrowserServiceError(ctl.signal.aborted ? "browser: the hosted browser did not answer in time" : "browser unavailable: the hosted browser service cannot be reached right now", 502);
    } finally { clearTimeout(t); }
    const out = await res.json().catch(() => ({})) as Record<string, unknown>;
    if (out.state) absorb(out.state);
    if (!res.ok || out.ok === false) {
      const msg = typeof out.error === "string" ? out.error : `HTTP ${res.status}`;
      throw new BrowserServiceError(res.status === 503 ? `browser: ${msg}` : msg.startsWith("browser") ? msg : `browser: ${msg}`, res.status);
    }
    return out;
  }

  return {
    key,
    live,
    connected: () => true,
    snapshot: () => snap,
    async refresh() { absorb(await req("GET", "/state", undefined, 8000)); },
    async call(op, args, timeoutMs) {
      if (op === "open") { paneOpen = true; snap = { ...snap, pane: { open: true, width: 0 } }; }
      const out = await req("POST", "/call", { op, args }, Math.max(5000, Math.min(60_000, (timeoutMs ?? 30_000) + 5000)));
      return out.result;
    },
    notice(n) {
      localNotice = n;
      snap = { ...snap, notice: n };
    },
    setPane(open) { paneOpen = open; snap = { ...snap, pane: { open, width: 0 } }; },
    async input(body) { await req("POST", "/input", body, 30_000); return snap; },
    async end() { await req("DELETE", "", undefined, 15_000).catch(() => undefined); live.reset(); snap = EMPTY(origin); },
    async stream(signal) {
      const res = await f(`${base}/stream`, { headers: { authorization: headers.authorization }, signal });
      if (!res.ok || !res.body) throw new BrowserServiceError("browser unavailable: the hosted browser stream did not open", res.status || 502);
      return res;
    },
  };
}

/** One host per user per process, shared by that user's runtime (the tool) and the gateway's pane routes. */
const hosts = new Map<string, RemoteBrowserHost>();

export function remoteBrowserFor(userId: string, o: { cfg: RemoteBrowserConfig; gatewayOrigin?: string; fetchImpl?: typeof fetch }): RemoteBrowserHost {
  let h = hosts.get(userId);
  if (!h) {
    h = createRemoteBrowserHost({ ...o, userId });
    hosts.set(userId, h);
    if (hosts.size > 5000) hosts.delete(hosts.keys().next().value as string);
  }
  return h;
}

export function resetRemoteBrowsers(): void { hosts.clear(); }

/** The user's hosted browser on this deployment, or undefined when DAEBOT_BROWSER_URL / DAEBOT_BROWSER_TOKEN are not set. */
export function hostedBrowserFor(userId: string, env: NodeJS.ProcessEnv = process.env, fetchImpl?: typeof fetch): RemoteBrowserHost | undefined {
  const cfg = remoteBrowserConfig(env);
  if (!cfg) return undefined;
  const first = (env.ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).find(Boolean) || (env.RENDER_EXTERNAL_HOSTNAME ?? "").trim();
  return remoteBrowserFor(userId, { cfg, gatewayOrigin: first ? `https://${first}` : "", fetchImpl });
}

export const HOSTED_BROWSER_DESCRIPTION =
  "Daebot's hosted browser: an isolated Chromium for this user on Daebot's servers, streamed live into the Workspace Browser tab where the user watches, clicks, types and can take over. " +
  "It reaches the public internet only (internal and private addresses are blocked). It closes after a few idle minutes or an hour of use, and everything in it (tabs, cookies, sign-ins) is wiped. Cookies, storage, and passwords never come back to you. " +
  "Prefer read (page text and element refs) over screenshot. Actions: tabs; open {url}; navigate {url} or {to: back|forward|reload}; read; screenshot; click {ref} or {x,y}; type {ref, text, submit?}; key {key}; scroll {ref?, direction, amount?}; wait {text|selector|ms, timeout?}; close {tab}. " +
  "Refs come from the latest read and are resolved for you. There is no action that evaluates JavaScript. Do not type into password or payment fields; ask the user to type those in the Browser tab. " +
  "A click that submits a form, pays, places an order, sends, posts, publishes, or deletes needs the user's go before it runs. If the result says the user has control, stop and wait for them to give the browser back.";

/** What the Browser tab says to a free-plan user. */
export const HOSTED_BROWSER_PLAN_USER = "The hosted browser comes with paid MIND plans. Upgrade under Settings, Usage, or use the browser in the Daebot desktop app, which is free.";

export const HOSTED_BROWSER_UNAVAILABLE = "browser unavailable: the hosted browser service cannot be reached right now. Try again in a minute.";

export const HOSTED_BROWSER_PLAN = "The hosted browser comes with paid MIND plans. The user is on the free plan: tell them they can upgrade (Settings, Usage) or use the browser in the Daebot desktop app, which is free.";
