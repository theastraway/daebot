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
  isApproval, isOpenWork, parsePlan, parseResult, pickBot, planPrompt, selectNext, summarize, toBoardItem, workPrompt, zoned,
  continuePrompt, cutOff, doneFor, internalDone, isRework, reworkBrief, reworkTarget, stitch, REPLY_FORMAT,
} from "./core.ts";
import type { AutopilotMode, Approval, AutoSpec, BoardItem, BotLite, CycleItemReport, CycleReport, PlannedItem, PromptCompany, WorkResult } from "./core.ts";
import type { AutopilotStore } from "./store.ts";
import type { OwnerGroups } from "./owner.ts";
import { THEME_LABEL, digestDoc, digestEntries, packetText, parsePicks, partialApproval, picksPrompt, recommend, sameDecision, triage } from "./decisions.ts";
import type { PacketChild, Theme, Triage } from "./decisions.ts";
import { gradeNote, gradePrompt, parseGrade, passes, quickGradePrompt, revisePrompt } from "./quality.ts";
import type { Grade } from "./quality.ts";
import { compareGoals, kpiBrief, measure, missingOf, priorityOf, setupAskAction, snapshotDoc } from "./kpi.ts";
import type { KpiDeps, KpiPriority } from "./kpi.ts";
import { WEEK_MIN_DAYS, buildScorecard, mondayOf, parseSnapshot, scorecardDoc, scorecardTitle, snapStamp } from "./scorecard.ts";
import type { Snap } from "./scorecard.ts";
import { EXEC_ATTEMPTS_MAX, EXEC_BUDGET_MS, EXEC_TURN_MS, executePrompt, executionBacklog, executionGuard, executionState, gapLine, gapSection, gapTable, handBackState, outcomeDue, outcomeVerdict, parseExecution } from "./execution.ts";
import type { ExecRecord, GapTable, RecordCheck } from "./execution.ts";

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
  /** DNS for the KPI step's public-host check (tests pass a fake). */
  resolve?: KpiDeps["resolve"];
  /** v4: the owner group (one setup ask per topic across the owner's companies). Absent: setup asks are deduped per company only. */
  group?: GroupCtx;
  /**
   * v5 execution lane (execution.ts): a filed internal deliverable is carried out by the bot that wrote it (one short turn; the cycle
   * makes the follow-on to-dos and working records it prescribes), approved hand-backs are recorded, and the next cycle checks outcomes.
   * Off in old tests; the gateway turns it on (DAEBOT_AUTOPILOT_EXECUTE=0 turns it off).
   */
  execute?: boolean;
}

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
/** Approval items read for an owner decision per cycle. */
const DECIDE_MAX = 40;
/** Queue items the tidy pass may close per cycle (bounded work; the rest goes next cycle). */
const TIDY_MAX = 80;
/** Packet children handed back per cycle after the owner approves a merged decision (the rest go next cycle). */
const HANDBACK_MAX = 8;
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
 * A continuation turn after the model's output limit cut a reply off: one per draft, 5 minutes (it only writes the rest). Worst case
 * with one on both the draft and the revision: the 77 minutes above plus 10, still inside the 90-minute cycle limit.
 */
export const CONTINUE_TURN_MS = 5 * 60_000;
const CONTINUE_MAX = 2;   // v3.4: a long draft can need two (Dec 1 16:00 ET: three drafts were still cut after one)
const threadFor = (title: string): string => `Autopilot: ${title}`.replace(/\s+/g, " ").slice(0, THREAD_MAX);
/** MIND titles: no slash, parentheses or em dash. */
export const cleanTitle = (s: string): string => s.replace(/[\\/()—–[\]]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150);

function listOf(j: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(j)) return j;
  if (j && typeof j === "object") for (const k of keys) { const v = (j as Record<string, unknown>)[k]; if (Array.isArray(v)) return v; }
  return [];
}
function idOf(j: unknown): string | undefined {
  if (typeof j === "string") { const m = /\b(?:saved (?:document|entry) )?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{24,})\b/i.exec(j); return m?.[1]; }
  const r = j as Record<string, unknown> | null;
  const v = r && (r.todo_id ?? r.task_id ?? r.item_id ?? r.project_id ?? r.id ?? r.document_id ?? r.doc_id ?? r.entry_id ?? (r.todo as Record<string, unknown> | undefined)?.todo_id);
  return v ? String(v) : undefined;
}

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
  /** v5: the rolling 7-day execution gap table (measure step). */
  private gap?: GapTable;
  /** When this cycle started (the execution lane starts no inline turn late in the cycle). */
  private started = 0;

  constructor(d: CycleDeps, mode: AutopilotMode) {
    this.d = d;
    this.report = { key: cycleKey(mode, d.now(), d.tz), mode, created: [], queuedForApproval: [], items: [], handedBack: [], summary: "" };
    this.company.name = d.company;
  }

  get key(): string { return this.report.key; }

  async run(signal: AbortSignal, force = false): Promise<CycleReport> {
    const r = this.report;
    this.started = this.d.now();
    const claim = this.d.store.begin(r.key, this.d.now(), force);
    if (!claim.ok) { r.skipped = claim.why; r.summary = summarize(r); return r; }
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
      if (await this.tidyApprovals(board, bots, signal)) board = await this.board(signal);
      await this.decideApprovals(board, bots, signal);
      board = await this.board(signal);
      if (board.filter(isOpenWork).length < MIN_OPEN) {
        await this.plan(ceo, board, bots, signal);
        board = await this.board(signal);
      }
      const k = Math.max(1, Math.min(6, this.d.perCycle ?? this.d.store.data.perCycle ?? 3));
      const pick = (i: BoardItem) => pickBot(i.auto.role ?? "", `${i.title} ${i.description ?? ""}`, bots);
      this.titles = new Set(board.map((i) => i.title.trim().toLowerCase()));
      const chosen = selectNext(board, k, (i) => pick(i)?.id);
      const busy = new Set(chosen.map((i) => i.id));
      const results = await Promise.allSettled(chosen.map((i) => isRework(i) ? this.rework(i, board, bots, busy, signal) : this.work(i, pick(i)!, signal)));
      results.forEach((x, n) => { if (x.status === "rejected") r.items.push({ todoId: chosen[n].id, title: chosen[n].title, bot: pick(chosen[n])?.slug ?? "?", status: "error", summary: String((x.reason as Error)?.message ?? x.reason).slice(0, 200), approvals: 0 }); });
      // v5: deliverables filed earlier and not carried out yet (a cycle that ran out of time, or work from before the execution lane).
      if (this.d.execute && this.execTime()) {
        try { await this.executeBacklog(await this.board(signal), bots, new Set([...busy, ...r.items.map((x) => x.todoId)]), signal); } catch { /* the backlog is extra; it is picked up again next cycle */ }
      }
      // The steps this cycle's work queued join the theme decisions too, so the owner never sees a raw queue; then the daily digest.
      try {
        board = await this.board(signal);
        if (await this.tidyApprovals(board, bots, signal)) board = await this.board(signal);
        await this.digest(board, signal);
      } catch { /* the digest is extra; the cycle's work is already filed */ }
      r.summary = summarize(r);
      r.logId = await this.remember(`Company autopilot cycle ${cleanTitle(this.d.company)} ${r.key.slice(6).replace("T", " ")}:00`, cycleLog(this.d.company, r), ["autopilot", "cycle"], signal).catch(() => undefined);
      this.d.store.finish(r.key, this.d.now(), "done", r.summary);
      return r;
    } catch (e) {
      // A failed step (the CEO could not plan, a turn died) never costs the owner the decision load and the digest.
      if (this.projectId && r.mode === "cycle" && r.ownerOpen === undefined) {
        try { const board = await this.board(signal); const bots = this.d.bots(); if (await this.tidyApprovals(board, bots, signal)) await this.digest(await this.board(signal), signal); else await this.digest(board, signal); } catch { /* best effort */ }
      }
      r.summary = `error: ${String((e as Error)?.message ?? e).slice(0, 300)}${typeof r.ownerOpen === "number" ? `; ${r.ownerOpen} owner decisions open` : ""}`;
      this.d.store.finish(r.key, this.d.now(), "error", r.summary);
      return r;
    }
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

  private async board(signal: AbortSignal): Promise<BoardItem[]> {
    const j = await this.d.mind("todos", { action: "list", project_id: this.projectId, limit: BOARD_LIMIT }, signal);
    const main = listOf(j, "todos", "items").map(toBoardItem).filter((x): x is BoardItem => !!x);
    if (!this.launchId || this.launchId === this.projectId) return main;
    // The launch checklist: a failed read leaves the board as it was (the checklist is extra work, never a reason to stop a cycle).
    let launch: BoardItem[] = [];
    try { launch = listOf(await this.d.mind("todos", { action: "list", project_id: this.launchId, limit: BOARD_LIMIT }, signal), "todos", "items").map(toBoardItem).filter((x): x is BoardItem => !!x); } catch { /* skip it this cycle */ }
    const seen = new Set(main.map((i) => i.id));
    return [...main, ...launch.filter((i) => !seen.has(i.id))];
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
    this.company.goals = text;
    this.company.goalsProposed = goalsProposed(text);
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
    // v5: the execution gap beside the KPI movement (produced / approved / executed / outcome, with an Executed and Outcome column).
    let gapText = "";
    try { gapText = gapSection(gapTable(await this.board(signal), this.d.now())); } catch { /* the board read is extra */ }
    const docId = await this.saveDoc(scorecardTitle(company, week), `${scorecardDoc(sc)}${gapText ? `\n\n${gapText}` : ""}`, ["autopilot", "kpi-scorecard"], signal).catch(() => undefined);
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
        const outs: TurnOut[] = [];
        let slug = "";
        await Promise.allSettled(todo.map(async (k) => {
          const bot = bots.find((b) => b.slug === k.bot) ?? findCeo(bots);
          if (bot) { const out = await this.timedTurn(bot.id, threadFor(k.action), this.handBackText(k.action, k.to, k.draft, by), signal, HANDBACK_MS).catch(() => undefined); if (out) outs.push(out); slug ||= bot.slug; }
          done.add(k.id);
          this.report.handedBack.push(k.action);
        }));
        const finished = kids.every((k) => done.has(k.id));
        spec = { ...spec, handedIds: [...done], handled: finished };
        if (this.d.execute && outs.length) spec = { ...spec, ...this.handBackFields(a, by, slug, outs) };
        await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: spec } }, signal).catch(() => undefined);
        if (finished && a.status !== "done") await this.d.mind("todos", { action: "complete", todo_id: a.id, notes: `${AUTO_TAG} approved by the ${by}${pickN ? ` (steps ${pickN.join(", ")} only)` : ""}` }, signal).catch(() => undefined);
        continue;
      }
      if (decision === "approved") {
        const bot = bots.find((b) => b.slug === a.auto.bot) ?? findCeo(bots);
        // Hand-backs run side by side (bounded), never one after another: a busy queue must not eat the cycle's time limit.
        if (bot) handbacks.push(this.timedTurn(bot.id, threadFor(a.title.replace(APPROVAL_PREFIX, "")), this.handBackText(a.auto.action ?? a.title.replace(APPROVAL_PREFIX, ""), a.auto.to, a.auto.draft, by), signal, HANDBACK_MS)
          .then((out) => this.d.execute ? this.recordHandBack(a, spec, bot.slug, by, [out]) : undefined).catch(() => undefined));
        this.report.handedBack.push(a.title);
      }
      await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: spec } }, signal).catch(() => undefined);
      if (a.status !== "done") await this.d.mind("todos", { action: "complete", todo_id: a.id, notes: `${AUTO_TAG} ${decision} by the ${by === "ceo" ? "CEO (in policy)" : "owner"}` }, signal).catch(() => undefined);
    }
    await Promise.allSettled(handbacks);
  }

  /** v5: what the hand-back turns of one approved item did (executed, prepared, ...), as the item's execution fields. */
  private handBackFields(a: BoardItem, by: "owner" | "ceo", slug: string, outs: TurnOut[]): Partial<AutoSpec> {
    const states = outs.map((o) => handBackState(by, o));
    const state = states.every((x) => x.state === "executed") ? "executed" : states.some((x) => x.state === "prepared") ? "prepared" : states.some((x) => x.state === "refused") ? "refused" : states.some((x) => x.state === "executed" || x.state === "partial") ? "partial" : states.some((x) => x.state === "blocked") ? "blocked" : "failed";
    const summary = states.map((x) => x.summary).filter(Boolean).join("; ").slice(0, 300);
    const now = this.d.now();
    this.report.executions = [...(this.report.executions ?? []), { todoId: a.id, title: a.title.replace(APPROVAL_PREFIX, "").slice(0, 120), bot: slug || "?", state, summary, records: 0 }];
    return {
      executed: state === "executed", executionState: state, executedResult: summary, executedBy: slug || undefined, execAttempts: (a.auto.execAttempts ?? 0) + 1,
      // An approved step is carried out in the bot's own thread: there are no company records to look up, so no outcome verdict is claimed.
      ...(state === "executed" ? { executedAt: now, outcome: `carried out in ${slug}'s thread; no company records to check` } : {}),
      ...(state === "prepared" ? { executionNotes: "an owner-approved outward step: the bot prepared it; the final send or post is the owner's go in the bot's thread (never automatic)" } : {}),
    };
  }

  /** v5: one approved item's hand-back result, written onto its to-do after the hand-back turn ends. */
  private async recordHandBack(a: BoardItem, spec: AutoSpec, slug: string, by: "owner" | "ceo", outs: TurnOut[]): Promise<void> {
    const fields = this.handBackFields(a, by, slug, outs);
    await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: { ...spec, ...fields } } }).catch(() => undefined);
    await this.d.mind("todos", { action: "comment", todo_id: a.id, body: `${AUTO_TAG} Execution lane: ${String(fields.executionState).toUpperCase()}. ${fields.executedResult ?? ""}${fields.executionNotes ? ` ${fields.executionNotes}.` : ""}`.slice(0, 4000) }).catch(() => undefined);
  }

  private handBackText(action: string, to: string | undefined, draft: string | undefined, by: "owner" | "ceo"): string {
    if (by === "ceo") {
      return [
        `[Company autopilot] The CEO approved this as the working direction for ${this.d.company} (internal, reversible, $0; nothing is sent or posted):`,
        `action: ${action}`,
        "Carry on with it as internal work. Anything in it that would send, post, spend or commit the company legally still goes to the owner as an APPROVAL NEEDED block. Do nothing outward.",
        ...(this.d.execute ? ["", "HARD RULE: NEVER perform an outward action. If carrying this out would send, post, email, call, spend money or contact a person, stop and report RESULT: blocked with SUMMARY: Outward action detected - not executed.", "", REPLY_FORMAT] : []),
      ].join("\n");
    }
    return [
      `[Company autopilot] The owner APPROVED this step from your earlier work on the ${this.d.company} board:`,
      `action: ${action}`, to ? `to: ${to}` : "", draft ? `draft:\n${draft}` : "",
      "Prepare it for execution now: the final text and the exact recipient or place. If you have a tool that performs it, call it; the kernel holds every outward call for the owner's final \"send it\" in this thread. If you have no such tool, write the exact steps the owner takes. Do nothing else.",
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
    const pending = board.filter((i) => isApproval(i) && i.status !== "done" && !i.auto.decided && !i.auto.handled && !i.auto.dismissed)
      .sort((x, y) => (x.createdAt ?? 0) - (y.createdAt ?? 0));
    const kept = new Map<string, BoardItem>();
    const titles = board.filter((i) => !isApproval(i)).map((i) => i.title);
    const today = zoned(this.d.now(), this.d.tz).date;
    const groups = new Map<Theme, BoardItem[]>();
    const packets = new Map<string, BoardItem>();
    for (const p of pending) if (p.auto.packet && p.auto.theme) packets.set(p.auto.theme, p);
    let changed = 0;
    const close = async (a: BoardItem, why: NonNullable<AutoSpec["dismissed"]>, note: string, extra: Partial<AutoSpec> = {}) => {
      await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: { ...a.auto, ...extra, dismissed: why, handled: true } } }, signal).catch(() => undefined);
      await this.d.mind("todos", { action: "complete", todo_id: a.id, notes: `${AUTO_TAG} closed: ${note}. Not approved and nothing was executed.` }, signal).catch(() => undefined);
      this.report.tidied = (this.report.tidied ?? 0) + 1;
      changed++;
    };
    const triageOf = (action: string, to?: string, why?: string, draft?: string): Triage | { kind: "noop" } => {
      const cls = classifyApproval({ action, to, why });
      if (cls === "noop") return { kind: "noop" };
      return cls === "internal" ? { kind: "internal", why: "" } : triage({ action, to, why, draft }, { setupTopic: cls === "setup" ? setupTopic(action) : undefined, today });
    };
    // v3.4: a packet's steps are re-triaged every cycle with today's rules. Steps merged before a rule existed (a post whose date has
    // passed, an ask addressed to the team's own bots, a reconnect that is a setup ask) leave the packet: stale ones are dropped, the
    // rest are reopened and go through the triage below like any new step. Repeats inside a packet collapse into one step.
    // (Dec 1 16:00 ET: 14 such steps sat in 8 companies' packets, e.g. Nov 29-30 posts still waiting on the owner.)
    const byId = new Map(board.map((i) => [i.id, i]));
    await this.groupAsks(byId, signal);
    for (const [theme, p] of [...packets]) {
      const kids = Array.isArray(p.auto.children) ? p.auto.children : [];
      const keep: PacketChild[] = [];
      let out = 0;
      for (const k of kids) {
        if (keep.some((x) => sameDecision({ action: x.action, to: x.to }, { action: k.action, to: k.to }))) { out++; continue; }
        const t = triageOf(k.action, k.to, k.why, k.draft);
        if (t.kind === "owner") { keep.push(k); continue; }
        if (t.kind === "noop" || t.kind === "meta" || t.kind === "expired") { out++; continue; }
        const src = byId.get(k.id);
        if (!src) { keep.push(k); continue; }   // the step's own to-do is not on the board: it stays with the owner (the safe side)
        const { dismissed: _d, handled: _h, mergedInto: _m, ...auto } = src.auto;
        const spec = { ...src.spec, autopilot: auto };
        await this.d.mind("todos", { action: "update", todo_id: src.id, status: "blocked", spec }, signal).catch(() => undefined);
        pending.push({ ...src, status: "blocked", auto, spec });
        out++;
      }
      if (!out) continue;
      this.report.retriaged = (this.report.retriaged ?? 0) + out;
      if (!keep.length) {
        await close(p, "merged", `every step it carried was re-triaged (no longer needed the owner, or its date passed)`);
        packets.delete(theme);
        continue;
      }
      const txt = packetText(this.d.company, theme as Theme, keep);
      const auto = { ...p.auto, children: keep, recommend: txt.recommend };
      await this.d.mind("todos", { action: "update", todo_id: p.id, title: cleanTitle(txt.title), description: txt.description, spec: { ...p.spec, autopilot: auto } }, signal).catch(() => undefined);
      p.auto = auto;
      p.spec = { ...p.spec, autopilot: auto };
      changed++;
    }
    for (const a of pending) {
      if (changed >= TIDY_MAX) break;
      if (a.auto.packet) continue;
      const action = a.auto.action ?? a.title.replace(APPROVAL_PREFIX, "");
      const t = triageOf(action, a.auto.to, a.auto.why, a.auto.draft);
      if (t.kind === "noop") { await close(a, "noop", "not a decision (the bot had nothing to ask)"); continue; }
      if (t.kind === "internal") {
        if (!titles.some((x) => sameWork(x, action))) {
          const bot = bots.find((b) => b.slug === a.auto.bot);
          await this.createItem({ title: action, description: [a.auto.why ? `Why: ${a.auto.why}` : "", a.auto.draft ? `Draft from the bot:\n${a.auto.draft}` : ""].filter(Boolean).join("\n\n") || `Asked by ${a.auto.bot ?? "a bot"}.`, done: internalDone(action), role: bot?.slug ?? a.auto.bot ?? "ceo", value: 3, effort: 2, priority: "medium", outward: false }, signal).catch(() => undefined);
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
      if (t.kind === "setup") {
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
      const g = groups.get(t.theme) ?? [];
      const same = [...g.map((x) => this.child(x)), ...(packets.get(t.theme)?.auto.children ?? [])].find((c) => sameDecision({ action: c.action, to: c.to }, { action, to: a.auto.to }));
      if (same) { await close(a, "duplicate", `same ask as "${same.action}" (to-do ${same.id}), which stays with the owner`); continue; }
      g.push(a);
      groups.set(t.theme, g);
    }
    // One decision per theme: a theme that already has a packet takes the new steps; two or more loose steps become a packet.
    for (const [theme, items] of groups) {
      const packet = packets.get(theme);
      if (!packet && items.length < 2) {
        const a = items[0];
        if (a.auto.theme !== theme) await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: { ...a.auto, theme, recommend: recommend(theme, [this.child(a)]) } } }, signal).catch(() => undefined);
        continue;
      }
      const kids: PacketChild[] = [...(packet?.auto.children ?? []), ...items.map((a) => this.child(a))];
      const txt = packetText(this.d.company, theme, kids);
      let pid = packet?.id;
      if (packet) {
        await this.d.mind("todos", { action: "update", todo_id: packet.id, title: cleanTitle(txt.title), description: txt.description, spec: { ...packet.spec, autopilot: { ...packet.auto, children: kids, recommend: txt.recommend } } }, signal).catch(() => undefined);
      } else {
        const spec: AutoSpec = { kind: "approval", packet: true, theme, children: kids, recommend: txt.recommend, action: THEME_LABEL[theme], key: `packet:${theme}`, cycle: this.report.key };
        const made = await this.d.mind("todos", { action: "create", project_id: this.projectId, title: cleanTitle(txt.title), description: txt.description, priority: "high", spec: { autopilot: spec } }, signal).catch(() => undefined);
        pid = idOf(made);
        if (!pid) continue;
        await this.d.mind("todos", { action: "update", todo_id: pid, status: "blocked" }, signal).catch(() => undefined);
      }
      for (const a of items) {
        await close(a, "merged", `merged into the decision "${THEME_LABEL[theme]}" (to-do ${pid}), which carries this step and its draft`, { mergedInto: pid });
        this.report.merged = (this.report.merged ?? 0) + 1;
      }
    }
    if (this.d.group) {
      try { if (await this.ownerPackets(changed > 0 ? await this.board(signal) : board, signal)) changed++; } catch { /* the owner-wide view is extra */ }
    }
    return changed > 0;
  }

  /**
   * v4: ONE decision per theme per OWNER. The first company of the owner's group with an open decision of a theme holds the owner-wide
   * decision; a sibling's decision of the same theme stays on its own board, marked "covered" (with a comment that links the owner-wide
   * one), and its steps are listed on the owner-wide decision, so the owner reads and decides each theme once. When the owner decides
   * the owner-wide decision as a whole (approve all, or reject), each sibling applies that same decision to its own on its next cycle;
   * a sibling can still be decided on its own board. Nothing is closed or relabeled here; the steps keep their company, bot and draft.
   */
  private async ownerPackets(board: BoardItem[], signal: AbortSignal): Promise<boolean> {
    const g = this.d.group!;
    const open = board.filter((i) => isApproval(i) && i.status !== "done" && !i.auto.decided && !i.auto.dismissed && !i.auto.handled && !!i.auto.theme && i.auto.theme !== "setup");
    const openIds = new Set(open.map((i) => i.id));
    let changed = false;
    const stepsOf = (i: BoardItem) => (i.auto.packet && Array.isArray(i.auto.children) ? i.auto.children : [{ action: i.auto.action ?? i.title.replace(APPROVAL_PREFIX, ""), to: i.auto.to }]).map((c) => ({ action: c.action, to: c.to || undefined }));
    const save = async (i: BoardItem, auto: AutoSpec, extra: Record<string, unknown> = {}) => {
      await this.d.mind("todos", { action: "update", todo_id: i.id, ...extra, spec: { ...i.spec, autopilot: auto } }, signal).catch(() => undefined);
      i.auto = auto; i.spec = { ...i.spec, autopilot: auto };
      changed = true;
    };
    for (const [theme, home] of g.reg.packetsOf(g.group, g.owner)) if (!openIds.has(home.todoId)) g.reg.dropPacket(g.group, theme, g.owner);
    for (const [theme, m] of g.reg.memberOf(g.group, g.owner)) if (!openIds.has(m.todoId)) g.reg.uncover(g.group, theme, g.owner);
    for (const i of open.sort((x, y) => (x.createdAt ?? 0) - (y.createdAt ?? 0))) {
      const theme = i.auto.theme!;
      if (i.auto.coveredBy) {
        const dec = g.reg.decisionOf(g.group, i.auto.coveredBy.todoId);
        if (dec) {
          const why = `decided by the owner on the owner-wide decision in ${dec.company} (to-do ${i.auto.coveredBy.todoId})`;
          await save(i, { ...i.auto, decided: dec.decision, decidedBy: "owner", decisionWhy: why });
          await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} ${dec.decision === "approved" ? "Approved" : "Rejected"}: ${why}.` }, signal).catch(() => undefined);
          g.reg.uncover(g.group, theme, g.owner);
          continue;
        }
        const home = g.reg.packet(g.group, theme);
        if (home && home.todoId === i.auto.coveredBy.todoId) { g.reg.cover(g.group, theme, g.owner, { company: g.company, todoId: i.id, steps: stepsOf(i) }, this.d.now()); continue; }
        // The owner-wide decision closed without a decision for this one (e.g. its steps were re-triaged away): this one stands alone again.
        const { coveredBy: _c, ...auto } = i.auto;
        await save(i, auto);
        g.reg.uncover(g.group, theme, g.owner);
      }
      const home = g.reg.registerPacket(g.group, theme, { owner: g.owner, company: g.company, todoId: i.id, at: this.d.now() });
      if (home.owner === g.owner) continue;
      await save(i, { ...i.auto, coveredBy: { company: home.company, todoId: home.todoId } });
      g.reg.cover(g.group, theme, g.owner, { company: g.company, todoId: i.id, steps: stepsOf(i) }, this.d.now());
      await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} Covered by the owner-wide decision "${THEME_LABEL[theme as Theme] ?? theme}" in ${home.company} (to-do ${home.todoId}), which lists these steps beside the same theme from the owner's other companies. Approving or rejecting it there as a whole decides this one too; deciding it here still works. Nothing here was closed or changed.` }, signal).catch(() => undefined);
      this.report.covered = (this.report.covered ?? 0) + 1;
    }
    // The owner-wide decisions this company holds: list every sibling's steps on them.
    for (const i of open) {
      const p = g.reg.packet(g.group, i.auto.theme!);
      if (!p || p.owner !== g.owner || p.todoId !== i.id) continue;
      const members = Object.values(p.members).filter((m) => m.steps.length);
      const steps = members.reduce((n, m) => n + m.steps.length, 0);
      const base = (i.description ?? "").split(OWNER_WIDE_MARK)[0].trimEnd();
      const baseTitle = i.title.replace(/ \+ \d+ from \d+ other compan(y|ies)$/, "");
      const section = members.length ? `${OWNER_WIDE_MARK}\nThis is the owner-wide decision for this theme: it also lists the same theme from ${members.map((m) => m.company).join(", ")}. Approve (mark done) or reject it as a whole, and each company applies the same decision to its own steps on its next cycle. To decide only some steps of another company, open that company's decision.\n${members.map((m) => `### ${m.company} (to-do ${m.todoId})\n${m.steps.map((s, n) => `${n + 1}. ${s.action.slice(0, 160)}${s.to ? ` → ${s.to.slice(0, 60)}` : ""}`).join("\n")}`).join("\n\n")}` : "";
      const title = members.length ? cleanTitle(`${baseTitle} + ${steps} from ${members.length} other compan${members.length === 1 ? "y" : "ies"}`) : baseTitle;
      const description = `${base}${section}`.slice(0, 12_000);
      const ownerWide = members.length ? { companies: members.map((m) => m.company), steps } : undefined;
      if (description === (i.description ?? "") && title === i.title && JSON.stringify(ownerWide) === JSON.stringify(i.auto.ownerWide)) continue;
      const { ownerWide: _o, ...auto } = i.auto;
      await save(i, ownerWide ? { ...auto, ownerWide } : auto, { title });
      // The description separately: a long list must never cost the spec update that makes the owner-wide count right.
      if (description !== (i.description ?? "")) await this.d.mind("todos", { action: "update", todo_id: i.id, description }, signal).catch(() => undefined);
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
    const id = await queueApprovalTodo({ mind: this.d.mind, store: this.d.store, projectId: this.projectId, group: this.d.group }, { id: source.id, title: source.title }, bot, a, this.report.key, signal);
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
    // v5: the outcome of earlier executions first, so the gap table and the execution KPI read today's verdicts.
    if (this.d.execute) { try { await this.checkOutcomes(board, signal); } catch { /* checked again next cycle */ } }
    const gap = gapTable(board, this.d.now());
    this.gap = gap;
    r.gapLine = gapLine(gap);
    st.set({ gapLast: { at: this.d.now(), produced: gap.produced, approved: gap.approved, executed: gap.executed, prepared: gap.prepared, refused: gap.refused, outcomes: gap.outcomes, pending: gap.pending, line: r.gapLine } });
    const ac = new AbortController();
    const stop = () => ac.abort();
    signal.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, KPI_STEP_MS);
    let snap;
    try {
      snap = await measure({ fetch: this.d.fetchImpl ?? ((...a) => fetch(...a)), mindRest: this.d.mindRest, resolve: this.d.resolve, now: this.d.now }, this.d.company, src, board, ac.signal);
    } finally { clearTimeout(timer); signal.removeEventListener("abort", stop); }
    const checks = compareGoals(snap, this.company.goals);
    const pri = priorityOf(snap, checks);
    const missing = missingOf(src, checks);
    const z = zoned(this.d.now(), this.d.tz);
    const stamp = `${z.date} ${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`;
    // The snapshot doc is best-effort (the plan still runs on the values), but a lost doc must not be silent: retry once, then say so in the summary.
    const snapTitle = `KPI snapshot ${cleanTitle(this.d.company)} ${stamp}`;
    const snapBody = snapshotDoc(snap, `${stamp} ${this.d.tz}`, checks, pri, missing, st.data.kpiLast, gap);
    let docErr = "";
    let docId: string | undefined;
    for (let attempt = 0; attempt < 2 && !docId && !signal.aborted; attempt++) {
      if (attempt) await new Promise((res) => setTimeout(res, KPI_DOC_RETRY.ms));
      docId = await this.saveDoc(snapTitle, snapBody, ["autopilot", "kpi-snapshot"], signal).catch((e) => { docErr = String((e as Error)?.message ?? e).slice(0, 120); return undefined; });
      if (!docId && !docErr) docErr = "MIND returned no document id";
    }
    if (!docId) r.kpiDocError = docErr || "not saved";
    st.set({ kpiLast: { at: snap.at, docId, values: snap.values.map((v) => ({ key: v.key, value: v.value })), priority: pri?.line } });
    r.kpiDocId = docId;
    r.kpiCount = snap.values.length;
    r.kpiPriority = pri?.line;
    this.kpiText = kpiBrief(snap, pri, docId, gap);
    let changed = false;
    const ceo = findCeo(bots);
    // Missing business sources: one setup ask (topic "analytics"), deduped for good by the approval key. Never a blocker.
    if (missing.length && ceo && this.projectId) {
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
        const id = await queueApprovalTodo({ mind: this.d.mind, store: st, projectId: this.projectId, group: this.d.group }, { id: "kpi-measure", title: "the KPI measure step" }, ceo, ask, r.key, signal).catch(() => undefined);
        if (id) { r.queuedForApproval.push(ask.action); changed = true; }
      }
    }
    if (pri && await this.planForKpi(pri, board, docId, signal)) changed = true;
    return changed;
  }

  /** One board item for today's KPI priority, unless one is still open or was made in the last 20 hours. */
  private async planForKpi(pri: KpiPriority, board: BoardItem[], docId: string | undefined, signal: AbortSignal): Promise<boolean> {
    const now = this.d.now();
    const have = board.find((i) => !isApproval(i) && i.auto.kpi === pri.key && (i.status !== "done" || now - (i.createdAt ?? 0) < KPI_ITEM_EVERY_MS));
    if (have) { this.report.kpiItem = `${have.title} (already on the board)`; return false; }
    const spec: AutoSpec = { kind: "work", role: pri.role, done: pri.done, value: 5, effort: 2, outward: false, attempts: 0, cycle: this.report.key, kpi: pri.key };
    const description = [
      `KPI: ${pri.line}`,
      docId ? `KPI snapshot: MIND document ${docId}.` : "",
      "Use only the company's own records (and the snapshot). Internal work: nothing is sent, posted or spent.",
      `Definition of done: ${pri.done}`,
      `Role: ${pri.role} · value 5/5 · effort 2/5`,
      `Planned by the measure step of the CEO autopilot, cycle ${this.report.key}.`,
    ].filter(Boolean).join("\n\n");
    const made = await this.d.mind("todos", { action: "create", project_id: this.projectId, title: cleanTitle(pri.task), description: description.slice(0, 5000), priority: "high", spec: { autopilot: spec } }, signal).catch(() => undefined);
    if (!idOf(made)) return false;
    this.report.created.push(pri.task);
    this.report.kpiItem = cleanTitle(pri.task);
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

  private async createItem(p: PlannedItem, signal: AbortSignal): Promise<void> {
    const spec: AutoSpec = { kind: "work", role: p.role, done: p.done, value: p.value, effort: p.effort, outward: p.outward, attempts: 0, cycle: this.report.key };
    const description = `${p.description}\n\nDefinition of done: ${p.done}\nRole: ${p.role} · value ${p.value}/5 · effort ${p.effort}/5${p.outward ? " · ends in an outward step (goes to the approval queue)" : ""}\nAdded by the CEO autopilot, cycle ${this.report.key}.`;
    const made = await this.d.mind("todos", { action: "create", project_id: this.projectId, title: cleanTitle(p.title), description: description.slice(0, 5000), priority: p.priority, spec: { autopilot: spec } }, signal);
    if (idOf(made)) this.report.created.push(p.title);
  }

  // ---------------------------------------------------------------- one delegated item
  private async work(i: BoardItem, bot: BotLite, signal: AbortSignal, o: { rework?: BoardItem; extra?: string } = {}): Promise<CycleItemReport> {
    const r = this.report;
    if (i.status === "open" || o.rework) await this.d.mind("todos", { action: "start", todo_id: i.id }, signal).catch(() => undefined);
    await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} ${o.rework ? `Rework (board item ${o.rework.id}, the KPI grade priority): sent back to` : "Delegated to"} ${bot.name} (${bot.slug}) in cycle ${r.key}${o.rework ? " with the held draft and every grader finding" : ""}.` }, signal).catch(() => undefined);
    const text = workPrompt(this.company, i, { cycle: r.key, previous: o.rework ? undefined : i.auto.last }) + (i.auto.outward ? "\n\nThis item ends in an outward step: prepare everything (the full draft, the recipient) and put that step in an APPROVAL NEEDED block. Do not perform it." : "") + (o.extra ? `\n\n${o.extra}` : "");
    let out = await this.finishCut(bot.id, threadFor(i.title), text, await this.timedTurn(bot.id, threadFor(i.title), text, signal), signal);
    let res: WorkResult = out.ok ? parseResult(out.finalText) : { status: "blocked", summary: `the turn failed: ${(out.error ?? "no reply").slice(0, 200)}`, body: "", approvals: [], kernelStopped: false };
    const row: CycleItemReport = { todoId: i.id, title: i.title, bot: bot.slug, status: res.status, summary: res.summary, approvals: 0, ...(o.rework ? { rework: i.title } : {}) };
    // A rework the author says needs the owner (NEEDS OWNER: ...) is blocked with that reason: never graded, never shipped.
    const needsOwner = o.rework && res.status === "blocked" && /NEEDS OWNER/i.test(`${res.summary}\n${out.finalText}`) ? (/NEEDS OWNER:?\s*(.+)/i.exec(`${res.summary}\n${out.finalText}`)?.[1] ?? res.summary).trim().slice(0, 300) : "";
    // Deliverable review, fact-check: figures with legal or tax meaning need a primary source beside them.
    let flags = res.status !== "blocked" ? factCheckFlags(res.body) : [];
    // v3 quality gate: a grader checks the draft (sources for every number, date, price, name; the rubric) before it may ship.
    // Below 8/10, any factual error or any unverified claim: sent back ONCE with the reasons; still failing: held, never shipped.
    let grade: Grade | undefined;
    let held = "";
    if (this.d.gate && res.status !== "blocked" && res.body.length >= 300) {
      const gw: { error?: string } = {};
      grade = await this.grade(i, res.body, flags, signal, 1, gw);
      if (grade && !passes(grade)) {
        await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} Quality gate, attempt 1: ${gradeNote(grade)}\nSent back to ${bot.name} once with these reasons.`.slice(0, 4000) }, signal).catch(() => undefined);
        row.revised = true;
        // Every turn starts fresh: the send-back carries the item's own prompt and the draft being fixed.
        const rp = revisePrompt(grade, { task: text, draft: res.body });
        const again = await this.finishCut(bot.id, threadFor(i.title), rp, await this.timedTurn(bot.id, threadFor(i.title), rp, signal), signal);
        const r2 = again.ok ? parseResult(again.finalText) : undefined;
        if (r2 && r2.status !== "blocked" && r2.body.length >= 300) {
          out = again;
          res = { ...r2, approvals: r2.approvals.length ? r2.approvals : res.approvals, kernelStopped: r2.kernelStopped || res.kernelStopped };
          flags = factCheckFlags(res.body);
          grade = await this.grade(i, res.body, flags, signal, 2, gw);
        }
        if (!grade || !passes(grade)) held = grade ? `below the quality bar after one revision: ${grade.score}/10${grade.errors.length ? `, ${grade.errors.length} factual error(s)` : ""}${grade.unverified.length ? `, ${grade.unverified.length} unverified claim(s)` : ""}` : `the revision could not be graded (${gw.error || "no reason"})`;
      } else if (!grade) held = `the grader gave no verdict (${gw.error || "no reason"}); held until it can be graded`;
      if (grade) { row.grade = grade.score; row.gradeErrors = grade.errors.length; row.gradeUnverified = grade.unverified.length; }
      if (held) { row.held = held; res = { ...res, status: "blocked", summary: `held by the quality gate: ${held}` }; row.status = "blocked"; row.summary = res.summary; }
    }
    if (flags.length) row.factCheck = flags.length;
    const flagNote = flags.length ? `> FACT-CHECK FLAG: ${flags.length} figure${flags.length === 1 ? "" : "s"} with legal or tax meaning ${flags.length === 1 ? "has" : "have"} no primary source next to ${flags.length === 1 ? "it" : "them"}. Do not rely on ${flags.length === 1 ? "it" : "them"} until the fact-check item on the board is done:\n${flags.map((f) => `> - ${f}`).join("\n")}\n\n` : "";
    const gradeLine = grade ? `Quality gate: ${grade.score}/10${row.revised ? " after one revision" : ""}${grade.errors.length ? `, ${grade.errors.length} factual error(s)` : ", 0 factual errors"}${grade.unverified.length ? `, ${grade.unverified.length} unverified` : ""}.\n\n` : "";
    // The deliverable goes into the company MIND (the bot's own writes land in its bot MIND; the company needs it in main).
    // A held draft is kept as a held draft (tagged, titled so), never as a deliverable.
    let draftDoc: string | undefined;
    if (held && res.body.length >= 300) {
      draftDoc = await this.saveDoc(`Held draft ${cleanTitle(i.title)}`, `# Held draft: ${cleanTitle(i.title)}\n\nNOT SHIPPED. ${this.d.company} - written by ${bot.name}, cycle ${r.key}, board to-do ${i.id}. The quality gate held it: ${held}.\n\n${grade ? `${gradeNote(grade)}\n\n` : ""}---\n\n${res.body}`, ["autopilot", "held-draft", bot.slug], signal).catch(() => undefined);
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
    // A held draft queues nothing: its outward steps would carry the unverified content to the owner.
    if (!held) for (const a of res.approvals) if (await this.queueApproval(i, bot, a, signal).catch(() => false)) row.approvals++;
    if (!held && res.kernelStopped && !res.approvals.length) {
      if (await this.queueApproval(i, bot, { action: `Outward step held by the kernel in ${bot.name}'s thread`, to: "", draft: "", why: `${res.summary}. Open the thread "${threadFor(i.title)}" to see it and answer there.` }, signal).catch(() => false)) row.approvals++;
    }
    const attempts = (i.auto.attempts ?? 0) + 1;
    draftDoc ??= row.docId;
    const spec: AutoSpec = { ...i.auto, kind: "work", attempts, bot: bot.slug, last: `${res.status}: ${res.summary}`.slice(0, 300),
      ...(draftDoc ? { draftDoc } : {}), ...(needsOwner ? { reworkBlocked: needsOwner } : {}),
      ...(grade ? { grade: { score: grade.score, errors: grade.errors.length, unverified: grade.unverified.length, reasons: [...grade.errors.map((e) => `error: ${e.claim}${e.correct ? ` -> ${e.correct}` : ""}`), ...grade.unverified.map((u) => `unverified: ${u.claim}`), ...grade.reasons].slice(0, 12).map((x) => x.slice(0, 300)), attempt: row.revised ? 2 : 1, passed: passes(grade) } } : {}) };
    await this.d.mind("todos", { action: "update", todo_id: i.id, spec: { ...i.spec, autopilot: spec } }, signal).catch(() => undefined);
    const note = `${AUTO_TAG} ${bot.name}: ${res.status.toUpperCase()}. ${res.summary}${grade ? `\n${gradeNote(grade)}${row.revised ? "\n(after one revision)" : ""}\n` : ""}${row.docId ? ` Deliverable: MIND document ${row.docId}.` : ""}${row.approvals ? ` ${row.approvals} step${row.approvals === 1 ? "" : "s"} queued for the owner's approval.` : ""}${flags.length ? ` Fact-check flag: ${flags.length} legal or tax figure${flags.length === 1 ? "" : "s"} without a primary source; a fact-check item is on the board.` : ""}`;
    await this.d.mind("todos", { action: "comment", todo_id: i.id, body: note.slice(0, 4000) }, signal).catch(() => undefined);
    if (res.status === "done" && !(i.auto.outward && !row.approvals)) {
      if (i.auto.outward) await this.d.mind("todos", { action: "update", todo_id: i.id, status: "blocked", notes: "Prepared; waiting on the owner's approval (see the Approval needed to-do)." }, signal).catch(() => undefined);
      else await this.d.mind("todos", { action: "complete", todo_id: i.id, notes: res.summary }, signal).catch(() => undefined);
    } else if (held) {
      await this.d.mind("todos", { action: "update", todo_id: i.id, status: "blocked", notes: `Held by the quality gate, not shipped: ${held}. The grade and reasons are in the comments.` }, signal).catch(() => undefined);
    } else if (needsOwner) {
      await this.d.mind("todos", { action: "update", todo_id: i.id, status: "blocked", notes: `Needs the owner before it can pass the quality gate: ${needsOwner}` }, signal).catch(() => undefined);
    } else if (res.status === "blocked" && (attempts >= 2 || o.rework)) {
      await this.d.mind("todos", { action: "update", todo_id: i.id, status: "blocked" }, signal).catch(() => undefined);
    }
    // v5 execution lane: a deliverable that passed the gate and was filed (an internal item, completed above) is carried out now by the
    // bot that wrote it, while the cycle has time; otherwise a later cycle's backlog pass carries it out.
    if (this.d.execute && res.status === "done" && !held && row.docId && !i.auto.outward && !i.auto.execOf && this.execTime()) {
      const x = await this.execute({ ...i, status: "done", auto: spec, spec: { ...i.spec, autopilot: spec } }, bot, res.body, row.docId, signal).catch(() => undefined);
      if (x) row.execution = x;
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
      if (status === "done") await this.d.mind("todos", { action: "complete", todo_id: i.id, notes: note.slice(0, 1000) }, signal).catch(() => undefined);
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

  // ---------------------------------------------------------------- execution lane (v5)
  /** Time left in this cycle for one more execution turn. */
  private execTime(): boolean {
    return this.d.now() - this.started + EXEC_TURN_MS <= EXEC_BUDGET_MS;
  }

  /**
   * v5: carry out one filed deliverable. The guard refuses outward items before any turn. The bot that wrote it gets one short turn
   * and answers with the records the deliverable prescribes; the cycle makes them in the company MIND (follow-on to-dos on the board,
   * working documents, entries) and nothing else, so an execution can never reach outside the company. Returns the state.
   */
  private async execute(i: BoardItem, bot: BotLite, deliverable: string, docId: string | undefined, signal: AbortSignal): Promise<string> {
    const r = this.report;
    const now = this.d.now();
    const save = async (fields: Partial<AutoSpec>, note: string) => {
      i.auto = { ...i.auto, ...fields };
      await this.d.mind("todos", { action: "update", todo_id: i.id, spec: { ...i.spec, autopilot: i.auto } }, signal).catch(() => undefined);
      await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} ${note}`.slice(0, 4000) }, signal).catch(() => undefined);
    };
    const refused = executionGuard(i);
    if (refused) {
      await save({ autoExecute: false, executed: false, executionState: "refused", executionNotes: refused.slice(0, 300) }, `Execution lane: NOT carried out. ${refused}. It stays a filed deliverable; any outward step goes through the owner's approval queue.`);
      r.executions = [...(r.executions ?? []), { todoId: i.id, title: i.title, bot: bot.slug, state: "refused", summary: refused.slice(0, 200), records: 0 }];
      return "refused";
    }
    const out = await this.timedTurn(bot.id, threadFor(`do ${i.title}`), executePrompt(this.company, i, deliverable, { cycle: r.key, docId }), signal, EXEC_TURN_MS);
    const x = out.ok ? parseExecution(out.finalText) : undefined;
    const ids: NonNullable<AutoSpec["outcomeIds"]> = [];
    if (x && !x.outwardRefused && !x.kernelStopped && x.status !== "blocked") {
      for (const rec of x.records) { const id = await this.makeRecord(i, bot, rec, signal).catch(() => undefined); if (id) ids.push({ kind: rec.kind, id, title: rec.title }); }
    }
    // Outward steps the execution found go to the owner, exactly like a deliverable's.
    let queued = 0;
    if (x) for (const a of x.approvals) if (await this.queueApproval(i, bot, a, signal).catch(() => false)) queued++;
    const state = x ? executionState(x, ids.length) : "failed";
    const summary = x ? `${x.summary || "no summary"}${x.dropped.length ? ` (dropped: ${x.dropped.join("; ")})` : ""}`.slice(0, 300) : `the execution turn failed: ${(out.error ?? "no reply").slice(0, 200)}`;
    const executed = state === "executed" || state === "partial";
    await save({
      autoExecute: true, executed, executionState: state, executedResult: summary, executedBy: bot.slug, execAttempts: (i.auto.execAttempts ?? 0) + 1,
      ...(executed ? { executedAt: now, outcomeIds: ids, expected: x?.expected || undefined, outcomeChecked: false, outcome: "check next cycle" } : {}),
      ...(state === "refused" || state === "blocked" ? { executionNotes: summary } : {}),
    }, `Execution lane: ${state.toUpperCase()} by ${bot.name}. ${summary}${ids.length ? `\nMade in the company MIND: ${ids.map((d) => `${d.kind} "${d.title}" (${d.id})`).join("; ")}.` : ""}${x?.expected ? `\nExpected outcome (checked next cycle): ${x.expected}` : ""}${queued ? `\n${queued} outward step${queued === 1 ? "" : "s"} queued for the owner's approval; not performed.` : ""}${!executed && state === "failed" && (i.auto.execAttempts ?? 0) + 1 < EXEC_ATTEMPTS_MAX ? "\nIt is tried once more in a later cycle." : ""}`);
    r.executions = [...(r.executions ?? []), { todoId: i.id, title: i.title, bot: bot.slug, state, summary: summary.slice(0, 200), records: ids.length }];
    return state;
  }

  /** One record an execution prescribed, made in the company MIND by the cycle (internal only: a board to-do, a document, an entry). */
  private async makeRecord(src: BoardItem, bot: BotLite, rec: ExecRecord, signal: AbortSignal): Promise<string | undefined> {
    const tags = ["autopilot", "execution", bot.slug];
    if (rec.kind === "document") return this.saveDoc(rec.title, `# ${cleanTitle(rec.title)}\n\n${this.d.company} - made by the execution lane from "${cleanTitle(src.title)}" (board to-do ${src.id}), ${bot.name}, cycle ${this.report.key}.\n\n${rec.content}`, tags, signal);
    if (rec.kind === "entry") return this.remember(rec.title, `${rec.content}\n\n(${this.d.company} - execution of "${cleanTitle(src.title)}", board to-do ${src.id}, ${bot.name}, cycle ${this.report.key}.)`, tags, signal);
    if (this.titles.has(cleanTitle(rec.title).toLowerCase())) return undefined;
    const role = rec.role || bot.slug;
    const done = rec.done || `The next action written out in the company MIND as done, with what it produced.`;
    const spec: AutoSpec = { kind: "work", role, done, value: 4, effort: 2, outward: false, attempts: 0, cycle: this.report.key, execOf: src.id };
    const description = `${rec.content}\n\nDefinition of done: ${done}\nRole: ${role} · value 4/5 · effort 2/5\nFollow-on of "${cleanTitle(src.title)}" (board to-do ${src.id}), made by the execution lane, cycle ${this.report.key}. Internal work only.`;
    const made = await this.d.mind("todos", { action: "create", project_id: this.projectId, title: cleanTitle(rec.title), description: description.slice(0, 5000), priority: "high", spec: { autopilot: spec } }, signal);
    const id = idOf(made);
    if (id) { this.titles.add(cleanTitle(rec.title).toLowerCase()); this.report.created.push(rec.title); }
    return id;
  }

  /** v5: filed deliverables not carried out yet, a few per cycle, side by side. */
  private async executeBacklog(board: BoardItem[], bots: BotLite[], busy: Set<string>, signal: AbortSignal): Promise<void> {
    const due = executionBacklog(board, this.d.now(), undefined, busy);
    await Promise.allSettled(due.map(async (i) => {
      const bot = (i.auto.bot ? bots.find((b) => b.slug === i.auto.bot) : undefined) ?? pickBot(i.auto.role ?? "", `${i.title} ${i.description ?? ""}`, bots) ?? findCeo(bots);
      if (!bot || !i.auto.draftDoc) return;
      let body = await this.docText(i.auto.draftDoc, signal);
      if (!body.trim()) return;
      // The filed document carries a header the cycle wrote; the bot needs the deliverable itself.
      const h = body.indexOf("\n\n", body.indexOf("Board to-do"));
      if (/^# /.test(body) && h > 0) body = body.slice(h + 2);
      await this.execute(i, bot, body, i.auto.draftDoc, signal);
    }));
  }

  /**
   * v5 outcome check (measure step, next cycle): every record an earlier execution made is looked up again in the company MIND, and its
   * follow-on to-dos must be finished. Writes the verdict onto the executed item. Returns true when it changed the board.
   */
  private async checkOutcomes(board: BoardItem[], signal: AbortSignal): Promise<boolean> {
    const now = this.d.now();
    const due = outcomeDue(board, now);
    const byId = new Map(board.map((i) => [i.id, i]));
    const tally = { achieved: 0, missed: 0, pending: 0 };
    let changed = false;
    for (const i of due) {
      const checks: RecordCheck[] = [];
      for (const rec of i.auto.outcomeIds ?? []) {
        if (rec.kind === "todo") {
          const onBoard = byId.get(rec.id);
          if (onBoard) { checks.push({ ...rec, found: true, status: onBoard.status }); continue; }
          const j = await this.d.mind("todos", { action: "get", todo_id: rec.id }, signal).catch(() => undefined);
          const t = toBoardItem((j && typeof j === "object" && (j as { todo?: unknown }).todo) || j);
          checks.push({ ...rec, found: !!t, status: t?.status });
        } else if (rec.kind === "document") {
          checks.push({ ...rec, found: (await this.docText(rec.id, signal)).length > 0 });
        } else {
          const j = await this.d.mind("remember", { action: "get", item_id: rec.id }, signal).catch(() => undefined);
          checks.push({ ...rec, found: !!j && typeof j === "object" && !("error" in (j as Record<string, unknown>)) });
        }
      }
      const v = outcomeVerdict(checks, i.auto.executedAt ?? now, now);
      if (!v.checked) { tally.pending++; if (v.outcome === i.auto.outcome) continue; }
      else if (v.achieved) tally.achieved++; else tally.missed++;
      const auto: AutoSpec = { ...i.auto, outcome: `${v.outcome}${i.auto.expected ? ` (expected: ${i.auto.expected})` : ""}`.slice(0, 600), ...(v.checked ? { outcomeChecked: true, outcomeAchieved: !!v.achieved, outcomeAt: now } : {}) };
      await this.d.mind("todos", { action: "update", todo_id: i.id, spec: { ...i.spec, autopilot: auto } }, signal).catch(() => undefined);
      if (v.checked) await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} Outcome check: ${v.achieved ? "ACHIEVED" : "NOT ACHIEVED"}. ${auto.outcome}` }, signal).catch(() => undefined);
      i.auto = auto; i.spec = { ...i.spec, autopilot: auto };
      changed = true;
    }
    if (due.length) this.report.outcomesChecked = tally;
    return changed;
  }

  /** A reply the model's output limit cut off (an open ```markdown draft, no trailer) gets a continuation turn, stitched on. */
  private async finishCut(botId: string, thread: string, task: string, out: TurnOut, signal: AbortSignal): Promise<TurnOut> {
    let o = out;
    for (let n = 0; n < CONTINUE_MAX && o.ok && cutOff(o.finalText) && !signal.aborted; n++) {
      const more = await this.timedTurn(botId, thread, continuePrompt(task, o.finalText), signal, CONTINUE_TURN_MS);
      if (!more.ok || !more.finalText.trim()) break;
      o = { ...o, finalText: stitch(o.finalText, more.finalText) };
    }
    return o;
  }

  /** One grader turn (the CEO bot, its own thread per item). A reply without a verdict is retried once. */
  private async grade(i: BoardItem, body: string, flags: string[], signal: AbortSignal, attempt = 1, why: { error?: string } = {}): Promise<Grade | undefined> {
    const ceo = findCeo(this.d.bots());
    if (!ceo) return undefined;
    const prompt = gradePrompt({ company: this.d.company, title: i.title, done: doneFor(i), body, flags });
    const thread = threadFor(`grade ${attempt} ${i.title}`);
    const out = await this.timedTurn(ceo.id, thread, prompt, signal, this.d.gradeTimeoutMs ?? GRADE_TURN_MS);
    const g = out.ok ? parseGrade(out.finalText) : undefined;
    if (g || signal.aborted) { if (!out.ok) why.error = out.error ?? "the grader turn failed"; return g; }
    // No verdict: it answered without the grade block, ran past its turn limit, or the turn failed (Nov 30 cycles: graders still
    // checking claims at 9 minutes left items ungraded). One short retry without tools grades from the text, so the author gets
    // reasons to fix. Every turn starts fresh, so the retry carries the whole prompt.
    const again = await this.timedTurn(ceo.id, `${thread} retry`.slice(0, 60), quickGradePrompt(prompt), signal, GRADE_RETRY_MS);
    const g2 = again.ok ? parseGrade(again.finalText) : undefined;
    if (!g2) why.error = again.ok ? "the grader answered without a grade block" : again.error ?? out.error ?? "the grader turn failed";
    return g2;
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
  d: { mind: CycleDeps["mind"]; store: AutopilotStore; projectId: string; group?: GroupCtx },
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
