// Company autopilot, the measure step: a small, fixed set of business KPIs for ONE company, read-only, from sources the company
// already owns (its own MIND with its own key, and the autopilot's own ledger). Nothing is scraped from the web and nothing is
// guessed: a KPI no source can answer right now is UNKNOWN with the reason, which is a correct result.
//
// Sources (all GET reads through the owner's MIND client):
//   - company MIND to-dos of the personal workspace: open, blocked, overdue, finished in the last 7 days
//   - the Company Autopilot board (already read by the cycle): open work, approvals waiting on the owner
//   - the LIFE project list: projects not completed
//   - recent bot activity: agent entries logged in the last 7 days, autopilot deliverables filed in the last 7 days
//   - the autopilot ledger: the last cycle's status (its cost is not recorded, so it is UNKNOWN)
//
// Turned on by default; AUTOPILOT_KPI=0 turns it off (the cycle then behaves exactly as before this step existed).
import { isApproval, isOpenWork } from "./core.ts";
import type { BoardItem } from "./core.ts";
import type { CycleRecord } from "./store.ts";

export const KPI_TITLE = "KPI snapshot";
/** One source read may take this long; a slow source is UNKNOWN, never a stalled cycle. */
export const KPI_SOURCE_MS = 30_000;
const DAY = 24 * 60 * 60_000;
const WEEK = 7 * DAY;

export interface Kpi {
  key: string;
  label: string;
  /** The measured value, or null when UNKNOWN. */
  value: number | string | null;
  /** Why the value is UNKNOWN (set only when value is null). */
  unknown?: string;
  /** Where the value came from (or would have come from). */
  source: string;
  /** ISO time the source was read. */
  fetchedAt: string;
  /** A short qualifier shown beside the value (e.g. "first 500 of 812"). */
  note?: string;
}

export interface KpiSnapshot { company: string; at: string; kpis: Kpi[]; measured: number; unknown: number }

/** AUTOPILOT_KPI: on unless set to 0 / false / off / no. */
export function kpiEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = String(env.AUTOPILOT_KPI ?? "").trim().toLowerCase();
  return !["0", "false", "off", "no"].includes(v);
}

export interface KpiInput {
  company: string;
  now: number;
  mind(tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown>;
  /** The company's personal workspace (the cycle found it); without it the workspace to-do KPIs are UNKNOWN. */
  workspaceId?: string;
  /** The Company Autopilot board as the cycle read it; undefined when it could not be read. */
  board?: BoardItem[];
  /** The autopilot ledger's last finished cycle before this one. */
  lastCycle?: CycleRecord;
  signal?: AbortSignal;
  sourceMs?: number;
}

function listOf(j: unknown, ...keys: string[]): Record<string, unknown>[] {
  if (Array.isArray(j)) return j as Record<string, unknown>[];
  if (j && typeof j === "object") for (const k of keys) { const v = (j as Record<string, unknown>)[k]; if (Array.isArray(v)) return v as Record<string, unknown>[]; }
  throw new Error(`unexpected reply (no ${keys.join("/")} list)`);
}
const ts = (v: unknown): number => { const t = typeof v === "string" ? Date.parse(v) : typeof v === "number" ? v : NaN; return Number.isFinite(t) ? t : NaN; };
const why = (e: unknown): string => String((e as Error)?.message ?? e).replace(/\s+/g, " ").slice(0, 160) || "the source failed";

function timed<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([p, new Promise<T>((_, rej) => { timer = setTimeout(() => rej(new Error(`no answer within ${Math.round(ms / 1000)} s`)), ms); })]).finally(() => clearTimeout(timer));
}

/**
 * Takes the snapshot. Never throws: every source is read on its own (side by side, each with a time limit) and a failed source
 * turns only its own KPIs into UNKNOWN with the reason.
 */
export async function takeSnapshot(i: KpiInput): Promise<KpiSnapshot> {
  const at = new Date(i.now).toISOString();
  const ms = i.sourceMs ?? KPI_SOURCE_MS;
  const read = async (tool: string, args: Record<string, unknown>): Promise<{ j: unknown; at: string }> => {
    const j = await timed(i.mind(tool, args, i.signal), ms);
    return { j, at: new Date(i.now).toISOString() };
  };
  const unknown = (key: string, label: string, source: string, reason: string, fetched = at): Kpi => ({ key, label, value: null, unknown: reason, source, fetchedAt: fetched });
  const known = (key: string, label: string, source: string, value: number | string, fetched = at, note?: string): Kpi => ({ key, label, value, source, fetchedAt: fetched, ...(note ? { note } : {}) });

  // 1. Company MIND to-dos (the personal workspace).
  const todoKpis = async (): Promise<Kpi[]> => {
    const src = `company MIND to-dos${i.workspaceId ? ` (workspace ${i.workspaceId})` : ""}`;
    const labels: [string, string][] = [["open_todos", "Open to-dos"], ["blocked_todos", "Blocked to-dos"], ["overdue_todos", "Overdue to-dos"], ["done_7d", "To-dos finished in the last 7 days"]];
    if (!i.workspaceId) return labels.map(([k, l]) => unknown(k, l, src, "the company workspace could not be found"));
    try {
      const r = await read("todos", { action: "list", workspace_id: i.workspaceId, limit: 500 });
      const rows = listOf(r.j, "todos", "items");
      const total = Number((r.j as Record<string, unknown>)?.total);
      const note = Number.isFinite(total) && total > rows.length ? `first ${rows.length} of ${total}` : undefined;
      const open = rows.filter((t) => ["open", "in_progress", "blocked"].includes(String(t.status)));
      const blocked = open.filter((t) => t.status === "blocked");
      const dated = open.filter((t) => Number.isFinite(ts(t.due_date)));
      const overdue = dated.filter((t) => ts(t.due_date) < i.now);
      const done7 = rows.filter((t) => t.status === "done" && i.now - ts(t.completed_at ?? t.updated_at) <= WEEK);
      return [
        known("open_todos", "Open to-dos", src, open.length, r.at, note),
        known("blocked_todos", "Blocked to-dos", src, blocked.length, r.at, note),
        dated.length ? known("overdue_todos", "Overdue to-dos", src, overdue.length, r.at, `${dated.length} of ${open.length} open to-dos have a due date`)
          : unknown("overdue_todos", "Overdue to-dos", src, `none of the ${open.length} open to-dos has a due date`, r.at),
        known("done_7d", "To-dos finished in the last 7 days", src, done7.length, r.at, note),
      ];
    } catch (e) { return labels.map(([k, l]) => unknown(k, l, src, why(e))); }
  };

  // 2. The Company Autopilot board (no extra read: the cycle already has it).
  const boardKpis = (): Kpi[] => {
    const src = "Company Autopilot board (company MIND)";
    if (!i.board) return [unknown("board_open_work", "Open work on the autopilot board", src, "the board could not be read"), unknown("approvals_waiting", "Approvals waiting on the owner", src, "the board could not be read")];
    const waiting = i.board.filter((x) => isApproval(x) && x.status !== "done" && !x.auto.decided && !x.auto.dismissed && !x.auto.handled);
    return [known("board_open_work", "Open work on the autopilot board", src, i.board.filter(isOpenWork).length), known("approvals_waiting", "Approvals waiting on the owner", src, waiting.length)];
  };

  // 3. LIFE projects.
  const lifeKpis = async (): Promise<Kpi[]> => {
    const src = "LIFE project list (company MIND)";
    try {
      const r = await read("life", { action: "list", item_type: "project", limit: 200 });
      const rows = listOf(r.j, "items", "life_items");
      const open = rows.filter((p) => !p.is_completed && !["done", "completed", "archived"].includes(String(p.status ?? "").toLowerCase()));
      return [known("life_projects_open", "LIFE projects not completed", src, open.length, r.at, `${rows.length} projects in total`)];
    } catch (e) { return [unknown("life_projects_open", "LIFE projects not completed", src, why(e))]; }
  };

  // 4. Recent bot activity: agent entries and filed autopilot deliverables in the last 7 days.
  const entryKpis = async (): Promise<Kpi[]> => {
    const src = "company MIND entries (newest 100)";
    try {
      const r = await read("remember", { action: "list", type: "entry", limit: 100 });
      const rows = listOf(r.j, "entries", "items");
      const recent = rows.filter((x) => i.now - ts(x.created_at) <= WEEK && (x.kind === undefined || x.kind === "agent"));
      const capped = rows.length >= 100 && rows.every((x) => i.now - ts(x.created_at) <= WEEK);
      return [known("agent_entries_7d", "Agent and bot entries logged in the last 7 days", src, capped ? `${recent.length}+` : recent.length, r.at, capped ? "the newest 100 entries are all from this week" : undefined)];
    } catch (e) { return [unknown("agent_entries_7d", "Agent and bot entries logged in the last 7 days", src, why(e))]; }
  };
  const docKpis = async (): Promise<Kpi[]> => {
    const src = "company MIND documents (newest 200)";
    try {
      let n = 0, held = 0, fetched = at, older = false;
      for (let page = 1; page <= 2 && !older; page++) {
        const r = await read("documents", { action: "list", page, page_size: 100 });
        fetched = r.at;
        const docs = listOf(r.j, "documents");
        for (const d of docs) {
          const t = ts(d.created_at);
          if (Number.isFinite(t) && i.now - t > WEEK) { older = true; continue; }
          const tags = Array.isArray(d.tags) ? d.tags.map(String) : [];
          if (tags.includes("autopilot") && tags.includes("deliverable")) n++;
          if (tags.includes("autopilot") && tags.includes("held-draft")) held++;
        }
        if (docs.length < 100) break;
      }
      return [
        known("deliverables_7d", "Autopilot deliverables filed in the last 7 days", src, n, fetched, older ? undefined : "only the newest 200 documents were read"),
        known("held_drafts_7d", "Drafts held by the quality gate in the last 7 days", src, held, fetched),
      ];
    } catch (e) { return [unknown("deliverables_7d", "Autopilot deliverables filed in the last 7 days", src, why(e)), unknown("held_drafts_7d", "Drafts held by the quality gate in the last 7 days", src, why(e))]; }
  };

  // 5. The autopilot ledger.
  const ledgerKpis = (): Kpi[] => {
    const src = "autopilot cycle ledger (daebot.live)";
    const c = i.lastCycle;
    const status = c ? known("last_cycle", "Last cycle", src, `${c.key.replace(/^cycle:/, "")} ${c.status}${c.summary ? `: ${c.summary.replace(/\s+/g, " ").slice(0, 140)}` : ""}`) : unknown("last_cycle", "Last cycle", src, "no earlier cycle is recorded for this company");
    return [status, unknown("last_cycle_cost", "Last cycle model cost", src, "the autopilot does not record a per-cycle cost (daebot.live bills through the company's MIND plan)")];
  };

  const parts = await Promise.allSettled([todoKpis(), Promise.resolve(boardKpis()), lifeKpis(), entryKpis(), docKpis(), Promise.resolve(ledgerKpis())]);
  const kpis = parts.flatMap((p) => (p.status === "fulfilled" ? p.value : []));
  const measured = kpis.filter((k) => k.value !== null).length;
  return { company: i.company, at, kpis, measured, unknown: kpis.length - measured };
}

/** KPIs the cycle derives from what it already holds (the board); the rest come from a read of the company's own sources. */
export const LOCAL_KPIS = new Set(["board_open_work", "approvals_waiting"]);
/** How many KPIs a read of the company's sources measured. 0 means the sources told us nothing new: the cycle runs as before. */
export function sourced(s: KpiSnapshot): number { return s.kpis.filter((k) => k.value !== null && !LOCAL_KPIS.has(k.key)).length; }

/** A snapshot where nothing could be read (the step itself failed). */
export function emptySnapshot(company: string, now: number, reason: string): KpiSnapshot {
  const at = new Date(now).toISOString();
  return { company, at, kpis: [{ key: "snapshot", label: "KPI snapshot", value: null, unknown: reason.slice(0, 200), source: "the measure step", fetchedAt: at }], measured: 0, unknown: 1 };
}

const show = (k: Kpi): string => (k.value === null ? `UNKNOWN (${k.unknown ?? "no reason given"})` : `${k.value}${k.note ? ` (${k.note})` : ""}`);

/** The compact "Measured now" block the planning prompt and the cycle log carry. */
export function measuredBlock(s: KpiSnapshot, docId?: string): string {
  return [
    `Measured now (read-only KPI snapshot${docId ? ` ${docId}` : ""}, ${s.at}; ${s.measured} measured, ${s.unknown} UNKNOWN):`,
    ...s.kpis.map((k) => `- ${k.label}: ${show(k)}`),
  ].join("\n");
}

/** The "KPI snapshot" document filed in the company MIND. */
export function snapshotDoc(s: KpiSnapshot, cycle: string): string {
  const cell = (x: string) => x.replace(/\|/g, "/").replace(/\s+/g, " ");
  return [
    `# ${KPI_TITLE} - ${s.company} - ${s.at.slice(0, 16).replace("T", " ")} UTC`,
    `Taken read-only by the company autopilot at the start of cycle ${cycle}, before planning. ${s.measured} KPI${s.measured === 1 ? "" : "s"} measured, ${s.unknown} UNKNOWN.`,
    "| KPI | Value | Source | Fetched at |",
    "|---|---|---|---|",
    ...s.kpis.map((k) => `| ${cell(k.label)} | ${cell(show(k))} | ${cell(k.source)} | ${k.fetchedAt} |`),
    "UNKNOWN means no source the company owns could answer that number at this time; the reason is beside it. It is never estimated. The CEO plans from the measured numbers only.",
    "Turn this step off with AUTOPILOT_KPI=0 on the Daebot service.",
  ].join("\n\n");
}

/** The KPI an item's description cites ("KPI: ..."), for the cycle log. */
export function kpiCited(description: string): string | undefined {
  const m = /\bKPI:\s*([^\n]{3,200})/i.exec(description);
  return m ? m[1].trim() : undefined;
}
