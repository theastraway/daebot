// Company autopilot, one cycle: the orchestration around the pure rules in core.ts. Every outside effect goes through `deps`
// (the owner's own MIND key, the bot turns, the clock), so the whole cycle runs in tests against fakes.
//
// A cycle, in order:
//   1. claim the cycle key (idempotent: the same hour never runs twice)
//   2. find or make the board (one project "Company Autopilot" in the company's own MIND)
//   3. read the "Company goals" document; when there is none, the CEO drafts it from the company's own knowledge, marked PROPOSED
//   4. act on the owner's approval decisions (approved: handed back to the bot that asked; rejected: closed)
//   5. top the board up when it runs low (the CEO proposes items as JSON; duplicates are dropped)
//   6. pick the next items by value/effort/priority and hand each to the right bot by role, in its own thread, with a definition of done
//   7. read each result: file the deliverable in the company MIND, comment and move the to-do, queue every outward step for approval
//   8. log the cycle as an entry in the company MIND
// Report mode writes the end-of-day report instead of steps 4-7.
import {
  APPROVAL_PREFIX, AUTO_TAG, BOARD_LIMIT, GOALS_TITLE, classifyApproval, normTitle, sameWork, setupTopic, LAUNCH_PROJECT_TITLE, MIN_OPEN, PROJECT_TITLE,
  FACT_CHECK_PREFIX, approvalDecision, approvalKey, cycleKey, factCheckFlags, factCheckItem, cycleLog, dedupePlan, documentFrom, eodReport, findCeo, goalsPrompt, goalsProposed,
  blockedFallbackPrompt, heldRetryLine, isApproval, ownerInputs, waitingSteps, spentKpiCards, splitSettled, isOpenWork, kpiCardFor, parsePlan, parseResult, pickBot, planPrompt, selectNext, summarize, toBoardItem, workPrompt, zoned, staleWork, STALE_MAX,
  continuePrompt, cutOff, doneFor, internalDone, isRework, reworkBrief, reworkTarget, stitch, REPLY_FORMAT, isOwnerAskItem, carriedAsk, OWNER_ASK_WHY, MAX_ATTEMPTS, coveredTopics,
} from "./core.ts";
import { normalizeProviders } from "../mind/integrations.ts";
import type { AutopilotMode, Approval, AutoSpec, BoardItem, BotLite, CycleItemReport, CycleReport, PlannedItem, PromptCompany, WorkResult } from "./core.ts";
import type { AutopilotStore } from "./store.ts";
import { CREDIT_MARK } from "./store.ts";
import type { OwnerGroups } from "./owner.ts";
import { MISSING_INPUT, PACKET_MAX, THEME_LABEL, actionSig, digestDoc, digestEntries, kpiOfApproval, kpiRecommend, packetOk, packetText, parsePicks, partialApproval, picksPrompt, recommend, sameDecision, splitPacket, triage } from "./decisions.ts";
import type { PacketChild, Theme, Triage } from "./decisions.ts";
import { anchorRegrade, changedLines, checkCitations, citedSources, idsIn, namesFile, ownRecordText, correctable, correctionPrompt, enforceGate, gradeNote, formatReminderPrompt, gradePrompt, parseGrade, passes, quickGradePrompt, revisePrompt, type PendingStep } from "./quality.ts";
import type { CitationCheck, DocRef, Grade, Measured, QueueItem } from "./quality.ts";
import { applyGoalTargets, compareGoals, decisionsWaiting, exportStamp, exportValues, ghRead, githubServer, kpiBrief, measure, missingOf, priorityOf, setupAskAction, snapshotDoc, toolText } from "./kpi.ts";
import type { KpiDeps, KpiPriority, KpiValue } from "./kpi.ts";
import { WEEK_MIN_DAYS, buildScorecard, mondayOf, parseSnapshot, scorecardDoc, scorecardTitle, snapStamp } from "./scorecard.ts";
import type { Snap } from "./scorecard.ts";
import { EXEC_PER_CYCLE, HANDBACK_RETRIES, INSTRUCTION_CHANGES_PER_CYCLE, OUTCOME_PER_CYCLE, OUTCOME_WINDOW_MS, PR_REVIEW_AFTER_MS, ROUTINE_CHANGES_PER_CYCLE, ROUTINES_MAX, ROUTINES_PER_CYCLE, enabledOf, TODOS_PER_CYCLE, execSection, execKind, execStats, executionLane, isFailedRecord, outcomeOf, parseExecute, carryPrFiles, parsePrReview, prAutoMergeCheck, prContent, prReviewPrompt, prStateOf, PR_REVIEW_THREAD } from "./execute.ts";
import type { ExecRecord, ExecStep, OutcomeFacts } from "./execute.ts";
import { applyHunks, isNotFound, parseFileContents, parseHunks, validatePrFile } from "./prfile.ts";
import { BUILD_LOG_LINES, buildErrorLines, buildLogNote, guardNote, prebuildOf, vercelDeployment, vercelLogLines, vercelTokenFor } from "./buildlog.ts";
import { AUTOPILOT_STATUS_NOTE } from "../mind/todo-reading.ts";

export interface TurnOut { ok: boolean; finalText: string; threadId: string; error?: string }

export interface CycleDeps {
  /** Display name of the company (the account's username). */
  company: string;
  tz: string;
  store: AutopilotStore;
  /** One MIND call with the OWNER's key (the company MIND). Returns the parsed JSON body (or text). Throws on HTTP errors. */
  mind(tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown>;
  bots(): BotLite[];
  /** One fresh server-side turn in a bot's thread (origin bot: it can never grant an outward-action confirmation). */
  turn(botId: string, thread: string, text: string, signal: AbortSignal): Promise<TurnOut>;
  now(): number;
  turnTimeoutMs?: number;
  perCycle?: number;
  /** v3 quality gate: grade every deliverable before it may ship (8/10, no factual errors, no unverified claims). Off in old tests. */
  gate?: boolean;
  /** Grader turn limit (default 6 minutes). */
  gradeTimeoutMs?: number;
  /** Measure step (kpi.ts): read KPIs read-only, file a dated snapshot, plan one item for the KPI that is behind. Off in old tests. */
  kpi?: boolean;
  /** Public GET for the KPI step (global fetch in production). */
  fetchImpl?: typeof fetch;
  /** MIND REST with the owner's key (GitHub reads through the company's MIND GitHub connection). */
  mindRest?: KpiDeps["mindRest"];
  /** Jan 1 2027: the wait between reads of a new draft PR's build status (tests pass an instant one). Default: a real timer. */
  sleep?(ms: number, signal?: AbortSignal): Promise<void>;
  /** DNS for the KPI step's public-host check (tests pass a fake). */
  resolve?: KpiDeps["resolve"];
  /** The bearer secret for one of this company's KPI feeds (bound to the owner and the feed's host; gateway env). */
  feedSecret?: KpiDeps["feedSecret"];
  /** v4: the owner group (one setup ask per topic across the owner's companies). Absent: setup asks are deduped per company only. */
  group?: GroupCtx;
  /** v5: the company bots' routines (the execution lane adds internal routines and checks that they ran). Absent: routine steps are not executed. */
  routines?: RoutineAccess;
  /**
   * The company MIND's credit balance (GET /developer/v1/credits with the owner's key; free). null or undefined: unknown. Absent: no
   * credit gate (old tests). A balance at or below 0 pauses the cycle before any model turn: see Cycle.creditGate.
   */
  credits?(signal: AbortSignal): Promise<number | null | undefined>;
  /** v7.3: the company bots' own instructions (DAEBOT.md), for the lane's "instructions" kind. Absent: those steps are not executed. */
  instructions?: InstructionsAccess;
  /** Jan 1 2027: the read token for a Vercel team's build logs (default: AUTOPILOT_VERCEL_TOKENS / AUTOPILOT_VERCEL_TOKEN, gateway env). */
  vercelToken?(team: string): string | undefined;
}

/** v7.3: read and replace one company bot's instructions (DAEBOT.md). `set` throws when the bot store refuses (over its size cap). */
export interface InstructionsAccess { get(botId: string): string; set(botId: string, text: string): void }
/** v7.3: bots whose instructions the lane never changes: the autopilot's own and the Heartbeat (the CEO is refused separately). */
const LOCKED_BOT = /\b(autopilot|heartbeat)\b/i;

/**
 * A MIND refusal for credits (Dec 3 2026: MINDforScience at -0.3 of 350 answered every write with HTTP 402 usage_limit_reached, and every
 * delegated turn ended without an answer). Matches the MIND client's error text and the provider's billing codes.
 */
export function isCreditError(e: unknown): boolean {
  const t = String((e as Error)?.message ?? e ?? "");
  return /insufficient_credits|usage_limit_reached|free_usage_exhausted|spend_cap_reached|plan has no credits|no credits left|out of (?:MIND )?credits|HTTP 402\b/i.test(t);
}
/**
 * v6: a hand-back reply that carried nothing out: no EXECUTE step, almost no text outside the trailer, and a SUMMARY that is missing or a
 * bare acknowledgement ("ok", "noted", "done"). Such a reply used to be logged as a prepared (executed) step.
 */
export function emptyHandback(text: string): boolean {
  const t = text ?? "";
  if (parseExecute(t).length) return false;
  const prose = t.replace(/```[\s\S]*?(```|$)/g, " ").replace(/^\s*\**(RESULT|SUMMARY)\**\s*:.*$/gim, " ").replace(/[^a-z0-9]+/gi, " ").trim();
  if (prose.length >= 25) return false;
  const s = /^\s*\**SUMMARY\**\s*:\s*(.+)$/im.exec(t)?.[1]?.trim() ?? "";
  return !s || /^(ok|okay|done|noted|understood|acknowledged|got it|will do|on it|yes)[.!]?$/i.test(s) || s.replace(/[^a-z0-9]+/gi, " ").trim().length < 8;
}

/** How long the credit read may take before the cycle goes on without it. */
const CREDIT_READ_MS = 15_000;
const CREDIT_CARD_TITLE = "Autopilot paused: the company MIND is out of credits";

/** v5: what the execution lane may do with routines: add one on a company bot, count the ones it added, read one's runs. */
export interface RoutineAccess {
  add(botId: string, r: { name: string; prompt: string; expression: string }): string;
  /** routines on this bot that the lane added (name starts with LANE_ROUTINE_PREFIX) */
  count(botId: string): number;
  /** runs since a time; null when the routine is gone */
  status(routineId: string, since: number): { runs: number; lastStatus?: string; enabled?: boolean } | null;
  /** v7: an existing routine on one of these bots, by id or exact name (case-insensitive); null when none. `locked`: the autopilot's own or a built-in routine, never changed by the lane. */
  find?(ref: string, botIds: string[]): LaneRoutine | null;
  /** v7: apply a change to an existing routine (the lane checked it); throws when the routine store refuses it. */
  update?(routineId: string, patch: { prompt?: string; expression?: string; enabled?: boolean }): void;
  /** v7: every routine on these bots, for a routine item's work prompt */
  list?(botIds: string[]): LaneRoutine[];
}
export interface LaneRoutine { id: string; botId: string; name: string; prompt: string; expression?: string; enabled: boolean; timed: boolean; locked: boolean }
export const LANE_ROUTINE_PREFIX = "Autopilot routine: ";

/** The whole measure step (all reads side by side) gets this long; a slow source is a note in the snapshot, never a stuck cycle. */
export const KPI_STEP_MS = 90_000;
/** Where the owner-wide part of a decision's description starts (v4): everything after it is rewritten each cycle. */
const OWNER_WIDE_MARK = "\n\n## Owner-wide: the same theme in the owner's other companies";
/** The weekly scorecard looks for KPI snapshots in at most this many pages of 100 documents (newest first). */
export const SCORECARD_PAGES = 6;
/** Wait before the one retry of a failed KPI snapshot save (a MIND blip or a deploy restart). */
export const KPI_DOC_RETRY = { ms: 3_000 };
/** A KPI priority item is planned at most once a day per priority (an unfinished one is never duplicated). */
const KPI_ITEM_EVERY_MS = 20 * 60 * 60_000;

const THREAD_MAX = 60;
/** v5: the only GitHub write tools the execution lane may call (a branch, a file, a DRAFT pull request); never a merge. */
const PR_WRITE_TOOLS = new Set(["create_branch", "create_or_update_file", "create_pull_request"]);
/** v7.4: the two reads a draft PR needs first: the repo's default branch, and the file it would replace there. */
const PR_READ_TOOLS = new Set(["search_repositories", "get_file_contents"]);
/** v9: the draft PR review (reviewDraftPr): reads, marks ready, squash-merges. Used only on a PR the loop itself opened. */
const PR_REVIEW_TOOLS = new Set(["pull_request_read", "update_pull_request", "merge_pull_request"]);
/** Jan 1 2027: after opening a draft PR the lane reads its build status (pull_request_read get_status) and closes it when the build fails. */
const PR_BUILD_TOOLS = new Set(["pull_request_read", "update_pull_request"]);
/** How large a file the lane asks MIND's gateway for (its default cap is 20,000 characters; MINDapp tools/call max_text). */
export const PR_READ_MAX_TEXT = 200_000;
/** The build wait after a draft PR opens: reads every PR_BUILD_POLL_MS, at most PR_BUILD_POLLS times (about 4 minutes, a Vercel build). */
export const PR_BUILD_POLL_MS = 20_000;
export const PR_BUILD_POLLS = 12;
/** Reads with no status at all before the lane decides the repo has no build check (Vercel posts "pending" within seconds of a push). */
export const PR_BUILD_NONE_AFTER = 4;
export type BuildState = "success" | "failure" | "pending" | "none" | "unknown";
/**
 * The combined commit status of a PR head (GitHub MCP pull_request_read get_status): success, failure (failure or error), pending,
 * none (no status reported), unknown (unreadable). Vercel reports its preview build here (context "Vercel").
 */
export function buildStateOf(text: string): { state: BuildState; why: string; url?: string } {
  let j: any;
  try { j = JSON.parse(text); } catch { return { state: "unknown", why: "the build status could not be read" }; }
  const st: any[] = Array.isArray(j?.statuses) ? j.statuses : [];
  const bad = st.find((x) => /^(failure|error)$/.test(String(x?.state)));
  if (bad || /^(failure|error)$/.test(String(j?.state)) && st.length) return { state: "failure", url: typeof bad?.target_url === "string" ? bad.target_url : undefined, why: `${String(bad?.context ?? "the build")} failed${bad?.description ? `: ${prLine(bad.description, 160)}` : ""}${bad?.target_url ? ` (${prLine(bad.target_url, 160)})` : ""}` };
  if (!st.length) return { state: "none", why: "no build status on the PR" };
  if (st.some((x) => String(x?.state) === "pending")) return { state: "pending", why: `${st.filter((x) => String(x?.state) === "pending").map((x) => String(x?.context ?? "build")).join(", ")} still building` };
  return st.every((x) => String(x?.state) === "success") ? { state: "success", why: `${st.map((x) => String(x?.context ?? "build")).join(", ")} passed` } : { state: "unknown", why: `build status ${prLine(j?.state, 40)}` };
}
const prLine = (v: unknown, max: number): string => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
/** Approval items read for an owner decision per cycle. */
const DECIDE_MAX = 40;
/** Queue items the tidy pass may close per cycle (bounded work; the rest goes next cycle). */
const TIDY_MAX = 80;
/** Dec 12 2026: packet steps reopened as single decisions per tidy pass when a mixed packet is split (the rest go next pass). */
export const SPLIT_MAX = 60;
/** Packet children handed back per cycle after the owner approves a merged decision (the rest go next cycle). */
const HANDBACK_MAX = 8;
/** v6.1: board work items that are owner decisions, converted to approvals per cycle. */
const OWNER_ASK_PER_CYCLE = 10;
/** A hand-back turn only prepares the approved step: 5 minutes. */
const HANDBACK_MS = 5 * 60_000;
/**
 * Turn limits. A deliverable turn on the hosted fast models runs about 15 tool rounds at 30-40 s each (Nov 30 16:00 cycles: every
 * worker turn was still drafting at the old 10-minute mark, every grader still checking claims at 6), so the limits sit above that.
 * Worst case: planning 15, then per item (side by side) work 15 + grade 9 + retry 5 + revision 15 + grade 9 + retry 5, then the
 * digest 4: about 77 min, inside the 90-minute cycle limit.
 */
export const WORK_TURN_MS = 15 * 60_000;
export const GRADE_TURN_MS = 9 * 60_000;
export const GRADE_RETRY_MS = 5 * 60_000;
/**
 * v7.3: the retry when grading a REVISION (grade attempt 2 or 3). Dec 6 12:00 ET, AstraHQ "Push server relay endpoint": the anchored
 * re-grade is longer (the first grade, the changed lines, the revised draft) and its tool-less retry ran past 5 minutes, so a revised
 * draft was held as "could not be graded". Only this retry gets 12 minutes; first grades, work turns and continuations keep theirs.
 */
export const REVISION_GRADE_RETRY_MS = 12 * 60_000;
/** v7.3: a format-reminder turn (the grader answered without a grade block): it only restates its verdict as the block. */
export const GRADE_FORMAT_MS = 3 * 60_000;
/** The limit of the grader's tool-less retry: 12 minutes when a revision is graded (attempt 2 or 3), else 5. */
export const gradeRetryMs = (attempt: number): number => attempt >= 2 ? REVISION_GRADE_RETRY_MS : GRADE_RETRY_MS;
/** v7.3: a deliverable whose grader failed this many cycles in a row is held as blocked (each single failure retries next cycle). */
export const MAX_GRADER_ERRORS = 3;
/**
 * A continuation turn after the model's output limit cut a reply off: one per draft, 5 minutes (it only writes the rest). Worst case
 * with one on both the draft and the revision: the 77 minutes above plus 10, still inside the 90-minute cycle limit.
 */
export const CONTINUE_TURN_MS = 5 * 60_000;
/** v9: the CEO bot's review of a low-risk draft PR before the loop merges it. */
export const PR_REVIEW_TURN_MS = 4 * 60_000;
const CONTINUE_MAX = 2;
/**
 * v7.5: the cycle's own time budget (routines/runner.ts stops a cycle at 90 minutes). A REVISION or correction turn may run past the
 * work-turn limit (Dec 6-7, AstraHQ mobile-engineer: long revisions were cut at the old limits) but only while the cycle still has room
 * for the grade that follows: see Cycle.revisionLimit. Every other turn keeps its limit.
 */
export const CYCLE_LIMIT_MS = 90 * 60_000;
/** v7.5: the hard cap of a revision or correction turn (the work-turn limit x 4/3: 20 minutes), and of its continuation (x 2: 10 minutes). */
export const REVISION_TURN_FACTOR = 4 / 3;
export const REVISION_CONTINUE_FACTOR = 2;
/** v7.5: what a raised revision turn must leave in the cycle: the re-grade and its retry. */
export const REVISION_RESERVE_MS = GRADE_TURN_MS + REVISION_GRADE_RETRY_MS;
/** v7.5: base x factor, capped so the cycle (started at t0) keeps REVISION_RESERVE_MS, never below base. */
export function revisionLimitMs(t0: number, now: number, base: number, factor: number): number {
  const raised = Math.round(base * factor);
  const left = t0 + CYCLE_LIMIT_MS - now - REVISION_RESERVE_MS;
  return Math.max(base, Math.min(raised, left));
}   // v3.4: a long draft can need two (Dec 1 16:00 ET: three drafts were still cut after one)
const threadFor = (title: string): string => `Autopilot: ${title}`.replace(/\s+/g, " ").slice(0, THREAD_MAX);
/** MIND titles: no slash, parentheses or em dash. */
export const cleanTitle = (s: string): string => s.replace(/[\\/()—–[\]]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150);

/** How many pages (100 each) of the company's documents the grader's citation check reads per cycle. */
const DOC_INDEX_PAGES = 40;
/** Reads of company bots' own MINDs for cited document ids, per cycle (Jan 2 2027, card 69384d94). */
const BOT_DOC_LOOKUPS = 24;

function listOf(j: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(j)) return j;
  if (j && typeof j === "object") for (const k of keys) { const v = (j as Record<string, unknown>)[k]; if (Array.isArray(v)) return v; }
  return [];
}
/** A KPI card's description with the feed data-honesty brief added, or undefined when it has it already (or there is none). */
export function withHonesty(description: string | undefined, honesty: string | undefined): string | undefined {
  if (!honesty) return undefined;
  const d = description ?? "";
  if (d.includes("holds the ONLY measured numbers")) {
    // An older brief is swapped for today's (its numbers move every cycle).
    const at = d.indexOf("The KPI snapshot holds the ONLY measured numbers");
    if (at < 0) return undefined;
    const end = d.indexOf("\n\n", at);
    const next = `${d.slice(0, at)}${honesty}${end >= 0 ? d.slice(end) : ""}`.slice(0, 5000);
    return next === d ? undefined : next;
  }
  return `${d}\n\n${honesty}`.slice(0, 5000);
}

/**
 * A KPI card's description with its "KPI:" and "KPI snapshot:" lines set to this cycle's reading, or undefined when nothing changes. A card
 * that never had those lines is left alone.
 */
export function withReading(description: string | undefined, line: string, docId: string | undefined): string | undefined {
  const d = description ?? "";
  let next = d.replace(/^KPI: .+$/m, () => `KPI: ${line}`);
  if (docId) next = next.replace(/^KPI snapshot: MIND document [\w-]+\.?$/m, () => `KPI snapshot: MIND document ${docId}.`);
  next = next.slice(0, 5000);
  return next === d ? undefined : next;
}

function idOf(j: unknown): string | undefined {
  if (typeof j === "string") { const m = /\b(?:saved (?:document|entry) )?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{24,})\b/i.exec(j); return m?.[1]; }
  const r = j as Record<string, unknown> | null;
  const v = r && (r.todo_id ?? r.task_id ?? r.item_id ?? r.project_id ?? r.id ?? r.document_id ?? r.doc_id ?? r.entry_id ?? (r.todo as Record<string, unknown> | undefined)?.todo_id);
  return v ? String(v) : undefined;
}

/** v7.1: the deliverable's EXECUTE steps, for the grader (they are applied only after a passing grade). */
export const pendingOf = (text: string): PendingStep[] => parseExecute(text).map((x) => ({ kind: execKind(x.kind) ?? x.kind, title: x.title, routine: x.routine, schedule: x.schedule, enabled: x.enabled, repo: x.repo, path: x.path, ...(execKind(x.kind) === "pr" ? { content: prContent(x), fromBody: x.content === undefined && x.edits === undefined } : {}) }));

export class Cycle {
  private d: CycleDeps;
  private report: CycleReport;
  private company: PromptCompany = { name: "", goals: "", goalsProposed: false };
  private projectId = "";
  /** The launch checklist project ("Launch"), when the company has one: its to-dos are on the board too. */
  private launchId = "";
  /** Lowercased titles on the board (dedupes the fact-check items this cycle adds). */
  private titles = new Set<string>();
  /** The measure step's brief for the planning CEO (empty when the step is off or failed). */
  private kpiText = "";
  /** Setup topics already connected this cycle (coveredTopics: operator notes + live MIND apps and MCP servers). Loaded once per cycle. */
  private coveredMap?: Map<string, string>;

  /**
   * Dec 13 2026 (to-do b284c037): what is already connected, so no "sign-in only you can do" is filed or kept for it. Reads the company's
   * MIND apps (GET /integrations) and MCP servers (GET /mcp/servers) with the company key; a read that fails counts as nothing connected.
   */
  private async loadCovered(signal: AbortSignal): Promise<Map<string, string>> {
    if (this.coveredMap) return this.coveredMap;
    const live: { provider: string; ok: boolean; mail?: boolean }[] = [];
    if (this.d.mindRest) {
      try {
        for (const p of normalizeProviders(await this.d.mindRest("GET", "/integrations", undefined, signal)).providers) live.push({ provider: p.provider, ok: p.connected && !p.needsReconnect, mail: p.caps.includes("mail") });
      } catch { /* none */ }
      try {
        const j = await this.d.mindRest("GET", "/mcp/servers", undefined, signal) as Record<string, unknown>;
        for (const x of (Array.isArray(j?.servers) ? j.servers : []) as Record<string, unknown>[]) {
          const name = String(x.integration ?? x.name ?? "");
          if (name) live.push({ provider: name, ok: x.enabled !== false && x.status !== "error" && x.needs_reauth !== true });
        }
      } catch { /* none */ }
    }
    this.coveredMap = coveredTopics(this.d.store.data.kpi?.covered, live);
    return this.coveredMap;
  }

  /** The newest operator KPI export doc of this company (kpi.exports), as KPI values. Never throws. */
  private async readExports(signal: AbortSignal): Promise<{ values: KpiValue[]; errors: string[] }> {
    const errors: string[] = [];
    const company = cleanTitle(this.d.company);
    let best: { id: string; at: string } | undefined;
    for (let page = 1; page <= 3; page++) {
      let j: unknown;
      try { j = await this.d.mind("documents", { action: "list", page, page_size: 100 }, signal); } catch { break; }
      const docs = listOf(j, "documents") as Record<string, unknown>[];
      for (const x of docs) { const at = exportStamp(String(x.title ?? ""), company); if (at && (!best || at > best.at)) best = { id: String(x.id ?? x.document_id), at }; }
      if (docs.length < 100) break;
    }
    if (!best) return { values: [], errors: ["export: no \"KPI export\" document yet"] };
    return { values: exportValues(await this.docText(best.id, signal), best.at, this.d.now(), errors), errors };
  }
  /** Dec 13 2026: the board as last read this cycle (board()): its to-do ids are the company's own records for the citation check. */
  private lastBoard: BoardItem[] = [];
  /** Jan 2 2027: true when the main board read hit BOARD_LIMIT, so older to-dos exist past it (olderBoardIds). */
  private boardCut = false;
  /** Jan 2 2027: the ids of the main board's to-dos past the first BOARD_LIMIT, read once per cycle and only when a citation needs them. */
  private olderIndex?: Promise<string[]>;
  /** Dec 11 2026: the company's document ids and titles, read once per cycle for the grader's citation check (quality.ts checkCitations). */
  private docIndex?: Promise<DocRef[] | undefined>;
  private botDocReads = 0;
  /** Dec 12 2026: the company's folder ids, read once per cycle (a deliverable may cite a MIND folder by id, e.g. a Leads folder). */
  private folderIndex?: Promise<Set<string>>;
  /** The READMEs of the company's own repos, read once per cycle (readmeNames). */
  private readmes?: Promise<string[]>;
  /** Dec 12 2026: the company's MIND GitHub connection id, looked up once per cycle for the citation check's repo reads. */
  private ghServer?: Promise<string | undefined>;
  /** Dec 12 2026: this cycle's KPI snapshot document body (the ids it names are the autopilot's own citations). */
  private kpiDoc = "";
  /** v5: steps executed this cycle (EXEC_PER_CYCLE) and routines added (ROUTINES_PER_CYCLE). */
  private execCount = 0;
  private routinesAdded = 0;
  /** v7.3: bots whose instructions the lane appended to this cycle (INSTRUCTION_CHANGES_PER_CYCLE), one append per bot. */
  private instructionsChanged = new Set<string>();
  /** v7: existing routines changed this cycle (ROUTINE_CHANGES_PER_CYCLE), by id so one routine is changed once. */
  private routinesChanged = new Set<string>();
  /** v7.4: board to-do id -> why its draft PR file was refused this cycle (the to-do goes back for revision) */
  private prRejected = new Map<string, string[]>();
  /** Jan 1 2027: a red build found by the day-later review, with its log lines: checkOutcomes writes it as spec.autopilot.needsRevision. */
  private reviewRevision = new Map<string, string>();
  private todosAdded = 0;
  /** Dec 12 2026: today's KPI priority card, which this cycle must delegate (set by the measure step). */
  private kpiMust?: string;
  /** The first credit refusal (HTTP 402) any MIND call hit this cycle: the cycle then ends "blocked", not "done" or "error". */
  private creditHit = "";
  /** One credit read after a failed turn (memoized per cycle). */
  private creditCheck?: Promise<boolean>;
  /** v7.5: when this cycle started (the revision limit's hard cap counts from here). */
  private readonly t0: number;

  /**
   * v7.5: the limit of a revision or correction turn (and of its continuation): base x factor, capped so the cycle keeps
   * REVISION_RESERVE_MS for the grade after it, and never below the base limit every other turn has. Lane revision steps only.
   */
  revisionLimit(base: number, factor: number): number { return revisionLimitMs(this.t0, this.d.now(), base, factor); }

  constructor(d: CycleDeps, mode: AutopilotMode) {
    // Every MIND call goes through here, so a credit refusal anywhere (a board write, a document, the execution lane) is noticed.
    const mind = d.mind;
    this.d = { ...d, mind: async (tool, args, signal) => {
      try { return await mind(tool, args, signal); } catch (e) { if (!this.creditHit && isCreditError(e)) this.creditHit = String((e as Error)?.message ?? e).replace(/\s+/g, " ").slice(0, 160); throw e; }
    } };
    this.report = { key: cycleKey(mode, d.now(), d.tz), mode, created: [], queuedForApproval: [], items: [], handedBack: [], summary: "" };
    this.company.name = d.company;
    this.t0 = d.now();
  }

  get key(): string { return this.report.key; }

  async run(signal: AbortSignal, force = false): Promise<CycleReport> {
    const r = this.report;
    const claim = this.d.store.begin(r.key, this.d.now(), force);
    if (!claim.ok) { r.skipped = claim.why; r.summary = summarize(r); return r; }
    if (await this.creditGate(signal)) return r;
    try {
      const bots = this.d.bots();
      const ceo = findCeo(bots);
      if (!ceo) throw new Error("this account has no CEO bot (a bot whose slug is ceo or ends in -ceo)");
      this.projectId = await this.ensureProject(signal);
      if (r.mode === "scorecard") {
        await this.scorecard(signal, force);
        this.d.store.finish(r.key, this.d.now(), "done", r.summary ?? "");
        return r;
      }
      if (r.mode === "report") {
        const board = await this.board(signal);
        const z = zoned(this.d.now(), this.d.tz);
        const text = eodReport(this.d.company, z.date, { board, dayStart: this.dayStart(), cycles: this.d.store.cyclesOn(z.date).map((c) => ({ key: c.key, summary: c.summary ?? "" })) });
        r.reportDocId = await this.saveDoc(`End of day report ${cleanTitle(this.d.company)} ${z.date}`, text, ["autopilot", "eod-report"], signal);
        r.summary = `end-of-day report filed${r.reportDocId ? ` (doc ${r.reportDocId})` : ""}`;
        this.d.store.finish(r.key, this.d.now(), "done", r.summary);
        return r;
      }
      await this.loadGoals(ceo, signal);
      let board = await this.board(signal);
      // MEASURE: real KPIs, read-only, against the goals; the KPI that is behind becomes today's priority item on the board.
      if (this.d.kpi) {
        try { if (await this.measureStep(board, bots, signal)) board = await this.board(signal); } catch { /* the measure step is extra; never costs the cycle */ }
      }
      // CLOSE THE LOOP (v5): every step an earlier cycle executed gets its outcome checked and written back to its deliverable.
      try { if (await this.checkOutcomes(board, signal)) board = await this.board(signal); } catch { /* the outcome check is extra; never costs the cycle */ }
      // v5: an approved step whose hand-back failed on an earlier cycle is handed back again, once.
      try { if (await this.retryHandbacks(board, bots, signal)) board = await this.board(signal); } catch { /* extra; never costs the cycle */ }
      // v6.1: an owner decision that landed on the board as bot work goes to the owner's queue instead (a bot cannot approve).
      try { if (await this.convertOwnerAsks(board, signal)) board = await this.board(signal); } catch { /* extra; never costs the cycle */ }
      if (await this.tidyApprovals(board, bots, signal)) board = await this.board(signal);
      await this.decideApprovals(board, bots, signal);
      board = await this.board(signal);
      // Jan 2 2027 (to-do 113bc032): a brief or snapshot for a day that has passed is closed, so live work gets the slots (and, when the
      // board runs short, the CEO plans new work).
      try { if (await this.expireStale(board, signal)) board = await this.board(signal); } catch { /* extra; never costs the cycle */ }
      if (board.filter(isOpenWork).length < MIN_OPEN) {
        await this.plan(ceo, board, bots, signal);
        board = await this.board(signal);
      }
      const k = Math.max(1, Math.min(6, this.d.perCycle ?? this.d.store.data.perCycle ?? 3));
      const pick = (i: BoardItem) => pickBot(i.auto.role ?? "", `${i.title} ${i.description ?? ""}`, bots);
      this.titles = new Set(board.map((i) => i.title.trim().toLowerCase()));
      // Dec 12 2026 hard rule: a KPI that is behind gets its card delegated in this cycle, before any other work (selectNext `must`).
      const must = this.kpiMust && board.some((i) => i.id === this.kpiMust) ? [this.kpiMust] : [];
      const chosen = selectNext(board, k, (i) => (pick(i) ?? ceo).id, must);
      if (must.length) { r.kpiCard = must[0]; r.kpiDelegated = chosen.some((i) => i.id === must[0]); }
      const busy = new Set(chosen.map((i) => i.id));
      const results = await Promise.allSettled(chosen.map((i) => isRework(i) ? this.rework(i, board, bots, busy, signal) : this.work(i, pick(i) ?? ceo, signal)));
      results.forEach((x, n) => { if (x.status === "rejected") r.items.push({ todoId: chosen[n].id, title: chosen[n].title, bot: pick(chosen[n])?.slug ?? "?", status: "error", summary: String((x.reason as Error)?.message ?? x.reason).slice(0, 200), approvals: 0 }); });
      // The steps this cycle's work queued join the theme decisions too, so the owner never sees a raw queue; then the daily digest.
      try {
        board = await this.board(signal);
        if (await this.tidyApprovals(board, bots, signal)) board = await this.board(signal);
        await this.digest(board, signal);
      } catch { /* the digest is extra; the cycle's work is already filed */ }
      r.summary = summarize(r);
      r.logId = await this.remember(`Company autopilot cycle ${cleanTitle(this.d.company)} ${r.key.slice(6).replace("T", " ")}:00`, cycleLog(this.d.company, r), ["autopilot", "cycle"], signal).catch(() => undefined);
      if (this.creditHit) {
        r.summary = `blocked: company MIND ${CREDIT_MARK} during this cycle (${this.creditHit}). Add credits at m-i-n-d.ai. ${r.summary}`;
        this.d.store.finish(r.key, this.d.now(), "blocked", r.summary);
        return r;
      }
      this.d.store.finish(r.key, this.d.now(), "done", r.summary);
      return r;
    } catch (e) {
      // A failed turn (planning, the goals) whose real cause is the credit balance: say so instead of "error".
      if (this.creditHit || isCreditError(e) || await this.outOfCredits(signal).catch(() => false)) {
        r.summary = `blocked: company MIND ${CREDIT_MARK}: no MIND API work this cycle (${this.creditHit || String((e as Error)?.message ?? e).replace(/\s+/g, " ").slice(0, 160)}). Add credits at m-i-n-d.ai.`;
        this.d.store.finish(r.key, this.d.now(), "blocked", r.summary);
        return r;
      }
      // A failed step (the CEO could not plan, a turn died) never costs the owner the decision load and the digest.
      if (this.projectId && r.mode === "cycle" && r.ownerOpen === undefined) {
        try { const board = await this.board(signal); const bots = this.d.bots(); if (await this.tidyApprovals(board, bots, signal)) await this.digest(await this.board(signal), signal); else await this.digest(board, signal); } catch { /* best effort */ }
      }
      r.summary = `error: ${String((e as Error)?.message ?? e).slice(0, 300)}${typeof r.ownerOpen === "number" ? `; ${r.ownerOpen} owner decisions open` : ""}`;
      this.d.store.finish(r.key, this.d.now(), "error", r.summary);
      return r;
    }
  }

  /**
   * Credit gate, before any MIND call or model turn. The company MIND at or below 0 credits: the cycle ends "blocked" (the first time;
   * the owner gets one board card) or "skipped" (still out, inside CREDIT_BLOCK_WINDOW_MS of the last block). Nothing else runs, so no
   * delegation burns an attempt and no board item is pushed to blocked for a reason that is not its own. When the balance cannot be
   * read, a block inside the window still skips; past it the cycle tries again. Credits back: the card is closed and the cycle runs.
   * True when the cycle stopped here.
   */
  private async creditGate(signal: AbortSignal): Promise<boolean> {
    if (!this.d.credits) return false;
    const r = this.report;
    const st = this.d.store;
    const bal = await this.readCredits(signal);
    const last = st.lastCreditBlock(this.d.now(), r.key);
    if (typeof bal === "number" && bal > 0) {
      if (st.data.creditCardId) {
        const id = st.data.creditCardId;
        await this.d.mind("todos", { action: "complete", todo_id: id, notes: `${AUTO_TAG} Credits are back (balance ${bal}); the autopilot resumed in cycle ${r.key}.` }, signal).catch(() => undefined);
        st.set({ creditCardId: "" });
      }
      return false;
    }
    if (typeof bal !== "number" && !last) return false;
    const when = last ? new Date(last.finishedAt ?? last.startedAt).toISOString().slice(0, 16).replace("T", " ") + "Z" : "";
    const balNote = typeof bal === "number" ? `balance ${bal}` : "balance could not be read";
    if (last) {
      r.summary = `skipped: company MIND still ${CREDIT_MARK} (${balNote}; last blocked at ${when}). Nothing was run. Add credits at m-i-n-d.ai.`;
      st.finish(r.key, this.d.now(), "skipped", r.summary);
      return true;
    }
    r.summary = `blocked: company MIND ${CREDIT_MARK} (${balNote}): no delegations, model turns or MIND writes this cycle. Add credits at m-i-n-d.ai; the autopilot resumes by itself on the first cycle after.`;
    await this.creditCard(bal as number, signal).catch(() => undefined);
    st.finish(r.key, this.d.now(), "blocked", r.summary);
    return true;
  }

  private async readCredits(signal: AbortSignal): Promise<number | null | undefined> {
    if (!this.d.credits) return undefined;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([this.d.credits(signal), new Promise<undefined>((ok) => { timer = setTimeout(() => ok(undefined), CREDIT_READ_MS); })]);
    } catch { return undefined; } finally { clearTimeout(timer); }
  }

  /** One open card on the board says why the autopilot is paused (board writes still work at 0 credits). Best effort. */
  private async creditCard(bal: number, signal: AbortSignal): Promise<void> {
    const st = this.d.store;
    const pid = st.data.projectId;
    if (!pid || st.data.creditCardId) return;
    const made = await this.d.mind("todos", { action: "create", project_id: pid, title: CREDIT_CARD_TITLE, priority: "high",
      description: `The company MIND has no credits left (balance ${bal}), so the CEO autopilot cannot run model turns or file documents. It pauses instead of failing every delegation: each cycle checks the balance first and does nothing while it is 0 or below.\n\nTo resume: add credits to this MIND account at m-i-n-d.ai (or move it to a plan with more). The first cycle after that closes this card and runs as normal.\n\nAdded by the CEO autopilot, cycle ${this.report.key}.` }, signal);
    const id = idOf(made);
    if (id) st.set({ creditCardId: id });
  }

  /** After a failed turn: is the company MIND out of credits? (one read per cycle) */
  private outOfCredits(signal: AbortSignal): Promise<boolean> {
    if (this.creditHit) return Promise.resolve(true);
    this.creditCheck ??= this.readCredits(signal).then((b) => typeof b === "number" && b <= 0);
    return this.creditCheck.then((out) => { if (out && !this.creditHit) this.creditHit = "credit balance 0 or below after a failed turn"; return out; });
  }

  private dayStart(): number {
    // Local midnight in the company's time zone: walk back from now by the local clock time.
    const now = this.d.now();
    const z = zoned(now, this.d.tz);
    return now - (z.hour * 60 + z.minute) * 60_000 - (now % 60_000);
  }

  // ---------------------------------------------------------------- board
  private async ensureProject(signal: AbortSignal): Promise<string> {
    const st = this.d.store;
    const ws = listOf(await this.d.mind("workspaces", { action: "list" }, signal), "workspaces") as Record<string, unknown>[];
    const personal = ws.find((w) => String(w.workspace_id ?? "").startsWith("ws_personal_")) ?? ws[0];
    const wsId = personal ? String(personal.workspace_id ?? personal.id ?? "") : "";
    const ps = wsId ? listOf(await this.d.mind("projects", { action: "list", workspace_id: wsId }, signal), "projects") as Record<string, unknown>[] : [];
    const launch = ps.find((p) => String(p.title ?? "").trim().toLowerCase() === LAUNCH_PROJECT_TITLE.toLowerCase());
    this.launchId = launch ? String(launch.project_id ?? launch.item_id ?? "") : "";
    if (st.data.projectId) {
      // Still there? (the owner may have deleted it)
      if (!wsId) return st.data.projectId;
      if (ps.some((p) => String(p.project_id ?? p.item_id) === st.data.projectId)) return st.data.projectId;
    }
    if (wsId) {
      const hit = ps.find((p) => String(p.title ?? "").trim().toLowerCase() === PROJECT_TITLE.toLowerCase());
      if (hit) { const id = String(hit.project_id ?? hit.item_id); st.set({ projectId: id }); return id; }
    }
    const made = await this.d.mind("projects", { action: "create", title: PROJECT_TITLE, description: "The company board the CEO autopilot maintains: goals-driven work delegated to the bot team, plus the approval queue (to-dos titled \"Approval needed\"). Mark an approval done to approve it, or comment \"reject\"." }, signal);
    const id = idOf(made);
    if (!id) throw new Error("could not create the Company Autopilot project in MIND");
    st.set({ projectId: id });
    return id;
  }

  /**
   * Complete a board item. MIND keeps the item's working notes beside the completion note (other clients rely on that), so a status
   * note the autopilot itself wrote while the item was open ("Not shipped yet ...", "Held by the quality gate ...") is replaced first;
   * otherwise a done item keeps saying it is held (Dec 8 2026, AstraHQ 154bf958, done at 9.5/10). Notes a person wrote are left alone.
   */
  private async complete(i: BoardItem, note: string, signal: AbortSignal): Promise<void> {
    if (i.notes && AUTOPILOT_STATUS_NOTE.test(i.notes)) {
      await this.d.mind("todos", { action: "update", todo_id: i.id, notes: `Done: ${note.replace(/^\[autopilot\]\s*/, "")}`.slice(0, 2000) }, signal).catch(() => undefined);
    }
    await this.d.mind("todos", { action: "complete", todo_id: i.id, notes: note }, signal).catch(() => undefined);
  }

  /** Jan 2 2027: closes open work that is out of date (staleWork), at most STALE_MAX a cycle; never today's KPI card. */
  private async expireStale(board: BoardItem[], signal: AbortSignal): Promise<boolean> {
    const today = zoned(this.d.now(), this.d.tz).date;
    let n = 0;
    for (const i of board) {
      if (n >= STALE_MAX) break;
      if (i.id === this.kpiMust || i.auto.kpi) continue;
      const why = staleWork(i, today, this.d.now());
      if (!why) continue;
      await this.d.mind("todos", { action: "update", todo_id: i.id, spec: { ...i.spec, autopilot: { ...i.auto, dismissed: "expired", handled: true } } }, signal).catch(() => undefined);
      await this.complete(i, `${AUTO_TAG} closed as out of date: ${why}. Not done and nothing was executed; the team plans it again if it is still needed.`, signal);
      n++;
    }
    this.report.expired = (this.report.expired ?? 0) + n;
    return n > 0;
  }

  private async board(signal: AbortSignal): Promise<BoardItem[]> {
    const j = await this.d.mind("todos", { action: "list", project_id: this.projectId, limit: BOARD_LIMIT }, signal);
    const main = listOf(j, "todos", "items").map(toBoardItem).filter((x): x is BoardItem => !!x);
    this.boardCut = main.length >= BOARD_LIMIT;
    if (!this.launchId || this.launchId === this.projectId) return (this.lastBoard = main);
    // The launch checklist: a failed read leaves the board as it was (the checklist is extra work, never a reason to stop a cycle).
    let launch: BoardItem[] = [];
    try { launch = listOf(await this.d.mind("todos", { action: "list", project_id: this.launchId, limit: BOARD_LIMIT }, signal), "todos", "items").map(toBoardItem).filter((x): x is BoardItem => !!x); } catch { /* skip it this cycle */ }
    const seen = new Set(main.map((i) => i.id));
    return (this.lastBoard = [...main, ...launch.filter((i) => !seen.has(i.id))]);
  }

  // ---------------------------------------------------------------- goals
  private async loadGoals(ceo: BotLite, signal: AbortSignal): Promise<void> {
    const st = this.d.store;
    let text = "";
    if (st.data.goalsDocId) text = await this.docText(st.data.goalsDocId, signal);
    if (!text) {
      const found = await this.findDoc(GOALS_TITLE, signal);
      if (found) { st.set({ goalsDocId: found }); text = await this.docText(found, signal); }
    }
    if (!text) {
      const out = await this.timedTurn(ceo.id, "Autopilot: company goals", goalsPrompt(this.d.company), signal);
      const doc = out.ok ? documentFrom(out.finalText) : "";
      if (doc.length > 200 && /goals/i.test(doc)) {
        const body = goalsProposed(doc) ? doc : doc.replace(/^(#[^\n]*\n)/, "$1\nStatus: PROPOSED by the CEO bot. The owner edits this document to change or confirm the goals.\n");
        const id = await this.saveDoc(GOALS_TITLE, body, ["autopilot", "company-goals"], signal);
        if (id) { st.set({ goalsDocId: id }); this.report.goalsDocId = id; }
        this.report.goalsDrafted = true;
        text = body;
      }
    }
    const { goals, settled } = splitSettled(text);
    this.company.goals = goals;
    this.company.settled = settled;
    this.company.goalsProposed = goalsProposed(text);
    this.company.repos = (st.data.kpi?.repos ?? []).filter((r) => /^[\w.-]+\/[\w.-]+$/.test(r));
    this.report.goalsDocId ??= st.data.goalsDocId;
  }

  /**
   * v4: the weekly KPI-movement scorecard (scorecard.ts), once per week (a forced run writes it again). Reads the company's KPI snapshot
   * documents (read-only) and files "KPI scorecard <Company> week of <Monday>" in the company MIND.
   */
  private async scorecard(signal: AbortSignal, force: boolean): Promise<void> {
    const r = this.report;
    const st = this.d.store;
    const company = cleanTitle(this.d.company);
    const week = mondayOf(zoned(this.d.now(), this.d.tz).date);
    if (st.data.scorecardWeek === week && st.data.scorecardDocId && !force) { r.summary = `weekly KPI scorecard for the week of ${week} already filed (doc ${st.data.scorecardDocId})`; return; }
    const found: { id: string; at: string }[] = [];
    for (let page = 1; page <= SCORECARD_PAGES; page++) {
      let j: unknown;
      try { j = await this.d.mind("documents", { action: "list", page, page_size: 100 }, signal); } catch { break; }
      const docs = listOf(j, "documents") as Record<string, unknown>[];
      for (const x of docs) { const at = snapStamp(String(x.title ?? ""), company); if (at) found.push({ id: String(x.id ?? x.document_id), at }); }
      if (docs.length < 100) break;
    }
    // Only what the comparison needs: the newest few, and the ones around a week before the newest (plus the oldest, for a first week).
    found.sort((a, b) => a.at.localeCompare(b.at));
    const newest = found[found.length - 1];
    const pick = new Map<string, { id: string; at: string }>();
    if (newest) {
      pick.set(newest.id, newest);
      const weekAgo = new Date(Date.parse(`${newest.at.replace(" ", "T")}:00Z`) - WEEK_MIN_DAYS * 86_400_000).toISOString().slice(0, 16).replace("T", " ");
      const older = found.filter((x) => x.at <= weekAgo);
      const base = older.length ? older[older.length - 1] : found[0];
      pick.set(base.id, base);
    }
    const snaps: Snap[] = [];
    for (const x of pick.values()) snaps.push({ id: x.id, at: x.at, title: `KPI snapshot ${company} ${x.at}`, rows: parseSnapshot(await this.docText(x.id, signal)) });
    const sc = buildScorecard(company, week, snaps);
    if (!sc) { r.summary = "weekly KPI scorecard: no KPI snapshot found yet (the measure step files one every cycle)"; return; }
    // v5: the executed / outcome section (from the board: produced, approved, executed, outcomes, outward without approval).
    let exec = "";
    try {
      const b = await this.board(signal);
      const stats = execStats(b.map((i) => ({ status: i.status, auto: i.auto, updatedAt: i.updatedAt, isApproval: isApproval(i) })), this.d.now() - 7 * 86_400_000);
      exec = `\n\n${execSection(stats)}`;
      r.execStats = stats;
    } catch { /* the section is extra */ }
    const docId = await this.saveDoc(scorecardTitle(company, week), `${scorecardDoc(sc)}${exec}`, ["autopilot", "kpi-scorecard"], signal).catch(() => undefined);
    if (docId) st.set({ scorecardWeek: week, scorecardDocId: docId });
    const moved = sc.rows.filter((x) => x.direction === "up" || x.direction === "down");
    r.scorecardDocId = docId;
    r.summary = `weekly KPI scorecard${sc.firstWeek ? " (first week, baseline)" : ""}: ${moved.length} of ${sc.rows.length} KPIs moved (${sc.rows.filter((x) => x.reading === "better").length} better, ${sc.rows.filter((x) => x.reading === "worse").length} worse)${docId ? `, doc ${docId}` : ", doc NOT saved"}`;
  }

  private async docText(id: string, signal: AbortSignal): Promise<string> {
    try {
      const j = await this.d.mind("documents", { action: "get", doc_id: id, include_content: "true" }, signal) as Record<string, unknown>;
      const t = j && typeof j === "object" ? (j.content ?? j.text ?? (j.document as Record<string, unknown> | undefined)?.content) : undefined;
      return typeof t === "string" ? t : "";
    } catch { return ""; }
  }

  private async findDoc(title: string, signal: AbortSignal): Promise<string | undefined> {
    const want = title.toLowerCase();
    for (let page = 1; page <= 3; page++) {
      let j: unknown;
      try { j = await this.d.mind("documents", { action: "list", page, page_size: 100 }, signal); } catch { return undefined; }
      const docs = listOf(j, "documents") as Record<string, unknown>[];
      const hit = docs.find((x) => String(x.title ?? "").trim().toLowerCase() === want);
      if (hit) return String(hit.id ?? hit.document_id);
      if (docs.length < 100) return undefined;
    }
    return undefined;
  }

  // ---------------------------------------------------------------- approvals
  private async decideApprovals(board: BoardItem[], bots: BotLite[], signal: AbortSignal): Promise<void> {
    // Items the owner already marked done go first; then the rest (a "reject" or "approve" comment), oldest first. A busy queue used
    // to hide every decision past the first 10 items. Items the CEO decided itself (in policy) carry decided + decidedBy "ceo".
    const open = board.filter((i) => isApproval(i) && !i.auto.handled)
      .sort((x, y) => Number(y.status === "done" || !!y.auto.decided) - Number(x.status === "done" || !!x.auto.decided) || (x.createdAt ?? 0) - (y.createdAt ?? 0));
    const handbacks: Promise<unknown>[] = [];
    for (const a of open.slice(0, DECIDE_MAX)) {
      let comments: string[] = [];
      try { comments = listOf(await this.d.mind("todos", { action: "thread", todo_id: a.id }, signal), "comments", "items").map((c) => String((c as Record<string, unknown>)?.body ?? "")); } catch { /* decide on status alone */ }
      const decision = approvalDecision(a, comments);
      if (decision === "pending") continue;
      const by = a.auto.decidedBy ?? "owner";
      // v4: the owner decided an owner-wide decision as a whole: the sibling companies apply the same decision to their own.
      const g = this.d.group;
      // (ownerWide is only ever set on the company's own owner-wide decision; the group entry may already be dropped as closed.)
      if (g && by === "owner" && a.auto.theme && a.auto.ownerWide
        && (decision === "rejected" || !(a.auto.packet && partialApproval(comments.filter((c) => !c.trim().startsWith(AUTO_TAG)))))) {
        g.reg.decide(g.group, a.id, { decision, at: this.d.now(), company: g.company });
      }
      let spec: AutoSpec = { ...a.auto, decided: decision, decidedBy: by, handled: true };
      if (decision === "approved" && a.auto.packet && Array.isArray(a.auto.children)) {
        // A merged decision: hand back every approved step (all, or the numbers in an "approve 1,3" comment), a few per cycle.
        const pickN = partialApproval(comments.filter((c) => !c.trim().startsWith(AUTO_TAG)));
        const kids = a.auto.children.filter((_, n) => !pickN || pickN.includes(n + 1));
        const done = new Set(a.auto.handedIds ?? []);
        const todo = kids.filter((k) => !done.has(k.id)).slice(0, HANDBACK_MAX);
        const recs: ExecRecord[] = [];
        await Promise.allSettled(todo.map(async (k) => {
          const bot = bots.find((b) => b.slug === k.bot) ?? findCeo(bots);
          const out = bot ? await this.timedTurn(bot.id, threadFor(k.action), this.handBackText(k.action, k.to, k.draft, by), signal, HANDBACK_MS).catch(() => undefined) : undefined;
          // v5: the hand-back is the execution of an approved step: its reply's EXECUTE steps run, and the result is logged.
          if (bot) recs.push(...await this.afterHandback({ id: a.id, title: a.title }, k.action, k.to, bot, out, by, signal).catch(() => []));
          done.add(k.id);
          this.report.handedBack.push(k.action);
        }));
        const finished = kids.every((k) => done.has(k.id));
        spec = { ...spec, handedIds: [...done], handled: finished, ...(recs.length ? { executed: [...(a.auto.executed ?? []), ...recs] } : {}) };
        await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: spec } }, signal).catch(() => undefined);
        if (finished && a.status !== "done") await this.complete(a, `${AUTO_TAG} approved by the ${by}${pickN ? ` (steps ${pickN.join(", ")} only)` : ""}`, signal);
        continue;
      }
      let after: (() => Promise<void>) | undefined;
      if (decision === "approved") {
        const bot = bots.find((b) => b.slug === a.auto.bot) ?? findCeo(bots);
        const action = a.auto.action ?? a.title.replace(APPROVAL_PREFIX, "");
        const final = spec;
        // Hand-backs run side by side (bounded), never one after another: a busy queue must not eat the cycle's time limit.
        // v5: the hand-back is the execution of the approved step; its result is written back to this approval as spec.autopilot.executed.
        if (bot) after = async () => {
          const out = await this.timedTurn(bot.id, threadFor(action), this.handBackText(action, a.auto.to, a.auto.draft, by), signal, HANDBACK_MS).catch(() => undefined);
          const recs = await this.afterHandback({ id: a.id, title: a.title }, action, a.auto.to, bot, out, by, signal).catch(() => [] as ExecRecord[]);
          if (recs.length) await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: { ...final, executed: [...(a.auto.executed ?? []), ...recs] } } }, signal).catch(() => undefined);
        };
        this.report.handedBack.push(a.title);
      }
      await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: spec } }, signal).catch(() => undefined);
      if (a.status !== "done") await this.complete(a, `${AUTO_TAG} ${decision} by the ${by === "ceo" ? "CEO (in policy)" : "owner"}`, signal);
      if (after) handbacks.push(after());
    }
    await Promise.allSettled(handbacks);
  }

  private handBackText(action: string, to: string | undefined, draft: string | undefined, by: "owner" | "ceo"): string {
    if (by === "ceo") {
      // v6: "carry on with it" made the bot start the whole job inside a 5-minute hand-back turn, and it timed out every time (Dec 3:
      // AstraHQ content direction, EarthMind auth direction, retries too). The hand-back now only turns the direction into board work:
      // the EXECUTE to-dos it writes are delegated like any item, with the full work-turn limit and the quality gate.
      return [
        `[Company autopilot] The CEO approved this as the working direction for ${this.d.company} (internal, reversible, $0; nothing is sent or posted):`,
        `action: ${action}`,
        "Do NOT carry out the work in this turn: it has a 5-minute limit. Turn the direction into board work instead. Use at most 2 tool calls and answer within 2 minutes:",
        "- one or two sentences on how the team carries it out;",
        "- then, inside the ```autopilot block, RESULT: done, a SUMMARY line, and one EXECUTE block per concrete next step (kind todo for work, kind doc to record the decision), at most 3. The autopilot puts each to-do on the board for you with the full time to do it.",
        "Anything in it that would send, post, spend or commit the company legally goes in an APPROVAL NEEDED block instead. Do nothing outward.",
        REPLY_FORMAT,
      ].join("\n");
    }
    return [
      `[Company autopilot] The owner APPROVED this step from your earlier work on the ${this.d.company} board:`,
      `action: ${action}`, to ? `to: ${to}` : "", draft ? `draft:\n${draft}` : "",
      "Prepare it for execution now: the final text and the exact recipient or place. If you have a tool that performs it, call it; the kernel holds every outward call for the owner's final \"send it\" in this thread. If you have no such tool, write the exact steps the owner takes. Do nothing else.",
      "This turn has a 5-minute limit: use at most 3 tool calls. End with the ```autopilot block (RESULT and a SUMMARY of what you prepared).",
    ].filter(Boolean).join("\n");
  }

  /**
   * The decision load (v3). Every pending approval is triaged once:
   * - never needed the owner: "none"/"skip" replies, internal work (back on the board for the bot that asked), asks about the queue
   *   itself, posts whose date has passed, repeats of the same setup ask: closed, never approved, nothing executed
   * - in policy (an internal working document: a calendar, roadmap, plan, snapshot): the CEO approves it itself and says why
   * - the rest waits on the owner, merged into ONE decision per theme (all staged posts and outreach, all entity and legal steps, ...)
   * Only pending items are touched; anything the owner already decided is left alone. Returns true when it changed the board.
   */
  private async tidyApprovals(board: BoardItem[], bots: BotLite[], signal: AbortSignal): Promise<boolean> {
    const covered = await this.loadCovered(signal).catch(() => new Map<string, string>());
    const pending = board.filter((i) => isApproval(i) && i.status !== "done" && !i.auto.decided && !i.auto.handled && !i.auto.dismissed)
      .sort((x, y) => (x.createdAt ?? 0) - (y.createdAt ?? 0));
    const kept = new Map<string, BoardItem>();
    const titles = board.filter((i) => !isApproval(i)).map((i) => i.title);
    const today = zoned(this.d.now(), this.d.tz).date;
    // Dec 12 2026: groups and packets are keyed by theme AND action ("outward|send outreach"): a packet is one action on several items.
    const groups = new Map<string, { theme: Theme; sig: string; items: BoardItem[] }>();
    const packetList = pending.filter((p) => p.auto.packet && p.auto.theme);
    const packets = new Map<string, BoardItem>();
    let changed = 0;
    let reopened = 0;
    const close = async (a: BoardItem, why: NonNullable<AutoSpec["dismissed"]>, note: string, extra: Partial<AutoSpec> = {}) => {
      await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: { ...a.auto, ...extra, dismissed: why, handled: true } } }, signal).catch(() => undefined);
      await this.complete(a, `${AUTO_TAG} closed: ${note}. Not approved and nothing was executed.`, signal);
      this.report.tidied = (this.report.tidied ?? 0) + 1;
      changed++;
    };
    const triageOf = (action: string, to?: string, why?: string, draft?: string): Triage | { kind: "noop" } => {
      const cls = classifyApproval({ action, to, why });
      if (cls === "noop") return { kind: "noop" };
      return cls === "internal" ? { kind: "internal", why: "" } : triage({ action, to, why, draft }, { setupTopic: cls === "setup" ? setupTopic(action) : undefined, today });
    };
    // v3.4: a packet's steps are re-triaged every cycle with today's rules (a post whose date has passed, an ask to the team's own bots,
    // a reconnect that is a setup ask leave the packet; Dec 1 16:00 ET: 14 such steps sat in 8 companies' packets).
    // Dec 12 2026 (to-do 6ab1b430): a packet must be ONE action on a few items (packetOk). The Dec 12 owner batch carried "Other
    // decisions - 81 items + 94 from 3 other companies": no one decides 175 different steps in one tap. Any other packet is split:
    //   (a) every step is reopened as its own approval and triaged below like a new step, so the CEO decides the in-policy ones itself
    //       (its reason is commented on the step), internal work goes back to the board, stale and meta asks are closed with the reason;
    //   (b) repeats inside the packet merge into the first of them (the repeat's own to-do points at it);
    //   (c) what is left reaches the owner one decision at a time through the owner batch gate (gate.ts), max 5 per company;
    //   (d) the rest stays on this board as single approvals, the reason on each (batch.ts), for a later batch.
    // At most SPLIT_MAX steps are reopened per pass; a packet still mixed after that is never posted to the owner (gate.ts "packet").
    const byId = new Map(board.map((i) => [i.id, i]));
    await this.groupAsks(byId, signal);
    for (const p of packetList) {
      const theme = p.auto.theme as Theme;
      const kids = Array.isArray(p.auto.children) ? p.auto.children : [];
      const sp = splitPacket(kids, (k) => triageOf(k.action, k.to, k.why, k.draft), (k) => !!byId.get(k.id) && !!kpiOfApproval(byId.get(k.id)!, byId));
      const keep = [...sp.keep];
      let out = 0;
      for (const d of sp.dupes) {
        out++;
        const src = byId.get(d.child.id);
        if (!src || src.auto.mergedInto === d.into.id || reopened >= SPLIT_MAX) continue;
        reopened++;
        await this.d.mind("todos", { action: "update", todo_id: src.id, spec: { ...src.spec, autopilot: { ...src.auto, dismissed: "duplicate", handled: true, mergedInto: d.into.id } } }, signal).catch(() => undefined);
      }
      for (const r of sp.reopen) {
        if (reopened >= SPLIT_MAX) { keep.push(r.child); continue; }
        const src = byId.get(r.child.id);
        reopened++;
        out++;
        if (src) {
          // a step that once held a v4 owner-wide decision still carries its counts: a single step carries nothing but itself
          const { dismissed: _d, handled: _h, mergedInto: _m, coveredBy: _c, ownerWide: _o, packet: _p, children: _k, handedIds: _i, ...auto } = src.auto;
          const spec = { ...src.spec, autopilot: { ...auto, ...(sp.split ? { splitFrom: p.id } : {}) } };
          await this.d.mind("todos", { action: "update", todo_id: src.id, status: "blocked", spec }, signal).catch(() => undefined);
          pending.push({ ...src, status: "blocked", auto: spec.autopilot, spec });
          continue;
        }
        // The step's own to-do is not on the board (older than the board read): it becomes a new approval of its own.
        const k = r.child;
        const auto: AutoSpec = { kind: "approval", action: k.action, ...(k.to ? { to: k.to } : {}), ...(k.draft ? { draft: k.draft } : {}), ...(k.why ? { why: k.why } : {}), ...(k.bot ? { bot: k.bot } : {}), splitFrom: p.id, cycle: this.report.key };
        const made = await this.d.mind("todos", { action: "create", project_id: this.projectId, title: cleanTitle(`${APPROVAL_PREFIX}${k.action}`), description: [k.why ? `Why: ${k.why}` : "", k.to ? `To: ${k.to}` : "", k.draft ? `Draft:\n${k.draft}` : "", `Split out of the decision "${p.title.replace(APPROVAL_PREFIX, "")}" (to-do ${p.id}): one decision per step.`].filter(Boolean).join("\n\n").slice(0, 5000), priority: "high", spec: { autopilot: auto } }, signal).catch(() => undefined);
        const nid = idOf(made);
        if (!nid) { keep.push(k); reopened--; out--; continue; }
        await this.d.mind("todos", { action: "update", todo_id: nid, status: "blocked" }, signal).catch(() => undefined);
        pending.push({ id: nid, title: cleanTitle(`${APPROVAL_PREFIX}${k.action}`), status: "blocked", auto, spec: { autopilot: auto }, createdAt: this.d.now() } as BoardItem);
      }
      if (sp.split && out) this.report.split = (this.report.split ?? 0) + 1;
      if (out) this.report.retriaged = (this.report.retriaged ?? 0) + out;
      if (!out) {
        if (packetOk(keep) && keep.length > 1) packets.set(`${theme}|${actionSig(keep[0].action)}`, p);
        continue;
      }
      if (!keep.length) {
        await close(p, "merged", sp.split ? "split into one decision per step (a packet must be one action on a few items); each step is now its own approval on this board" : "every step it carried was re-triaged (no longer needed the owner, or its date passed)");
        continue;
      }
      const txt = packetText(this.d.company, theme, keep);
      const auto = { ...p.auto, children: keep, recommend: txt.recommend };
      await this.d.mind("todos", { action: "update", todo_id: p.id, title: cleanTitle(txt.title), description: txt.description, spec: { ...p.spec, autopilot: auto } }, signal).catch(() => undefined);
      p.auto = auto;
      p.spec = { ...p.spec, autopilot: auto };
      changed++;
      if (packetOk(keep) && keep.length > 1) packets.set(`${theme}|${actionSig(keep[0].action)}`, p);
    }
    for (const a of pending) {
      if (changed >= TIDY_MAX) break;
      if (a.auto.packet) continue;
      const action = a.auto.action ?? a.title.replace(APPROVAL_PREFIX, "");
      const t = triageOf(action, a.auto.to, a.auto.why, a.auto.draft);
      if (t.kind === "noop") { await close(a, "noop", "not a decision (the bot had nothing to ask)"); continue; }
      if (t.kind === "internal") {
        // A missing input of internal work belongs to the card that misses it: while that card is open, a second card would only be delegated as work of its own.
        const src = MISSING_INPUT.test(action) ? byId.get(a.auto.source ?? "") : undefined;
        if (src && !isApproval(src) && src.status !== "done") {
          await close(a, "internal", `internal work, no owner needed: it stays with the card it belongs to (to-do ${src.id})`);
          continue;
        }
        if (!titles.some((x) => sameWork(x, action))) {
          const bot = bots.find((b) => b.slug === a.auto.bot);
          // fromApproval: it has been in the owner's queue once and was sent here, so it is not turned into an approval again
          const c = carriedAsk(a.auto.draft);
          const why = a.auto.why && a.auto.why !== OWNER_ASK_WHY ? a.auto.why : c.why;
          await this.createItem({ title: action, description: [why ? `Why: ${why}` : "", c.draft ? `Draft from the bot:\n${c.draft}` : ""].filter(Boolean).join("\n\n") || `Asked by ${a.auto.bot ?? "a bot"}.`, done: internalDone(action), role: bot?.slug ?? a.auto.bot ?? "ceo", value: 3, effort: 2, priority: "medium", outward: false }, signal, { fromApproval: a.id }).catch(() => undefined);
          titles.push(action);
        }
        await close(a, "internal", "internal work, no owner needed: moved to the board as ordinary work");
        continue;
      }
      if (t.kind === "meta") { await close(a, "meta", t.why); continue; }
      if (t.kind === "expired") { await close(a, "expired", t.why); continue; }
      if (t.kind === "ceo") {
        // In policy: the CEO decides it. decideApprovals (same cycle) hands it back to the bot as the working direction.
        await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: { ...a.auto, decided: "approved", decidedBy: "ceo", decisionWhy: t.why } } }, signal).catch(() => undefined);
        await this.d.mind("todos", { action: "comment", todo_id: a.id, body: `${AUTO_TAG} Decided by the CEO: APPROVED. Why: ${t.why}` }, signal).catch(() => undefined);
        this.report.ceoDecided = (this.report.ceoDecided ?? 0) + 1;
        changed++;
        continue;
      }
      if (t.kind === "owner") {
        // Dec 11 2026: an approval a KPI card asked for is never merged into a theme packet ("Other decisions - 57 items" hid Wick's
        // KPI move from the owner): it stays its own decision, theme "kpi", which the digest ranks first.
        const kpi = kpiOfApproval(a, byId);
        if (kpi) {
          if (a.auto.theme !== "kpi") {
            const auto = { ...a.auto, theme: "kpi", recommend: a.auto.recommend ?? kpiRecommend(kpi, action) };
            await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: auto } }, signal).catch(() => undefined);
            a.auto = auto;
            this.report.kpiApprovals = (this.report.kpiApprovals ?? 0) + 1;
            changed++;
          }
          continue;
        }
      }
      if (t.kind === "setup") {
        // Dec 13 2026 (to-do b284c037): the connection already exists, so this is not a sign-in for the owner. Closed with the reason.
        const have = covered.get(t.topic);
        if (have) { await close(a, "connected", `already connected, no sign-in needed: ${have}`); this.report.setupCovered = (this.report.setupCovered ?? 0) + 1; continue; }
        const k = `setup:${t.topic}`;
        const first = kept.get(k);
        if (first) { await close(a, "duplicate", `same ask as "${first.title}" (to-do ${first.id}), which stays in the queue`); continue; }
        // v4: one setup ask per topic per OWNER. Another company of the owner's group holds the open ask: this one becomes a note on it.
        const g = this.d.group;
        if (g) {
          const home = g.reg.ask(g.group, t.topic);
          if (home && home.owner !== g.owner) {
            g.reg.note(g.group, t.topic, g.company, `${a.auto.bot ? `${a.auto.bot}: ` : ""}${action}`, this.d.now());
            await close(a, "duplicate", `same connection as the owner-wide ask in ${home.company} (to-do ${home.todoId}), which stays in the owner's queue; this request was added to it as a note`, { mergedInto: home.todoId });
            continue;
          }
          g.reg.register(g.group, t.topic, { owner: g.owner, company: g.company, todoId: a.id, at: this.d.now() });
        }
        kept.set(k, a);
        if (a.auto.theme !== "setup") {
          await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: { ...a.auto, theme: "setup", recommend: { pick: "decide", why: "only the account owner can connect this (a sign-in); until then the team works without it" } } } }, signal).catch(() => undefined);
        }
        continue;
      }
      const sig = actionSig(action);
      const gkey = `${t.theme}|${sig}`;
      const seen = [...[...groups.values()].filter((x) => x.theme === t.theme).flatMap((x) => x.items.map((y) => this.child(y))), ...[...packets.values()].filter((x) => x.auto.theme === t.theme).flatMap((x) => x.auto.children ?? [])];
      const same = seen.find((c) => c.id !== a.id && sameDecision({ action: c.action, to: c.to, draft: c.draft }, { action, to: a.auto.to, draft: a.auto.draft }));
      if (same) { await close(a, "duplicate", `same ask as "${same.action}" (to-do ${same.id}), which stays with the owner`); continue; }
      const g = groups.get(gkey) ?? { theme: t.theme, sig, items: [] };
      g.items.push(a);
      groups.set(gkey, g);
    }
    // Dec 12 2026: a packet is ONE action on 2 to PACKET_MAX items ("Send outreach - 7 items"). A packet of that action takes the new
    // steps while it stays within PACKET_MAX; anything else stays a single decision of its own (the owner batch gates and caps them).
    for (const [gkey, { theme, sig, items }] of groups) {
      const packet = packets.get(gkey);
      const total = (packet?.auto.children?.length ?? 0) + items.length;
      if (!sig || (!packet && items.length < 2) || total > PACKET_MAX) {
        for (const a of items) {
          if (a.auto.theme !== theme) await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: { ...a.auto, theme, recommend: recommend(theme, [this.child(a)]) } } }, signal).catch(() => undefined);
        }
        continue;
      }
      const kids: PacketChild[] = [...(packet?.auto.children ?? []), ...items.map((a) => this.child(a))];
      const txt = packetText(this.d.company, theme, kids);
      let pid = packet?.id;
      if (packet) {
        await this.d.mind("todos", { action: "update", todo_id: packet.id, title: cleanTitle(txt.title), description: txt.description, spec: { ...packet.spec, autopilot: { ...packet.auto, children: kids, recommend: txt.recommend } } }, signal).catch(() => undefined);
      } else {
        const spec: AutoSpec = { kind: "approval", packet: true, theme, children: kids, recommend: txt.recommend, action: `${sig} (${THEME_LABEL[theme]})`, key: `packet:${theme}:${sig}`, cycle: this.report.key };
        const made = await this.d.mind("todos", { action: "create", project_id: this.projectId, title: cleanTitle(txt.title), description: txt.description, priority: "high", spec: { autopilot: spec } }, signal).catch(() => undefined);
        pid = idOf(made);
        if (!pid) continue;
        await this.d.mind("todos", { action: "update", todo_id: pid, status: "blocked" }, signal).catch(() => undefined);
      }
      for (const a of items) {
        await close(a, "merged", `merged into the decision "${txt.title.replace(APPROVAL_PREFIX, "")}" (to-do ${pid}), the same action on ${kids.length} items, which carries this step and its draft`, { mergedInto: pid });
        this.report.merged = (this.report.merged ?? 0) + 1;
      }
    }
    if (this.d.group) {
      try { if (await this.ownerPackets(changed > 0 ? await this.board(signal) : board, signal)) changed++; } catch { /* the owner-wide view is extra */ }
    }
    return changed > 0 || reopened > 0;
  }

  /**
   * v4 owner-wide decisions, retired Dec 12 2026 (to-do 6ab1b430). v4 made ONE decision per theme per OWNER: a sibling company's
   * same-theme decision was "covered" by the first company's and its steps listed there, which produced "Other decisions - 81 items +
   * 94 from 3 other companies", 175 different steps behind one tap. The owner batch (batch.ts) now merges the same ask across
   * companies one decision at a time, so this pass only unwinds v4: an owner decision already taken on an owner-wide decision is still
   * applied to the covered sibling (so no answer is lost); every other cover is removed, and the owner-wide list and "+ N from M other
   * companies" come off the title and description. Nothing is closed here.
   */
  private async ownerPackets(board: BoardItem[], signal: AbortSignal): Promise<boolean> {
    const g = this.d.group!;
    const open = board.filter((i) => isApproval(i) && i.status !== "done" && !i.auto.decided && !i.auto.dismissed && !i.auto.handled);
    let changed = false;
    const save = async (i: BoardItem, auto: AutoSpec, extra: Record<string, unknown> = {}) => {
      await this.d.mind("todos", { action: "update", todo_id: i.id, ...extra, spec: { ...i.spec, autopilot: auto } }, signal).catch(() => undefined);
      i.auto = auto; i.spec = { ...i.spec, autopilot: auto };
      changed = true;
    };
    for (const [theme] of g.reg.packetsOf(g.group, g.owner)) g.reg.dropPacket(g.group, theme, g.owner);
    for (const i of open) {
      if (i.auto.coveredBy) {
        const dec = g.reg.decisionOf(g.group, i.auto.coveredBy.todoId);
        if (dec) {
          const why = `decided by the owner on the owner-wide decision in ${dec.company} (to-do ${i.auto.coveredBy.todoId})`;
          await save(i, { ...i.auto, decided: dec.decision, decidedBy: "owner", decisionWhy: why });
          await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} ${dec.decision === "approved" ? "Approved" : "Rejected"}: ${why}.` }, signal).catch(() => undefined);
        } else {
          const { coveredBy: _c, ...auto } = i.auto;
          await save(i, auto);
        }
        if (i.auto.theme) g.reg.uncover(g.group, i.auto.theme, g.owner);
        continue;
      }
      const wide = !!i.auto.ownerWide || (i.description ?? "").includes(OWNER_WIDE_MARK) || / \+ \d+ from \d+ other compan(y|ies)$/.test(i.title);
      if (!wide) continue;
      const { ownerWide: _o, ...auto } = i.auto;
      const title = i.title.replace(/ \+ \d+ from \d+ other compan(y|ies)$/, "");
      await save(i, auto, title !== i.title ? { title } : {});
      const description = (i.description ?? "").split(OWNER_WIDE_MARK)[0].trimEnd();
      if (description !== (i.description ?? "")) await this.d.mind("todos", { action: "update", todo_id: i.id, description }, signal).catch(() => undefined);
      this.report.unwound = (this.report.unwound ?? 0) + 1;
    }
    return changed;
  }

  /**
   * v4: the owner-wide setup asks this company is home to. A closed one (connected, rejected, merged) leaves the group, so the next company
   * that needs the connection files a fresh ask; an open one gets the other companies' requests as one comment.
   */
  private async groupAsks(byId: Map<string, BoardItem>, signal: AbortSignal): Promise<void> {
    const g = this.d.group;
    if (!g) return;
    for (const [topic, ask] of g.reg.homeOf(g.group, g.owner)) {
      const i = byId.get(ask.todoId);
      if (!i || i.status === "done" || i.auto.decided || i.auto.dismissed || i.auto.handled) { g.reg.drop(g.group, topic, g.owner); continue; }
      const notes = g.reg.takeNotes(g.group, topic, g.owner);
      if (!notes.length) continue;
      const body = `${AUTO_TAG} The same connection was asked for by ${[...new Set(notes.map((n) => n.company))].join(", ")} (one ask per owner covers them all):\n${notes.map((n) => `- ${n.company}: ${n.text}`).join("\n")}`;
      await this.d.mind("todos", { action: "comment", todo_id: i.id, body: body.slice(0, 4000) }, signal).catch(() => undefined);
      this.report.setupNoted = (this.report.setupNoted ?? 0) + notes.length;
    }
  }

  private child(a: BoardItem): PacketChild {
    return { id: a.id, action: a.auto.action ?? a.title.replace(APPROVAL_PREFIX, ""), to: a.auto.to || undefined, draft: a.auto.draft ? a.auto.draft.slice(0, 1500) : undefined, why: a.auto.why || undefined, bot: a.auto.bot };
  }

  /** Counts what still waits on the owner, and writes the day's digest (once a day, the first cycle that runs). */
  private async digest(board: BoardItem[], signal: AbortSignal): Promise<void> {
    const entries = digestEntries(board, this.d.now());
    this.report.ownerOpen = entries.filter((e) => e.theme !== "setup").length;
    this.report.setupOpen = entries.filter((e) => e.theme === "setup").length;
    const date = zoned(this.d.now(), this.d.tz).date;
    const st = this.d.store;
    if (st.data.digestDate === date) return;
    // Once a day the CEO turns "decide" into a concrete pick for each of the top 5 (a short turn; the rule-based text stays if it fails).
    const top = entries.filter((e) => e.theme !== "setup").slice(0, 5);
    const ceo = findCeo(this.d.bots());
    if (ceo && top.length) {
      const byId = new Map(board.map((i) => [i.id, i]));
      const detail = (id: string): string => {
        const i = byId.get(id);
        if (!i) return "";
        const kids = Array.isArray(i.auto.children) ? i.auto.children : [];
        if (kids.length) return kids.map((k, n) => `   ${n + 1}) ${k.action}${k.to ? ` -> ${k.to}` : ""}${k.why ? ` (why: ${k.why})` : ""}`).join("\n").slice(0, 1500);
        return [i.auto.to ? `   to: ${i.auto.to}` : "", i.auto.why ? `   why: ${i.auto.why}` : "", i.auto.draft ? `   draft: ${i.auto.draft.slice(0, 600)}` : ""].filter(Boolean).join("\n");
      };
      const out = await this.timedTurn(ceo.id, "Autopilot: owner digest", picksPrompt(this.d.company, top.map((e) => ({ id: e.id, title: e.title, detail: detail(e.id) }))), signal, 4 * 60_000).catch(() => undefined);
      const picks = out?.ok ? parsePicks(out.finalText, top.map((e) => e.id)) : new Map();
      for (const e of top) {
        const p = picks.get(e.id);
        if (!p) continue;
        e.recommend = p;
        const i = byId.get(e.id);
        if (i) await this.d.mind("todos", { action: "update", todo_id: i.id, spec: { ...i.spec, autopilot: { ...i.auto, recommend: p } } }, signal).catch(() => undefined);
      }
    }
    const text = digestDoc(this.d.company, date, entries, { decidedByCeo: this.report.ceoDecided ?? 0, merged: this.report.merged ?? 0, closed: this.report.tidied ?? 0 });
    const id = await this.saveDoc(`Owner decisions digest ${cleanTitle(this.d.company)} ${date}`, text, ["autopilot", "owner-digest"], signal).catch(() => undefined);
    if (id) { st.set({ digestDate: date, digestDocId: id }); this.report.digestDocId = id; }
  }

  private async queueApproval(source: BoardItem, bot: BotLite, a: Approval, signal: AbortSignal): Promise<boolean> {
    const id = await queueApprovalTodo({ mind: this.d.mind, store: this.d.store, projectId: this.projectId, group: this.d.group, covered: this.coveredMap }, { id: source.id, title: source.title }, bot, a, this.report.key, signal);
    if (id) this.report.queuedForApproval.push(a.action);
    return !!id;
  }

  // ---------------------------------------------------------------- measure
  /**
   * The measure step: reads the KPIs (kpi.ts, read-only), files "KPI snapshot <company> <date> <hour>" in the company MIND, compares it
   * with the goals, and puts ONE item for today's KPI priority on the board (value 5, so it is delegated first). A business number no
   * source covers becomes one setup ask in the owner's digest. Returns true when it changed the board.
   */
  private async measureStep(board: BoardItem[], bots: BotLite[], signal: AbortSignal): Promise<boolean> {
    const r = this.report;
    const st = this.d.store;
    const src = st.data.kpi ?? {};
    const ac = new AbortController();
    const stop = () => ac.abort();
    signal.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, KPI_STEP_MS);
    let snap;
    try {
      const extra = src.exports ? await this.readExports(ac.signal).catch(() => ({ values: [], errors: ["export: could not be read"] })) : undefined;
      snap = await measure({ fetch: this.d.fetchImpl ?? ((...a) => fetch(...a)), mindRest: this.d.mindRest, resolve: this.d.resolve, feedSecret: this.d.feedSecret, now: this.d.now }, this.d.company, src, board, ac.signal, extra);
    } finally { clearTimeout(timer); signal.removeEventListener("abort", stop); }
    // Business KPIs from feeds are held to the goals document's targets before anything reads them (snapshot, priority, plan brief).
    snap = applyGoalTargets(snap, this.company.goals);
    const checks = compareGoals(snap, this.company.goals);
    const pri = priorityOf(snap, checks);
    const missing = missingOf(src, checks);
    const covered = await this.loadCovered(signal).catch(() => new Map<string, string>());
    const z = zoned(this.d.now(), this.d.tz);
    const stamp = `${z.date} ${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`;
    // The snapshot doc is best-effort (the plan still runs on the values), but a lost doc must not be silent: retry once, then say so in the summary.
    const snapTitle = `KPI snapshot ${cleanTitle(this.d.company)} ${stamp}`;
    const prevKpi = st.data.kpiLast;
    const snapBody = snapshotDoc(snap, `${stamp} ${this.d.tz}`, checks, pri, missing, prevKpi, covered.get("analytics"));
    let docErr = "";
    let docId: string | undefined;
    for (let attempt = 0; attempt < 2 && !docId && !signal.aborted; attempt++) {
      if (attempt) await new Promise((res) => setTimeout(res, KPI_DOC_RETRY.ms));
      docId = await this.saveDoc(snapTitle, snapBody, ["autopilot", "kpi-snapshot"], signal).catch((e) => { docErr = String((e as Error)?.message ?? e).slice(0, 120); return undefined; });
      if (!docId && !docErr) docErr = "MIND returned no document id";
    }
    if (!docId) r.kpiDocError = docErr || "not saved";
    st.set({ kpiLast: { at: snap.at, docId, values: snap.values.map((v) => ({ key: v.key, value: v.value, ...(v.ok !== undefined ? { ok: v.ok } : {}), ...(v.target ? { target: v.target } : {}) })), priority: pri?.line } });
    r.kpiDocId = docId;
    r.kpiCount = snap.values.length;
    r.kpiPriority = pri?.line;
    this.kpiText = kpiBrief(snap, pri, docId, prevKpi);
    this.kpiDoc = snapBody;
    let changed = false;
    const ceo = findCeo(bots);
    // Missing business sources: one setup ask (topic "analytics"), deduped for good by the approval key. Never a blocker.
    // Dec 13 2026: an analytics source the operator already wired (an export named in kpi.covered) is never asked for again.
    if (missing.length && covered.has("analytics")) r.kpiCovered = covered.get("analytics");
    if (missing.length && ceo && this.projectId && !covered.has("analytics")) {
      const ask = { action: setupAskAction(this.d.company, missing), to: "", draft: "", why: `The company goals need ${missing.join(", ")}, and no read-only source for them is connected, so the autopilot cannot check those goals against reality. Until then it measures what it can (see the KPI snapshot).` };
      // An analytics setup ask may already be open (worded by a bot, e.g. "Connect a Stripe or analytics data source"): the KPI needs go
      // on it as one note instead of a second ask. If the remembered ask was closed, the key is dropped and the ask is queued fresh.
      const open = board.find((i) => isApproval(i) && i.status !== "done" && !i.auto.decided && !i.auto.dismissed && !i.auto.handled && classifyApproval({ action: i.auto.action ?? i.title.replace(APPROVAL_PREFIX, "") }) === "setup" && setupTopic(i.auto.action ?? i.title.replace(APPROVAL_PREFIX, "")) === "analytics");
      if (open) {
        const noteKey = approvalKey({ action: `kpi-note:${missing.join(",")}`, to: "", draft: "", why: "" }, `kpi:${open.id}`);
        if (!st.hasApproval(noteKey)) {
          await this.d.mind("todos", { action: "comment", todo_id: open.id, body: `${AUTO_TAG} The KPI measure step needs this connection too: the company goals ask for ${missing.join(", ")}, and no read-only source for them is connected yet. A read-only source (for example Vercel Web Analytics, PostHog or a restricted read-only Stripe key) lets every cycle check those goals against reality.` }, signal).catch(() => undefined);
          st.noteApproval(noteKey, open.id);
        }
      } else {
        const setupKey = approvalKey({ action: "setup:analytics", to: "", draft: "", why: "" }, "setup");
        if (st.hasApproval(setupKey)) st.forgetApproval(setupKey);
        const id = await queueApprovalTodo({ mind: this.d.mind, store: st, projectId: this.projectId, group: this.d.group, covered }, { id: "kpi-measure", title: "the KPI measure step" }, ceo, ask, r.key, signal).catch(() => undefined);
        if (id) { r.queuedForApproval.push(ask.action); changed = true; }
      }
    }
    if (pri && await this.planForKpi(pri, board, docId, signal)) changed = true;
    return changed;
  }

  /** One board item for today's KPI priority, unless one is still open or was made in the last 20 hours. */
  private async planForKpi(pri: KpiPriority, board: BoardItem[], docId: string | undefined, signal: AbortSignal): Promise<boolean> {
    const now = this.d.now();
    let changed = false;
    const have = kpiCardFor(board, pri.key, now, KPI_ITEM_EVERY_MS);
    if (have?.action === "keep") {
      const live = have.item.status === "open" || have.item.status === "in_progress";
      if (live) this.kpiMust = have.item.id;
      // A live card planned before the data-honesty brief existed gets it now (EarthMind, forced cycle Dec 11 17:35 ET).
      const brief = live ? withHonesty(have.item.description, pri.honesty) : undefined;
      const add = live ? withReading(brief ?? have.item.description, pri.line, docId) ?? brief : undefined;
      if (add && await this.d.mind("todos", { action: "update", todo_id: have.item.id, description: add }, signal).then(() => true, () => false)) { have.item.description = add; changed = true; }
      this.report.kpiItem = `${have.item.title} (${live ? "already on the board" : have.item.status === "done" ? "already worked in the last 20 hours" : "prepared; waiting on the owner's approval"})`;
      this.report.kpiItemState = "kept";
      return changed;
    }
    if (have?.action === "fix") {
      // The KPI card's step was sent back by the owner-batch gate: its "Fix and re-queue" card is this cycle's KPI work (must-delegate).
      this.kpiMust = have.item.id;
      this.report.kpiItem = `${have.item.title} (the owner batch gate sent back a step the KPI card "${have.card?.title ?? "?"}" queued; this fix card is delegated first)`.slice(0, 400);
      this.report.kpiItemState = "fix";
      return false;
    }
    if (have?.action === "await") {
      const all = waitingSteps(board, have.item).map((a) => a.title.replace(/^Approval needed:\s*/i, ""));
      const steps = all.slice(0, 2);
      this.report.kpiItem = `${have.item.title} (plan passed the gate at ${have.item.auto.grade?.score ?? "?"}/10; its step waits on the owner's approval: ${steps.join("; ") || "queued"}; no new plan until the owner decides or a week passes)`;
      this.report.kpiItemState = "awaiting";
      const now2 = new Set(this.report.queuedForApproval.map((t) => t.replace(/^Approval needed:\s*/i, "")));
      const earlier = all.filter((t) => !now2.has(t)).slice(0, 5);
      if (earlier.length) this.report.waitingEarlier = earlier;
      return false;
    }
    if (have?.action === "reopen") {
      const i = have.item;
      const last = heldRetryLine(i);
      const gated = !!i.auto.grade;
      // A card planned before the data-honesty brief existed gets it on reopen (Hook's forced cycle Dec 11 17:25 ET: the reopened card
      // had no brief and was held at 6/10 again).
      // Dec 15 2026 (MIND 16:00 ET, card dfefc2eb): the brief was refreshed to 126 but the card's own "KPI:" line still said 131 from the cycle
      // that planned it, so the memo reported the old count as the current state. Both lines now carry this cycle's reading.
      const brief = withHonesty(i.description, pri.honesty);
      const desc = withReading(brief ?? i.description, pri.line, docId) ?? brief;
      const ok = await this.d.mind("todos", { action: "update", todo_id: i.id, status: "in_progress", ...(desc ? { description: desc } : {}), notes: `Reopened by the measure step: the KPI is still behind (${pri.line.slice(0, 300)}). ${gated ? "The held draft goes back to its author with the grader's findings." : "Its bot was blocked on an input; it now does the no-spend work possible without it and files the input as an owner ask."}`.slice(0, 2000), spec: { ...i.spec, autopilot: { ...i.auto, last } } }, signal).then(() => true, () => false);
      if (!ok) { this.report.kpiItem = `${i.title} (already on the board; reopening it failed)`; return false; }
      await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} Reopened for a revision: ${pri.line}${docId ? ` KPI snapshot: MIND document ${docId}.` : ""}`.slice(0, 4000) }, signal).catch(() => undefined);
      i.status = "in_progress";
      i.auto = { ...i.auto, last };
      if (desc) i.description = desc;
      this.kpiMust = i.id;
      this.report.kpiItem = `${i.title} (${gated ? "held by the quality gate; reopened for a revision" : "blocked on an input; reopened to do the work possible without it"})`;
      this.report.kpiItemState = "reopened";
      return true;
    }
    // Cards out of attempts that still read as open work are closed, so the fresh card is the one the board and the cycle work on.
    for (const old of spentKpiCards(board, pri.key)) {
      await this.d.mind("todos", { action: "update", todo_id: old.id, status: "blocked", notes: `Out of attempts (${old.auto.attempts ?? "?"} of ${MAX_ATTEMPTS}); replaced by a fresh card for the same KPI in cycle ${this.report.key}.` }, signal).catch(() => undefined);
    }
    const spec: AutoSpec = { kind: "work", role: pri.role, done: pri.done, value: 5, effort: 2, outward: false, attempts: 0, cycle: this.report.key, kpi: pri.key };
    const description = [
      `KPI: ${pri.line}`,
      docId ? `KPI snapshot: MIND document ${docId}.` : "",
      "Use only the company's own records (and the snapshot). Internal work: nothing is sent, posted or spent.",
      pri.honesty ?? "",
      `Definition of done: ${pri.done}`,
      `Role: ${pri.role} · value 5/5 · effort 2/5`,
      `Planned by the measure step of the CEO autopilot, cycle ${this.report.key}.`,
    ].filter(Boolean).join("\n\n");
    const made = await this.d.mind("todos", { action: "create", project_id: this.projectId, title: cleanTitle(pri.task), description: description.slice(0, 5000), priority: "high", spec: { autopilot: spec } }, signal).catch(() => undefined);
    if (!idOf(made)) return false;
    this.kpiMust = idOf(made);
    this.report.created.push(pri.task);
    this.report.kpiItem = cleanTitle(pri.task);
    this.report.kpiItemState = "planned";
    return true;
  }

  // ---------------------------------------------------------------- planning
  private async plan(ceo: BotLite, board: BoardItem[], bots: BotLite[], signal: AbortSignal): Promise<void> {
    const want = Math.max(2, Math.min(5, MIN_OPEN + 1 - board.filter(isOpenWork).length));
    const text = planPrompt(this.company, { board, roster: bots, cycle: this.report.key, want, lastCycle: this.d.store.lastDone("cycle")?.summary, kpi: this.kpiText || undefined });
    const out = await this.timedTurn(ceo.id, "Autopilot: planning", text, signal);
    if (!out.ok) throw new Error(`the CEO could not plan: ${out.error ?? "no reply"}`);
    const parsed = parsePlan(out.finalText, want);
    if (!parsed.length && !board.some(isOpenWork)) throw new Error(`the CEO's plan had no usable items: ${out.finalText.replace(/\s+/g, " ").slice(0, 160)}`);
    const items = dedupePlan(parsed, board);
    for (const p of items) await this.createItem(p, signal);
  }

  private async createItem(p: PlannedItem, signal: AbortSignal, extra: Partial<AutoSpec> = {}): Promise<string | undefined> {
    const spec: AutoSpec = { kind: "work", role: p.role, done: p.done, value: p.value, effort: p.effort, outward: p.outward, attempts: 0, cycle: this.report.key, ...extra };
    const description = `${p.description}\n\nDefinition of done: ${p.done}\nRole: ${p.role} · value ${p.value}/5 · effort ${p.effort}/5${p.outward ? " · ends in an outward step (goes to the approval queue)" : ""}\nAdded by the CEO autopilot, cycle ${this.report.key}.`;
    const made = await this.d.mind("todos", { action: "create", project_id: this.projectId, title: cleanTitle(p.title), description: description.slice(0, 5000), priority: p.priority, spec: { autopilot: spec } }, signal);
    const id = idOf(made);
    if (id) this.report.created.push(p.title);
    return id;
  }

  // ---------------------------------------------------------------- one delegated item
  private async work(i: BoardItem, bot: BotLite, signal: AbortSignal, o: { rework?: BoardItem; extra?: string } = {}): Promise<CycleItemReport> {
    const r = this.report;
    if (i.status === "open" || o.rework) await this.d.mind("todos", { action: "start", todo_id: i.id }, signal).catch(() => undefined);
    await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} ${o.rework ? `Rework (board item ${o.rework.id}, the KPI grade priority): sent back to` : "Delegated to"} ${bot.name} (${bot.slug}) in cycle ${r.key}${o.rework ? " with the held draft and every grader finding" : ""}.` }, signal).catch(() => undefined);
    const text = workPrompt(this.company, i, { cycle: r.key, previous: o.rework ? undefined : i.auto.last, revision: o.rework ? undefined : i.auto.needsRevision, routines: /\broutines?\b/i.test(`${i.title} ${i.description ?? ""}`) ? this.routineList() : undefined }) + (i.auto.outward ? "\n\nThis item ends in an outward step: prepare everything (the full draft, the recipient) and put that step in an APPROVAL NEEDED block. Do not perform it." : "") + (o.extra ? `\n\n${o.extra}` : "");
    let out = await this.finishCut(bot.id, threadFor(i.title), text, await this.timedTurn(bot.id, threadFor(i.title), text, signal), signal);
    // A turn that failed because the company MIND is out of credits is not the item's fault: no attempt is counted for it.
    const noCredit = !out.ok && await this.outOfCredits(signal);
    let res: WorkResult = out.ok ? parseResult(out.finalText) : { status: "blocked", summary: noCredit ? `not run: the company MIND is ${CREDIT_MARK} (no attempt counted)` : `the turn failed: ${(out.error ?? "no reply").slice(0, 200)}`, body: "", approvals: [], kernelStopped: false };
    // Dec 12 2026: a bot that answered blocked (EarthMind's CMO: "missing confirmed community partners", three cycles running) gets ONE
    // fallback turn in this cycle to do the no-spend work possible without the input; the missing input becomes an owner ask, not a stop.
    const inputs: string[] = out.ok ? ownerInputs(out.finalText) : [];
    let fellBack = false;
    if (out.ok && res.status === "blocked" && !o.rework && !noCredit && !signal.aborted && !/^grader error|not run:/i.test(res.summary)) {
      const why = res.summary && res.summary !== "no result" ? res.summary.replace(/^NEEDS OWNER:\s*/i, "").replace(/\s+/g, " ").trim().slice(0, 240) : "";
      const fp = blockedFallbackPrompt(text, res.summary);
      // Capped like a revision turn, so the cycle keeps its reserve for grading what the fallback produces.
      const fb = await this.finishCut(bot.id, threadFor(i.title), fp, await this.timedTurn(bot.id, threadFor(i.title), fp, signal, this.revisionLimit(this.d.turnTimeoutMs ?? WORK_TURN_MS, 1)), signal, this.revisionLimit(CONTINUE_TURN_MS, 1));
      const rf = fb.ok ? parseResult(fb.finalText) : undefined;
      if (fb.ok) for (const x of ownerInputs(fb.finalText)) if (!inputs.some((y) => y.toLowerCase() === x.toLowerCase())) inputs.push(x);
      if (rf && rf.status !== "blocked" && rf.body.length >= 300) { out = fb; res = rf; fellBack = true; }
      // The blocked reason is the ask only when the bot named no OWNER INPUT NEEDED line (both name the same input otherwise).
      if (!inputs.length && why) inputs.push(why);
    }
    const row: CycleItemReport = { todoId: i.id, title: i.title, bot: bot.slug, status: res.status, summary: res.summary, approvals: 0, ...(o.rework ? { rework: i.title } : {}), ...(fellBack ? { fallback: true } : {}) };
    // A rework the author says needs the owner (NEEDS OWNER: ...) is blocked with that reason: never graded, never shipped.
    const needsOwner = o.rework && res.status === "blocked" && /NEEDS OWNER/i.test(`${res.summary}\n${out.finalText}`) ? (/NEEDS OWNER:?\s*(.+)/i.exec(`${res.summary}\n${out.finalText}`)?.[1] ?? res.summary).trim().slice(0, 300) : "";
    // Deliverable review, fact-check: figures with legal or tax meaning need a primary source beside them.
    let flags = res.status !== "blocked" ? factCheckFlags(res.body) : [];
    // v3 quality gate: a grader checks the draft (sources for every number, date, price, name; the rubric) before it may ship.
    // Below 8/10, any factual error or any unverified claim: sent back ONCE with the reasons; still failing: held, never shipped.
    let grade: Grade | undefined;
    let held = "";
    let ungraded = false;    // v6.1: held only because the grader gave no verdict
    let graderFailed = false;  // v7.3: the grader failed this cycle (counted in auto.graderErrors, reset by any verdict)
    let graderErr = false;   // v7.3: ...and the grader itself failed (no block after a format reminder, or its turns failed): not a content hold
    let ungradedFinal = false;  // v7.5: the grader failed MAX_GRADER_ERRORS cycles in a row: recorded "ungraded" with its raw reply, not a hold
    let revisionCut = "";    // v7.5: the revision turn ran past its limit: not a content hold either
    const earlier: string[] = [];   // Jan 2 2027: the replies before the one that ships (carryPrFiles)
    if (this.d.gate && res.status !== "blocked" && res.body.length >= 300) {
      const gw: { error?: string; setAside?: number; graderError?: boolean; raw?: string } = {};
      grade = await this.grade(i, res.body, flags, signal, 1, gw, undefined, pendingOf(out.finalText), res.unconfirmed);
      if (grade && !passes(grade)) {
        earlier.push(out.finalText);
        const first = { grade, before: res.body };
        await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} Quality gate, attempt 1: ${gradeNote(grade)}\nSent back to ${bot.name} once with these reasons.`.slice(0, 4000) }, signal).catch(() => undefined);
        row.revised = true;
        // Every turn starts fresh: the send-back carries the item's own prompt and the draft being fixed.
        const rp = revisePrompt(grade, { task: text, draft: res.body });
        // v7.5: the revision turn and its continuation get the raised, capped limit (revisionLimit); the first draft keeps its own.
        const workMs = this.d.turnTimeoutMs ?? WORK_TURN_MS;
        const again = await this.finishCut(bot.id, threadFor(i.title), rp, await this.timedTurn(bot.id, threadFor(i.title), rp, signal, this.revisionLimit(workMs, REVISION_TURN_FACTOR)), signal, this.revisionLimit(CONTINUE_TURN_MS, REVISION_CONTINUE_FACTOR));
        const r2 = again.ok ? parseResult(again.finalText) : undefined;
        // v7.5: the revision itself ran past its (raised, capped) limit: not a content hold. The item stays in progress and the next
        // cycle sends it back with the same reasons; the attempt counts, so MAX_ATTEMPTS still bounds it.
        if (!again.ok && /turn limit while still working/.test(again.error ?? "")) revisionCut = again.error!;
        if (r2 && r2.status !== "blocked" && r2.body.length >= 300) {
          out = again;
          res = { ...r2, approvals: r2.approvals.length ? r2.approvals : res.approvals, kernelStopped: r2.kernelStopped || res.kernelStopped };
          flags = factCheckFlags(res.body);
          grade = await this.grade(i, res.body, flags, signal, 2, gw, first, pendingOf(again.finalText), res.unconfirmed);
          if (gw.setAside) row.regradeSetAside = gw.setAside;
          // v7.2 correction pass: held only for 1-3 factual errors the grader already corrected, nothing unverified -> one narrow fix, graded again.
          if (grade && correctable(grade) && !signal.aborted) {
            const second = { grade, before: res.body };
            await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} Quality gate, attempt 2: ${gradeNote(grade)}\nOnly factual errors the grader already corrected are left: one correction pass applies exactly those.`.slice(0, 4000) }, signal).catch(() => undefined);
            earlier.push(out.finalText);
            const cp = correctionPrompt(grade, { task: text, draft: res.body });
            const fix = await this.finishCut(bot.id, threadFor(i.title), cp, await this.timedTurn(bot.id, threadFor(i.title), cp, signal, this.revisionLimit(workMs, REVISION_TURN_FACTOR)), signal, this.revisionLimit(CONTINUE_TURN_MS, REVISION_CONTINUE_FACTOR));
            const r3 = fix.ok ? parseResult(fix.finalText) : undefined;
            if (r3 && r3.status !== "blocked" && r3.body.length >= 300) {
              const g3 = await this.grade(i, r3.body, factCheckFlags(r3.body), signal, 3, gw, second, pendingOf(fix.finalText), r3.unconfirmed);
              if (g3) {
                row.corrected = true;
                out = fix;
                res = { ...r3, approvals: r3.approvals.length ? r3.approvals : res.approvals, kernelStopped: r3.kernelStopped || res.kernelStopped };
                flags = factCheckFlags(res.body);
                grade = g3;
              }
            }
          }
        }
        if (!grade || !passes(grade)) held = grade ? `below the quality bar after one revision${row.corrected ? " and a correction pass" : ""}: ${grade.score}/10${grade.errors.length ? `, ${grade.errors.length} factual error(s)` : ""}${grade.unverified.length ? `, ${grade.unverified.length} unverified claim(s)` : ""}` : `the revision could not be graded (${gw.error || "no reason"})`;
      } else if (!grade) held = `the grader gave no verdict (${gw.error || "no reason"}); held until it can be graded`;
      // v6.1: no verdict is the grader's failure, not the author's: the item stays in progress and is delegated (and graded) again.
      if (held && !grade) ungraded = true;
      // v7.3: a grader failure is its own status (grader_error), not a content hold: no attempt is counted and the item is graded again
      // next cycle. Only MAX_GRADER_ERRORS in a row turn it into a hold (blocked), so a grader that never answers cannot loop forever.
      graderFailed = ungraded && !!gw.graderError;
      if (graderFailed && (i.auto.graderErrors ?? 0) + 1 < MAX_GRADER_ERRORS) graderErr = true;
      else if (graderFailed) ungradedFinal = true;
      if (gw.raw && graderFailed) row.graderRaw = gw.raw.slice(-2000);
      if (grade) { row.grade = grade.score; row.gradeErrors = grade.errors.length; row.gradeUnverified = grade.unverified.length; }
      if (graderErr) { row.held = held; res = { ...res, status: "blocked", summary: `grader error, not a content hold: ${held}; graded again next cycle` }; row.status = "grader_error"; row.summary = res.summary; }
      else if (ungradedFinal) { row.held = held; res = { ...res, status: "blocked", summary: `ungraded, not a content hold: the grader gave no verdict ${MAX_GRADER_ERRORS} cycles in a row (${gw.error || "no reason"}); its raw reply is recorded` }; row.status = "ungraded"; row.summary = res.summary; }
      else if (revisionCut && held) { row.held = held; res = { ...res, status: "blocked", summary: `revision not finished, not a content hold: ${revisionCut}; sent back again next cycle` }; row.status = "needs_revision"; row.summary = res.summary; }
      else if (held) { row.held = held; res = { ...res, status: "blocked", summary: `held by the quality gate: ${held}` }; row.status = "blocked"; row.summary = res.summary; }
    }
    if (flags.length) row.factCheck = flags.length;
    const flagNote = flags.length ? `> FACT-CHECK FLAG: ${flags.length} figure${flags.length === 1 ? "" : "s"} with legal or tax meaning ${flags.length === 1 ? "has" : "have"} no primary source next to ${flags.length === 1 ? "it" : "them"}. Do not rely on ${flags.length === 1 ? "it" : "them"} until the fact-check item on the board is done:\n${flags.map((f) => `> - ${f}`).join("\n")}\n\n` : "";
    const gradeLine = grade ? `Quality gate: ${grade.score}/10${row.revised ? " after one revision" : ""}${row.corrected ? " and a correction pass" : ""}${grade.errors.length ? `, ${grade.errors.length} factual error(s)` : ", 0 factual errors"}${grade.unverified.length ? `, ${grade.unverified.length} unverified` : ""}.\n\n` : "";
    // The deliverable goes into the company MIND (the bot's own writes land in its bot MIND; the company needs it in main).
    // A held draft is kept as a held draft (tagged, titled so), never as a deliverable.
    let draftDoc: string | undefined;
    if (held && res.body.length >= 300) {
      const ug = graderFailed;   // v7.5: a draft the grader never graded is an UNGRADED draft (with the grader's raw reply), not a held one
      draftDoc = await this.saveDoc(`${ug ? "Ungraded" : "Held"} draft ${cleanTitle(i.title)}`, `# ${ug ? "Ungraded" : "Held"} draft: ${cleanTitle(i.title)}\n\nNOT SHIPPED. ${this.d.company} - written by ${bot.name}, cycle ${r.key}, board to-do ${i.id}. ${ug ? `Not graded: ${held}. Not a content hold.` : `The quality gate held it: ${held}.`}\n\n${grade ? `${gradeNote(grade)}\n\n` : ""}${ug && row.graderRaw ? `The grader's raw reply (no verdict could be read from it):\n\n> ${row.graderRaw.slice(-2000).replace(/\n/g, "\n> ")}\n\n` : ""}---\n\n${res.body}`, ["autopilot", ug ? "ungraded-draft" : "held-draft", bot.slug], signal).catch(() => undefined);
    } else if (res.status !== "blocked" && res.body.length >= 300) {
      row.docId = await this.saveDoc(cleanTitle(i.title), `# ${cleanTitle(i.title)}\n\n${this.d.company} - produced by ${bot.name} for the company autopilot, cycle ${r.key}. Board to-do ${i.id}.\n\n${gradeLine}${flagNote}${res.body}`, ["autopilot", "deliverable", bot.slug, ...(grade ? ["graded"] : []), ...(flags.length ? ["fact-check-needed"] : [])], signal).catch(() => undefined);
    }
    if (!held && flags.length && !i.title.startsWith(FACT_CHECK_PREFIX.trim())) {
      const fc = factCheckItem(cleanTitle(i.title), row.docId, flags);
      if (!this.titles.has(cleanTitle(fc.title).toLowerCase())) {
        this.titles.add(cleanTitle(fc.title).toLowerCase());
        await this.createItem({ title: fc.title, description: fc.description, done: fc.done, role: bot.slug, value: 4, effort: 1, priority: "high", outward: false }, signal).catch(() => undefined);
      }
    }
    // v5 EXECUTION LANE: a shipped deliverable's internal follow-through (its EXECUTE steps, and any "approval" that is really internal
    // team work) is carried out now, in this cycle, with no owner approval; anything outward goes to the approval queue as before.
    let recs: ExecRecord[] = [];
    let approvals = res.approvals;
    if (!held && res.status !== "blocked") {
      let steps: ExecStep[] = parseExecute(out.finalText);
      for (const e of [...earlier].reverse()) steps = carryPrFiles(steps, parseExecute(e));
      const internal = res.approvals.filter((a) => classifyApproval(a) === "internal");
      approvals = res.approvals.filter((a) => !internal.includes(a));
      for (const a of internal) steps.push({ kind: "todo", title: a.action, to: a.to || undefined, body: [a.why ? `Why: ${a.why}` : "", a.draft ? `Draft:\n${a.draft}` : ""].filter(Boolean).join("\n\n") || `Asked by ${bot.name} while working on: ${i.title}` });
      recs = await this.executeSteps({ id: i.id, title: i.title }, bot, steps, "auto", signal).catch(() => []);
      // An internal ask the lane did not run (a duplicate, the per-cycle cap) takes the pre-v5 path: queueApprovalTodo files it as board work once.
      const ran = new Set(recs.map((x) => x.title));
      for (const a of internal) if (!ran.has(cleanTitle(a.action))) approvals.push(a);
      if (recs.length) row.executed = recs.length;
    }
    // A held draft queues nothing: its outward steps would carry the unverified content to the owner.
    if (!held) for (const a of approvals) if (await this.queueApproval(i, bot, a, signal).catch(() => false)) row.approvals++;
    // Dec 12 2026: each missing input the bot named (OWNER INPUT NEEDED, or the reason it was blocked) is one ask in the owner's queue,
    // deduped by the approval key. Filed even when the draft is held: the input is missing either way. Nothing is sent to anyone.
    // One ask per board item: the bot rewords the same missing input every cycle, and each new ask would count as one more owner decision.
    if (!i.auto.inputAsked) for (const need of inputs.slice(0, 3)) {
      const ask = { action: `Owner decides: provide the missing input for ${cleanTitle(i.title).slice(0, 70)}: ${need}`.slice(0, 240), to: "", draft: "", why: `${bot.name} needs this input to finish "${cleanTitle(i.title)}". ${res.status === "blocked" ? "Nothing could be drafted without it this cycle." : "It is not waiting on it: it did the no-spend work possible without it this cycle."}` };
      if (await this.queueApproval(i, bot, ask, signal).catch(() => false)) row.ownerInputs = (row.ownerInputs ?? 0) + 1;
    }
    if (!held && res.kernelStopped && !res.approvals.length) {
      if (await this.queueApproval(i, bot, { action: `Outward step held by the kernel in ${bot.name}'s thread`, to: "", draft: "", why: `${res.summary}. Open the thread "${threadFor(i.title)}" to see it and answer there.` }, signal).catch(() => false)) row.approvals++;
    }
    // v7.5: an "ungraded" item (MAX_GRADER_ERRORS in a row) is not delegated again (attempts at MAX) but is NOT held: it stays in progress.
    const attempts = ungradedFinal ? Math.max(MAX_ATTEMPTS, (i.auto.attempts ?? 0)) : (i.auto.attempts ?? 0) + (noCredit || graderErr ? 0 : 1);
    draftDoc ??= row.docId;
    // v7.4: a draft PR whose file was refused: the item is not done, it comes back to the author with the reason (its "last" is the
    // next prompt's "Last attempt ended"). attempts still count, so a file that keeps failing stops at MAX_ATTEMPTS.
    const prWhy = (this.prRejected.get(i.id) ?? []).join("; ");
    if (prWhy) { row.status = "needs_revision"; row.summary = `needs revision: the draft PR file was refused (${prWhy})`.slice(0, 400); }
    const spec: AutoSpec = { ...i.auto, kind: "work", attempts, bot: bot.slug, last: (prWhy ? `needs revision: the draft PR was NOT opened because ${prWhy}. Send a new file whole in a FILE block; change an existing file with SEARCH/REPLACE hunks in an EDIT block, copied exactly from the file on the default branch.` : `${res.status}: ${res.summary}`).slice(0, 300),
      needsRevision: prWhy ? prWhy.slice(0, 1500) : undefined,
      graderErrors: graderFailed ? (i.auto.graderErrors ?? 0) + 1 : 0,
      ...(graderFailed ? { ungraded: { cycle: r.key, why: (held || "no verdict").slice(0, 300), raw: (row.graderRaw ?? "").slice(-1500) } } : { ungraded: undefined }),
      ...(draftDoc ? { draftDoc } : {}), ...(needsOwner ? { reworkBlocked: needsOwner } : {}), ...(row.ownerInputs ? { inputAsked: true } : {}), ...(recs.length ? { executed: [...(i.auto.executed ?? []), ...recs] } : {}),
      ...(grade ? { grade: { score: grade.score, errors: grade.errors.length, unverified: grade.unverified.length, reasons: [...grade.errors.map((e) => `error: ${e.claim}${e.correct ? ` -> ${e.correct}` : ""}`), ...grade.unverified.map((u) => `unverified: ${u.claim}`), ...grade.reasons].slice(0, 12).map((x) => x.slice(0, 300)), attempt: row.revised ? 2 : 1, passed: passes(grade) } } : {}) };
    await this.d.mind("todos", { action: "update", todo_id: i.id, spec: { ...i.spec, autopilot: spec } }, signal).catch(() => undefined);
    const note = `${AUTO_TAG} ${bot.name}: ${res.status.toUpperCase()}. ${res.summary}${grade ? `\n${gradeNote(grade)}${row.revised ? "\n(after one revision)" : ""}\n` : ""}${row.docId ? ` Deliverable: MIND document ${row.docId}.` : ""}${row.approvals ? ` ${row.approvals} step${row.approvals === 1 ? "" : "s"} queued for the owner's approval.` : ""}${flags.length ? ` Fact-check flag: ${flags.length} legal or tax figure${flags.length === 1 ? "" : "s"} without a primary source; a fact-check item is on the board.` : ""}${recs.length ? `\nExecuted now (internal, no approval needed):\n${recs.map((x) => `- ${x.kind}: ${x.title}${x.ref ? ` (${x.ref})` : ""}`).join("\n")}\nThe next cycle checks each outcome and writes it here.` : ""}`;
    await this.d.mind("todos", { action: "comment", todo_id: i.id, body: note.slice(0, 4000) }, signal).catch(() => undefined);
    if (prWhy) {
      await this.d.mind("todos", { action: "update", todo_id: i.id, status: attempts >= MAX_ATTEMPTS ? "blocked" : "in_progress", notes: `Needs revision: the draft PR file was refused, no PR was opened: ${prWhy}`.slice(0, 2000) }, signal).catch(() => undefined);
    } else if (res.status === "done" && !(i.auto.outward && !row.approvals)) {
      if (i.auto.outward) await this.d.mind("todos", { action: "update", todo_id: i.id, status: "blocked", notes: "Prepared; waiting on the owner's approval (see the Approval needed to-do)." }, signal).catch(() => undefined);
      else await this.complete(i, res.summary, signal);
    } else if (graderErr) {
      // v7.3: the grader failed (Dec 6 16:00 ET, a client: "the grader answered without a grade block"): not counted as blocked or as an attempt.
      await this.d.mind("todos", { action: "update", todo_id: i.id, status: "in_progress", notes: `Not shipped yet: the grader failed (${held}). Not a content hold: it is graded again next cycle (grader error ${(i.auto.graderErrors ?? 0) + 1} of ${MAX_GRADER_ERRORS}).` }, signal).catch(() => undefined);
    } else if (ungradedFinal) {
      await this.d.mind("todos", { action: "update", todo_id: i.id, status: "in_progress", notes: `Ungraded (not a content hold): the grader gave no verdict ${MAX_GRADER_ERRORS} cycles in a row (${held}). The draft${draftDoc ? ` is MIND document ${draftDoc}` : " is kept"} with the grader's raw reply; a person grades it. Not delegated again automatically.`.slice(0, 2000) }, signal).catch(() => undefined);
      if (row.graderRaw) await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} Ungraded: the grader's raw reply (no verdict could be read from it):\n${row.graderRaw}`.slice(0, 4000) }, signal).catch(() => undefined);
    } else if (revisionCut && held && attempts < MAX_ATTEMPTS) {
      await this.d.mind("todos", { action: "update", todo_id: i.id, status: "in_progress", notes: `Not shipped yet: the revision ran past its turn limit (${revisionCut}). Not a content hold: it is sent back with the same reasons next cycle (attempt ${attempts} of ${MAX_ATTEMPTS}).` }, signal).catch(() => undefined);
    } else if (held && ungraded && !graderFailed && attempts < MAX_ATTEMPTS) {
      // v6.1: the grader failed, not the author (Dec 3 16:00 ET, MIND "P4 App Store + Play listings": "the grader answered without a
      // grade block", blocked for good with no grade, so never reworked): it stays in progress and is graded again on a later cycle.
      await this.d.mind("todos", { action: "update", todo_id: i.id, status: "in_progress", notes: `Not shipped yet: ${held}. That is the grader's failure, not the work's: it stays on the board and is graded again (attempt ${attempts} of ${MAX_ATTEMPTS}).` }, signal).catch(() => undefined);
    } else if (held) {
      // (v7.3: also a grader that failed MAX_GRADER_ERRORS cycles in a row: blocked so the owner sees it, with the reason)
      await this.d.mind("todos", { action: "update", todo_id: i.id, status: "blocked", notes: graderFailed ? `Held: the grader failed ${MAX_GRADER_ERRORS} cycles in a row (${held}). The draft is kept as a held draft; the owner decides.` : `Held by the quality gate, not shipped: ${held}. The grade and reasons are in the comments.` }, signal).catch(() => undefined);
    } else if (needsOwner) {
      await this.d.mind("todos", { action: "update", todo_id: i.id, status: "blocked", notes: `Needs the owner before it can pass the quality gate: ${needsOwner}` }, signal).catch(() => undefined);
    } else if (res.status === "blocked" && !noCredit && (attempts >= 2 || o.rework)) {
      await this.d.mind("todos", { action: "update", todo_id: i.id, status: "blocked" }, signal).catch(() => undefined);
    }
    r.items.push(row);
    return row;
  }

  /**
   * A "rework the lowest-graded deliverable" item (the measure step plans it when the weekly grade is behind). Nov 30 20:00 ET: it was
   * handed to the CEO with only its title, so the CEO rewrote a deliverable it had never seen, from memory, and every one failed the
   * grader (factual errors, cut off). Now it is not a deliverable of its own: it picks the actual lowest-graded held deliverable, sends
   * it back to the bot that wrote it with the held draft and every grader finding, and the result is graded as THAT deliverable (its
   * grade replaces the old one on the board). A deliverable already reworked once, or one that needs the owner, is blocked with the
   * reason instead of being reworked again.
   */
  private async rework(i: BoardItem, board: BoardItem[], bots: BotLite[], busy: Set<string>, signal: AbortSignal): Promise<void> {
    const r = this.report;
    const close = async (status: "done" | "blocked", note: string, target?: BoardItem) => {
      await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} ${note}`.slice(0, 4000) }, signal).catch(() => undefined);
      await this.d.mind("todos", { action: "update", todo_id: i.id, spec: { ...i.spec, autopilot: { ...i.auto, attempts: (i.auto.attempts ?? 0) + 1, last: `${status}: ${note}`.slice(0, 300), ...(target ? { reworkOf: target.id } : {}) } } }, signal).catch(() => undefined);
      if (status === "done") await this.complete(i, note.slice(0, 1000), signal);
      else await this.d.mind("todos", { action: "update", todo_id: i.id, status: "blocked", notes: note.slice(0, 1000) }, signal).catch(() => undefined);
    };
    if (i.status === "open") await this.d.mind("todos", { action: "start", todo_id: i.id }, signal).catch(() => undefined);
    const target = reworkTarget(board, i, this.d.now(), busy);
    if (!target) {
      const note = "Nothing to rework: no deliverable graded in the last 7 days is below the 8/10 bar (or each one is waiting on the owner). Not a deliverable, so not graded.";
      await close("done", note);
      r.items.push({ todoId: i.id, title: i.title, bot: "-", status: "done", summary: note, approvals: 0 });
      return;
    }
    busy.add(target.id);
    const g = target.auto.grade!;
    if ((target.auto.reworks ?? 0) >= 1) {
      // Reworked once already and still below the bar: another blind pass will not fix it. The reasons go to the owner as a blocked card.
      const why = `reworked once already and still ${g.score}/10; what it still needs: ${g.reasons.slice(0, 4).join("; ") || "see the grade comments"}`.slice(0, 600);
      await this.d.mind("todos", { action: "update", todo_id: target.id, status: "blocked", notes: `Needs the owner before it can pass the quality gate: ${why}`, spec: { ...target.spec, autopilot: { ...target.auto, reworkBlocked: why.slice(0, 300) } } }, signal).catch(() => undefined);
      const note = `Not reworked again: "${target.title}" (board item ${target.id}) was ${why}. Marked blocked for the owner instead; nothing shipped.`;
      await close("blocked", note, target);
      r.items.push({ todoId: i.id, title: i.title, bot: "-", status: "blocked", summary: note, approvals: 0, rework: target.title });
      return;
    }
    const bot = (target.auto.bot ? bots.find((b) => b.slug === target.auto.bot) : undefined) ?? pickBot(target.auto.role ?? "", `${target.title} ${target.description ?? ""}`, bots);
    if (!bot) { const note = `No bot on the team can rework "${target.title}".`; await close("blocked", note, target); r.items.push({ todoId: i.id, title: i.title, bot: "-", status: "blocked", summary: note, approvals: 0, rework: target.title }); return; }
    // The held draft: its document id on the card (new cards), else the held-draft document by title (cards from before v3.1).
    const docId = target.auto.draftDoc ?? await this.findDoc(cleanTitle(`Held draft ${cleanTitle(target.title)}`), signal) ?? await this.findDoc(cleanTitle(target.title), signal);
    let draft = docId ? await this.docText(docId, signal) : "";
    const cut = draft.indexOf("\n---\n");
    if (cut >= 0 && /^# Held draft/.test(draft)) draft = draft.slice(cut + 5);
    const row = await this.work({ ...target, auto: { ...target.auto, reworks: (target.auto.reworks ?? 0) + 1 } }, bot, signal, { rework: i, extra: reworkBrief(target, draft) });
    // Passed = the gate passed it and it was filed as a deliverable. A "partial" that passed (the text part is done, an owner step is
    // left, e.g. rendering the PNGs) is a passed rework too: the deliverable's own card stays in progress for the rest.
    const passed = !row.held && row.status !== "blocked" && !!row.docId;
    const note = passed
      ? `Reworked "${target.title}" (board item ${target.id}) with ${bot.name}: now ${typeof row.grade === "number" ? `${row.grade}/10` : "done"}, filed as MIND document ${row.docId}.${row.status === "partial" ? ` The deliverable's card stays in progress for what is left: ${row.summary}` : ""}`
      : `Reworked "${target.title}" (board item ${target.id}) with ${bot.name}: ${row.summary}. Not shipped; the deliverable's card has the grade and reasons.`;
    await close(passed ? "done" : "blocked", note, target);
  }

  /** A reply the model's output limit cut off (an open ```markdown draft, no trailer) gets a continuation turn, stitched on. */
  private async finishCut(botId: string, thread: string, task: string, out: TurnOut, signal: AbortSignal, limitMs = CONTINUE_TURN_MS): Promise<TurnOut> {
    let o = out;
    for (let n = 0; n < CONTINUE_MAX && o.ok && cutOff(o.finalText) && !signal.aborted; n++) {
      const more = await this.timedTurn(botId, thread, continuePrompt(task, o.finalText), signal, limitMs);
      if (!more.ok || !more.finalText.trim()) break;
      o = { ...o, finalText: stitch(o.finalText, more.finalText) };
    }
    return o;
  }

  /** The company's documents (id + title), read once per cycle. Undefined when the read failed: the check is then skipped, never guessed. */
  private documents(signal: AbortSignal): Promise<DocRef[] | undefined> {
    this.docIndex ??= (async () => {
      const out: DocRef[] = [];
      for (let page = 1; page <= DOC_INDEX_PAGES; page++) {
        let j: unknown;
        try { j = await this.d.mind("documents", { action: "list", page, page_size: 100 }, signal); } catch { return page === 1 ? undefined : out; }
        const docs = listOf(j, "documents") as Record<string, unknown>[];
        for (const x of docs) out.push({ id: String(x.id ?? x.document_id ?? ""), title: String(x.title ?? "") });
        if (docs.length < 100) break;
      }
      return out;
    })();
    return this.docIndex;
  }

  /**
   * Dec 11 2026: looks up every MIND path and document id the deliverable cites (quality.ts citedSources / checkCitations). Records the
   * autopilot filed itself are exempt: this item and its draft, the KPI snapshot, digest and scorecard documents, and any cited id that
   * is one of the company's own autopilot to-dos. Undefined when the deliverable cites nothing or the documents could not be read.
   */
  private async citationCheck(i: BoardItem, body: string, signal: AbortSignal): Promise<CitationCheck | undefined> {
    const cited = citedSources(body);
    if (!cited.paths.length && !cited.ids.length) return undefined;
    const docs = await this.documents(signal);
    if (!docs) return undefined;
    const st = this.d.store.data;
    const filed = new Set<string>([i.id, i.auto.draftDoc, i.auto.reworkOf, st.kpiLast?.docId, st.digestDocId, st.scorecardDocId].filter((x): x is string => !!x));
    for (const m of (i.description ?? "").matchAll(/MIND document ([\w-]{8,})/g)) filed.add(m[1]);
    // Dec 12 2026 (Company C 08:00 ET, card 0863a4a8): ids named in the card, the KPI snapshot or the goals document are the
    // company's own records citing them (the snapshot names the to-do that proposed the target), so citing them again is not unverified.
    for (const id of idsIn([i.description ?? "", this.kpiDoc, this.company.goals ?? "", this.company.settled ?? ""].join("\n"))) filed.add(id);
    // Dec 13 2026 (Company D, AC2, AstraHQ decision memos held 6-7.5/10): the memos name the board's own to-dos by their 8-character short id,
    // and the direct to-do lookup below only resolves a full id, so real board items counted as sources the company MIND lacks. A cited id
    // that is (the start of) a to-do on the board read this cycle is the company's own record.
    for (const id of cited.ids) { const t = this.lastBoard.find((b) => b.id.toLowerCase().startsWith(id)); if (t) filed.add(t.id); }
    // Jan 2 2027 (MINDforScience, week Dec 26 - Jan 1: 13 of 25 held drafts were near-passes): the board read holds the newest BOARD_LIMIT
    // to-dos, and MIND for Science's board has 928. A decisions memo picks the OLDEST waiting approvals first (9037c2ee, Nov 30) and names
    // them by short id, which MIND cannot look up directly, so real board items counted as sources the company MIND lacks. A short id
    // that starts a to-do further down the same board is the company's own record too.
    const short = cited.ids.filter((id) => id.length === 8 && ![...filed].some((x) => x.toLowerCase().startsWith(id)));
    if (short.length && this.boardCut) for (const id of await this.olderBoardIds(signal)) if (short.some((s) => id.startsWith(s))) filed.add(id);
    const first = checkCitations(cited, docs, filed);
    const extra: DocRef[] = [];
    for (const id of first.missing.filter((x) => /^[0-9a-f-]{8,36}$/.test(x)).slice(0, 6)) {
      // Dec 12 2026 (AstraHQ 08:00 ET): a document filed earlier in this same cycle (the execution lane) is not in the index read at the
      // first grade. Look the id up directly.
      if (id.length === 36) {
        try {
          const j = await this.d.mind("documents", { action: "get", doc_id: id }, signal) as Record<string, unknown>;
          const d = (j?.document ?? j) as Record<string, unknown>;
          if (d && String(d.id ?? "").toLowerCase() === id) { extra.push({ id, title: String(d.title ?? "") }); continue; }
        } catch { /* not a document */ }
      }
      // A cited id that is not a document may be one of the company's own autopilot to-dos (a card, an approval): those are filed too.
      try {
        const j = await this.d.mind("todos", { action: "get", todo_id: id }, signal) as Record<string, unknown>;
        const t = (j?.todo ?? j) as Record<string, unknown>;
        if (t && String(t.project_id ?? "") && [this.projectId, this.launchId].includes(String(t.project_id))) { filed.add(id); continue; }
      } catch { /* not a to-do of this company */ }
      // Jan 2 2027 (AC2 routine-fix memo 4c74ac93, Dec 28, 9.5/10 and held, card 69384d94): document 2c2fa23c was the content bot's daily
      // draft, filed in that bot's OWN MIND, which the grader listed and read. A company bot's MIND is a workspace inside the company's own
      // account (the same key, addressed with X-MIND-Bot: <slug>), so it is the company's own record. A full document id the main MIND
      // lacks is looked up there, read-only (documents get only), in the company's bots, at most BOT_DOC_LOOKUPS reads per check.
      if (id.length === 36) { const hit = await this.botDocument(id, body, signal); if (hit) extra.push(hit); }
    }
    // Dec 12 2026 (ACsquared 08:00 ET, card fbb98f4a): 12 cited ids were the company's Leads folders, which the grader itself opened.
    const still = checkCitations(cited, [...docs, ...extra], filed).missing.filter((x) => /^[0-9a-f-]{8,36}$/.test(x));
    if (still.length) {
      const folders = await this.folders(signal);
      for (const id of still) if ([...folders].some((f) => f === id || f.startsWith(id))) extra.push({ id, title: "" });
    }
    // Dec 12 2026 (EarthMind 10:00 ET, card e2bafec7, 9/10 with every claim checked): "app/landing.html" and "app/index.html" are files in
    // the company's own repo (the grader read them from GitHub at a SHA), not MIND documents. A cited path the company MIND lacks is looked
    // up, read-only, in the company's own repos (the KPI config's repos) before it counts as unverified.
    const missingPaths = checkCitations(cited, [...docs, ...extra], filed).missing.filter((x) => !/^[0-9a-f-]{8,36}$/.test(x));
    // Jan 2 2027 (week Dec 26 - Jan 1: 9 near-pass drafts held at 9-9.5/10 in MfS, Wick & Edge, AC2 and YSF, card d94568f7): "DAEBOT.md" is
    // a company bot's own instruction file, read with bot_manage read_instructions (the grader confirmed it that way), not a MIND document.
    // Bare, or under one of the company's bot slugs, it is the company's own record whenever the company has bots.
    const slugs = new Set(this.d.bots().flatMap((b) => [b.slug, b.name]).filter(Boolean).map((s) => String(s).toLowerCase()));
    // Jan 2 2027 (MIND CEO memos Dec 26 and Dec 27, 9/10 and held): "latest-mac.yml", "latest.yml" were file names quoted from the title
    // of an approval the memo names by id on the same table row (| `f3ea0040` | Restore the auto-update feed: serve latest-mac.yml ... |).
    // A file name on the same line as a board to-do's id, when that to-do's own title or description names it, is quoted from that record,
    // which is checked; so is a name the KPI snapshot, goals or settled facts hold. Never "any board item": bots' own notes name files that
    // exist nowhere (design/tokens.json, Jan 1), and this item and the draft it reworks are left out (a rework card quotes the gate's findings).
    const self = new Set([i.id, i.auto.reworkOf].filter(Boolean).map((x) => String(x).toLowerCase()));
    const ownRecords = ownRecordText([this.kpiDoc, this.company.goals ?? "", this.company.settled ?? ""]);
    const quotedFromTodo = (p: string): boolean => body.split("\n").some((line) => namesFile(line, p) && idsIn(line).some((id) =>
      this.lastBoard.some((b) => !self.has(b.id.toLowerCase()) && b.id.toLowerCase().startsWith(id) && namesFile(ownRecordText([b.title, b.description]), p))));
    const paths: string[] = [];
    for (const p of missingPaths) {
      const parts = p.split("/");
      if (/^daebot\.md$/i.test(parts[parts.length - 1]) && slugs.size && (parts.length === 1 || (parts.length === 2 && slugs.has(parts[0].toLowerCase())))) { extra.push({ id: `bot:${p}`, title: p }); continue; }
      if (namesFile(ownRecords, p) || quotedFromTodo(p)) { extra.push({ id: `board:${p}`, title: p }); continue; }
      paths.push(p);
    }
    // Folder paths first: a bare file name ("index.html" beside "app/index.html") is then matched by the repo file already found.
    for (const p of [...paths].sort((a, b) => Number(b.includes("/")) - Number(a.includes("/"))).slice(0, 4)) {
      if (!p.includes("/") && extra.some((x) => x.id.startsWith("repo:") && x.title.toLowerCase().endsWith(`/${p.toLowerCase()}`))) continue;
      // Dec 15 2026 (Company K 16:00 ET, card 4e4ba28f): "tests.yml and claims-prebuild.yml" are GitHub workflow files, named without their folder.
      // Dec 16 2026 (EarthMind 08:00 ET, card d04b672d, 8.5/10 and held): "godseye-land.json" and "demo.html" are in the repo's app/ folder, which
      // the plan names on another line, and "overview.json" is a built file the repo's README describes. All three are the company's own.
      if (!p.includes("/") && (await this.repoHasIn(p, body, signal) || await this.readmeNames(p, signal))) { extra.push({ id: `repo:${p}`, title: p }); continue; }
      if (await this.repoHas(p, signal) || (/^[\w.-]+\.ya?ml$/i.test(p) && await this.repoHas(`.github/workflows/${p}`, signal))) extra.push({ id: `repo:${p}`, title: p });
    }
    return checkCitations(cited, [...docs, ...extra], filed);
  }

  /**
   * A full document id in one of the company bots' own MINDs (documents get with mind: <slug>, which the MIND client sends as X-MIND-Bot on
   * the company's own key). Read-only; at most BOT_DOC_LOOKUPS reads per cycle in total. Bots the deliverable names ("the content bot's
   * MIND") are read first (AC2 has 21 bots). Undefined when no bot MIND holds it.
   */
  private async botDocument(id: string, body: string, signal: AbortSignal): Promise<DocRef | undefined> {
    const text = body.toLowerCase();
    const named = (b: BotLite): number => Number(new RegExp(`(?<![\\w-])${String(b.slug ?? "").toLowerCase().replace(/[^a-z0-9-]/g, "")}(?![\\w-])`).test(text));
    for (const b of [...this.d.bots()].sort((x, y) => named(y) - named(x))) {
      const slug = String(b.slug ?? "").toLowerCase();
      if (!/^[a-z0-9-]{1,32}$/.test(slug) || slug === "main") continue;
      if (this.botDocReads >= BOT_DOC_LOOKUPS || signal.aborted) return undefined;
      this.botDocReads++;
      try {
        const j = await this.d.mind("documents", { action: "get", doc_id: id, mind: slug }, signal) as Record<string, unknown>;
        const d = (j?.document ?? j) as Record<string, unknown>;
        if (d && String(d.id ?? "").toLowerCase() === id) return { id, title: String(d.title ?? "") };
      } catch { /* not in this bot's MIND */ }
    }
    return undefined;
  }

  /** The main board's to-do ids past the first BOARD_LIMIT (lower case), at most 4 more pages. Read-only; [] when the read fails. */
  private olderBoardIds(signal: AbortSignal): Promise<string[]> {
    this.olderIndex ??= (async () => {
      const out: string[] = [];
      for (let page = 1; page <= 4; page++) {
        let rows: BoardItem[] = [];
        try {
          rows = listOf(await this.d.mind("todos", { action: "list", project_id: this.projectId, limit: BOARD_LIMIT, offset: page * BOARD_LIMIT }, signal), "todos", "items").map(toBoardItem).filter((x): x is BoardItem => !!x);
        } catch { break; }
        out.push(...rows.map((r) => r.id.toLowerCase()));
        if (rows.length < BOARD_LIMIT) break;
      }
      return out;
    })();
    return this.olderIndex;
  }

  /** A bare file name, looked up in the folders the deliverable itself names (`app/`), at most 3. Read-only. */
  private async repoHasIn(name: string, body: string, signal: AbortSignal): Promise<boolean> {
    const dirs = new Set<string>();
    for (const m of body.matchAll(/(?<![\w./:-])((?:[\w-]+\/){1,3})(?=[\s`'"),;*]|$)/gm)) dirs.add(m[1]);
    for (const d of [...dirs].slice(0, 3)) if (await this.repoHas(`${d}${name}`, signal)) return true;
    return false;
  }

  /** Whether the README of one of the company's own repos names the file (each README is read once per cycle). */
  private async readmeNames(name: string, signal: AbortSignal): Promise<boolean> {
    this.readmes ??= (async () => {
      const out: string[] = [];
      for (const r of (this.d.store.data.kpi?.repos ?? []).slice(0, 3)) { const t = await this.repoFile(`${r}/README.md`, signal); if (t) out.push(t); }
      return out;
    })();
    const word = new RegExp(`(?<![\\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "i");
    return (await this.readmes).some((t) => word.test(t));
  }

  /** Dec 12 2026: whether one of the company's own repos (store kpi.repos) has the file at `path` (an "owner/repo/" prefix is allowed). Read-only. */
  private async repoHas(path: string, signal: AbortSignal): Promise<boolean> {
    return (await this.repoFile(path, signal)) !== undefined;
  }

  /** The text of the file at `path` in the first of the company's own repos that has it. Read-only. */
  private async repoFile(path: string, signal: AbortSignal): Promise<string | undefined> {
    const repos = (this.d.store.data.kpi?.repos ?? []).filter((r) => /^[\w.-]+\/[\w.-]+$/.test(r)).slice(0, 3);
    const rest = this.d.mindRest;
    if (!repos.length || !rest) return undefined;
    this.ghServer ??= githubServer({ mindRest: rest } as never, signal).catch(() => undefined);
    const server = await this.ghServer;
    if (!server) return undefined;
    for (const full of repos) {
      const [owner, repo] = full.split("/");
      const rel = path.toLowerCase().startsWith(`${full.toLowerCase()}/`) ? path.slice(full.length + 1) : path.replace(/^\//, "");
      if (!rel || rel.includes("..")) continue;
      try {
        const t = toolText(await rest("POST", `/mcp/servers/${encodeURIComponent(server)}/tools/call`, { name: "get_file_contents", arguments: { owner, repo, path: rel } }, signal));
        const f = parseFileContents(t);
        if (f) return f.content;
      } catch { /* not in this repo */ }
    }
    return undefined;
  }

  /** The company's folder ids (the whole tree), read once per cycle. Empty when the read failed. */
  private folders(signal: AbortSignal): Promise<Set<string>> {
    this.folderIndex ??= (async () => {
      const out = new Set<string>();
      try {
        const walk = (x: unknown): void => {
          if (Array.isArray(x)) { x.forEach(walk); return; }
          if (!x || typeof x !== "object") return;
          const o = x as Record<string, unknown>;
          const id = String(o.id ?? o.folder_id ?? "").toLowerCase();
          if (/^[0-9a-f-]{36}$/.test(id)) out.add(id);
          for (const v of Object.values(o)) if (v && typeof v === "object") walk(v);
        };
        walk(await this.d.mind("folders", { action: "list" }, signal));
      } catch { /* no folders: ids stay missing */ }
      return out;
    })();
    return this.folderIndex;
  }

  /** Dec 11 2026: the KPI card's measured value and numeric target from the last snapshot (quality.ts gapAsCurrent). */
  private measuredValue(i: BoardItem): Measured | undefined {
    const key = i.auto.kpi?.replace(/^kpi:/, "");
    const v = key ? this.d.store.data.kpiLast?.values?.find((x) => x.key === key) : undefined;
    if (!v || typeof v.value !== "number" || v.ok !== false) return undefined;
    const t = /(\d[\d,]*(?:\.\d+)?)/.exec(v.target ?? "")?.[1];
    return t ? { value: v.value, target: Number(t.replace(/,/g, "")) } : undefined;
  }

  /** The measure step's numbers for a KPI item's grader: this cycle's snapshot and the line the item was planned from (quality.ts measuredSection). */
  private measuredFacts(i: BoardItem): string | undefined {
    if (!i.auto.kpi || !this.kpiText) return undefined;
    const planned = /^KPI: .+$/m.exec(i.description ?? "")?.[0];
    const doc = /^KPI snapshot: MIND document [\w-]+\.?$/m.exec(i.description ?? "")?.[0];
    return [`This cycle: ${this.kpiText}`, planned ? `When the item was planned: ${planned}${doc ? ` (${doc})` : ""}` : ""].filter(Boolean).join("\n");
  }

  /** Dec 13 2026: the owner decisions waiting on the board, for the grader of an "Owner decisions waiting" KPI card (quality.ts queueSection). */
  private decisionQueue(i: BoardItem): { items: QueueItem[]; total: number } | undefined {
    if (i.auto.kpi !== "kpi:decisions" || !this.lastBoard.length) return undefined;
    const w = decisionsWaiting(this.lastBoard);
    return { items: w.map((x) => ({ id: x.id, status: x.status, title: x.title })), total: w.length };
  }

  /** One grader turn (the CEO bot, its own thread per item). A reply without a verdict is retried once. */
  private async grade(i: BoardItem, body: string, flags: string[], signal: AbortSignal, attempt = 1, why: { error?: string; setAside?: number; graderError?: boolean; raw?: string } = {}, prev?: { grade: Grade; before: string }, pending: PendingStep[] = [], unconfirmed: string[] = []): Promise<Grade | undefined> {
    const ceo = findCeo(this.d.bots());
    if (!ceo) return undefined;
    // v6: the re-grade is anchored to the first grade (quality.ts regradeSection / anchorRegrade); the bar itself is unchanged.
    const citations = await this.citationCheck(i, body, signal);
    const prompt = gradePrompt({ company: this.d.company, title: i.title, done: doneFor(i), body, flags, pending, facts: this.measuredFacts(i), citations, queue: this.decisionQueue(i), unconfirmed, settled: this.company.settled, ...(prev ? { previous: { grade: prev.grade, changed: changedLines(prev.before, body) } } : {}) });
    // Dec 11 2026: whatever the grader wrote, a cited source the company MIND lacks is unverified and contradicting forecasts fail Consistent.
    const anchor = (g: Grade | undefined): Grade | undefined => {
      if (!g) return g;
      let out = g;
      if (prev) {
        const a = anchorRegrade(g, prev.grade, prev.before, body);
        if (a.setAside.length) why.setAside = a.setAside.length;
        out = a.grade;
      }
      return enforceGate(out, { body, citations, measured: this.measuredValue(i) });
    };
    const thread = threadFor(`grade ${attempt} ${i.title}`);
    const out = await this.timedTurn(ceo.id, thread, prompt, signal, this.d.gradeTimeoutMs ?? GRADE_TURN_MS);
    const g = anchor(out.ok ? parseGrade(out.finalText) : undefined);
    if (g || signal.aborted) { if (!out.ok) why.error = out.error ?? "the grader turn failed"; return g; }
    // No verdict: it answered without the grade block, ran past its turn limit, or the turn failed (Nov 30 cycles: graders still
    // checking claims at 9 minutes left items ungraded). One short retry without tools grades from the text, so the author gets
    // reasons to fix. Every turn starts fresh, so the retry carries the whole prompt.
    // v7.3: a reply that finished without the block gets a format reminder (restate THAT verdict as the block) instead of a regrade; a
    // timeout or failure gets the tool-less quick grade, with 12 minutes when a revision is being graded (REVISION_GRADE_RETRY_MS).
    const answered = (o: TurnOut) => o.ok && !!o.finalText.trim();
    const fmtThread = threadFor(`grade ${attempt} format ${i.title}`);   // marker before the title: a long title is cut at the end
    const again = answered(out)
      ? await this.timedTurn(ceo.id, fmtThread, formatReminderPrompt(prompt, out.finalText), signal, GRADE_FORMAT_MS)
      : await this.timedTurn(ceo.id, `${thread} retry`.slice(0, 60), quickGradePrompt(prompt), signal, gradeRetryMs(attempt));
    let g2 = anchor(again.ok ? parseGrade(again.finalText) : undefined);
    let last = answered(again) ? again.finalText : answered(out) ? out.finalText : "";
    // The quick grade answered but without the block: one format reminder for that reply too (at most one reminder per grade).
    if (!g2 && !signal.aborted && !answered(out) && answered(again)) {
      const fmt = await this.timedTurn(ceo.id, fmtThread, formatReminderPrompt(prompt, again.finalText), signal, GRADE_FORMAT_MS);
      g2 = anchor(fmt.ok ? parseGrade(fmt.finalText) : undefined);
      if (answered(fmt)) last = fmt.finalText;
    }
    // v7.5: still no verdict: the grader's own last reply is kept (recorded with the "ungraded" status), never thrown away.
    if (!g2 && last.trim()) why.raw = last.trim().slice(-4000);
    if (!g2) { why.error = again.ok ? "the grader answered without a grade block, even after a format reminder" : again.error ?? out.error ?? "the grader turn failed"; why.graderError = true; }
    return g2;
  }

  // ---------------------------------------------------------------- execution lane (v5)
  /** The KPI values of the last snapshot (key -> value): kept on every executed step so its outcome check can say what moved. */
  private kpiNow(): Record<string, number | null> | undefined {
    const v = this.d.store.data.kpiLast?.values;
    return v?.length ? Object.fromEntries(v.map((x) => [x.key, x.value])) : undefined;
  }

  /**
   * Runs each step through the lane classifier (execute.ts). "execute" and "queue" steps are carried out now and returned as records;
   * "approval" steps go to the owner's approval queue exactly like an APPROVAL NEEDED block. Bounded by EXEC_PER_CYCLE.
   */
  private async executeSteps(src: { id: string; title: string }, bot: BotLite, steps: ExecStep[], lane: "auto" | "approved", signal: AbortSignal): Promise<ExecRecord[]> {
    const out: ExecRecord[] = [];
    // v7.9 (Dec 8 2026, AC2): a reply that splits a routine (new routines + pause the old one) paused the old "Compliance check" while
    // its four replacements went to the approval queue, leaving no compliance coverage. A pause now runs AFTER every other step of the
    // reply, and only when each new routine the reply asked for was actually created; otherwise the old routine keeps running.
    const isPause = (st: ExecStep) => execKind(st.kind) === "routine_change" && enabledOf(st.enabled) === false;
    const wanted = steps.filter((st) => execKind(st.kind) === "routine").length;
    const ordered = wanted ? [...steps.filter((st) => !isPause(st)), ...steps.filter(isPause)] : steps;
    let made = 0;
    for (let st of ordered) {
      if (isPause(st) && made < wanted) {
        const held = `${AUTO_TAG} Held: "${cleanTitle(st.title)}" would pause routine "${String(st.routine ?? "").slice(0, 80)}", but ${wanted - made} of the ${wanted} new routine${wanted === 1 ? "" : "s"} meant to replace it ${wanted - made === 1 ? "was" : "were"} not created this cycle (sent for approval or over the cap). The old routine keeps running; pause it in the cycle after its replacements are live.`;
        this.report.pausesHeld = (this.report.pausesHeld ?? 0) + 1;
        await this.d.mind("todos", { action: "comment", todo_id: src.id, body: held.slice(0, 4000) }, signal).catch(() => undefined);
        // The rest of the change (a new prompt or schedule) still goes through; only the pause is held.
        if (!st.body.trim() && !st.schedule) continue;
        st = { ...st, enabled: undefined };
      }
      if (signal.aborted) break;
      const approvedStep = src.title.startsWith(APPROVAL_PREFIX);
      const v = executionLane(st, { ownRepos: this.d.store.data.kpi?.repos, company: this.d.company, approvedStep });
      if (v.lane === "approval") {
        // v7.10: a refused change to the company's own bot or repo is the owner's call on his own system. With no "to" the owner batch
        // gate bounced it ("no named recipient") into an endless Fix and re-queue (MIND Compliance check, 5 times Dec 18 to Jan 2).
        const k = execKind(st.kind);
        const ownTarget = k === "routine" || k === "routine_change" ? `routine "${String(st.routine ?? st.title).slice(0, 80)}" on the ${st.bot ?? bot.slug} bot` : k === "instructions" ? `the ${st.bot ?? bot.slug} bot's instructions` : k === "pr" && st.repo ? `a draft PR on ${st.repo}` : "";
        const to = st.to?.trim() || (ownTarget ? `owner (approves a change to ${ownTarget})` : "");
        const id = await queueApprovalTodo({ mind: this.d.mind, store: this.d.store, projectId: this.projectId, group: this.d.group, covered: this.coveredMap }, src, bot, { action: st.title, to, draft: st.body.slice(0, 3000), why: `The execution lane did not run this itself: ${v.why}.` }, this.report.key, signal).catch(() => undefined);
        if (id) { this.report.queuedForApproval.push(st.title); this.report.execToApproval = (this.report.execToApproval ?? 0) + 1; }
        continue;
      }
      if (this.execCount >= EXEC_PER_CYCLE) continue;
      const rec = await this.execOne(src, bot, st, v.kind!, lane, signal).catch(() => undefined);
      if (!rec) continue;
      if (rec.kind === "routine") made++;
      this.execCount++;
      out.push(rec);
      this.report.executed = [...(this.report.executed ?? []), { kind: rec.kind, title: rec.title, ref: rec.ref, lane, source: src.title.slice(0, 120) }];
    }
    return out;
  }

  /** v7: the company's routines as lines for a routine item's work prompt (undefined when the deployment has no routine access). */
  private routineList(): string | undefined {
    const R = this.d.routines;
    if (!R?.list) return undefined;
    const bots = this.d.bots();
    const name = new Map(bots.map((b) => [b.id, b.name]));
    try {
      const rows = R.list(bots.map((b) => b.id)).slice(0, 40).map((r) => `- ${r.id} | ${name.get(r.botId) ?? r.botId} | ${r.name} | ${r.expression ?? "trigger"} | ${r.enabled ? "on" : "off"}${r.locked ? " [locked]" : ""}`);
      return rows.length ? rows.join("\n") : undefined;
    } catch { return undefined; }
  }

  /** Carries out one step the lane cleared. Undefined when nothing was made (a duplicate, a cap, no access). */
  private async execOne(src: { id: string; title: string }, bot: BotLite, st: ExecStep, kind: ExecRecord["kind"], lane: "auto" | "approved", signal: AbortSignal): Promise<ExecRecord | undefined> {
    const title = cleanTitle(st.title);
    const base = { kind, title, at: new Date(this.d.now()).toISOString(), cycle: this.report.key, lane, outward: false, kpi: this.kpiNow() } as const;
    const from = `"${cleanTitle(src.title)}" (board to-do ${src.id})`;
    switch (kind) {
      case "doc": {
        const id = await this.saveDoc(title, `# ${title}\n\n${this.d.company} - knowledge update carried out by the company autopilot (execution lane) from ${from}, written by ${bot.name}, cycle ${this.report.key}.\n\n${st.body}`, ["autopilot", "executed", "knowledge-update", bot.slug], signal);
        return id ? { ...base, ref: id, result: `filed as MIND document ${id}` } : undefined;
      }
      case "todo": {
        const t = title.toLowerCase();
        if (this.todosAdded >= TODOS_PER_CYCLE || this.titles.has(t) || [...this.titles].some((x) => sameWork(x, title))) return undefined;
        const id = await this.createItem({ title, description: `${st.body}\n\nAdded by the execution lane from ${from}, cycle ${this.report.key}.`.slice(0, 4000), done: internalDone(title), role: bot.slug, value: 3, effort: 2, priority: "medium", outward: false }, signal, src.title.startsWith(APPROVAL_PREFIX) ? { fromApproval: src.id } : {});
        if (!id) return undefined;
        this.titles.add(t);
        this.todosAdded++;
        return { ...base, ref: id, result: `added to the board for ${bot.name} (to-do ${id})` };
      }
      case "routine": {
        const R = this.d.routines;
        if (!R || this.routinesAdded >= ROUTINES_PER_CYCLE || R.count(bot.id) >= ROUTINES_MAX) return undefined;
        const prompt = [
          `[Internal routine added by the ${this.d.company} company autopilot from ${from}.]`,
          st.body.slice(0, 3000),
          "Internal work only: never send, post, publish, email, message, buy, pay, sign or deploy. Anything outward goes in an APPROVAL NEEDED block for the owner.",
        ].join("\n\n");
        const id = R.add(bot.id, { name: `${LANE_ROUTINE_PREFIX}${title}`.slice(0, 80), prompt, expression: st.schedule! });
        this.routinesAdded++;
        return { ...base, ref: id, result: `routine ${id} on ${bot.name}, schedule ${st.schedule}` };
      }
      case "routine_change": {
        const R = this.d.routines;
        if (!R?.find || !R.update || !st.routine || this.routinesChanged.size >= ROUTINE_CHANGES_PER_CYCLE) return undefined;
        const r = R.find(st.routine, this.d.bots().map((b) => b.id));
        if (!r || r.locked || this.routinesChanged.has(r.id)) return undefined;
        const on = enabledOf(st.enabled);
        const patch: { prompt?: string; expression?: string; enabled?: boolean } = {};
        if (st.body.trim()) patch.prompt = [
          `[Internal routine; prompt changed by the ${this.d.company} company autopilot from ${from}, cycle ${this.report.key}.]`,
          st.body.slice(0, 3000),
          "Internal work only: never send, post, publish, email, message, buy, pay, sign or deploy. Anything outward goes in an APPROVAL NEEDED block for the owner.",
        ].join("\n\n");
        if (st.schedule && r.timed) patch.expression = st.schedule;
        if (on !== undefined) patch.enabled = on;
        if (!Object.keys(patch).length) return undefined;
        const before = { name: r.name, expression: r.expression, enabled: r.enabled, prompt: r.prompt.slice(0, 2000) };
        R.update(r.id, patch);
        this.routinesChanged.add(r.id);
        const bot2 = this.d.bots().find((b) => b.id === r.botId);
        const what = [patch.prompt ? "new prompt" : "", patch.expression ? `schedule ${r.expression ?? "?"} -> ${patch.expression}` : "", patch.enabled === false ? "paused" : patch.enabled === true ? "turned on" : ""].filter(Boolean).join(", ");
        return { ...base, ref: r.id, before, paused: patch.enabled === false || undefined, result: `changed routine "${r.name}" (${r.id}) on ${bot2?.name ?? "the bot"}: ${what}; the record keeps what it was` };
      }
      case "instructions": {
        // v7.3: append to one of the company's OWN bots' instructions (Dec 6 16:00 ET, a client: the client bot's bot_manage append_instructions was
        // refused on the autopilot's non-user turn, so the item was held). Guardrails like routine_change: at most 2 per cycle, one per
        // bot, the CEO and any autopilot or Heartbeat bot locked, and the record keeps the whole text it replaced.
        const I = this.d.instructions;
        if (!I || !st.bot || this.instructionsChanged.size >= INSTRUCTION_CHANGES_PER_CYCLE) return undefined;
        const want = st.bot.trim().replace(/^["'`@]|["'`]$/g, "").toLowerCase();
        const bots = this.d.bots();
        const t = bots.find((b) => b.id === st.bot!.trim() || b.slug.toLowerCase() === want || b.name.toLowerCase() === want);
        const ceo = findCeo(bots);
        if (!t || t.id === ceo?.id || LOCKED_BOT.test(`${t.slug} ${t.name}`) || this.instructionsChanged.has(t.id)) return undefined;
        const cur = I.get(t.id) ?? "";
        const add = `<!-- Added by the ${this.d.company} company autopilot from ${from}, cycle ${this.report.key}. -->\n${st.body.trim()}`;
        if (cur.includes(st.body.trim())) return undefined;
        I.set(t.id, `${cur.replace(/\s+$/, "")}${cur.trim() ? "\n\n" : ""}${add}\n`);
        this.instructionsChanged.add(t.id);
        return { ...base, ref: t.id, beforeInstructions: { bot: t.slug, text: cur.slice(0, 16_000) }, result: `appended ${st.body.trim().length} characters to ${t.name}'s instructions (DAEBOT.md); the record keeps what they were` };
      }
      case "pr": {
        const r = await this.openPr(st, src, bot, signal);
        if (r && "rejected" in r) {
          // v7.4: the file failed the checks: no branch, no commit, no PR. The board to-do goes back for revision with the reason.
          this.prRejected.set(src.id, [...(this.prRejected.get(src.id) ?? []), r.rejected]);
          this.report.prRejected = (this.report.prRejected ?? 0) + 1;
          await this.d.mind("todos", { action: "comment", todo_id: src.id, body: `${AUTO_TAG} Needs revision: the draft PR "${cleanTitle(st.title)}" to ${st.repo} was NOT opened. ${r.rejected}. Next attempt: a new file goes whole in a FILE block (<<<FILE ${st.path}>>> ... <<<END FILE>>>); an existing file is changed only by SEARCH/REPLACE hunks in an EDIT block (<<<EDIT ${st.path}>>> ... <<<END EDIT>>>) copied exactly from the default branch, keeping everything else.`.slice(0, 4000) }, signal).catch(() => undefined);
          return undefined;
        }
        return r?.url ? { ...base, ref: r.url, result: `draft PR ${r.url} (the autopilot never merges it)` } : undefined;
      }
      case "draft": {
        const id = await queueApprovalTodo({ mind: this.d.mind, store: this.d.store, projectId: this.projectId, group: this.d.group, covered: this.coveredMap }, src, bot, { action: st.title, to: st.to ?? "", draft: st.body.slice(0, 3000), why: "A draft the team prepared; queued for the owner by the execution lane. Nothing is sent until the owner approves it." }, this.report.key, signal);
        if (!id) return undefined;
        this.report.queuedForApproval.push(st.title);
        return { ...base, ref: id, result: `queued for the owner's approval (to-do ${id}); nothing was sent` };
      }
    }
    return undefined;
  }

  /**
   * A draft PR to one of the company's own repos (the lane checked the repo), through the company's MIND GitHub connection. Never merged.
   * v7.4: branches from the repo's real default branch, reads the file it replaces there, and commits only a file that passes
   * validatePrFile (otherwise { rejected: why } and nothing is written to GitHub).
   */
  private async openPr(st: ExecStep, src: { id: string; title: string }, bot: BotLite, signal: AbortSignal): Promise<{ url?: string } | { rejected: string } | undefined> {
    const rest = this.d.mindRest;
    if (!rest || !st.repo || !st.path) return undefined;
    const server = await githubServer({ mindRest: rest } as never, signal).catch(() => undefined);
    if (!server) return undefined;
    const call = async (name: string, args: Record<string, unknown>) => {
      if (!PR_WRITE_TOOLS.has(name) && !PR_READ_TOOLS.has(name)) throw new Error(`refused: ${name}`);
      return toolText(await rest("POST", `/mcp/servers/${encodeURIComponent(server)}/tools/call`, { name, arguments: args }, signal));
    };
    const [owner, repo] = st.repo.split("/");
    // the repo's default branch (Dec 7: hook-and-half's is not main, so the edit was made against a main without the file)
    let base = "";
    try { base = /"default_branch"\s*:\s*"([^"]+)"/.exec(await call("search_repositories", { query: `repo:${owner}/${repo}`, perPage: 1 }))?.[1] ?? ""; } catch { base = ""; }
    // the file it replaces on that branch: its WHOLE text for the checks (Jan 1 2027: asked past the gateway's 20,000-character default,
    // and `truncated` says when even that was not all of it), its sha for the update
    let before: { sha?: string; content: string } | undefined;
    let truncated = false;
    const readOn = async (ref: string): Promise<"ok" | "new" | "error"> => {
      try {
        const raw = await rest("POST", `/mcp/servers/${encodeURIComponent(server)}/tools/call`, { name: "get_file_contents", arguments: { owner, repo, path: st.path, ref }, max_text: PR_READ_MAX_TEXT }, signal);
        const t = toolText(raw);
        before = parseFileContents(t);
        truncated = !!(raw as { truncated?: unknown } | null)?.truncated;
        return before ? "ok" : isNotFound(t) ? "new" : "error";
      } catch (e) { return isNotFound(String((e as Error)?.message ?? e)) ? "new" : "error"; }
    };
    if (!base) {
      for (const b of ["main", "master"]) { const r = await readOn(b); if (r !== "error") { base = b; break; } }
      if (!base) return undefined;
    } else if (await readOn(base) === "error") return undefined;   // cannot see the file it would replace: nothing is written
    // Jan 1 2027: an existing file is changed by the worker's EDIT hunks, applied here to the whole base file
    let content = prContent(st);
    if (st.edits !== undefined) {
      if (!before) return { rejected: `${st.path} does not exist on ${base}: a new file goes whole in a FILE block, not an EDIT block` };
      if (truncated) return { rejected: `${st.path} on ${base} is longer than the autopilot could read, so the edit cannot be applied to the whole file: nothing is committed` };
      const hunks = parseHunks(st.edits);
      if (!hunks) return { rejected: `the EDIT block for ${st.path} is malformed: each change is <<<<<<< SEARCH, the exact existing lines, =======, the new lines, >>>>>>> REPLACE` };
      const applied = applyHunks(st.path, before.content, hunks);
      if (!applied.ok) return { rejected: applied.why };
      content = applied.content;
    }
    const v = validatePrFile({ path: st.path, content, base: before?.content, baseTruncated: !!before && truncated, task: `${st.title} ${src.title}`, wholeFile: st.edits === undefined });
    if (!v.ok) return { rejected: v.why };
    if (before && before.content === content) return { rejected: `${st.path} is unchanged from ${base}: there is nothing to commit` };
    const branch = `autopilot/${normTitle(st.title).split(" ").slice(0, 5).join("-")}-${this.report.key.slice(6).replace(/[^0-9]/g, "")}`.slice(0, 80);
    try { await call("create_branch", { owner, repo, branch, from_branch: base }); } catch { return undefined; }
    await call("create_or_update_file", { owner, repo, path: st.path, content, message: `${cleanTitle(st.title)} (company autopilot)`, branch, ...(before?.sha ? { sha: before.sha } : {}) });
    const desc = st.content !== undefined && st.body.trim() || st.edits !== undefined && st.body.trim() ? `${st.body.trim().slice(0, 3000)}\n\n` : "";
    const t = await call("create_pull_request", { owner, repo, title: cleanTitle(st.title), head: branch, base, draft: true, body: `${desc}Draft opened by the ${this.d.company} company autopilot (execution lane) from ${src.title} (board to-do ${src.id}), written by ${bot.name}, cycle ${this.report.key}. Review before merging; the autopilot never merges.` });
    const url = /https:\/\/github\.com\/[^\s"]+\/pull\/\d+/.exec(t)?.[0];
    // Jan 1 2027: the repo's own build (the Vercel preview) must not fail. A red build closes the PR again and the item goes back.
    const num = /\/pull\/(\d+)/.exec(url ?? "")?.[1];
    if (url && num) {
      const b = await this.awaitBuild(server, owner, repo, Number(num), signal);
      if (b.state === "failure") {
        const log = await this.buildLog(server, owner, repo, base, b.url, signal);
        const closed = await this.closePr(server, owner, repo, Number(num), signal);
        this.logPr(`draft PR ${url} ${closed ? "CLOSED" : "left open (the close failed; the day-later review closes it and never merges a red build)"}: ${b.why}`);
        // a PR that could not be closed stays on the record, so the day-later review (which never merges a red build) closes it
        if (closed) return { rejected: `the draft PR ${url} was opened and closed again because the repo's build failed (${b.why})${log}` };
      }
      if (b.state !== "success") this.logPr(`draft PR ${url}: build ${b.state} after the wait (${b.why}); the day-later review merges only a green build`);
    }
    return { url };
  }

  /** Reads a new draft PR's build status until it settles (success or failure) or the wait runs out. Read-only. */
  private async awaitBuild(server: string, owner: string, repo: string, pullNumber: number, signal: AbortSignal): Promise<{ state: BuildState; why: string; url?: string }> {
    const rest = this.d.mindRest!;
    const sleep = this.d.sleep ?? ((ms: number, sig?: AbortSignal) => new Promise<void>((res) => { const t = setTimeout(res, ms); sig?.addEventListener("abort", () => { clearTimeout(t); res(); }, { once: true }); }));
    let last: { state: BuildState; why: string; url?: string } = { state: "unknown", why: "the build status was not read" };
    for (let i = 0; i < PR_BUILD_POLLS && !signal.aborted; i++) {
      await sleep(PR_BUILD_POLL_MS, signal);
      try { last = buildStateOf(toolText(await rest("POST", `/mcp/servers/${encodeURIComponent(server)}/tools/call`, { name: "pull_request_read", arguments: { owner, repo, pullNumber, method: "get_status" } }, signal))); }
      catch { return { state: "unknown", why: "the build status could not be read" }; }   // the day-later review reads it again
      if (last.state === "success" || last.state === "failure") return last;
      if (last.state === "none" && i + 1 >= PR_BUILD_NONE_AFTER) return last;
    }
    return last;
  }

  /**
   * Jan 1 2027 (wick-and-edge #19, #20): WHY a build failed, for the writer. The Vercel build log's first error lines (a team read token,
   * else the company's MIND Vercel connection), else the repo's own pre-build checks. "" when none of them can be read. Read-only.
   */
  private async buildLog(server: string, owner: string, repo: string, base: string, targetUrl: string | undefined, signal: AbortSignal): Promise<string> {
    const rest = this.d.mindRest;
    const dep = vercelDeployment(targetUrl);
    if (dep) {
      const token = (this.d.vercelToken ?? ((t: string) => vercelTokenFor(t)))(dep.team);
      if (token) {
        const lines = await vercelLogLines(this.d.fetchImpl ?? fetch, dep, token, signal).catch(() => undefined);
        if (lines?.length) return buildLogNote(lines, `Vercel deployment ${dep.id}`);
      }
      if (rest) {
        try {
          const j = await rest("GET", "/mcp/servers", undefined, signal) as Record<string, unknown>;
          const list = (Array.isArray(j?.servers) ? j.servers : []) as Record<string, unknown>[];
          const v = list.find((s) => s.enabled !== false && (s.integration === "vercel" || s.name === "vercel"));
          if (v) {
            const t = toolText(await rest("POST", `/mcp/servers/${encodeURIComponent(String(v.id))}/tools/call`, { name: "get_deployment_build_logs", arguments: { idOrUrl: dep.id, teamId: dep.team, limit: 500 } }, signal));
            const lines = buildErrorLines(t, BUILD_LOG_LINES);
            if (lines.length) return buildLogNote(lines, `Vercel deployment ${dep.id}`);
          }
        } catch { /* no Vercel connection or no access: the repo's own checks */ }
      }
    }
    if (!rest || !base) return "";
    try {
      const raw = toolText(await rest("POST", `/mcp/servers/${encodeURIComponent(server)}/tools/call`, { name: "get_file_contents", arguments: { owner, repo, path: "package.json", ref: base } }, signal));
      return guardNote(prebuildOf(parseFileContents(raw)?.content ?? ""), base);
    } catch { return ""; }
  }

  /** Closes a draft PR the loop itself just opened (its build failed). True when GitHub took it. */
  private async closePr(server: string, owner: string, repo: string, pullNumber: number, signal: AbortSignal): Promise<boolean> {
    if (!PR_BUILD_TOOLS.has("update_pull_request")) return false;
    try { toolText(await this.d.mindRest!("POST", `/mcp/servers/${encodeURIComponent(server)}/tools/call`, { name: "update_pull_request", arguments: { owner, repo, pullNumber, state: "closed" } }, signal)); return true; }
    catch { return false; }
  }

  /** One log line per draft PR review, on the service log and in the cycle report. */
  private logPr(msg: string): void {
    const text = `[autopilot ${this.d.company}] ${msg}`;
    (this.report.prReviews ??= []).push(msg.slice(0, 300));
    console.log(text);
  }

  /**
   * v9: the review of a draft PR the loop opened, once it is a day old. A low-risk one (prAutoMergeCheck: one content file the loop alone
   * wrote, small, nothing that runs code or touches secrets or translated text, merges cleanly) is marked ready and squash-merged at the head
   * the loop checked. Anything else, or a merge GitHub refuses, becomes ONE owner to-do to review and merge or close it. Undefined: not
   * decided this cycle (GitHub unreachable, mergeability not computed yet); the next cycle tries again.
   */
  private async reviewDraftPr(r: ExecRecord, item: BoardItem, signal: AbortSignal): Promise<ExecRecord["review"] | undefined> {
    const m = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(r.ref ?? "");
    const rest = this.d.mindRest;
    if (!m || !rest) return undefined;
    const [, owner, repo, num] = m;
    const server = await githubServer({ mindRest: rest } as never, signal).catch(() => undefined);
    if (!server) return undefined;
    const call = async (name: string, args: Record<string, unknown>) => {
      if (!PR_REVIEW_TOOLS.has(name)) throw new Error(`refused: ${name}`);
      return toolText(await rest("POST", `/mcp/servers/${encodeURIComponent(server)}/tools/call`, { name, arguments: { owner, repo, pullNumber: Number(num), ...args } }, signal));
    };
    const json = (t: string): any => { try { return JSON.parse(t); } catch { return undefined; } };
    const pr = json(await call("pull_request_read", { method: "get" }));
    if (!pr || typeof pr !== "object" || !pr.head?.sha) return undefined;
    if (pr.merged || pr.state !== "open") return undefined;   // settled since the state read: the outcome check picks it up next cycle
    const files = json(await call("pull_request_read", { method: "get_files" }));
    const reviews = json(await call("pull_request_read", { method: "get_reviews" }));
    const comments = json(await call("pull_request_read", { method: "get_comments" }));
    if (!Array.isArray(files) || !Array.isArray(reviews) || !Array.isArray(comments)) return undefined;
    const at = new Date(this.d.now()).toISOString();
    const automerge = !/^(0|off|false|no)$/i.test(String(process.env.AUTOPILOT_PR_AUTOMERGE ?? "").trim());
    const check = prAutoMergeCheck({ repo: `${owner}/${repo}`, state: String(pr.state), draft: !!pr.draft, merged: !!pr.merged, mergeableState: String(pr.mergeable_state ?? ""),
      commits: Number(pr.commits ?? 0), feedback: reviews.length + comments.length,
      files: files.map((x: any) => ({ filename: String(x.filename ?? ""), status: String(x.status ?? ""), additions: Number(x.additions ?? 0), deletions: Number(x.deletions ?? 0), patch: typeof x.patch === "string" ? x.patch : undefined })) });
    if (check.verdict === "wait") { this.logPr(`draft PR ${r.ref}: not decided yet, ${check.why.join("; ")}`); return undefined; }
    // Jan 1 2027: never merge a red or unfinished build (wick-and-edge #18's Vercel build failed). A failed build closes the PR and the
    // board item goes back for revision; a build still running (or unreadable) waits for the next cycle; no build check at all is fine.
    const build = buildStateOf(await call("pull_request_read", { method: "get_status" }).catch(() => ""));
    let buildBlock = "";
    if (build.state === "failure") {
      const log = await this.buildLog(server, owner, repo, String(pr.base?.ref ?? ""), build.url, signal).catch(() => "");
      let closed = false;
      try { await call("update_pull_request", { state: "closed" }); closed = true; } catch { closed = false; }
      const note = `the repo's build failed (${build.why}); ${closed ? "the loop closed the PR" : "the close failed, close it"}`;
      this.logPr(`draft PR ${r.ref} ${closed ? "CLOSED" : "NOT merged"}: ${note}`);
      await this.d.mind("todos", { action: "comment", todo_id: item.id, body: `${AUTO_TAG} Needs revision: draft PR ${r.ref} was not merged because ${note}${log}\nRedo the change so the build passes (change only what the task needs, as EDIT hunks for an existing file).`.slice(0, 4000) }, signal).catch(() => undefined);
      // the board item's spec is written once, by checkOutcomes (a write here would be overwritten by its stale copy)
      if (log) this.reviewRevision.set(item.id, `draft PR ${r.ref} failed its build${log}`.slice(0, 1500));
      if (closed) return { at: new Date(this.d.now()).toISOString(), verdict: "closed", why: `Not merged: ${note}.` };
      buildBlock = note;
    } else if (build.state === "pending" || build.state === "unknown") { this.logPr(`draft PR ${r.ref}: not decided yet, ${build.why}`); return undefined; }
    let why = buildBlock ? [buildBlock] : check.verdict === "owner" ? check.why : automerge ? [] : ["AUTOPILOT_PR_AUTOMERGE is off"];
    const bots = this.d.bots();
    const ceo = findCeo(bots) ?? bots[0];
    let reviewNote = "";
    if (!why.length) {
      // The content review: the company's CEO bot reads the diff and must answer MERGE (mobile layout, unconfirmed claims, filler copy).
      const f0 = files[0] ?? {};
      const out = ceo ? await this.timedTurn(ceo.id, PR_REVIEW_THREAD, prReviewPrompt(this.d.company, { url: r.ref!, title: String(pr.title ?? ""), body: String(pr.body ?? ""), file: String(f0.filename ?? ""), patch: String(f0.patch ?? "") }), signal, PR_REVIEW_TURN_MS).catch(() => undefined) : undefined;
      if (!out?.ok) why = [`the ${ceo?.name ?? "CEO"} review did not answer${out?.error ? ` (${prLine(out.error, 120)})` : ""}`];
      else {
        const v = parsePrReview(out.finalText);
        if (!v.merge) why = [`${ceo!.name} held it in review: ${v.why}`];
        else reviewNote = `; ${ceo!.name} review: MERGE${v.why ? `, ${v.why}` : ""}`;
      }
    }
    if (!why.length) {
      try {
        if (pr.draft) await call("update_pull_request", { draft: false });
        await call("merge_pull_request", { merge_method: "squash", expectedHeadSha: pr.head.sha, commit_title: `${prLine(pr.title, 200)} (#${num})` });
        const after = await this.prState(r.ref!, signal).catch(() => null);
        if (after?.state === "merged") {
          const note = `low risk (1 ${files[0]?.filename ?? "file"} change, ${Number(files[0]?.additions ?? 0) + Number(files[0]?.deletions ?? 0)} lines, only the loop's own commit, no review comments, merges cleanly${reviewNote}): marked ready and squash-merged at ${String(pr.head.sha).slice(0, 7)}`;
          this.logPr(`draft PR ${r.ref} MERGED: ${note}`);
          this.report.prAutoMerged = (this.report.prAutoMerged ?? 0) + 1;
          return { at, verdict: "merged", why: note };
        }
        why = ["GitHub did not merge it (the merge call returned without a merge)"];
      } catch (e) {
        why = [`the merge was refused: ${prLine(String((e as Error)?.message ?? e), 200)}`];
      }
    }
    if (!ceo) return undefined;
    const ask: Approval = { action: `Review and merge or close draft PR #${num} in ${repo}`, to: "", draft: "",
      why: `The ${this.d.company} autopilot opened ${r.ref} ("${prLine(pr.title, 160)}") a day ago from "${prLine(item.title, 160)}". The loop did not merge it: ${why.join("; ")}. Look at the diff, then merge it (and deploy if the site needs it) or close it with a one-line reason.` };
    const id = await queueApprovalTodo({ mind: this.d.mind, store: this.d.store, projectId: this.projectId, group: this.d.group, covered: this.coveredMap }, { id: item.id, title: item.title }, ceo, ask, this.report.key, signal).catch(() => undefined);
    this.logPr(`draft PR ${r.ref} -> owner review${id ? ` (to-do ${id})` : ""}: ${why.join("; ")}`);
    this.report.prOwnerReview = (this.report.prOwnerReview ?? 0) + 1;
    return { at, verdict: "owner", why: `Not merged by the loop: ${why.join("; ")}.${id ? ` Owner review to-do ${id}.` : ""}`, ...(id ? { ref: id } : {}) };
  }

  /** The draft PR's state, read-only. */
  private async prState(url: string, signal: AbortSignal): Promise<{ state: "open" | "merged" | "closed" } | null> {
    const m = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(url);
    if (!m || !this.d.mindRest) return null;
    const rest = this.d.mindRest;
    const d = { mindRest: rest } as never;
    const server = await githubServer(d, signal);
    if (!server) return null;
    const num = Number(m[3]);
    // Jan 2 2027: read this PR by its number (read-only "get"); the search is only a fallback, and only the hit with this number counts.
    try {
      const got = prStateOf(toolText(await rest("POST", `/mcp/servers/${encodeURIComponent(server)}/tools/call`, { name: "pull_request_read", arguments: { owner: m[1], repo: m[2], pullNumber: num, method: "get" } }, signal)), num);
      if (got) return got;
    } catch { /* fall back to the search */ }
    return prStateOf(await ghRead(d, server, "search_pull_requests", { query: `repo:${m[1]}/${m[2]} is:pr ${m[3]}`, perPage: 5 }, signal), num);
  }

  /**
   * After the hand-back of an approved step: the bot's EXECUTE steps run through the lane (marked owner-approved when the owner decided),
   * and one "prepared" record logs what the hand-back itself produced. An outward step is prepared, never sent by the loop: the kernel
   * holds any send for the owner's own "send it" in that thread.
   */
  private async afterHandback(src: { id: string; title: string }, action: string, to: string | undefined, bot: BotLite, out: TurnOut | undefined, by: "owner" | "ceo", signal: AbortSignal, retry = false): Promise<ExecRecord[]> {
    const lane = by === "owner" ? "approved" : "auto";
    const recs: ExecRecord[] = [];
    // v6: a reply with nothing in it ("ok", "noted", an empty trailer) carried nothing out: it is a failed hand-back, not a prepared one.
    const empty = !!out?.ok && emptyHandback(out.finalText);
    if (!out?.ok || empty) {
      // Nothing was carried out: a failed record, never counted as executed; the next cycle retries it (once).
      const err = empty ? `the reply was empty ("${out!.finalText.replace(/\s+/g, " ").trim().slice(0, 40)}"): the bot may not have carried anything out` : (out?.error ?? "no reply").slice(0, 120);
      const result = `the hand-back turn failed (${err}); ${retry ? "the retry failed too, it is not retried again" : "the next cycle retries it once"}; the thread "${threadFor(action)}" has the step`;
      recs.push({ kind: "prepared", title: cleanTitle(action), ref: threadFor(action), at: new Date(this.d.now()).toISOString(), cycle: this.report.key, lane, outward: false, result, failed: true,
        outcome: { status: "failed", note: result, at: new Date(this.d.now()).toISOString(), final: true } });
      this.report.handbackFailed = (this.report.handbackFailed ?? 0) + 1;
      // The card says so (a failed hand-back used to leave no trace on the board). The retry's own failure is written by retryHandbacks.
      if (!retry) await this.d.mind("todos", { action: "comment", todo_id: src.id, body: `${AUTO_TAG} Hand-back to ${bot.name} failed: ${err}. Step: ${action.slice(0, 200)}. Will retry next cycle.` }, signal).catch(() => undefined);
      return recs;
    }
    recs.push(...await this.executeSteps(src, bot, parseExecute(out.finalText), lane, signal));
    const outward = by === "owner" && classifyApproval({ action, to }) === "owner";
    const res = parseResult(out.finalText);
    const result = `${bot.name} prepared it: ${(res?.summary || out.finalText.replace(/\s+/g, " ")).slice(0, 240)}${outward ? `. Any send waits on the owner's own "send it" in the thread "${threadFor(action)}"; the loop sent nothing.` : ""}`;
    recs.push({ kind: "prepared", title: cleanTitle(action), ref: threadFor(action), at: new Date(this.d.now()).toISOString(), cycle: this.report.key, lane, outward, result, kpi: this.kpiNow() });
    this.report.executed = [...(this.report.executed ?? []), { kind: "prepared", title: cleanTitle(action), ref: threadFor(action), lane, source: src.title.slice(0, 120) }];
    return recs;
  }

  /**
   * v6.1: a board work item that is really an owner decision ("Review and approve ...", "Approve or reject ...", "Accept ...") becomes an
   * approval for the owner: a bot cannot decide it, so delegating it only produced a held 5.5/10 draft and cost a delegation slot.
   * Same to-do, retitled and re-specced (its history stays). At most OWNER_ASK_PER_CYCLE per cycle.
   */
  private async convertOwnerAsks(board: BoardItem[], signal: AbortSignal): Promise<boolean> {
    let n = 0;
    for (const i of board) {
      if (n >= OWNER_ASK_PER_CYCLE || signal.aborted) break;
      if (i.status === "done" || i.auto.human || i.auto.kind !== "work" || !isOwnerAskItem(i)) continue;
      const key = approvalKey({ action: i.title, to: "", draft: "", why: "" }, i.id);
      // Dec 16 2026: the ask itself, not the card around it, and addressed to the owner (with no recipient the batch gate sent it back)
      const c = carriedAsk(i.description);
      const to = c.to || "Owner", why = c.why || OWNER_ASK_WHY;
      const description = [`To: ${to}`, `Why: ${why}`, c.draft ? `Draft:\n${c.draft}` : ""].filter(Boolean).join("\n").slice(0, 5000);
      const spec: AutoSpec = { kind: "approval", action: i.title, to, draft: c.draft.slice(0, 3000), why,
        source: i.id, bot: i.auto.bot ?? i.auto.role, key, cycle: this.report.key, ownerAskOf: i.id };
      await this.d.mind("todos", { action: "update", todo_id: i.id, title: cleanTitle(`${APPROVAL_PREFIX}${i.title}`).slice(0, 140), description, status: "blocked", spec: { ...i.spec, autopilot: spec } }, signal);
      await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} This is a decision for the owner (approve, reject, accept), not work a bot can do: moved from the team's work to the owner's approval queue (cycle ${this.report.key}). Approve: mark this to-do done. Reject: comment "reject".` }, signal).catch(() => undefined);
      this.d.store.noteApproval(key, i.id);
      this.report.queuedForApproval.push(i.title);
      this.report.ownerAsksConverted = (this.report.ownerAsksConverted ?? 0) + 1;
      n++;
    }
    return n > 0;
  }

  /**
   * Retry failed hand-backs: an approved step (owner or CEO) whose hand-back turn failed on an earlier cycle (a failed "prepared"
   * record, not yet retried, no later success for the same step) is handed back again, at most HANDBACK_RETRIES times and
   * HANDBACK_MAX per cycle, side by side. Same rules as the first hand-back: outward steps are only prepared, never sent.
   */
  private async retryHandbacks(board: BoardItem[], bots: BotLite[], signal: AbortSignal): Promise<boolean> {
    const jobs: (() => Promise<void>)[] = [];
    const giveUps: { a: BoardItem; action: string; bot: BotLite; by: "owner" | "ceo"; why: string }[] = [];
    const touched = new Set<string>();
    for (const a of board) {
      if (!isApproval(a) || a.auto.decided !== "approved" || !Array.isArray(a.auto.executed)) continue;
      const ex = a.auto.executed;
      for (let n = ex.length - 1; n >= 0; n--) {
        const r = ex[n];
        if (jobs.length >= HANDBACK_MAX) break;
        if (!isFailedRecord(r) || r.retried || r.givenUp || r.cycle === this.report.key || this.d.now() - Date.parse(r.at) > OUTCOME_WINDOW_MS) continue;
        const same = ex.filter((x) => x.kind === "prepared" && x.title === r.title);
        if (same.slice(same.indexOf(r) + 1).length) continue;   // a later record exists
        const kid = a.auto.children?.find((k) => cleanTitle(k.action) === r.title);
        if (a.auto.packet && !kid) continue;
        const action = kid?.action ?? a.auto.action ?? a.title.replace(APPROVAL_PREFIX, "");
        const by: "owner" | "ceo" = a.auto.decidedBy ?? (r.lane === "approved" ? "owner" : "ceo");
        const bot = bots.find((b) => b.slug === (kid?.bot ?? a.auto.bot)) ?? findCeo(bots);
        if (!bot) continue;
        if (same.filter(isFailedRecord).length > HANDBACK_RETRIES) {
          // Retries used up before v6 (Dec 3: AstraHQ, EarthMind): no more turns, but it is given up visibly, once.
          if (same.some((x) => x.givenUp)) continue;
          r.givenUp = true;
          touched.add(a.id);
          giveUps.push({ a, action, bot, by, why: r.result ?? "" });
          continue;
        }
        r.retried = true;
        touched.add(a.id);
        jobs.push(async () => {
          const out = await this.timedTurn(bot.id, threadFor(action), this.handBackText(action, kid?.to ?? a.auto.to, kid?.draft ?? a.auto.draft, by), signal, HANDBACK_MS).catch(() => undefined);
          const recs = await this.afterHandback({ id: a.id, title: a.title }, action, kid?.to ?? a.auto.to, bot, out, by, signal, true).catch(() => [] as ExecRecord[]);
          const failed = recs.find(isFailedRecord);
          if (failed) failed.givenUp = true;
          a.auto.executed = [...(a.auto.executed ?? []), ...recs];
          this.report.handbackRetried = (this.report.handbackRetried ?? 0) + 1;
          if (failed) giveUps.push({ a, action, bot, by, why: failed.result ?? "" });
        });
      }
    }
    if (!jobs.length && !giveUps.length) return false;
    await Promise.allSettled(jobs.map((j) => j()));
    const blocked = new Set<string>();
    const titles = board.filter((i) => !isApproval(i)).map((i) => i.title);
    for (const g of giveUps) await this.giveUpHandback(g, titles, blocked, signal).catch(() => undefined);
    for (const a of board) {
      if (!touched.has(a.id)) continue;
      await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: { ...a.auto } }, ...(blocked.has(a.id) ? { status: "blocked" } : {}) }, signal).catch(() => undefined);
    }
    return true;
  }

  /**
   * v6: the retry of a hand-back failed too. It is never retried again (HANDBACK_RETRIES), and it no longer disappears silently:
   * - the owner approved it: the approval card goes back to blocked with "manual fix needed" (the owner's step was not prepared)
   * - the CEO approved it in policy (internal work): it becomes an ordinary board item for the bot, so the normal delegation (full
   *   work-turn limit, quality gate) carries it out; the approval card says where it went
   */
  private async giveUpHandback(g: { a: BoardItem; action: string; bot: BotLite; by: "owner" | "ceo"; why: string }, titles: string[], blocked: Set<string>, signal: AbortSignal): Promise<void> {
    this.report.handbackGivenUp = (this.report.handbackGivenUp ?? 0) + 1;
    const tries = HANDBACK_RETRIES + 1;
    if (g.by === "owner") {
      blocked.add(g.a.id);
      await this.d.mind("todos", { action: "comment", todo_id: g.a.id, body: `${AUTO_TAG} Hand-back to ${g.bot.name} failed ${tries} times: manual fix needed. Step: ${g.action.slice(0, 200)}. Last error: ${g.why.slice(0, 300)}. Nothing was sent. Open the thread "${threadFor(g.action)}" or ask ${g.bot.name} directly.` }, signal);
      return;
    }
    let where = "";
    if (titles.some((x) => sameWork(x, g.action))) where = "the same work is already on the board";
    else {
      const id = await this.createItem({ title: g.action, description: `The CEO approved this as the working direction (approval to-do ${g.a.id}). The hand-back to ${g.bot.name} failed ${tries} times (${g.why.slice(0, 200)}), so it is carried out as ordinary board work instead.`, done: internalDone(g.action), role: g.bot.slug, value: 3, effort: 2, priority: "medium", outward: false }, signal, { fromApproval: g.a.id });
      titles.push(g.action);
      where = id ? `moved to the board as ordinary work for ${g.bot.name} (to-do ${id})` : "could not be put on the board: manual fix needed";
      if (!id) blocked.add(g.a.id);
    }
    await this.d.mind("todos", { action: "comment", todo_id: g.a.id, body: `${AUTO_TAG} Hand-back to ${g.bot.name} failed ${tries} times; not retried again. Step: ${g.action.slice(0, 200)}: ${where}.` }, signal);
  }

  /**
   * Close the loop: every step an earlier cycle executed (spec.autopilot.executed, not final, at most a week old) gets its outcome
   * checked (to-do done, PR merged, routine ran, document cited by later work, draft decided, KPIs that moved) and written back to the
   * item it came from, as the record's outcome plus one comment when something changed. Returns true when it wrote anything.
   */
  private async checkOutcomes(board: BoardItem[], signal: AbortSignal): Promise<boolean> {
    const now = this.d.now();
    const kpi = this.kpiNow();
    const fb: OutcomeFacts["board"] = board.map((i) => ({ id: i.id, title: i.title, status: i.status, description: i.description, last: i.auto.last, createdAt: i.createdAt,
      decided: i.auto.decided ?? (isApproval(i) && i.status === "done" && !i.auto.dismissed ? "approved" : undefined) }));
    let n = 0, wrote = false;
    for (const i of board) {
      const ex = i.auto.executed;
      if (!Array.isArray(ex) || !ex.length) continue;
      const next: ExecRecord[] = [];
      const notes: string[] = [];
      let dirty = false;
      for (const r of ex) {
        // v9: a draft PR whose outcome went final as "open" before it was ever reviewed (records from before v9) still gets its review.
        // Jan 2 2027: so does one that went final as "merged" from the old free-text search (earthmind #35): it is read again by number, once.
        const recheck = r.kind === "pr" && !r.review && !r.prVerified && r.outcome?.status === "merged";
        const unreviewed = r.kind === "pr" && !r.review && (r.outcome?.status === "open" || recheck);
        if (n >= OUTCOME_PER_CYCLE || signal.aborted || (r.outcome?.final && !unreviewed) || isFailedRecord(r) || r.cycle === this.report.key || now - Date.parse(r.at) > OUTCOME_WINDOW_MS + 86_400_000) { next.push(r); continue; }
        const f: OutcomeFacts = { board: fb, now, kpi };
        if (r.kind === "doc" && r.ref) f.docExists = (await this.docText(r.ref, signal)) ? true : undefined;
        if ((r.kind === "routine" || r.kind === "routine_change") && r.ref) f.routine = this.d.routines ? this.d.routines.status(r.ref, Date.parse(r.at)) : undefined;
        if (r.kind === "pr" && r.ref) f.pr = await this.prState(r.ref, signal).catch(() => null);
        if (r.kind === "pr" && r.ref && f.pr?.state === "open" && !r.review && now - Date.parse(r.at) >= PR_REVIEW_AFTER_MS) {
          const rv = await this.reviewDraftPr(r, i, signal).catch((e) => { this.logPr(`draft PR ${r.ref}: review failed (${String((e as Error)?.message ?? e).slice(0, 160)}); next cycle tries again`); return undefined; });
          if (rv) {
            r.review = rv;
            if (rv.verdict === "merged") f.pr = { state: "merged" };
            notes.push(`- pr "${r.title}" (${r.ref}): ${rv.verdict === "merged" ? "MERGED by the loop after review" : "handed to the owner to review"}. ${rv.why}`);
          }
        }
        const o = outcomeOf(r, f);
        n++;
        if (o.status !== r.outcome?.status || (o.final && !recheck)) notes.push(`- ${r.kind} "${r.title}"${r.ref ? ` (${r.ref})` : ""}: ${o.status.toUpperCase()}${o.final ? "" : " (checked again next cycle)"}. ${o.note}`);
        next.push({ ...r, outcome: o, checks: (r.checks ?? 0) + 1, ...(r.kind === "pr" && f.pr ? { prVerified: true } : {}) });
        dirty = true;
        this.report.outcomes = (this.report.outcomes ?? 0) + 1;
        if (o.final) this.report.outcomesFinal = (this.report.outcomesFinal ?? 0) + 1;
      }
      if (!dirty) continue;
      const rev = this.reviewRevision.get(i.id);
      await this.d.mind("todos", { action: "update", todo_id: i.id, spec: { ...i.spec, autopilot: { ...i.auto, executed: next, ...(rev ? { needsRevision: rev } : {}) } } }, signal).catch(() => undefined);
      if (notes.length) await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} Outcome check, cycle ${this.report.key}:\n${notes.join("\n")}`.slice(0, 4000) }, signal).catch(() => undefined);
      wrote = true;
    }
    return wrote;
  }

  // ---------------------------------------------------------------- plumbing
  private async timedTurn(botId: string, thread: string, text: string, outer: AbortSignal, limitMs?: number): Promise<TurnOut> {
    const ac = new AbortController();
    const stop = () => ac.abort();
    outer.addEventListener("abort", stop, { once: true });
    const limit = limitMs ?? this.d.turnTimeoutMs ?? WORK_TURN_MS;
    let timer: NodeJS.Timeout | undefined;
    let overLimit = false;
    const limitNote = `ran past the ${Math.max(1, Math.round(limit / 60_000))}-minute turn limit while still working (stopped by the cycle, not a model failure)`;
    // The abort asks the turn to stop; the race makes sure the cycle moves on even if a turn ignores it (a hung turn never hangs the cycle).
    const late = new Promise<TurnOut>((resolve) => { timer = setTimeout(() => { overLimit = true; stop(); setTimeout(() => resolve({ ok: false, finalText: "", threadId: "", error: `no answer within ${Math.max(1, Math.round(limit / 60_000))} minutes` }), Math.min(15_000, limit)); }, limit); });
    try {
      let out = await Promise.race([this.d.turn(botId, thread, text, ac.signal), late]);
      // A turn that came back "[aborted]" or empty although nobody stopped it (a model request timed out under load) gets one retry
      // in the same thread while there is time left; a turn our own limit stopped never does.
      const broken = (o: TurnOut) => { const t = o.finalText.trim(); return !o.ok ? /aborted|stopped|timed? ?out|ECONNRESET|socket|fetch failed|50[234]/i.test(o.error ?? "") : (!t || t === "[aborted]"); };
      if (broken(out) && !ac.signal.aborted && !outer.aborted) {
        const again = await Promise.race([this.d.turn(botId, thread, text, ac.signal), late]);
        out = again;
      }
      // An aborted or empty turn is a failure, never an empty success.
      const t = out.finalText.trim();
      // Our own limit stopped it: say so (it was working, the model did not fail), so a held card points at the real cause.
      if (overLimit && (out.ok ? !t || t === "[aborted]" : !/^no answer within/.test(out.error ?? ""))) return { ...out, ok: false, error: limitNote };
      if (out.ok && (!t || t === "[aborted]")) return { ...out, ok: false, error: t ? "the turn was stopped before it answered (a model request failed; retried once)" : "the turn ended without an answer" };
      return out;
    }
    catch (e) { return { ok: false, finalText: "", threadId: "", error: String((e as Error)?.message ?? e) }; }
    finally { clearTimeout(timer); outer.removeEventListener("abort", stop); }
  }

  private async saveDoc(title: string, content: string, tags: string[], signal: AbortSignal): Promise<string | undefined> {
    const j = await this.d.mind("remember", { type: "document", title: cleanTitle(title), content, tags, source: "daebot-autopilot" }, signal);
    return idOf(j);
  }

  private async remember(title: string, content: string, tags: string[], signal: AbortSignal): Promise<string | undefined> {
    const j = await this.d.mind("remember", { type: "entry", title: cleanTitle(title), content, tags, source: "daebot-autopilot" }, signal);
    return idOf(j);
  }
}

/**
 * One "Approval needed" to-do on the Company Autopilot board (blocked, high priority), deduped by approval key. Used by the cycle for a
 * delegated item, and by a bot routine run whose reply asked for an outward step (source id "routine:<thread>"). Returns the to-do id,
 * or undefined when it was already queued or could not be made.
 */
export async function queueApprovalTodo(
  d: { mind: CycleDeps["mind"]; store: AutopilotStore; projectId: string; group?: GroupCtx; covered?: Map<string, string> },
  source: { id: string; title: string }, bot: BotLite, a: Approval, cycle: string, signal?: AbortSignal,
): Promise<string | undefined> {
  const cls = classifyApproval(a);
  if (cls === "noop") return undefined;
  if (cls === "internal") {
    // Internal work never waits on the owner: it goes on the board as ordinary work for the bot that asked (once).
    const wkey = approvalKey({ action: `work:${a.action}`, to: "", draft: "", why: "" }, bot.slug);
    if (d.store.hasApproval(wkey)) return undefined;
    const spec: AutoSpec = { kind: "work", role: bot.slug, done: internalDone(a.action), value: 3, effort: 2, outward: false, attempts: 0, cycle };
    const made = await d.mind("todos", { action: "create", project_id: d.projectId, title: cleanTitle(a.action).slice(0, 140), description: [`Asked by ${bot.name} (${bot.slug}) while working on: ${source.title}`, a.why ? `Why: ${a.why}` : "", a.draft ? `Draft:\n${a.draft}` : ""].filter(Boolean).join("\n").slice(0, 5000), priority: "medium", spec: { autopilot: spec } }, signal);
    const wid = idOf(made);
    if (wid) d.store.noteApproval(wkey, wid);
    return undefined;
  }
  // Dec 13 2026 (to-do b284c037): never ask the owner to connect what is already connected (live MIND apps and MCP servers when the cycle
  // loaded them, else the operator's kpi.covered notes).
  if (cls === "setup" && (d.covered ?? coveredTopics(d.store.data.kpi?.covered, [])).has(setupTopic(a.action))) return undefined;
  // A setup ask (connect a mailbox, GitHub, a community channel) is one queue item per topic, whoever asks and however it is worded.
  const key = cls === "setup" ? approvalKey({ action: `setup:${setupTopic(a.action)}`, to: "", draft: "", why: "" }, "setup") : approvalKey(a, source.id);
  if (cls === "setup" && await setupGuard(d, setupTopic(a.action), key, bot, a, signal)) return undefined;
  if (d.store.hasApproval(key)) return undefined;
  const title = cleanTitle(`${APPROVAL_PREFIX}${a.action}`).slice(0, 140);
  const description = [`Requested by ${bot.name} (${bot.slug}) while working on: ${source.title}`, a.to ? `To: ${a.to}` : "", a.why ? `Why: ${a.why}` : "", a.draft ? `Draft:\n${a.draft}` : "", "", "Approve: mark this to-do done. Reject: comment \"reject\". The autopilot never performs it without your approval."].filter((x) => x !== undefined).join("\n");
  const spec: AutoSpec = { kind: "approval", action: a.action, to: a.to, draft: a.draft.slice(0, 3000), why: a.why, source: source.id, bot: bot.slug, key, cycle };
  const made = await d.mind("todos", { action: "create", project_id: d.projectId, title, description: description.slice(0, 5000), priority: "high", spec: { autopilot: spec } }, signal);
  const id = idOf(made);
  if (!id) return undefined;
  await d.mind("todos", { action: "update", todo_id: id, status: "blocked" }, signal).catch(() => undefined);
  d.store.noteApproval(key, id);
  if (cls === "setup" && d.group) d.group.reg.register(d.group.group, setupTopic(a.action), { owner: d.group.owner, company: d.group.company, todoId: id, at: d.group.now() });
  return id;
}

/** The owner group a company belongs to (owner.ts), as the cycle and the routine hook see it. */
export interface GroupCtx { reg: OwnerGroups; group: string; owner: string; company: string; now(): number }

/**
 * v4 dedupe guard, run BEFORE a setup ask is filed. A setup ask is one per provider topic per OWNER:
 * - another company of the owner's group already has the open ask: the request becomes a note on it (that company's next cycle adds it
 *   to the ask as a comment); nothing is filed here
 * - this company already has the open ask for the topic: the request is added to it as a comment (once per wording)
 * - the remembered ask was closed (connected, rejected, merged): the key is dropped, so the caller files a fresh one
 * Returns true when the request was folded into an open ask (the caller files nothing).
 */
async function setupGuard(d: { mind: CycleDeps["mind"]; store: AutopilotStore; group?: GroupCtx }, topic: string, key: string, bot: BotLite, a: Approval, signal?: AbortSignal): Promise<boolean> {
  const g = d.group;
  const text = `${bot.name} (${bot.slug}) also needs this: ${a.action}${a.why ? ` Why: ${a.why}` : ""}`;
  let own: string | undefined;
  if (g) {
    const home = g.reg.ask(g.group, topic);
    if (home && home.owner !== g.owner) { g.reg.note(g.group, topic, g.company, text, g.now()); return true; }
    // This company holds the owner's ask for the topic (it may predate the approval key, e.g. an ask the triage reclassified as setup).
    if (home) own = home.todoId;
  }
  const tid = own ?? d.store.approvalTodo(key);
  if (!tid) return false;
  let open = true;
  try {
    const j = await d.mind("todos", { action: "get", todo_id: tid }, signal) as Record<string, unknown>;
    const item = toBoardItem((j && typeof j === "object" && (j as { todo?: unknown }).todo) || j);
    open = !!item && item.status !== "done" && !item.auto.decided && !item.auto.dismissed && !item.auto.handled;
  } catch { /* unknown: treat as open, the safe side (never a second ask) */ }
  if (!open) { d.store.forgetApproval(key); if (g) g.reg.drop(g.group, topic, g.owner); return false; }
  const noteKey = approvalKey({ action: `setup-note:${normTitle(a.action)}`, to: "", draft: "", why: "" }, `note:${tid}`);
  if (!d.store.hasApproval(noteKey)) {
    await d.mind("todos", { action: "comment", todo_id: tid, body: `${AUTO_TAG} Asked again, added here instead of a new ask: ${text}` }, signal).catch(() => undefined);
    d.store.noteApproval(noteKey, tid);
  }
  if (g) g.reg.register(g.group, topic, { owner: g.owner, company: g.company, todoId: tid, at: g.now() });
  return true;
}

export function runCycle(d: CycleDeps, mode: AutopilotMode, signal: AbortSignal, force = false): Promise<CycleReport> {
  return new Cycle(d, mode).run(signal, force);
}
