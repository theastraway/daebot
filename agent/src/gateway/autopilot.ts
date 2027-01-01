// Company autopilot, gateway side: runs a cycle for an owner (the routine runner calls `run`), and the REST under /autopilot that the
// owner (the signed-in company account) uses to turn it on, run it, read it and decide approvals.
//
//   GET  /autopilot                    status: CEO bot, routines, board project, goals doc, recent cycles, pending approvals
//   POST /autopilot/enable             {cycle?: cron, report?: cron, tz?} creates or turns on the two routines on the CEO bot
//   POST /autopilot/disable            turns both off (nothing is deleted)
//   POST /autopilot/run                {mode?: "cycle"|"report"|"scorecard", force?: true} runs one now (recorded like any routine run)
//   PUT  /autopilot/config             {goalsDocId?, perCycle?, ownerGroup?, kpi?: {sites?, health?, flags?, feeds?: [{label, url}], repos?: ["owner/name"], missing?: [..], exports?: true, covered?: ["topic: how"]}}
//                                      (ownerGroup, v4: the companies of one owner share ONE setup ask per topic; "" leaves the group)
//                                      (the measure step's read-only KPI sources; public https URLs only)
//   POST /autopilot/approvals/<todo>   {decision: "approve"|"reject", note?} records the owner's decision (the next cycle acts on it)
//   GET  /autopilot/digest             the owner's decisions today: top 5 with a recommended pick, setup asks, the rest (?format=html:
//                                      the same as a page with one-tap Approve / Reject buttons)
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Principal } from "../auth/users.ts";
import { APPROVAL_PREFIX, BOARD_LIMIT, LAUNCH_PROJECT_TITLE, PROJECT_TITLE, cycleKey, findCeo, isApproval, parseApprovals, toBoardItem } from "../autopilot/core.ts";
import { digestEntries } from "../autopilot/decisions.ts";
import type { DigestEntry } from "../autopilot/decisions.ts";
import type { AutopilotMode, BotLite, CycleReport } from "../autopilot/core.ts";
import { LANE_ROUTINE_PREFIX, queueApprovalTodo, runCycle } from "../autopilot/cycle.ts";
import type { InstructionsAccess, LaneRoutine, RoutineAccess } from "../autopilot/cycle.ts";
import { AutopilotStore, RESUMED_AFTER_DEPLOY_NOTE, RESUMED_NOTE } from "../autopilot/store.ts";
import { cleanSources, feedSecretFor } from "../autopilot/kpi.ts";
import { OwnerGroups, cleanGroup } from "../autopilot/owner.ts";
import { BatchStore, batchConfig, batchTick } from "../autopilot/batch.ts";
import type { BatchConfig, Bounced, CompanyDecisions } from "../autopilot/batch.ts";
import type { GroupCtx } from "../autopilot/cycle.ts";
import { classifyApproval, coveredTopics, setupTopic } from "../autopilot/core.ts";
import type { RoutineRunner, TurnResult } from "../routines/runner.ts";
import { RoutineError } from "../routines/store.ts";
import type { RoutineHub, Routine } from "../routines/store.ts";
import { capSet, USER_CACHE_CAP } from "./bounded.ts";

export const AUTOPILOT_CYCLE_NAME = "Company autopilot";
export const AUTOPILOT_REPORT_NAME = "End-of-day report";
export const DEFAULT_CYCLE_CRON = "0 8,12,16 * * *";
export const DEFAULT_REPORT_CRON = "30 17 * * *";
export const AUTOPILOT_SCORECARD_NAME = "Weekly KPI scorecard";
/** Monday 07:00 in the company's time zone (v4). */
export const DEFAULT_SCORECARD_CRON = "0 7 * * 1";
const SCORECARD_PROMPT = "Weekly KPI scorecard: compare this week's KPI snapshots with last week's (up, down or flat, with both numbers and the source) and file it as a document in the company MIND. Read-only.";
const BRIEF_LINE = "Also include the company autopilot: the to-dos titled \"Approval needed\" in the Company Autopilot project that are still waiting on the owner (one line each: what, to whom), and the newest end-of-day report.";

export interface AutopilotDeps {
  hub: RoutineHub;
  runner: () => RoutineRunner;
  runTurn(a: { owner: string; botId: string; thread: string; text: string; signal: AbortSignal; fresh: true; lane?: "autopilot" }): Promise<TurnResult>;
  /** One MIND call with the owner's own key. Returns the raw text the MIND client gives back (JSON as text). */
  mindCall?(owner: string, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string>;
  /** MIND REST with the owner's own key (the measure step reads GitHub through the company's MIND GitHub connection). */
  mindRest?(owner: string, method: "GET" | "POST", path: string, body?: unknown, signal?: AbortSignal): Promise<unknown>;
  bots(owner: string): BotLite[] | undefined;
  /** v7.3: the owner's own bots' instructions (DAEBOT.md) for the execution lane's "instructions" kind. Absent: not executed. */
  instructions?(owner: string): InstructionsAccess | undefined;
  username(owner: string): string;
  readJson(req: IncomingMessage): Promise<Record<string, unknown>>;
  sendJson(res: ServerResponse, status: number, body: unknown): void;
  tz?: string;
  now?: () => number;
  turnTimeoutMs?: number;
  /** v3 quality gate on deliverables (default on). */
  gate?: boolean;
  /** Measure step: real KPIs each cycle, read-only (default on). */
  kpi?: boolean;
  fetchImpl?: typeof fetch;
  /** AUTOPILOT_KPI_FEED_SECRETS (JSON {"<owner>": {"<host>": "<secret>"}}); tests pass their own. Default: the process env. */
  kpiFeedSecrets?: string;
  /** v8 owner batch: AUTOPILOT_OWNER_BATCH (see src/autopilot/batch.ts); tests pass their own. Default: the process env. */
  ownerBatch?: string;
  /** v8: the owner id of a MIND username, and whether that owner has a MIND key here (the batch inbox must have signed in once). */
  ownerOf?(username: string): string;
  canCall?(owner: string): boolean;
  log?(line: string): void;
}

const parse = (t: string): unknown => { try { return JSON.parse(t); } catch { return t; } };

/**
 * A KPI feed's bearer secret for one owner: AUTOPILOT_KPI_FEED_SECRETS is keyed by the company's MIND username (the owner itself is an
 * internal u_ id) and the feed's exact host. Never in the company config.
 */
export function feedSecretOf(d: Pick<AutopilotDeps, "username" | "kpiFeedSecrets">, owner: string, url: string): string | undefined {
  return feedSecretFor(d.kpiFeedSecrets ?? process.env.AUTOPILOT_KPI_FEED_SECRETS, d.username(owner), url);
}

/** How many autopilot runs may be going before an interrupted one is resumed, and the reason given to the ones that wait. */
export const RESUME_MAX_RUNNING = 2;
export const RESUME_WAITING = "waiting for a free place";
/** How many times one company's mode may be resumed inside the resume window. On 2026-12-28 each deploy cut the resumed runs again and
 * every restart started them over, so each company ran its 08:00 cycle 12 to 17 times (about $14 of extra model calls). A run cut off
 * after it was already resumed once is closed, and the next scheduled cycle does the work. */
export const RESUME_MAX_PER_WINDOW = 1;
export const RESUME_ALREADY = "already resumed once in the last 3 hours; the next scheduled run picks it up";
/**
 * Jan 1 2027: a cycle a DEPLOY stopped (clean SIGTERM, stoppedAt on the record) resumes up to this many times per mode in the window.
 * That day daebot prod deployed 6+ times (other workers' releases) and 7 Wick cycles died, because the one-resume budget above was meant
 * for crash loops. A deploy is not a crash loop: the old process exits on purpose and nothing it ran caused it. Each resumed run only
 * redoes the in-flight item (finished items are already on the board). Crash-killed cycles keep RESUME_MAX_PER_WINDOW.
 */
export const RESUME_MAX_AFTER_DEPLOY = 6;
export const RESUME_DEPLOY_ALREADY = `already resumed ${RESUME_MAX_AFTER_DEPLOY} times after deploys in the last 3 hours; the next scheduled run picks it up`;

export function createAutopilot(d: AutopilotDeps) {
  const now = d.now ?? Date.now;
  const tz = d.tz ?? "America/New_York";
  const stores = new Map<string, AutopilotStore>();
  const forced = new Set<string>();
  const storeOf = (owner: string): AutopilotStore => { let s = stores.get(owner); if (!s) { s = new AutopilotStore(d.hub.dir, owner); stores.set(owner, s); } return s; };
  const groups = new OwnerGroups(d.hub.dir);
  /** v4: the owner group of a company (PUT /autopilot/config {ownerGroup}), or none. */
  const groupOf = (owner: string): GroupCtx | undefined => {
    const g = storeOf(owner).data.ownerGroup;
    return g ? { reg: groups, group: g, owner, company: d.username(owner), now } : undefined;
  };
  const mind = (owner: string) => async (tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> => {
    if (!d.mindCall) throw new Error("this deployment has no MIND access for the autopilot");
    return parse(await d.mindCall(owner, tool, args, signal));
  };

  /**
   * v5: the execution lane's routine access for an owner: add an internal routine on one of the company's bots (timed, the cycle's time
   * zone, its own thread), count the ones the lane added on that bot, read a routine's runs (only the owner's own routines).
   */
  const laneView = (botId: string, r: Routine): LaneRoutine => ({ id: r.id, botId, name: r.name, prompt: r.prompt ?? "", expression: r.timing?.expression, enabled: r.enabled === true, timed: r.kind === "timed", locked: !!r.autopilot || !!r.builtin });
  const laneRoutines = (owner: string): RoutineAccess => ({
    add: (botId, r) => d.hub.book(owner, botId).add({ name: r.name, kind: "timed", expression: r.expression, tz, enabled: true, thread: "Autopilot: routines", prompt: r.prompt }).id,
    count: (botId) => d.hub.book(owner, botId).list().filter((x) => x.name.startsWith(LANE_ROUTINE_PREFIX)).length,
    status: (id, since) => {
      const f = d.hub.find(id);
      if (!f || f.book.owner !== owner) return null;
      return { runs: (f.routine.runs ?? []).filter((x) => x.at >= since).length, lastStatus: f.routine.lastStatus, enabled: f.routine.enabled };
    },
    // v7: change an EXISTING routine on one of the company's own bots. The autopilot's own routines and built-ins are locked.
    list: (botIds) => botIds.flatMap((botId) => d.hub.book(owner, botId).list().map((r) => laneView(botId, r))),
    find: (ref, botIds) => {
      const want = ref.trim().replace(/^["'`]|["'`]$/g, "");
      for (const botId of botIds) {
        const r = d.hub.book(owner, botId).list().find((x) => x.id === want || x.name.toLowerCase() === want.toLowerCase());
        if (r) return laneView(botId, r);
      }
      return null;
    },
    update: (id, patch) => {
      const f = d.hub.find(id);
      if (!f || f.book.owner !== owner) throw new Error("not this company's routine");
      if (f.routine.autopilot || f.routine.builtin) throw new Error("the autopilot's own and built-in routines are not changed by the lane");
      f.book.update(id, patch, tz);
    },
  });

  /** One cycle (or report) for an owner. The routine runner calls this; so does /autopilot/run through the runner. */
  async function run(owner: string, mode: AutopilotMode, signal: AbortSignal): Promise<CycleReport> {
    const force = forced.delete(`${owner}|${mode}`);
    return runCycle({
      company: d.username(owner), tz, store: storeOf(owner), mind: mind(owner), now,
      bots: () => d.bots(owner) ?? [],
      // v7.5: the cycle's own turns carry lane "autopilot" (bot_manage then allows append_instructions on a same-account bot, logged).
      turn: (botId, thread, text, sig) => d.runTurn({ owner, botId, thread, text, signal: sig, fresh: true, lane: "autopilot" }),
      turnTimeoutMs: d.turnTimeoutMs, gate: d.gate ?? true,
      kpi: d.kpi ?? true, fetchImpl: d.fetchImpl,
      mindRest: d.mindRest ? (method, path, body, sig) => d.mindRest!(owner, method, path, body, sig) : undefined,
      // KPI feed secrets: gateway env only, keyed by the company's MIND username (owner is an internal u_ id) and the feed's exact host.
      feedSecret: (url) => feedSecretOf(d, owner, url),
      group: groupOf(owner),
      routines: laneRoutines(owner),
      instructions: d.instructions?.(owner),
      // The credit gate: GET /credits with the owner's key (free). No balance in the answer: unknown, and the cycle runs.
      credits: d.mindRest ? async (sig) => {
        const j = await d.mindRest!(owner, "GET", "/credits", undefined, sig) as Record<string, unknown> | undefined;
        const v = j?.credits_balance ?? j?.credits_remaining;
        return v !== undefined && v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
      } : undefined,
    }, mode, signal, force);
  }

  /**
   * A bot's scheduled routine (not an autopilot one) finished: every APPROVAL NEEDED block in its reply becomes an "Approval needed" to-do on
   * the Company Autopilot board, exactly like a delegated item's. Only for an owner whose autopilot board exists (the autopilot made it);
   * otherwise the reply stays in the routine thread as before. Never throws. Returns how many were queued.
   */
  async function routineApprovals(owner: string, botId: string, thread: string, text: string, signal?: AbortSignal): Promise<number> {
    try {
      const approvals = parseApprovals(text ?? "");
      const projectId = storeOf(owner).data.projectId;
      if (!approvals.length || !projectId || !d.mindCall) return 0;
      const bot = (d.bots(owner) ?? []).find((b) => b.id === botId);
      if (!bot) return 0;
      let n = 0;
      const key = cycleKey("cycle", now(), tz).replace(/^cycle:/, "routine:");
      for (const a of approvals) {
        const id = await queueApprovalTodo({ mind: mind(owner), store: storeOf(owner), projectId, group: groupOf(owner) }, { id: `routine:${thread}`.slice(0, 120), title: `routine "${thread}"` }, bot, a, key, signal).catch(() => undefined);
        if (id) n++;
      }
      return n;
    } catch { return 0; }
  }

  /**
   * The company's autopilot projects in MIND (Company Autopilot and the Launch checklist) as Daebot Studio project rows, so they show on
   * the Studio Projects board beside the task-board projects. Cached a minute per owner; any MIND failure gives what the cache had (or none).
   */
  const projCache = new Map<string, { at: number; rows: { id: string; name: string; total: number; done: number; working: number; waiting: number; next: number }[] }>();
  async function boardProjects(owner: string, signal?: AbortSignal): Promise<{ id: string; name: string; total: number; done: number; working: number; waiting: number; next: number }[]> {
    const hit = projCache.get(owner);
    if (hit && now() - hit.at < 60_000) return hit.rows;
    if (!d.mindCall) return [];
    try {
      const call = mind(owner);
      const wsj = await call("workspaces", { action: "list" }, signal) as Record<string, unknown>;
      const ws = (Array.isArray(wsj?.workspaces) ? wsj.workspaces : []) as Record<string, unknown>[];
      const personal = ws.find((w) => String(w.workspace_id ?? "").startsWith("ws_personal_")) ?? ws[0];
      if (!personal) return [];
      const pj = await call("projects", { action: "list", workspace_id: String(personal.workspace_id ?? personal.id) }, signal) as Record<string, unknown>;
      const want = new Set([PROJECT_TITLE.toLowerCase(), LAUNCH_PROJECT_TITLE.toLowerCase()]);
      const ps = ((Array.isArray(pj?.projects) ? pj.projects : []) as Record<string, unknown>[]).filter((p) => want.has(String(p.title ?? "").trim().toLowerCase()));
      const rows = [];
      for (const p of ps) {
        const id = String(p.project_id ?? p.item_id ?? "");
        if (!id) continue;
        const tj = await call("todos", { action: "list", project_id: id, limit: BOARD_LIMIT }, signal) as Record<string, unknown>;
        const items = (Array.isArray(tj?.todos) ? tj.todos : []).map(toBoardItem).filter((i): i is NonNullable<typeof i> => !!i);
        rows.push({ id, name: String(p.title).trim(), total: items.length, done: items.filter((i) => i.status === "done").length,
          working: items.filter((i) => i.status === "in_progress").length, waiting: items.filter((i) => i.status === "blocked").length, next: items.filter((i) => i.status === "open").length });
      }
      capSet(projCache, owner, { at: now(), rows }, USER_CACHE_CAP);
      return rows;
    } catch { return hit?.rows ?? []; }
  }

  /** The owner's open decisions right now (the live digest): top 5 decisions, the setup asks, the rest. */
  async function digest(owner: string, signal?: AbortSignal): Promise<{ date: string; top: DigestEntry[]; setup: DigestEntry[]; rest: DigestEntry[]; ownerOpen: number; docId: string | null; children: Record<string, { action: string; to?: string }[]> }> {
    const st = storeOf(owner).data;
    const pid = st.projectId;
    const empty = { date: st.digestDate ?? "", top: [], setup: [], rest: [], ownerOpen: 0, docId: st.digestDocId ?? null, children: {} };
    if (!pid || !d.mindCall) return empty;
    const j = await mind(owner)("todos", { action: "list", project_id: pid, limit: BOARD_LIMIT }, signal) as Record<string, unknown>;
    const board = (Array.isArray(j?.todos) ? j.todos : []).map(toBoardItem).filter((i): i is NonNullable<typeof i> => !!i);
    const all = digestEntries(board, now());
    const decisions = all.filter((e) => e.theme !== "setup");
    const children: Record<string, { action: string; to?: string }[]> = {};
    for (const i of board) if (i.auto.packet && Array.isArray(i.auto.children)) children[i.id] = i.auto.children.map((c) => ({ action: c.action, to: c.to }));
    // Dec 13 2026 (to-do b284c037): a setup ask whose topic the operator already wired (kpi.covered) is never listed as a sign-in for the
    // owner; the next cycle closes it on the board with the reason.
    const cov = coveredTopics(st.kpi?.covered, []);
    const setup = all.filter((e) => e.theme === "setup" && !cov.has(setupTopic(e.title.replace(APPROVAL_PREFIX, ""))));
    return { date: st.digestDate ?? "", top: decisions.slice(0, 5), setup, rest: decisions.slice(5), ownerOpen: decisions.length, docId: st.digestDocId ?? null, children };
  }

  /** Registers the company's open setup asks (one per topic, oldest first) as its group's asks; returns the topics now held. */
  async function registerAsks(owner: string, signal?: AbortSignal): Promise<string[]> {
    const g = groupOf(owner);
    const pid = storeOf(owner).data.projectId;
    if (!g || !pid || !d.mindCall) return [];
    const j = await mind(owner)("todos", { action: "list", project_id: pid, limit: BOARD_LIMIT }, signal) as Record<string, unknown>;
    const board = (Array.isArray(j?.todos) ? j.todos : []).map(toBoardItem).filter((i): i is NonNullable<typeof i> => !!i)
      .filter((i) => isApproval(i) && i.status !== "done" && !i.auto.decided && !i.auto.dismissed && !i.auto.handled && i.auto.theme === "setup")
      .sort((x, y) => (x.createdAt ?? 0) - (y.createdAt ?? 0));
    const held: string[] = [];
    for (const i of board) {
      const action = i.auto.action ?? i.title.replace(APPROVAL_PREFIX, "");
      if (classifyApproval({ action }) !== "setup" && !/^\W*(connect|reconnect|share)\b/i.test(action)) continue;
      const topic = setupTopic(action);
      const a = groups.register(g.group, topic, { owner, company: g.company, todoId: i.id, at: now() });
      if (a.owner === owner && !held.includes(topic)) held.push(topic);
    }
    return held;
  }

  function ceoOf(owner: string): BotLite | undefined { return findCeo(d.bots(owner) ?? []); }
  function routinesOf(owner: string, ceo: BotLite): { cycle?: Routine; report?: Routine; scorecard?: Routine } {
    const list = d.hub.book(owner, ceo.id).list();
    return { cycle: list.find((r) => r.autopilot === "cycle"), report: list.find((r) => r.autopilot === "report"), scorecard: list.find((r) => r.autopilot === "scorecard") };
  }

  /**
   * v4: every autopilot that is on gets the weekly KPI scorecard routine (Monday 07:00, the cycle's time zone), once. Run at start-up
   * (beside resumeInterrupted); an autopilot that is off is left alone, and an existing scorecard routine is never changed.
   */
  function ensureScorecards(): { owner: string; added: boolean }[] {
    const out: { owner: string; added: boolean }[] = [];
    for (const book of d.hub.all()) {
      const list = book.list();
      const cycle = list.find((r) => r.autopilot === "cycle");
      if (!cycle || !cycle.enabled || list.some((r) => r.autopilot === "scorecard")) continue;
      try {
        book.add({ name: AUTOPILOT_SCORECARD_NAME, kind: "timed", expression: DEFAULT_SCORECARD_CRON, tz: cycle.timing?.tz ?? tz, enabled: true, autopilot: "scorecard", thread: "Autopilot: scorecards", prompt: SCORECARD_PROMPT });
        out.push({ owner: book.owner, added: true });
      } catch { out.push({ owner: book.owner, added: false }); }
    }
    return out;
  }

  /**
   * Records the OWNER's decision on one company approval (the signed-in company itself, or v8 its owner batch). The next cycle hands an
   * approved step back to its bot. "not_approval": the id is not an autopilot approval; "closed": it was already decided or done.
   */
  async function recordDecision(owner: string, todoId: string, decision: "approved" | "rejected", note: string, signal?: AbortSignal, o: { onlyOpen?: boolean } = {}): Promise<"ok" | "not_approval" | "closed"> {
    const call = mind(owner);
    const j = await call("todos", { action: "get", todo_id: todoId }, signal) as Record<string, unknown>;
    const item = toBoardItem((j && typeof j === "object" && (j as any).todo) || j);
    if (!item || !isApproval(item)) return "not_approval";
    // The batch never overrides a decision already taken elsewhere (the company's own page, the CEO, a closed or merged item).
    if (o.onlyOpen && (item.status === "done" || item.auto.decided || item.auto.dismissed || item.auto.handled)) return "closed";
    await call("todos", { action: "update", todo_id: item.id, spec: { ...item.spec, autopilot: { ...item.auto, decided: decision } } }, signal);
    await call("todos", { action: "comment", todo_id: item.id, body: `${decision === "approved" ? "Approved" : "Rejected"} by the owner.${note ? ` ${note}` : ""}` }, signal).catch(() => undefined);
    return "ok";
  }

  /** v8: a company's open decisions for the owner batch: the live digest (top + rest) with each approval's recipient and draft. */
  async function companyDecisions(owner: string, company: string, signal?: AbortSignal): Promise<CompanyDecisions> {
    const dg = await digest(owner, signal);
    const drafts: CompanyDecisions["drafts"] = {};
    for (const p of await pendingApprovals(owner, signal)) drafts[String(p.todoId)] = { to: String(p.to ?? ""), draft: String(p.draft ?? "") };
    return { owner, company, entries: [...dg.top, ...dg.rest], children: dg.children, drafts, setup: dg.setup };
  }

  /**
   * Dec 12 2026 (gate.ts): a decision the owner batch's quality gate stopped goes back to its company's board, never to the owner. The
   * approval is closed with the reason (not approved, nothing executed). A duplicate links the decision it was merged into; any other
   * reject becomes a board work item for the bot that asked, to redo the ask properly (or drop it).
   */
  async function bounceDecision(b: Bounced, signal?: AbortSignal): Promise<boolean> {
    const call = mind(b.owner);
    const j = await call("todos", { action: "get", todo_id: b.todoId }, signal) as Record<string, unknown>;
    const item = toBoardItem((j && typeof j === "object" && (j as any).todo) || j);
    if (!item || !isApproval(item) || item.status === "done" || item.auto.decided || item.auto.dismissed || item.auto.handled) return false;
    const auto = { ...item.auto, dismissed: (b.mergedInto ? "merged" : "gated") as "merged" | "gated", handled: true, gateWhy: b.reason, ...(b.mergedInto ? { mergedInto: b.mergedInto } : {}) };
    await call("todos", { action: "update", todo_id: item.id, spec: { ...item.spec, autopilot: auto } }, signal);
    const note = `[autopilot] Held back from the owner batch by the decision-quality gate: ${b.reason}. Not approved and nothing was executed.`;
    await call("todos", { action: "comment", todo_id: item.id, body: note }, signal).catch(() => undefined);
    await call("todos", { action: "complete", todo_id: item.id, notes: note.slice(0, 2000) }, signal).catch(() => undefined);
    const pid = storeOf(b.owner).data.projectId;
    if (!b.mergedInto && pid && b.rework !== false) {
      const action = item.auto.action ?? item.title.replace(APPROVAL_PREFIX, "");
      const done = "Either a new owner ask with a named recipient, one concrete action, the full draft text and no placeholders or made-up record ids, queued for approval; or a note that the owner is not needed and the team did it itself.";
      const description = [
        `The owner batch quality gate sent this ask back (approval to-do ${item.id}): ${b.reason}.`,
        `Original ask: ${action}`, item.auto.to ? `To: ${item.auto.to}` : "", item.auto.draft ? `Draft as queued:\n${item.auto.draft}` : "",
        "", `Definition of done: ${done}`, "Added by the owner batch quality gate.",
      ].filter((x) => x !== "").join("\n").slice(0, 5000);
      const spec = { kind: "work", role: item.auto.bot ?? "", done, value: 3, effort: 2, outward: false, attempts: 0, fixOf: item.id, ...(item.auto.kpi ? { kpi: item.auto.kpi } : {}) };
      await call("todos", { action: "create", project_id: pid, title: `Fix and re-queue: ${action.replace(/\s+/g, " ").trim()}`.slice(0, 140), description, priority: "medium", spec: { autopilot: spec } }, signal).catch(() => undefined);
    }
    return true;
  }

  /**
   * Dec 12 2026 (to-do 6ab1b430): a decision left out of the owner batch (over the 5-per-company cap, or a mixed packet the next cycle
   * splits) stays open on its company's board; the reason is written on it once (spec.autopilot.waitWhy + one comment), never repeated
   * while it stays the same. Nothing is closed, approved or executed.
   */
  async function deferDecision(b: Bounced, signal?: AbortSignal): Promise<boolean> {
    const call = mind(b.owner);
    const j = await call("todos", { action: "get", todo_id: b.todoId }, signal) as Record<string, unknown>;
    const item = toBoardItem((j && typeof j === "object" && (j as any).todo) || j);
    if (!item || !isApproval(item) || item.status === "done" || item.auto.decided || item.auto.dismissed || item.auto.handled) return false;
    const why = `${b.rule}: ${b.reason}`.slice(0, 600);
    if (item.auto.waitWhy?.startsWith(`${b.rule}: `)) return false;   // already noted for the same reason: never repeated daily
    await call("todos", { action: "update", todo_id: item.id, spec: { ...item.spec, autopilot: { ...item.auto, waitWhy: why } } }, signal);
    await call("todos", { action: "comment", todo_id: item.id, body: `[autopilot] Waiting on the board, not sent to the owner today: ${b.reason}.` }, signal).catch(() => undefined);
    return true;
  }

  const batchStore = new BatchStore(d.hub.dir);
  let batchCfg: BatchConfig | undefined;
  let batchBusy = false;
  /**
   * v8 owner batch tick (the gateway calls it every few minutes): applies answered decisions of the current batch and writes the day's
   * batch once, at or after the inbox's hour. Does nothing unless AUTOPILOT_OWNER_BATCH names an inbox.
   */
  async function ownerBatch(signal?: AbortSignal) {
    batchCfg ??= batchConfig(d.ownerBatch ?? process.env.AUTOPILOT_OWNER_BATCH);
    if (!Object.keys(batchCfg).length || !d.mindCall || !d.ownerOf || batchBusy) return [];
    batchBusy = true;
    try {
      const seen = new Set<string>();
      const companies = (): { owner: string; company: string; group?: string }[] => {
        const out: { owner: string; company: string; group?: string }[] = [];
        for (const book of d.hub.all()) {
          if (seen.has(book.owner) || !book.list().some((r) => r.autopilot === "cycle" && r.enabled)) continue;
          seen.add(book.owner);
          out.push({ owner: book.owner, company: d.username(book.owner), group: storeOf(book.owner).data.ownerGroup || undefined });
        }
        return out;
      };
      return await batchTick({
        config: batchCfg, store: batchStore, tz, now,
        ownerOf: d.ownerOf, canCall: d.canCall ?? (() => true),
        companies, decisions: companyDecisions, mind,
        record: async (owner, todoId, decision, note, sig) => (await recordDecision(owner, todoId, decision, note, sig, { onlyOpen: true })) === "ok",
        bounce: bounceDecision,
        defer: deferDecision,
        log: d.log,
      }, signal);
    } finally { batchBusy = false; }
  }

  async function pendingApprovals(owner: string, signal?: AbortSignal): Promise<Record<string, unknown>[]> {
    const pid = storeOf(owner).data.projectId;
    if (!pid || !d.mindCall) return [];
    try {
      const j = await mind(owner)("todos", { action: "list", project_id: pid, limit: BOARD_LIMIT }, signal) as Record<string, unknown>;
      return (Array.isArray(j?.todos) ? j.todos : []).map(toBoardItem).filter((i): i is NonNullable<typeof i> => !!i && isApproval(i) && i.status !== "done" && !i.auto.decided && !i.auto.dismissed)
        .map((i) => ({ todoId: i.id, action: i.auto.action ?? i.title.replace(APPROVAL_PREFIX, ""), to: i.auto.to ?? "", why: i.auto.why ?? "", draft: i.auto.draft ?? "", bot: i.auto.bot ?? "", source: i.auto.source ?? "" }));
    } catch { return []; }
  }

  /** Creates or turns on the cycle and report routines on the CEO bot, and adds the approval queue to the CEO's morning brief. */
  function enable(owner: string, o: { cycle?: unknown; report?: unknown; tz?: unknown }): { ceo: BotLite; cycle: Routine; report: Routine; scorecard: Routine; briefUpdated: boolean } {
    const ceo = ceoOf(owner);
    if (!ceo) throw new RoutineError(409, "this account has no CEO bot (a bot whose slug is ceo or ends in -ceo)");
    const book = d.hub.book(owner, ceo.id);
    const zone = typeof o.tz === "string" && o.tz ? o.tz : tz;
    const ensure = (mode: AutopilotMode, name: string, expr: string, prompt: string): Routine => {
      const have = book.list().find((r) => r.autopilot === mode);
      if (have) return book.update(have.id, { enabled: true, expression: expr, tz: zone });
      return book.add({ name, kind: "timed", expression: expr, tz: zone, enabled: true, autopilot: mode, thread: `Autopilot: ${mode === "cycle" ? "cycles" : "reports"}`, prompt });
    };
    const cycle = ensure("cycle", AUTOPILOT_CYCLE_NAME, typeof o.cycle === "string" && o.cycle ? o.cycle : DEFAULT_CYCLE_CRON,
      "Company autopilot cycle: read the company goals and board, plan new work when the board runs low, delegate the top items to the right bots, file results in the company MIND, queue every outward step for the owner's approval.");
    const report = ensure("report", AUTOPILOT_REPORT_NAME, typeof o.report === "string" && o.report ? o.report : DEFAULT_REPORT_CRON,
      "Company autopilot end-of-day report: what was done today, what is in progress or blocked, what waits on the owner's approval, what is next. Filed as a document in the company MIND.");
    const scorecard = ensure("scorecard", AUTOPILOT_SCORECARD_NAME, DEFAULT_SCORECARD_CRON, SCORECARD_PROMPT);
    let briefUpdated = false;
    const brief = book.list().find((r) => !r.autopilot && !r.builtin && /morning brief/i.test(r.name));
    if (brief && !brief.prompt.includes("Approval needed") && Buffer.byteLength(`${brief.prompt}\n${BRIEF_LINE}`, "utf8") <= 4096) {
      book.update(brief.id, { prompt: `${brief.prompt}\n${BRIEF_LINE}` });
      briefUpdated = true;
    }
    return { ceo, cycle, report, scorecard, briefUpdated };
  }

  async function api(req: IncomingMessage, res: ServerResponse, path: string, method: string, me: Principal): Promise<boolean> {
    if (path !== "/autopilot" && !path.startsWith("/autopilot/")) return false;
    const owner = me.id;
    try {
      if (path === "/autopilot") {
        if (method !== "GET") return d.sendJson(res, 405, { error: "method not allowed" }), true;
        const ceo = ceoOf(owner);
        const rs = ceo ? routinesOf(owner, ceo) : {};
        const st = storeOf(owner).data;
        const view = (r?: Routine) => r ? { id: r.id, name: r.name, enabled: r.enabled, expression: r.timing?.expression, tz: r.timing?.tz, nextRunAt: r.enabled ? r.nextDueAt ?? null : null, lastRunAt: r.lastRunAt ?? null, lastStatus: r.lastStatus ?? null, lastResult: r.lastResult ?? null } : null;
        return d.sendJson(res, 200, {
          enabled: !!rs.cycle?.enabled, ceo: ceo ?? null, cycle: view(rs.cycle), report: view(rs.report), scorecard: view(rs.scorecard),
          projectId: st.projectId ?? null, goalsDocId: st.goalsDocId ?? null, perCycle: st.perCycle ?? 3,
          kpi: st.kpi ?? null, kpiLast: st.kpiLast ?? null,
          ownerGroup: st.ownerGroup ?? null, groupAsks: st.ownerGroup ? groups.view(st.ownerGroup) : null,
          scorecardWeek: st.scorecardWeek ?? null, scorecardDocId: st.scorecardDocId ?? null,
          cycles: st.cycles.slice(-10).reverse(), approvals: await pendingApprovals(owner),
          // Paused for credits: the newest finished cycle was blocked or skipped because the company MIND is out of credits.
          paused: (() => { const c = storeOf(owner).lastCreditBlock(now(), undefined, Number.MAX_SAFE_INTEGER); return c ? { reason: "credits", since: c.finishedAt ?? c.startedAt, status: c.status, summary: c.summary ?? "", cardId: st.creditCardId ?? null } : null; })(),
        }), true;
      }
      if (path === "/autopilot/digest") {
        if (method !== "GET") return d.sendJson(res, 405, { error: "method not allowed" }), true;
        const dg = await digest(owner);
        const url = new URL(req.url ?? "/", "http://x");
        if (url.searchParams.get("format") === "html" || /text\/html/.test(String(req.headers.accept ?? ""))) {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
          res.end(digestHtml(d.username(owner), dg));
          return true;
        }
        return d.sendJson(res, 200, dg), true;
      }
      if (path === "/autopilot/enable") {
        if (method !== "POST") return d.sendJson(res, 405, { error: "method not allowed" }), true;
        const b = await d.readJson(req);
        const r = enable(owner, b);
        return d.sendJson(res, 200, { ok: true, ceo: r.ceo, cycle: { id: r.cycle.id, expression: r.cycle.timing?.expression, nextRunAt: r.cycle.nextDueAt ?? null }, report: { id: r.report.id, expression: r.report.timing?.expression, nextRunAt: r.report.nextDueAt ?? null }, briefUpdated: r.briefUpdated }), true;
      }
      if (path === "/autopilot/disable") {
        if (method !== "POST") return d.sendJson(res, 405, { error: "method not allowed" }), true;
        const ceo = ceoOf(owner);
        if (ceo) { const book = d.hub.book(owner, ceo.id); for (const r of book.list()) if (r.autopilot && r.enabled) book.update(r.id, { enabled: false }); }
        return d.sendJson(res, 200, { ok: true }), true;
      }
      if (path === "/autopilot/run") {
        if (method !== "POST") return d.sendJson(res, 405, { error: "method not allowed" }), true;
        const b = await d.readJson(req);
        const mode: AutopilotMode = b.mode === "report" ? "report" : b.mode === "scorecard" ? "scorecard" : "cycle";
        const ceo = ceoOf(owner);
        if (!ceo) return d.sendJson(res, 409, { error: "no_ceo", message: "this account has no CEO bot" }), true;
        const r = routinesOf(owner, ceo)[mode];
        if (!r) return d.sendJson(res, 409, { error: "not_enabled", message: mode === "scorecard" ? "no weekly scorecard routine yet (it is added to every enabled autopilot at start-up)" : "turn the autopilot on first (POST /autopilot/enable)" }), true;
        if (b.force === true) forced.add(`${owner}|${mode}`);
        const f = d.runner().runNow(owner, ceo.id, r.id);
        if (!f.ok) { forced.delete(`${owner}|${mode}`); return d.sendJson(res, f.code, { error: f.error }), true; }
        return d.sendJson(res, 202, { ok: true, started: true, routineId: r.id, mode }), true;
      }
      if (path === "/autopilot/config") {
        if (method !== "PUT") return d.sendJson(res, 405, { error: "method not allowed" }), true;
        const b = await d.readJson(req);
        storeOf(owner).set({
          ...(typeof b.goalsDocId === "string" ? { goalsDocId: b.goalsDocId.slice(0, 80) } : {}),
          ...(typeof b.perCycle === "number" ? { perCycle: b.perCycle } : {}),
          ...(b.kpi !== undefined ? { kpi: cleanSources(b.kpi) } : {}),
          ...(b.ownerGroup !== undefined ? { ownerGroup: cleanGroup(b.ownerGroup) ?? "" } : {}),
        });
        // Joining a group registers this company's open setup asks at once, so a sibling's cycle that runs first sees them.
        const registered = b.ownerGroup !== undefined ? await registerAsks(owner).catch(() => [] as string[]) : undefined;
        const g = storeOf(owner).data.ownerGroup;
        return d.sendJson(res, 200, { ok: true, ...storeOf(owner).data, cycles: undefined, approvals: undefined, registered, group: g ? groups.view(g) : undefined }), true;
      }
      const m = /^\/autopilot\/approvals\/([0-9a-f-]{8,64})$/i.exec(path);
      if (m) {
        if (method !== "POST") return d.sendJson(res, 405, { error: "method not allowed" }), true;
        const b = await d.readJson(req);
        const decision = b.decision === "approve" ? "approved" : b.decision === "reject" ? "rejected" : undefined;
        if (!decision) return d.sendJson(res, 400, { error: "decision must be approve or reject" }), true;
        const note = typeof b.note === "string" ? b.note.slice(0, 1000) : "";
        const r = await recordDecision(owner, m[1], decision, note);
        if (r === "not_approval") return d.sendJson(res, 404, { error: "not an autopilot approval" }), true;
        return d.sendJson(res, 200, { ok: true, todoId: m[1], decision }), true;
      }
      return d.sendJson(res, 404, { error: "not found" }), true;
    } catch (e) {
      if (e instanceof RoutineError) return d.sendJson(res, e.status, { error: "autopilot", message: e.message }), true;
      return d.sendJson(res, 502, { error: "autopilot", message: String((e as Error)?.message ?? e).slice(0, 300) }), true;
    }
  }

  /**
   * Resumes every autopilot cycle (or report) a restart cut off: a deploy or crash kills in-flight cycles, and the routine timer only fires
   * at the next scheduled hour. Walks the loaded routine books (the runner scans them on its first tick), and for each owner with an
   * autopilot routine starts the interrupted mode again through the runner, like Run now. Idempotent: a record resumes once (it is
   * closed before the run starts), a mode already running is left for the next pass, and a turned-off autopilot is not restarted.
   * At most `maxRunning` autopilot runs at once: on 2026-12-28 every restart resumed nine companies together, which filled the memory,
   * crashed the server and started the same nine again. The rest stay interrupted and take a free place on a later pass.
   */
  function resumeInterrupted(maxRunning = RESUME_MAX_RUNNING): { owner: string; mode: AutopilotMode; key: string; started: boolean; why?: string }[] {
    const out: { owner: string; mode: AutopilotMode; key: string; started: boolean; why?: string }[] = [];
    const t = now();
    const seen = new Set<string>();
    let running = 0;
    for (const book of d.hub.all()) for (const r of book.peek()) if (r.autopilot && d.runner().isRunning(r.id)) running++;
    for (const book of d.hub.all()) {
      const owner = book.owner;
      const routines = book.list().filter((r) => r.autopilot === "cycle" || r.autopilot === "report" || r.autopilot === "scorecard");
      if (!routines.length || seen.has(owner)) continue;
      seen.add(owner);
      const st = storeOf(owner);
      const done = new Set<string>();
      for (const rec of st.interrupted(t)) {
        const mode: AutopilotMode = rec.key.startsWith("report:") ? "report" : rec.key.startsWith("scorecard:") ? "scorecard" : "cycle";
        if (done.has(mode)) { st.markResumed(rec.key, t, "interrupted by a restart; a newer run of the same mode resumed instead"); continue; }
        const r = routines.find((x) => x.autopilot === mode);
        if (!r || !r.enabled) { st.markResumed(rec.key, t, "interrupted by a restart; not resumed (the autopilot is turned off)"); out.push({ owner, mode, key: rec.key, started: false, why: "turned off" }); continue; }
        if (d.runner().isRunning(r.id)) { out.push({ owner, mode, key: rec.key, started: false, why: "already running" }); continue; }
        const byDeploy = rec.stoppedAt !== undefined;
        if (byDeploy ? st.resumedSince(mode, t, undefined, RESUMED_AFTER_DEPLOY_NOTE) >= RESUME_MAX_AFTER_DEPLOY : st.resumedSince(mode, t) >= RESUME_MAX_PER_WINDOW) {
          const why = byDeploy ? RESUME_DEPLOY_ALREADY : RESUME_ALREADY;
          st.markResumed(rec.key, t, `${byDeploy ? "stopped by a deploy" : "interrupted by a restart"}; not resumed (${why})`); out.push({ owner, mode, key: rec.key, started: false, why }); continue;
        }
        if (running >= maxRunning) { out.push({ owner, mode, key: rec.key, started: false, why: RESUME_WAITING }); continue; }
        st.markResumed(rec.key, t, byDeploy ? RESUMED_AFTER_DEPLOY_NOTE : RESUMED_NOTE);
        const f = d.runner().runNow(owner, book.botId, r.id);
        if (!f.ok) {
          // Put it back: the next pass tries again.
          const c = st.data.cycles.find((x) => x.key === rec.key);
          if (c) { c.status = "running"; delete c.finishedAt; delete c.summary; st.save(); }
          out.push({ owner, mode, key: rec.key, started: false, why: f.error });
          continue;
        }
        done.add(mode);
        running++;
        out.push({ owner, mode, key: rec.key, started: true });
      }
    }
    return out;
  }

  /**
   * Jan 1 2027: the process is shutting down cleanly (SIGTERM before a deploy): mark every cycle it is running, so the next process
   * knows a deploy stopped them (resumed under RESUME_MAX_AFTER_DEPLOY), not a crash. Synchronous. Returns how many were marked.
   */
  function markShutdown(): number {
    let n = 0;
    for (const s of stores.values()) { try { n += s.markStopped(now()); } catch { /* one unwritable store never blocks the rest */ } }
    return n;
  }

  return { run, api, enable, storeOf, pendingApprovals, resumeInterrupted, markShutdown, ensureScorecards, routineApprovals, boardProjects, digest, laneRoutines, ownerBatch, recordDecision };
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The digest as a page: the top 5 with the recommended pick and one-tap Approve / Reject (POST /autopilot/approvals/<id>). */
export function digestHtml(company: string, dg: { top: DigestEntry[]; setup: DigestEntry[]; rest: DigestEntry[]; ownerOpen: number; children: Record<string, { action: string; to?: string }[]> }): string {
  const card = (e: DigestEntry, n?: number) => {
    const kids = dg.children[e.id] ?? [];
    return `<div class="c" id="d-${esc(e.id)}"><div class="t">${n ? `${n}. ` : ""}${esc(e.title)}</div>
<div class="m">${e.items} step${e.items === 1 ? "" : "s"} · waiting ${Math.round(e.ageHours)}h</div>
<div class="r"><b>Recommended${e.recommend.by === "ceo" ? " by the CEO" : ""}: ${esc(e.recommend.pick)}</b> ${esc(e.recommend.why)}</div>
${kids.length ? `<ol>${kids.map((k) => `<li>${esc(k.action)}${k.to ? ` <span class="m">→ ${esc(k.to)}</span>` : ""}</li>`).join("")}</ol>` : ""}
<div class="b"><button onclick="act('${esc(e.id)}','approve')">Approve</button><button class="x" onclick="act('${esc(e.id)}','reject')">Reject</button><span class="s"></span></div></div>`;
  };
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(company)} decisions</title>
<style>body{font:15px/1.45 -apple-system,system-ui,sans-serif;max-width:760px;margin:24px auto;padding:0 16px;color:#111;background:#fafafa}h1{font-size:22px}h2{font-size:16px;margin-top:28px}.c{background:#fff;border:1px solid #e3e3e3;border-radius:10px;padding:14px;margin:10px 0}.t{font-weight:600}.m{color:#666;font-size:13px}.r{margin:8px 0}button{background:#111;color:#fff;border:0;border-radius:7px;padding:8px 16px;margin-right:8px;font-size:14px;cursor:pointer}button.x{background:#fff;color:#111;border:1px solid #bbb}ol{margin:6px 0 8px 18px;padding:0}.s{color:#2a7;font-size:13px}</style></head><body>
<h1>${esc(company)}: ${dg.ownerOpen} decision${dg.ownerOpen === 1 ? "" : "s"} for you</h1>
<p class="m">The CEO autopilot decides the internal, reversible, $0 items itself and merges the rest by theme. Approving hands each step back to the bot that asked; nothing is sent, posted, bought or signed without your final "send it".</p>
<h2>Today's top ${dg.top.length}</h2>${dg.top.map((e, n) => card(e, n + 1)).join("") || "<p>Nothing waits on you.</p>"}
${dg.setup.length ? `<h2>Accounts only you can connect</h2>${dg.setup.map((e) => card(e)).join("")}` : ""}
${dg.rest.length ? `<h2>Also waiting</h2>${dg.rest.map((e) => card(e)).join("")}` : ""}
<script>async function act(id,decision){const el=document.querySelector('#d-'+CSS.escape(id)+' .s');el.textContent='…';try{const r=await fetch('/autopilot/approvals/'+id,{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:JSON.stringify({decision})});el.textContent=r.ok?(decision==='approve'?'Approved. The next cycle hands it to the team.':'Rejected.'):'Failed ('+r.status+')';}catch(e){el.textContent='Failed';}}</script>
</body></html>`;
}
