// Company autopilot, gateway side: runs a cycle for an owner (the routine runner calls `run`), and the REST under /autopilot that the
// owner (the signed-in company account) uses to turn it on, run it, read it and decide approvals.
//
//   GET  /autopilot                    status: CEO bot, routines, board project, goals doc, recent cycles, pending approvals
//   POST /autopilot/enable             {cycle?: cron, report?: cron, tz?} creates or turns on the two routines on the CEO bot
//   POST /autopilot/disable            turns both off (nothing is deleted)
//   POST /autopilot/run                {mode?: "cycle"|"report", force?: true} runs one now (recorded like any routine run)
//   PUT  /autopilot/config             {goalsDocId?, perCycle?}
//   POST /autopilot/approvals/<todo>   {decision: "approve"|"reject", note?} records the owner's decision (the next cycle acts on it)
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Principal } from "../auth/users.ts";
import { APPROVAL_PREFIX, BOARD_LIMIT, LAUNCH_PROJECT_TITLE, PROJECT_TITLE, cycleKey, findCeo, isApproval, parseApprovals, toBoardItem } from "../autopilot/core.ts";
import type { BotLite, CycleReport } from "../autopilot/core.ts";
import { queueApprovalTodo, runCycle } from "../autopilot/cycle.ts";
import { AutopilotStore } from "../autopilot/store.ts";
import type { RoutineRunner, TurnResult } from "../routines/runner.ts";
import { RoutineError } from "../routines/store.ts";
import type { RoutineHub, Routine } from "../routines/store.ts";

export const AUTOPILOT_CYCLE_NAME = "Company autopilot";
export const AUTOPILOT_REPORT_NAME = "End-of-day report";
export const DEFAULT_CYCLE_CRON = "0 8,12,16 * * *";
export const DEFAULT_REPORT_CRON = "30 17 * * *";
const BRIEF_LINE = "Also include the company autopilot: the to-dos titled \"Approval needed\" in the Company Autopilot project that are still waiting on the owner (one line each: what, to whom), and the newest end-of-day report.";

export interface AutopilotDeps {
  hub: RoutineHub;
  runner: () => RoutineRunner;
  runTurn(a: { owner: string; botId: string; thread: string; text: string; signal: AbortSignal; fresh: true }): Promise<TurnResult>;
  /** One MIND call with the owner's own key. Returns the raw text the MIND client gives back (JSON as text). */
  mindCall?(owner: string, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string>;
  bots(owner: string): BotLite[] | undefined;
  username(owner: string): string;
  readJson(req: IncomingMessage): Promise<Record<string, unknown>>;
  sendJson(res: ServerResponse, status: number, body: unknown): void;
  tz?: string;
  now?: () => number;
  turnTimeoutMs?: number;
}

const parse = (t: string): unknown => { try { return JSON.parse(t); } catch { return t; } };

export function createAutopilot(d: AutopilotDeps) {
  const now = d.now ?? Date.now;
  const tz = d.tz ?? "America/New_York";
  const stores = new Map<string, AutopilotStore>();
  const forced = new Set<string>();
  const storeOf = (owner: string): AutopilotStore => { let s = stores.get(owner); if (!s) { s = new AutopilotStore(d.hub.dir, owner); stores.set(owner, s); } return s; };
  const mind = (owner: string) => async (tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> => {
    if (!d.mindCall) throw new Error("this deployment has no MIND access for the autopilot");
    return parse(await d.mindCall(owner, tool, args, signal));
  };

  /** One cycle (or report) for an owner. The routine runner calls this; so does /autopilot/run through the runner. */
  async function run(owner: string, mode: "cycle" | "report", signal: AbortSignal): Promise<CycleReport> {
    const force = forced.delete(`${owner}|${mode}`);
    return runCycle({
      company: d.username(owner), tz, store: storeOf(owner), mind: mind(owner), now,
      bots: () => d.bots(owner) ?? [],
      turn: (botId, thread, text, sig) => d.runTurn({ owner, botId, thread, text, signal: sig, fresh: true }),
      turnTimeoutMs: d.turnTimeoutMs,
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
        const id = await queueApprovalTodo({ mind: mind(owner), store: storeOf(owner), projectId }, { id: `routine:${thread}`.slice(0, 120), title: `routine "${thread}"` }, bot, a, key, signal).catch(() => undefined);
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
      projCache.set(owner, { at: now(), rows });
      return rows;
    } catch { return hit?.rows ?? []; }
  }

  function ceoOf(owner: string): BotLite | undefined { return findCeo(d.bots(owner) ?? []); }
  function routinesOf(owner: string, ceo: BotLite): { cycle?: Routine; report?: Routine } {
    const list = d.hub.book(owner, ceo.id).list();
    return { cycle: list.find((r) => r.autopilot === "cycle"), report: list.find((r) => r.autopilot === "report") };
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
  function enable(owner: string, o: { cycle?: unknown; report?: unknown; tz?: unknown }): { ceo: BotLite; cycle: Routine; report: Routine; briefUpdated: boolean } {
    const ceo = ceoOf(owner);
    if (!ceo) throw new RoutineError(409, "this account has no CEO bot (a bot whose slug is ceo or ends in -ceo)");
    const book = d.hub.book(owner, ceo.id);
    const zone = typeof o.tz === "string" && o.tz ? o.tz : tz;
    const ensure = (mode: "cycle" | "report", name: string, expr: string, prompt: string): Routine => {
      const have = book.list().find((r) => r.autopilot === mode);
      if (have) return book.update(have.id, { enabled: true, expression: expr, tz: zone });
      return book.add({ name, kind: "timed", expression: expr, tz: zone, enabled: true, autopilot: mode, thread: `Autopilot: ${mode === "cycle" ? "cycles" : "reports"}`, prompt });
    };
    const cycle = ensure("cycle", AUTOPILOT_CYCLE_NAME, typeof o.cycle === "string" && o.cycle ? o.cycle : DEFAULT_CYCLE_CRON,
      "Company autopilot cycle: read the company goals and board, plan new work when the board runs low, delegate the top items to the right bots, file results in the company MIND, queue every outward step for the owner's approval.");
    const report = ensure("report", AUTOPILOT_REPORT_NAME, typeof o.report === "string" && o.report ? o.report : DEFAULT_REPORT_CRON,
      "Company autopilot end-of-day report: what was done today, what is in progress or blocked, what waits on the owner's approval, what is next. Filed as a document in the company MIND.");
    let briefUpdated = false;
    const brief = book.list().find((r) => !r.autopilot && !r.builtin && /morning brief/i.test(r.name));
    if (brief && !brief.prompt.includes("Approval needed") && Buffer.byteLength(`${brief.prompt}\n${BRIEF_LINE}`, "utf8") <= 4096) {
      book.update(brief.id, { prompt: `${brief.prompt}\n${BRIEF_LINE}` });
      briefUpdated = true;
    }
    return { ceo, cycle, report, briefUpdated };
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
          enabled: !!rs.cycle?.enabled, ceo: ceo ?? null, cycle: view(rs.cycle), report: view(rs.report),
          projectId: st.projectId ?? null, goalsDocId: st.goalsDocId ?? null, perCycle: st.perCycle ?? 3,
          cycles: st.cycles.slice(-10).reverse(), approvals: await pendingApprovals(owner),
        }), true;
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
        const mode = b.mode === "report" ? "report" : "cycle";
        const ceo = ceoOf(owner);
        if (!ceo) return d.sendJson(res, 409, { error: "no_ceo", message: "this account has no CEO bot" }), true;
        const r = routinesOf(owner, ceo)[mode];
        if (!r) return d.sendJson(res, 409, { error: "not_enabled", message: "turn the autopilot on first (POST /autopilot/enable)" }), true;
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
        });
        return d.sendJson(res, 200, { ok: true, ...storeOf(owner).data, cycles: undefined, approvals: undefined }), true;
      }
      const m = /^\/autopilot\/approvals\/([0-9a-f-]{8,64})$/i.exec(path);
      if (m) {
        if (method !== "POST") return d.sendJson(res, 405, { error: "method not allowed" }), true;
        const b = await d.readJson(req);
        const decision = b.decision === "approve" ? "approved" : b.decision === "reject" ? "rejected" : undefined;
        if (!decision) return d.sendJson(res, 400, { error: "decision must be approve or reject" }), true;
        const call = mind(owner);
        const j = await call("todos", { action: "get", todo_id: m[1] }) as Record<string, unknown>;
        const item = toBoardItem((j && typeof j === "object" && (j as any).todo) || j);
        if (!item || !isApproval(item)) return d.sendJson(res, 404, { error: "not an autopilot approval" }), true;
        // The decision is recorded as the OWNER's (this request is the signed-in owner). The next cycle hands an approved step back to its bot.
        await call("todos", { action: "update", todo_id: item.id, spec: { ...item.spec, autopilot: { ...item.auto, decided: decision } } });
        const note = typeof b.note === "string" ? b.note.slice(0, 1000) : "";
        await call("todos", { action: "comment", todo_id: item.id, body: `${decision === "approved" ? "Approved" : "Rejected"} by the owner.${note ? ` ${note}` : ""}` }).catch(() => undefined);
        return d.sendJson(res, 200, { ok: true, todoId: item.id, decision }), true;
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
   */
  function resumeInterrupted(): { owner: string; mode: "cycle" | "report"; key: string; started: boolean; why?: string }[] {
    const out: { owner: string; mode: "cycle" | "report"; key: string; started: boolean; why?: string }[] = [];
    const t = now();
    const seen = new Set<string>();
    for (const book of d.hub.all()) {
      const owner = book.owner;
      const routines = book.list().filter((r) => r.autopilot === "cycle" || r.autopilot === "report");
      if (!routines.length || seen.has(owner)) continue;
      seen.add(owner);
      const st = storeOf(owner);
      const done = new Set<string>();
      for (const rec of st.interrupted(t)) {
        const mode: "cycle" | "report" = rec.key.startsWith("report:") ? "report" : "cycle";
        if (done.has(mode)) { st.markResumed(rec.key, t, "interrupted by a restart; a newer run of the same mode resumed instead"); continue; }
        const r = routines.find((x) => x.autopilot === mode);
        if (!r || !r.enabled) { st.markResumed(rec.key, t, "interrupted by a restart; not resumed (the autopilot is turned off)"); out.push({ owner, mode, key: rec.key, started: false, why: "turned off" }); continue; }
        if (d.runner().isRunning(r.id)) { out.push({ owner, mode, key: rec.key, started: false, why: "already running" }); continue; }
        st.markResumed(rec.key, t);
        const f = d.runner().runNow(owner, book.botId, r.id);
        if (!f.ok) {
          // Put it back: the next pass tries again.
          const c = st.data.cycles.find((x) => x.key === rec.key);
          if (c) { c.status = "running"; delete c.finishedAt; delete c.summary; st.save(); }
          out.push({ owner, mode, key: rec.key, started: false, why: f.error });
          continue;
        }
        done.add(mode);
        out.push({ owner, mode, key: rec.key, started: true });
      }
    }
    return out;
  }

  return { run, api, enable, storeOf, pendingApprovals, resumeInterrupted, routineApprovals, boardProjects };
}
