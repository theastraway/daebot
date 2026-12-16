// Mail tool arguments as models really send them (live, daebot.live Dec 13 2026, deepseek-v4-flash): the body under another name
// (body, text, message, content, email_body, html), reply_to_message_id "none", and a draft call with no action at all, which used to
// fall through to "inbox" and silently read the mailbox instead. Shared by mind_mail and send_email so both read a call the same way.
//
// Rules: an alias fills body_text only when body_text is missing; "none" / "null" / "" ids are absent; a missing action is inferred
// only as a DRAFT (a recipient or a reply target plus a body), never as a send: sending must always be asked for by name.
import { stripHtml } from "../mind/apps-tools.ts";

export const BODY_ALIASES = ["body", "text", "message", "content", "email_body", "plain_text", "body_plain"] as const;
export const NONE = /^(none|null|undefined|nil|n\/a|-)?$/i;
export const ID_KEYS = ["reply_to_message_id", "message_id", "thread_id", "draft_id"] as const;

const hasText = (v: unknown): boolean => typeof v === "string" && v.trim() !== "";
const hasList = (v: unknown): boolean => (Array.isArray(v) ? v.some((x) => hasText(String(x ?? ""))) : hasText(v));

/** A copy of the args with the body under body_text and placeholder ids removed. The input is not changed. */
export function normalizeMailArgs(args: Record<string, unknown> | undefined): Record<string, unknown> {
  const a: Record<string, unknown> = { ...(args ?? {}) };
  if (!hasText(a.body_text)) {
    const alias = BODY_ALIASES.find((k) => hasText(a[k]));
    if (alias) a.body_text = a[alias];
    else if (hasText(a.html)) a.body_text = stripHtml(String(a.html));
  }
  for (const k of ID_KEYS) if (k in a && (a[k] === null || (typeof a[k] === "string" && NONE.test((a[k] as string).trim())))) delete a[k];
  if (typeof a.action === "string" && !a.action.trim()) delete a.action;
  return a;
}

/** The action a call means. Explicit wins. Without one: a draft when it has someone to write to (a recipient or a reply target) and a body;
 *  "incomplete" when it carries mail fields but not enough for a draft (never a silent inbox read); otherwise `dflt`. Never "send". */
export function inferMailAction(args: Record<string, unknown> | undefined, dflt: string, draftAction: string): string {
  const a = normalizeMailArgs(args);
  if (typeof a.action === "string" && a.action.trim()) return a.action.trim().toLowerCase();
  const target = hasList(a.to) || hasText(a.message_id) || hasText(a.reply_to_message_id);
  const mailish = target || hasText(a.subject) || hasText(a.body_text) || hasList(a.cc) || hasList(a.bcc);
  if (target && hasText(a.body_text)) return draftAction;
  return mailish ? "incomplete" : dflt;
}

/** One exact example call, for every "missing field" error. */
export function draftExample(tool: string, action = "save_draft"): string {
  return `Call it like this: ${tool} {"action":"${action}","to":["x@y.com"],"subject":"…","body_text":"the whole email text"}`;
}
