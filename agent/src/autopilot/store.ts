// Autopilot state of one owner: DATA_DIR/autopilot/<owner>.json (0600, atomic rename). What it holds is only what makes a cycle
// idempotent and cheap: the board project id, the goals document id, the cycle ledger and the approval keys already queued.
// The work itself (board, deliverables, logs) lives in the company MIND.
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanSources } from "./kpi.ts";
import type { KpiSources } from "./kpi.ts";

/**
 * How a cycle ended. "blocked": the company MIND is out of credits, so the cycle stopped before any model turn (or a 402 hit it
 * mid-cycle). "skipped": a later cycle inside CREDIT_BLOCK_WINDOW_MS found it still out of credits and did nothing at all.
 */
export type CycleStatus = "running" | "done" | "error" | "blocked" | "skipped";
export interface CycleRecord { key: string; status: CycleStatus; startedAt: number; finishedAt?: number; summary?: string; /** which process ran it */ boot?: string;
  /** Jan 1 2027: when a clean shutdown (Render's SIGTERM on a deploy) stopped it while it ran. Absent on a crash (SIGKILL, OOM). */
  stoppedAt?: number }
export interface AutopilotData {
  v: 1;
  projectId?: string;
  goalsDocId?: string;
  perCycle?: number;
  /** the local date of the last owner decisions digest, and its MIND document */
  digestDate?: string;
  digestDocId?: string;
  cycles: CycleRecord[];
  approvals: Record<string, string>;   // approval key -> to-do id
  /** read-only KPI sources of the measure step (kpi.ts), set with PUT /autopilot/config {kpi} */
  kpi?: KpiSources;
  /** v4: the owner group this company belongs to (owner.ts): one setup ask per topic across all the owner's companies */
  ownerGroup?: string;
  /** v4: the last weekly KPI scorecard: its ISO week (YYYY-Www) and MIND document */
  scorecardWeek?: string;
  scorecardDocId?: string;
  /** the last KPI snapshot: when, its MIND document, the values (for the "was" column) */
  kpiLast?: { at: number; docId?: string; values: { key: string; value: number | null; ok?: boolean; target?: string }[]; priority?: string };
  /** the board card that tells the owner the autopilot is paused for credits (closed when credits are back) */
  creditCardId?: string;
}

/** A cycle that has been "running" longer than this died with its process; the same key may run again. */
export const STALE_CYCLE_MS = 95 * 60_000; // a little over the 90-minute cycle limit (routines/runner.ts)
const KEEP = 60;
/** After a cycle is blocked for credits, later cycles inside this window that still find no credits are recorded as "skipped". */
export const CREDIT_BLOCK_WINDOW_MS = 6 * 60 * 60_000;
/** The words a credit block's summary carries (lastCreditBlock finds them). */
export const CREDIT_MARK = "out of credits";
/** An interrupted cycle resumes on its own when it was started at most this long ago. */
export const RESUME_WINDOW_MS = 3 * 60 * 60_000;
/** The summary `markResumed` leaves on a record it resumed; `resumedSince` counts these. */
export const RESUMED_NOTE = "interrupted by a restart; resumed automatically";
/** Jan 1 2027: the summary on a record a DEPLOY stopped (stoppedAt set) that was resumed; counted apart from crash resumes. */
export const RESUMED_AFTER_DEPLOY_NOTE = "stopped by a deploy; resumed automatically";
/** This process. A "running" cycle stamped by another process died with it (a deploy or restart): its key may run again at once. */
export const BOOT = randomUUID();

const safe = (s: string): string => { const v = s.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80); return v === "" || v === "." || v === ".." ? "_" : v; };

export class AutopilotStore {
  private file: string;
  private dir: string;
  data: AutopilotData;

  private boot: string;

  constructor(root: string, owner: string, boot: string = BOOT) {
    this.boot = boot;
    this.dir = join(root, "autopilot");
    this.file = join(this.dir, `${safe(owner)}.json`);
    this.data = { v: 1, cycles: [], approvals: {} };
    try {
      const j = JSON.parse(readFileSync(this.file, "utf8"));
      if (j && j.v === 1) this.data = { v: 1, projectId: typeof j.projectId === "string" ? j.projectId : undefined, goalsDocId: typeof j.goalsDocId === "string" ? j.goalsDocId : undefined, perCycle: Number(j.perCycle) > 0 ? Number(j.perCycle) : undefined, digestDate: typeof j.digestDate === "string" ? j.digestDate : undefined, digestDocId: typeof j.digestDocId === "string" ? j.digestDocId : undefined, cycles: Array.isArray(j.cycles) ? j.cycles : [], approvals: j.approvals && typeof j.approvals === "object" ? j.approvals : {} };
      if (j && j.v === 1 && j.kpi && typeof j.kpi === "object") { const k = cleanSources(j.kpi); if (Object.keys(k).length) this.data.kpi = k; }
      if (j && j.v === 1 && typeof j.ownerGroup === "string") this.data.ownerGroup = j.ownerGroup;
      if (j && j.v === 1 && typeof j.scorecardWeek === "string") this.data.scorecardWeek = j.scorecardWeek;
      if (j && j.v === 1 && typeof j.scorecardDocId === "string") this.data.scorecardDocId = j.scorecardDocId;
      if (j && j.v === 1 && typeof j.creditCardId === "string") this.data.creditCardId = j.creditCardId;
      if (j && j.v === 1 && j.kpiLast && typeof j.kpiLast === "object" && Number.isFinite(j.kpiLast.at) && Array.isArray(j.kpiLast.values)) this.data.kpiLast = j.kpiLast;
    } catch { /* absent or torn: start empty */ }
  }

  save(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(tmp, this.file);
    try { chmodSync(this.file, 0o600); } catch { /* best effort */ }
  }

  /**
   * Claims a cycle key BEFORE any work (saved to disk), so a second fire of the same key (a retry, a restart, Run now twice) does nothing.
   * A finished key runs again only with `force`; a running key never runs twice unless it is stale.
   */
  begin(key: string, now: number, force = false): { ok: true } | { ok: false; why: string } {
    const have = this.data.cycles.find((c) => c.key === key);
    if (have) {
      delete have.stoppedAt;
      if (have.status === "running" && have.boot === this.boot && now - have.startedAt < STALE_CYCLE_MS) return { ok: false, why: `cycle ${key} is already running` };
      if (have.status === "done" && !force) return { ok: false, why: `cycle ${key} already ran` };
      have.status = "running"; have.startedAt = now; have.boot = this.boot; delete have.finishedAt; delete have.summary;
    } else {
      this.data.cycles.push({ key, status: "running", startedAt: now, boot: this.boot });
      this.data.cycles = this.data.cycles.slice(-KEEP);
    }
    this.save();
    return { ok: true };
  }

  finish(key: string, now: number, status: Exclude<CycleStatus, "running">, summary: string): void {
    const c = this.data.cycles.find((x) => x.key === key);
    if (!c) return;
    c.status = status; c.finishedAt = now; c.summary = summary.slice(0, 400);
    this.save();
  }

  /**
   * Cycles a restart cut off: still "running", stamped by another process (a deploy or crash killed it), started within `maxAgeMs`.
   * Older ones are closed as errors here so they never resume a day late. The caller resumes the fresh ones and marks each one it
   * restarted with `markResumed`, so a cycle resumes once.
   */
  interrupted(now: number, maxAgeMs: number = RESUME_WINDOW_MS): CycleRecord[] {
    const out: CycleRecord[] = [];
    let dirty = false;
    for (const c of this.data.cycles) {
      if (c.status !== "running" || c.boot === this.boot) continue;
      if (now - c.startedAt > maxAgeMs) { c.status = "error"; c.finishedAt = now; c.summary = "interrupted by a restart; too old to resume"; dirty = true; continue; }
      out.push(c);
    }
    if (dirty) this.save();
    return out;
  }

  /** Closes an interrupted record (the resumed run claims its own key, which may be the same hour again). */
  markResumed(key: string, now: number, note = RESUMED_NOTE): void {
    const c = this.data.cycles.find((x) => x.key === key);
    if (!c || c.status !== "running" || c.boot === this.boot) return;
    c.status = "error"; c.finishedAt = now; c.summary = note;
    this.save();
  }

  /** How many runs of `mode` were resumed after a restart within `windowMs` (default RESUME_WINDOW_MS): a resumed run that is cut off again
   * claims a new key, so this counts the whole chain, not one record. `note` picks crash resumes (RESUMED_NOTE) or deploy resumes. */
  resumedSince(mode: "cycle" | "report" | "scorecard", now: number, windowMs: number = RESUME_WINDOW_MS, note: string = RESUMED_NOTE): number {
    return this.data.cycles.filter((c) => c.key.startsWith(`${mode}:`) && c.summary === note && now - (c.finishedAt ?? c.startedAt) <= windowMs).length;
  }

  /**
   * Jan 1 2027: marks every cycle THIS process is running as stopped by a clean shutdown (the SIGTERM Render sends before a deploy
   * replaces the instance). Synchronous, so it lands on disk before the process exits. The next process resumes these under the deploy
   * budget; a record without the mark died in a crash and keeps the one-resume budget. Returns how many it marked.
   */
  markStopped(now: number): number {
    let n = 0;
    for (const c of this.data.cycles) if (c.status === "running" && c.boot === this.boot && c.stoppedAt === undefined) { c.stoppedAt = now; n++; }
    if (n) this.save();
    return n;
  }

  lastDone(mode: "cycle" | "report" | "scorecard"): CycleRecord | undefined {
    return [...this.data.cycles].reverse().find((c) => c.status === "done" && c.key.startsWith(`${mode}:`));
  }

  /** The newest cycle blocked or skipped for credits that finished inside `windowMs` (default CREDIT_BLOCK_WINDOW_MS), other than `exceptKey`. */
  lastCreditBlock(now: number, exceptKey?: string, windowMs: number = CREDIT_BLOCK_WINDOW_MS): CycleRecord | undefined {
    const last = [...this.data.cycles].reverse().find((c) => c.key !== exceptKey && c.status !== "running");
    if (!last || (last.status !== "blocked" && last.status !== "skipped") || !(last.summary ?? "").includes(CREDIT_MARK)) return undefined;
    return now - (last.finishedAt ?? last.startedAt) < windowMs ? last : undefined;
  }

  cyclesOn(date: string): CycleRecord[] {
    return this.data.cycles.filter((c) => c.key.startsWith(`cycle:${date}`) && c.status === "done");
  }

  /** Remembers an approval key; false when it was already queued (the same ask from a later cycle is not a second item). */
  noteApproval(key: string, todoId: string): boolean {
    if (this.data.approvals[key]) return false;
    this.data.approvals[key] = todoId;
    const keys = Object.keys(this.data.approvals);
    if (keys.length > 500) for (const k of keys.slice(0, keys.length - 500)) delete this.data.approvals[k];
    this.save();
    return true;
  }
  hasApproval(key: string): boolean { return !!this.data.approvals[key]; }
  /** The to-do a queued-approval key points at. */
  approvalTodo(key: string): string | undefined { return this.data.approvals[key]; }
  /** Drops a queued-approval key whose to-do is gone or closed, so the same ask can be queued again. */
  forgetApproval(key: string): void { if (this.data.approvals[key]) { delete this.data.approvals[key]; this.save(); } }

  set(p: { projectId?: string; goalsDocId?: string; perCycle?: number; digestDate?: string; digestDocId?: string; kpi?: KpiSources; kpiLast?: AutopilotData["kpiLast"]; ownerGroup?: string; scorecardWeek?: string; scorecardDocId?: string; creditCardId?: string }): void {
    if (p.projectId !== undefined) this.data.projectId = p.projectId || undefined;
    if (p.goalsDocId !== undefined) this.data.goalsDocId = p.goalsDocId || undefined;
    if (p.perCycle !== undefined) this.data.perCycle = p.perCycle > 0 ? Math.min(6, Math.round(p.perCycle)) : undefined;
    if (p.digestDate !== undefined) this.data.digestDate = p.digestDate || undefined;
    if (p.digestDocId !== undefined) this.data.digestDocId = p.digestDocId || undefined;
    if (p.kpi !== undefined) this.data.kpi = Object.keys(p.kpi).length ? p.kpi : undefined;
    if (p.kpiLast !== undefined) this.data.kpiLast = p.kpiLast;
    if (p.ownerGroup !== undefined) this.data.ownerGroup = p.ownerGroup || undefined;
    if (p.scorecardWeek !== undefined) this.data.scorecardWeek = p.scorecardWeek || undefined;
    if (p.scorecardDocId !== undefined) this.data.scorecardDocId = p.scorecardDocId || undefined;
    if (p.creditCardId !== undefined) this.data.creditCardId = p.creditCardId || undefined;
    this.save();
  }
}
