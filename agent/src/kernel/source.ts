// The source gate (Dec 13 2026, the 27 St Charles chat). Three failures it stops:
// 1. Asked "why did you hallucinate that and HOW", the model wrote a post-mortem from memory ("the email gave bare numbers with no
//    units", "the figures are annual") without re-reading the email, whose columns are labeled Base Rent / Annual Rent / Use SF /
//    Rental Per SF. When the user disputes a fact or asks why the agent said it, the answer may describe a source only after a fresh
//    read of that source in the same turn.
// 2. It then saved that false "CORRECTION" to MIND with mind_remember. A correction, or any stated fact about a source, is saved only
//    when a source read in the same turn contains the corrected figure or quote, and it is saved timestamped (ET), tagged
//    (correction, subject, source type), with a source reference and the id of the record it supersedes (filled in here, from the read).
// 3. It accepted the user's numeric premise ("$19 + $4.70 = break-even") against a rent roll it had already read. A premise or a
//    dispute in the user's message gets a turn note that names the sources to check (turnNote; the loop adds it, it never blocks).
import type { CallRecord, Gate, GateVerdict, ToolCall, TurnState } from "../types.ts";
import { callText, describeCall, figIn, figures, namedType, numPool, sourceTypeOf, type Fig } from "./receipt.ts";

// ---- what counts as a dispute
const DISPUTE = /\b(?:hallucinat\w*|why did you (?:say|think|write|claim|put|use|tell|get|assume|come up|decide)|why would you (?:say|think)|how did you (?:get|come up with|arrive at|calculate|figure)|where did you get|where (?:is|did) (?:that|this) (?:come|coming) from|that'?s (?:not right|not true|not correct|wrong|incorrect|false|not what)|(?:is|was|are|were|that'?s) (?:wrong|incorrect|not right|not true|false)|you(?:'re| are) wrong|you got (?:it|that|this) wrong|not what (?:it|he|she|they|the \w+) (?:says?|said|shows?)|(?:clearly|actually) (?:shows?|says?|states?|lists?|reads?)|you made (?:that|it|this) up|made (?:that|it|this) up|misread|are you sure|double[- ]check|check (?:that |it )?again|it'?s actually|it is actually|actually it'?s)\b/i;
/** The user disputes a fact or asks why the agent said it. */
export function isDispute(msg: string): boolean {
  return !!msg && DISPUTE.test(msg.replace(/[‘’]/g, "'"));
}

// ---- what counts as a statement about a source
const SOURCE_NOUN = String.raw`(?:e-?mails?|threads?|i-?messages?|messages?|texts?|rent roll|roll|records?|documents?|docs?|sheets?|spreadsheets?|tables?|pdfs?|attachments?|invoices?|leases?|contracts?|reports?|listings?|pages?|sites?|sources?|columns?|figures|numbers|units|files?|commits?|code|diff|logs?)`;
const SOURCE_VERB = String.raw`(?:says?|said|shows?|showed|shown|gave|gives?|lists?|listed|states?|stated|reads?|labels?|labell?ed|has|had|have|contains?|contained|were|are|was|is|broke|breaks|quotes?|quoted|mentions?|mentioned|reports?|reported)`;
const SOURCE_ASSERT = new RegExp(String.raw`\b${SOURCE_NOUN}\b[^.!?\n]{0,60}?\b${SOURCE_VERB}\b`, "i");
const CORRECTION = /\b(?:correction|corrected|correcting|misread|mis-read|actually|not monthly|not annual|are annual|are monthly)\b/i;

// Reads of a source. Display/media/write tools and memory writes are not reads.
const NOT_A_READ = new Set(["canvas_show", "image_generate", "video_generate", "media_workflow", "mind_remember", "mind_context", "bot_talk", "advisor", "task_board"]);
// Recall of what MIND already holds (including what the agent itself wrote there): not a primary source for what an email, file or page says.
const RECALL = new Set(["mind_query", "mind_kg", "mind_remember"]);

export function sourceReads(calls: CallRecord[]): CallRecord[] {
  return calls.filter((c) => c.result.ok && !!c.receipt && !NOT_A_READ.has(c.tool) && !/_write$/.test(c.tool));
}

function checked(text: string): Fig[] {
  return figures(text).filter((f) => f.checked);
}

/** The earlier reads the disputed figures came from: reads whose output holds a figure the draft or the user mentions. */
function disputedReads(earlier: CallRecord[], figs: Fig[], type?: string): CallRecord[] {
  const reads = sourceReads(earlier);
  const byFig = reads.filter((c) => { const pool = numPool(callText(c)); return figs.some((f) => figIn(f, pool)); });
  if (byFig.length) return byFig;
  return type ? reads.filter((c) => sourceTypeOf(c) === type) : [];
}

const ID_KEYS = ["message_id", "thread_id", "item_id", "id", "url", "path", "file", "file_path", "query", "q", "command"];
function idOf(c: CallRecord): string {
  const a = c.call.args ?? {};
  const k = ID_KEYS.find((x) => typeof a[x] === "string" && (a[x] as string).trim());
  return k ? `${k}=${String(a[k]).trim()}` : "";
}

/** A fresh read covers an earlier one when it is the same tool on the same thing, or its output holds the same figures. */
function covers(fresh: CallRecord, earlier: CallRecord, figs: Fig[]): boolean {
  if (fresh.tool === earlier.tool && idOf(fresh) === idOf(earlier)) return true;
  if (!figs.length) return false;
  const pool = numPool(callText(fresh));
  const inEarlier = figs.filter((f) => figIn(f, numPool(callText(earlier))));
  return inEarlier.length > 0 && inEarlier.some((f) => figIn(f, pool));
}

function redo(c: CallRecord): string {
  return `${c.tool} ${JSON.stringify(c.call.args ?? {}).slice(0, 160)}`;
}

/** The dispute rule on an answer: undefined when it holds. */
export function disputeVerdict(s: TurnState, draft: string): GateVerdict | undefined {
  if (!isDispute(s.userMessage)) return undefined;
  const plain = draft.replace(/```[\s\S]*?(?:```|$)/g, " ");
  const speaksOfSource = SOURCE_ASSERT.test(plain) || CORRECTION.test(plain) || /(?:MIND|SURFACE)✓/.test(plain);
  if (!speaksOfSource) return undefined;
  const earlier = (s.allCalls ?? []).filter((c) => !s.calls.includes(c));
  const figs = [...checked(plain), ...checked(s.userMessage)];
  const wanted = disputedReads(earlier, figs, namedType(plain) ?? namedType(s.userMessage));
  if (!wanted.length) return undefined; // nothing read earlier backs what is disputed: no source to go back to
  const fresh = sourceReads(s.calls);
  // Old receipts do not settle a dispute: the answer must stand on what the source says now.
  const stale = [...plain.matchAll(/(?:MIND|SURFACE)✓(?:\*\*)?\s*\[?#c(\d+)/g)].map((m) => "c" + m[1]).find((id) => earlier.some((c) => c.receiptId === id) && !s.calls.some((c) => c.receiptId === id));
  const reread = fresh.some((f) => wanted.some((w) => covers(f, w, figs)));
  if (reread && !stale) return undefined;
  const top = wanted.slice(0, 2);
  const reason = stale && reread
    ? `the user disputes a fact: cite this turn's re-read, not #${stale} from earlier, and answer only from what the source says now`
    : `the user disputes what a source says: re-read it in this turn before answering (call ${top.map((c) => `${redo(c)} again, it was #${c.receiptId}`).join("; or ")}). Answer only from what it says now; quote it. If it agrees with the user, say so; if it disagrees, say so with the quote. Never explain a mistake from memory.`;
  return {
    gate: "source", action: "block", reason,
    fallback: `I need to re-read the source (${top.map(describeCall).join(", ")}) before I can say what it shows or why I got it wrong, and I didn't get to it this turn. I won't guess. Ask me to check it and I'll quote it line by line.`,
  };
}

// ---- MIND writes of corrections and source facts
export type SourceKind = "email" | "imessage" | "code" | "commit" | "web" | "doc";

/** The source type a confirming read is, for the tag source:<type>. */
export function sourceKindOf(c: CallRecord, near?: number): SourceKind {
  const t = c.tool.toLowerCase();
  const a = c.call.args ?? {};
  const cmd = typeof a.command === "string" ? a.command : "";
  if (/\bgit\s+(?:log|show|blame|diff)\b/.test(cmd) || /github__(?:get_commit|list_commits)|commit/.test(t)) return "commit";
  const st = sourceTypeOf(c, near);
  if (st === "email") return "email";
  if (st === "message") return "imessage";
  if (st === "web") return "web";
  if (/read_file|grep|glob|^fs|desktop_(?:read|grep|glob)|github__get_file/.test(t) || (/bash|terminal/.test(t) && /\b(?:grep|rg|cat|sed|head|tail)\b/.test(cmd))) {
    const p = String(a.path ?? a.file ?? a.file_path ?? "");
    return /\.(?:md|txt|pdf|docx?|csv|xlsx?)$/i.test(p) ? "doc" : "code";
  }
  return "doc";
}

/** A pointer back to what was read: message/thread id, file path + line, commit SHA, URL, or MIND doc id. */
export function sourceRef(c: CallRecord, near: number): string {
  const a = c.call.args ?? {};
  const s = (k: string) => (typeof a[k] === "string" && (a[k] as string).trim() ? String(a[k]).trim() : "");
  const out = callText(c);
  const kind = sourceKindOf(c, near);
  if (kind === "commit") {
    const shas = [...out.slice(0, near + 200).matchAll(/\b(?:commit\s+)?([0-9a-f]{7,40})\b/g)].map((m) => m[1]).filter((x) => /[a-f]/.test(x) && /\d/.test(x));
    const shaFwd = shas.at(-1);
    const pr = /(?:\(#|PR #?|pull\/)(\d+)/.exec(out)?.[1];
    return [shaFwd ? `commit ${shaFwd}` : "", pr ? `PR #${pr}` : ""].filter(Boolean).join(", ") || `git output of #${c.receiptId}`;
  }
  if (s("message_id")) return `email message_id ${s("message_id")}`;
  if (s("thread_id")) return `${kind === "imessage" ? "iMessage" : "email"} thread_id ${s("thread_id")}`;
  if (s("url")) return `URL ${s("url")}`;
  const path = s("path") || s("file") || s("file_path");
  if (path || kind === "code") {
    const line = out.slice(0, near).split("\n").length;
    const numbered = /^\s*(\d+)[\t:→|]/.exec(out.slice(out.lastIndexOf("\n", near) + 1))?.[1];
    const grepHit = /^([^\s:]+):(\d+):/.exec(out.slice(out.lastIndexOf("\n", near) + 1));
    if (grepHit) return `${grepHit[1]}:${grepHit[2]}`;
    return `${path || "output"}${numbered ? `:${numbered}` : line > 1 ? ` (line ${line} of the read)` : ""}`;
  }
  const id = s("item_id") || s("id") || /\b(?:entry|document|doc)[:_ ]?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\b/i.exec(out.slice(Math.max(0, near - 1500), near + 300))?.[1];
  if (id) return `MIND ${id}`;
  const q = s("query") || s("q");
  return q ? `${c.tool} query "${q.slice(0, 80)}" (#${c.receiptId})` : `${describeCall(c)}`;
}

/** ISO date-time in New York with its offset: 2026-12-13T10:47:16-05:00. */
export function isoET(at: number): string {
  const d = new Date(at);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(d).map((p) => [p.type, p.value]));
  const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  const off = Math.round((local - Math.floor(at / 1000) * 1000) / 60000);
  const sign = off < 0 ? "-" : "+";
  const hh = String(Math.floor(Math.abs(off) / 60)).padStart(2, "0");
  const mm = String(Math.abs(off) % 60).padStart(2, "0");
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${sign}${hh}:${mm}`;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").split("-").filter(Boolean).slice(0, 4).join("-").slice(0, 40) || "general";
}

const QUOTE = /"([^"\n]{4,120})"|“([^”\n]{4,120})”/g;

/** Is this mind_remember call saving a correction or a stated fact about a source? */
export function isSourceFactWrite(call: ToolCall): boolean {
  if (call.name !== "mind_remember") return false;
  const a = call.args ?? {};
  const action = typeof a.action === "string" ? a.action : "create";
  if (!["create", "update", "supersede", "save", "remember"].includes(action)) return false;
  const text = `${typeof a.title === "string" ? a.title : ""}\n${typeof a.content === "string" ? a.content : ""}`;
  return CORRECTION.test(text) || SOURCE_ASSERT.test(text);
}

/** Earlier MIND entries in this chat that the correction replaces: ones this chat wrote or read that carry the same figures. */
function supersededIds(s: TurnState, figs: Fig[]): string[] {
  const out = new Set<string>();
  for (const c of s.allCalls ?? []) {
    if (c.tool !== "mind_remember" || !c.result.ok) continue;
    const o = String(c.result.output ?? "");
    const id = /"(?:entry_id|id)"\s*:\s*"([0-9a-f-]{8,})"/.exec(o)?.[1];
    if (!id) continue;
    const pool = numPool(`${o}\n${JSON.stringify(c.call.args ?? {})}`);
    if (!figs.length || figs.some((f) => figIn(f, pool))) out.add(id);
  }
  return [...out].slice(0, 10);
}

/**
 * The MIND-write rule on a mind_remember call. Blocks a correction or source fact that no read in this turn backs; otherwise
 * rewrites the call so the entry carries when it was confirmed (ET), its tags and source reference, and what it supersedes.
 */
function checkWrite(s: TurnState, call: ToolCall, now: number): { block?: GateVerdict; args?: Record<string, unknown>; note?: string } | undefined {
  if (!isSourceFactWrite(call)) return undefined;
  const a = call.args ?? {};
  const content = typeof a.content === "string" ? a.content : "";
  const title = typeof a.title === "string" ? a.title : "";
  const text = `${title}\n${content}`;
  const figs = checked(text);
  const quotes = [...text.matchAll(QUOTE)].map((m) => (m[1] ?? m[2]).trim()).filter((q) => !/^\d/.test(q));
  const named = namedType(text);
  const fresh = sourceReads(s.calls).filter((c) => !RECALL.has(c.tool) || (c.tool === "mind_query" && named === "message"));
  const earlier = (s.allCalls ?? []).filter((c) => !s.calls.includes(c));
  // A read confirms when it holds the corrected figures (every one the read could hold) or a quoted phrase, and is the kind of source named.
  let confirm: { c: CallRecord; at: number } | undefined;
  for (const c of fresh) {
    const out = callText(c);
    const pool = numPool(out);
    const hits = figs.filter((f) => figIn(f, pool));
    const qhit = quotes.find((q) => out.toLowerCase().includes(q.toLowerCase()));
    if (!hits.length && !qhit) continue;
    const at = hits.length ? figures(out).find((g) => figIn(hits[0], { nums: g.nums.map((n) => ({ v: n.v, dollar: g.dollar, pct: g.pct })) }))?.index ?? 0 : out.toLowerCase().indexOf(qhit!.toLowerCase());
    const t = sourceTypeOf(c, at);
    if (named && t && t !== named) continue;
    confirm = { c, at };
    break;
  }
  if (!confirm) {
    const suggest = disputedReads(earlier, figs, named).slice(0, 2);
    const what = figs.length ? `the figures ${figs.slice(0, 3).map((f) => `'${f.raw}'`).join(", ")}` : quotes.length ? `"${quotes[0]}"` : "what it says";
    return { block: {
      gate: "source", action: "block",
      reason: `this MIND entry states what a source says, and no read in this turn shows ${what}. Re-read the source first${suggest.length ? ` (${suggest.map((c) => `${redo(c)}, was #${c.receiptId}`).join("; or ")})` : " (the email, file, commit history or page it comes from)"}. If it agrees, save the correction; if it disagrees, tell the user with the quote and save nothing.`,
    } };
  }
  // Confirmed: fill in the format (Anthony, Dec 13 2026): ET timestamp, source reference, tags, supersedes.
  const kind = sourceKindOf(confirm.c, confirm.at);
  const ref = sourceRef(confirm.c, confirm.at);
  const stamp = isoET(now);
  // A finished report (type "document") is read by a person, and ordinary words like "the table ... has" match the source test. Unless it
  // corrects something, its confirmation goes in the tags and the tool note, never as a receipt line at the end of the page.
  const report = a.type === "document" && !/\b(?:correct(?:ion|ed|ing)|mis-?read)\b/i.test(text);
  const footer = report ? "" : `\n\nConfirmed ${stamp} (ET) against ${ref} (receipt #${confirm.c.receiptId}).`;
  const tags = Array.isArray(a.tags) ? a.tags.filter((t): t is string => typeof t === "string") : [];
  const subject = tags.find((t) => /^(?:project|entity|subject):/.test(t))?.replace(/^(?:project|entity|subject):/, "") ?? slug(title || content);
  const wantTags = [...(CORRECTION.test(text) ? ["correction"] : []), `subject:${subject}`, `source:${kind}`, ...(report ? [`confirmed:${stamp.slice(0, 10)}`] : [])];
  const newTags = [...new Set([...tags, ...wantTags])];
  const sup = Array.isArray(a.supersedes) ? a.supersedes : undefined;
  const autoSup = sup ?? supersededIds(s, figs);
  const rewriteArgs: Record<string, unknown> = {
    ...a,
    content: content.includes(`Confirmed ${stamp}`) ? content : report ? content : `${content.trimEnd()}${footer}`,
    tags: newTags,
    ...(autoSup.length || sup ? { supersedes: autoSup } : {}),
  };
  return { args: rewriteArgs, note: `confirmed ${stamp} against ${ref}; tags ${wantTags.join(", ")}${autoSup.length ? `; supersedes ${autoSup.join(", ")}` : ""}` };
}

/** The MIND-write rule as a gate verdict: a block when no read in this turn backs the entry, else undefined. */
export function writeVerdict(s: TurnState, call: ToolCall, now = Date.now()): GateVerdict | undefined {
  return checkWrite(s, call, now)?.block;
}

/**
 * The arguments a confirmed correction or source fact is saved with: content stamped "Confirmed <ISO ET> against <source ref>",
 * tags correction / subject:<slug> / source:<type>, and supersedes (given, or the earlier entries in this chat with the same figures).
 * undefined: not such a write, or not confirmed (the gate blocks those before they run).
 */
export function stampWrite(s: TurnState, call: ToolCall, now = Date.now()): Record<string, unknown> | undefined {
  return checkWrite(s, call, now)?.args;
}

// ---- turn notes (never block): the dispute and premise rules, said up front so the first draft gets it right
const PREMISE = /\b(?:break[- ]?even|breakeven|pays? for itself|covers? (?:it|the|our|my)|same as (?:what|the)|equal to|on par with|in line with|at market|market rate|what (?:they|tenants|he|she|we|everyone) (?:pay|pays|charge))\b/i;

/** A transient system note for this turn, or undefined. */
export function turnNote(s: TurnState): string | undefined {
  const msg = s.userMessage ?? "";
  const notes: string[] = [];
  const reads = sourceReads(s.allCalls ?? []).filter((c) => !RECALL.has(c.tool)).slice(-6);
  const list = reads.length ? ` Sources read in this chat: ${reads.map(describeCall).join("; ")}.` : "";
  if (isDispute(msg)) {
    notes.push(`[kernel:source] The user disputes a fact or asks why you said it. Before you answer, re-read the original source in this turn (the call your claim came from), then answer from what it says now and quote it. If it agrees with the user, correct yourself and save the correction; if it disagrees, say so with the quote and save nothing. Never explain a mistake from memory.${list}`);
  }
  if (PREMISE.test(msg) && /\d/.test(msg)) {
    notes.push(`[kernel:premise] The user's message states a numeric premise. Check it against the figures already read in this chat (cite the call that holds them) before you build on it. If they conflict, say so plainly first; never write an unchecked premise into a draft, P&L or email.${list}`);
  }
  return notes.length ? notes.join("\n") : undefined;
}

export const sourceGate: Gate = {
  name: "source",
  preTool(s, call) {
    return writeVerdict(s, call);
  },
  preAnswer(s, draft) {
    return disputeVerdict(s, draft);
  },
};
