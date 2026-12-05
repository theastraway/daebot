// One isolated Chromium per user. Each session is its own browser process (launchServer, so we know its pid and can
// measure and kill it) with a fresh temporary profile that Playwright deletes when the session ends, plus an
// incognito context inside it. Nothing is shared between users: no profile, no cookies, no process.
//
// Limits (env, see limitsFromEnv): sessions per instance, idle timeout, maximum session minutes, memory per session
// (the process tree's RSS, read from /proc on Linux), tabs per session. All traffic goes through the egress proxy.

import { chromium } from "playwright-core";
import type { Browser, BrowserContext, BrowserServer, CDPSession, Page } from "playwright-core";
import { readdirSync, readFileSync } from "node:fs";
import { keyAllowed, navigationAllowed, cdpAllowed } from "./policy.ts";
import { cgroupFreeMb } from "./mem.ts";
export { cgroupFreeMb };

export interface Limits {
  maxSessions: number;
  idleMs: number;
  maxSessionMs: number;
  maxRssMb: number;
  maxTabs: number;
  viewport: { width: number; height: number };
  /** Chromium renderer processes per session, and each renderer's JS heap (MB). Small when embedded in the gateway. */
  rendererLimit: number;
  jsHeapMb: number;
  /** A new session needs at least this much free memory in the container (cgroup), so a browser never pushes it into OOM. 0 = no check. */
  minFreeMb: number;
}

const num = (v: string | undefined, d: number, min: number, max: number): number => {
  const n = Number(v);
  return v !== undefined && v.trim() !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
};

export function limitsFromEnv(env: NodeJS.ProcessEnv = process.env): Limits {
  return {
    maxSessions: num(env.BROWSER_MAX_SESSIONS, 3, 1, 50),
    idleMs: num(env.BROWSER_IDLE_MINUTES, 10, 1, 120) * 60_000,
    maxSessionMs: num(env.BROWSER_MAX_SESSION_MINUTES, 60, 5, 600) * 60_000,
    maxRssMb: num(env.BROWSER_MAX_RSS_MB, 700, 200, 8000),
    maxTabs: num(env.BROWSER_MAX_TABS, 4, 1, 12),
    viewport: { width: num(env.BROWSER_VIEWPORT_W, 1280, 360, 1920), height: num(env.BROWSER_VIEWPORT_H, 800, 480, 1200) },
    rendererLimit: num(env.BROWSER_RENDERER_LIMIT, 4, 1, 16),
    jsHeapMb: num(env.BROWSER_JS_HEAP_MB, 384, 64, 4096),
    minFreeMb: num(env.BROWSER_MIN_FREE_MB, 0, 0, 16000),
  };
}

export interface TabState { id: string; url: string; title: string; active: boolean; control: "agent" | "user" }
export interface Notice { kind: "refusal" | "approval" | "info"; text: string }
export interface Snapshot {
  remote: true;
  connected: true;
  started: boolean;
  partition: string;
  gatewayOrigin: string;
  pane: { open: boolean; width: number };
  tabs: TabState[];
  notice: Notice | null;
  viewport: { width: number; height: number };
  startedAt?: number;
  idleEndsAt?: number;
  endsAt?: number;
}
export interface Frame { tab: string; data: string; w: number; h: number }
export type Listener = (ev: { type: "state"; data: Snapshot } | { type: "frame"; data: Frame }) => void;

interface Tab { id: string; page: Page; cdp: CDPSession; control: "agent" | "user" }

interface Session {
  key: string;
  server: BrowserServer;
  browser: Browser;
  context: BrowserContext;
  tabs: Map<string, Tab>;
  byPage: Map<Page, Tab>;
  active: string | null;
  seq: number;
  startedAt: number;
  lastUsed: number;
  listeners: Set<Listener>;
  cast: { tab: string; cdp: CDPSession; stop: () => void } | null;
  lastFrame: Frame | null;
  notice: Notice | null;
  closing: boolean;
}

export class BusyError extends Error {}
export class UserError extends Error {}

const CHROME_ARGS = (proxyPort: number, l: Pick<Limits, "rendererLimit" | "jsHeapMb">): string[] => [
  `--proxy-server=http://127.0.0.1:${proxyPort}`,
  "--proxy-bypass-list=<-loopback>",
  "--disable-quic",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--disable-dev-shm-usage",
  "--disable-extensions",
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-sync",
  "--disable-default-apps",
  "--dns-prefetch-disable",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-gpu",
  "--mute-audio",
  `--renderer-process-limit=${l.rendererLimit}`,
  `--js-flags=--max-old-space-size=${l.jsHeapMb}`,
  "--disable-features=DnsOverHttps,InterestFeedContentSuggestions,MediaRouter,OptimizationHints",
];

/** RSS of a process and all its descendants, in MB (Linux /proc). 0 where /proc is not available. */
export function treeRssMb(rootPid: number | undefined, procDir = "/proc"): number {
  if (!rootPid) return 0;
  let entries: string[];
  try { entries = readdirSync(procDir); } catch { return 0; }
  const parent = new Map<number, number>();
  const rss = new Map<number, number>();
  for (const e of entries) {
    if (!/^\d+$/.test(e)) continue;
    try {
      const stat = readFileSync(`${procDir}/${e}/stat`, "utf8");
      const close = stat.lastIndexOf(")");
      const fields = stat.slice(close + 2).split(" ");
      parent.set(Number(e), Number(fields[1]));
      rss.set(Number(e), Number(fields[21]) * 4096);
    } catch { /* the process exited */ }
  }
  let total = 0;
  const stack = [rootPid];
  const seen = new Set<number>();
  while (stack.length) {
    const p = stack.pop()!;
    if (seen.has(p)) continue;
    seen.add(p);
    total += rss.get(p) ?? 0;
    for (const [c, pp] of parent) if (pp === p) stack.push(c);
  }
  return Math.round(total / (1024 * 1024));
}

export class Pool {
  readonly limits: Limits;
  private sessions = new Map<string, Session>();
  private starting = new Map<string, Promise<Session>>();
  private ended = new Map<string, { reason: string; at: number }>();
  private timer: NodeJS.Timeout;
  private proxyPort: number;
  private log: (l: string) => void;
  private freeMb: () => number | undefined;
  private stats = { started: 0, ended: 0, busy: 0, sessionMs: 0 };

  constructor(o: { proxyPort: number; limits?: Limits; log?: (l: string) => void; freeMb?: () => number | undefined }) {
    this.proxyPort = o.proxyPort;
    this.freeMb = o.freeMb ?? (() => cgroupFreeMb());
    this.limits = o.limits ?? limitsFromEnv();
    this.log = o.log ?? ((l) => process.stdout.write(`${l}\n`));
    this.timer = setInterval(() => { void this.reap(); }, 15_000);
    this.timer.unref?.();
  }

  health(): Record<string, unknown> {
    let rss = 0;
    const per: number[] = [];
    for (const s of this.sessions.values()) { const r = treeRssMb(s.server.process()?.pid); per.push(r); rss += r; }
    return { sessions: this.sessions.size, max: this.limits.maxSessions, rssMb: rss, freeMb: this.freeMb() ?? null, perSessionRssMb: per, ...this.stats, sessionHours: +(this.stats.sessionMs / 3_600_000).toFixed(3) };
  }

  snapshot(key: string): Snapshot {
    const s = this.sessions.get(key);
    const base = { remote: true as const, connected: true as const, partition: "hosted", gatewayOrigin: "", pane: { open: false, width: 0 }, viewport: this.limits.viewport };
    if (!s) {
      const e = this.ended.get(key);
      return { ...base, started: false, tabs: [], notice: e && Date.now() - e.at < 10 * 60_000 ? { kind: "info", text: e.reason } : null };
    }
    const tabs: TabState[] = [...s.tabs.values()].map((t) => {
      let url = "", title = "";
      try { url = t.page.url(); } catch { /* closed */ }
      title = (t as Tab & { title?: string }).title ?? "";
      return { id: t.id, url: url.slice(0, 2000), title: title.slice(0, 200), active: t.id === s.active, control: t.control };
    });
    return {
      ...base, started: true, tabs, notice: s.notice,
      startedAt: s.startedAt, idleEndsAt: s.lastUsed + this.limits.idleMs, endsAt: s.startedAt + this.limits.maxSessionMs,
    };
  }

  subscribe(key: string, fn: Listener): () => void {
    let s = this.sessions.get(key);
    // A viewer may arrive before the first tab opens: it is attached when the session starts.
    const attach = () => { s = this.sessions.get(key); if (s) { s.listeners.add(fn); void this.ensureCast(s); if (s.lastFrame) fn({ type: "frame", data: s.lastFrame }); } };
    if (s) attach();
    else this.waiting.set(fn, { key, attach });
    fn({ type: "state", data: this.snapshot(key) });
    return () => {
      this.waiting.delete(fn);
      const cur = this.sessions.get(key);
      if (cur) { cur.listeners.delete(fn); if (!cur.listeners.size) this.stopCast(cur); }
    };
  }
  private waiting = new Map<Listener, { key: string; attach: () => void }>();

  private emit(s: Session): void {
    const snap = this.snapshot(s.key);
    for (const fn of [...s.listeners]) { try { fn({ type: "state", data: snap }); } catch { /* a dead viewer */ } }
  }

  private async session(key: string, create: boolean): Promise<Session | undefined> {
    const s = this.sessions.get(key);
    if (s) { s.lastUsed = Date.now(); return s; }
    if (!create) return undefined;
    const pend = this.starting.get(key);
    if (pend) return pend;
    if (this.sessions.size + this.starting.size >= this.limits.maxSessions) {
      this.stats.busy += 1;
      throw new BusyError("Every hosted browser is in use right now. Try again in a few minutes.");
    }
    if (this.limits.minFreeMb > 0) {
      const free = this.freeMb();
      if (free !== undefined && free < this.limits.minFreeMb) {
        this.stats.busy += 1;
        throw new BusyError("The hosted browser is at capacity right now. Try again in a few minutes, or use the browser in the Daebot desktop app.");
      }
    }
    const p = this.start(key).finally(() => this.starting.delete(key));
    this.starting.set(key, p);
    return p;
  }

  private async start(key: string): Promise<Session> {
    const server = await chromium.launchServer({ headless: true, args: CHROME_ARGS(this.proxyPort, this.limits), chromiumSandbox: false, handleSIGINT: false, handleSIGTERM: false });
    let browser: Browser;
    let context: BrowserContext;
    try {
      browser = await chromium.connect(server.wsEndpoint());
      context = await browser.newContext({
        viewport: this.limits.viewport, deviceScaleFactor: 1, acceptDownloads: false, serviceWorkers: "block",
        permissions: [], locale: "en-US", bypassCSP: false, javaScriptEnabled: true,
      });
    } catch (e) { await server.close().catch(() => {}); throw e; }
    const now = Date.now();
    const s: Session = {
      key, server, browser, context, tabs: new Map(), byPage: new Map(), active: null, seq: 0,
      startedAt: now, lastUsed: now, listeners: new Set(), cast: null, lastFrame: null, notice: null, closing: false,
    };
    // Pop-ups and target=_blank links become tabs, up to the limit.
    context.on("page", (page) => { void this.adopt(s, page); });
    browser.on("disconnected", () => { void this.end(key, "The hosted browser stopped.", true); });
    this.sessions.set(key, s);
    this.ended.delete(key);
    this.stats.started += 1;
    this.log(`session start ${key.slice(0, 8)} (${this.sessions.size}/${this.limits.maxSessions})`);
    for (const [fn, w] of [...this.waiting]) if (w.key === key) { this.waiting.delete(fn); w.attach(); }
    return s;
  }

  /** newPage() also fires the context's "page" event: both paths share one adoption per page. */
  private adopting = new WeakMap<Page, Promise<Tab | undefined>>();
  private adopt(s: Session, page: Page): Promise<Tab | undefined> {
    const had = s.byPage.get(page);
    if (had) return Promise.resolve(had);
    let p = this.adopting.get(page);
    if (!p) { p = this.adoptOnce(s, page); this.adopting.set(page, p); }
    return p;
  }

  private async adoptOnce(s: Session, page: Page): Promise<Tab | undefined> {
    if (s.tabs.size >= this.limits.maxTabs) { await page.close().catch(() => {}); s.notice = { kind: "info", text: `Tab limit (${this.limits.maxTabs}) reached; a pop-up was closed.` }; this.emit(s); return undefined; }
    const cdp = await s.context.newCDPSession(page);
    const tab: Tab & { title?: string } = { id: `t${++s.seq}`, page, cdp, control: "agent" };
    s.tabs.set(tab.id, tab);
    s.byPage.set(page, tab);
    s.active = tab.id;
    page.on("dialog", (d) => { void d.dismiss().catch(() => {}); });
    page.on("download", (d) => { void d.cancel().catch(() => {}); });
    page.on("framenavigated", (f) => {
      if (f !== page.mainFrame()) return;
      const url = f.url();
      if (!navigationAllowed(url).ok && url !== "about:blank") {
        void page.goto("about:blank").catch(() => {});
        s.notice = { kind: "refusal", text: "That page tried to open a local or internal address. It was blocked." };
      }
      void page.title().then((t) => { tab.title = t; this.emit(s); }).catch(() => {});
      this.emit(s);
    });
    page.on("close", () => {
      s.tabs.delete(tab.id);
      s.byPage.delete(page);
      if (s.active === tab.id) s.active = [...s.tabs.keys()].pop() ?? null;
      if (s.cast?.tab === tab.id) { this.stopCast(s); void this.ensureCast(s); }
      this.emit(s);
    });
    if (s.listeners.size) { this.stopCast(s); void this.ensureCast(s); }
    this.emit(s);
    return tab;
  }

  private tab(s: Session, id: unknown): Tab {
    const t = (typeof id === "string" && s.tabs.get(id)) || (s.active ? s.tabs.get(s.active) : undefined);
    if (!t) throw new UserError("no tab is open. Use open with a url first.");
    return t;
  }

  private async ensureCast(s: Session): Promise<void> {
    if (s.cast || !s.listeners.size || !s.active) return;
    const t = s.tabs.get(s.active);
    if (!t) return;
    const onFrame = (ev: { data: string; sessionId: number; metadata: { deviceWidth?: number; deviceHeight?: number } }) => {
      void t.cdp.send("Page.screencastFrameAck", { sessionId: ev.sessionId }).catch(() => {});
      const frame: Frame = { tab: t.id, data: ev.data, w: Math.round(ev.metadata.deviceWidth ?? this.limits.viewport.width), h: Math.round(ev.metadata.deviceHeight ?? this.limits.viewport.height) };
      s.lastFrame = frame;
      for (const fn of [...s.listeners]) { try { fn({ type: "frame", data: frame }); } catch { /* a dead viewer */ } }
    };
    t.cdp.on("Page.screencastFrame", onFrame);
    s.cast = { tab: t.id, cdp: t.cdp, stop: () => { t.cdp.off("Page.screencastFrame", onFrame); void t.cdp.send("Page.stopScreencast").catch(() => {}); } };
    try {
      await t.cdp.send("Page.startScreencast", { format: "jpeg", quality: 55, maxWidth: this.limits.viewport.width, maxHeight: this.limits.viewport.height, everyNthFrame: 1 });
    } catch { this.stopCast(s); }
  }

  private stopCast(s: Session): void {
    if (!s.cast) return;
    const c = s.cast;
    s.cast = null;
    c.stop();
  }

  private switchTo(s: Session, id: string): void {
    if (s.active === id) return;
    s.active = id;
    if (s.cast) { this.stopCast(s); void this.ensureCast(s); }
  }

  /** The gateway's browser tool and pane controls. Same ops as the desktop bridge (agent/src/browser/bridge.ts). */
  async call(key: string, op: string, args: Record<string, unknown>): Promise<unknown> {
    if (op === "open") {
      const url = String(args.url ?? "");
      const nav = navigationAllowed(url);
      if (!nav.ok) throw new UserError(nav.reason);
      const s = (await this.session(key, true))!;
      if (s.tabs.size >= this.limits.maxTabs) throw new UserError(`tab limit reached (${this.limits.maxTabs}). Close a tab first.`);
      const page = await s.context.newPage();
      const t = await this.adopt(s, page);
      if (!t) throw new UserError("could not open a tab");
      this.switchTo(s, t.id);
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25_000 }).catch((e) => { s.notice = { kind: "info", text: `The page did not finish loading: ${String(e?.message ?? e).split("\n")[0].slice(0, 160)}` }; });
      this.emit(s);
      return { tabId: t.id, url: page.url(), title: await page.title().catch(() => "") };
    }
    const s = await this.session(key, false);
    if (!s) {
      if (op === "setControl" || op === "pane") return { ok: true };
      throw new UserError("no tab is open. Use open with a url first.");
    }
    s.notice = null;
    if (op === "navigate") {
      const t = this.tab(s, args.tabId);
      this.switchTo(s, t.id);
      const to = String(args.to ?? "");
      const opts = { waitUntil: "domcontentloaded" as const, timeout: 25_000 };
      if (to === "url") {
        const nav = navigationAllowed(args.url);
        if (!nav.ok) throw new UserError(nav.reason);
        await t.page.goto(String(args.url), opts).catch(() => {});
      } else if (to === "back") await t.page.goBack(opts).catch(() => {});
      else if (to === "forward") await t.page.goForward(opts).catch(() => {});
      else if (to === "reload") await t.page.reload(opts).catch(() => {});
      else throw new UserError("navigate needs to: url, back, forward or reload");
      this.emit(s);
      return { url: t.page.url(), title: await t.page.title().catch(() => "") };
    }
    if (op === "close") {
      const t = this.tab(s, args.tabId);
      await t.page.close().catch(() => {});
      if (!s.tabs.size) await this.end(key, "The browser closed after its last tab.");
      return { ok: true };
    }
    if (op === "setControl") {
      const control = args.control === "user" ? "user" : "agent";
      for (const t of s.tabs.values()) if (!args.tabId || t.id === args.tabId) t.control = control;
      this.emit(s);
      return { ok: true };
    }
    if (op === "pane") return { ok: true };
    if (op === "activate") { const t = this.tab(s, args.tabId); this.switchTo(s, t.id); await t.page.bringToFront().catch(() => {}); this.emit(s); return { ok: true }; }
    if (op === "cdp") {
      const t = this.tab(s, args.tabId);
      const chk = cdpAllowed(args.method, args.params);
      if (!chk.ok) throw new UserError(chk.reason);
      const params = (args.params && typeof args.params === "object" ? args.params : {}) as Record<string, unknown>;
      return await (t.cdp.send as (m: string, p: Record<string, unknown>) => Promise<unknown>)(String(args.method), params);
    }
    throw new UserError(`unknown op ${op.slice(0, 40)}`);
  }

  /** The person's own clicks and keys from the Workspace Browser tab. Any input hands that tab to the person. */
  async input(key: string, body: Record<string, unknown>): Promise<void> {
    const kind = String(body.kind ?? "");
    if (kind === "open") { await this.call(key, "open", { url: body.url }); const s = this.sessions.get(key); const t = s?.active ? s.tabs.get(s.active) : undefined; if (t) t.control = "user"; if (s) this.emit(s); return; }
    const s = await this.session(key, false);
    if (!s) throw new UserError("no tab is open");
    const t = this.tab(s, body.tab);
    this.switchTo(s, t.id);
    if (t.control !== "user") { t.control = "user"; this.emit(s); }
    const vw = this.limits.viewport;
    const x = Math.min(vw.width, Math.max(0, Number(body.x) || 0));
    const y = Math.min(vw.height, Math.max(0, Number(body.y) || 0));
    if (kind === "click") await t.page.mouse.click(x, y);
    else if (kind === "scroll") { await t.page.mouse.move(x, y); await t.page.mouse.wheel(Math.max(-3000, Math.min(3000, Number(body.dx) || 0)), Math.max(-3000, Math.min(3000, Number(body.dy) || 0))); }
    else if (kind === "key") { if (!keyAllowed(body.key)) throw new UserError("key not allowed"); await t.page.keyboard.press(body.key === "Space" ? " " : String(body.key)); }
    else if (kind === "text") { const text = String(body.text ?? ""); if (!text || text.length > 2000) throw new UserError("text must be 1 to 2000 characters"); await t.page.keyboard.insertText(text); }
    else if (kind === "back" || kind === "forward" || kind === "reload") await this.call(key, "navigate", { tabId: t.id, to: kind });
    else if (kind === "navigate") await this.call(key, "navigate", { tabId: t.id, to: "url", url: body.url });
    else if (kind === "tab") { /* switching is done above */ this.emit(s); }
    else throw new UserError("unknown input");
  }

  async end(key: string, reason: string, already = false): Promise<boolean> {
    const s = this.sessions.get(key);
    if (!s || s.closing) return false;
    s.closing = true;
    this.stopCast(s);
    this.sessions.delete(key);
    this.ended.set(key, { reason, at: Date.now() });
    if (this.ended.size > 500) this.ended.delete(this.ended.keys().next().value as string);
    const snap = this.snapshot(key);
    for (const fn of [...s.listeners]) { try { fn({ type: "state", data: snap }); } catch { /* gone */ } }
    s.listeners.clear();
    if (!already) await s.context.close().catch(() => {});
    await s.browser.close().catch(() => {});
    // server.close() kills Chromium and deletes its temporary profile directory.
    await s.server.close().catch(() => {});
    try { s.server.process()?.kill("SIGKILL"); } catch { /* gone */ }
    this.stats.ended += 1;
    this.stats.sessionMs += Date.now() - s.startedAt;
    this.log(`session end ${key.slice(0, 8)}: ${reason}`);
    return true;
  }

  async reap(now = Date.now()): Promise<void> {
    for (const s of [...this.sessions.values()]) {
      // Someone watching the Browser tab keeps it open (up to the session limit below).
      if (s.listeners.size) s.lastUsed = now;
      if (now - s.lastUsed > this.limits.idleMs) { await this.end(s.key, `The hosted browser closed after ${Math.round(this.limits.idleMs / 60_000)} idle minutes. Its tabs and sign-ins were wiped.`); continue; }
      if (now - s.startedAt > this.limits.maxSessionMs) { await this.end(s.key, `The hosted browser reached its ${Math.round(this.limits.maxSessionMs / 60_000)} minute limit and closed. Its tabs and sign-ins were wiped.`); continue; }
      const rss = treeRssMb(s.server.process()?.pid);
      if (rss > this.limits.maxRssMb) await this.end(s.key, `The hosted browser used more than ${this.limits.maxRssMb} MB and was closed. Its tabs and sign-ins were wiped.`);
    }
  }

  async closeAll(): Promise<void> {
    clearInterval(this.timer);
    for (const k of [...this.sessions.keys()]) await this.end(k, "The service restarted.");
  }
}
