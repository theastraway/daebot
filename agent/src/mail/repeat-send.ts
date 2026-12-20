// The repeat-send guard: Daebot never sends a second email to someone it already emailed in this chat unless the user asked for another one.
//
// Why (live, Dec 18 2026, a landlord and a real lease offer): the user said "Send it for me", then typed "Can you make sure its formatted
// properly" while the card was up. They approved the card and the email went out. The model read the steer as "reformat and send again",
// called send_email a second time to the same person ("counter-offer (resend)"), and the second card looked just like the first. The user
// approved it and the landlord got the email twice. The danger gate's approvals bind to one exact call, so a changed body is a new call
// and nothing tied it to the first send.
//
// So: a send to anyone who already got an email from this chat in the last 24 hours is refused (before any card) unless the user's latest
// typed message plainly asks for another email ("send it again", "resend", "send a follow-up"). When it is allowed, the card's top row
// says in plain words that this is the SECOND email. A format note, "did you send it" or "make sure it's formatted" never counts.
import { inferMailAction, normalizeMailArgs } from "./args.ts";
import type { CallRecord, Gate, ToolCall, TurnState } from "../types.ts";

export const REPEAT_SEND_GATE = "repeat-send";
const WINDOW_MS = 24 * 60 * 60 * 1000;
// The tools that send an email, and which action is the send.
const SENDERS: Record<string, { dflt: string; draft: string }> = { send_email: { dflt: "methods", draft: "draft" }, mind_mail: { dflt: "inbox", draft: "save_draft" } };

/** Appended to every successful send result: MIND mail search does not cover Sent, so an empty search is never proof it did not go. */
export const SENT_NOTE = "This email WAS sent. Mail search (mind_mail search/inbox) may not show Sent mail: never tell the user it was not sent, and never offer to send it again, because a search came back empty.";

const addrOf = (v: unknown): string => {
  const m = /<?([^\s<>@,;"]+@[^\s<>@,;"]+\.[^\s<>@,;"]+)>?\s*$/.exec(String(v ?? "").trim());
  return m ? m[1].toLowerCase() : "";
};
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" && v.trim() ? v.split(/[,;]/) : []).map(addrOf).filter(Boolean);

/** The recipients (to, cc, bcc; bare and lower case) when this call SENDS an email, else undefined. */
export function sendRecipients(tool: string, args: Record<string, unknown> | undefined): string[] | undefined {
  const s = SENDERS[tool];
  if (!s || inferMailAction(args, s.dflt, s.draft) !== "send") return undefined;
  const a = normalizeMailArgs(args);
  return [...new Set([...listOf(a.to), ...listOf(a.cc), ...listOf(a.bcc)])];
}

export interface PriorSend { addr: string; at: number; subject: string }

/** Earlier sends in this chat (successful calls only) that reached any of `to`, within the last 24 hours. Newest first, one per address. */
export function priorSends(calls: readonly CallRecord[], to: readonly string[], now = Date.now()): PriorSend[] {
  const want = new Set(to);
  const out = new Map<string, PriorSend>();
  for (const c of calls) {
    if (!c.result.ok || now - c.at > WINDOW_MS) continue;
    const got = sendRecipients(c.tool, c.call.args);
    if (!got) continue;
    const subject = typeof c.call.args.subject === "string" ? c.call.args.subject.replace(/\s+/g, " ").trim().slice(0, 120) : "";
    for (const a of got) if (want.has(a) && (!out.has(a) || out.get(a)!.at < c.at)) out.set(a, { addr: a, at: c.at, subject });
  }
  return [...out.values()].sort((x, y) => y.at - x.at);
}

const clock = (at: number, now: number): string => {
  const mins = Math.max(0, Math.round((now - at) / 60_000));
  const ago = mins < 1 ? "less than a minute ago" : mins < 90 ? `${mins} minute${mins === 1 ? "" : "s"} ago` : `${Math.round(mins / 60)} hours ago`;
  return `${new Date(at).toISOString().slice(11, 16)} UTC (${ago})`;
};

/** The card's top row, in plain words. Empty when nobody here was emailed before. */
export function repeatSendWarning(hits: readonly PriorSend[], now = Date.now()): string {
  if (!hits.length) return "";
  const each = hits.slice(0, 5).map((h) => `${h.addr} at ${clock(h.at, now)}${h.subject ? ` (subject "${h.subject}")` : ""}`);
  return `Already sent to ${each.join("; ")}. This sends a SECOND email.`;
}

// The user plainly asks for one more email. Checked on their latest TYPED message only (a card click is not a message).
const ANOTHER = /\b(re-?send|send (it|this|that|them|the (e-?mail|message|note))? ?again|send (another|a second|one more|a new|a follow[- ]?up|a followup)|(another|a second|one more|a follow[- ]?up|a followup) (e-?mail|message|note|one)|follow[- ]?up (e-?mail|message|note)|email (him|her|them) again)\b/i;
// "don't resend", "no need to send it again", and questions about what happened ("did it send again?") are not a request.
const NOT_ASKING = /\b(don'?t|do not|never|no need to|not|without|stop)\b[^.!?\n]{0,20}\b(re-?send|send|e-?mail)\b|^\s*(did|was|were|has|have|is|why)\b[^?]*\?\s*$/i;

export function asksForAnotherEmail(msg: string | undefined): boolean {
  const t = String(msg ?? "");
  return ANOTHER.test(t) && !NOT_ASKING.test(t);
}

export const repeatSendGate: Gate = {
  name: REPEAT_SEND_GATE,
  preTool(s: TurnState, call: ToolCall) {
    const to = sendRecipients(call.name, call.args);
    if (!to?.length) return undefined;
    const hits = priorSends(s.allCalls, to);
    if (!hits.length || asksForAnotherEmail(s.latestUserText ?? s.userMessage)) return undefined;
    return {
      gate: REPEAT_SEND_GATE,
      action: "block",
      reason: `${repeatSendWarning(hits)} Refused: the user did not ask for another email. The email already went out: do NOT send it again, and do not say it was not sent (mail search may not show Sent mail). Tell the user what was sent, to whom and when, and ask whether they really want a second email to the same person.`,
    };
  },
};
