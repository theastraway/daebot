// Daebot Studio: the user's bots as workers in an office. This module is the pure assembler behind GET /studio: it takes what the
// runtime already knows (bots, sessions, board rows, pending permission cards, bot_talk exchanges, the router chip) and returns one
// view the web draws as an isometric floor. Nothing here reads a file or calls the network, and no text from the model is trusted:
// every string is clipped to one line. Departments are the islands (a bot's `department`, "General" when unset; the main Daebot sits
// in the Manager office). The yellow "N waiting approval" badge counts what needs the user: a stopped board row (a question or an
// awaiting-decision item) and a pending permission card, per bot and per island.
import type { BoardRow, BoardStatus } from "../board/board.ts";
import type { TurnProof } from "../types.ts";
import type { Counter, Pipeline, StageStatus } from "./store.ts";
import { pipelineSummary } from "./store.ts";
import { islandFor, rulesLayout, SLOTS, STAT_LABEL } from "./layout.ts";
import type { StudioLayout } from "./layout.ts";
import type { HireProposal } from "../bots/hiring.ts";

export type BotStatus = "idle" | "working" | "blocked";
export type NeedKind = "question" | "decision" | "permission" | "hire";

export interface StudioBotIn { id: string; slug: string; name: string; color?: string; face?: string; department?: string; purpose?: string; reportsTo?: string }
export interface StudioSessionIn { id: string; title: string; updatedAt: number; bot?: string; peer?: string; running?: boolean }
/** A board row with the bot it belongs to (absent = a main session). */
export type StudioRowIn = BoardRow & { bot?: string };
export interface StudioPendingIn { id: string; sessionId: string; tool?: string }
export interface StudioExchangeIn { a: string; b: string; updatedAt: number; count: number; id?: string; hiddenAt?: number; last?: { from: string; text: string; at: number; kind: "message" | "reply" } }

export interface StudioInput {
  main: { name: string; color?: string; face?: string };
  bots: readonly StudioBotIn[];
  sessions: readonly StudioSessionIn[];
  rows: readonly StudioRowIn[];
  pending: readonly StudioPendingIn[];
  exchanges: readonly StudioExchangeIn[];
  chip: { mode: string; model: string; tier?: string };
  now: number;
  /** Counters a bot published with studio_counter, by bot id. */
  counters?: Record<string, Counter[]>;
  /** Staged pipelines by department slug (studio_pipeline). */
  pipelines?: Record<string, Pipeline>;
  /** The account's office layout (layout.ts). Absent: the rules layout of these bots. */
  layout?: StudioLayout;
  /** Timed routines of the main Daebot and the bots (the "Scheduled" filter). */
  scheduled?: readonly { id: string; name: string; bot: string; nextDueAt?: number; enabled: boolean }[];
  /** Pending hiring proposals (bots/hiring.ts): a needs-you item each, and a dashed node on the Org chart. */
  proposals?: readonly HireProposal[];
  /** Routine runs of the main Daebot and the bots (routines/store.ts run records). Scheduled reports live here, not on the board. */
  runs?: readonly StudioRunIn[];
  /** Routines with a run in flight right now. */
  runningRoutines?: readonly { bot: string; routine: string; name: string; at: number }[];
  /** Start of the owner's local day (ms). Absent: the last 24 hours. */
  dayStart?: number;
}
/** One routine run as the runtime recorded it. */
export interface StudioRunIn { bot: string; routine: string; name: string; at: number; status: string; model: boolean; ms?: number; threadId?: string; result?: string; filed?: number; title?: string }
/** A finished routine run as the Studio shows it: what the bot found, in one line, and where the full report is. */
export interface StudioResult { id: string; bot: string; botName: string; department: string; routine: string; name: string; at: number; status: "ok" | "error" | "interrupted"; headline: string; detail: string; threadId?: string; /** true: the run filed a report to MIND; false: it ran without filing; absent: not recorded (older runs). */ filed?: boolean }
/** A hiring proposal as the Studio shows it: the whole spec, so the owner approves exactly what will be made. */
export interface StudioHire { id: string; slug: string; name: string; purpose: string; reason: string; face?: string; color: string; department: string; reportsTo: string; by: string; byName: string; at: number; model?: string; instructions?: string; routines: string[] }
export interface StudioScheduled { id: string; name: string; bot: string; botName: string; department: string; nextDueAt: number }
export interface StudioPipelineView { department: string; stage: number; of: number; done: number; current?: string; status: StageStatus; marks: StageStatus[]; stages: Pipeline["stages"]; log: Pipeline["log"]; updatedAt: number }

export interface StudioTask { id: string; sessionId: string; sessionTitle: string; title: string; status: BoardStatus; question?: string; updatedAt: number; bot: string; botName: string; department: string; project?: string; peer?: boolean; inMind: boolean; /** The owner approved it on the Deliverables shelf. */ accepted?: boolean; /** The owner marked it done in the Today room (no review). */ closed?: boolean; /** Share of its session's plan that is done (ready to test), 0-100. */ progress: number }
export interface StudioNeed { kind: NeedKind; sessionId: string; title: string; question?: string; bot: string; botName: string; department: string; at: number; taskId?: string; pendingId?: string; /** kind "hire": the proposal. */ hire?: StudioHire }
export interface StudioBot { id: string; slug: string; name: string; color: string; face?: string; department: string; purpose: string; status: BotStatus; needs: number; task?: { id: string; sessionId: string; title: string; status: BoardStatus }; lastSeen: number; sessions: number; /** The last human turn of this bot's newest session (what ran, verified or not, the model). */ proof?: TurnProof; counters?: Counter[]; /** Its newest finished routine run (a report, or a failure), its next timed run, and a run in flight. */ latest?: StudioResult; next?: { name: string; at: number }; running?: { name: string; at: number }; /** Org chart: the id of the bot this one reports to (the main Daebot when unset; absent on the main Daebot). */ reportsTo?: string; /** What it is doing right now (activity.ts), added by the gateway from the live run events. */ activity?: import("./activity.ts").BotActivity }
/** A Life project seen on the board, with how its tasks stand (the left panel's progress bars). */
export interface StudioProject { id: string; name: string; total: number; done: number; working: number; waiting: number; next: number }
/** A bot_talk exchange for the Meeting room: who, how many messages, the last line. */
export interface StudioMeeting { id: string; a: string; b: string; aName: string; bName: string; updatedAt: number; count: number; /** The owner trashed it from the Today room at this time; a newer message brings it back. */ hiddenAt?: number; last?: { from: string; fromName: string; text: string; at: number; kind: "message" | "reply" } }
export interface StudioDepartment { slug: string; name: string; color: string; /** Palette key of the island (layout.ts) and its place on the iso grid around the Brain. */ palette: string; slot: number; u: number; v: number; /** The two card stats the layout picked, with values. */ stats: { key: string; label: string; value: number }[]; source: string; bots: string[]; counts: { done: number; working: number; next: number; waiting: number }; needsYou: number; lead: string; /** The island's domain counters: the newest three its bots published. */ counters: Counter[]; /** Where its staged pipeline stands, when it has one. */ pipeline?: { stage: number; of: number; done: number; current?: string; status: StageStatus; marks: StageStatus[] } }
export interface StudioLink { a: string; b: string; count: number; at: number }
export interface StudioView {
  at: number;
  name: string;
  chip: { mode: string; model: string; tier?: string };
  departments: StudioDepartment[];
  bots: StudioBot[];
  tasks: StudioTask[];
  /** The Deliverables shelf: finished tasks (ready to test) the owner has not approved yet, newest first. */
  deliverables: StudioTask[];
  /** The owner's company goals with their progress (studio/goals.ts); filled by the runtime. */
  goals?: import("./goals.ts").StudioGoal[];
  needsYou: StudioNeed[];
  links: StudioLink[];
  projects: StudioProject[];
  meetings: StudioMeeting[];
  pipelines: StudioPipelineView[];
  scheduled: StudioScheduled[];
  /** Pending hiring proposals, newest first. */
  proposals: StudioHire[];
  layout: { v: number; renderer: string; builtBy: string; builtAt: number; updatedAt: number; rooms: string[] };
  /** The owner's day so far: work finished (tasks ready to test plus routine runs that finished ok), sessions that moved, routine runs and reports filed. */
  today: { completed: number; moved: number; runs: number; filed: number; failed: number; since: number };
  brain: { bots: number; sessions: number; tasks: number; inMind: number; decisions: number; working: number; waiting: number };
  /** Finished routine runs, newest first: what the bots found. */
  results: StudioResult[];
}

/** The rules panel of the token team room: how Daebot spends tokens and when it stops to ask. Plain text, the same on every deployment. */
export const PROTOCOL_RULES: readonly string[] = [
  "Size the ask first: trivial and small you do now; standard and large start with a Gate 1 plan the user confirms.",
  "Keep the main session small: repo searches, test runs and lookups go to a worker bot or the cheap tier, not the main context.",
  "error.repeats(2): after the second failure of the same tool, ask the advisor once before a third try.",
  "before(done): a standard or large build gets an advisor pass before its final answer (DAEBOT_CONSULT_BEFORE_DONE).",
  "Never say done, fixed, live or merged without a receipt from this turn; otherwise the answer ships with the unverified footer.",
  "Gate 2: anything outward, public, pushed, merged or deployed waits for the user's explicit go on that action.",
];

/** GET /studio/team: the token team's bill and the rules in play. Cost shapes come from provider/learned.ts costSummary. */
export interface TeamView {
  at: number;
  mode: string;
  consultBeforeDone: boolean;
  tiers: { tier: string; model: string; use: string; effort?: string }[];
  frontierSpentUsd: number;
  frontierCapUsd: number;
  today: import("../provider/learned.ts").CostSummary;
  all: import("../provider/learned.ts").CostSummary;
  session?: import("../provider/learned.ts").CostSummary;
  protocol: readonly string[];
  guards: { id: string; effect: string; tool: string; scope: string }[];
}

export const MAIN_ID = "main";
export const MANAGER_DEPT = { slug: "manager-office", name: "Manager office" } as const;
export const GENERAL_DEPT = { slug: "general", name: "General" } as const;
export const MAX_DEPARTMENT = 40;
export const MAX_TASKS = 80;
export const MAX_NEEDS = 40;
export const MAX_MEETINGS = 20;
export const MAX_DELIVERABLES = 30;
export const MAX_LOG_SHOWN = 30;
export const MAX_RESULTS = 30;
const RESULT_STATUSES = new Set(["ok", "error", "interrupted"]);
const DATE_RE = /\b(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.? \d{1,2}(?:, \d{4})?|\d{4}-\d{2}-\d{2})\b/;

/** Start of the local day of `now` in an IANA time zone (falls back to the last 24 hours when the zone is unknown). */
export function dayStartIn(tz: string, now: number): number {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(now)).map((p) => [p.type, p.value]));
    const into = (Number(parts.hour) % 24) * 3600_000 + Number(parts.minute) * 60_000 + Number(parts.second) * 1000 + (now % 1000);
    return now - into;
  } catch { return now - DAY_MS; }
}

/** What a run found, as a title and one line under it, from its record. New runs carry `title`; older ones are read from the reply. */
export function runHeadline(r: { title?: string; result?: string; status?: string }): { headline: string; detail: string } {
  let t = String(r.result ?? "");
  const ev = t.indexOf("[Evidence:");
  if (ev >= 0) t = t.slice(0, ev);
  t = t.replace(/_?\(I couldn't confirm[^)]*\)_?/gi, " ")
    .replace(/\*{0,2}(?:MIND|SURFACE)\u2713\*{0,2}\s*(?:\*{0,2}#c\d+\*{0,2})?/g, " ")
    .replace(/(^|\s)#c\d+\b/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`>|]+/g, " ").replace(/\s+/g, " ").trim()
    .replace(/^#+\s*/, "");
  // Drop the agent's own chatter before the report ("Now I have the sources. Let me compile...").
  for (let i = 0; i < 3; i++) t = t.replace(/^(?:now |let me |i'll |i will |i have |okay|ok[,.]|perfect|great|done[.!]|good morning)[^.!?]*[.!?]\s*/i, "");
  if (r.status && r.status !== "ok") return { headline: oneLine(t.replace(/\*\*/g, ""), 160) || "The run did not finish", detail: "" };
  let head = r.title ? oneLine(r.title, 160) : "", rest = t;
  if (head) {
    const plainT = t.replace(/\*\*/g, "").replace(/(^|\s)#{1,6}\s+/g, " ").replace(/\s+/g, " ").trim();
    rest = plainT.toLowerCase().startsWith(head.toLowerCase()) ? plainT.slice(head.length) : plainT;
  } else {
    const bold = t.indexOf("**");
    const d = DATE_RE.exec(t.slice(0, 110));
    if (bold >= 12 && bold <= 140) { head = t.slice(0, bold); rest = t.slice(bold); }
    else if (d && d.index + d[0].length >= 10) { head = t.slice(0, d.index + d[0].length); rest = t.slice(d.index + d[0].length); }
    else { const m = /^(.{20,150}?[.!?])\s/.exec(t); head = m ? m[1] : t.slice(0, 150); rest = t.slice(head.length); }
  }
  const clean = (x: string) => x.replace(/\*\*/g, "").replace(/(^|\s)#{1,6}\s+/g, " ").replace(/\s+/g, " ").replace(/^[\s:;,.\-\u2013\u2014]+/, "").trim();
  head = clean(head).replace(/[\s:\-\u2013\u2014]+$/, "");
  // "Confirmed: the document "Travel Deals - 2026-12-22" is filed" reads better as the document's own name.
  const doc = /^(?:confirmed:?\s*)?(?:the\s+)?(?:document|report|entry)\s+["\u201c]([^"\u201d]{6,120})["\u201d]?/i.exec(head);
  if (doc) head = doc[1].trim();
  head = head.replace(/\s+(?:is\s+|was\s+)?(?:filed|saved|exists)\s+(?:in|to)\s+(?:your\s+|his\s+|her\s+|my\s+(?:bot\s+)?)?MIND\b.*$/i, "").trim();
  const r2 = clean(rest);
  const sent = /^(.{30,200}?[.!?])(\s|$)/.exec(r2);
  let detail = sent ? sent[1] : r2;
  // A title that is only a label and a date ("Morning Brief - Sunday, December 27") says nothing: lead with what it found.
  const bare = head.replace(new RegExp(DATE_RE.source, "g"), " ").replace(/\b(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b,?/g, " ").replace(/[\s,:\-\u2013\u2014|]+/g, " ").trim();
  const words = detail.split(/\s+/).filter(Boolean);
  const prose = words.length >= 6 && words.filter((w) => /^[a-z]/.test(w)).length >= words.length / 3;
  const table = /\|/.test(String(r.result ?? "").slice(0, 400));
  if (head !== bare && bare.split(" ").length <= 3 && prose && !table && /^[A-Za-z0-9$\u00c0-\u024f]/.test(detail)) {
    const after = r2.slice(r2.indexOf(detail) + detail.length).trim();
    const s2 = /^(.{20,200}?[.!?])(\s|$)/.exec(after);
    head = detail.replace(/[.;]$/, ""); detail = s2 ? s2[1] : "";
    head = head.replace(/^\d+\.\s*/, "").replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, "");
  }
  if (table || /^["\u201c\u201d]/.test(detail)) detail = "";
  // Raw ISO dates read as file names: "Travel Deals - 2026-12-22" -> "Travel Deals · Dec 22".
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  head = head.replace(/\s+[-\u2013\u2014|]\s+(?=\d{4}-\d{2}-\d{2}\b)/g, " \u00b7 ").replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m, _y, mo, d) => (Number(mo) >= 1 && Number(mo) <= 12 ? `${MON[Number(mo) - 1]} ${Number(d)}` : m));
  // "No pick No pick today." - a label the reply repeats straight away is said once.
  head = head.replace(/^(\S.{3,39}?)[\s:.\-\u2013\u2014]+(?=\1\b)/i, "");
  return { headline: oneLine(head, 160), detail: oneLine(detail, 200) };
}

/** A headline without the bot's own name and the date in front ("Card Scout - 2026-12-27 - X" reads "X" under Card Scout's name). */
export function trimHeadline(headline: string, botName: string): string {
  const name = botName.trim();
  if (!name || !headline.toLowerCase().startsWith(name.toLowerCase())) return headline;
  const rest = headline.slice(name.length).replace(/^\s*[-:\u2013\u2014|\u00b7]\s*/, "").replace(new RegExp(`^${DATE_RE.source}\\s*[-:\\u2013\\u2014|\\u00b7]\\s*`), "");
  if (rest === headline.slice(name.length) || rest.length < 8) return headline;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Did a run file its report to MIND? true/false when recorded or plainly said; undefined when the record does not tell. */
export function runFiled(r: { filed?: number; result?: string }): boolean | undefined {
  if (typeof r.filed === "number") return r.filed > 0;
  const t = String(r.result ?? "");
  if (/\bmind_(remember|save_typed) (ok|create)/i.test(t) || /\bfiled (in|to|into) (your |his |her )?MIND\b/i.test(t) || /\b(document|report)\b[^.]{0,80}\b(filed|exists in MIND|saved in MIND)\b/i.test(t)) return true;
  return undefined;
}
export const DAY_MS = 24 * 60 * 60 * 1000;
/** A bot with an in-progress row touched this recently counts as working even when no turn is in flight right now. */
export const WORKING_WINDOW_MS = 10 * 60 * 1000;
const DEFAULT_COLOR = "#ffd25a";
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const STATUS_ORDER: Record<BoardStatus, number> = { stopped: 0, in_progress: 1, not_started: 2, ready_to_test: 3, cancelled: 4 };

// eslint-disable-next-line no-control-regex
const oneLine = (v: unknown, max: number): string => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** A department name as the user typed it, clipped to one line; empty when it is blank. */
export function cleanDepartment(v: unknown): string {
  return oneLine(v, MAX_DEPARTMENT);
}

/** A reportsTo value: a bot slug or "main"; empty when it is not one. */
export function cleanReportsTo(v: unknown): string {
  if (typeof v !== "string") return "";
  const t = v.trim().toLowerCase();
  return /^[a-z0-9-]{1,32}$/.test(t) ? t : "";
}

/** true when making `slug` report to `to` closes a loop (walking up from `to` reaches `slug`). */
export function reportsCycle(bots: readonly { slug: string; reportsTo?: string }[], slug: string, to: string): boolean {
  const up = new Map(bots.map((b) => [b.slug, b.reportsTo]));
  let cur: string | undefined = to;
  for (let i = 0; cur && cur !== "main" && i <= bots.length; i++) { if (cur === slug) return true; cur = up.get(cur); }
  return false;
}

/** The island key of a department name: lower-case, dashes, never empty. */
export function departmentSlug(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return s || GENERAL_DEPT.slug;
}

const safeColor = (c: unknown): string => (typeof c === "string" && COLOR_RE.test(c.trim()) ? c.trim().toLowerCase() : DEFAULT_COLOR);

/** The user's "needs you" items on the board: a stopped row is a question, or an awaiting decision when a peer raised it. */
export function needsOfRows(rows: readonly StudioRowIn[], who: (bot: string | undefined) => { bot: string; botName: string; department: string }): StudioNeed[] {
  const out: StudioNeed[] = [];
  for (const r of rows) {
    if (!r || r.status !== "stopped" || r.closedAt) continue; // marked done (or trashed) in the Today room: nothing waits on the user
    const w = who(r.bot);
    out.push({ kind: r.peer ? "decision" : "question", sessionId: r.sessionId, title: oneLine(r.title, 140), ...(r.question ? { question: oneLine(r.question, 300) } : {}), bot: w.bot, botName: w.botName, department: w.department, at: r.updatedAt, taskId: r.id });
  }
  return out;
}

/** One account's line in the desktop Portfolio (GET /api/sync/portfolio): counts only, no names of bots or tasks. */
export function portfolioSummary(v: Pick<StudioView, "bots" | "needsYou" | "today" | "proposals">): { bots: number; working: number; needsYou: number; doneToday: number; proposed: number } {
  return { bots: v.bots.filter((b) => b.id !== MAIN_ID).length, working: v.bots.filter((b) => b.status === "working").length, needsYou: v.needsYou.length, doneToday: v.today.completed, proposed: (v.proposals ?? []).length };
}

/** The whole floor from the runtime's facts. Pure; the same input always gives the same view. */
export function assembleStudio(raw: StudioInput): StudioView {
  // A task the owner trashed in the Today room is gone from the whole Studio (it stays on the session's board, closed).
  const input: StudioInput = { ...raw, rows: raw.rows.filter((r) => !(r && r.closedAs === "trash")) };
  const now = input.now;
  const byBot = new Map<string, StudioBotIn>();
  for (const b of input.bots) byBot.set(b.id, b);
  const layout = input.layout ?? rulesLayout(input.bots.map((b) => ({ id: b.id, name: b.name, department: b.department, purpose: b.purpose })), now);
  const islandBy = new Map(layout.islands.map((i) => [i.slug, i]));
  const deptOf = (b: StudioBotIn | undefined): { slug: string; name: string } => {
    if (!b) return MANAGER_DEPT;
    const slug = islandFor(layout, { id: b.id, name: b.name, department: b.department, purpose: b.purpose });
    const isl = islandBy.get(slug);
    return isl ? { slug, name: isl.name } : GENERAL_DEPT;
  };
  const who = (bot: string | undefined) => {
    const b = bot ? byBot.get(bot) : undefined;
    if (bot && !b) return { bot, botName: "a deleted bot", department: GENERAL_DEPT.slug };
    return { bot: b ? b.id : MAIN_ID, botName: b ? oneLine(b.name, 80) : oneLine(input.main.name, 80) || "Daebot", department: deptOf(b).slug };
  };
  // Sessions per bot: how many, the latest touch, and whether a turn is in flight.
  const sessionsOf = new Map<string, { n: number; last: number; running: boolean }>();
  const sessionBot = new Map<string, string>();
  const sess = new Map<string, StudioSessionIn>();
  for (const s of input.sessions) {
    if (!s || typeof s.id !== "string" || s.peer) continue;
    const key = s.bot && byBot.has(s.bot) ? s.bot : s.bot ? "" : MAIN_ID;
    if (!key) continue;
    sessionBot.set(s.id, key);
    sess.set(s.id, s);
    const cur = sessionsOf.get(key) ?? { n: 0, last: 0, running: false };
    cur.n++; cur.last = Math.max(cur.last, s.updatedAt || 0); cur.running = cur.running || !!s.running;
    sessionsOf.set(key, cur);
  }
  // Tasks: every board row with its owner, newest and most urgent first.
  const tasks: StudioTask[] = [];
  const seen = new Set<string>();
  for (const r of input.rows) {
    if (!r || typeof r.sessionId !== "string" || typeof r.id !== "string") continue;
    const key = `${r.sessionId}/${r.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const w = who(r.bot);
    tasks.push({ id: r.id, sessionId: r.sessionId, sessionTitle: oneLine(r.sessionTitle, 120), title: oneLine(r.title, 140), status: r.status, ...(r.question ? { question: oneLine(r.question, 300) } : {}), updatedAt: r.updatedAt || 0, bot: w.bot, botName: w.botName, department: w.department, ...(r.project?.name ? { project: oneLine(r.project.name, 120) } : {}), ...(r.peer ? { peer: true } : {}), ...(r.acceptedAt && r.status === "ready_to_test" ? { accepted: true } : {}), ...(r.closedAs === "done" ? { closed: true } : {}), inMind: !!r.lifeId, progress: 0 });
  }
  // Progress of a task: how much of its session's plan is ready to test.
  const plan = new Map<string, { n: number; done: number }>();
  for (const t of tasks) { if (t.status === "cancelled") continue; const p = plan.get(t.sessionId) ?? { n: 0, done: 0 }; p.n++; if (t.status === "ready_to_test") p.done++; plan.set(t.sessionId, p); }
  for (const t of tasks) { const p = plan.get(t.sessionId); t.progress = t.status === "ready_to_test" ? 100 : p && p.n ? Math.round((100 * p.done) / p.n) : 0; }
  tasks.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.updatedAt - a.updatedAt);
  // Needs you: stopped rows, then pending permission cards (attributed to the session's bot).
  const needs = needsOfRows(input.rows, who);
  for (const p of input.pending) {
    if (!p || typeof p.sessionId !== "string") continue;
    const owner = sessionBot.get(p.sessionId);
    const w = who(owner === MAIN_ID ? undefined : owner);
    needs.push({ kind: "permission", sessionId: p.sessionId, title: p.tool ? `Permission: ${oneLine(p.tool, 60)}` : "Permission to run a tool", bot: w.bot, botName: w.botName, department: w.department, at: now, pendingId: p.id });
  }
  needs.sort((a, b) => b.at - a.at);
  const needsBy = new Map<string, number>();
  for (const n of needs) needsBy.set(n.bot, (needsBy.get(n.bot) ?? 0) + 1);
  // Hiring proposals wait on the user too, but the proposer is not blocked by one (its status stays what its work says).
  const proposals: StudioHire[] = (input.proposals ?? []).filter((p) => p && p.status === "pending" && p.spec && typeof p.spec.slug === "string").map((p) => {
    const s = p.spec;
    return { id: oneLine(p.id, 20), slug: oneLine(s.slug, 32), name: oneLine(s.name, 80), purpose: oneLine(s.purpose, 300), reason: oneLine(p.reason, 300), ...(s.face ? { face: oneLine(s.face, 20) } : {}), color: safeColor(s.color), department: oneLine(s.department, MAX_DEPARTMENT) || GENERAL_DEPT.name, reportsTo: cleanReportsTo(s.reports_to) || MAIN_ID, by: p.by === MAIN_ID || byBot.has(p.by) ? p.by : MAIN_ID, byName: oneLine(p.byName, 80), at: p.at || 0, ...(s.model ? { model: oneLine(s.model, 130) } : {}), ...(typeof s.instructions === "string" && s.instructions.trim() ? { instructions: s.instructions.slice(0, 8192) } : {}), routines: (s.routines ?? []).map((r) => oneLine((r as { name?: unknown }).name, 80)).filter(Boolean) };
  }).sort((a, b) => b.at - a.at);
  for (const p of proposals) { const w = who(p.by === MAIN_ID ? undefined : p.by); needs.push({ kind: "hire", sessionId: "", title: `Hire ${p.name}`, question: p.reason, bot: w.bot, botName: w.botName, department: w.department, at: p.at, hire: p }); }
  needs.sort((a, b) => b.at - a.at);
  // Bots, the main Daebot first (it is the manager).
  // Org chart: a bot's manager by id. Unset, unknown, itself or part of a loop: the main Daebot.
  const bySlug = new Map(input.bots.map((b) => [b.slug, b]));
  const managerOf = (b: StudioBotIn): string => {
    const to = b.reportsTo && b.reportsTo !== "main" ? bySlug.get(b.reportsTo) : undefined;
    if (!to || to.id === b.id || reportsCycle(input.bots, b.slug, to.slug)) return MAIN_ID;
    return to.id;
  };
  const countersOf = (bot: string): Counter[] => (input.counters?.[bot] ?? []).filter((c) => c && typeof c.name === "string" && Number.isFinite(c.value)).map((c) => ({ name: oneLine(c.name, 32), value: c.value, at: c.at || 0, ...(c.note ? { note: oneLine(c.note, 80) } : {}) }));
  const proofFor = (bot: string): TurnProof | undefined => {
    let best: TurnProof | undefined;
    for (const r of input.rows) { const owner = r?.bot ?? MAIN_ID; if (owner !== bot || !r.proof) continue; if (!best || r.proof.at > best.at) best = r.proof; }
    return best;
  };
  const taskFor = (bot: string): StudioBot["task"] => {
    const t = tasks.find((x) => x.bot === bot && x.status !== "cancelled");
    return t ? { id: t.id, sessionId: t.sessionId, title: t.title, status: t.status } : undefined;
  };
  // Routine runs: the reports the bots filed on their own schedule (they never reach the board, so they are counted here).
  const runBot = (id: string): string => (id === MAIN_ID || !id ? MAIN_ID : byBot.has(id) ? id : "");
  const results: StudioResult[] = [];
  for (const r of input.runs ?? []) {
    if (!r || !r.model || !RESULT_STATUSES.has(r.status) || typeof r.at !== "number") continue;
    const b = runBot(r.bot);
    if (!b) continue;
    const w = who(b === MAIN_ID ? undefined : b);
    const hl = runHeadline(r);
    const filed = r.status === "ok" ? runFiled(r) : false;
    results.push({ id: `${oneLine(r.routine, 40)}:${r.at}`, bot: w.bot, botName: w.botName, department: w.department, routine: oneLine(r.routine, 40), name: oneLine(r.name, 120), at: r.at, status: r.status as StudioResult["status"], headline: trimHeadline(hl.headline, w.botName) || oneLine(r.name, 120), detail: hl.detail, ...(r.threadId ? { threadId: oneLine(r.threadId, 80) } : {}), ...(filed !== undefined ? { filed } : {}) });
  }
  results.sort((a, b) => b.at - a.at);
  const since = typeof input.dayStart === "number" && input.dayStart <= now ? input.dayStart : now - DAY_MS;
  const runningBy = new Map<string, { name: string; at: number }>();
  for (const r of input.runningRoutines ?? []) { const b = r && runBot(r.bot); if (b && !runningBy.has(b)) runningBy.set(b, { name: oneLine(r.name, 120), at: r.at || now }); }
  const latestOf = (bot: string): StudioResult | undefined => results.find((x) => x.bot === bot && x.status === "ok") ?? results.find((x) => x.bot === bot);
  const nextOf = (bot: string): { name: string; at: number } | undefined => {
    let best: { name: string; at: number } | undefined;
    for (const r of input.scheduled ?? []) if (r && r.enabled && typeof r.nextDueAt === "number" && r.nextDueAt >= now - 60_000 && runBot(r.bot) === bot && (!best || r.nextDueAt < best.at)) best = { name: oneLine(r.name, 120), at: r.nextDueAt };
    return best;
  };
  const extrasOf = (bot: string) => { const l = latestOf(bot), n = nextOf(bot), r = runningBy.get(bot); return { ...(l ? { latest: l } : {}), ...(n ? { next: n } : {}), ...(r ? { running: r } : {}) }; };
  const statusOf = (bot: string): BotStatus => {
    if (needsBy.get(bot)) return "blocked";
    const s = sessionsOf.get(bot);
    if (s?.running || runningBy.has(bot)) return "working";
    if (tasks.some((t) => t.bot === bot && t.status === "in_progress" && now - t.updatedAt <= WORKING_WINDOW_MS)) return "working";
    return "idle";
  };
  const bots: StudioBot[] = [];
  const mainSessions = sessionsOf.get(MAIN_ID);
  bots.push({ id: MAIN_ID, slug: MAIN_ID, name: oneLine(input.main.name, 80) || "Daebot", color: safeColor(input.main.color), ...(input.main.face ? { face: input.main.face } : {}), department: MANAGER_DEPT.slug, purpose: "Your main Daebot: plans, builds, verifies and directs your bots.", status: statusOf(MAIN_ID), needs: needsBy.get(MAIN_ID) ?? 0, ...(taskFor(MAIN_ID) ? { task: taskFor(MAIN_ID) } : {}), lastSeen: mainSessions?.last ?? 0, sessions: mainSessions?.n ?? 0, ...(proofFor(MAIN_ID) ? { proof: proofFor(MAIN_ID) } : {}), ...(countersOf(MAIN_ID).length ? { counters: countersOf(MAIN_ID) } : {}), ...extrasOf(MAIN_ID) });
  for (const b of [...input.bots].sort((x, y) => oneLine(x.name, 80).localeCompare(oneLine(y.name, 80)))) {
    const s = sessionsOf.get(b.id);
    bots.push({ id: b.id, slug: b.slug, name: oneLine(b.name, 80), color: safeColor(b.color), ...(b.face ? { face: b.face } : {}), department: deptOf(b).slug, purpose: oneLine(b.purpose, 140), status: statusOf(b.id), needs: needsBy.get(b.id) ?? 0, ...(taskFor(b.id) ? { task: taskFor(b.id) } : {}), lastSeen: s?.last ?? 0, sessions: s?.n ?? 0, ...(proofFor(b.id) ? { proof: proofFor(b.id) } : {}), ...(countersOf(b.id).length ? { counters: countersOf(b.id) } : {}), ...extrasOf(b.id), reportsTo: managerOf(b) });
  }
  // Departments: the Manager office first, then the user's, alphabetically; General last when it exists.
  const depts = new Map<string, StudioDepartment>();
  const dept = (slug: string, name: string, color: string): StudioDepartment => {
    let d = depts.get(slug);
    if (!d) {
      const isl = islandBy.get(slug);
      const slot = isl ? isl.slot : Math.min(SLOTS.length - 1, depts.size + 1);
      d = { slug, name: isl ? isl.name : name, color, palette: isl ? isl.color : "indigo", slot, u: SLOTS[slot].u, v: SLOTS[slot].v, stats: [], source: isl ? isl.source : "general", bots: [], counts: { done: 0, working: 0, next: 0, waiting: 0 }, needsYou: 0, lead: "", counters: [] };
      depts.set(slug, d);
    }
    return d;
  };
  // Islands the user added stand even with nobody on them yet.
  for (const i of layout.islands) if (i.source === "user") dept(i.slug, i.name, DEFAULT_COLOR);
  for (const b of bots) {
    const src = b.id === MAIN_ID ? undefined : byBot.get(b.id);
    const d0 = deptOf(src);
    const d = dept(d0.slug, d0.name, b.color);
    d.bots.push(b.id);
    if (!d.lead) d.lead = b.id;
  }
  for (const t of tasks) {
    const d = depts.get(t.department) ?? dept(GENERAL_DEPT.slug, GENERAL_DEPT.name, DEFAULT_COLOR);
    if (t.status === "ready_to_test") d.counts.done++;
    else if (t.status === "in_progress") d.counts.working++;
    else if (t.status === "not_started") d.counts.next++;
  }
  for (const n of needs) { const d = depts.get(n.department) ?? dept(GENERAL_DEPT.slug, GENERAL_DEPT.name, DEFAULT_COLOR); d.counts.waiting++; d.needsYou++; }
  for (const d of depts.values()) {
    d.counters = d.bots.flatMap((id) => countersOf(id)).sort((a, b) => b.at - a.at).slice(0, 3);
    const p = input.pipelines?.[d.slug];
    if (p && Array.isArray(p.stages) && p.stages.length) { const s = pipelineSummary(p); d.pipeline = { stage: s.stage, of: s.of, done: s.done, ...(s.current ? { current: s.current } : {}), status: s.status, marks: s.marks }; }
  }
  // Scheduled: timed routines, soonest first.
  const scheduled: StudioScheduled[] = (input.scheduled ?? []).filter((r) => r && r.enabled && typeof r.nextDueAt === "number").map((r) => { const w = who(r.bot === MAIN_ID ? undefined : r.bot); return { id: oneLine(r.id, 40), name: oneLine(r.name, 120), bot: w.bot, botName: w.botName, department: w.department, nextDueAt: r.nextDueAt! }; }).sort((a, b) => a.nextDueAt - b.nextDueAt).slice(0, 40);
  // The two card stats of each island, as the layout picked them.
  const botDept = new Map(bots.map((b) => [b.id, b.department]));
  const msgBy = new Map<string, number>();
  for (const x of input.exchanges) { if (!x) continue; for (const p of new Set([botDept.get(x.a) ?? "", botDept.get(x.b) ?? ""])) if (p) msgBy.set(p, (msgBy.get(p) ?? 0) + Math.max(0, x.count | 0)); }
  for (const d of depts.values()) {
    const keys = islandBy.get(d.slug)?.stats ?? [];
    const val = (k: string): number => {
      if (k === "sessions") return d.bots.reduce((n, id) => n + (bots.find((b) => b.id === id)?.sessions ?? 0), 0);
      if (k === "messages") return msgBy.get(d.slug) ?? 0;
      if (k === "routines") return scheduled.filter((r) => r.department === d.slug).length;
      if (k === "in_mind") return tasks.filter((t) => t.department === d.slug && t.inMind).length;
      if (k === "waiting") return d.needsYou;
      if (k === "today") return tasks.filter((t) => t.department === d.slug && t.status === "ready_to_test" && now - t.updatedAt <= DAY_MS).length;
      if (k.startsWith("counter:")) { const n = k.slice(8).toLowerCase(); const c = d.bots.flatMap((id) => countersOf(id)).filter((x) => x.name.toLowerCase() === n).sort((a, b) => b.at - a.at)[0]; return c ? c.value : 0; }
      return 0;
    };
    d.stats = keys.map((k) => ({ key: k, label: k.startsWith("counter:") ? k.slice(8) : STAT_LABEL[k] ?? k, value: val(k) }));
  }
  const pipelines: StudioPipelineView[] = Object.values(input.pipelines ?? {}).filter((p) => p && Array.isArray(p.stages) && p.stages.length).map((p) => {
    const s = pipelineSummary(p);
    return { department: p.department, stage: s.stage, of: s.of, done: s.done, ...(s.current ? { current: s.current } : {}), status: s.status, marks: s.marks, stages: p.stages, log: p.log.slice(-MAX_LOG_SHOWN), updatedAt: p.updatedAt };
  }).sort((a, b) => b.updatedAt - a.updatedAt);
  const departments = [...depts.values()].sort((a, b) => a.slot - b.slot);
  // Links: bot_talk traffic between islands, from the exchange list (party ids are bot ids or "main").
  const linkBy = new Map<string, StudioLink>();
  for (const x of input.exchanges) {
    if (!x || typeof x.a !== "string" || typeof x.b !== "string") continue;
    const da = who(x.a === MAIN_ID ? undefined : x.a).department, db = who(x.b === MAIN_ID ? undefined : x.b).department;
    const [p, q] = da <= db ? [da, db] : [db, da];
    const key = `${p}|${q}`;
    const cur = linkBy.get(key) ?? { a: p, b: q, count: 0, at: 0 };
    cur.count += Math.max(0, x.count | 0); cur.at = Math.max(cur.at, x.updatedAt || 0);
    linkBy.set(key, cur);
  }
  const links = [...linkBy.values()].sort((a, b) => b.at - a.at).slice(0, 60);
  // Meetings: the exchanges themselves, newest first, with names (for the Meeting room and the communication log).
  const nameOf = (p: string): string => who(p === MAIN_ID ? undefined : p).botName;
  const meetings: StudioMeeting[] = input.exchanges.filter((x) => x && typeof x.id === "string" && typeof x.a === "string" && typeof x.b === "string")
    .sort((p, q) => (q.updatedAt || 0) - (p.updatedAt || 0)).slice(0, MAX_MEETINGS)
    .map((x) => ({ id: x.id!, a: x.a, b: x.b, aName: nameOf(x.a), bName: nameOf(x.b), updatedAt: x.updatedAt || 0, count: Math.max(0, x.count | 0), ...(x.hiddenAt && x.hiddenAt > 0 ? { hiddenAt: x.hiddenAt } : {}),
      ...(x.last ? { last: { from: x.last.from, fromName: nameOf(x.last.from), text: oneLine(x.last.text, 200), at: x.last.at || 0, kind: x.last.kind === "reply" ? "reply" as const : "message" as const } } : {}) }));
  // Projects: every Life project named on the board, with its tasks' standing.
  const projBy = new Map<string, StudioProject>();
  for (const r of input.rows) {
    if (!r?.project?.id || !r.project.name || r.status === "cancelled") continue;
    const id = oneLine(r.project.id, 80);
    const p = projBy.get(id) ?? { id, name: oneLine(r.project.name, 120), total: 0, done: 0, working: 0, waiting: 0, next: 0 };
    p.total++;
    if (r.status === "ready_to_test") p.done++; else if (r.status === "in_progress") p.working++; else if (r.status === "stopped") p.waiting++; else p.next++;
    projBy.set(id, p);
  }
  const projects = [...projBy.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)).slice(0, 20);
  const runsToday = results.filter((x) => x.at >= since);
  const today = {
    completed: tasks.filter((t) => (t.status === "ready_to_test" || t.closed) && t.updatedAt >= since).length + runsToday.filter((x) => x.status === "ok").length,
    moved: [...sess.values()].filter((s) => (s.updatedAt || 0) >= since).length,
    runs: runsToday.length,
    filed: runsToday.filter((x) => x.filed).length,
    failed: runsToday.filter((x) => x.status !== "ok").length,
    since,
  };
  return {
    at: now,
    name: oneLine(input.main.name, 80) || "Daebot",
    chip: { mode: oneLine(input.chip.mode, 20), model: oneLine(input.chip.model, 120), ...(input.chip.tier ? { tier: oneLine(input.chip.tier, 20) } : {}) },
    departments, bots,
    tasks: tasks.slice(0, MAX_TASKS),
    needsYou: needs.slice(0, MAX_NEEDS),
    deliverables: tasks.filter((t) => t.status === "ready_to_test" && !t.accepted && !t.closed && !t.peer).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_DELIVERABLES),
    links, projects, meetings, pipelines, today, scheduled, proposals,
    results: results.slice(0, MAX_RESULTS),
    layout: { v: layout.v, renderer: layout.renderer, builtBy: layout.builtBy, builtAt: layout.builtAt, updatedAt: layout.updatedAt, rooms: [...layout.rooms] },
    brain: {
      bots: input.bots.length, sessions: sessionBot.size, tasks: tasks.filter((t) => t.status !== "cancelled").length,
      inMind: tasks.filter((t) => t.inMind).length + results.filter((x) => x.filed).length, decisions: tasks.filter((t) => t.peer).length,
      working: bots.filter((b) => b.status === "working").length, waiting: needs.length,
    },
  };
}
