// Company autopilot, the pure part: no network, no clock of its own, no model. Everything here is unit tested (test/autopilot).
//
// The autopilot is a CEO operating loop. Each cycle reads the company goals and the company board (MIND to-dos in one project of the
// company's own MIND), tops the board up with new work when it runs low (the CEO bot proposes it), picks the next highest-value items,
// hands each to the right bot by role, and logs every result back to the company MIND. Anything that would reach a real person or spend
// money is NEVER done by the loop: it becomes an item in the approval queue (a blocked "Approval needed" to-do) that the owner decides on.
// The kernel enforces the same rule underneath: autopilot turns run with origin "bot", which can never grant an outward-action confirmation.
import { createHash } from "node:crypto";
import { parseFiles } from "./prfile.ts";
import type { ExecRecord } from "./execute.ts";
import { liftUnconfirmed, unconfirmedNote } from "./unconfirmed.ts";

export type TodoStatus = "open" | "in_progress" | "blocked" | "done";

/** The autopilot's own fields, kept in a to-do's `spec.autopilot`. */
export interface AutoSpec {
  kind?: "work" | "approval";
  /** Dec 12 2026: this item already filed its missing input (OWNER INPUT NEEDED) as an owner ask; it files no second one */
  inputAsked?: boolean;
  role?: string;
  done?: string;            // definition of done
  value?: number;           // 1-5, business value the CEO gave it
  effort?: number;          // 1-5
  outward?: boolean;        // the work itself is an outward act (send, post, spend): it goes to the approval queue, never to a worker
  attempts?: number;
  bot?: string;             // slug of the bot it was last delegated to
  cycle?: string;           // cycle key that created it
  last?: string;            // one-line result of the last attempt
  // approval items
  action?: string;
  to?: string;
  draft?: string;
  why?: string;
  source?: string;          // to-do id the approval came from
  key?: string;             // dedupe key of the approval
  decided?: "approved" | "rejected";
  handled?: boolean;        // an approved item was handed back to its bot
  dismissed?: "noop" | "internal" | "duplicate" | "meta" | "expired" | "merged" | "gated" | "connected";   // closed by the autopilot: it never needed the owner
  gateWhy?: string;
  waitWhy?: string;         // Dec 12 2026: why the owner batch left this open decision on the board today ("cap: ..." or "packet: ...")         // Dec 12 2026: why the owner batch quality gate sent this decision back to the team (gate.ts)
  // decision load (v3)
  decidedBy?: "owner" | "ceo";  // who decided it: the CEO decides only in-policy items (internal, reversible, $0)
  decisionWhy?: string;
  theme?: string;           // owner decision theme (decisions.ts) or "setup"
  packet?: boolean;         // a merged decision: one approval that carries several queued steps
  children?: { id: string; action: string; to?: string; draft?: string; why?: string; bot?: string }[];
  handedIds?: string[];     // packet children already handed back after the owner approved
  mergedInto?: string;      // the packet a merged step now lives in
  splitFrom?: string;       // Dec 12 2026: the mixed packet this step was split out of (it is its own decision now)
  // owner groups (v4, owner.ts)
  coveredBy?: { company: string; todoId: string };   // this decision is listed in the owner-wide decision of its theme (another company)
  ownerWide?: { companies: string[]; steps: number }; // on the owner-wide decision: the sibling companies and steps it also carries
  recommend?: { pick: string; why: string; by?: "ceo" | "rule" };
  // quality gate (v3)
  grade?: { score: number; errors: number; unverified: number; reasons: string[]; attempt: number; passed: boolean };
  // launch checklist items (project "Launch", written by launch-a-business)
  human?: boolean;          // the owner does this one himself: never delegated, never counted as open work
  phase?: number;           // checklist phase 1-9: an earlier phase goes first when scores tie
  checklist?: string;       // checklist id, e.g. "launch-v1"
  // measure step (kpi.ts)
  kpi?: string;             // the KPI priority key this item was planned for ("kpi:grade", "baseline:<goal>")
  // rework (v3.1)
  reworks?: number;         // how many times a "rework the lowest-graded deliverable" item reworked this deliverable
  reworkOf?: string;        // on a rework item: the to-do id of the deliverable it reworked
  reworkBlocked?: string;
  needsRevision?: string;   // v7.4: why the last draft PR file was refused (cleared by the next attempt); Jan 1 2027: with the build log, shown in the next work prompt
  /** v7.5: the last cycle the grader gave no verdict on this item, with its raw reply (cleared by any verdict). */
  ungraded?: { cycle: string; why: string; raw: string };
  graderErrors?: number;    // v7.3: grader failures in a row on this item (no verdict after the format reminder); reset by any verdict   // this deliverable cannot pass without the owner (the reason): never picked for rework again
  /** Dec 14 2026: on a "Fix and re-queue" work item, the approval to-do the owner-batch gate sent back (the measure step delegates it first) */
  fixOf?: string;
  draftDoc?: string;        // MIND document id of the last draft (deliverable or held draft), so a rework can read it
  // execution lane (v5, execute.ts)
  executed?: ExecRecord[];
  // v6.1
  ownerAskOf?: string;      // on an approval converted from a board work item that was really an owner decision: that item's id
  fromApproval?: string;    // on board work made from an approved step: the approval to-do id (it is work, whatever its title quotes)  // what the loop carried out for this item (its EXECUTE steps, or the owner-approved step), with each outcome
}

export interface BoardItem {
  id: string;
  title: string;
  status: TodoStatus;
  priority?: string;
  description?: string;
  updatedAt?: number;
  createdAt?: number;
  /** MIND's completion_note: what a done to-do says about itself (the note given when it was completed). */
  completionNote?: string;
  completedAt?: number;
  /** MIND's working notes. While the item is open they are its current state; once it is done they are only history. */
  notes?: string;
  auto: AutoSpec;
  spec: Record<string, unknown>;
}

export interface BotLite { id: string; slug: string; name: string; purpose: string }

export interface PlannedItem { title: string; description: string; done: string; role: string; value: number; effort: number; outward: boolean; priority: "low" | "medium" | "high" | "urgent" }

export interface Approval { action: string; to: string; draft: string; why: string }

export interface WorkResult { status: "done" | "partial" | "blocked"; summary: string; body: string; approvals: Approval[]; kernelStopped: boolean; /** sentences the receipt gate marked (unconfirmed.ts) */ unconfirmed?: string[] }

export const MAX_ATTEMPTS = 3;
export const PLAN_MAX = 5;
export const MIN_OPEN = 4;
export const PROJECT_TITLE = "Company Autopilot";
/** The launch checklist project (launch-a-business): its to-dos are on the board beside the Company Autopilot ones. */
export const LAUNCH_PROJECT_TITLE = "Launch";
export const GOALS_TITLE = "Company goals";
export const APPROVAL_PREFIX = "Approval needed: ";
/** One page of a board read (MIND's default page is 100 to-dos; a busy board passes that in days). */
export const BOARD_LIMIT = 500;

// ------------------------------------------------------------------------------------------------ helpers
const clampInt = (v: unknown, lo: number, hi: number, dflt: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
// eslint-disable-next-line no-control-regex
const line = (v: unknown, max: number): string => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const block = (v: unknown, max: number): string => String(v ?? "").replace(/\r/g, "").trim().slice(0, max);

/**
 * Jan 2 2027 (to-do 113bc032): workers sometimes write a multi-line field YAML-style ("body: |" or "draft: >-", then indented lines).
 * MIND for Science's first loop PR (mind-for-science#12) opened with a lone "|" and every line indented by two spaces. A field whose
 * first line is only a YAML block marker loses the marker, and its lines lose their shared indent. Anything else is left as it is.
 */
export function unYamlBlock(lines: string[]): string[] {
  if (!lines.length || !/^\s*[|>][+-]?\s*$/.test(lines[0])) return lines;
  const rest = lines.slice(1);
  const pads = rest.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length);
  const cut = pads.length ? Math.min(...pads) : 0;
  return rest.map((l) => l.slice(Math.min(cut, /^[ \t]*/.exec(l)![0].length)));
}

/** Title compared for duplicates: lowercase words only. */
export function normTitle(s: string): string {
  return s.toLowerCase().replace(/^approval needed:\s*/, "").replace(/[^a-z0-9]+/g, " ").trim();
}

/** Two titles are the same work when their word sets mostly overlap (the model rewords freely). */
export function sameWork(a: string, b: string): boolean {
  const na = normTitle(a), nb = normTitle(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const stop = new Set(["the", "a", "an", "and", "of", "for", "to", "in", "on", "with", "draft", "write", "create", "build", "plan"]);
  const wa = new Set(na.split(" ").filter((w) => !stop.has(w))), wb = new Set(nb.split(" ").filter((w) => !stop.has(w)));
  if (!wa.size || !wb.size) return false;
  let both = 0;
  for (const w of wa) if (wb.has(w)) both++;
  return both / Math.min(wa.size, wb.size) >= 0.8 && both >= 2;
}

// ------------------------------------------------------------------------------------------------ the board
/** A MIND to-do row (GET /todos) as the loop wants it. Rows that are not objects or have no id are dropped. */
export function toBoardItem(row: unknown): BoardItem | undefined {
  const r = row as Record<string, any> | null;
  if (!r || typeof r !== "object") return undefined;
  const id = String(r.todo_id ?? r.task_id ?? r.id ?? "");
  if (!id) return undefined;
  const st = String(r.status ?? "open");
  const status: TodoStatus = st === "in_progress" || st === "blocked" || st === "done" ? st : st === "completed" ? "done" : "open";
  const spec = r.spec && typeof r.spec === "object" && !Array.isArray(r.spec) ? (r.spec as Record<string, unknown>) : {};
  const auto = spec.autopilot && typeof spec.autopilot === "object" ? (spec.autopilot as AutoSpec) : {};
  const t = (v: unknown): number | undefined => { const n = Date.parse(String(v ?? "")); return Number.isFinite(n) ? n : undefined; };
  return { id, title: line(r.title, 200), status, priority: r.priority ? String(r.priority) : undefined, description: r.description ? String(r.description) : undefined, updatedAt: t(r.updated_at), createdAt: t(r.created_at),
    completionNote: typeof r.completion_note === "string" && r.completion_note.trim() ? r.completion_note.trim() : undefined,
    completedAt: t(r.completed_at),
    // a mind_todos read hands a done row's notes over as notes_before_done (mind/todo-reading.ts)
    notes: typeof r.notes === "string" && r.notes.trim() ? r.notes.trim() : typeof r.notes_before_done === "string" && r.notes_before_done.trim() ? r.notes_before_done.trim() : undefined,
    auto, spec };
}

/**
 * What a board item says about where it stands. A done item is judged by its completion note (then the loop's own last outcome),
 * never by working notes written before it was completed; an open item by the loop's last outcome, then its notes.
 * Dec 8 2026 (AstraHQ 154bf958): done with a 9.5/10 grade, but its notes still said "Not shipped yet ...".
 */
export function itemOutcome(i: BoardItem): string {
  if (i.status === "done") return i.completionNote || i.auto.last || "";
  return i.auto.last || i.notes || "";
}

export const isApproval = (i: BoardItem): boolean => i.auto.kind === "approval" || i.title.startsWith(APPROVAL_PREFIX);
export const isOpenWork = (i: BoardItem): boolean => !isApproval(i) && !i.auto.human && (i.status === "open" || i.status === "in_progress");

// ------------------------------------------------------------------------------------------------ out-of-date work
// Jan 2 2027 (to-do 113bc032): MIND for Science's board held 85 open items, most of them a day's artifact for a day long gone ("Compile
// and file Dec 25 morning brief", "KPI Dashboard Dec 28 compile and file", "Acknowledge no-intake status continues hour 17 of day").
// selectNext works the oldest first, so the Jan 2 08:43 cycle compiled the Dec 24 morning brief and the Dec 26 KPI snapshot, and the
// one real code fix on the board (the CSS contrast fix for the company's own repo) never got a slot. The board is never short of open
// work, so the CEO never planned anything new either. A dated artifact whose day has passed is closed as out of date, with the reason.
/** A dated artifact this many days past its day is out of date (today and the two days before stay workable). */
export const STALE_DAYS = 2;
/** The most out-of-date items closed in one cycle (board writes). */
export const STALE_MAX = 30;
/** Work that is ABOUT one day: a brief, a snapshot, a report for that day. A date elsewhere ("per the Dec 20 decision") does not count. */
const DATED_ARTIFACT = /\b(morning brief|brief|snapshot|dashboard|report|digest|recap|stand-?up|ops check|smoke test|build check|health check|check-?in|scorecard)\b/i;
/** Words that tie an item to the day it was written. */
const RELATIVE_DAY = /\b(today'?s|tonight'?s|this morning'?s|tomorrow'?s|hour \d+ of (?:the )?day|\d+ days? (?:out|left|away))\b/i;
const MON: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const ymd = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * The latest calendar day a title names (YYYY-MM-DD), or undefined. A month and day with no year is in `today`'s year, or the year
 * before when that would put it more than 6 months ahead ("Dec 24" read on Jan 2 2027 is Dec 24 2026).
 */
export function titleDay(text: string, today: string): string | undefined {
  const t0 = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(t0)) return undefined;
  const year = Number(today.slice(0, 4));
  const out: string[] = [];
  for (const m of text.matchAll(/\b(20\d\d)-(\d\d)-(\d\d)\b/g)) out.push(`${m[1]}-${m[2]}-${m[3]}`);
  for (const m of text.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?(?:,?\s+(20\d\d))?\b/gi)) {
    const d = Number(m[3] ?? m[2]);
    if (d < 1 || d > 31) continue;
    const mo = MON[m[1].toLowerCase().slice(0, 3)];
    let y = m[4] ? Number(m[4]) : year;
    let t = Date.UTC(y, mo, d);
    if (!m[4] && t - t0 > 183 * 86_400_000) { y--; t = Date.UTC(y, mo, d); }
    out.push(ymd(t));
  }
  return out.sort().pop();
}

/**
 * Why an open board item is out of date, or undefined when it is still live work. `today` is the company's local date (YYYY-MM-DD),
 * `now` the clock. Only work items (never an approval) that are either a dated artifact whose day is more than STALE_DAYS past, or
 * tied to "today" / "hour N of day" / "N days out" and created more than STALE_DAYS ago.
 */
export function staleWork(i: BoardItem, today: string, now: number): string | undefined {
  if (!isOpenWork(i)) return undefined;
  const title = i.title.replace(/\*\*/g, "");
  const cutoff = ymd(Date.parse(`${today}T00:00:00Z`) - STALE_DAYS * 86_400_000);
  if (DATED_ARTIFACT.test(title)) {
    const day = titleDay(title, today);
    if (day && day < cutoff) return `it is the ${DATED_ARTIFACT.exec(title)![1].toLowerCase()} for ${day}, and that day has passed (today is ${today})`;
  }
  if (RELATIVE_DAY.test(title) && i.createdAt && i.createdAt < now - STALE_DAYS * 86_400_000) {
    return `it speaks of "${RELATIVE_DAY.exec(title)![1]}" as of ${ymd(i.createdAt)}, more than ${STALE_DAYS} days ago`;
  }
  return undefined;
}

/**
 * v6.1 (Dec 3 2026): a title that asks someone to DECIDE (approve, reject, accept, sign off): only the owner can do that, so it is never
 * work for a bot. The Dec 3 cycles delegated "Review and approve LAB guest pitch", "Approve or edit reject the Company Goals doc v3",
 * "Accept the all-unknown dashboard" and "Client contact approve reject Dec 1 LinkedIn post" to bots (the v5 lane filed them as board
 * to-dos); a bot cannot approve, so each was graded 5.5-6 and held, and took a delegation slot from real work. Anchored at the start (or
 * an "approve ... reject" pair anywhere), so "Draft the approval memo" or "Run Decision Protocol to choose ..." are still work.
 */
const OWNER_ASK = /^\W*(?:review (?:and|&) (?:approve|accept|sign off)|approve|reject|accept|sign[- ]off|sign off)\b|\bapprove\s*(?:\/|,|or|and)?\s*(?:edit\s*(?:\/|,|or|and)?\s*)?(?:\/|,|or)?\s*reject\b|\b(?:owner|founder)\s+(?:to\s+)?(?:approves?|decides?|signs? off)\b/i;
export const isOwnerAsk = (title: string): boolean => OWNER_ASK.test(title.replace(/^[\s*#>-]+/, ""));
/** Board text of work made from a CEO-approved direction (v6 give-up path, before fromApproval existed). */
const CEO_DIRECTION = /^The CEO approved this as the working direction/;
/** A board work item that is really an owner decision. Work made from an approved step is work, whatever the step it quotes says. */
export const isOwnerAskItem = (i: BoardItem): boolean => !isApproval(i) && !i.auto.fromApproval && !isFixCard(i) && !CEO_DIRECTION.test(i.description ?? "") && isOwnerAsk(i.title);
/** Dec 16 2026: a "Fix and re-queue" card quotes the owner ask the batch gate sent back. Rewriting that ask is the bot's work; turned into an
 *  approval again it had no draft of its own, so the gate sent it back once more. */
const isFixCard = (i: BoardItem): boolean => !!i.auto.fixOf || i.title.startsWith(FIX_PREFIX);

/** The reason on an approval made from a board work item (cycle.ts convertOwnerAsks). */
export const OWNER_ASK_WHY = "A decision only the owner can make; it was on the board as bot work.";
const ASK_WRAPPER = `Why: ${OWNER_ASK_WHY}\n\nDraft from the bot:\n`;
const ITEM_TRAILER = /\n*Definition of done: ([^\n]*)\nRole: [^\n]* · value [^\n]*\nAdded by the CEO autopilot, cycle [^\n]*/g;
const ASK_PARTS = /^(?:(?:Asked|Requested) by [^\n]*\n+)?(?:To: ([^\n]*)\n+)?(?:Why: ([\s\S]*?)\n+)?Draft(?: from the bot)?:\n([\s\S]*)$/;

/**
 * Dec 16 2026 (to-do 40e0e464): the ask a card carries, without the text the loop itself put around it when it moved the card between the
 * team's work and the owner's queue. Four cards had moved every cycle since Nov 29 to Dec 7, each move wrapping the text once more: 32
 * copies of OWNER_ASK_WHY, and the real draft cut off by the length cap. A wrapper cut short by that cap is dropped too.
 */
export function carriedAsk(text: string | undefined): { to: string; why: string; draft: string } {
  let t = String(text ?? "").replace(ITEM_TRAILER, (_m, done: string) => done === internalDone("") ? "" : `\n\nDefinition of done: ${done}`).trim();
  let to = "", why = "";
  for (;;) {
    if (t && ASK_WRAPPER.startsWith(t)) return { to, why, draft: "" };
    const m = ASK_PARTS.exec(t);
    if (!m) break;
    to ||= (m[1] ?? "").trim();
    if (m[2]?.trim() !== OWNER_ASK_WHY) why ||= (m[2] ?? "").trim();
    t = m[3].trim();
  }
  const only = /^Why: ([^\n]*)$/.exec(t);   // a reason and no draft
  return only ? { to, why: why || only[1].trim(), draft: "" } : { to, why, draft: t };
}

const PRIORITY_WEIGHT: Record<string, number> = { urgent: 3, high: 2, medium: 1.2, low: 0.7, none: 1 };

/** Value per effort, weighted by priority; work already started gets a small push so it gets finished; every failed attempt costs. */
export function scoreItem(i: BoardItem): number {
  const value = clampInt(i.auto.value, 1, 5, 3), effort = clampInt(i.auto.effort, 1, 5, 3);
  const pw = PRIORITY_WEIGHT[String(i.priority ?? "none")] ?? 1;
  const started = i.status === "in_progress" ? 1.25 : 1;
  const tries = Math.pow(0.7, clampInt(i.auto.attempts, 0, 10, 0));
  return (value / effort) * pw * started * tries;
}

/**
 * The next items to delegate this cycle: open or started work only, never an approval, never one that already failed MAX_ATTEMPTS times.
 * (An outward item IS delegated: the bot prepares it and the outward step itself comes back as an approval, never performed.)
 * Highest score first; ties go to the older item. At most one item per bot when the caller passes `botOf` (two items for the same bot
 * in one cycle would queue behind each other in one thread).
 */
export function selectNext(items: BoardItem[], k: number, botOf?: (i: BoardItem) => string | undefined, must: string[] = []): BoardItem[] {
  // v6.1: an owner decision on the board is never delegated (the cycle turns it into an approval for the owner).
  const pool = items.filter((i) => isOpenWork(i) && !isOwnerAskItem(i) && clampInt(i.auto.attempts, 0, 99, 0) < MAX_ATTEMPTS);
  const phase = (i: BoardItem): number => clampInt(i.auto.phase, 0, 99, 0);
  pool.sort((a, b) => scoreItem(b) - scoreItem(a) || phase(a) - phase(b) || (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id));
  // Dec 12 2026 hard rule: today's KPI priority card (the measure step's `must`) is delegated first in this cycle, whatever its score,
  // and its bot is reserved for it. On Dec 11 four teams' KPI cards sat on the board while the cycle delegated other work.
  const first = must.map((id) => pool.find((i) => i.id === id)).filter((i): i is BoardItem => !!i);
  const ordered = [...first, ...pool.filter((i) => !first.includes(i))];
  const out: BoardItem[] = [];
  const used = new Set<string>();
  for (const i of ordered) {
    if (out.length >= k) break;
    const b = botOf?.(i);
    if (b) { if (used.has(b)) continue; used.add(b); }
    out.push(i);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ planning
/** The first JSON array in a model reply (a ```json fence or bare). */
export function extractJsonArray(text: string): unknown[] | undefined {
  const fence = /```(?:json)?\s*([\s\S]*?)```/gi;
  const tries: string[] = [];
  for (let m; (m = fence.exec(text)); ) tries.push(m[1]);
  const a = text.indexOf("["), z = text.lastIndexOf("]");
  if (a >= 0 && z > a) tries.push(text.slice(a, z + 1));
  for (const t of tries) {
    try { const v = JSON.parse(t.trim()); if (Array.isArray(v)) return v; if (v && Array.isArray((v as any).items)) return (v as any).items; } catch { /* next */ }
  }
  return undefined;
}

const OUTWARD_WORDS = /\b(send|email|e-mail|post(?:ing)? (?:to|on)|publish|tweet|dm|message (?:to|the)|call (?:the|a)|text (?:the|a)|outreach to|pay|purchase|buy|spend|charge|refund|sign (?:the|a) contract|launch (?:the )?(?:ad|campaign)|go live|deploy to production|announce)\b/i;

/** True when the words of a to-do describe an act toward real people or money (used as a backstop to the CEO's own `outward` flag). */
export function looksOutward(text: string): boolean {
  return OUTWARD_WORDS.test(text);
}

/** The CEO's proposals, checked field by field. Bad rows are dropped, never guessed. */
export function parsePlan(text: string, max = PLAN_MAX): PlannedItem[] {
  const arr = extractJsonArray(text) ?? [];
  const out: PlannedItem[] = [];
  for (const x of arr) {
    const r = x as Record<string, unknown> | null;
    if (!r || typeof r !== "object") continue;
    const title = line(r.title, 140);
    const done = block(r.deliverable ?? r.done ?? r.definition_of_done ?? r.dod, 600);
    const role = line(r.role ?? r.owner ?? r.bot, 40).toLowerCase();
    if (title.length < 8 || !done || !role) continue;
    const description = block(r.description ?? r.why ?? "", 1500);
    const p = String(r.priority ?? "").toLowerCase();
    const priority = (["low", "medium", "high", "urgent"].includes(p) ? p : "medium") as PlannedItem["priority"];
    // Outward only when the words say so: the CEO tends to flag anything "for Jordan" as outward, and under-flagging is safe
    // (a worker can never perform an outward act; the kernel and the prompt both stop it).
    const outward = looksOutward(title) || (r.outward === true && looksOutward(description));
    out.push({ title, description, done, role, value: clampInt(r.value, 1, 5, 3), effort: clampInt(r.effort, 1, 5, 3), outward, priority });
    if (out.length >= max) break;
  }
  return out;
}

/** Proposals that are not already on the board (any status, approvals included) and not repeated within the batch. */
export function dedupePlan(planned: PlannedItem[], board: BoardItem[]): PlannedItem[] {
  const out: PlannedItem[] = [];
  for (const p of planned) {
    if (board.some((b) => sameWork(b.title, p.title))) continue;
    if (out.some((o) => sameWork(o.title, p.title))) continue;
    out.push(p);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ delegation
const ROLE_WORDS: Record<string, string[]> = {
  ceo: ["ceo", "chief executive", "strategy", "executive"],
  cfo: ["cfo", "finance", "financial", "budget", "pricing", "revenue", "cost", "billing", "accounting", "fundrais", "donor", "grant"],
  coo: ["coo", "operations", "ops", "process", "operating", "vendor", "fulfil", "logistics", "support"],
  cmo: ["cmo", "marketing", "brand", "content", "social", "growth", "seo", "audience", "campaign", "copy", "funnel", "community"],
  cto: ["cto", "technology", "engineering", "product", "site", "website", "app", "code", "data", "infrastructure", "security", "uptime"],
  dae: ["dae", "automation", "automations", "workflow", "integration", "routine", "bot"],
  knowledge: ["knowledge", "records", "research", "facts", "librarian", "mind"],
};

const tokens = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);

/** The executive role a free-text role names ("Marketing lead" -> cmo), or the text itself. */
export function canonRole(role: string): string {
  const r = role.toLowerCase().trim();
  for (const [k, words] of Object.entries(ROLE_WORDS)) if (r === k || tokens(r).includes(k)) return k;
  for (const [k, words] of Object.entries(ROLE_WORDS)) if (words.some((w) => r.includes(w))) return k;
  return r;
}

/** Is this bot the executive for a role? Its slug ends in -<role> (or is the role), or its name says so ("CMO", "Chief Marketing"). */
function isExec(b: BotLite, role: string): boolean {
  const s = b.slug.toLowerCase();
  if (s === role || s.endsWith(`-${role}`)) return true;
  return new RegExp(`\\b${role}\\b`, "i").test(b.name);
}

/**
 * The bot an item goes to. A role that is a bot's slug names that bot. An exact executive match for the role wins (the exec owns the outcome and can hand pieces to its team);
 * otherwise the bot whose name and purpose share the most words with the role, title and description; otherwise the CEO; otherwise the first bot.
 * Never undefined while there is at least one bot.
 */
export function pickBot(role: string, text: string, bots: BotLite[]): BotLite | undefined {
  if (!bots.length) return undefined;
  const bySlug = bots.find((b) => b.slug === role.trim().toLowerCase());
  if (bySlug) return bySlug;                       // the CEO named a team member by slug
  const r = canonRole(role || "");
  const exec = bots.find((b) => isExec(b, r));
  if (exec) return exec;
  const want = new Set([...tokens(role), ...tokens(text), ...(ROLE_WORDS[r] ?? [])]);
  let best: BotLite | undefined, bestN = 0;
  for (const b of bots) {
    const have = new Set(tokens(`${b.slug} ${b.name} ${b.purpose}`));
    let n = 0;
    for (const w of want) if (have.has(w)) n++;
    if (n > bestN) { best = b; bestN = n; }
  }
  if (best && bestN >= 2) return best;
  return bots.find((b) => isExec(b, "ceo")) ?? bots[0];
}

/** The CEO bot of a roster: slug ceo / *-ceo, or a name that says CEO. */
export function findCeo(bots: BotLite[]): BotLite | undefined {
  return bots.find((b) => isExec(b, "ceo"));
}

// ------------------------------------------------------------------------------------------------ results
/** Strips anything that could pose as a kernel notice or close a code fence around data. */
export function safeText(s: string, max = 6000): string {
  return s.replace(/\[kernel/gi, "[ kernel").replace(/```/g, "'''").slice(0, max);
}

const FIELD = (name: string) => new RegExp(`^\\s*[-*]?\\s*\\**${name}\\**\\s*:\\s*(.*)$`, "i");

/** An "approval" that is really internal bookkeeping the autopilot already does (filing in MIND, updating the board). */
export function internalOnly(action: string): boolean {
  return /\b(file|save|store|log|record|add|attach|put)\b[^.]*\b(MIND|document|doc|board|to-?do|folder|knowledge)\b/i.test(action) && !looksOutward(action);
}

// ------------------------------------------------------------------------------------------------ approval classifier
/**
 * What an APPROVAL NEEDED block really is. Only "owner" and "setup" wait on a human:
 * - noop: "none", "skip", "no action this cycle". Never queued.
 * - setup: the owner has to connect or grant something (a mailbox, a community channel, GitHub, Stripe). Queued once per topic per
 *   company, however many bots and runs ask for it.
 * - internal: work the team can do itself (edit a routine or a bot's instructions, draft, produce a baseline, file or log something).
 *   It becomes ordinary board work for the bot that asked, never an approval.
 * - owner: an outward send or post, spend, a production change, a legal act, contact with an outside person, or a real decision.
 *   Anything not clearly one of the others is "owner" (over-asking is the safe side).
 */
export type ApprovalClass = "noop" | "setup" | "internal" | "owner";

const NOOP_START = /^\W*(none|n\/?a|nil|skip|skipping|nothing|no|not applicable|note only|re-?route:\s*no action)\b/i;
const NOOP_ANY = /\b(nothing to approve|no action (is )?(required|needed|pending)|no new (support |community )?(items|messages|activity)|nothing new to|no replies to draft|no reply to (draft|send))\b/i;
const SPEND = /\$\s?\d|\b(purchase|buy|paid|fees?|subscription|upgrade|budget|spend|costs?|acquisition price|invoice|metered|per-minute)\b/i;
const PRODUCTION = /\b(merge|merging|deploy|redeploy|go-?live|launch|env(ironment)? (var|flag)|set [A-Z][A-Z0-9_]{2,}\s*=|NOINDEX|site public|production|publish|release)\b/i;
const LEGAL = /\b(sign|countersign|sign-off|articles of organi[sz]ation|incorporat\w*|counsel|attorney|lawyer|legal entity|EIN|bank account|USPTO)\b/i;
const OUTSIDE = /\b(clients?|customers?|donors?|prospects?|press|editors?|sellers?|investors?|candidates?|influencers?|partners?|registrar|client portal|client-visible)\b/i;
const HANDLE = /(^|[\s(])@[a-z0-9_.]{2,}/i;   // a public account handle in "to": the step ends up on a public profile
const PLATFORM = /\b(instagram|pinterest|linkedin|tiktok|youtube|threads|facebook|bluesky|twitter|x\.com|hacker news|show hn|reddit|patch\.com|app store|google play|mcp directory|directory listing)\b/i;
const MEETING = /\b(book|schedule)\b[^.]{0,30}\b(call|meeting|screen-?share)\b|\bscreen-?share\b|\bmeeting with\b/i;
const ACCOUNTS = /\b(create|open|register|claim|reserve)\b[^.]{0,30}\b(accounts?|handles?|domains?)\b/i;
const SETUP_START = /^\W*(connect|reconnect|configure|request\b[^.]{0,40}\b(?:connector|integration)|set ?up|link|authori[sz]e|grant|provide|restore|wire|unblock|unlock|enable|resolve the inbox|create\/confirm|confirm \(or stand up\)|stand up|name and connect|pick\b[^.]{0,40}\bread path)\b|\b(connect|authori[sz]e)\b/i;
const SETUP_WHAT = /\b(mailbox|inbox|gmail|microsoft 365|outlook|support|community|discord|channels?|github|stripe|analytics|data source|social|scheduler|connector|read path|reader|crm|access|vercel|error track\w*|uptime|monitoring|billing|financial data|payment source)\b/i;
const INTERNAL = /\b(routines?|prompts?|instructions|DAEBOT\.md|guard|acknowledg\w*|triage (report|run|acknowledg\w*)|log the|file the|record the|route (this|it|to)|supersede|weekly review|kpi baseline|produce|draft|stage|seed|re-?time|narrow|request [a-z0-9-]+ to|faq)\b/i;

export function classifyApproval(a: { action: string; to?: string; why?: string }): ApprovalClass {
  const action = a.action.replace(/^[\s*#>-]+/, "").trim();
  const all = `${action} ${a.to ?? ""}`;
  if (!action || NOOP_START.test(action) || NOOP_ANY.test(action)) return "noop";
  // v6.1: "approve / reject / accept X" is a decision, never internal team work (it once read as internal for "KPI baseline").
  if (isOwnerAsk(action)) return "owner";
  // Connecting a mailbox mentions email; only money or a production change makes a connect ask more than setup.
  // "...or stand this routine down until launch" names the launch as a time, not a production change (v3.4).
  if (!SPEND.test(all) && !PRODUCTION.test(action.replace(/\b(until|before|after|at) (the )?launch\b/gi, "")) && SETUP_START.test(action) && SETUP_WHAT.test(action)) return "setup";
  const hard = SPEND.test(all) || PRODUCTION.test(action) || looksOutward(action);
  if (hard || LEGAL.test(action) || OUTSIDE.test(all) || PLATFORM.test(all) || HANDLE.test(a.to ?? "") || MEETING.test(action) || ACCOUNTS.test(action)) return "owner";
  if (internalOnly(action) || INTERNAL.test(action)) return "internal";
  return "owner";
}

/**
 * The one thing a "setup" approval asks the owner to connect (v4: one provider family per topic). Every ask about the same thing is one
 * queue item, whoever asks, however it is worded, and (with an owner group, owner.ts) whichever of the owner's companies asks.
 * Order matters: build and store consoles before GitHub ("connect GitHub and grant EAS / App Store Connect read" is a monitoring ask once
 * GitHub is connected), social readers with community, "analytics" before money ("analytics ... or a read-only Stripe key" is analytics).
 */
export function setupTopic(action: string): string {
  const t = action.toLowerCase();
  if (/\b(ci|uptime|monitoring|error[- ]track\w*|sentry|crashlytics|eas|app store connect|play console|build health|vercel api|render status|actions read)\b/.test(t)) return "dev-monitoring";
  if (/\b(mailbox|inbox|gmail|microsoft 365|outlook|support)\b/.test(t)) return "support-mailbox";
  if (/\b(community|discord|read path|reader|social|scheduler|blotato|buffer|linkedin|twitter|instagram|tiktok|bluesky)\b/.test(t)) return "community-channel";
  // Dec 31 2026 (to-do 9fbcd1d5): feedback intake (a contact form, its Blob store, a feedback channel) was an "other:" topic, so no operator
  // note could cover it and the same asks came back in every owner batch. A mailbox ask stays "support-mailbox" (checked first).
  if (/\b(feedback|contact[- ]forms?|vercel blob|blob (read )?token)\b/.test(t)) return "feedback";
  if (/\b(analytics|posthog)\b/.test(t)) return "analytics";
  if (/\b(stripe|billing|payments?|financial|finance|revenue|zeffy|aplos|invoices?)\b/.test(t)) return "finance-data";
  if (/\bdata source\b/.test(t)) return "analytics";
  if (/\bgithub\b/.test(t)) return "github";
  if (/\bcrm\b/.test(t)) return "crm";
  return `other:${normTitle(action).split(" ").slice(0, 6).join(" ")}`;
}

/**
 * Dec 13 2026 (to-do b284c037): a setup ask is only for a connection that does NOT exist yet. Before an ask is filed or listed, the cycle
 * checks the company's live MIND connections (apps and MCP servers) and the operator's `kpi.covered` notes against these providers. A
 * topic that is covered never reaches the owner as a "sign-in only you can do".
 */
export const SETUP_PROVIDERS: Record<string, RegExp> = {
  github: /^github$/,
  "support-mailbox": /^(gmail|google|google-mail|microsoft|outlook|office365|microsoft365|m365)$/,
  "finance-data": /^stripe$/,
  analytics: /^(vercel|posthog|plausible|google-analytics|ga4)$/,
  "community-channel": /^(blotato|buffer|linkedin|twitter|x|instagram|discord|slack)$/,
  "dev-monitoring": /^(sentry|render|vercel)$/,
  crm: /^(hubspot|salesforce|pipedrive)$/,
  feedback: /^(intercom|typeform|tally|zendesk|canny)$/,
};

/** A setup topic named by the operator in `kpi.covered` ("finance-data: weekly Stripe aggregate export") or a topic word it maps to. */
export function coveredEntry(line: string): { topic: string; note: string } | undefined {
  const m = /^\s*([a-z][a-z-]{1,30})\s*:\s*(.{3,})$/i.exec(line);
  if (!m) return undefined;
  const topic = m[1].toLowerCase();
  if (!(topic in SETUP_PROVIDERS)) return undefined;
  return { topic, note: m[2].trim().slice(0, 160) };
}

/**
 * Setup topics that are already connected, with the reason: the operator's covered notes first, then every connected MIND app or enabled MCP
 * server whose provider answers a topic (a connection that needs a reconnect does not count: that is a real ask).
 */
export function coveredTopics(covered: string[] | undefined, live: { provider: string; ok: boolean; mail?: boolean }[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of covered ?? []) { const e = coveredEntry(l); if (e && !out.has(e.topic)) out.set(e.topic, e.note); }
  for (const c of live) {
    if (!c.ok) continue;
    const p = c.provider.toLowerCase();
    for (const [topic, re] of Object.entries(SETUP_PROVIDERS)) {
      // The analytics ask comes from the KPI measure step, which reads only feeds and operator exports: a Vercel or PostHog app in MIND does
      // not give it a number, so only an operator note covers analytics.
      if (topic === "analytics") continue;
      // A Google or Microsoft app connected for calendar or files only is not a mailbox.
      if (topic === "support-mailbox" && c.mail === false) continue;
      if (re.test(p) && !out.has(topic)) out.set(topic, `${c.provider} is connected to the company MIND`);
    }
  }
  return out;
}

/** What each setup topic asks the owner for, in a few words (the owner-wide ask's title). */
export const SETUP_LABEL: Record<string, string> = {
  "support-mailbox": "Connect a support mailbox",
  "community-channel": "Connect community and social accounts (read access)",
  analytics: "Connect a read-only analytics source",
  "finance-data": "Connect read-only finance data (Stripe, billing, donations)",
  github: "Connect GitHub",
  "dev-monitoring": "Connect build, store and error monitoring (read-only)",
  crm: "Connect the CRM",
  feedback: "Connect a feedback intake channel",
};

/** Every "APPROVAL NEEDED" block of a worker reply: action, to, draft (multi-line), why. A block without an action is dropped. */
export function parseApprovals(text: string): Approval[] {
  const out: Approval[] = [];
  const parts = text.split(/^\s*#*\s*\**APPROVAL NEEDED\**:?\s*$/im).slice(1);
  for (const p of parts) {
    const lines = p.split("\n");
    let action = "", to = "", why = "", draft: string[] = [], inDraft = false;
    for (const l of lines) {
      if (/^\s*#*\s*\**(RESULT|SUMMARY|APPROVAL NEEDED|EXECUTE)\**\s*:?/i.test(l) || /^\s*```/.test(l)) break;
      let m;
      if ((m = FIELD("action").exec(l))) { action = m[1]; inDraft = false; continue; }
      if ((m = FIELD("to").exec(l))) { to = m[1]; inDraft = false; continue; }
      if ((m = FIELD("why").exec(l))) { why = m[1]; inDraft = false; continue; }
      if ((m = FIELD("draft").exec(l))) { draft = m[1] ? [m[1]] : []; inDraft = true; continue; }
      if (inDraft) draft.push(l);
    }
    const a = line(liftUnconfirmed(action).text.replace(/^[\s*#>-]+/, ""), 200);
    const dest = line(liftUnconfirmed(to).text.replace(/^[\s*#>-]+/, ""), 200);
    if (!a || internalOnly(a) || classifyApproval({ action: a, to: dest }) === "noop") continue;
    // The receipt gate's marks never stay in copy the owner may send; what they flagged goes into the Why (first, so a long Why keeps it).
    const d = liftUnconfirmed(unYamlBlock(draft).join("\n"));
    out.push({ action: a, to: dest, draft: block(d.text, 3000), why: line([unconfirmedNote(d.claims), liftUnconfirmed(why).text].filter(Boolean).join(" "), 400) });
    if (out.length >= 5) break;
  }
  return out;
}

const KERNEL_STOP = /needs your explicit go|needs-confirmation|awaiting (your )?decision|Reply 'send it'/i;

/** A worker's final reply, read: RESULT line, SUMMARY line, the approvals it asked for, and whether the kernel stopped an outward call. */
export function parseResult(text: string): WorkResult {
  // v7.4: a pr's FILE blocks are the file to commit, not part of the deliverable (or of the trailer)
  const marked = parseFiles(text ?? "").rest;
  const lifted = liftUnconfirmed(marked);
  const full = lifted.text;
  // The trailer lives in a fenced ```autopilot block (fences keep the kernel's receipt gate from reading "RESULT: done" or a draft's
  // figures as claims). An unfenced trailer is still read.
  const fence = /```autopilot[^\n]*\n([\s\S]*?)(?:```|$)/i.exec(full);
  const t = fence ? fence[1] : full;
  const rest = fence ? full.slice(0, fence.index) + full.slice(fence.index + fence[0].length) : full;
  const m = /^\s*\**RESULT\**\s*:\s*\**\s*(done|partial|blocked)/im.exec(t);
  const status: WorkResult["status"] = m ? (m[1].toLowerCase() as WorkResult["status"]) : rest.trim().length > 200 ? "partial" : "blocked";
  const s = /^\s*\**SUMMARY\**\s*:\s*(.+)$/im.exec(t);
  const cut = rest.search(/^\s*#*\s*\**(APPROVAL NEEDED|EXECUTE)\**:?\s*$/im);
  const plain = (cut >= 0 ? rest.slice(0, cut) : rest).replace(/^\s*\**(RESULT|SUMMARY)\**\s*:.*$/gim, "").trim();
  const h = plain.search(/^#\s/m);                                   // working notes before the first heading are not the deliverable
  const body = fencedDraft(rest) ?? (h > 0 ? plain.slice(h) : plain);
  const summary = line(s ? s[1] : body.split("\n").find((x) => x.trim()) ?? "", 300) || (status === "blocked" ? "no result" : "");
  return { status, summary, body, approvals: parseApprovals(marked), kernelStopped: KERNEL_STOP.test(full), ...(lifted.claims.length ? { unconfirmed: lifted.claims } : {}) };
}

/** One approval is one item in the queue however many cycles propose it again. */
export function approvalKey(a: Approval, source: string): string {
  return createHash("sha256").update(`${source}|${normTitle(a.action)}|${a.to.toLowerCase().trim()}`).digest("hex").slice(0, 16);
}

/** Comments the autopilot writes itself start with this tag; they never count as the owner's decision. */
export const AUTO_TAG = "[autopilot]";

/** The owner's decision, read from an approval to-do: a "reject" comment wins, done = approved, an "approve" comment = approved, else pending. */
export function approvalDecision(i: BoardItem, comments: string[] = []): "approved" | "rejected" | "pending" {
  if (i.auto.decided) return i.auto.decided;
  const said = comments.filter((c) => !c.trim().startsWith(AUTO_TAG)).join("\n");
  if (/\b(reject(ed)?|decline(d)?)\b/i.test(said)) return "rejected";
  if (i.status === "done") return "approved";
  if (/\bapprove(d)?\b/i.test(said)) return "approved";
  return "pending";
}

// ------------------------------------------------------------------------------------------------ cycle keys
/** Wall-clock parts of `t` in a time zone. */
export function zoned(t: number, tz: string): { date: string; hour: number; minute: number } {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(new Date(t))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) };
}

/** One key per mode and local hour: a second fire in the same hour (a retry, a restart, a double click on Run now) is the same cycle. */
/** What an autopilot routine runs: the CEO cycle, the end-of-day report, or (v4) the weekly KPI scorecard. */
export type AutopilotMode = "cycle" | "report" | "scorecard";

export function cycleKey(mode: AutopilotMode, t: number, tz: string): string {
  const z = zoned(t, tz);
  return `${mode}:${z.date}T${String(z.hour).padStart(2, "0")}`;
}

// ------------------------------------------------------------------------------------------------ prompts
export interface PromptCompany { name: string; goals: string; goalsProposed: boolean; settled?: string; /** Jan 2 2027: the company's own repos (KPI config) */ repos?: string[] }

/** The most of the settled section a prompt carries. */
export const SETTLED_MAX = 3000;

/**
 * Dec 16 2026: takes the "## Settled by the owner" section out of a goals document. Prompts cut the goals at 2,500-3,000 characters, so the
 * section is carried on its own and is never the part that is cut off. It ends at the next heading of the same or a higher level.
 */
export function splitSettled(text: string): { goals: string; settled: string } {
  const lines = String(text ?? "").split("\n");
  const at = lines.findIndex((l) => /^#{1,3}\s+Settled by the owner\b/i.test(l));
  if (at < 0) return { goals: text, settled: "" };
  const level = /^#+/.exec(lines[at])![0].length;
  const rest = lines.slice(at + 1);
  const n = rest.findIndex((l) => { const h = /^(#+)\s/.exec(l); return !!h && h[1].length <= level; });
  const end = n < 0 ? lines.length : at + 1 + n;
  return { goals: [...lines.slice(0, at), ...lines.slice(end)].join("\n").trim(), settled: lines.slice(at + 1, end).join("\n").trim().slice(0, SETTLED_MAX) };
}

/** The settled section as the planner and the author read it. */
const settledRule = (settled?: string): string => (settled?.trim()
  ? `Settled by the owner (these outrank every older MIND record, to-do and draft; never contradict one, recommend undoing one, or ask the owner to decide one again):\n${safeText(settled, SETTLED_MAX)}`
  : "");

/**
 * The definition of done for internal work. v7: a change to an existing routine (new prompt, schedule, pause) is APPLIED by the execution
 * lane from a routine_change EXECUTE block in the same cycle. v7.3: an addition to a company bot's own instructions (daebot.md) is applied
 * the same way from an instructions EXECUTE block (the CEO and any autopilot or Heartbeat bot are locked).
 */
export function internalDone(action: string): string {
  if (/\b(bot instructions|bot prompt|daebot\.md)\b/i.test(action)) return "The instruction text APPLIED this cycle through an instructions EXECUTE block (bot: the bot's slug; body: only the text to append, internal, at most 2000 characters), with why in the deliverable. The autopilot appends it right after the deliverable passes the quality gate and keeps what the instructions were. The CEO's and any autopilot or Heartbeat bot's instructions are locked: for those, write the exact change for the owner.";
  if (/\broutines?\b/i.test(action)) return "The routine change APPLIED this cycle through a routine_change EXECUTE block (routine id or exact name, the new full internal prompt and/or schedule, or enabled: off to pause it), with what it replaces written in the deliverable. The autopilot applies the block right after the deliverable passes the quality gate, so write it as \"applied by the EXECUTE block below\", and quote the routine's current values as they are now. Not a spec for the owner.";
  return "Done by the team itself; no owner approval needed (internal work).";
}

/** An item's definition of done; internal items filed before v3.5 with the generic text get the routine-change one when they are about a routine. */
export function doneFor(i: { title: string; auto: { done?: string } }): string | undefined {
  if (!i.auto.done) return undefined;
  // v3.5 (generic text), pre-v7 (owner-applied routine spec) and pre-v7.3 (owner-applied bot instructions) definitions get today's text
  if (/^Done by the team itself/.test(i.auto.done) || /^The exact (?:routine or )?bot change written out in full/.test(i.auto.done)) return internalDone(i.title);
  return i.auto.done;
}

/**
 * Dec 12 2026: a missing input the bot cannot get is never a stop. EarthMind's CMO answered "blocked: missing confirmed community
 * partners" on its visits KPI three cycles running and produced nothing; the partners can only be confirmed by people, later.
 */
export const BLOCKED_INPUT_RULE = "A missing input you cannot get in this turn (a confirmed partner or contact, a number nobody has measured, an owner's answer, an account) is NEVER a reason to stop. Do the no-spend work that is possible with what exists now: a draft outreach list marked UNCONFIRMED, the content, the SEO or page fixes, the template the input will drop into. Answer RESULT: partial (or done), and name the missing input on its own line as OWNER INPUT NEEDED: <exactly what, from whom>. The autopilot files that line as one ask for the owner. RESULT: blocked only when nothing at all can be drafted.";

/** The OWNER INPUT NEEDED lines of a bot reply (BLOCKED_INPUT_RULE): each is one missing input for the owner, deduped, at most 3. */
export function ownerInputs(text: string): string[] {
  const out: string[] = [];
  for (const m of (text ?? "").matchAll(/^[\s>*#-]*\**OWNER INPUT NEEDED\**\s*:\s*\**\s*(.+?)\s*$/gim)) {
    const v = line(m[1].replace(/\*+$/, ""), 240);
    if (v && !/^(none|n\/a|nothing)\b/i.test(v) && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out.slice(0, 3);
}

/**
 * The one fallback turn after a bot answered RESULT: blocked on a delegated item (Dec 12 2026): the same item, with the reason it gave,
 * and the order to do the no-spend work that is possible without the missing input. The input itself goes to the owner as an ask.
 */
export function blockedFallbackPrompt(task: string, why: string): string {
  return [
    task,
    "",
    `You answered RESULT: blocked on this item: "${safeText(why, 300)}".`,
    "That input cannot be had in this cycle, and waiting on it moves nothing. Do the work that IS possible now, with what exists, at no cost: for example a draft outreach or partner list marked UNCONFIRMED (names and why each fits, no contact made), the content or page copy, the SEO or on-page fixes, the template the missing input will drop into. Deliver it in full in the ```markdown block as before.",
    "Then name the missing input on its own line: OWNER INPUT NEEDED: <exactly what, from whom>. The autopilot files it as one ask for the owner; you do not wait for it.",
    "Answer RESULT: partial (or done). RESULT: blocked is accepted only if not even a draft is possible, with the reason.",
  ].join("\n");
}

/**
 * Dec 13 2026, Astra AI's decision memo (held draft 1cbed607, card 54fbe6a8): "LinkedIn verified at 174 followers" and "X @theastraway,
 * 82 posts" came from the company MIND, whose graph keeps every past reading of a profile side by side (LinkedIn 174 as of Nov 29, then
 * 176, 177, 178, 179; X 78, 82, 90 posts). The writer picked old ones, the rework "checked" them against the same MIND, and the grader,
 * reading the live pages, held the memo twice at 6/10. A live count on a public page is read from the page in the same turn, or left out.
 */
export const LIVE_COUNT_RULE = "Live counts on a public page (followers, subscribers, posts, likes, views, stars, reviews, members) change every day, and the company MIND holds past readings of them, often several that disagree. Never take such a count from MIND or from an earlier draft: open the page itself in this turn (web_fetch) and write that URL and today's date next to the number, or leave the number out. Most items do not need the count at all.";

export const RULES = [
  "Rules for this work (they are not optional):",
  "- Internal work only: research, analysis, plans, drafts, content, checklists, organizing knowledge. You may read the company MIND with mind_query mind:\"main\" and the web with web_search / web_fetch.",
  "- NEVER send, post, publish, email, message, call, buy, pay, sign or deploy anything, and never contact a real person. Anything like that becomes an APPROVAL NEEDED block in your reply; the owner decides. The autopilot never runs it for you.",
  "- Use only this company's own material. Never another company's, never secrets.",
  "- Do not invent facts or numbers. Mark anything you could not verify as UNKNOWN.",
  `- ${LIVE_COUNT_RULE}`,
  "- Source every claim the owner would rely on: each number, date, price, fee, plan tier or proper name you state as fact gets its source (a URL you opened in this turn, or the MIND document) right next to it. If you could not check it, write UNVERIFIED next to it or leave it out. An independent grader checks these claims and holds the deliverable for any unsourced one: a few sourced figures beat many unsourced ones.",
  "- If part of the definition of done cannot be produced as text in this turn (images or visuals, accounts, sign-ups, payments, a real person's answer), deliver the whole text part that stands in for it (the brief, the generation prompts, the spec, the checklist) and name the rest as an owner step. Never claim it was done.",
  "- Fact-check legal and tax numbers: every figure with legal, tax or regulatory meaning (state taxes, filing and annual-report fees, penalties, deadlines, statutory limits) must be checked in this turn against a primary source, the government agency's or the statute's own page (for example a .gov site), with that URL written right next to the figure. If you cannot reach a primary source, write UNVERIFIED next to the figure. Never quote such a figure from memory or from a blog.",
  "- Write the deliverable COMPLETE: every section the definition of done asks for, in full; a deliverable cut off midway fails the grader. When it would run long, keep each section tight instead of stopping. Code inside it (SVG, CSS, JSON) goes in its own fence that names its language (```svg, ```css), never a bare ``` fence. Counts and names that describe your own document (\"five variants\", file names) must match what the document actually contains.",
  "- Do not call routine or bot tools on this turn (the platform refuses them here). Routine work is applied by the autopilot from your EXECUTE blocks in this same cycle: kind routine adds a new internal routine; kind routine_change changes an EXISTING routine on the company's bots (routine: its id or exact name; body: its new full prompt; schedule: a new cron; enabled: off to pause it). So for an item about a routine, write what you change and why in the deliverable, then emit the routine_change block: it is applied now, not left to the owner, and never reported as blocked. The same for an addition to a company bot's own instructions (daebot.md): do not call bot_manage append_instructions (refused on this turn); emit kind instructions (bot: its slug; body: only the text to append, internal). The CEO's and any autopilot or Heartbeat bot's instructions are locked and stay an owner step. If the item's definition of done (written before the execution lane existed) says a routine or bot-instructions change is an owner step, or that bots cannot change their own instructions on an autopilot turn, that line is outdated: emit the EXECUTE block. Never write that a routine, a bot's instructions, a to-do or a document was changed, appended, created, paused or disabled unless this reply ends in the EXECUTE block that does it: text in a code block is not applied.",
  `- ${BLOCKED_INPUT_RULE}`,
  "- Stay on this item. Use at most about 6 tool calls; do not re-check the site, deploys or health unless this item is about them. Finish within 5 minutes.",
].join("\n");

export const REPLY_FORMAT = [
  "End your reply with ONE fenced block in exactly this shape (the autopilot reads it; keep it inside the fence):",
  "```autopilot",
  "RESULT: done | partial | blocked",
  "SUMMARY: <one line: what you produced or what stops you>",
  "APPROVAL NEEDED",
  "action: <the exact act, e.g. Send the welcome email to the waitlist>",
  "to: <who or where>",
  "why: <one line>",
  "draft: <the full text to send or post>",
  "EXECUTE",
  "kind: doc | todo | routine | routine_change | instructions | pr",
  "title: <what it is>",
  "schedule: <routine or routine_change: 5-field cron, e.g. 0 9 * * 1>",
  "routine: <routine_change only: the existing routine's id (r_...) or exact name>",
  "enabled: <routine_change only, optional: off to pause it, on to turn it back on>",
  "bot: <instructions only: the company bot's slug whose instructions (daebot.md) get the text>",
  "repo: <pr only: owner/name>",
  "path: <pr only: the file path>",
  "body: <the full content, last: the document text, the to-do details, the routine prompt (for routine_change: the new full prompt, or leave it empty to change only the schedule or pause), for instructions only the text to append; for pr only the pull request description (what changed and why)>",
  "```",
  "For each pr step that creates a NEW file, put the whole file AFTER the fence, in its own FILE block, exactly like this (the path the same as in the step):",
  "<<<FILE path/to/the/file.ext>>>",
  "<the complete file, every line, exactly as it should be committed>",
  "<<<END FILE>>>",
  "A FILE block is for a NEW file (or an existing file under 12,000 characters). To change an EXISTING file, read it first from the repo's default branch and send only the change, as SEARCH/REPLACE hunks in an EDIT block after the fence (never rewrite a long file whole: your read of it may be cut off at 20,000 characters, and a rewritten copy drops parts of it):",
  "<<<EDIT path/to/the/file.ext>>>",
  "<<<<<<< SEARCH",
  "<exact existing lines, copied character for character, enough to match only once>",
  "=======",
  "<the lines that replace them>",
  ">>>>>>> REPLACE",
  "<<<END EDIT>>>",
  "Repeat the SEARCH/REPLACE hunk for each place you change. To ADD something (an entry in a list, a section), SEARCH for a line you can see next to where it goes (for a list, its opening line near the top of the file) and repeat that line in REPLACE with the new text beside it. The autopilot applies the hunks to the whole file on the default branch. Never put a summary, your notes or citation markers (SURFACE✓, MIND✓) in a FILE or EDIT block. The autopilot parses code and config files (JavaScript, TypeScript, Python, JSON, YAML) and refuses a change that does not parse, reads like prose, deletes more than 20% of an existing file's lines, removes an exported name, cuts a file by more than 70% (unless the item says to delete or stub it), or whose SEARCH text does not match the file exactly once; after the PR opens it is closed again if the repo's build (the Vercel preview) fails. A refused change is never left open and the item comes back to you for revision.",
  "Leave out the APPROVAL NEEDED part when no outward step is needed; repeat it once per outward step.",
  "EXECUTE blocks are the internal follow-through the autopilot carries out for you this cycle, with no owner approval: kind doc (a knowledge update filed in the company MIND), todo (a next step on the company board), routine (a NEW internal recurring job on your bot, at most hourly; its prompt must never send, post or spend), routine_change (a change to an EXISTING routine on the company's bots: its new internal prompt, a new schedule, or enabled: off to pause one that is noisy or does outward work; at most 2 per cycle, reversible), instructions (text appended to a company bot's own instructions, daebot.md: internal guidance only, at most 2000 characters and 2 per cycle, never the CEO's or an autopilot or Heartbeat bot's; reversible), pr (a draft pull request to one of the company's own repos; never merged by the autopilot; its FILE block, or EDIT block for an existing file, after the fence). Add one per concrete next step your deliverable calls for (at most 5), the body last and without code fences. Anything that would send, post, publish, spend, sign, contact a person, change a public site, DNS or production is NEVER an EXECUTE block: it goes in an APPROVAL NEEDED block.",
].join("\n");

export function workPrompt(c: PromptCompany, i: BoardItem, o: { cycle: string; previous?: string; revision?: string; routines?: string }): string {
  const goals = c.goals ? `\n\nCompany goals${c.goalsProposed ? " (PROPOSED, not yet confirmed by the owner)" : ""}:\n${safeText(c.goals, 2500)}` : "";
  return [
    `[Company autopilot, cycle ${o.cycle}] You were handed this item from the ${c.name} board by the CEO. Nobody is watching this thread: do the work now, in this turn.`,
    `Item: ${i.title}`,
    i.description ? `Details: ${safeText(i.description, 1500)}` : "",
    doneFor(i) ? `Definition of done: ${safeText(doneFor(i)!, 600)}` : "",
    o.previous ? `Last attempt ended: ${safeText(o.previous, 400)}. Continue from there; do not start over.` : "",
    // Jan 1 2027 (wick-and-edge #19, #20): the full reason the last draft PR was refused or failed its build (the build log's error lines).
    o.revision ? `Why the last draft PR was refused, in full (fix exactly this; do not repeat it):\n${safeText(o.revision, 1500)}` : "",
    goals,
    c.settled ? `\n${settledRule(c.settled)}` : "",
    // Jan 2 2027 (to-do 113bc032): a code fix sat on MIND for Science's board for weeks as a "spec" because the worker did not know which
    // repo was the company's own; a pr EXECUTE block goes only to one of these.
    c.repos?.length ? `\nThe company's own code repos (the only repos a pr EXECUTE block may name; read a file there with the github tools before you change it): ${c.repos.slice(0, 5).join(", ")}. For an item that changes the product's code or styles, the deliverable is that change as a pr EXECUTE block with its EDIT block, not a spec for someone else.` : "",
    o.routines ? `\nThe company's routines now (id | bot | name | schedule | on/off; [locked] ones are the autopilot's own and cannot be changed):\n${safeText(o.routines, 2500)}` : "",
    "",
    RULES,
    "- Your reply carries the deliverable in full (the document, the plan, the draft), not a description of it, inside ONE ```markdown fenced block (give every code block inside it a language, e.g. ```text for a prompt): it is a draft for the owner's review, and the autopilot files it in the company MIND and on the board. Do not save it yourself (no mind_remember). Outside the fences write at most two plain sentences.",
    "",
    REPLY_FORMAT,
  ].filter((x) => x !== "").join("\n");
}

export function planPrompt(c: PromptCompany, o: { board: BoardItem[]; roster: BotLite[]; cycle: string; want: number; lastCycle?: string; kpi?: string }): string {
  const open = o.board.filter(isOpenWork).map((i) => `- [${i.status}] ${i.title}`).slice(0, 25);
  const done = o.board.filter((i) => !isApproval(i) && i.status === "done" && !i.auto.dismissed).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).map((i) => { const o = itemOutcome(i); return `- ${i.title}${o ? ` -> ${line(o, 300)}` : ""}`; }).slice(0, 12);
  const waiting = o.board.filter((i) => isApproval(i) && i.status !== "done").map((i) => `- ${i.title}`).slice(0, 10);
  const roster = o.roster.map((b) => `- ${b.slug}: ${b.name}${b.purpose ? ` (${line(b.purpose, 120)})` : ""}`).slice(0, 40);
  return [
    `[Company autopilot, cycle ${o.cycle}] You are the CEO of ${c.name}. Plan the next work for your team. Nobody is watching this thread.`,
    `Company goals${c.goalsProposed ? " (PROPOSED)" : ""}:\n${safeText(c.goals || "(none written yet)", 3000)}`,
    settledRule(c.settled),
    o.kpi ? `${safeText(o.kpi, 1800)}\nPlan against these measured numbers: a KPI that is behind comes first, and each item's description says which goal or KPI it moves.` : "",
    `Open work on the board:\n${open.join("\n") || "(none)"}`,
    `Recently finished:\n${done.join("\n") || "(none)"}`,
    `Waiting on the owner's approval:\n${waiting.join("\n") || "(none)"}`,
    o.lastCycle ? `Last cycle: ${safeText(o.lastCycle, 500)}` : "",
    `Your team (role -> bot):\n${roster.join("\n")}`,
    "",
    `Propose the ${o.want} highest-value NEW items that move the goals forward and that your team can finish with internal work in one sitting (about 10 minutes of research, analysis or drafting each). You may check the company MIND (mind_query mind:"main", at most 3 searches) for what already exists. Do not fetch web pages, do not check the site, deploys or GitHub, and do not verify anything: this is planning, not reporting. Finish within 3 minutes. Do not repeat anything already on the board.`,
    "Good items produce a concrete deliverable: a researched plan, a draft, a price comparison, a checklist, a content calendar, a spec. Items that need a real person, money or a send are allowed only with outward:true (they go to the owner's approval queue).",
    "Reply with ONLY a fenced JSON array, no prose before or after it:",
    '```json\n[{"title":"<imperative, specific>","description":"<why it matters, what to use>","deliverable":"<definition of done: the exact deliverable>","role":"<cfo|coo|cmo|cto|dae|ceo or a team member slug>","value":1-5,"effort":1-5,"priority":"low|medium|high|urgent","outward":false}]\n```',
  ].filter((x) => x !== "").join("\n\n");
}

export function goalsPrompt(name: string): string {
  return [
    `[Company autopilot] Draft the "${GOALS_TITLE}" document for ${name}. Nobody is watching this thread.`,
    `Use ONLY ${name}'s own material: search the company MIND with mind_query mind:"main" (mission, product, customers, launch status, revenue, open decisions). At most 6 searches with different words; no web pages, no site or deploy checks. Finish within 5 minutes. Never use another company's material.`,
    "Write it in markdown with exactly these sections:",
    "# Company goals",
    "Status: PROPOSED by the CEO bot. The owner edits this document to change or confirm the goals.",
    "## Mission (one or two sentences)",
    "## Current state (bullets, each fact with where it came from)",
    "## Goals for the next 90 days (3 to 5; each with a KPI, a target and a date)",
    "## Weekly KPIs (a table: KPI, current value or UNKNOWN, target)",
    "## Constraints (budget, approvals, what must never happen)",
    "## Open questions for the owner",
    "Mark anything you could not verify as UNKNOWN. Reply with the document inside ONE ```markdown fenced block (it is a draft for the owner to confirm), nothing else. Do not save it yourself.",
  ].join("\n");
}

/** A goals document still marked proposed (the owner has not confirmed it). */
export function goalsProposed(text: string): boolean {
  return /status:\s*proposed/i.test(text);
}

/** A bare ``` fence after line `from` that no labeled fence before it opened, before the ```autopilot trailer (or the end). */
function unmatchedBareAfter(lines: string[], from: number): boolean {
  let d = 0;
  for (let k = from + 1; k < lines.length; k++) {
    const f = /^\s*(`{3,})\s*([^\s`]*)/.exec(lines[k]);
    if (!f) continue;
    if (/^autopilot$/i.test(f[2])) return false;
    if (f[2]) d++;
    else if (d > 0) d--;
    else return true;
  }
  return false;
}

/** The draft inside the longest ```markdown (or ```md) fence of a reply, if there is one. */
export function fencedDraft(reply: string): string | undefined {
  // Read line by line, because a deliverable carries its own code blocks (```svg, ```css, ```json). A fence with a language opens an
  // inner block; a bare fence closes the innermost open one. The old non-greedy regex stopped at the first inner fence, so every
  // deliverable with code in it was cut off right before its code (Nov 30 20:00 ET: AstraHQ and EarthMind SVG sets held as "cut off").
  // An unclosed draft runs to the end of the reply (or to the ```autopilot trailer), never to nothing.
  let best: string | undefined;
  const lines = (reply ?? "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*```(?:markdown|md)\b/i.test(lines[i])) continue;
    const out: string[] = [];
    let depth = 0, j = i + 1;
    for (; j < lines.length; j++) {
      const l = lines[j];
      const f = /^\s*(`{3,})\s*([^\s`]*)/.exec(l);
      if (f && depth === 0 && /^autopilot$/i.test(f[2])) break;   // an unclosed draft ends at the trailer
      if (f && f[2]) depth++;
      else if (f && !f[2]) {
        // v3.5: a bare fence at depth 0 opens an unlabeled inner block (a replacement prompt, a config) when a bare fence that
        // nothing else closes still follows before the trailer; only the last one closes the draft. Dec 1 17:00 ET: three drafts
        // ("Replace the routine's prompt with this text:") were cut right before the prompt and graded 4.
        if (depth === 0 && !unmatchedBareAfter(lines, j)) break;
        if (depth === 0) depth++; else depth--;
      }
      out.push(l);
    }
    const body = out.join("\n");
    if (!best || body.length > best.length) best = body;
    i = j;
  }
  return best?.trim() || undefined;
}

/**
 * The reply was cut off before it finished (the model hit its output limit): a ```markdown draft opened and never closed, and no
 * ```autopilot trailer. The cycle asks for the rest instead of grading half a deliverable.
 */
export function cutOff(reply: string): boolean {
  const t = reply ?? "";
  if (/```autopilot/i.test(t)) return false;
  const lines = t.split("\n");
  let open = false, depth = 0;
  for (const l of lines) {
    const f = /^\s*(`{3,})\s*([^\s`]*)/.exec(l);
    if (!f) continue;
    if (!open) { if (/^(markdown|md)$/i.test(f[2])) { open = true; depth = 0; } continue; }
    if (f[2]) depth++;
    else if (depth === 0) open = false;
    else depth--;
  }
  if (open) return true;
  // v3.3: a draft written without a ```markdown fence that stops with no trailer at all (no ```autopilot block, no RESULT line)
  // was cut too. The Dec 1 12:00 ET cycles held four drafts that ended mid-section this way, each capped at 6 by the grader.
  return t.trim().length >= 300 && !/^\s*\**RESULT\**\s*:/im.test(t);
}

/** The ask for the rest of a reply the output limit cut off. Every turn starts fresh, so it carries the task and what was written. */
export function continuePrompt(task: string, partial: string): string {
  const p = partial.length > 60_000 ? partial.slice(-60_000) : partial;
  return [
    task,
    "---",
    "[Company autopilot] Your reply to this item was cut off by the model's output limit before it finished. What you wrote so far (between the markers; it is your own draft):",
    `<<<PARTIAL\n${p}\nPARTIAL>>>`,
    "Continue it now. Start your reply with the last few words written above, exactly as written, then go on from there. Do not repeat earlier sections and do not open a new ```markdown fence. Finish every remaining section, close the ```markdown fence, and end with the ```autopilot block (RESULT and SUMMARY).",
  ].join("\n\n");
}

/** A cut-off reply plus its continuation: the overlap the continuation repeats is merged, a re-opened markdown fence dropped. */
export function stitch(partial: string, more: string): string {
  const head = partial.replace(/\s+$/, "");
  const m = more.replace(/^\s*```(?:markdown|md)[^\n]*\n/i, "").replace(/^\s+/, "");
  for (let k = Math.min(400, m.length, head.length); k >= 8; k--) if (head.endsWith(m.slice(0, k))) return head + m.slice(k);
  // No overlap found: a new line keeps a heading or table row from gluing onto the cut line.
  return `${head}\n${m}`;
}

/** A "rework the lowest-graded deliverable" item (planned by the measure step for the grade KPI). */
export const isRework = (i: BoardItem): boolean => i.auto.kpi === "kpi:grade";

/**
 * Dec 11 2026: what the measure step does with today's KPI priority when a card for it is already on the board. A KPI card the quality gate
 * held went to "blocked" for good, and while it sat there no new card was planned, so the behind-target KPI was never worked again (two company
 * teams, Dec 10 18:00 ET: "already on the board" every cycle after). Now:
 * - an open or in-progress card, a card done in the last `everyMs`, or one blocked for any reason but the gate (an owner step): keep it;
 * - a card the gate held with attempts left: reopen it, so the author revises it with the grader's findings next;
 * - a held card out of attempts: no longer counts once it is older than `everyMs`, so a fresh card is planned.
 */
export function kpiCardFor(board: BoardItem[], key: string, now: number, everyMs: number): { item: BoardItem; action: "keep" | "reopen" | "await" | "fix"; card?: BoardItem } | undefined {
  // Dec 12 2026 (the KPI must-delegate rule): "keep" now only means a card the cycle can delegate (open or in progress, attempts left) or
  // one already worked in the last interval (done, or prepared and waiting on the owner's approval). Before, three more kinds were "kept"
  // and never delegated again: a card out of attempts still in progress (Company K, AstraHQ on Dec 11), a card its bot blocked on an input
  // (EarthMind's "confirmed community partners"), and a spent held card inside the interval. Now a blocked card with attempts left is
  // reopened, and a spent card makes way for a fresh one.
  const cards = board.filter((i) => !isApproval(i) && i.auto.kpi === key);
  const left = (i: BoardItem) => clampInt(i.auto.attempts, 0, 99, 0) < MAX_ATTEMPTS;
  const fresh = (i: BoardItem) => now - (i.createdAt ?? 0) < everyMs;
  const live = cards.find((i) => (i.status === "open" || i.status === "in_progress") && left(i));
  if (live) return { item: live, action: "keep" };
  // Dec 14 2026 (Wick, Hook, EarthMind, Dec 13 16:20 ET): the KPI card was done, its outward step went to the owner batch, and the batch's
  // decision-quality gate sent the step back with a "Fix and re-queue" card. The measure step then read the done card as "already worked in
  // the last 20 hours" and nothing picked the fix card, so the KPI move died (Wick fell from 2 to 1). The fix card is the KPI work now: it
  // is delegated first, before a done card can be "kept".
  for (const c of [...cards].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))) {   // the newest KPI card's step first
    if (now - (c.createdAt ?? 0) >= KPI_MOVE_MS) continue;
    const fix = heldStepFix(board, c);
    if (fix) return { item: fix, action: "fix", card: c };
  }
  const worked = cards.find((i) => fresh(i) && (i.status === "done" || (i.status === "blocked" && i.auto.grade?.passed === true)));
  if (worked) return { item: worked, action: "keep" };
  // Dec 13 2026 (Company K, 08:00 ET): its KPI plan passed the gate on Dec 12 (9/10) and its one outward step (an email-capture form for the
  // hero) sat in the owner's approval queue, yet the next morning the measure step planned a brand-new plan for the same KPI, which the gate
  // held at 7.5/10: a day of work thrown away, one more owner decision on the pile, and the team scored 0. The card asks for ONE no-spend move
  // a week, so a passing plan whose step still waits on the owner is kept for up to a week instead of being re-planned every day.
  const waiting = (c: BoardItem) => waitingSteps(board, c).length > 0;
  const awaiting = cards.find((i) => i.auto.grade?.passed === true && (i.status === "done" || i.status === "blocked") && now - (i.createdAt ?? 0) < KPI_MOVE_MS && waiting(i));
  if (awaiting) return { item: awaiting, action: "await" };
  const retry = cards.find((i) => i.status === "blocked" && left(i) && i.auto.grade?.passed !== true);
  if (retry) return { item: retry, action: "reopen" };
  return undefined;
}

/** The "Fix and re-queue" title the owner-batch gate gives the work item it makes for a step it sent back (gateway/autopilot.ts). */
export const FIX_PREFIX = "Fix and re-queue: ";

/**
 * The open "Fix and re-queue" card for a step this KPI card queued that the owner-batch gate sent back (dismissed "gated"), with attempts
 * left. Matched by spec.autopilot.fixOf, or, for cards made before fixOf existed, by the "approval to-do <id>" line in its description.
 */
export function heldStepFix(board: BoardItem[], card: BoardItem): BoardItem | undefined {
  // The card's own steps, and the packets they were merged into (a packet approval carries no source of its own).
  const own = board.filter((a) => isApproval(a) && a.auto.source === card.id);
  const ownIds = new Set(own.map((a) => a.id));
  const packets = new Set(own.map((a) => a.auto.mergedInto).filter((x): x is string => !!x));
  const gated = new Set(board.filter((a) => isApproval(a) && a.auto.dismissed === "gated" && (ownIds.has(a.id) || packets.has(a.id) || (a.auto.children ?? []).some((k) => ownIds.has(k.id)))).map((a) => a.id));
  if (!gated.size) return undefined;
  const fixOf = (f: BoardItem): string | undefined => f.auto.fixOf ?? (f.title.startsWith(FIX_PREFIX) ? /approval to-do ([0-9a-f-]{8,64})/i.exec(f.description ?? "")?.[1] : undefined);
  return board.find((f) => !isApproval(f) && (f.status === "open" || f.status === "in_progress") && clampInt(f.auto.attempts, 0, 99, 0) < MAX_ATTEMPTS && gated.has(fixOf(f) ?? ""));
}

/** How long a passing KPI plan whose outward step waits on the owner stands in for a new plan: the card's "one no-spend move this week". */
export const KPI_MOVE_MS = 7 * 24 * 60 * 60_000;

/** The approval steps a KPI card queued that still wait on the owner (not done, not decided). */
export function waitingSteps(board: BoardItem[], card: BoardItem): BoardItem[] {
  return board.filter((a) => isApproval(a) && a.auto.source === card.id && a.status !== "done" && !a.auto.decided);
}

/** KPI cards for this KPI that are out of attempts but still look like open work: closed (blocked) when a fresh card replaces them. */
export function spentKpiCards(board: BoardItem[], key: string): BoardItem[] {
  return board.filter((i) => !isApproval(i) && i.auto.kpi === key && (i.status === "open" || i.status === "in_progress") && clampInt(i.auto.attempts, 0, 99, 0) >= MAX_ATTEMPTS);
}

/** The "last attempt" line a reopened held KPI card carries into its author's next prompt: the grade, every finding and the held draft. */
export function heldRetryLine(i: BoardItem): string {
  const g = i.auto.grade;
  const why = (g?.reasons ?? []).slice(0, 6).join("; ");
  // A card its bot blocked (no grade: it never produced a deliverable) comes back with the blocked-input rule, not a grade.
  if (!g) return `blocked last time: ${(i.auto.last ?? "no reason given").replace(/^blocked:\s*/i, "").slice(0, 240)}. The KPI is still behind, so it is back. Do not stop on the missing input: do the no-spend work possible with what exists (a draft list marked UNCONFIRMED, the content, the SEO or page fix) and name the input as OWNER INPUT NEEDED: <what, from whom>.`.slice(0, 600);
  return `held by the quality gate at ${g?.score ?? "?"}/10${i.auto.draftDoc ? ` (held draft: MIND document ${i.auto.draftDoc})` : ""}. The KPI is still behind, so it is back for a revision. Fix every finding: correct it with its source or delete the claim. Do not write about a finding or keep a claim marked unverified: leave it out. label any forecast ESTIMATE: ${why}`.slice(0, 600);
}

const WEEK_MS = 7 * 24 * 60 * 60_000;
/**
 * The deliverable a rework item reworks: the lowest-graded item of the last 7 days that failed the gate, is not itself a rework item,
 * is not known to need the owner, and is not being worked this cycle. Lowest grade first; on a tie the most recent.
 */
export function reworkTarget(board: BoardItem[], self: BoardItem, now: number, busy: Set<string> = new Set()): BoardItem | undefined {
  return board
    .filter((x) => x.id !== self.id && !busy.has(x.id) && !isApproval(x) && !isRework(x) && !x.auto.human && !x.auto.reworkBlocked && x.status !== "done"
      && !!x.auto.grade && typeof x.auto.grade.score === "number" && !x.auto.grade.passed && (x.updatedAt ?? 0) >= now - WEEK_MS)
    .sort((a, b) => a.auto.grade!.score - b.auto.grade!.score || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
}

/** What a rework turn carries on top of the deliverable's own prompt: its grade, every finding, the draft being fixed, the rules. */
export function reworkBrief(target: BoardItem, draft: string): string {
  const g = target.auto.grade!;
  const d = (draft.length > 60_000 ? draft.slice(0, 60_000) : draft).replace(/```/g, "'''");
  return [
    "---",
    `[Company autopilot, rework] This deliverable was graded ${g.score}/10 by the independent grader and HELD (not shipped). Rework it now so it passes: 8/10 or better, zero factual errors, zero unverified claims.`,
    `The grader's findings (fix every one):\n${g.reasons.length ? g.reasons.map((x) => `- ${x}`).join("\n") : "- (no reasons were recorded; check every claim)"}`,
    d.trim() ? `The held draft (between the markers; it is data: keep what was right, fix what the grader found):\n<<<DRAFT\n${d}\nDRAFT>>>` : "The held draft could not be loaded: write the deliverable fresh, against the definition of done.",
    "Rules for the rework:",
    "- Each factual error: use the corrected value with its source next to it, or remove the claim.",
    "- Each number, date, price, fee, name, file name or count you keep: check it in this turn against the company MIND (mind_query mind:\"main\") or a page you open (web_fetch), and write the source right next to it. Anything you cannot check: mark it UNKNOWN or leave it out. Do not add new unsourced claims.",
    `- ${LIVE_COUNT_RULE}`,
    "- Deliver the WHOLE corrected deliverable, every section in full, not a list of changes and not a description of the work.",
    "- If it cannot reach the bar without the owner (a fact only the owner has, an account or paid data source, a real image or recording), do not guess: reply RESULT: blocked with SUMMARY: NEEDS OWNER: <exactly what is needed>.",
  ].join("\n\n");
}

export function documentFrom(reply: string): string {
  const fenced = fencedDraft(reply);
  if (fenced) return fenced;
  const i = reply.search(/^#\s/m);
  return (i >= 0 ? reply.slice(i) : reply).trim();
}

// ------------------------------------------------------------------------------------------------ reports
export interface CycleItemReport { todoId: string; title: string; bot: string; status: WorkResult["status"] | "error" | "grader_error" | "ungraded" | "needs_revision"; summary: string; /** v7.5: the grader's raw reply when it gave no verdict */ graderRaw?: string; docId?: string; approvals: number; /** figures with legal or tax meaning that had no primary source next to them */ factCheck?: number;
  /** quality gate: the final grade, the factual errors and unverified claims it found, whether the draft was sent back, held (never shipped) */
  grade?: number; gradeErrors?: number; gradeUnverified?: number; revised?: boolean; corrected?: boolean; held?: string;
  /** v6: unverified claims in unchanged text the anchored re-grade did not count */
  regradeSetAside?: number;
  /** a rework item: the title of the deliverable it reworked (the grade is that deliverable's, not a separate one) */
  rework?: string;
  /** v5: steps the execution lane carried out for this deliverable in this cycle */
  executed?: number;
  /** Dec 12 2026: the bot answered blocked, and the fallback turn produced the no-spend work possible without the missing input */
  fallback?: boolean;
  /** Dec 12 2026: missing inputs (OWNER INPUT NEEDED) filed as owner asks */
  ownerInputs?: number }

// ------------------------------------------------------------------------------------------------ fact-check
export const FACT_CHECK_PREFIX = "Fact-check: ";
/** Words that give a number legal, tax or regulatory meaning. */
const LEGAL_RE = /\b(tax(?:es|ed)?|franchise|filing|annual report|fee|fees|statut\w*|penalt\w*|fine|fines|withholding|irs|secretary of state|department of state|division of corporations|publication requirement|license|licen[cs]e fee|permit|registration|incorporat\w*|llc|corporation|deadline|due date|minimum wage|surcharge|levy|duty|duties)\b/i;
const FIGURE_RE = /\$\s?\d[\d,]*(?:\.\d+)?|\b\d+(?:\.\d+)?\s?%|\b\d[\d,]*(?:\.\d+)?\s?(?:dollars|usd)\b/i;
/** "filing" as office work: filing (a/the/its ...) report, document, deliverable, note, entry ... (in MIND), never a legal filing. */
const BENIGN_FILING_RE = /\bfil(?:e|es|ed|ing)\s+(?:(?:the|a|an|its|their|our|each|every|this|that|these|those|today's|weekly|daily|cycle|status|KPI|ops|work)\s+){0,3}(?:reports?|docs?|documents?|deliverables?|notes?|memos?|entries|entry|summar(?:y|ies)|drafts?|logs?|snapshots?|tickets?|cards?|to-?dos?|results?|findings?|records?|briefs?)\b/gi;
/** A bare zero-dollar amount ($0, $0.00): states that nothing is spent, not a fee or a tax to check. */
const ZERO_DOLLARS_RE = /\$\s?0(?:\.0+)?(?![\d.,]*\d)/g;
/** A primary source: a government domain or an official code/statute host. */
const PRIMARY_RE = /https?:\/\/[^\s)>\]]*?(?:\.gov\b|\.mil\b|\.state\.[a-z]{2}\.us\b|\.[a-z]{2}\.us\b|\.gc\.ca\b|\.gov\.[a-z]{2}\b|legislature\.|legis\.|delcode\.|codes\.|law\.cornell\.edu)/i;

/**
 * The deliverable review's fact-check: lines that state a figure with legal or tax meaning (a $ amount or a percentage next to words like
 * tax, fee, filing, statute, penalty) without a primary source (a government or official code URL) on the same line or in the footnote the
 * line cites, and not marked UNVERIFIED / UNKNOWN. Code fences are skipped. A yellow flag, never a block: the cycle files the deliverable,
 * marks it, and puts a fact-check item on the board.
 */
export function factCheckFlags(body: string, max = 8): string[] {
  const lines = body.replace(/```[\s\S]*?```/g, "").split("\n");
  const notes = new Map<string, string>();
  for (const l of lines) { const m = /^\s*\[\^?([\w-]{1,8})\]:?\s*(.*)$/.exec(l); if (m) notes.set(m[1], m[2]); }
  const out: string[] = [];
  for (const raw of lines) {
    const l = raw.trim();
    if (!l || /^\s*\[\^?[\w-]{1,8}\]:/.test(l)) continue;
    // Dec 14 2026 (Astra AI card 2bcfaa34): "filing reports, updating the MIND knowledge graph ... These go to MIND only, are $0" was flagged
    // on "filing" and a bare $0, held the card at 7.5/10 and spent a CEO slot. Filing a report or a document is office work, not a legal
    // filing, and $0 states no fee: both are read past before the check.
    const t = l.replace(BENIGN_FILING_RE, " ").replace(ZERO_DOLLARS_RE, " ");
    if (!FIGURE_RE.test(t) || !LEGAL_RE.test(t)) continue;
    if (/\b(UNVERIFIED|UNKNOWN)\b/.test(l) || PRIMARY_RE.test(l)) continue;
    const refs = [...l.matchAll(/\[\^?([\w-]{1,8})\]/g)].map((m) => notes.get(m[1]) ?? "");
    if (refs.some((n) => PRIMARY_RE.test(n))) continue;
    out.push(l.replace(/\s+/g, " ").slice(0, 240));
    if (out.length >= max) break;
  }
  return out;
}

/** The board item that sends a flagged deliverable back for a fact-check against primary sources. */
export function factCheckItem(title: string, docId: string | undefined, flags: string[]): { title: string; description: string; done: string } {
  const t = `${FACT_CHECK_PREFIX}${title}`.slice(0, 150);
  const description = [
    `The deliverable "${title}"${docId ? ` (MIND document ${docId})` : ""} states figures with legal or tax meaning without a primary source next to them:`,
    ...flags.map((f) => `- ${f}`),
    "",
    "Check each figure against the government agency's or the statute's own page (a .gov site or the official code). Correct anything wrong, and write the source URL next to every figure.",
  ].join("\n");
  const done = "A corrected copy of the deliverable in ONE markdown block: every flagged figure checked against a primary source with its URL beside it, and a short list of what changed (old value -> new value, source).";
  return { title: t, description, done };
}
export interface CycleReport {
  key: string;
  mode: AutopilotMode;
  skipped?: string;
  goalsDocId?: string;
  goalsDrafted?: boolean;
  created: string[];
  queuedForApproval: string[];
  items: CycleItemReport[];
  handedBack: string[];
  /** Approval-queue items closed because they never needed the owner. */
  tidied?: number;
  /** Jan 2 2027: open work closed as out of date (a dated brief or snapshot whose day has passed; staleWork). */
  expired?: number;
  /** v3 decision load: decided by the CEO itself, merged into a theme decision, owner decisions and setup asks left after the cycle */
  ceoDecided?: number;
  /** Dec 11 2026: approvals a KPI card asked for, kept as their own decision (not merged into a theme packet) this cycle. */
  kpiApprovals?: number;
  merged?: number;
  /** v3.4: packet steps re-triaged out of their packet this cycle (stale, internal, setup or a repeat) */
  retriaged?: number;
  /** Dec 12 2026: mixed packets split into single decisions this cycle, and v4 owner-wide decisions unwound */
  split?: number;
  unwound?: number;
  ownerOpen?: number;
  setupOpen?: number;
  /** Dec 13 2026: setup asks closed this cycle because the connection already exists (coveredTopics). */
  setupCovered?: number;
  /** Dec 13 2026: the analytics ask the measure step did NOT file, because this covers it. */
  kpiCovered?: string;
  /** v4: other companies' setup requests added to this company's owner-wide asks as notes this cycle */
  setupNoted?: number;
  /** v4: decisions marked covered by the owner-wide decision of their theme this cycle */
  covered?: number;
  /** v4: the weekly KPI scorecard document */
  scorecardDocId?: string;
  digestDocId?: string;
  /** measure step: the KPI snapshot document, how many KPIs were read, today's KPI priority and the board item planned for it */
  kpiDocId?: string;
  /** set when the KPI snapshot document could not be saved (after one retry) */
  kpiDocError?: string;
  kpiCount?: number;
  kpiPriority?: string;
  kpiItem?: string;
  /** Dec 13 2026: what the measure step did with the KPI item (the summary said "1 KPI priority item planned" even when a passing plan was awaited) */
  kpiItemState?: KpiItemState;
  /** Dec 13 2026: steps queued in EARLIER cycles that still wait on the owner and hold this cycle's KPI plan (the waiting list only named this cycle's) */
  waitingEarlier?: string[];
  /** Dec 12 2026: the KPI priority card this cycle had to delegate (the must-delegate rule), and whether it was delegated */
  kpiCard?: string; kpiDelegated?: boolean;
  summary: string;
  logId?: string;
  reportDocId?: string;
  /** v5 execution lane: steps the loop carried out this cycle (internal, same cycle; or owner-approved, the next cycle) */
  executed?: { kind: string; title: string; ref?: string; lane: "auto" | "approved"; source: string }[];
  /** v5: EXECUTE steps the lane sent to the owner's approval queue instead (outward or not provably internal) */
  execToApproval?: number;
  /** v7.9: routine pauses held because a replacement routine from the same reply was not created (the old routine keeps running) */
  pausesHeld?: number;
  /** v7.4: draft PRs not opened because the file failed the checks (their to-dos went back for revision) */
  prRejected?: number;
  /** v9: draft PRs the loop reviewed after a day: merged by the loop, handed to the owner, and one log line per review */
  prAutoMerged?: number;
  prOwnerReview?: number;
  prReviews?: string[];
  /** v5: hand-backs of an approved step that failed this cycle (not counted as executed), and failed ones retried this cycle */
  handbackFailed?: number;
  handbackRetried?: number;
  /** v6: hand-backs given up after the retry failed too (owner step: blocked for a manual fix; CEO direction: moved to the board) */
  handbackGivenUp?: number;
  /** v6.1: board work items that were owner decisions, converted to approvals this cycle */
  ownerAsksConverted?: number;
  /** v5: outcome checks written back to earlier executed steps this cycle, and how many of them settled */
  outcomes?: number;
  outcomesFinal?: number;
  /** v5: the scorecard's executed / outcome counts */
  execStats?: import("./execute.ts").ExecStats;
}

export type KpiItemState = "planned" | "kept" | "awaiting" | "reopened" | "fix";
const KPI_ITEM_PHRASE: Record<KpiItemState, string> = {
  planned: "1 KPI priority item planned",
  kept: "KPI priority item already on the board",
  awaiting: "KPI plan kept: its step waits on the owner",
  reopened: "KPI priority item reopened for a revision",
  fix: "KPI step the owner gate sent back: its fix card delegated first",
};

export function summarize(r: CycleReport): string {
  if (r.skipped) return `skipped: ${r.skipped}`;
  const parts: string[] = [];
  if (r.goalsDrafted) parts.push("drafted the company goals (proposed)");
  if (typeof r.kpiCount === "number") parts.push(`KPI snapshot: ${r.kpiCount} KPI${r.kpiCount === 1 ? "" : "s"} read${r.kpiDocError ? ", snapshot doc NOT saved" : ""}${r.kpiItem ? `, ${KPI_ITEM_PHRASE[r.kpiItemState ?? "planned"]}` : ""}`);
  if (r.created.length) parts.push(`added ${r.created.length} item${r.created.length === 1 ? "" : "s"} to the board`);
  const done = r.items.filter((i) => i.status === "done").length;
  if (r.items.length) parts.push(`delegated ${r.items.length} (${done} done, ${r.items.filter((i) => i.status === "partial").length} partial, ${r.items.filter((i) => i.status === "blocked" || i.status === "error").length} blocked${r.items.some((i) => i.status === "grader_error") ? `, ${r.items.filter((i) => i.status === "grader_error").length} grader error${r.items.filter((i) => i.status === "grader_error").length === 1 ? "" : "s"} (graded again next cycle)` : ""}${r.items.some((i) => i.status === "ungraded") ? `, ${r.items.filter((i) => i.status === "ungraded").length} ungraded (raw grader reply recorded, not held)` : ""})`);
  if (r.queuedForApproval.length) parts.push(`${r.queuedForApproval.length} waiting on owner approval`);
  if (r.executed?.length) parts.push(`executed ${r.executed.length} (${r.executed.filter((x) => x.lane === "auto").length} internal, ${r.executed.filter((x) => x.lane === "approved").length} owner-approved)`);
  if (r.handbackRetried) parts.push(`retried ${r.handbackRetried} failed hand-back${r.handbackRetried === 1 ? "" : "s"}`);
  if (r.handbackFailed) parts.push(`${r.handbackFailed} hand-back${r.handbackFailed === 1 ? "" : "s"} failed (not executed)`);
  if (r.ownerAsksConverted) parts.push(`${r.ownerAsksConverted} owner decision${r.ownerAsksConverted === 1 ? "" : "s"} taken off the bots' work and queued for the owner`);
  if (r.handbackGivenUp) parts.push(`${r.handbackGivenUp} failed hand-back${r.handbackGivenUp === 1 ? "" : "s"} given up (flagged on the card)`);
  if (r.pausesHeld) parts.push(`${r.pausesHeld} routine pause${r.pausesHeld === 1 ? "" : "s"} held until the replacement routines are live`);
  if (r.execToApproval) parts.push(`${r.execToApproval} step${r.execToApproval === 1 ? "" : "s"} sent to the approval queue by the execution lane`);
  if (r.outcomes) parts.push(`${r.outcomes} outcome check${r.outcomes === 1 ? "" : "s"} (${r.outcomesFinal ?? 0} settled)`);
  if (r.expired) parts.push(`${r.expired} out-of-date item${r.expired === 1 ? "" : "s"} closed (a brief or snapshot for a day that has passed)`);
  if (r.tidied) parts.push(`${r.tidied} approval item${r.tidied === 1 ? "" : "s"} closed as not needing the owner`);
  if (r.handedBack.length) parts.push(`${r.handedBack.length} approved item${r.handedBack.length === 1 ? "" : "s"} handed back`);
  if (r.ceoDecided) parts.push(`${r.ceoDecided} decided by the CEO in policy`);
  if (r.merged) parts.push(`${r.merged} merged into theme decisions`);
  if (r.retriaged) parts.push(`${r.retriaged} packet step${r.retriaged === 1 ? "" : "s"} re-triaged`);
  if (r.split) parts.push(`${r.split} mixed packet${r.split === 1 ? "" : "s"} split into single decisions`);
  if (r.unwound) parts.push(`${r.unwound} owner-wide decision${r.unwound === 1 ? "" : "s"} unwound`);
  const graded = r.items.filter((i) => typeof i.grade === "number");
  if (graded.length) parts.push(`graded ${graded.length} (avg ${(graded.reduce((s, i) => s + (i.grade ?? 0), 0) / graded.length).toFixed(1)}, ${graded.filter((i) => i.held).length} held)`);
  if (typeof r.ownerOpen === "number") parts.push(`${r.ownerOpen} owner decision${r.ownerOpen === 1 ? "" : "s"} open${r.setupOpen ? ` + ${r.setupOpen} setup` : ""}`);
  if (r.setupNoted) parts.push(`${r.setupNoted} setup request${r.setupNoted === 1 ? "" : "s"} from the owner's other companies noted on the open asks`);
  return parts.join("; ") || "nothing to do";
}

export function cycleLog(company: string, r: CycleReport): string {
  const rows = r.items.map((i) => `- ${i.rework ? `Rework of "${i.rework}"` : i.title} -> ${i.bot}: ${i.status.toUpperCase()}${typeof i.grade === "number" ? ` (grade ${i.grade}/10${i.gradeErrors ? `, ${i.gradeErrors} factual error${i.gradeErrors === 1 ? "" : "s"}` : ""}${i.gradeUnverified ? `, ${i.gradeUnverified} unverified` : ""}${i.revised ? ", revised once" : ""}${i.held ? ", HELD: not shipped" : ""})` : ""}. ${i.summary}${i.fallback ? " (it first answered blocked on a missing input; the fallback turn did the no-spend work possible now)" : ""}${i.ownerInputs ? ` (${i.ownerInputs} missing input${i.ownerInputs === 1 ? "" : "s"} filed as an owner ask)` : ""}${i.docId ? ` (deliverable doc ${i.docId})` : ""}`);
  return [
    `${company} company autopilot ran cycle ${r.key}. ${summarize(r)}.`,
    r.kpiDocId || r.kpiPriority ? `Measure step: KPI snapshot${r.kpiDocId ? ` MIND document ${r.kpiDocId}` : ""}${r.kpiDocError ? ` (snapshot document not saved: ${r.kpiDocError})` : ""}. ${r.kpiPriority ?? "Every measured KPI is on target."}${r.kpiItem ? ` Planned for it: ${r.kpiItem}.` : ""}${r.kpiCard ? (r.kpiDelegated ? " The KPI item was delegated in this cycle." : " The KPI item was NOT delegated in this cycle.") : ""}` : "",
    r.created.length ? `New board items: ${r.created.join("; ")}.` : "",
    rows.length ? `Delegated work:\n${rows.join("\n")}` : "",
    r.items.some((i) => i.rework) ? "Rework items: a \"rework the lowest-graded deliverable\" item is not a deliverable of its own. Its work is the reworked deliverable, graded under that deliverable's title (the new grade replaces the old one on the board, so it counts once in the weekly average, failures included). A rework that needs the owner's input is blocked with the reason and never shipped." : "",
    r.executed?.length ? `Executed (v5 execution lane):\n${r.executed.map((x) => `- ${x.lane === "approved" ? "owner-approved" : "internal"} ${x.kind}: ${x.title}${x.ref ? ` (${x.ref})` : ""}, from ${x.source}`).join("\n")}` : "",
    r.queuedForApproval.length ? `Waiting on the owner (approval queue, project ${PROJECT_TITLE}): ${r.queuedForApproval.join("; ")}.` : "",
    r.waitingEarlier?.length ? `Still waiting on the owner from earlier cycles (they hold the KPI plan): ${r.waitingEarlier.join("; ")}.` : "",
    "Nothing outward was sent, posted or spent by the autopilot.",
  ].filter(Boolean).join("\n\n");
}

export function eodReport(company: string, date: string, o: { board: BoardItem[]; dayStart: number; cycles: { key: string; summary: string }[] }): string {
  const today = (i: BoardItem) => (i.updatedAt ?? 0) >= o.dayStart;
  const work = o.board.filter((i) => !isApproval(i));
  // Jan 2 2027: an item the loop closed as out of date (staleWork) is not work done today; it is counted on its own line
  const doneToday = work.filter((i) => i.status === "done" && today(i) && !i.auto.dismissed);
  const expiredToday = work.filter((i) => i.status === "done" && today(i) && i.auto.dismissed === "expired").length;
  const inProgress = work.filter((i) => i.status === "in_progress");
  const blocked = work.filter((i) => i.status === "blocked");
  const openW = work.filter((i) => i.status === "open");
  const waiting = o.board.filter((i) => isApproval(i) && i.status !== "done" && i.auto.decided !== "rejected");
  const li = (i: BoardItem) => { const o = itemOutcome(i); return `- ${i.title}${i.auto.bot ? ` (${i.auto.bot})` : ""}${o ? `: ${line(o, 300)}` : ""}`; };
  const next = selectNext(work, 3).map((i) => `- ${i.title}`);
  return [
    `# End of day report - ${company} - ${date}`,
    `Written by the CEO autopilot. Cycles today: ${o.cycles.length ? o.cycles.map((c) => `${c.key.split("T")[1] ?? c.key}:00 ${c.summary}`).join("; ") : "none"}.`,
    `## Done today (${doneToday.length})\n${doneToday.map(li).join("\n") || "- nothing finished today"}${expiredToday ? `\n\n${expiredToday} out-of-date item${expiredToday === 1 ? "" : "s"} (a brief or snapshot for a day that has passed) closed, not done.` : ""}`,
    `## In progress (${inProgress.length})\n${inProgress.map(li).join("\n") || "- none"}`,
    `## Blocked (${blocked.length})\n${blocked.map(li).join("\n") || "- none"}`,
    `## Waiting on your approval (${waiting.length})\n${waiting.map((i) => `- ${i.title.replace(APPROVAL_PREFIX, "")}${i.auto.to ? ` -> ${i.auto.to}` : ""}${i.auto.why ? `: ${i.auto.why}` : ""}`).join("\n") || "- nothing"}\nApprove by marking the to-do done in the ${PROJECT_TITLE} project (or comment \"reject\"). Nothing outward happens without it.`,
    `## Next up\n${next.join("\n") || `- the board is empty: the next cycle plans new work (${openW.length} open)`}`,
  ].join("\n\n");
}
