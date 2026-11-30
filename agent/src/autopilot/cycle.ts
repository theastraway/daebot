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
} from "./core.ts";
import type { Approval, AutoSpec, BoardItem, BotLite, CycleItemReport, CycleReport, PlannedItem, PromptCompany, WorkResult } from "./core.ts";
import type { AutopilotStore } from "./store.ts";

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
}

const THREAD_MAX = 60;
/** Approval items read for an owner decision per cycle. */
const DECIDE_MAX = 40;
/** Queue items the tidy pass may close per cycle (bounded work; the rest goes next cycle). */
const TIDY_MAX = 80;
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

  constructor(d: CycleDeps, mode: "cycle" | "report") {
    this.d = d;
    this.report = { key: cycleKey(mode, d.now(), d.tz), mode, created: [], queuedForApproval: [], items: [], handedBack: [], summary: "" };
    this.company.name = d.company;
  }

  get key(): string { return this.report.key; }

  async run(signal: AbortSignal, force = false): Promise<CycleReport> {
    const r = this.report;
    const claim = this.d.store.begin(r.key, this.d.now(), force);
    if (!claim.ok) { r.skipped = claim.why; r.summary = summarize(r); return r; }
    try {
      const bots = this.d.bots();
      const ceo = findCeo(bots);
      if (!ceo) throw new Error("this account has no CEO bot (a bot whose slug is ceo or ends in -ceo)");
      this.projectId = await this.ensureProject(signal);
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
      if (await this.tidyApprovals(board, bots, signal)) board = await this.board(signal);
      await this.decideApprovals(board, bots, signal);
      if (board.filter(isOpenWork).length < MIN_OPEN) {
        await this.plan(ceo, board, bots, signal);
        board = await this.board(signal);
      }
      const k = Math.max(1, Math.min(6, this.d.perCycle ?? this.d.store.data.perCycle ?? 3));
      const pick = (i: BoardItem) => pickBot(i.auto.role ?? "", `${i.title} ${i.description ?? ""}`, bots);
      this.titles = new Set(board.map((i) => i.title.trim().toLowerCase()));
      const chosen = selectNext(board, k, (i) => pick(i)?.id);
      const results = await Promise.allSettled(chosen.map((i) => this.work(i, pick(i)!, signal)));
      results.forEach((x, n) => { if (x.status === "rejected") r.items.push({ todoId: chosen[n].id, title: chosen[n].title, bot: pick(chosen[n])?.slug ?? "?", status: "error", summary: String((x.reason as Error)?.message ?? x.reason).slice(0, 200), approvals: 0 }); });
      r.summary = summarize(r);
      r.logId = await this.remember(`Company autopilot cycle ${cleanTitle(this.d.company)} ${r.key.slice(6).replace("T", " ")}:00`, cycleLog(this.d.company, r), ["autopilot", "cycle"], signal).catch(() => undefined);
      this.d.store.finish(r.key, this.d.now(), "done", r.summary);
      return r;
    } catch (e) {
      r.summary = `error: ${String((e as Error)?.message ?? e).slice(0, 300)}`;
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
    // to hide every decision past the first 10 items.
    const open = board.filter((i) => isApproval(i) && !i.auto.handled)
      .sort((x, y) => Number(y.status === "done") - Number(x.status === "done") || (x.createdAt ?? 0) - (y.createdAt ?? 0));
    for (const a of open.slice(0, DECIDE_MAX)) {
      let comments: string[] = [];
      try { comments = listOf(await this.d.mind("todos", { action: "thread", todo_id: a.id }, signal), "comments", "items").map((c) => String((c as Record<string, unknown>)?.body ?? "")); } catch { /* decide on status alone */ }
      const decision = approvalDecision(a, comments);
      if (decision === "pending") continue;
      const spec: AutoSpec = { ...a.auto, decided: decision, handled: true };
      if (decision === "approved") {
        const bot = bots.find((b) => b.slug === a.auto.bot) ?? findCeo(bots);
        if (bot) {
          const text = [
            `[Company autopilot] The owner APPROVED this step from your earlier work on the ${this.d.company} board:`,
            `action: ${a.auto.action ?? a.title.replace(APPROVAL_PREFIX, "")}`, a.auto.to ? `to: ${a.auto.to}` : "", a.auto.draft ? `draft:\n${a.auto.draft}` : "",
            "Prepare it for execution now: the final text and the exact recipient or place. If you have a tool that performs it, call it; the kernel holds every outward call for the owner's final \"send it\" in this thread. If you have no such tool, write the exact steps the owner takes. Do nothing else.",
          ].filter(Boolean).join("\n");
          await this.timedTurn(bot.id, threadFor(a.title.replace(APPROVAL_PREFIX, "")), text, signal).catch(() => undefined);
        }
        this.report.handedBack.push(a.title);
      }
      await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: spec } }, signal).catch(() => undefined);
      if (a.status !== "done") await this.d.mind("todos", { action: "complete", todo_id: a.id, notes: `${AUTO_TAG} ${decision} by the owner` }, signal).catch(() => undefined);
    }
  }

  /**
   * Clears the approval queue of what never needed the owner (items queued before the classifier, or by an older build):
   * "none"/"skip" replies, internal work (it goes back on the board as ordinary work for the bot that asked), and repeats of the
   * same setup ask or the same owner step. Only pending items are touched; anything the owner already decided is left alone.
   * Returns true when it changed the board.
   */
  private async tidyApprovals(board: BoardItem[], bots: BotLite[], signal: AbortSignal): Promise<boolean> {
    const pending = board.filter((i) => isApproval(i) && i.status !== "done" && !i.auto.decided && !i.auto.handled && !i.auto.dismissed)
      .sort((x, y) => (x.createdAt ?? 0) - (y.createdAt ?? 0));
    const kept = new Map<string, BoardItem>();
    const titles = board.filter((i) => !isApproval(i)).map((i) => i.title);
    let changed = 0;
    for (const a of pending) {
      if (changed >= TIDY_MAX) break;
      const action = a.auto.action ?? a.title.replace(APPROVAL_PREFIX, "");
      const cls = classifyApproval({ action, to: a.auto.to, why: a.auto.why });
      let why: AutoSpec["dismissed"] | undefined;
      let note = "";
      if (cls === "noop") { why = "noop"; note = "not a decision (the bot had nothing to ask)"; }
      else if (cls === "internal") {
        why = "internal"; note = "internal work, no owner needed: moved to the board as ordinary work";
        if (!titles.some((t) => sameWork(t, action))) {
          const bot = bots.find((b) => b.slug === a.auto.bot);
          await this.createItem({ title: action, description: [a.auto.why ? `Why: ${a.auto.why}` : "", a.auto.draft ? `Draft from the bot:\n${a.auto.draft}` : ""].filter(Boolean).join("\n\n") || `Asked by ${a.auto.bot ?? "a bot"}.`, done: "Done by the team itself; no owner approval needed (internal work).", role: bot?.slug ?? a.auto.bot ?? "ceo", value: 3, effort: 2, priority: "medium", outward: false }, signal).catch(() => undefined);
          titles.push(action);
        }
      } else {
        const k = cls === "setup" ? `setup:${setupTopic(action)}` : `owner:${normTitle(action)}|${(a.auto.to ?? "").toLowerCase().trim()}`;
        const first = kept.get(k);
        if (!first) { kept.set(k, a); continue; }
        why = "duplicate"; note = `same ask as "${first.title}" (to-do ${first.id}), which stays in the queue`;
      }
      await this.d.mind("todos", { action: "update", todo_id: a.id, spec: { ...a.spec, autopilot: { ...a.auto, dismissed: why, handled: true } } }, signal).catch(() => undefined);
      await this.d.mind("todos", { action: "complete", todo_id: a.id, notes: `${AUTO_TAG} closed: ${note}. Not approved and nothing was executed.` }, signal).catch(() => undefined);
      this.report.tidied = (this.report.tidied ?? 0) + 1;
      changed++;
    }
    return changed > 0;
  }

  private async queueApproval(source: BoardItem, bot: BotLite, a: Approval, signal: AbortSignal): Promise<boolean> {
    const id = await queueApprovalTodo({ mind: this.d.mind, store: this.d.store, projectId: this.projectId }, { id: source.id, title: source.title }, bot, a, this.report.key, signal);
    if (id) this.report.queuedForApproval.push(a.action);
    return !!id;
  }

  // ---------------------------------------------------------------- planning
  private async plan(ceo: BotLite, board: BoardItem[], bots: BotLite[], signal: AbortSignal): Promise<void> {
    const want = Math.max(2, Math.min(5, MIN_OPEN + 1 - board.filter(isOpenWork).length));
    const text = planPrompt(this.company, { board, roster: bots, cycle: this.report.key, want, lastCycle: this.d.store.lastDone("cycle")?.summary });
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
  private async work(i: BoardItem, bot: BotLite, signal: AbortSignal): Promise<void> {
    const r = this.report;
    if (i.status === "open") await this.d.mind("todos", { action: "start", todo_id: i.id }, signal).catch(() => undefined);
    await this.d.mind("todos", { action: "comment", todo_id: i.id, body: `${AUTO_TAG} Delegated to ${bot.name} (${bot.slug}) in cycle ${r.key}.` }, signal).catch(() => undefined);
    const text = workPrompt(this.company, i, { cycle: r.key, previous: i.auto.last }) + (i.auto.outward ? "\n\nThis item ends in an outward step: prepare everything (the full draft, the recipient) and put that step in an APPROVAL NEEDED block. Do not perform it." : "");
    const out = await this.timedTurn(bot.id, threadFor(i.title), text, signal);
    const res: WorkResult = out.ok ? parseResult(out.finalText) : { status: "blocked", summary: `the turn failed: ${(out.error ?? "no reply").slice(0, 200)}`, body: "", approvals: [], kernelStopped: false };
    const row: CycleItemReport = { todoId: i.id, title: i.title, bot: bot.slug, status: res.status, summary: res.summary, approvals: 0 };
    // Deliverable review, fact-check: figures with legal or tax meaning need a primary source beside them. A yellow flag, never a block.
    const flags = res.status !== "blocked" ? factCheckFlags(res.body) : [];
    if (flags.length) row.factCheck = flags.length;
    const flagNote = flags.length ? `> FACT-CHECK FLAG: ${flags.length} figure${flags.length === 1 ? "" : "s"} with legal or tax meaning ${flags.length === 1 ? "has" : "have"} no primary source next to ${flags.length === 1 ? "it" : "them"}. Do not rely on ${flags.length === 1 ? "it" : "them"} until the fact-check item on the board is done:\n${flags.map((f) => `> - ${f}`).join("\n")}\n\n` : "";
    // The deliverable goes into the company MIND (the bot's own writes land in its bot MIND; the company needs it in main).
    if (res.status !== "blocked" && res.body.length >= 300) {
      row.docId = await this.saveDoc(cleanTitle(i.title), `# ${cleanTitle(i.title)}\n\n${this.d.company} - produced by ${bot.name} for the company autopilot, cycle ${r.key}. Board to-do ${i.id}.\n\n${flagNote}${res.body}`, ["autopilot", "deliverable", bot.slug, ...(flags.length ? ["fact-check-needed"] : [])], signal).catch(() => undefined);
    }
    if (flags.length && !i.title.startsWith(FACT_CHECK_PREFIX.trim())) {
      const fc = factCheckItem(cleanTitle(i.title), row.docId, flags);
      if (!this.titles.has(cleanTitle(fc.title).toLowerCase())) {
        this.titles.add(cleanTitle(fc.title).toLowerCase());
        await this.createItem({ title: fc.title, description: fc.description, done: fc.done, role: bot.slug, value: 4, effort: 1, priority: "high", outward: false }, signal).catch(() => undefined);
      }
    }
    for (const a of res.approvals) if (await this.queueApproval(i, bot, a, signal).catch(() => false)) row.approvals++;
    if (res.kernelStopped && !res.approvals.length) {
      if (await this.queueApproval(i, bot, { action: `Outward step held by the kernel in ${bot.name}'s thread`, to: "", draft: "", why: `${res.summary}. Open the thread "${threadFor(i.title)}" to see it and answer there.` }, signal).catch(() => false)) row.approvals++;
    }
    const attempts = (i.auto.attempts ?? 0) + 1;
    const spec: AutoSpec = { ...i.auto, kind: "work", attempts, bot: bot.slug, last: `${res.status}: ${res.summary}`.slice(0, 300) };
    await this.d.mind("todos", { action: "update", todo_id: i.id, spec: { ...i.spec, autopilot: spec } }, signal).catch(() => undefined);
    const note = `${AUTO_TAG} ${bot.name}: ${res.status.toUpperCase()}. ${res.summary}${row.docId ? ` Deliverable: MIND document ${row.docId}.` : ""}${row.approvals ? ` ${row.approvals} step${row.approvals === 1 ? "" : "s"} queued for the owner's approval.` : ""}${flags.length ? ` Fact-check flag: ${flags.length} legal or tax figure${flags.length === 1 ? "" : "s"} without a primary source; a fact-check item is on the board.` : ""}`;
    await this.d.mind("todos", { action: "comment", todo_id: i.id, body: note.slice(0, 4000) }, signal).catch(() => undefined);
    if (res.status === "done" && !(i.auto.outward && !row.approvals)) {
      if (i.auto.outward) await this.d.mind("todos", { action: "update", todo_id: i.id, status: "blocked", notes: "Prepared; waiting on the owner's approval (see the Approval needed to-do)." }, signal).catch(() => undefined);
      else await this.d.mind("todos", { action: "complete", todo_id: i.id, notes: res.summary }, signal).catch(() => undefined);
    } else if (res.status === "blocked" && attempts >= 2) {
      await this.d.mind("todos", { action: "update", todo_id: i.id, status: "blocked" }, signal).catch(() => undefined);
    }
    r.items.push(row);
  }

  // ---------------------------------------------------------------- plumbing
  private async timedTurn(botId: string, thread: string, text: string, outer: AbortSignal): Promise<TurnOut> {
    const ac = new AbortController();
    const stop = () => ac.abort();
    outer.addEventListener("abort", stop, { once: true });
    const limit = this.d.turnTimeoutMs ?? 10 * 60_000;
    let timer: NodeJS.Timeout | undefined;
    // The abort asks the turn to stop; the race makes sure the cycle moves on even if a turn ignores it (a hung turn never hangs the cycle).
    const late = new Promise<TurnOut>((resolve) => { timer = setTimeout(() => { stop(); setTimeout(() => resolve({ ok: false, finalText: "", threadId: "", error: `no answer within ${Math.max(1, Math.round(limit / 60_000))} minutes` }), Math.min(15_000, limit)); }, limit); });
    try {
      const out = await Promise.race([this.d.turn(botId, thread, text, ac.signal), late]);
      // An aborted or empty turn is a failure, never an empty success.
      const t = out.finalText.trim();
      if (out.ok && (!t || t === "[aborted]")) return { ...out, ok: false, error: t ? "the turn was stopped before it answered" : "the turn ended without an answer" };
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
  d: { mind: CycleDeps["mind"]; store: AutopilotStore; projectId: string },
  source: { id: string; title: string }, bot: BotLite, a: Approval, cycle: string, signal?: AbortSignal,
): Promise<string | undefined> {
  const cls = classifyApproval(a);
  if (cls === "noop") return undefined;
  if (cls === "internal") {
    // Internal work never waits on the owner: it goes on the board as ordinary work for the bot that asked (once).
    const wkey = approvalKey({ action: `work:${a.action}`, to: "", draft: "", why: "" }, bot.slug);
    if (d.store.hasApproval(wkey)) return undefined;
    const spec: AutoSpec = { kind: "work", role: bot.slug, done: "Done by the team itself; no owner approval needed (internal work).", value: 3, effort: 2, outward: false, attempts: 0, cycle };
    const made = await d.mind("todos", { action: "create", project_id: d.projectId, title: cleanTitle(a.action).slice(0, 140), description: [`Asked by ${bot.name} (${bot.slug}) while working on: ${source.title}`, a.why ? `Why: ${a.why}` : "", a.draft ? `Draft:\n${a.draft}` : ""].filter(Boolean).join("\n").slice(0, 5000), priority: "medium", spec: { autopilot: spec } }, signal);
    const wid = idOf(made);
    if (wid) d.store.noteApproval(wkey, wid);
    return undefined;
  }
  // A setup ask (connect a mailbox, GitHub, a community channel) is one queue item per topic, whoever asks and however it is worded.
  const key = cls === "setup" ? approvalKey({ action: `setup:${setupTopic(a.action)}`, to: "", draft: "", why: "" }, "setup") : approvalKey(a, source.id);
  if (d.store.hasApproval(key)) return undefined;
  const title = cleanTitle(`${APPROVAL_PREFIX}${a.action}`).slice(0, 140);
  const description = [`Requested by ${bot.name} (${bot.slug}) while working on: ${source.title}`, a.to ? `To: ${a.to}` : "", a.why ? `Why: ${a.why}` : "", a.draft ? `Draft:\n${a.draft}` : "", "", "Approve: mark this to-do done. Reject: comment \"reject\". The autopilot never performs it without your approval."].filter((x) => x !== undefined).join("\n");
  const spec: AutoSpec = { kind: "approval", action: a.action, to: a.to, draft: a.draft.slice(0, 3000), why: a.why, source: source.id, bot: bot.slug, key, cycle };
  const made = await d.mind("todos", { action: "create", project_id: d.projectId, title, description: description.slice(0, 5000), priority: "high", spec: { autopilot: spec } }, signal);
  const id = idOf(made);
  if (!id) return undefined;
  await d.mind("todos", { action: "update", todo_id: id, status: "blocked" }, signal).catch(() => undefined);
  d.store.noteApproval(key, id);
  return id;
}

export function runCycle(d: CycleDeps, mode: "cycle" | "report", signal: AbortSignal, force = false): Promise<CycleReport> {
  return new Cycle(d, mode).run(signal, force);
}
