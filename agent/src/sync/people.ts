// Studio teammates across devices (daebot.live, the desktop app, the phone): ONE list per account. Each row carries `updatedAt` (its last content
// change on any device) and a removal is a tombstone (`deletedAt`), so a person added on the phone shows on the Mac and a person removed on the Mac
// leaves the phone too. The merge itself is StudioStore.mergePeople (later change wins, `lastAt` = the latest hand-off seen anywhere).
//   device: POST /api/sync/people {people: every row it has}  ->  server merges, answers {people: every row it now has}  ->  device merges that.
import type { SyncHttp } from "./http.ts";
import type { WirePerson } from "../studio/store.ts";

export interface PeopleSide {
  /** Every row with stamps, tombstones included. */
  wire(): WirePerson[];
  /** Merges rows from the other side; true when anything changed here. */
  merge(rows: unknown): boolean;
}

export interface PeopleSyncDeps {
  http: SyncHttp;
  people: () => PeopleSide | undefined;
  /** Called after a pull changed the local list (the Studio repaints over its live feed). */
  onChange?: () => void;
  log?: (line: string) => void;
}

export class PeopleSyncAgent {
  stats = { rounds: 0, pulled: 0 };
  private d: PeopleSyncDeps;
  constructor(d: PeopleSyncDeps) { this.d = d; }
  async round(): Promise<void> {
    const side = this.d.people();
    if (!side) return;
    const ans = await this.d.http.json<{ people?: unknown }>("POST", "/api/sync/people", { people: side.wire() });
    this.stats.rounds++;
    if (side.merge(ans.people)) { this.stats.pulled++; this.d.onChange?.(); }
  }
}

/** Hosted side: merge what the device sent into this owner's list and answer with the whole list. */
export function exchangePeople(side: PeopleSide | undefined, body: Record<string, unknown>): { people: WirePerson[]; changed: boolean } {
  if (!side) return { people: [], changed: false };
  const changed = side.merge(body.people);
  return { people: side.wire(), changed };
}
