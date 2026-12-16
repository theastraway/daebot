import { randomUUID } from "node:crypto";
import v8 from "node:v8";
import type { AgentEvent, AgentSession, DeviceBridge, MessageQuote, PhotoRef, Runtime, ModelTier } from "../types.ts";
import type { SessionPermMode } from "../permissions/store.ts";
import { noteActivity } from "./load.ts";

export class BusyError extends Error {}
export class NotFoundError extends Error {}
export class ForbiddenError extends Error {}

/** Owner key for sessions opened by the single-tenant paths (local gateway, in-process channels, the hosted owner login). */
export const LOCAL_OWNER = "owner";

export interface LiveSession {
  id: string;
  surface: string;
  title: string;
  session: AgentSession;
  busy: boolean;
  abort: AbortController | null;
  lastUsed: number;
  createdAt: number;
  turns: number; // user messages sent through this gateway process; 0 = prewarmed and untouched
  /** Principal id that opened it. Another principal can never list, open, send to, abort or close it. */
  owner: string;
  /** Bot id when this is a thread of a bot (and `peer`: the other end of a bot-to-bot DM thread). */
  bot?: string;
  peer?: string;
  /** Identity tier this session was opened with (undefined = the runtime's own). */
  identity?: string;
  /** A fresh random value per turn (the bot bus keys its per-user-message budget on it). */
  turnNonce: string;
}

export interface SessionRow { id: string; surface: string; title: string; updatedAt: number; live: boolean; busy: boolean; bot?: string; peer?: string; model?: string; permMode?: string; unread?: boolean; archived?: boolean; env?: import("../env.ts").EnvTag; pinnedAt?: number }

export const IDLE_MS = 6 * 60 * 60 * 1000;
export const EMPTY_IDLE_MS = 15 * 60 * 1000; // a session nobody has written to is dropped sooner
/** Live (in-memory) sessions one user may hold at once, and in all. Past either, the least recently used idle ones are closed:
 *  never-used ones first, then the oldest. A closed chat is still saved and reopens on its next message, so nothing is lost;
 *  this only keeps memory bounded when one user opens chats in a loop or thousands of users are on at once. */
export const MAX_LIVE_PER_OWNER = 64;
export const MAX_LIVE_TOTAL = Math.max(100, Number(process.env.DAEBOT_MAX_LIVE_SESSIONS) || 20_000);
/** A chat opened this recently is never closed for the cap (it is about to get its first message); the sweep catches up later. */
export const OPEN_GRACE_MS = 60_000;
/** Unattended threads (routine runs, Company Autopilot cycles, bot-to-bot DMs) have no person waiting on them. Holding each one in memory for
 *  IDLE_MS after its turn is what filled daebot.live's 256 MB heap (live climbed ~2/min with every cycle and OOM-crashed the process five times
 *  in two weeks, Dec 2026). They are closed soon after their turn instead; the next run reopens them from disk with nothing lost. */
export const BACKGROUND_IDLE_MS = 10 * 60 * 1000;
export const BACKGROUND_SURFACES = new Set(["routine", "bot"]);
/** Memory guard. Past HEAP_PRESSURE of the V8 heap limit, the sweep closes idle live sessions (unattended ones first, then the least recently
 *  used) that have been idle PRESSURE_IDLE_MS, so the process sheds memory long before an out-of-memory crash. A closed chat reopens from disk. */
export const HEAP_PRESSURE = 0.6;
export const PRESSURE_IDLE_MS = 2 * 60 * 1000;
export const SWEEP_MS = 60_000;
export function heapNow(): { used: number; limit: number } {
  const h = v8.getHeapStatistics();
  return { used: h.used_heap_size, limit: h.heap_size_limit };
}
const isBackground = (ls: LiveSession) => BACKGROUND_SURFACES.has(ls.surface) || !!ls.peer;

export class SessionManager {
  private live = new Map<string, LiveSession>();
  private runtime: Runtime;
  private idleMs: number;
  private timer: NodeJS.Timeout | null = null;

  /** Called once for every user message accepted in a bot's own thread (not routine runs, not bot-to-bot DMs). Used by thread_message routines. */
  onUserMessage?: (ls: LiveSession, text: string) => void;
  /** Called once when a turn in a bot's own thread ends (not routine runs, not bot-to-bot DMs, not an abort). Used by turn_done routines. */
  onTurnDone?: (ls: LiveSession, r: { ok: boolean; text: string }) => void;
  private runtimeFor?: (owner: string) => Runtime;
  /** Owner of a persisted (not live) session, from the shared store; undefined = unknown id. */
  private storedOwner?: (id: string) => string | undefined;

  private heap: () => { used: number; limit: number };
  private log: (line: string) => void;

  constructor(runtime: Runtime, opts: { idleMs?: number; sweepMs?: number; runtimeFor?: (owner: string) => Runtime; storedOwner?: (id: string) => string | undefined; heap?: () => { used: number; limit: number }; log?: (line: string) => void } = {}) {
    this.runtime = runtime;
    this.runtimeFor = opts.runtimeFor;
    this.storedOwner = opts.storedOwner;
    this.idleMs = opts.idleMs ?? IDLE_MS;
    this.heap = opts.heap ?? heapNow;
    this.log = opts.log ?? ((line) => { process.stdout.write(line); });
    this.timer = setInterval(() => { noteActivity("job sessions.sweep"); void this.sweep(); }, opts.sweepMs ?? SWEEP_MS);
    this.timer.unref();
  }

  /** Live sessions with no person behind them (routine runs, autopilot cycles, bot-to-bot DMs): the load line's bg= count. */
  backgroundCount(): number { let n = 0; for (const ls of this.live.values()) if (isBackground(ls)) n++; return n; }

  async open(o: { surface: string; title?: string; resumeId?: string; identity?: string; owner?: string; bot?: string; peer?: string; model?: string; fresh?: boolean }): Promise<LiveSession> {
    const owner = o.owner ?? LOCAL_OWNER;
    if (o.resumeId) {
      let existing = this.live.get(o.resumeId);
      // fresh: the model's memory of this thread is dropped (the saved transcript stays). A thread mid-turn is left alone.
      if (existing && o.fresh && !existing.busy && existing.owner === owner) { await this.close(o.resumeId); existing = undefined; }
      if (existing) {
        if (existing.owner !== owner) throw new ForbiddenError("forbidden");
        if (o.bot && existing.bot !== o.bot) throw new Error("session belongs to a different bot");
        existing.lastUsed = Date.now();
        return existing;
      }
    }
    if (o.resumeId) {
      const stored = this.storedOwner?.(o.resumeId);
      if (stored !== undefined && stored !== owner) throw new ForbiddenError("forbidden");
    }
    const rt = this.runtimeFor ? this.runtimeFor(owner) : this.runtime;
    const session = await rt.openSession({ surface: o.surface, title: o.title, resumeId: o.resumeId, identity: o.identity, botId: o.bot, peer: o.peer, model: o.model, ...(o.fresh ? { fresh: true } : {}) });
    const info = rt.sessionInfo?.(session.id);
    const existing = this.live.get(session.id);
    if (existing) {
      if (existing.owner !== owner) throw new ForbiddenError("forbidden");
      return existing;
    }
    const now = Date.now();
    const ls: LiveSession = {
      id: session.id,
      surface: session.surface || o.surface,
      title: o.title ?? "",
      session,
      busy: false,
      abort: null,
      lastUsed: now,
      createdAt: now,
      turns: 0,
      owner,
      bot: info?.bot ?? o.bot,
      peer: info?.peer ?? o.peer,
      identity: o.identity,
      turnNonce: randomUUID(),
    };
    this.live.set(ls.id, ls);
    await this.trim(owner, ls.id);
    return ls;
  }

  /** Keeps the live map within MAX_LIVE_PER_OWNER for this owner and MAX_LIVE_TOTAL overall (see the constants). */
  private async trim(owner: string, keep: string, now = Date.now(), perOwner = MAX_LIVE_PER_OWNER, total = MAX_LIVE_TOTAL): Promise<number> {
    const victims = (pool: LiveSession[], over: number) => pool.filter((x) => !x.busy && x.id !== keep && now - x.createdAt >= OPEN_GRACE_MS).sort((a, b) => (a.turns === 0 ? 0 : 1) - (b.turns === 0 ? 0 : 1) || a.lastUsed - b.lastUsed).slice(0, Math.max(0, over));
    const mine = [...this.live.values()].filter((x) => x.owner === owner);
    const out = victims(mine, mine.length - perOwner);
    if (this.live.size - out.length > total) { const taken = new Set(out.map((x) => x.id)); out.push(...victims([...this.live.values()].filter((x) => !taken.has(x.id)), this.live.size - out.length - total)); }
    for (const v of out) await this.close(v.id, "live session limit");
    return out.length;
  }

  /** Live sessions mid-turn right now (a person's turn or a routine run): the desktop's install-when-idle waits for none. */
  busyCount(): number { let n = 0; for (const ls of this.live.values()) if (ls.busy) n++; return n; }

  get(id: string): LiveSession | undefined {
    return this.live.get(id);
  }

  /** Ownership-checked lookup: the session, "forbidden" when it belongs to someone else, or undefined when unknown. */
  /** Who owns a session: the live copy's owner, else the stored one (undefined = unknown here). */
  ownerOf(id: string): string | undefined { return this.get(id)?.owner ?? this.storedOwner?.(id); }
  access(id: string, owner: string): LiveSession | "forbidden" | undefined {
    const ls = this.live.get(id);
    if (!ls) {
      // Not live: a persisted session still belongs to its owner.
      const stored = this.storedOwner?.(id);
      return stored !== undefined && stored !== owner ? "forbidden" : undefined;
    }
    return ls.owner === owner ? ls : "forbidden";
  }

  /** The runtime a principal acts through (history lookups go through it so they are tenant-scoped). */
  runtimeOf(owner: string): Runtime {
    return this.runtimeFor ? this.runtimeFor(owner) : this.runtime;
  }

  count(): number {
    return this.live.size;
  }

  /** Sessions of one owner. Bot threads are left out by default; `bot` returns only that bot's threads. */
  list(owner: string = LOCAL_OWNER, filter: { bot?: string; archived?: boolean } = {}): SessionRow[] {
    const out = new Map<string, SessionRow>();
    try {
      for (const s of (this.runtimeFor ? this.runtimeFor(owner) : this.runtime).listSessions()) {
        const other = this.live.get(s.id);
        if (other && other.owner !== owner) continue;
        out.set(s.id, { ...s, live: false, busy: false });
      }
    } catch {
      /* runtime listing is best-effort */
    }
    for (const ls of this.live.values()) {
      if (ls.owner !== owner) continue;
      const prev = out.get(ls.id);
      // Prewarmed sessions with no message yet stay out of the list (the client keeps its own current id).
      // A resumed session is in the runtime listing already, so it stays.
      if (ls.turns === 0 && !prev) continue;
      out.set(ls.id, {
        id: ls.id,
        surface: ls.surface,
        title: prev?.title || ls.title || "Untitled",
        updatedAt: Math.max(prev?.updatedAt ?? 0, ls.lastUsed),
        live: true,
        busy: ls.busy,
        ...((prev?.bot ?? ls.bot) ? { bot: prev?.bot ?? ls.bot } : {}),
        ...((prev?.peer ?? ls.peer) ? { peer: prev?.peer ?? ls.peer } : {}),
        ...(prev?.model ? { model: prev.model } : {}),
        ...(prev?.permMode ? { permMode: prev.permMode } : {}),
        ...(prev?.unread ? { unread: true } : {}),
        ...(prev?.archived ? { archived: true } : {}),
        ...(prev?.env ? { env: prev.env } : {}),
        ...(prev?.pinnedAt ? { pinnedAt: prev.pinnedAt } : {}),
      });
    }
    return [...out.values()].filter((r) => (filter.archived || !r.archived) && (filter.bot ? r.bot === filter.bot : !r.bot && !r.peer)).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** Runs one turn. Throws BusyError / NotFoundError synchronously-in-promise before any event is emitted. */
  async turn(id: string, text: string, onEvent: (e: AgentEvent) => void, external?: AbortSignal, origin: "user" | "bot" = "user", interactive = false, photos?: PhotoRef[], client?: { capabilities?: string[]; device?: DeviceBridge; peerReceipt?: string; /** v7.5: the company autopilot's own cycle turn (bot origin only). */ lane?: "autopilot"; /** A delegating agent's tier for this piece (bot_talk handoff card). */ routeHint?: ModelTier; /** Private framing the model reads before the message; never shown or saved as the user's words. */ context?: string; /** Whether these are the person's own words, when the caller knows (types.ts send). */ typed?: boolean }, quote?: MessageQuote): Promise<void> {
    const ls = this.live.get(id);
    if (!ls) throw new NotFoundError("no such session");
    if (ls.busy) throw new BusyError("session is busy with another turn");
    ls.busy = true; // set synchronously: no await between check and set
    ls.turns++;
    if (origin === "user" && !ls.peer && ls.surface !== "routine" && this.onUserMessage) { try { this.onUserMessage(ls, text); } catch { /* a routine hook never blocks a message */ } }
    ls.turnNonce = randomUUID();
    const ac = new AbortController();
    ls.abort = ac;
    const onExternal = () => ac.abort();
    if (external) {
      if (external.aborted) ac.abort();
      else external.addEventListener("abort", onExternal, { once: true });
    }
    let sawDone = false, failedMsg = "", finalText = "";
    try {
      for await (const ev of ls.session.send(text, { signal: ac.signal, origin, interactive, ...(client?.typed !== undefined ? { typed: client.typed } : {}), ...(quote ? { quote } : {}), ...(photos?.length ? { photos } : {}), ...(client?.capabilities?.length ? { capabilities: client.capabilities } : {}), ...(client?.device ? { device: client.device } : {}), ...(origin === "user" && client?.context ? { context: client.context } : {}), ...(origin === "bot" && client?.peerReceipt ? { peerReceipt: client.peerReceipt } : {}), ...(origin === "bot" && client?.lane === "autopilot" ? { lane: "autopilot" as const } : {}), ...(origin === "bot" && client?.routeHint ? { routeHint: client.routeHint } : {}) })) {
        if (ev.type === "done") { sawDone = true; finalText = ev.finalText; }
        if (ev.type === "notice" && /^Turn failed/.test(ev.text)) failedMsg = ev.text;
        onEvent(ev);
        if (sawDone) break;
      }
    } catch (err) {
      if (!ac.signal.aborted) {
        const msg = err instanceof Error ? err.message : String(err);
        failedMsg = `Turn failed: ${msg.slice(0, 300)}`;
        onEvent({ type: "notice", level: "warn", text: failedMsg });
      }
    } finally {
      if (!sawDone) {
        if (ac.signal.aborted) onEvent({ type: "notice", level: "info", text: "Turn aborted." });
        onEvent({ type: "done", finalText: "" });
      }
      external?.removeEventListener("abort", onExternal);
      const aborted = ac.signal.aborted;
      ls.busy = false;
      ls.abort = null;
      ls.lastUsed = Date.now();
      for (const w of [...(this.idleWaiters.get(id) ?? [])]) w(true);
      if (!aborted && !ls.peer && ls.surface !== "routine" && this.onTurnDone) { try { this.onTurnDone(ls, { ok: !failedMsg, text: failedMsg || finalText }); } catch { /* a routine hook never breaks a turn */ } }
    }
  }

  /** Whether any live thread of the bot exists / is mid-turn. */
  botState(owner: string, botId: string): { live: boolean; busy: boolean } {
    let live = false, busy = false;
    for (const ls of this.live.values()) if (ls.owner === owner && ls.bot === botId) { live = true; busy = busy || ls.busy; }
    return { live, busy };
  }

  /** Closes every live session of one bot (the bot was deleted). */
  async closeBotSessions(owner: string, botId: string): Promise<void> {
    for (const ls of [...this.live.values()]) if (ls.owner === owner && (ls.bot === botId || ls.peer === botId)) await this.close(ls.id, "bot deleted");
  }

  /** Permanently deletes one session of an owner (live and/or saved). false = unknown id. The caller has already passed access(). */
  async deleteSession(id: string, owner: string): Promise<boolean> {
    const ls = this.live.get(id);
    if (ls && ls.owner !== owner) throw new ForbiddenError("forbidden");
    if (ls) await this.close(id, "deleted");
    const rt = this.runtimeFor ? this.runtimeFor(owner) : this.runtime;
    return (await rt.deleteSession?.(id)) === true || !!ls;
  }

  /** Renames one session of an owner (live and/or saved). The caller has already passed access(). false = unknown id. */
  async rename(id: string, owner: string, title: string): Promise<boolean> {
    const ls = this.live.get(id);
    if (ls && ls.owner !== owner) throw new ForbiddenError("forbidden");
    const rt = this.runtimeFor ? this.runtimeFor(owner) : this.runtime;
    const ok = (await rt.renameSession?.(id, title)) === true;
    if (ok && ls) ls.title = title;
    return ok;
  }

  /** Pins or unpins one session of an owner (live and/or saved). The caller has already passed access(). false = unknown id. */
  async setPinned(id: string, owner: string, on: boolean): Promise<boolean> {
    const ls = this.live.get(id);
    if (ls && ls.owner !== owner) throw new ForbiddenError("forbidden");
    const rt = this.runtimeFor ? this.runtimeFor(owner) : this.runtime;
    return (await rt.setPinned?.(id, on)) === true;
  }

  /** Records where a session runs (MIND Cloud or a computer) as the person's decision. The caller has already passed access(). false = unknown id. */
  async setHome(id: string, owner: string, env: import("../env.ts").EnvTag, by: import("../env.ts").EnvBy = "user"): Promise<boolean> {
    const ls = this.live.get(id);
    if (ls && ls.owner !== owner) throw new ForbiddenError("forbidden");
    const rt = this.runtimeFor ? this.runtimeFor(owner) : this.runtime;
    return (await rt.setHome?.(id, env, by)) === true;
  }

  /** Changes the model the NEXT turn of a live session runs on. */
  setModel(id: string, model: string | undefined): boolean {
    const ls = this.live.get(id);
    if (!ls || !ls.session.setModel) return false;
    ls.session.setModel(model);
    return true;
  }

  /** Saves a notice into a live session's history (outside a turn). */
  note(id: string, level: "info" | "warn", text: string): boolean {
    const ls = this.live.get(id);
    if (!ls || !ls.session.note) return false;
    ls.session.note(level, text);
    return true;
  }

  /** Changes a live session's permission mode (undefined = the account default). The caller checked bypass against the waiver. */
  setPermMode(id: string, mode: SessionPermMode | undefined): boolean {
    const ls = this.live.get(id);
    if (!ls || !ls.session.setPermMode) return false;
    ls.session.setPermMode(mode);
    return true;
  }

  abort(id: string): boolean {
    const ls = this.live.get(id);
    if (!ls || !ls.abort) return false;
    ls.abort.abort();
    return true;
  }

  /** Resolves true once the session has no turn in flight (false after `ms`). Used by "stop, then send": the new message waits for the
   *  stopped turn to release instead of the client polling. An unknown session is idle. */
  whenIdle(id: string, ms: number): Promise<boolean> {
    const ls = this.live.get(id);
    if (!ls || !ls.busy) return Promise.resolve(true);
    return new Promise((resolve) => {
      const waiters = (this.idleWaiters.get(id) ?? new Set<(v: boolean) => void>());
      this.idleWaiters.set(id, waiters);
      const done = (v: boolean) => { clearTimeout(t); waiters.delete(done); if (!waiters.size) this.idleWaiters.delete(id); resolve(v); };
      const t = setTimeout(() => done(false), ms);
      waiters.add(done);
    });
  }
  private idleWaiters = new Map<string, Set<(v: boolean) => void>>();

  async close(id: string, summary?: string): Promise<boolean> {
    const ls = this.live.get(id);
    if (!ls) return false;
    this.live.delete(id);
    ls.abort?.abort();
    try {
      await ls.session.close(summary);
    } catch {
      /* closing is best-effort */
    }
    return true;
  }

  private sweeping = false;
  async sweep(now = Date.now()): Promise<number> {
    if (this.sweeping) return 0; // closes await MIND; a slow sweep is never stacked on by the next tick
    this.sweeping = true;
    try { return await this.sweepOnce(now); } finally { this.sweeping = false; }
  }

  private async sweepOnce(now: number): Promise<number> {
    let n = 0;
    for (const ls of [...this.live.values()]) {
      const limit = Math.min(ls.turns === 0 ? Math.min(this.idleMs, EMPTY_IDLE_MS) : this.idleMs, isBackground(ls) ? BACKGROUND_IDLE_MS : Infinity);
      if (!ls.busy && now - ls.lastUsed > limit) {
        await this.close(ls.id, "idle timeout");
        n++;
      }
    }
    // Memory guard: near the heap limit, shed idle sessions (unattended first, then never-used, then least recently used).
    const h = this.heap();
    if (h.limit > 0 && h.used / h.limit > HEAP_PRESSURE) {
      const victims = [...this.live.values()]
        .filter((x) => !x.busy && now - x.lastUsed > PRESSURE_IDLE_MS && now - x.createdAt >= OPEN_GRACE_MS)
        .sort((a, b) => (isBackground(a) ? 0 : 1) - (isBackground(b) ? 0 : 1) || (a.turns === 0 ? 0 : 1) - (b.turns === 0 ? 0 : 1) || a.lastUsed - b.lastUsed);
      for (const v of victims) await this.close(v.id, "memory pressure");
      n += victims.length;
      const mb = (b: number) => Math.round(b / 1048576);
      if (victims.length) this.log(`memory pressure heap=${mb(h.used)}MB of ${mb(h.limit)}MB: closed ${victims.length} idle live sessions, ${this.live.size} left\n`);
    }
    // The cap again, now that opens made during a burst are past their grace.
    const owners = new Map<string, number>();
    for (const ls of this.live.values()) owners.set(ls.owner, (owners.get(ls.owner) ?? 0) + 1);
    for (const [owner, c] of owners) if (c > MAX_LIVE_PER_OWNER) n += await this.trim(owner, "", now);
    if (this.live.size > MAX_LIVE_TOTAL) n += await this.trim("", "", now);
    return n;
  }

  async closeAll(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await Promise.all([...this.live.keys()].map((id) => this.close(id)));
  }
}
