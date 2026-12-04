// Server-side session persistence. One JSON file per session under DATA_DIR/sessions so a restart or redeploy
// does not lose chats. Hosted: DATA_DIR=/data (a Render persistent disk). Local default: ~/.daebot/data.
// Zero dependencies; writes are atomic (tmp + rename) and serialized per session.
import { mkdirSync, readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { rename, writeFile, mkdir, unlink, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { daebotHome } from "./home.ts";
import type { HistoryEvent, Message, MessageMeta, SessionState, Violation, TurnProof, HandoffCard } from "./types.ts";
import type { BoardTask } from "./board/board.ts";
import type { EnvTag } from "./env.ts";
import { recordSig } from "./sync/merge.ts";

export interface RunMark { id: string; status: "running" | "done" | "error" | "interrupted"; startedAt: number; updatedAt: number }

export interface StoredSession {
  v: 1;
  id: string;
  surface: string;
  title: string;
  tier: string;
  /** Principal that owns the session ("owner" for the access-code login, else the MIND user id). Absent on old records = "owner". */
  owner?: string;
  /** Bot id when this is a thread of a bot (its home MIND is the bot's). Absent = a plain session. */
  bot?: string;
  /** Bot-to-bot DM thread: the other end ("main" for a person's session, else a bot id). */
  peer?: string;
  /** Model this session runs on (absent = the default). */
  model?: string;
  /** This chat's permission mode (absent = the account default). "bypass" is only honored with the account's recorded waiver. */
  permMode?: string;
  /** The user named this thread (rename). The auto title from the first message never overwrites it. */
  titleSet?: boolean;
  /** Hidden from the sidebar and thread lists (nothing is deleted); the bot_manage tool can restore it. */
  archived?: boolean;
  /** Reactions and thumbs feedback per message id (the message menu). */
  msgMeta?: Record<string, MessageMeta>;
  /** Mark as unread: the thread is unread from this message on, until the user opens it again. */
  unreadFrom?: string;
  /** The latest turn. "running" on disk with no live owner process = the server died mid-turn (shown as interrupted). */
  run?: RunMark;
  /** Home environment: where this session was created and runs (MIND Cloud, a machine, a server). Absent on records made before environments existed. */
  env?: EnvTag;
  /** When the home was last decided (ms) and by whom (see env.ts EnvBy). The later decision wins on every device; absent = decided before this existed. */
  envAt?: number;
  envBy?: import("./env.ts").EnvBy;
  /** When the user pinned this session (ms). Absent = not pinned. Saved with the session, so it follows every device (last writer wins by metaAt). */
  pinnedAt?: number;
  /** The task board the model keeps for this chat (task_board tool). Absent = none declared. */
  board?: BoardTask[];
  /** The proof of the last human turn (receipts, blocks, model): the board's proof card. */
  proof?: TurnProof;
  /** The handoff card compaction last wrote for this chat (objective, evidence, what is left, next action). */
  handoff?: HandoffCard;
  createdAt: number;
  updatedAt: number;
  /** When a non-transcript field last changed by the user's hand (rename, archive). Device sync orders such changes by it; it does not reorder the sidebar like updatedAt does. */
  metaAt?: number;
  state: SessionState;
  violations: Violation[];
  history: HistoryEvent[];
}

/** A user-chosen thread title: tabs/newlines become spaces, other control characters are dropped, whitespace is collapsed. undefined = empty or longer than 80 characters. */
export function cleanTitle(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const t = raw.replace(/[\t\r\n]+/g, " ").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "").replace(/\s+/g, " ").trim();
  return t.length >= 1 && t.length <= 80 ? t : undefined;
}

export interface StoredMeta { id: string; surface: string; title: string; updatedAt: number; owner?: string; bot?: string; peer?: string; model?: string; permMode?: string; unread?: boolean; archived?: boolean; env?: EnvTag; pinnedAt?: number;
  /** What device sync lists for the session, kept here so a sync list never re-reads the whole transcript (sync/service.ts). */
  sig?: string; envAt?: number; envBy?: import("./env.ts").EnvBy }

function metaOf(rec: StoredSession): StoredMeta {
  return { id: rec.id, surface: rec.surface, title: rec.title, updatedAt: rec.updatedAt, owner: rec.owner, bot: rec.bot, peer: rec.peer, model: rec.model, ...(rec.permMode ? { permMode: rec.permMode } : {}), ...(rec.unreadFrom ? { unread: true } : {}), ...(rec.archived ? { archived: true } : {}), ...(rec.env ? { env: rec.env } : {}), ...(rec.pinnedAt ? { pinnedAt: rec.pinnedAt } : {}), sig: recordSig(rec), ...(rec.envAt ? { envAt: rec.envAt } : {}), ...(rec.envBy ? { envBy: rec.envBy } : {}) };
}

export interface SessionStore {
  /** `origin: "sync"` marks a record written by device sync (the other device already ran and logged those turns). */
  save(rec: StoredSession, opts?: { origin?: "sync" }): Promise<void>;
  load(id: string): StoredSession | undefined;
  /**
   * Read-only twin of load(): the parsed record is cached per file and revalidated by a cheap stat (mtime + size), so switching
   * between chats does not re-read and re-parse a multi-megabyte transcript on every request. The returned object is SHARED:
   * callers must not mutate it (history / message-meta reads only).
   */
  loadShared?(id: string): StoredSession | undefined;
  /** load() without blocking the event loop on the disk read (request paths on a server: a transcript can be megabytes). */
  loadAsync?(id: string): Promise<StoredSession | undefined>;
  list(): StoredMeta[];
  /** Cheap ownership lookup (no file read after the first scan). */
  meta?(id: string): StoredMeta | undefined;
  /** Deletes a saved session (used when a bot is deleted: its threads go with it). */
  remove?(id: string): Promise<void>;
  /** Called after every successful save (the record as written). Used by device sync. Returns the unsubscribe function. */
  subscribe?(fn: (rec: StoredSession, origin?: "sync") => void): () => void;
  /** Called after a session was deleted from the store (id and the owner it had). Used by device sync to write a tombstone. */
  subscribeRemove?(fn: (id: string, owner: string | undefined) => void): () => void;
}

export function dataDir(env: NodeJS.ProcessEnv = process.env): string {
  const d = (env.DATA_DIR ?? "").trim();
  return d || join(daebotHome(env), "data");
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** Session ids come from clients (resumeId), so they never reach the filesystem unless they are plainly safe. */
export function fileNameFor(id: string): string {
  return SAFE_ID.test(id) ? `${id}.json` : `h-${createHash("sha256").update(id).digest("hex").slice(0, 40)}.json`;
}

function validRecord(v: unknown): v is StoredSession {
  const r = v as Partial<StoredSession> | null;
  return !!r && typeof r === "object" && r.v === 1 && typeof r.id === "string" && !!r.state && Array.isArray(r.state.messages) && Array.isArray(r.history);
}

export function createFileStore(dir: string): SessionStore {
  const root = join(dir, "sessions");
  try { mkdirSync(root, { recursive: true, mode: 0o700 }); } catch { /* surfaced on first save */ }
  const index = new Map<string, StoredMeta>();
  let scanned = false;
  let sorted: StoredMeta[] | null = null; // list() order, rebuilt only after the index changes
  const queues = new Map<string, Promise<void>>();
  const shared = new Map<string, { mtimeMs: number; size: number; rec: StoredSession }>();
  const SHARED_MAX = 12;
  const listeners = new Set<(rec: StoredSession, origin?: "sync") => void>();
  const removeListeners = new Set<(id: string, owner: string | undefined) => void>();

  function scan(): void {
    if (scanned) return;
    scanned = true;
    let names: string[] = [];
    try { names = readdirSync(root); } catch { return; }
    for (const n of names) {
      if (!n.endsWith(".json")) continue;
      try {
        const rec = JSON.parse(readFileSync(join(root, n), "utf8"));
        if (validRecord(rec)) { index.set(rec.id, metaOf(rec)); sorted = null; }
      } catch { /* a torn or foreign file is skipped, never fatal */ }
    }
  }

  return {
    save(rec, opts) {
      const file = join(root, fileNameFor(rec.id));
      // Screenshots are sent to the model once and never written to disk (size, and they can show anything on screen).
      const data = JSON.stringify(rec, (k, v) => (k === "images" ? undefined : v));
      const prev = queues.get(rec.id) ?? Promise.resolve();
      const next = prev.catch(() => {}).then(async () => {
        await mkdir(root, { recursive: true, mode: 0o700 });
        const tmp = `${file}.${process.pid}.tmp`;
        await writeFile(tmp, data, { mode: 0o600 });
        await rename(tmp, file);
        index.set(rec.id, metaOf(rec)); sorted = null;
        for (const fn of [...listeners]) { try { fn(rec, opts?.origin); } catch { /* a listener never blocks a save */ } }
      });
      queues.set(rec.id, next);
      return next.finally(() => { if (queues.get(rec.id) === next) queues.delete(rec.id); });
    },
    load(id) {
      const file = join(root, fileNameFor(id));
      if (!existsSync(file)) return undefined;
      try {
        const rec = JSON.parse(readFileSync(file, "utf8"));
        return validRecord(rec) && rec.id === id ? rec : undefined;
      } catch { return undefined; }
    },
    loadShared(id) {
      const file = join(root, fileNameFor(id));
      let st;
      try { st = statSync(file); } catch { shared.delete(id); return undefined; }
      const hit = shared.get(id);
      if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) { shared.delete(id); shared.set(id, hit); return hit.rec; } // refresh LRU order
      try {
        const rec = JSON.parse(readFileSync(file, "utf8"));
        if (!validRecord(rec) || rec.id !== id) return undefined;
        shared.set(id, { mtimeMs: st.mtimeMs, size: st.size, rec });
        while (shared.size > SHARED_MAX) shared.delete(shared.keys().next().value as string);
        return rec;
      } catch { return undefined; }
    },
    list() {
      scan();
      // Every user's sessions live in one index: sorting it on every sync poll cost real time. Callers get a fresh array each time.
      if (!sorted) sorted = [...index.values()].sort((a, b) => b.updatedAt - a.updatedAt);
      return sorted.slice();
    },
    async loadAsync(id) {
      try {
        const rec = JSON.parse(await readFile(join(root, fileNameFor(id)), "utf8"));
        return validRecord(rec) && rec.id === id ? rec : undefined;
      } catch { return undefined; }
    },
    meta(id) {
      scan();
      return index.get(id);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    subscribeRemove(fn) {
      removeListeners.add(fn);
      return () => { removeListeners.delete(fn); };
    },
    async remove(id) {
      scan();
      const prev = queues.get(id) ?? Promise.resolve();
      await prev.catch(() => {});
      const had = index.get(id);
      index.delete(id); sorted = null;
      shared.delete(id);
      await unlink(join(root, fileNameFor(id))).catch(() => {});
      for (const fn of [...removeListeners]) { try { fn(id, had?.owner); } catch { /* a listener never blocks a delete */ } }
    },
  };
}

/**
 * A crash mid-turn can leave an assistant tool call without its result (or a result without its call);
 * providers reject that shape. Drop the orphans so a resumed session always sends a valid history.
 */
export function repairMessages(messages: Message[]): Message[] {
  const out: Message[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === "tool") continue; // re-added below, only after a call that owns it
    if (m.role === "assistant" && m.toolCalls?.length) {
      const results = new Map<string, Message>();
      let j = i + 1;
      while (j < messages.length && messages[j].role === "tool") { const t = messages[j]; if (t.toolCallId) results.set(t.toolCallId, t); j++; }
      const answered = m.toolCalls.filter((c) => results.has(c.id));
      if (answered.length === m.toolCalls.length) {
        out.push(m);
        for (const c of m.toolCalls) out.push(results.get(c.id)!);
      } else if (m.content.trim()) {
        out.push({ role: "assistant", content: m.content });
      }
      i = j - 1;
      continue;
    }
    out.push(m);
  }
  return out;
}
