// Studio state of ONE owner, on disk: the counters a bot publishes for its island ("applications 389") and the staged pipelines of
// departments (style, design, system, build, review in the Altair "design studio" screenshot). Written only by the studio tools
// (studio_counter, studio_pipeline) that the model calls, so every string is clipped to one line and nothing here is trusted as
// instructions. One JSON file per owner under DATA_DIR/studio, 0600, read once and rewritten on every change.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readdirSync } from "node:fs";
import { migrateLayout } from "./layout.ts";
import type { StudioLayout } from "./layout.ts";
import { randomBytes } from "node:crypto";
import { MAX_GOALS, MAX_GOAL_PROJECTS, cleanDate, cleanProjectRef, mergeGoalRows } from "./goals.ts";
import type { WireGoal } from "./goals.ts";

export const MAX_COUNTERS = 3;
export const MAX_STAGES = 8;
export const MAX_LOG = 30;
export const STAGE_STATUSES = ["todo", "running", "done", "failed"] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];

export interface Counter { name: string; value: number; note?: string; at: number }
export interface Stage { name: string; skill?: string; bot?: string; status: StageStatus; at: number; note?: string }
export interface LogEntry { at: number; stage: string; status: StageStatus; by: string; skill?: string; note?: string }
export interface Pipeline { department: string; stages: Stage[]; log: LogEntry[]; createdAt: number; updatedAt: number }
/** A teammate in the office: a MIND account the owner added (Studio 7, People). The username is the key; MIND owns the account itself. */
export interface StudioPerson { username: string; label: string; avatar?: string; role?: string; department?: string; addedAt: number; lastAt?: number }
/** A person row as stored and synced: `updatedAt` = the last content change anywhere, `deletedAt` = removed (a tombstone, so the removal reaches every device). */
export interface WirePerson extends StudioPerson { updatedAt: number; deletedAt?: number }
type StoredPerson = StudioPerson & { updatedAt?: number; deletedAt?: number };
interface File { v: 1; counters: Record<string, Counter[]>; pipelines: Record<string, Pipeline>; layout?: unknown; people?: StoredPerson[]; goals?: WireGoal[] }
export const MAX_PEOPLE = 50;
const USERNAME_OK = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

// eslint-disable-next-line no-control-regex
const oneLine = (v: unknown, max: number): string => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const seg = (s: string): string => s.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80) || "_";
const slug = (s: string): string => oneLine(s, 48).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

const publicPerson = (x: StoredPerson): StudioPerson => {
  const { updatedAt: _u, deletedAt: _d, ...rest } = x;
  return { ...rest };
};
const stamp = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
/** A row from another device, checked like a local add (one-line text, https avatar, a valid username). */
function cleanWire(raw: unknown): StoredPerson | undefined {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return undefined;
  const username = oneLine(r.username, 64).replace(/^@/, "");
  if (!USERNAME_OK.test(username)) return undefined;
  const updatedAt = stamp(r.updatedAt), addedAt = stamp(r.addedAt) || updatedAt;
  if (!updatedAt) return undefined;
  const label = oneLine(r.label, 80) || username;
  if (stamp(r.deletedAt)) return { username, label, addedAt, updatedAt, deletedAt: stamp(r.deletedAt) };
  const avatar = oneLine(r.avatar, 400), role = oneLine(r.role, 40), department = oneLine(r.department, 40);
  return { username, label, addedAt, ...(/^https:\/\//.test(avatar) ? { avatar } : {}), ...(role ? { role } : {}), ...(department ? { department } : {}), ...(stamp(r.lastAt) ? { lastAt: stamp(r.lastAt) } : {}), updatedAt };
}

export class StudioError extends Error { code: string; constructor(code: string, message: string) { super(message); this.code = code; } }

export class StudioStore {
  private file: string;
  private data: File;
  private now: () => number;
  constructor(o: { dir: string; owner: string; now?: () => number }) {
    this.file = join(o.dir, `${seg(o.owner)}.json`);
    this.now = o.now ?? (() => Date.now());
    this.data = this.read();
  }
  private read(): File {
    try {
      const j = JSON.parse(readFileSync(this.file, "utf8"));
      if (j && j.v === 1 && typeof j === "object") return { v: 1, counters: j.counters && typeof j.counters === "object" ? j.counters : {}, pipelines: j.pipelines && typeof j.pipelines === "object" ? j.pipelines : {}, ...(j.layout ? { layout: j.layout } : {}), ...(Array.isArray(j.people) ? { people: j.people } : {}), ...(Array.isArray(j.goals) ? { goals: j.goals } : {}) };
    } catch { /* fresh */ }
    return { v: 1, counters: {}, pipelines: {} };
  }
  private save(): void {
    const dir = join(this.file, "..");
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  // ---- the office layout (layout.ts): raw here, validated and migrated by the caller ----
  rawLayout(): unknown { return this.data.layout ? structuredClone(this.data.layout) : undefined; }
  setLayout(l: StudioLayout | undefined): void { if (l) this.data.layout = structuredClone(l); else delete this.data.layout; this.save(); }

  // ---- people (Studio 7): the owner's teammates, MIND accounts shown in the office. One list per account: every change stamps
  // `updatedAt` and a removal leaves a tombstone (`deletedAt`), so /api/sync/people can merge the desktop, the web and the phone (later change wins). ----
  /** The live teammates (tombstones left out), without the sync stamps. */
  people(): StudioPerson[] { return (this.data.people ?? []).filter((x) => !x.deletedAt).map(publicPerson); }
  /** Every row with its stamps, tombstones included: what travels on /api/sync/people. */
  wirePeople(): WirePerson[] { return (this.data.people ?? []).map((x) => ({ ...x, updatedAt: x.updatedAt ?? x.addedAt })); }
  /** Merges rows from another device: per username the later `updatedAt` wins (a tie keeps the tombstone, then the larger row), `lastAt` is the latest seen. Returns true when anything here changed. */
  mergePeople(rows: unknown): boolean {
    if (!Array.isArray(rows)) return false;
    const list = this.data.people ?? [];
    let changed = false;
    for (const raw of rows.slice(0, MAX_PEOPLE * 4)) {
      const w = cleanWire(raw);
      if (!w) continue;
      const i = list.findIndex((x) => x.username.toLowerCase() === w.username.toLowerCase());
      if (i < 0) { if (w.deletedAt || list.filter((x) => !x.deletedAt).length < MAX_PEOPLE) { list.push(w); changed = true; } continue; }
      const cur = list[i];
      const curAt = cur.updatedAt ?? cur.addedAt;
      const lastAt = Math.max(cur.lastAt ?? 0, w.lastAt ?? 0) || undefined;
      const wAt = w.updatedAt ?? 0;
      const wins = wAt > curAt || (wAt === curAt && (!!w.deletedAt && !cur.deletedAt || (!!w.deletedAt === !!cur.deletedAt && JSON.stringify(w) > JSON.stringify(cur))));
      const next: StoredPerson = wins ? { ...w, addedAt: Math.min(cur.addedAt, w.addedAt) } : { ...cur };
      if (lastAt) next.lastAt = lastAt; else delete next.lastAt;
      if (JSON.stringify(next) !== JSON.stringify(cur)) { list[i] = next; changed = true; }
    }
    if (changed) { this.data.people = list; this.save(); }
    return changed;
  }
  /** Adds or updates a teammate by MIND username. Only one line of text per field; the avatar must be an https URL. */
  addPerson(raw: { username?: unknown; label?: unknown; avatar?: unknown; role?: unknown; department?: unknown }): StudioPerson[] {
    const username = oneLine(raw.username, 64).replace(/^@/, "");
    if (!USERNAME_OK.test(username)) throw new StudioError("bad_username", "a teammate needs their MIND username");
    const list = this.data.people ?? [];
    const i = list.findIndex((x) => x.username.toLowerCase() === username.toLowerCase());
    const prev = i >= 0 && !list[i].deletedAt ? list[i] : undefined;
    if (!prev && list.filter((x) => !x.deletedAt).length >= MAX_PEOPLE) throw new StudioError("too_many", `an office holds at most ${MAX_PEOPLE} people`);
    const avatar = oneLine(raw.avatar, 400);
    const now = this.now();
    const p: StoredPerson = {
      username, label: oneLine(raw.label, 80) || prev?.label || username, addedAt: prev?.addedAt ?? now,
      ...(/^https:\/\//.test(avatar) ? { avatar } : prev?.avatar ? { avatar: prev.avatar } : {}),
      ...(raw.role !== undefined ? (oneLine(raw.role, 40) ? { role: oneLine(raw.role, 40) } : {}) : prev?.role ? { role: prev.role } : {}),
      ...(raw.department !== undefined ? (oneLine(raw.department, 40) ? { department: oneLine(raw.department, 40) } : {}) : prev?.department ? { department: prev.department } : {}),
      ...(prev?.lastAt ? { lastAt: prev.lastAt } : {}),
      updatedAt: Math.max(now, (i >= 0 ? (list[i].updatedAt ?? 0) + 1 : 0)),
    };
    if (i >= 0) list[i] = p; else list.push(p);
    this.data.people = list;
    this.save();
    return this.people();
  }
  removePerson(username: unknown): StudioPerson[] {
    const u = oneLine(username, 64).replace(/^@/, "").toLowerCase();
    const list = this.data.people ?? [];
    const i = list.findIndex((x) => x.username.toLowerCase() === u && !x.deletedAt);
    if (i < 0) throw new StudioError("no_person", "that person is not in your office");
    const now = this.now();
    list[i] = { username: list[i].username, label: list[i].label, addedAt: list[i].addedAt, updatedAt: Math.max(now, (list[i].updatedAt ?? 0) + 1), deletedAt: now };
    this.data.people = list;
    this.save();
    return this.people();
  }
  /** Marks the last time the owner handed something to this person (sorts the team list). Not a content change: it merges as the latest seen. */
  touchPerson(username: unknown): void {
    const u = oneLine(username, 64).replace(/^@/, "").toLowerCase();
    const p = (this.data.people ?? []).find((x) => x.username.toLowerCase() === u && !x.deletedAt);
    if (!p) return;
    p.lastAt = this.now();
    this.save();
  }

  // ---- goals (the Goals room): a few company goals, each linking the Projects-room projects that serve it. Stamped and tombstoned like
  // people, so /api/sync/people carries them across devices (later change wins). ----
  /** The live goals (tombstones left out), oldest first. */
  goals(): WireGoal[] { return (this.data.goals ?? []).filter((g) => !g.deletedAt).map((g) => structuredClone(g)); }
  /** Every row with its stamps, tombstones included: what travels on /api/sync/people. */
  wireGoals(): WireGoal[] { return structuredClone(this.data.goals ?? []); }
  mergeGoals(rows: unknown): boolean {
    const list = this.data.goals ?? [];
    const changed = mergeGoalRows(list, rows);
    if (changed) { this.data.goals = list; this.save(); }
    return changed;
  }
  /** Adds a goal (no id) or changes one (title, target date YYYY-MM-DD or "" to clear, measurable target or "" to clear). */
  saveGoal(raw: { id?: unknown; title?: unknown; target?: unknown; measure?: unknown }): WireGoal[] {
    const list = this.data.goals ?? [];
    const now = this.now();
    const id = oneLine(raw.id, 32);
    const i = id ? list.findIndex((g) => g.id === id && !g.deletedAt) : -1;
    if (id && i < 0) throw new StudioError("no_goal", "that goal does not exist any more");
    const prev = i >= 0 ? list[i] : undefined;
    const title = raw.title !== undefined ? oneLine(raw.title, 120) : prev?.title ?? "";
    if (!title) throw new StudioError("bad_title", "a goal needs a short title, e.g. \"Reach $10k MRR\"");
    if (raw.target !== undefined && oneLine(raw.target, 10) && !cleanDate(raw.target)) throw new StudioError("bad_target", "the target date must be YYYY-MM-DD");
    const target = raw.target !== undefined ? cleanDate(raw.target) : prev?.target ?? "";
    const measure = raw.measure !== undefined ? oneLine(raw.measure, 80) : prev?.measure ?? "";
    if (!prev && list.filter((g) => !g.deletedAt).length >= MAX_GOALS) throw new StudioError("too_many", `keep it to ${MAX_GOALS} goals or fewer; remove one first`);
    const g: WireGoal = { id: prev?.id ?? `g_${randomBytes(6).toString("hex")}`, title, ...(target ? { target } : {}), ...(measure ? { measure } : {}), projects: prev?.projects ?? [], createdAt: prev?.createdAt ?? now, updatedAt: Math.max(now, (prev?.updatedAt ?? 0) + 1) };
    if (prev) list[i] = g; else list.push(g);
    this.data.goals = list;
    this.save();
    return this.goals();
  }
  removeGoal(id: unknown): WireGoal[] {
    const list = this.data.goals ?? [];
    const i = list.findIndex((g) => g.id === oneLine(id, 32) && !g.deletedAt);
    if (i < 0) throw new StudioError("no_goal", "that goal does not exist any more");
    const now = this.now();
    list[i] = { id: list[i].id, title: list[i].title, projects: [], createdAt: list[i].createdAt, updatedAt: Math.max(now, list[i].updatedAt + 1), deletedAt: now };
    this.save();
    return this.goals();
  }
  /** Links a project to one goal (and off any other goal); goal null unlinks it. A project serves one goal at a time. */
  linkProject(goalId: unknown, project: unknown): WireGoal[] {
    const ref = cleanProjectRef(project);
    if (!ref) throw new StudioError("bad_project", "the project needs its MIND id and name");
    const list = this.data.goals ?? [];
    const gid = goalId === null || goalId === undefined || goalId === "" ? "" : oneLine(goalId, 32);
    if (gid && !list.some((g) => g.id === gid && !g.deletedAt)) throw new StudioError("no_goal", "that goal does not exist any more");
    const target = gid ? list.find((g) => g.id === gid && !g.deletedAt) : undefined;
    if (target && !target.projects.some((p) => p.id === ref.id) && target.projects.length >= MAX_GOAL_PROJECTS) throw new StudioError("too_many", `a goal links at most ${MAX_GOAL_PROJECTS} projects`);
    const now = this.now();
    for (const [i, g] of list.entries()) {
      if (g.deletedAt) continue;
      const has = g.projects.find((p) => p.id === ref.id);
      if (g.id === gid ? has && has.name === ref.name : !has) continue;
      const rest = g.projects.filter((p) => p.id !== ref.id);
      list[i] = { ...g, projects: g.id === gid ? [...rest, ref] : rest, updatedAt: Math.max(now, g.updatedAt + 1) };
    }
    this.data.goals = list;
    this.save();
    return this.goals();
  }

  // ---- counters ----
  counters(botId: string): Counter[] { return [...(this.data.counters[botId] ?? [])]; }
  allCounters(): Record<string, Counter[]> { const out: Record<string, Counter[]> = {}; for (const [k, v] of Object.entries(this.data.counters)) out[k] = [...v]; return out; }
  /** Sets one named counter of a bot (at most MAX_COUNTERS per bot; a new name beyond that is refused). `value` null removes it. */
  setCounter(botId: string, name: unknown, value: unknown, note?: unknown): Counter[] {
    const n = oneLine(name, 32);
    if (!n) throw new StudioError("bad_name", "the counter needs a short name");
    const list = this.data.counters[botId] ?? [];
    const i = list.findIndex((c) => c.name.toLowerCase() === n.toLowerCase());
    if (value === null) { if (i >= 0) list.splice(i, 1); this.data.counters[botId] = list; this.save(); return [...list]; }
    const v = typeof value === "number" ? value : Number(String(value ?? "").replace(/[,\s]/g, ""));
    if (!Number.isFinite(v)) throw new StudioError("bad_value", "the counter value must be a number");
    const c: Counter = { name: n, value: Math.round(v * 100) / 100, at: this.now(), ...(oneLine(note, 80) ? { note: oneLine(note, 80) } : {}) };
    if (i >= 0) list[i] = c;
    else if (list.length >= MAX_COUNTERS) throw new StudioError("too_many", `a bot shows at most ${MAX_COUNTERS} counters; remove one (value null) or reuse a name: ${list.map((x) => x.name).join(", ")}`);
    else list.push(c);
    this.data.counters[botId] = list;
    this.save();
    return [...list];
  }

  // ---- pipelines ----
  pipeline(department: string): Pipeline | undefined { const p = this.data.pipelines[slug(department)]; return p ? structuredClone(p) : undefined; }
  pipelines(): Record<string, Pipeline> { return structuredClone(this.data.pipelines); }
  /** Defines (or replaces) a department's staged pipeline. Stages reset to todo; the log keeps the definition line. */
  define(department: unknown, stages: unknown, by: string): Pipeline {
    const d = slug(String(department ?? ""));
    if (!d) throw new StudioError("bad_department", "the pipeline needs a department name");
    if (!Array.isArray(stages) || !stages.length) throw new StudioError("bad_stages", "stages must be a list like [{name, skill?, bot?}]");
    if (stages.length > MAX_STAGES) throw new StudioError("bad_stages", `at most ${MAX_STAGES} stages`);
    const now = this.now();
    const seen = new Set<string>();
    const list: Stage[] = [];
    for (const raw of stages) {
      const s = (raw && typeof raw === "object" ? raw : { name: raw }) as Record<string, unknown>;
      const name = oneLine(s.name, 40);
      if (!name) throw new StudioError("bad_stages", "every stage needs a name");
      if (seen.has(name.toLowerCase())) throw new StudioError("bad_stages", `stage "${name}" is listed twice`);
      seen.add(name.toLowerCase());
      list.push({ name, status: "todo", at: now, ...(oneLine(s.skill, 48) ? { skill: oneLine(s.skill, 48).toLowerCase() } : {}), ...(oneLine(s.bot, 32) ? { bot: oneLine(s.bot, 32).toLowerCase() } : {}) });
    }
    const prev = this.data.pipelines[d];
    const p: Pipeline = { department: d, stages: list, log: [...(prev?.log ?? []), { at: now, stage: "(pipeline)", status: "todo" as const, by: oneLine(by, 32), note: `defined ${list.length} stages: ${list.map((s) => s.name).join(" → ")}` }].slice(-MAX_LOG), createdAt: prev?.createdAt ?? now, updatedAt: now };
    this.data.pipelines[d] = p;
    this.save();
    return structuredClone(p);
  }
  /** Moves one stage (by name or 1-based number) to a status and logs it. Starting a stage marks earlier todo stages done only if told (strict by default: it just sets that stage). */
  advance(department: unknown, stage: unknown, status: unknown, by: string, note?: unknown): Pipeline {
    const d = slug(String(department ?? ""));
    const p = this.data.pipelines[d];
    if (!p) throw new StudioError("no_pipeline", `no pipeline for "${d}": define one first (action define)`);
    const st = String(status ?? "").toLowerCase() as StageStatus;
    if (!STAGE_STATUSES.includes(st)) throw new StudioError("bad_status", `status must be one of ${STAGE_STATUSES.join(", ")}`);
    const key = oneLine(stage, 40);
    const idx = /^\d+$/.test(key) ? Number(key) - 1 : p.stages.findIndex((s) => s.name.toLowerCase() === key.toLowerCase());
    const s = p.stages[idx];
    if (!s) throw new StudioError("no_stage", `no stage "${key}"; the stages are ${p.stages.map((x, i) => `${i + 1} ${x.name}`).join(", ")}`);
    const now = this.now();
    s.status = st; s.at = now;
    const nt = oneLine(note, 160);
    if (nt) s.note = nt; else delete s.note;
    p.log = [...p.log, { at: now, stage: s.name, status: st, by: oneLine(by, 32), ...(s.skill ? { skill: s.skill } : {}), ...(nt ? { note: nt } : {}) }].slice(-MAX_LOG);
    p.updatedAt = now;
    this.save();
    return structuredClone(p);
  }
  remove(department: unknown): boolean {
    const d = slug(String(department ?? ""));
    if (!this.data.pipelines[d]) return false;
    delete this.data.pipelines[d];
    this.save();
    return true;
  }
}

/** Where a pipeline stands: the current stage (first not done), how many are done, and the whole list for the island. */
export function pipelineSummary(p: Pipeline): { stage: number; of: number; done: number; current?: string; status: StageStatus; marks: StageStatus[] } {
  const done = p.stages.filter((s) => s.status === "done").length;
  const cur = p.stages.findIndex((s) => s.status !== "done");
  const current = cur >= 0 ? p.stages[cur] : undefined;
  return { stage: cur >= 0 ? cur + 1 : p.stages.length, of: p.stages.length, done, ...(current ? { current: current.name } : {}), status: current ? current.status : "done", marks: p.stages.map((s) => s.status) };
}

/**
 * Boot sweep (runs in-process when the gateway starts, never on a schedule): carries every stored office layout under `dir` forward to
 * this build's schema and renderer. Desks are placed again on each account's next read, when its bots are at hand.
 */
export function migrateAllLayouts(dir: string, now = Date.now()): { files: number; migrated: number } {
  let names: string[] = [];
  try { names = readdirSync(dir).filter((n) => n.endsWith(".json")); } catch { return { files: 0, migrated: 0 }; }
  let migrated = 0;
  for (const n of names) {
    const file = join(dir, n);
    try {
      const j = JSON.parse(readFileSync(file, "utf8"));
      if (!j || j.v !== 1 || !j.layout) continue;
      const r = migrateLayout(j.layout, undefined, now);
      if (!r.migrated) continue;
      j.layout = r.layout;
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(j), { mode: 0o600 });
      renameSync(tmp, file);
      migrated++;
    } catch { /* an unreadable file is left alone */ }
  }
  return { files: names.length, migrated };
}
