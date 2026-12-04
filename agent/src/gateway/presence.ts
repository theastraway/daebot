// Presence for the Studio's People: is a teammate on Daebot right now? Every open Daebot page (web, phone, desktop window) sends a heartbeat
// (POST /presence/beat {active}) about once a minute while it is open: `active` = the page is visible and the person touched it in the last
// few minutes. The book keeps, per principal, the last ACTIVE beat and the last beat of any kind, and says:
//   online  = an active beat in the last ONLINE_MS
//   away    = a page has been open (any beat) in the last AWAY_MS, but not active
//   offline = nothing in AWAY_MS; `lastSeen` says when they were last here
// Nothing here is a message or a location: two timestamps per account. The book is saved to one file (0600) so `lastSeen` survives a restart.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { noteActivity } from "./load.ts";

export const ONLINE_MS = 2.5 * 60_000;
export const AWAY_MS = 10 * 60_000;
export type PresenceState = "online" | "away" | "offline";
export interface Presence { state: PresenceState; lastSeen?: number }
interface Mark { activeAt: number; seenAt: number }

export function presenceOf(m: Mark | undefined, now: number): Presence {
  if (!m) return { state: "offline" };
  const lastSeen = Math.max(m.activeAt, m.seenAt) || undefined;
  if (m.activeAt && now - m.activeAt < ONLINE_MS) return { state: "online", lastSeen };
  if (m.seenAt && now - m.seenAt < AWAY_MS) return { state: "away", lastSeen };
  return { state: "offline", ...(lastSeen ? { lastSeen } : {}) };
}

export class PresenceBook {
  private marks = new Map<string, Mark>();
  private file?: string;
  private now: () => number;
  private dirty = false;
  private timer?: ReturnType<typeof setInterval>;
  private sweeper: ReturnType<typeof setInterval>;
  /** The state last announced per principal, so a passive change (online → away → offline with no new beat) is announced by sweep(). */
  private told = new Map<string, PresenceState>();
  /** Called when someone's state changes (online/away/offline), so the Studio pages of people who follow them can repaint. */
  onChange?: (principalId: string) => void;
  constructor(o: { file?: string; now?: () => number } = {}) {
    this.file = o.file;
    this.now = o.now ?? (() => Date.now());
    if (this.file) {
      try {
        const j = JSON.parse(readFileSync(this.file, "utf8")) as Record<string, Mark>;
        for (const [k, v] of Object.entries(j ?? {})) if (v && typeof v.activeAt === "number" && typeof v.seenAt === "number") this.marks.set(k, { activeAt: v.activeAt, seenAt: v.seenAt });
      } catch { /* fresh */ }
      this.timer = setInterval(() => { noteActivity("job presence.flush"); this.flush(); }, 60_000);
      this.timer.unref?.();
    }
    this.sweeper = setInterval(() => { noteActivity("job presence.sweep"); this.sweep(); }, 30_000);
    this.sweeper.unref?.();
  }
  /** Announces states that changed with time alone (an active person went quiet, a closed page went offline). */
  sweep(): void {
    const now = this.now();
    for (const [id, m] of this.marks) {
      if (now - Math.max(m.activeAt, m.seenAt) > AWAY_MS + 5 * 60_000 && this.told.get(id) === "offline") continue;
      const st = presenceOf(m, now).state;
      if (this.told.has(id) && this.told.get(id) !== st) { this.told.set(id, st); this.onChange?.(id); }
      else if (!this.told.has(id)) this.told.set(id, st);
    }
  }
  beat(principalId: string, active: boolean): Presence {
    const now = this.now();
    const prev = this.marks.get(principalId);
    const before = presenceOf(prev, now).state;
    const m: Mark = { activeAt: active ? now : prev?.activeAt ?? 0, seenAt: now };
    this.marks.set(principalId, m);
    this.dirty = true;
    const p = presenceOf(m, now);
    this.told.set(principalId, p.state);
    if (p.state !== before) this.onChange?.(principalId);
    return p;
  }
  get(principalId: string): Presence { return presenceOf(this.marks.get(principalId), this.now()); }
  flush(): void {
    if (!this.file || !this.dirty) return;
    try {
      if (!existsSync(dirname(this.file))) mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.marks)), { mode: 0o600 });
      renameSync(tmp, this.file);
      this.dirty = false;
    } catch { /* next minute */ }
  }
  stop(): void { if (this.timer) clearInterval(this.timer); clearInterval(this.sweeper); this.flush(); }
}
