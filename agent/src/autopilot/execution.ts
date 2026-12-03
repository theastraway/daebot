// Company autopilot v5, the execution lane (the pure part; cycle.ts runs it). Up to v4 a company DRAFTED: a deliverable that passed the
// quality gate was filed in the company MIND and its to-do closed, and nothing carried it out. v5 makes the companies execute:
//
//   1. execute: a filed, internal-only deliverable (or a step the CEO approved in policy) goes back to the bot that wrote it for ONE short
//      turn. The bot replies with the concrete internal records the deliverable prescribes (follow-on board to-dos, MIND documents, MIND
//      entries) in an ```execution JSON block, and the CYCLE makes them in the company MIND. The cycle can only make those three internal
//      kinds of record, so an execution can never send, post, spend or contact anyone; outward steps in the reply go to the owner's
//      approval queue as usual, and the kernel still holds every outward tool call on a bot-origin turn.
//   2. guard: an item is never carried out when it is outward-flagged or its title, definition of done or summary names an outward act
//      (outwardReasons in core.ts: the approval classifier's own owner signals). Refused before any turn, with the reason on the card.
//   3. outcome check (next cycle, measure step): every record an execution made is looked up again; follow-on to-dos must be finished.
//   4. gap table: produced / approved / executed / outcome achieved over a rolling 7 days, in the KPI snapshot, the CEO's planning prompt,
//      GET /autopilot and the weekly scorecard, so the CEO plans to close the gap.
import { APPROVAL_PREFIX, REPLY_FORMAT, doneFor, isApproval, isRework, outwardReasons, parseResult, safeText } from "./core.ts";
import type { Approval, AutoSpec, BoardItem, PromptCompany } from "./core.ts";

/** One execution turn: it only turns a finished deliverable into records, so 5 minutes. */
export const EXEC_TURN_MS = 5 * 60_000;
/** Inline execution starts only while the cycle is younger than this (the cycle limit is 90 minutes); later ones go to the next cycle. */
export const EXEC_BUDGET_MS = 75 * 60_000;
/** Filed deliverables not yet carried out that one cycle picks up (side by side, after its own work). */
export const EXEC_BACKLOG_MAX = 2;
/** Execution turns one item may spend (a failed or partial turn is retried once, in a later cycle). */
export const EXEC_ATTEMPTS_MAX = 2;
/** Records one execution may make. */
export const EXEC_RECORDS_MAX = { todo: 3, document: 2, entry: 2 } as const;
/** Outcome checks per cycle (each is one or two MIND reads per record). */
export const OUTCOME_CHECK_MAX = 10;
/** An execution whose follow-on to-dos are still open after this long is checked as "not achieved". */
export const OUTCOME_WINDOW_MS = 7 * 86_400_000;
const WEEK = 7 * 86_400_000;

export const OUTWARD_REFUSAL = "Outward action detected - not executed";

/** Why this item must NOT be carried out by a bot (undefined: it may be). Checked before any execution turn. */
export function executionGuard(i: { title: string; auto: AutoSpec }): string | undefined {
  if (i.auto.outward) return "the item is flagged outward (it ends in a send, post or spend): outward steps are never carried out automatically";
  if (i.auto.human) return "the owner does this item himself";
  const text = [i.title.replace(APPROVAL_PREFIX, ""), doneFor(i) ?? "", i.auto.action ?? "", i.auto.to ?? ""].join("\n");
  const why = outwardReasons(text);
  if (why.length) return `the item names ${why.join(", ")}: outward steps are never carried out automatically`;
  return undefined;
}

/** The execution turn. The deliverable is the bot's own, already filed; the reply is records for the cycle to make, never outward acts. */
export function executePrompt(c: PromptCompany, i: BoardItem, deliverable: string, o: { cycle: string; docId?: string }): string {
  return [
    `[Company autopilot, cycle ${o.cycle}, EXECUTION] Your deliverable "${i.title}" for ${c.name} passed the quality gate and is filed${o.docId ? ` (MIND document ${o.docId})` : ""}. Filing it is not the end: now CARRY IT OUT. Nobody is watching this thread.`,
    doneFor(i) ? `Its definition of done was: ${safeText(doneFor(i)!, 500)}` : "",
    `The deliverable:\n'''markdown\n${safeText(deliverable, 7000)}\n'''`,
    "",
    "HARD RULE, it overrides everything else in this turn: NEVER perform an outward action. If carrying this out would send, post, publish, email, message, call, buy, pay, spend money, sign, deploy, or contact any person, do NOT do that part: put it in an APPROVAL NEEDED block for the owner. If the deliverable is ONLY an outward action, stop and report RESULT: blocked with SUMMARY: " + OUTWARD_REFUSAL + ".",
    "",
    "What carrying it out means here: make the internal records the deliverable prescribes so the team actually works from it. The autopilot makes them in the company MIND for you from ONE ```execution JSON block in your reply:",
    `- {"kind":"todo","title":"<imperative, specific next action>","description":"<what to use, why>","done":"<definition of done>","role":"<cfo|coo|cmo|cto|ceo or a bot slug>"} : a follow-on to-do on the company board (at most ${EXEC_RECORDS_MAX.todo}); the team works it in the next cycles`,
    `- {"kind":"document","title":"<plain title>","content":"<the full markdown: a checklist, a runbook, a policy, a calendar the team works from>"} : a working document in the company MIND (at most ${EXEC_RECORDS_MAX.document})`,
    `- {"kind":"entry","title":"<plain title>","content":"<a decision or fact the team now works by>"} : an entry in the company MIND (at most ${EXEC_RECORDS_MAX.entry})`,
    "Make only records the deliverable itself calls for; no records is a valid answer (RESULT: blocked with the reason) when it prescribes nothing the team can do internally. A routine or bot change is an owner step: write it as an APPROVAL NEEDED block, do not try it. Do not call mind_remember yourself: the autopilot files the records. Finish within 3 minutes.",
    "",
    "```execution",
    '{"expected":"<one line: what will exist or be true once these records are worked>","records":[{"kind":"todo","title":"...","description":"...","done":"...","role":"..."}]}',
    "```",
    "",
    REPLY_FORMAT,
  ].filter((x) => x !== "").join("\n");
}

export interface ExecRecord { kind: "todo" | "document" | "entry"; title: string; content: string; done?: string; role?: string }
export interface ExecutionReply { status: "done" | "partial" | "blocked"; summary: string; expected: string; records: ExecRecord[]; dropped: string[]; approvals: Approval[]; kernelStopped: boolean; outwardRefused: boolean }

const str = (v: unknown, max: number): string => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v)).trim().slice(0, max);

/**
 * An execution reply, read. Records that name an outward act are dropped (and listed), so a bot cannot turn a send into a "follow-on
 * to-do" that a later cycle would carry out; the per-kind caps apply. An unreadable block is no records.
 */
export function parseExecution(text: string): ExecutionReply {
  const r = parseResult(text ?? "");
  const m = /```execution[^\n]*\n([\s\S]*?)```/i.exec(text ?? "");
  let j: Record<string, unknown> | undefined;
  if (m) { try { const v = JSON.parse(m[1].trim()); j = Array.isArray(v) ? { records: v } : v && typeof v === "object" ? v as Record<string, unknown> : undefined; } catch { j = undefined; } }
  const raw = Array.isArray(j?.records) ? (j!.records as unknown[]) : [];
  const count = { todo: 0, document: 0, entry: 0 };
  const records: ExecRecord[] = [];
  const dropped: string[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    const kind = str(o.kind, 20).toLowerCase();
    if (kind !== "todo" && kind !== "document" && kind !== "entry") continue;
    const title = str(o.title, 150);
    const content = str(kind === "todo" ? o.description ?? o.content : o.content ?? o.description, kind === "todo" ? 3000 : 20_000);
    if (!title || (kind !== "todo" && content.length < 20)) continue;
    // A follow-on to-do is work a later cycle hands to a bot: it must be internal on its face. Documents and entries are content (a
    // checklist may mention customers or prices), so only their titles are checked.
    const why = outwardReasons(kind === "todo" ? `${title}\n${str(o.done, 600)}` : title);
    if (why.length) { dropped.push(`${kind} "${title}": names ${why[0]}`); continue; }
    if (count[kind] >= EXEC_RECORDS_MAX[kind]) { dropped.push(`${kind} "${title}": over the ${EXEC_RECORDS_MAX[kind]} per execution`); continue; }
    count[kind]++;
    records.push({ kind, title, content, ...(kind === "todo" ? { done: str(o.done, 600) || undefined, role: str(o.role, 40) || undefined } : {}) });
  }
  const outwardRefused = /outward action detected/i.test(`${r.summary}\n${text ?? ""}`);
  return { status: r.status, summary: r.summary, expected: str(j?.expected, 300), records, dropped, approvals: r.approvals, kernelStopped: r.kernelStopped, outwardRefused };
}

/** The state an execution ends in, from its reply and the records the cycle could make. */
export function executionState(x: ExecutionReply, made: number): NonNullable<AutoSpec["executionState"]> {
  if (x.outwardRefused) return "refused";
  if (x.kernelStopped) return "blocked";
  if (made > 0 && x.status !== "blocked") return x.status === "partial" ? "partial" : "executed";
  return x.status === "blocked" ? "blocked" : "failed";
}

/**
 * The hand-back of an APPROVED step, read (v5). A step the CEO approved in policy is internal: it counts as executed when the bot reports
 * done and the kernel stopped nothing. A step the OWNER approved is outward: the bot only prepares it and the kernel holds the call for
 * the owner's final "send it", so it is "prepared", never "executed" by a bot.
 */
export function handBackState(by: "owner" | "ceo", reply: { ok: boolean; finalText: string }): { state: NonNullable<AutoSpec["executionState"]>; summary: string } {
  if (!reply.ok) return { state: "failed", summary: "the hand-back turn failed" };
  const r = parseResult(reply.finalText);
  if (by === "owner") return { state: "prepared", summary: r.kernelStopped ? `prepared; the kernel holds the outward call for the owner's final "send it" in the bot's thread` : `prepared for the owner: ${r.summary}`.slice(0, 300) };
  if (r.kernelStopped) return { state: "blocked", summary: "the kernel stopped an outward call: not executed" };
  if (/outward action detected/i.test(`${r.summary}\n${reply.finalText}`)) return { state: "refused", summary: OUTWARD_REFUSAL };
  return r.status === "done" ? { state: "executed", summary: r.summary } : { state: r.status === "partial" ? "partial" : "blocked", summary: r.summary };
}

// ------------------------------------------------------------------------------------------------ outcome check
export interface RecordCheck { kind: "todo" | "document" | "entry"; id: string; title: string; found: boolean; status?: string }

/**
 * The outcome of an execution from the records it made, looked up again a cycle later: every record must still exist and every
 * follow-on to-do must be finished. Open follow-ons inside the 7-day window keep the check pending (undefined verdict).
 */
export function outcomeVerdict(checks: RecordCheck[], executedAt: number, now: number): { checked: boolean; achieved?: boolean; outcome: string } {
  if (!checks.length) return { checked: true, achieved: false, outcome: "nothing to check: the execution made no records" };
  const missing = checks.filter((c) => !c.found);
  if (missing.length) return { checked: true, achieved: false, outcome: `${missing.length} of ${checks.length} record${checks.length === 1 ? "" : "s"} no longer in the company MIND: ${missing.map((c) => `${c.kind} "${c.title}"`).join("; ")}`.slice(0, 600) };
  const todos = checks.filter((c) => c.kind === "todo");
  const open = todos.filter((c) => c.status !== "done");
  if (!open.length) return { checked: true, achieved: true, outcome: todos.length ? `achieved: all ${todos.length} follow-on to-do${todos.length === 1 ? "" : "s"} done, ${checks.length - todos.length} working record${checks.length - todos.length === 1 ? "" : "s"} in place` : `achieved: ${checks.length} working record${checks.length === 1 ? "" : "s"} in place in the company MIND` };
  if (now - executedAt >= OUTCOME_WINDOW_MS) return { checked: true, achieved: false, outcome: `not achieved in 7 days: ${open.length} of ${todos.length} follow-on to-do${todos.length === 1 ? "" : "s"} still open (${open.map((c) => `"${c.title}" ${c.status ?? "open"}`).join("; ")})`.slice(0, 600) };
  return { checked: false, outcome: `pending: ${todos.length - open.length} of ${todos.length} follow-on to-do${todos.length === 1 ? "" : "s"} done so far` };
}

/** Executed items whose outcome is still unchecked and that were executed in an earlier cycle (oldest first, bounded). */
export function outcomeDue(board: BoardItem[], now: number, minAgeMs = 30 * 60_000): BoardItem[] {
  return board.filter((i) => i.auto.executed === true && !i.auto.outcomeChecked && Array.isArray(i.auto.outcomeIds) && typeof i.auto.executedAt === "number" && now - i.auto.executedAt >= minAgeMs)
    .sort((a, b) => (a.auto.executedAt ?? 0) - (b.auto.executedAt ?? 0)).slice(0, OUTCOME_CHECK_MAX);
}

// ------------------------------------------------------------------------------------------------ backlog
/** A filed deliverable (shipped work with its document) the execution lane has not carried out yet and may still try. */
export function executable(i: BoardItem): boolean {
  if (isApproval(i) || isRework(i) || i.auto.kind !== "work" || i.status !== "done" || !i.auto.draftDoc) return false;
  if (i.auto.grade && i.auto.grade.passed === false) return false;
  if (i.auto.executed === true || i.auto.autoExecute === false) return false;
  if (i.auto.executionState === "refused" || i.auto.executionState === "blocked") return false;
  if (i.auto.execOf) return false;          // a follow-on to-do an execution made is itself the carrying-out
  return (i.auto.execAttempts ?? 0) < EXEC_ATTEMPTS_MAX;
}

/** The deliverables this cycle's backlog pass carries out: filed in the last 7 days, newest first (the freshest plan is the most useful). */
export function executionBacklog(board: BoardItem[], now: number, max = EXEC_BACKLOG_MAX, busy: Set<string> = new Set()): BoardItem[] {
  return board.filter((i) => executable(i) && !busy.has(i.id) && now - (i.updatedAt ?? 0) <= WEEK)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, max);
}

// ------------------------------------------------------------------------------------------------ gap table
export interface GapRow { title: string; kind: "deliverable" | "approved"; status: string; executed: boolean; state: string; outcome: string }
export interface GapTable { produced: number; approved: number; executed: number; prepared: number; refused: number; outcomes: number; pending: number; items: GapRow[] }

/** When the item last moved; v5 fields carry their own stamps. */
const when = (i: BoardItem): number => Math.max(i.updatedAt ?? 0, i.auto.executedAt ?? 0, i.auto.outcomeAt ?? 0);

/**
 * Produced / approved / executed / outcome achieved over the rolling 7 days, from the board alone (read-only):
 * - produced: deliverables shipped (work items done with a filed document, not held)
 * - approved: approval items decided "approved" (by the owner or the CEO in policy)
 * - executed: of those, carried out (executed); prepared counts owner-approved outward steps waiting on the owner's final go
 * - outcomes: executed items whose outcome check found every record in place and every follow-on finished
 */
export function gapTable(board: BoardItem[], now: number): GapTable {
  const since = now - WEEK;
  const recent = board.filter((i) => when(i) >= since);
  const produced = recent.filter((i) => !isApproval(i) && !isRework(i) && !i.auto.execOf && i.auto.kind === "work" && i.status === "done" && !!i.auto.draftDoc && i.auto.grade?.passed !== false);
  const approved = recent.filter((i) => isApproval(i) && i.auto.decided === "approved");
  const all = [...produced, ...approved];
  const items: GapRow[] = all.map((i) => ({
    title: i.title.replace(APPROVAL_PREFIX, "").slice(0, 120),
    kind: isApproval(i) ? "approved" : "deliverable",
    status: i.status,
    executed: i.auto.executed === true,
    state: i.auto.executionState ?? (isApproval(i) && !i.auto.handled ? "not handed back yet" : "not carried out yet"),
    outcome: i.auto.outcomeChecked ? (i.auto.outcomeAchieved ? "achieved" : `missed: ${i.auto.outcome ?? ""}`.slice(0, 160)) : i.auto.executed ? (i.auto.outcome ?? "check next cycle") : "-",
  }));
  return {
    produced: produced.length,
    approved: approved.length,
    executed: all.filter((i) => i.auto.executed === true).length,
    prepared: all.filter((i) => i.auto.executionState === "prepared").length,
    refused: all.filter((i) => i.auto.executionState === "refused" || i.auto.autoExecute === false).length,
    outcomes: all.filter((i) => i.auto.outcomeAchieved === true).length,
    pending: all.filter((i) => i.auto.executed === true && !i.auto.outcomeChecked && Array.isArray(i.auto.outcomeIds)).length,
    items,
  };
}

/** "Produced: 12 | Approved: 8 | Executed: 6 | Outcome achieved: 4" (+ prepared and refused when any). */
export function gapLine(g: GapTable): string {
  return `Produced: ${g.produced} | Approved: ${g.approved} | Executed: ${g.executed} | Outcome achieved: ${g.outcomes}${g.pending ? ` (${g.pending} pending)` : ""}${g.prepared ? ` | Prepared for the owner: ${g.prepared}` : ""}${g.refused ? ` | Refused as outward: ${g.refused}` : ""}`;
}

/** The share of produced + approved work that was carried out (null when there was nothing to carry out). */
export function executedPct(g: GapTable): number | null {
  const base = g.produced + g.approved;
  return base ? Math.round((g.executed / base) * 100) : null;
}

/** The gap table as a markdown section (KPI snapshot and weekly scorecard): one row per item with its Executed and Outcome columns. */
export function gapSection(g: GapTable, max = 25): string {
  const rows = g.items.slice(0, max).map((r) => `| ${r.title.replace(/\|/g, "/")} | ${r.kind} | ${r.executed ? "yes" : "no"} (${r.state}) | ${r.outcome.replace(/\|/g, "/")} |`);
  return [
    "## Execution gap, last 7 days",
    gapLine(g),
    rows.length ? ["| Item | Kind | Executed | Outcome |", "|---|---|---|---|", ...rows, g.items.length > max ? `| ... ${g.items.length - max} more | | | |` : ""].filter(Boolean).join("\n") : "Nothing produced or approved in the last 7 days.",
    "Executed: the execution lane carried it out (made the follow-on to-dos and working records it prescribes in the company MIND). Prepared: an owner-approved outward step is ready and waits on the owner's final go. Outward steps are never carried out by a bot.",
  ].join("\n\n");
}

/** What the planning CEO reads: the gap in two lines, and what to do about it. */
export function gapBrief(g: GapTable): string {
  const notYet = g.items.filter((r) => !r.executed && r.state !== "prepared" && r.state !== "refused").slice(0, 5).map((r) => `- ${r.title} (${r.state})`);
  return [
    `Execution gap, last 7 days: ${gapLine(g)}.`,
    notYet.length ? `Produced or approved but not carried out yet:\n${notYet.join("\n")}` : "",
    g.produced + g.approved > g.executed ? "Plan to close this gap: prefer items that carry out work already produced (and its follow-on to-dos) over new drafts." : "",
  ].filter(Boolean).join("\n");
}
