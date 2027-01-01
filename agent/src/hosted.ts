// Hosted mode: the public deployment (Render, TLS terminated by the platform).
//
// Threat model: a public bot with shell and file tools lets a prompt injection read the server's env
// (MIND key, OpenRouter key). So hosted mode (1) removes every host-level tool, (2) requires a login,
// (3) pins the Host/Origin allowlist, (4) caps daily spend. Everything here is pure and env-driven so it
// can be unit tested without a network.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Tool } from "./types.ts";
import { envOf } from "./env-names.ts";
import { SESSION_HMAC_PREFIX_V1, SESSION_HMAC_PREFIX_V2 } from "./legacy-names.ts";

export const MIN_TOKEN_LEN = 24;
export const DEFAULT_DAILY_USD_CAP = 5;
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class HostedConfigError extends Error {}

export interface HostedOptions {
  /** The fixed login secret (GATEWAY_TOKEN). Never logged. */
  token: string;
  /** Lowercased hostnames (no port) the gateway answers to. */
  allowedHosts: string[];
  /** Max failed logins per IP per window. */
  loginMaxFails?: number;
  loginWindowMs?: number;
  /** Test hook: session lifetime. */
  sessionTtlMs?: number;
}

export function isHostedEnv(env: NodeJS.ProcessEnv = process.env, argv: string[] = []): boolean {
  return argv.includes("--hosted") || /^(1|true|yes|on)$/i.test((envOf(env, "HOSTED") ?? "").trim());
}

export function parseAllowedHosts(list: string | undefined, extra: (string | undefined)[] = []): string[] {
  const out = new Set<string>();
  for (const raw of [...(list ?? "").split(","), ...extra]) {
    const h = (raw ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
    if (h) out.add(h);
  }
  return [...out];
}

/** Reads and validates hosted settings. Throws HostedConfigError (message is safe to print; it never contains the token). */
export function loadHostedOptions(env: NodeJS.ProcessEnv = process.env): HostedOptions {
  const token = (env.GATEWAY_TOKEN ?? "").trim();
  if (!token) throw new HostedConfigError("hosted mode needs GATEWAY_TOKEN (the login secret, at least 24 characters). Refusing to start.");
  if (token.length < MIN_TOKEN_LEN) throw new HostedConfigError(`GATEWAY_TOKEN is too short (need at least ${MIN_TOKEN_LEN} characters). Refusing to start.`);
  // Render injects RENDER_EXTERNAL_HOSTNAME (the <service>.onrender.com name); it is always legitimate for this service.
  const allowedHosts = parseAllowedHosts(env.ALLOWED_HOSTS, [env.RENDER_EXTERNAL_HOSTNAME]);
  if (allowedHosts.length === 0) throw new HostedConfigError("hosted mode needs ALLOWED_HOSTS (comma list, e.g. daebot.live,www.daebot.live). Refusing to start.");
  return { token, allowedHosts };
}

export function hostedPort(env: NodeJS.ProcessEnv = process.env): number | undefined {
  const n = Number(env.PORT);
  return Number.isInteger(n) && n >= 0 && n < 65536 && (env.PORT ?? "").trim() !== "" ? n : undefined;
}

// ---------- tools ----------
// The ONLY tools a hosted session may offer or run (never bash, process or terminal, and never the local browser or simulator tools: no shell and no desktop pane run on the hosted server): web_fetch, gods_eye (EarthMind live world intel, public read-only API), web_search (ranked web results, billed to the user's own MIND credits), image_generate (an image saved as a chat photo, billed the same way), video_generate (a clip made on MIND with the user's own key and credits, played back through the session's own route), media_workflow (multi-step pipelines that run only through image_generate and video_generate, plus the owner's saved workflows file), workflow (the user's own automation workflows: DATA_DIR/workflows/<owner>.json, MIND calls with the user's own key, SSRF-guarded https; outward steps run only after the user's own approval click), decide (read-only decision advice), canvas_show (a page the model wrote, shown to the user only, in a sandboxed frame with no network: nothing runs on this host), advisor (one frontier-model call for a stuck point, billed like the chat), view_photo (reads the photos the user attached to this chat), apple_calendar (runs on the USER's device through the relay, never on this host), bot_talk, bot_manage (creates and configures the user's own bots), mcp_connect, task_board and task_decision (the user's task board and the OOC/EMR decision skill: they write only this chat and the user's own MIND), the mind_* family (incl. mind_tenants and the connected-app tools mind_apps, mind_mail, mind_calendar and mind_contacts: they call MIND with the signed-in user's own key and never touch this host), and tools of remote MCP servers
// the operator listed in DAEBOT_MCP_SERVERS (named `<server>__<tool>`; no host tool name contains "__").
// loop (agents/loop.ts, Craft mode) runs here in mode "write" only: draft helpers and a grader with this same list, no shell, no worktree.
// mode "build" is refused by hostedCallAllowed (the kernel's hosted gate) and by the loop tool itself (createLoopTool hosted:true).
// delegate (agents/delegate.ts) runs here too: its helpers get only the tools of the session that spawns them, which on hosted are already this list, and their spend lands in the turn's usage (so the daily caps count it).
// browser: the user's own isolated Chromium in the daebot-browser private service (browser/remote.ts), never a browser on this host; offered only when
// DAEBOT_BROWSER_URL is set (or DAEBOT_BROWSER=embedded starts it as a loopback child, browser/embedded.ts). simulator: routed to a Mac build host over the remote hub (devices/simulator-hosted.ts); nothing runs on this host.
// desktop_<tool>: the user's own computer through the Daebot desktop app attached to the turn (tools/desktop-relay.ts). Nothing runs on this host.
// send_email (mail/send-email.ts): sends through the signed-in user's own MIND mailbox (their key), their own Resend connection, or their own
// computer through the desktop relay. Nothing runs on this host.
const DESKTOP_RELAY = /^desktop_(bash|read_file|write_file|edit_file|glob|grep|process|screen|computer|app)$/;
export function hostedToolAllowed(name: string): boolean {
  // skill_load reads a bundled skill's text (tools/skill-load.ts): nothing runs on this host.
  if (name === "skill_load") return true;
  return DESKTOP_RELAY.test(name) || name === "browser" || name === "simulator" || name === "web_fetch" || name === "web_search" || name === "gods_eye" || name === "image_generate" || name === "video_generate" || name === "media_workflow" || name === "workflow" || name === "decide" || name === "advisor" || name === "delegate" || name === "loop" || name === "studio_counter" || name === "studio_pipeline" || name === "studio_build" || name === "studio_edit" || name === "view_photo" || name === "canvas_show" || name === "canvas_open" || name === "read_document" || name === "apple_calendar" || name === "bot_talk" || name === "start_voice_agent" || name === "bot_manage" || name === "bot_self" || name === "mcp_connect" || name === "task_board" || name === "astra_board" || name === "task_decision" || name === "mind_tenants" || name === "send_email" || /^mind_[a-z0-9_]+$/.test(name) || /^[a-z0-9][a-z0-9-]{0,30}__[A-Za-z0-9_-]+$/.test(name);
}

/** A hosted CALL (name and arguments): the name must be allowed, and a loop may only write (build mode needs a shell and a worktree). */
export function hostedCallAllowed(name: string, args: Record<string, unknown> | undefined): boolean {
  if (!hostedToolAllowed(name)) return false;
  if (name === "loop" && args && args.mode !== undefined && args.mode !== "write") return false;
  return true;
}

// browser and simulator pass the kernel's gate only as their hosted versions (runtime.ts hostedDeviceTools); the local builtins
// (a Chromium or simctl on this host) are never kept.
export function filterHostedTools(tools: Tool[]): Tool[] {
  return tools.filter((t) => hostedToolAllowed(t.spec.name) && t.spec.name !== "browser" && t.spec.name !== "simulator");
}

// ---------- daily cost cap ----------
export function parseDailyCap(v: string | undefined): number {
  const n = Number(v);
  return v !== undefined && v.trim() !== "" && Number.isFinite(n) && n > 0 ? n : DEFAULT_DAILY_USD_CAP;
}

export class DailyCostCap {
  readonly capUsd: number;
  /** Label used in the notice ("Daily cost cap", "Your daily cost cap"). */
  label = "Daily cost cap";
  private day = "";
  private spent = 0;
  private now: () => Date;
  constructor(capUsd: number, now: () => Date = () => new Date()) {
    this.capUsd = capUsd;
    this.now = now;
  }
  private roll(): void {
    const d = this.now().toISOString().slice(0, 10); // process day = UTC day
    if (d !== this.day) { this.day = d; this.spent = 0; }
  }
  add(usd: number): void {
    this.roll();
    if (Number.isFinite(usd) && usd > 0) this.spent += usd;
  }
  total(): number { this.roll(); return this.spent; }
  exceeded(): boolean { this.roll(); return this.spent >= this.capUsd; }
  notice(): string {
    return `${this.label} reached ($${this.spent.toFixed(2)} of $${this.capUsd.toFixed(2)}). New turns resume tomorrow (UTC) or when the cap is raised.`;
  }
}

// ---------- login rate limit ----------
export class LoginLimiter {
  private fails = new Map<string, number[]>();
  private all: number[] = [];
  private maxFails: number;
  private windowMs: number;
  private globalMax: number;
  constructor(o: { maxFails?: number; windowMs?: number; globalMax?: number } = {}) {
    this.maxFails = o.maxFails ?? 5;
    this.windowMs = o.windowMs ?? 10 * 60 * 1000;
    this.globalMax = o.globalMax ?? Math.max(this.maxFails * 8, 40);
  }
  private prune(now: number): void {
    const cut = now - this.windowMs;
    this.all = this.all.filter((t) => t > cut);
    for (const [k, v] of this.fails) {
      const kept = v.filter((t) => t > cut);
      if (kept.length) this.fails.set(k, kept); else this.fails.delete(k);
    }
  }
  /** Seconds until another attempt is allowed, or 0 when the caller may try. */
  retryAfter(ip: string, now = Date.now()): number {
    this.prune(now);
    const mine = this.fails.get(ip) ?? [];
    let until = 0;
    if (mine.length >= this.maxFails) until = mine[mine.length - this.maxFails] + this.windowMs;
    if (this.all.length >= this.globalMax) until = Math.max(until, this.all[this.all.length - this.globalMax] + this.windowMs);
    return until > now ? Math.ceil((until - now) / 1000) : 0;
  }
  fail(ip: string, now = Date.now()): void {
    this.prune(now);
    this.all.push(now);
    const v = this.fails.get(ip) ?? [];
    v.push(now);
    this.fails.set(ip, v);
  }
  success(ip: string): void { this.fails.delete(ip); }
}

// ---------- session cookie ----------
// Stateless and signed with GATEWAY_TOKEN; it never contains the login secret or any MIND credential.
//   owner (GATEWAY_TOKEN login):  "<expiryMs>.<hmac>"                 (legacy shape, kept as is)
//   signed-in MIND user:          "<userId>:<expiryMs>.<hmac>"        (user id only)
// Rotating GATEWAY_TOKEN signs everyone out.
function mac(token: string, expiry: string, uid?: string): string {
  return createHmac("sha256", token).update(uid ? `${SESSION_HMAC_PREFIX_V2}${uid}:${expiry}` : `${SESSION_HMAC_PREFIX_V1}${expiry}`).digest("base64url");
}

/** `actor` (only with a uid): this session is a MIND tenant the actor owns and switched into; the actor is signed into the cookie so it cannot be forged. */
export function issueSession(token: string, ttlMs = SESSION_TTL_MS, now = Date.now(), uid?: string, actor?: string): { value: string; maxAgeSec: number } {
  const expiry = String(now + ttlMs);
  const subject = uid && actor ? `${uid}@${actor}` : uid;
  const value = subject ? `${subject}:${expiry}.${mac(token, expiry, subject)}` : `${expiry}.${mac(token, expiry)}`;
  return { value, maxAgeSec: Math.floor(ttlMs / 1000) };
}

/** Verifies a session cookie. Returns the subject: "owner" for the access-code login, else the user id. */
export function parseSession(token: string, value: string | undefined, now = Date.now()): { uid: string; actor?: string } | undefined {
  if (!value) return undefined;
  const dot = value.indexOf(".");
  if (dot < 1) return undefined;
  const head = value.slice(0, dot);
  const colon = head.indexOf(":");
  const subject = colon === -1 ? undefined : head.slice(0, colon);
  const expiry = colon === -1 ? head : head.slice(colon + 1);
  const [uid, actor, extra] = subject === undefined ? [undefined, undefined, undefined] : subject.split("@");
  if (uid !== undefined && !/^u_[a-f0-9]{24}$/.test(uid)) return undefined;
  if (extra !== undefined || (actor !== undefined && !/^(owner|u_[a-f0-9]{24})$/.test(actor))) return undefined;
  if (!/^\d{10,16}$/.test(expiry) || Number(expiry) <= now) return undefined;
  const want = Buffer.from(mac(token, expiry, subject));
  const got = Buffer.from(value.slice(dot + 1));
  if (want.length !== got.length || !timingSafeEqual(want, got)) return undefined;
  return { uid: uid ?? "owner", ...(actor ? { actor } : {}) };
}

export function verifySession(token: string, value: string | undefined, now = Date.now()): boolean {
  return parseSession(token, value, now) !== undefined;
}
