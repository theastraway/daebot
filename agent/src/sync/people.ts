// Studio teammates (and the owner's company goals, studio/goals.ts, on the same round) across devices (daebot.live, the desktop app, the phone): ONE list per account. Each row carries `updatedAt` (its last content
// change on any device) and a removal is a tombstone (`deletedAt`), so a person added on the phone shows on the Mac and a person removed on the Mac
// leaves the phone too. The merge itself is StudioStore.mergePeople (later change wins, `lastAt` = the latest hand-off seen anywhere).
//   device: POST /api/sync/people {people, goals: every row it has}  ->  server merges, answers {people, goals: every row it now has}  ->  device merges that.
// An older server ignores `goals` and answers without them: the device then keeps its own goals as they are.
import type { SyncHttp } from "./http.ts";
import type { WirePerson } from "../studio/store.ts";
import type { WireGoal } from "../studio/goals.ts";

export interface PeopleSide {
  /** Every row with stamps, tombstones included. */
  wire(): WirePerson[];
  /** Merges rows from the other side; true when anything changed here. */
  merge(rows: unknown): boolean;
  /** The owner's goals, the same way (optional: a side without them trades people only). */
  wireGoals?(): WireGoal[];
  mergeGoals?(rows: unknown): boolean;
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
    const ans = await this.d.http.json<{ people?: unknown; goals?: unknown }>("POST", "/api/sync/people", { people: side.wire(), ...(side.wireGoals ? { goals: side.wireGoals() } : {}) });
    this.stats.rounds++;
    const people = side.merge(ans.people);
    const goals = Array.isArray(ans.goals) && side.mergeGoals ? side.mergeGoals(ans.goals) : false;
    if (people || goals) { this.stats.pulled++; this.d.onChange?.(); }
  }
}

/** Hosted side: merge what the device sent into this owner's list and answer with the whole list. */
export function exchangePeople(side: PeopleSide | undefined, body: Record<string, unknown>): { people: WirePerson[]; goals?: WireGoal[]; changed: boolean } {
  if (!side) return { people: [], changed: false };
  const people = side.merge(body.people);
  const goals = Array.isArray(body.goals) && side.mergeGoals ? side.mergeGoals(body.goals) : false;
  return { people: side.wire(), ...(side.wireGoals ? { goals: side.wireGoals() } : {}), changed: people || goals };
}
