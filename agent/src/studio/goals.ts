// Company goals: the top of the goal → project → task trail (Studio "Goals" room). The owner sets a few goals (a title, an optional target
// date, an optional measurable target such as "$10k MRR"); each Projects-room project (a MIND LIFE project) can be linked to one goal. A goal's
// progress is what its projects carry: the bots' board tasks filed under those projects plus the project's MIND to-dos (done / all), and what
// is blocked or waiting on the owner. Stored per owner in the studio store and synced across devices with the teammates (sync/people.ts):
// every row carries `updatedAt` and a removal is a tombstone, so the later change wins on every device. Pure helpers only; no I/O here.
import type { StudioRowIn } from "./index.ts";

export const MAX_GOALS = 12;
export const MAX_GOAL_PROJECTS = 20;
export const MAX_GOAL_NEEDS = 5;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const GOAL_ID_RE = /^g_[a-z0-9]{6,24}$/;
const PROJECT_ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/;

export interface GoalProjectRef { id: string; name: string }
export interface Goal { id: string; title: string; target?: string; measure?: string; projects: GoalProjectRef[]; createdAt: number }
/** A goal as stored and synced: `updatedAt` = its last change anywhere, `deletedAt` = removed (a tombstone). */
export interface WireGoal extends Goal { updatedAt: number; deletedAt?: number }
/** A project's MIND to-do rollup (GET /projects/:id/progress, the same counts the Projects room shows). */
export interface GoalRollup { total: number; done: number; in_progress?: number; blocked?: number; waiting_on_reply?: number }
export interface GoalCounts { total: number; done: number; working: number; blocked: number; waiting: number }
/** A goal with its progress, as the Studio view, the Goals room and the bots' studio_goals tool see it. */
export interface StudioGoal extends GoalCounts {
  id: string; title: string; target?: string; measure?: string; updatedAt: number;
  /** done / total, 0-100 (0 when nothing is filed under it yet). */
  pct: number;
  /** The target date has passed and the goal is not at 100%. */
  late: boolean;
  projects: (GoalProjectRef & GoalCounts)[];
  /** Board tasks under its projects that wait on the owner (a question or a decision). */
  needs: { title: string; sessionId: string; taskId: string; bot?: string }[];
}

// eslint-disable-next-line no-control-regex
export const oneLine = (v: unknown, max: number): string => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const stamp = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** "YYYY-MM-DD" or "" (anything else, including impossible dates, is dropped). */
export function cleanDate(v: unknown): string {
  const s = oneLine(v, 10);
  if (!DATE_RE.test(s)) return "";
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : "";
}

/** A project link: an id MIND would accept and a one-line name. */
export function cleanProjectRef(raw: unknown): GoalProjectRef | undefined {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return undefined;
  const id = oneLine(r.id, 80);
  if (!PROJECT_ID_RE.test(id)) return undefined;
  return { id, name: oneLine(r.name, 120) || id };
}

/** A goal row from another device (or an old file), checked like a local save. */
export function cleanWireGoal(raw: unknown): WireGoal | undefined {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return undefined;
  const id = oneLine(r.id, 32);
  const updatedAt = stamp(r.updatedAt);
  if (!GOAL_ID_RE.test(id) || !updatedAt) return undefined;
  const title = oneLine(r.title, 120);
  const createdAt = stamp(r.createdAt) || updatedAt;
  if (stamp(r.deletedAt)) return { id, title, projects: [], createdAt, updatedAt, deletedAt: stamp(r.deletedAt) };
  if (!title) return undefined;
  const target = cleanDate(r.target), measure = oneLine(r.measure, 80);
  const projects: GoalProjectRef[] = [];
  for (const p of Array.isArray(r.projects) ? r.projects.slice(0, MAX_GOAL_PROJECTS) : []) { const c = cleanProjectRef(p); if (c && !projects.some((x) => x.id === c.id)) projects.push(c); }
  return { id, title, ...(target ? { target } : {}), ...(measure ? { measure } : {}), projects, createdAt, updatedAt };
}

/**
 * Merges goal rows from another device into `list` (mutated): per id the later `updatedAt` wins; a tie keeps the tombstone, then the larger row.
 * Returns true when anything changed.
 */
export function mergeGoalRows(list: WireGoal[], rows: unknown): boolean {
  if (!Array.isArray(rows)) return false;
  let changed = false;
  for (const raw of rows.slice(0, MAX_GOALS * 4)) {
    const w = cleanWireGoal(raw);
    if (!w) continue;
    const i = list.findIndex((x) => x.id === w.id);
    if (i < 0) { if (w.deletedAt || list.filter((x) => !x.deletedAt).length < MAX_GOALS) { list.push(w); changed = true; } continue; }
    const cur = list[i];
    const wins = w.updatedAt > cur.updatedAt || (w.updatedAt === cur.updatedAt && ((!!w.deletedAt && !cur.deletedAt) || (!!w.deletedAt === !!cur.deletedAt && JSON.stringify(w) > JSON.stringify(cur))));
    if (wins && JSON.stringify(w) !== JSON.stringify(cur)) { list[i] = w; changed = true; }
  }
  return changed;
}

const zero = (): GoalCounts => ({ total: 0, done: 0, working: 0, blocked: 0, waiting: 0 });
const add = (a: GoalCounts, b: GoalCounts): void => { a.total += b.total; a.done += b.done; a.working += b.working; a.blocked += b.blocked; a.waiting += b.waiting; };

/**
 * Each goal with its progress. Board rows count by their LIFE project (done = ready to test, working = in progress, waiting = stopped on the
 * owner; cancelled rows do not count); `rollups` adds each project's MIND to-dos (done, in progress, blocked, waiting on a reply). `today` is
 * the owner's local date (YYYY-MM-DD) for the late flag.
 */
export function goalViews(goals: readonly (Goal & { updatedAt?: number; deletedAt?: number })[], rows: readonly StudioRowIn[], rollups: Record<string, GoalRollup | null | undefined> = {}, today = new Date().toISOString().slice(0, 10)): StudioGoal[] {
  const byProject = new Map<string, GoalCounts>();
  const needsBy = new Map<string, StudioGoal["needs"]>();
  const seen = new Set<string>();
  for (const r of rows) {
    const pid = r?.project?.id;
    if (!pid || r.status === "cancelled") continue;
    const key = `${r.sessionId}/${r.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const c = byProject.get(pid) ?? zero();
    c.total++;
    if (r.status === "ready_to_test") c.done++; else if (r.status === "in_progress") c.working++; else if (r.status === "stopped") c.waiting++;
    byProject.set(pid, c);
    if (r.status === "stopped") { const n = needsBy.get(pid) ?? []; n.push({ title: oneLine(r.title, 140), sessionId: r.sessionId, taskId: r.id, ...(r.bot ? { bot: r.bot } : {}) }); needsBy.set(pid, n); }
  }
  const out: StudioGoal[] = [];
  for (const g of goals) {
    if (g.deletedAt) continue;
    const sum = zero();
    const projects = g.projects.map((p) => {
      const c = { ...(byProject.get(p.id) ?? zero()) };
      const m = rollups[p.id];
      if (m) add(c, { total: num(m.total), done: num(m.done), working: num(m.in_progress), blocked: num(m.blocked), waiting: num(m.waiting_on_reply) });
      add(sum, c);
      return { ...p, ...c };
    });
    const pct = sum.total ? Math.round((100 * sum.done) / sum.total) : 0;
    const needs = g.projects.flatMap((p) => needsBy.get(p.id) ?? []).slice(0, MAX_GOAL_NEEDS);
    out.push({ id: g.id, title: g.title, ...(g.target ? { target: g.target } : {}), ...(g.measure ? { measure: g.measure } : {}), updatedAt: g.updatedAt ?? g.createdAt, ...sum, pct, late: !!g.target && g.target < today && pct < 100, projects, needs });
  }
  return out;
}

/** The goals as plain text for a bot planning against them (studio_goals). */
export function goalsText(goals: readonly StudioGoal[]): string {
  if (!goals.length) return "The owner has not set any company goals yet. Suggest two or three measurable ones before planning large work.";
  return goals.map((g, i) => {
    const head = `${i + 1}. ${g.title}${g.measure ? ` (target: ${g.measure})` : ""}${g.target ? ` by ${g.target}${g.late ? " (LATE)" : ""}` : ""}: ${g.pct}% (${g.done}/${g.total} done${g.working ? `, ${g.working} in progress` : ""}${g.blocked ? `, ${g.blocked} blocked` : ""}${g.waiting ? `, ${g.waiting} waiting on the owner` : ""})`;
    const ps = g.projects.length ? g.projects.map((p) => `   - project ${p.name} [${p.id}]: ${p.done}/${p.total} done${p.blocked ? `, ${p.blocked} blocked` : ""}${p.waiting ? `, ${p.waiting} waiting` : ""}`).join("\n") : "   - no project linked yet (link one in the Projects room)";
    const ns = g.needs.length ? `\n   waiting on the owner: ${g.needs.map((n) => n.title).join("; ")}` : "";
    return `${head}\n${ps}${ns}`;
  }).join("\n");
}

/** A MIND /projects/:id/progress answer as a rollup ({progress:{...}} or the counts themselves); null when it carries none. */
export function rollupOf(d: unknown): GoalRollup | null {
  const o = d && typeof d === "object" ? (d as Record<string, unknown>) : null;
  const p = (o && o.progress && typeof o.progress === "object" ? o.progress : o) as Record<string, unknown> | null;
  if (!p || typeof p.total !== "number") return null;
  return { total: num(p.total), done: num(p.done), in_progress: num(p.in_progress), blocked: num(p.blocked), waiting_on_reply: num(p.waiting_on_reply) };
}

/** The project ids linked to any live goal (the MIND rollups worth reading). */
export const linkedProjectIds = (goals: readonly (Goal & { deletedAt?: number })[]): string[] => [...new Set(goals.filter((g) => !g.deletedAt).flatMap((g) => g.projects.map((p) => p.id)))];
