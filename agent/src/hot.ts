// The per-thread hot transcript cap (to-do 3c1a5d57, after the Dec 12 2026 daebot.live ENOSPC outage). A thread keeps its newest
// transcript hot and moves older events to its gzipped archive (persist.ts archive), losslessly. runtime.ts applies it between turns;
// device sync applies it to merged records (keepHot), so a desktop that still has the older events cannot push them back in.
import { HistoryRecorder } from "./events.ts";
import type { SessionStore } from "./persist.ts";
import type { HistoryEvent } from "./types.ts";
import { eventKeys } from "./sync/merge.ts";

// DAEBOT_HOT_HISTORY_EVENTS lowers the event limit (the target is 3/4 of it), e.g. on the sandbox to watch an archive happen in a few turns.
const HOT_EVENTS_ENV = Number(process.env.DAEBOT_HOT_HISTORY_EVENTS ?? "");
const HOT_EVENTS = Number.isInteger(HOT_EVENTS_ENV) && HOT_EVENTS_ENV >= 8 && HOT_EVENTS_ENV <= 400 ? HOT_EVENTS_ENV : 400;
/** Past LIMIT events or bytes, the oldest move to the archive until TARGET is left hot. */
export const HOT_HISTORY_LIMIT = { events: HOT_EVENTS, bytes: 768 * 1024 };
export const HOT_HISTORY_TARGET = { events: Math.floor(HOT_EVENTS * 0.75), bytes: 512 * 1024 };

/**
 * The hot transcript of a record device sync just merged. `merged` is the union of this side's copy (`local`) and the other side's.
 * 1) Events only the other side sent that this thread's archive already holds are left out: they were archived here, and the other
 *    device simply still has them (an older desktop never archives). Events this side already had are never left out.
 * 2) If what is left is over the cap, the oldest move to the archive (as between turns).
 * Lossless: an event leaves the hot transcript only when the archive holds it. Any archive failure keeps it hot.
 * Returns `merged` itself when nothing changes.
 */
export async function keepHot(store: Pick<SessionStore, "archive" | "archivedMask"> | undefined, id: string, merged: HistoryEvent[], local: HistoryEvent[] | undefined): Promise<HistoryEvent[]> {
  if (!store?.archive || !store.archivedMask || !merged.length) return merged;
  let hot = merged;
  try {
    const mine = new Set(eventKeys(local ?? []));
    const keys = eventKeys(merged);
    const theirs: number[] = [];
    keys.forEach((k, i) => { if (!mine.has(k)) theirs.push(i); });
    if (theirs.length) {
      const mask = store.archivedMask(id, theirs.map((i) => merged[i]));
      const drop = new Set(theirs.filter((_, j) => mask[j]));
      if (drop.size) hot = merged.filter((_, i) => !drop.has(i));
    }
    const over = overflowOf(hot);
    if (over > 0) {
      await store.archive(id, hot.slice(0, over));
      hot = hot.slice(over);
    }
  } catch {
    return hot; // the archive could not be read or written: what is not provably archived stays hot
  }
  return hot;
}

/** How many of the oldest events of `history` the cap moves out (0 = under the cap). Same cut as between turns (turn boundary). */
function overflowOf(history: HistoryEvent[]): number {
  return new HistoryRecorder(history, Number.MAX_SAFE_INTEGER).overflow(HOT_HISTORY_LIMIT, HOT_HISTORY_TARGET).length;
}
