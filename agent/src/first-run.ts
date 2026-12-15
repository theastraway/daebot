// The first request of a new Daebot user (web/onboarding.js "Start"). It must come back fast and clean: live on daebot.live Dec 15 2026
// (to-do dfcf877b) it took 113-167 s on the account's big model, 10 tool calls, three receipt-gate retracts and an owner-gate card,
// and the user left after 17 s of "On it...". A turn sent with the "first_run" capability (on the first message of a chat only) runs as:
//   1. a notice at once: what Daebot is reading, and that the answer waits in this chat if they leave the app;
//   2. the reads done by the runtime itself, before the model is called: open to-dos, this week's calendar, unread email
//      (real calls, shown as tool rows and recorded as receipts, so the answer is sourced);
//   3. the fast model, read-only tools, at most FIRST_RUN_TOOL_ROUNDS more round(s) of lookups, then it must answer;
//   4. the receipt gate reads its "done/live/shipped" words as reports of the records it just read (TurnState.briefing): it changed nothing.
import type { ToolCall } from "./types.ts";

export const FIRST_RUN_CAP = "first_run";
/** After the runtime's own reads, the model may look up this many more rounds, then must answer. */
export const FIRST_RUN_TOOL_ROUNDS = 1;
/** The first-run reads run at once; one that is not back in this time is reported as not read and the turn goes on. */
export const FIRST_RUN_READ_MS = 12_000;
export const FIRST_RUN_TZ = "America/New_York";

/** Shown in the chat as soon as the first request starts. */
export const FIRST_RUN_NOTICE = "Reading your MIND, calendar and email now. This usually takes under a minute. You can leave the app: the answer will be waiting in this chat.";

/** The transient note when the lookups are used up. Never enters the transcript. */
export const FIRST_RUN_ANSWER_NOW = "(First-run summary: answer now from what you already read, in the shape the user asked for. No more lookups.)";

/** Tool result for a non-read call on a first-run turn: plain words, no gate card. */
export const FIRST_RUN_READ_ONLY = "not run: this first request only reads. Do not change, send or save anything now; offer it as one of the three things, and the user will ask for it.";

/** YYYY-MM-DD of `at` in `tz`. */
export function isoDateIn(at: number, tz = FIRST_RUN_TZ): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(at));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}`;
}

function addDaysIso(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function weekdayOf(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

/** The reads the runtime makes for the first request, for the tools this session has. Today through six days ahead for the calendar. */
export function firstRunReads(has: (name: string) => boolean, at: number, tz = FIRST_RUN_TZ): ToolCall[] {
  const today = isoDateIn(at, tz);
  const out: ToolCall[] = [];
  const id = (k: string) => `first-run-${k}-${at.toString(36)}`;
  if (has("mind_todos")) out.push({ id: id("todos"), name: "mind_todos", args: { action: "list", status: "in_progress" } });
  if (has("mind_calendar")) out.push({ id: id("calendar"), name: "mind_calendar", args: { action: "list", start: today, end: addDaysIso(today, 6) } });
  if (has("mind_mail")) out.push({ id: id("mail"), name: "mind_mail", args: { action: "inbox", unread_only: true, limit: 10 } });
  return out;
}

const READ_WORDS: Record<string, string> = { mind_todos: "their open to-dos", mind_calendar: "their calendar for the next 7 days", mind_mail: "their unread email" };
const SOURCE_WORDS: Record<string, string> = { mind_todos: "to-dos", mind_calendar: "calendar", mind_mail: "email" };

function joinWords(w: string[]): string {
  return w.length <= 1 ? (w[0] ?? "") : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`;
}

/** The system note for the first request: the date said plainly (the answer once called "Tuesday" tomorrow on a Tuesday), what was read
 *  and what is not connected (so the model does not spend its one lookup on it), and the rules. */
export function firstRunNote(at: number, o: { read?: readonly string[]; notConnected?: readonly string[] } = {}, tz = FIRST_RUN_TZ): string {
  const today = isoDateIn(at, tz);
  const tomorrow = addDaysIso(today, 1);
  const read = (o.read ?? []).map((n) => READ_WORDS[n]).filter(Boolean);
  const missing = (o.notConnected ?? []).map((n) => SOURCE_WORDS[n]).filter(Boolean);
  return [
    "[first run] This is the user's first request after setting up Daebot. They are waiting; answer fast.",
    `Today is ${weekdayOf(today)} (${today}, ${tz}). Tomorrow is ${weekdayOf(tomorrow)} (${tomorrow}). Say "today" or "tomorrow" only for those dates; name the weekday for any other day.`,
    `Their MIND context (identity, priorities, recent notes) is already loaded above${read.length ? `, and the runtime has already read ${joinWords(read)} (the tool results above)` : ""}. Answer from those; do not read them again.`,
    ...(missing.length ? [`No ${joinWords(missing)} is connected in MIND: say so in one short clause and do not look it up.`] : []),
    "Make at most one more lookup, and only if something essential is missing. Do not narrate what you are doing; write the answer.",
    "This request only reads: do not create, change, send or save anything. Put anything worth doing in the three things you offer.",
    "Write plain sentences for a person on a phone. No receipt lines, no MIND✓ or SURFACE✓ marks, no #c references, no tables.",
    "When a record says work is finished, say what the record says (\"the to-do says it shipped\") instead of claiming it yourself.",
  ].join("\n");
}

/** Is this turn a first-run request? Only a human's first message in the chat, sent with the capability. */
export function isFirstRun(caps: readonly string[], origin: "user" | "bot", priorUserMessages: number): boolean {
  return origin === "user" && priorUserMessages === 0 && caps.includes(FIRST_RUN_CAP);
}
