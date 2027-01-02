// Server-side session persistence. One JSON file per session under DATA_DIR/sessions so a restart or redeploy
// does not lose chats. Hosted: DATA_DIR=/data (a Render persistent disk). Local default: ~/.daebot/data.
// Zero dependencies; writes are atomic (tmp + rename) and serialized per session.
// Cold sessions (no write for a while) are stored compressed as <name>.json.gz (compactCold; brotli since Jan 2 2027, see encodeCold): every read takes either form, and the next
// save writes plain JSON again. A 1 GB disk filled with transcripts on Dec 12 2026 (daebot.live ENOSPC outage); JSON gzips about 10x.
import { mkdirSync, readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { rename, writeFile, mkdir, unlink, readFile, stat, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { brotliCompress as brotliCb, brotliDecompressSync, constants as zc, gunzipSync, gzip as gzipCb } from "node:zlib";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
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
  /** Waits for the writes of one session that are already queued (a delete right after a message must not miss the file about to land). */
  settled?(id: string): Promise<void>;
  /** Deletes a saved session (used when a bot is deleted: its threads go with it). */
  remove?(id: string): Promise<void>;
  /** Called after every successful save (the record as written). Used by device sync. Returns the unsubscribe function. */
  subscribe?(fn: (rec: StoredSession, origin?: "sync") => void): () => void;
  /** Called after a session was deleted from the store (id and the owner it had). Used by device sync to write a tombstone. */
  subscribeRemove?(fn: (id: string, owner: string | undefined) => void): () => void;
  /** Gzips every session with no write for `idleMs` (lossless; reads take both forms). Hosted servers run it hourly (data-usage.ts). */
  compactCold?(idleMs: number, o?: { now?: number; inPlace?: boolean }): Promise<CompactResult>;
  /** Re-encodes gzipped cold sessions as brotli (smaller, lossless, verified), for at most `budgetMs` per call. Hosted: hourly (data-usage.ts). */
  recodeCold?(o?: { budgetMs?: number; clock?: () => number }): Promise<CompactResult>;
  /**
   * Appends the oldest transcript events of a busy thread to its archive: one gzipped segment file per call under
   * sessions/archive/<session>/ (lossless; the hot record then drops them). Runs in the session's write queue, before any later save.
   * Events already archived (same message id or tool receipt) are skipped, so a re-sent overflow never doubles. Resolves to the segment
   * number written (0 = nothing new to write). Throws when the segment could not be written: the caller keeps the events hot.
   */
  archive?(id: string, events: HistoryEvent[]): Promise<number>;
  /**
   * Which of `events` this thread's archive already holds (by message id / tool receipt, or by content for events with neither), as a
   * mask parallel to `events`. Device sync uses it so a device that still has older events does not push them back into the hot
   * transcript after they moved to the archive (to-do 3c1a5d57: the busiest autopilot threads stayed at 3.5 MB hot because of that).
   */
  archivedMask?(id: string, events: HistoryEvent[]): boolean[];
  /** How much of a thread lives in its archive: segment count and event count (0/0 = none). */
  archiveInfo?(id: string): ArchiveInfo;
  /** One archive segment's events (1 = oldest), or undefined when there is no such segment. */
  loadArchive?(id: string, seg: number): Promise<HistoryEvent[] | undefined>;
}

export interface ArchiveInfo { segments: number; events: number }

const noImages = (k: string, v: unknown) => (k === "images" ? undefined : v);
/**
 * A stable key for an archived event, used to skip events that were already archived: its message id (or tool receipt + kind) AND a
 * hash of its content, so two different events that happen to share an id are both kept. Events with neither id nor receipt get no
 * key (never skipped: a rare duplicate is better than a lost event).
 */
function eventKey(e: HistoryEvent): string | undefined {
  const x = e as { id?: string; receiptId?: string; type: string };
  const base = x.id ? `i:${x.id}` : x.receiptId ? `r:${x.type}:${x.receiptId}` : undefined;
  return base && shortKey(`${base}#${createHash("sha256").update(JSON.stringify(e, noImages)).digest("hex").slice(0, 16)}`);
}
/** The content key of an event with neither id nor receipt (thinking, usage, notices). Recorded in the index so device sync can tell it
 *  was archived, but never used to skip archiving it (two equal notices are two events). */
function contentKey(e: HistoryEvent): string {
  return shortKey(`h:${createHash("sha256").update(JSON.stringify(e, noImages)).digest("hex")}`);
}
/** Keys are stored hashed to 16 hex chars (older indexes held the long form; they are hashed on read). */
const shortKey = (k: string): string => (k.length === 16 ? k : createHash("sha256").update(k).digest("hex").slice(0, 16));
/** About 19 bytes each in index.json: 60k keys is ~1.1 MB for a thread that archived 60k events (months of an hourly routine). */
const ARCHIVE_KEYS_KEPT = 60_000;
/**
 * Gate records (violations) kept in a session file; older ones move to sessions/archive/<session>/v-*.json.gz. Until Jan 2 2027 the list
 * only grew (it is restored on every load and saved every cycle), so busy routine threads carried 3.5 MB of old records each and routine
 * threads were 397 MB of daebot.live's 1 GB disk (to-do 8049554e). Only per-turn records are ever read back (loop.ts, learn/).
 */
export const VIOLATIONS_HOT = 200;

export interface CompactResult { files: number; before: number; after: number; failed: number; inPlace?: number; /** recodeCold stopped at its time budget */ more?: boolean }

/**
 * Gzips a session file when the disk has no room for a second file (ENOSPC): the plain bytes are first copied to the container's own
 * temp folder (off DATA_DIR), then the gzip is written over the start of the same file and the file is truncated, so no new blocks are
 * needed. The file is valid at every step (reads detect the gzip magic), is verified before the backup is dropped, then renamed to .gz.
 */
async function gzipInPlace(file: string, raw: Buffer, gz: Buffer): Promise<void> {
  const dir = join(tmpdir(), "daebot-compact");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const backup = join(dir, basename(file));
  await writeFile(backup, raw, { mode: 0o600 }); // throws if even the temp folder is full: then this file is left alone
  const fh = await open(file, "r+");
  try { await fh.write(gz, 0, gz.length, 0); await fh.truncate(gz.length); await fh.sync(); } finally { await fh.close(); }
  if (!gunzipSync(await readFile(file)).equals(raw)) throw new Error(`in-place gzip did not verify; the plain copy is at ${backup}`);
  await rename(file, file + ".gz");
  await unlink(backup).catch(() => {});
}

const gzip = promisify(gzipCb);
/** Plain JSON, or the gzipped form when the bytes start with the gzip magic. */
function decode(buf: Buffer): string { return decodeBytes(buf).toString("utf8"); }
/**
 * Cold sessions written since Jan 2 2027 hold "DBR1" + brotli (quality 5) instead of gzip, still named <name>.json.gz: on daebot.live
 * brotli-5 took 77% of gzip's bytes at less CPU than gzip -9 (to-do 8049554e, codec sample of 40 sessions). Plain JSON starts with "{"
 * and gzip with 1f 8b, so the marker never collides. A build older than this one cannot read these files (they are skipped, not lost).
 */
const BR_MAGIC = Buffer.from("DBR1", "latin1");
const isBrotli = (b: Buffer) => b.length >= 4 && b[0] === 0x44 && b[1] === 0x42 && b[2] === 0x52 && b[3] === 0x31;
const isGzip = (b: Buffer) => b[0] === 0x1f && b[1] === 0x8b;
/** The raw JSON bytes of a session file in any of its three forms. */
export function decodeBytes(buf: Buffer): Buffer { return isGzip(buf) ? gunzipSync(buf) : isBrotli(buf) ? brotliDecompressSync(buf.subarray(4)) : buf; }
const brotli = promisify(brotliCb);
/** The cold form of a session: marker + brotli-5, verified to decode back to exactly `raw`. */
export async function encodeCold(raw: Buffer): Promise<Buffer> {
  const out = Buffer.concat([BR_MAGIC, await brotli(raw, { params: { [zc.BROTLI_PARAM_QUALITY]: 5, [zc.BROTLI_PARAM_SIZE_HINT]: raw.length } })]);
  if (!decodeBytes(out).equals(raw)) throw new Error("brotli round trip mismatch");
  return out;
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

  /** Sessions whose cold file is known to be brotli already, so recodeCold does not re-read them every hour. */
  const brotliKnown = new Set<string>();
  const archRoot = join(root, "archive");
  /** sessions/archive/<file stem>/: segments 000001.json.gz, 000002.json.gz, ... plus index.json (counts + recent keys). */
  const archDirOf = (id: string) => join(archRoot, fileNameFor(id).slice(0, -".json".length));
  interface ArchIndex { v: 1; segments: { n: number; events: number; bytes: number }[]; keys: string[] }
  function readIndex(id: string): ArchIndex | undefined {
    try {
      const x = JSON.parse(readFileSync(join(archDirOf(id), "index.json"), "utf8")) as ArchIndex;
      return x && x.v === 1 && Array.isArray(x.segments) ? { ...x, keys: Array.isArray(x.keys) ? x.keys.filter((k) => typeof k === "string").map(shortKey) : [] } : undefined;
    } catch { return undefined; }
  }
  const segName = (n: number) => `${String(n).padStart(6, "0")}.json.gz`;
  /**
   * Gate records (violations) a session no longer keeps in its file: gzipped segments v-000001.json.gz, ... plus violations.json (the
   * segments and the newest archived record's time + keys, so the same records passed again on the next save are never written twice).
   * Runs inside the session's write queue (called from save). Lossless: throws when it could not write, and save keeps the full list.
   */
  interface ViolIndex { v: 1; segments: { n: number; count: number; bytes: number }[]; lastAt: number; lastKeys: string[] }
  const violKey = (x: Violation) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
  async function archiveViolations(id: string, list: Violation[]): Promise<void> {
    const dir = archDirOf(id), ixFile = join(dir, "violations.json");
    let idx: ViolIndex = { v: 1, segments: [], lastAt: -Infinity, lastKeys: [] };
    try { const x = JSON.parse(await readFile(ixFile, "utf8")); if (x?.v === 1 && Array.isArray(x.segments)) idx = { v: 1, segments: x.segments, lastAt: typeof x.lastAt === "number" ? x.lastAt : -Infinity, lastKeys: Array.isArray(x.lastKeys) ? x.lastKeys : [] }; }
    catch (e) { if ((e as NodeJS.ErrnoException)?.code !== "ENOENT") throw e; }
    const seen = new Set(idx.lastKeys);
    const fresh = list.filter((x) => { const at = x.at ?? 0; return at > idx.lastAt || (at === idx.lastAt && !seen.has(violKey(x))); });
    if (!fresh.length) return;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const n = (idx.segments[idx.segments.length - 1]?.n ?? 0) + 1;
    const raw = Buffer.from(JSON.stringify(fresh), "utf8");
    const gz = await gzip(raw, { level: 6 });
    if (!gunzipSync(gz).equals(raw)) throw new Error("violations gzip round trip mismatch");
    const file = join(dir, `v-${String(n).padStart(6, "0")}.json.gz`), tmp = `${file}.${process.pid}.tmp`;
    try { await writeFile(tmp, gz, { mode: 0o600 }); await rename(tmp, file); } catch (e) { await unlink(tmp).catch(() => {}); throw e; }
    const lastAt = fresh.reduce((m, x) => Math.max(m, x.at ?? 0), idx.lastAt);
    const atLast = [...(lastAt === idx.lastAt ? idx.lastKeys : []), ...fresh.filter((x) => (x.at ?? 0) === lastAt).map(violKey)];
    const nextIdx: ViolIndex = { v: 1, segments: [...idx.segments, { n, count: fresh.length, bytes: gz.length }], lastAt, lastKeys: atLast.slice(-1000) };
    const it = `${ixFile}.${process.pid}.tmp`;
    try { await writeFile(it, JSON.stringify(nextIdx), { mode: 0o600 }); await rename(it, ixFile); } catch (e) {
      await unlink(it).catch(() => {}); await unlink(file).catch(() => {}); throw e;
    }
  }
  /** archiveInfo per session, so the every-few-seconds history poll does not re-read index.json. Kept current by archive/remove. */
  const archInfo = new Map<string, ArchiveInfo>();
  const infoOf = (idx: ArchIndex | undefined): ArchiveInfo => (idx ? { segments: idx.segments.length, events: idx.segments.reduce((a, x) => a + x.events, 0) } : { segments: 0, events: 0 });

  /** The file that holds a session now: plain JSON first (it is the newer one if both exist), else the gzipped cold copy. */
  function fileOf(id: string): string | undefined {
    const plain = join(root, fileNameFor(id));
    if (existsSync(plain)) return plain;
    return existsSync(plain + ".gz") ? plain + ".gz" : undefined;
  }

  function scan(): void {
    if (scanned) return;
    scanned = true;
    let names: string[] = [];
    try { names = readdirSync(root); } catch { return; }
    const all = new Set(names);
    for (const n of names) {
      if (!n.endsWith(".json") && !(n.endsWith(".json.gz") && !all.has(n.slice(0, -3)))) continue;
      try {
        const rec = JSON.parse(decode(readFileSync(join(root, n))));
        if (validRecord(rec)) { index.set(rec.id, metaOf(rec)); sorted = null; }
      } catch { /* a torn or foreign file is skipped, never fatal */ }
    }
  }

  return {
    save(rec, opts) {
      const file = join(root, fileNameFor(rec.id));
      // Gate records past the newest VIOLATIONS_HOT move to the thread's archive (lossless) before the file is written; if that fails,
      // the full list is written as before.
      const vs = Array.isArray(rec.violations) ? rec.violations : [];
      const over = vs.length > VIOLATIONS_HOT ? [...vs].sort((a, b) => (a.at ?? 0) - (b.at ?? 0)) : undefined;
      // Screenshots are sent to the model once and never written to disk (size, and they can show anything on screen).
      const enc = (r: StoredSession) => JSON.stringify(r, (k, v) => (k === "images" ? undefined : v));
      let data = over ? enc({ ...rec, violations: over.slice(-VIOLATIONS_HOT) }) : enc(rec);
      const prev = queues.get(rec.id) ?? Promise.resolve();
      const next = prev.catch(() => {}).then(async () => {
        if (over) {
          try { await archiveViolations(rec.id, over.slice(0, over.length - VIOLATIONS_HOT)); }
          catch { data = enc(rec); } // not provably archived: they stay in the file
        }
        await mkdir(root, { recursive: true, mode: 0o700 });
        const tmp = `${file}.${process.pid}.tmp`;
        await writeFile(tmp, data, { mode: 0o600 });
        await rename(tmp, file);
        await unlink(file + ".gz").catch(() => {}); // the plain file is now the newer copy
        index.set(rec.id, metaOf(rec)); sorted = null;
        for (const fn of [...listeners]) { try { fn(rec, opts?.origin); } catch { /* a listener never blocks a save */ } }
      });
      queues.set(rec.id, next);
      return next.finally(() => { if (queues.get(rec.id) === next) queues.delete(rec.id); });
    },
    load(id) {
      // Two tries: a compaction can move the file from .json to .json.gz between the lookup and the read.
      for (let i = 0; i < 2; i++) {
        const file = fileOf(id);
        if (!file) return undefined;
        try {
          const rec = JSON.parse(decode(readFileSync(file)));
          return validRecord(rec) && rec.id === id ? rec : undefined;
        } catch { /* moved meanwhile, or torn: try once more */ }
      }
      return undefined;
    },
    loadShared(id) {
      let file = fileOf(id);
      let st;
      try { if (!file) throw new Error("missing"); st = statSync(file); } catch {
        file = fileOf(id); // compacted between the lookup and the stat
        try { if (!file) throw new Error("missing"); st = statSync(file); } catch { shared.delete(id); return undefined; }
      }
      const hit = shared.get(id);
      if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) { shared.delete(id); shared.set(id, hit); return hit.rec; } // refresh LRU order
      try {
        const rec = JSON.parse(decode(readFileSync(file)));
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
        const file = fileOf(id);
        if (!file) return undefined;
        const rec = JSON.parse(decode(await readFile(file).catch(() => { const f = fileOf(id); return f ? readFile(f) : Promise.reject(new Error("missing")); })));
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
    async compactCold(idleMs, o = {}) {
      scan();
      const now = o.now ?? Date.now();
      const out: CompactResult = { files: 0, before: 0, after: 0, failed: 0 };
      // Biggest first (frees the most space soonest), through the session's own write queue, so a save and a compaction of the same
      // session never interleave.
      const cand: { id: string; size: number }[] = [];
      for (const m of index.values()) {
        try { const st = statSync(join(root, fileNameFor(m.id))); if (now - st.mtimeMs >= idleMs) cand.push({ id: m.id, size: st.size }); } catch { /* already gzipped or gone */ }
      }
      cand.sort((a, b) => b.size - a.size);
      for (const { id } of cand) {
        const prev = queues.get(id) ?? Promise.resolve();
        const next = prev.catch(() => {}).then(async () => {
          const file = join(root, fileNameFor(id));
          const st = await stat(file).catch(() => undefined);
          if (!st || now - st.mtimeMs < idleMs) return; // written meanwhile: stays plain
          const raw = await readFile(file);
          // Already gzipped in place by an earlier run that stopped before the rename: finish it.
          if (isGzip(raw) || isBrotli(raw)) { await rename(file, file + ".gz"); shared.delete(id); return; }
          const tmp = `${file}.gz.${process.pid}.tmp`;
          let inPlace = !!o.inPlace;
          let gz = inPlace ? Buffer.alloc(0) : await encodeCold(raw);
          if (!inPlace) {
            try { await writeFile(tmp, gz, { mode: 0o600 }); await rename(tmp, file + ".gz"); } catch (e) {
              await unlink(tmp).catch(() => {});
              if ((e as NodeJS.ErrnoException)?.code !== "ENOSPC") throw e;
              inPlace = true; // the disk is full: no room for a second file
            }
          }
          if (inPlace) {
            // Disk full: gzip in place (the verified bootstrap path); a later recodeCold moves it to brotli once there is room.
            gz = await gzip(raw, { level: 6 });
            if (!gunzipSync(gz).equals(raw)) throw new Error("gzip round trip mismatch");
            await gzipInPlace(file, raw, gz); out.inPlace = (out.inPlace ?? 0) + 1; brotliKnown.delete(id);
          }
          else await unlink(file); // the verified .gz now holds the session
          shared.delete(id);
          out.files++; out.before += raw.length; out.after += gz.length;
        }).catch(() => { out.failed++; });
        queues.set(id, next);
        await next;
        if (queues.get(id) === next) queues.delete(id);
      }
      return out;
    },
    async recodeCold(o = {}) {
      scan();
      const budget = o.budgetMs ?? 30_000, clock = o.clock ?? Date.now, t0 = clock();
      const out: CompactResult = { files: 0, before: 0, after: 0, failed: 0 };
      for (const m of [...index.values()]) {
        if (clock() - t0 > budget) { out.more = true; break; }
        const id = m.id, gzFile = join(root, fileNameFor(id)) + ".gz";
        if (brotliKnown.has(id) || existsSync(join(root, fileNameFor(id))) || !existsSync(gzFile)) continue; // done, hot, or gone
        const prev = queues.get(id) ?? Promise.resolve();
        const next = prev.catch(() => {}).then(async () => {
          if (existsSync(join(root, fileNameFor(id)))) return; // saved meanwhile: the plain file is the live copy
          const buf = await readFile(gzFile).catch(() => undefined);
          if (!buf) return;
          if (!isGzip(buf)) { if (isBrotli(buf)) brotliKnown.add(id); return; }
          const raw = gunzipSync(buf);
          const br = await encodeCold(raw);
          if (br.length >= buf.length) { brotliKnown.add(id); return; } // gzip is smaller here: leave it, do not retry hourly
          const tmp = `${gzFile}.${process.pid}.tmp`;
          try { await writeFile(tmp, br, { mode: 0o600 }); await rename(tmp, gzFile); } catch (e) { await unlink(tmp).catch(() => {}); throw e; }
          shared.delete(id); brotliKnown.add(id);
          out.files++; out.before += buf.length; out.after += br.length;
        }).catch(() => { out.failed++; });
        queues.set(id, next);
        await next;
        if (queues.get(id) === next) queues.delete(id);
      }
      return out;
    },
    archive(id, events) {
      const prev = queues.get(id) ?? Promise.resolve();
      let wrote = 0;
      const next = prev.catch(() => {}).then(async () => {
        const dir = archDirOf(id);
        const idx = readIndex(id) ?? { v: 1 as const, segments: [], keys: [] };
        const seen = new Set(idx.keys);
        const fresh = events.filter((e) => { const k = eventKey(e); return !k || !seen.has(k); });
        if (!fresh.length) return;
        await mkdir(dir, { recursive: true, mode: 0o700 });
        const n = (idx.segments[idx.segments.length - 1]?.n ?? 0) + 1;
        const raw = Buffer.from(JSON.stringify(fresh, noImages), "utf8");
        const gz = await gzip(raw, { level: 6 });
        if (!gunzipSync(gz).equals(raw)) throw new Error("archive gzip round trip mismatch");
        const file = join(dir, segName(n)), tmp = `${file}.${process.pid}.tmp`;
        try { await writeFile(tmp, gz, { mode: 0o600 }); await rename(tmp, file); } catch (e) { await unlink(tmp).catch(() => {}); throw e; }
        const keys = [...idx.keys, ...fresh.map((e) => eventKey(e) ?? contentKey(e))].slice(-ARCHIVE_KEYS_KEPT);
        const nextIdx: ArchIndex = { v: 1, segments: [...idx.segments, { n, events: fresh.length, bytes: gz.length }], keys };
        const it = join(dir, `index.json.${process.pid}.tmp`);
        try { await writeFile(it, JSON.stringify(nextIdx), { mode: 0o600 }); await rename(it, join(dir, "index.json")); } catch (e) {
          // No index = the segment is not counted: remove it so the events stay hot (the caller keeps them) and nothing is listed twice.
          await unlink(it).catch(() => {}); await unlink(file).catch(() => {}); throw e;
        }
        archInfo.set(id, infoOf(nextIdx));
        wrote = n;
      });
      queues.set(id, next);
      return next.then(() => wrote).finally(() => { if (queues.get(id) === next) queues.delete(id); });
    },
    archivedMask(id, events) {
      if (!events.length || !existsSync(archDirOf(id))) return events.map(() => false);
      const keys = new Set(readIndex(id)?.keys ?? []);
      if (!keys.size) return events.map(() => false);
      return events.map((e) => keys.has(eventKey(e) ?? contentKey(e)));
    },
    archiveInfo(id) {
      let info = archInfo.get(id);
      if (!info) {
        info = existsSync(archDirOf(id)) ? infoOf(readIndex(id)) : { segments: 0, events: 0 };
        archInfo.set(id, info);
        if (archInfo.size > 5000) archInfo.delete(archInfo.keys().next().value as string);
      }
      return { ...info };
    },
    async loadArchive(id, seg) {
      const idx = readIndex(id);
      const s = idx?.segments[seg - 1];
      if (!s) return undefined;
      try {
        const evs = JSON.parse(gunzipSync(await readFile(join(archDirOf(id), segName(s.n)))).toString("utf8"));
        return Array.isArray(evs) ? (evs as HistoryEvent[]) : undefined;
      } catch { return undefined; }
    },
    async settled(id) {
      for (let q = queues.get(id); q; q = queues.get(id)) { await q.catch(() => {}); if (queues.get(id) === q) break; }
    },
    async remove(id) {
      scan();
      const prev = queues.get(id) ?? Promise.resolve();
      await prev.catch(() => {});
      const had = index.get(id);
      index.delete(id); sorted = null;
      shared.delete(id);
      await unlink(join(root, fileNameFor(id))).catch(() => {});
      await unlink(join(root, fileNameFor(id)) + ".gz").catch(() => {});
      await rm(archDirOf(id), { recursive: true, force: true }).catch(() => {}); // the thread's archive goes with it
      await queues.get(id)?.catch(() => {}); // an archive queued while this ran: remove what it wrote too
      await rm(archDirOf(id), { recursive: true, force: true }).catch(() => {});
      archInfo.delete(id);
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
