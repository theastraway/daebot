// Outside agents as desks: an agent that is not a Daebot bot (a Claude Code session, a Grok session, a cron script) can sit in the
// owner's Studio. It calls POST /studio/agents/beat with the owner's own credentials (the gateway token on a local Daebot, the owner's
// MIND key on daebot.live) every few minutes; the beat registers or refreshes its desk. A desk that has not beaten for STALE_MS goes
// grey; one silent for TTL_MS leaves the floor. Memory only: a restart empties the island until the next beat, which is the honest
// state (nobody has said they are there). Every field is checked and clipped; a URL keeps its origin and path, never a query.
import { SLOTS } from "./layout.ts";

export const OUTSIDE_STALE_MS = 5 * 60_000;
export const OUTSIDE_TTL_MS = 24 * 60 * 60_000;
export const MAX_OUTSIDE = 24;
export const OUTSIDE_STATUSES = ["idle", "working", "blocked"] as const;
export type OutsideStatus = (typeof OUTSIDE_STATUSES)[number];

export interface OutsideAgent { id: string; name: string; kind: string; status: OutsideStatus; task?: string; url?: string; at: number; since: number }
export interface OutsideDesk extends OutsideAgent { stale: boolean }
/** What GET /studio carries: the desks and where the "Outside agents" island sits (a free slot of the owner's layout). */
export interface OutsideView { agents: OutsideDesk[]; slot: number; u: number; v: number }

export class OutsideError extends Error {}

// eslint-disable-next-line no-control-regex
const oneLine = (v: unknown, max: number): string => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const idOf = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

/** An https link with its query and fragment dropped (tokens ride there), or undefined. */
export function cleanLink(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" || u.username || u.password) return undefined;
    return `${u.origin}${u.pathname}`.slice(0, 300);
  } catch { return undefined; }
}

/** A beat body, checked: name (required), kind, status, task, url, id. Throws OutsideError with a one-line reason. */
export function cleanBeat(raw: unknown): Omit<OutsideAgent, "at" | "since"> {
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const name = oneLine(b.name, 40);
  if (!name) throw new OutsideError("name is required (up to 40 characters)");
  const kind = oneLine(b.kind ?? "agent", 24).toLowerCase() || "agent";
  if (!/^[a-z0-9][a-z0-9 ._-]*$/.test(kind)) throw new OutsideError("kind is a short word like claude-code, grok or script");
  const status = (b.status === undefined ? "working" : b.status) as OutsideStatus;
  if (!OUTSIDE_STATUSES.includes(status)) throw new OutsideError(`status must be ${OUTSIDE_STATUSES.join(", ")}`);
  const id = idOf(oneLine(b.id, 40) || `${kind}-${name}`);
  if (!id) throw new OutsideError("id must have letters or digits");
  if (b.url !== undefined && b.url !== null && b.url !== "" && !cleanLink(b.url)) throw new OutsideError("url must be an https link");
  const task = oneLine(b.task, 140), url = cleanLink(b.url);
  return { id, name, kind, status, ...(task ? { task } : {}), ...(url ? { url } : {}) };
}

/** Every owner's outside desks, in memory. */
export class OutsideDesks {
  private by = new Map<string, Map<string, OutsideAgent>>();
  private now: () => number;
  constructor(o: { now?: () => number } = {}) { this.now = o.now ?? (() => Date.now()); }
  private sweep(owner: string, at: number): Map<string, OutsideAgent> {
    const m = this.by.get(owner) ?? new Map<string, OutsideAgent>();
    for (const [k, a] of m) if (at - a.at > OUTSIDE_TTL_MS) m.delete(k);
    return m;
  }
  /** Registers or refreshes a desk. `at` lets a test or the dev fixture place a beat in the past. */
  beat(owner: string, raw: unknown, at = this.now()): OutsideDesk {
    const b = cleanBeat(raw);
    const m = this.sweep(owner, this.now());
    const prev = m.get(b.id);
    if (!prev && m.size >= MAX_OUTSIDE) throw new OutsideError(`at most ${MAX_OUTSIDE} outside agents; remove one first`);
    const a: OutsideAgent = { ...b, at, since: prev?.since ?? at };
    m.set(b.id, a);
    this.by.set(owner, m);
    return { ...a, stale: this.now() - at > OUTSIDE_STALE_MS };
  }
  list(owner: string): OutsideDesk[] {
    const now = this.now();
    const m = this.sweep(owner, now);
    if (!m.size) this.by.delete(owner);
    return [...m.values()].sort((a, b) => b.at - a.at).map((a) => ({ ...a, stale: now - a.at > OUTSIDE_STALE_MS }));
  }
  remove(owner: string, id: string): boolean { return this.by.get(owner)?.delete(id) ?? false; }
}

/** The view GET /studio carries: the desks and the first free slot of the owner's layout for their island (never the Manager office's). */
export function outsideView(agents: OutsideDesk[], used: readonly number[]): OutsideView | undefined {
  if (!agents.length) return undefined;
  const taken = new Set(used);
  let slot: number | undefined;
  for (let i = 1; i < SLOTS.length; i++) if (!taken.has(i)) { slot = i; break; }
  if (slot === undefined) return undefined;
  return { agents, slot, u: SLOTS[slot].u, v: SLOTS[slot].v };
}
