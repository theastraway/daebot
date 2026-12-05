// The workflow clock: ONE timer for the whole gateway process. Each tick walks every account's workspace and fires the enabled
// schedule workflows that are due. A slot is claimed on disk BEFORE the run (a restart cannot fire it twice; missed slots while the
// server was down collapse into one run). The run itself goes through that account's own WorkflowService, so quotas, approvals and the
// account's own MIND key apply exactly as for a click.
import type { WorkflowHub } from "./store.ts";
import type { WorkflowService } from "./service.ts";
import type { RunRecord } from "./engine.ts";

export const TICK_MS = 30_000;

export interface SchedulerDeps {
  hub: WorkflowHub;
  /** The account's service (its runtime's), or undefined when the account can no longer run (signed out for good). */
  serviceFor: (owner: string) => WorkflowService | undefined;
  now?: () => number;
  tickMs?: number;
  log?: (line: string) => void;
}

export class WorkflowScheduler {
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  private d: SchedulerDeps;
  constructor(d: SchedulerDeps) { this.d = d; }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, this.d.tickMs ?? TICK_MS);
    this.timer.unref?.();
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  /** One pass. Returns the runs it started (awaited, for tests). */
  async tick(): Promise<RunRecord[]> {
    if (this.busy) return [];
    this.busy = true;
    const started: Promise<RunRecord | undefined>[] = [];
    try {
      const now = (this.d.now ?? Date.now)();
      for (const owner of this.d.hub.owners()) {
        let book;
        try { book = this.d.hub.book(owner); } catch { continue; }
        for (const w of book.list()) {
          if (!w.enabled || w.def.trigger.type !== "schedule" || !w.nextDueAt || w.nextDueAt > now) continue;
          if (!(await book.claimSlot(w.id, now))) continue;
          const svc = this.d.serviceFor(owner);
          if (!svc) continue;
          started.push(svc.run(w.def.name, { source: "schedule" }).catch(async (e) => {
            // Over quota, too many at once, signed out: record it so the user sees why the slot did not run.
            const at = (this.d.now ?? Date.now)();
            const rec: RunRecord = { id: `wr_skip${at.toString(36)}`, workflow: w.def.name, source: "schedule", status: "error", startedAt: at, finishedAt: at, steps: [], error: String((e as Error)?.message ?? e).slice(0, 300) };
            await book.putRun(rec).catch(() => {});
            this.d.log?.(`workflows: ${owner}/${w.def.name} did not run: ${rec.error}`);
            return rec;
          }));
        }
      }
    } finally { this.busy = false; } // runs go on in the background; the next tick only looks for newly due slots
    return (await Promise.all(started)).filter((r): r is RunRecord => !!r);
  }
}
