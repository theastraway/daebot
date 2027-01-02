import type { CallRecord, Gate, GateVerdict, TurnState } from "../types.ts";

export type ClaimKind = "completion" | "negative" | "fact";
export interface Claim { kind: ClaimKind; text: string; attributed?: boolean }
export interface ReceiptCheck { line: string; id: string; kind: "mind" | "surface"; valid: boolean; why?: string }

// "complete"/"operational" only count as claims in status form ("is complete", "fully operational"), not as ordinary adjectives.
const COMPLETION = /\b(done|built|shipped|live(?!\s+(?:in|with|on|from)\b|\s+at\s+\d)|deployed|merged|working(?!\s+(?:on|with|through|towards|from)\b)|fixed|ready(?!\s+to\b)|(?<!\b(?:no|any|not|without)\s)verified|passing|completed|launched|finished|(?:is|are|was|were|now|fully|been)\s+complete|(?:is|are|now|fully|be|been)\s+operational|(?<=\b(?:I|we|it|email|message|reply|mail|has been|have been|was|were|just|already|now)\s)sent)\b/i;
// Status adjectives are claims only in status form ("it is live", "tests passing", "went live"), never attributive ("the live STRATA re-run", "passing checks").
const ADJECTIVE_CLAIMS = new Set(["live", "working", "passing", "ready", "verified"]);
const STATUS_LEAD = /(?:\b(?:is|are|was|were|been|be|now|just|already|fully|all|went|goes|go|still|currently|seems?|looks?|stays?|remains?)|['\u2019](?:s|re)|[:\u2014-])\s*(?:\*\*|_)?$/i;
const STATUS_TRAIL = /^\s*(?:\*\*|_)?(?:[.,;:!)\u2014-]|$|at\b|now\b|again\b|and\b|for\b)/i;
// Not a claim: the clause before the word talks about what the user wants, what will or might happen, or negates it.
const NOT_A_CLAIM_LEAD = /\b(?:want(?:s|ed)?|need(?:s|ed)?|get(?:s|ting)?|if|when|once|until|unless|whether|will|won't|going to|gonna|let me|let's|can|could|should|would|might|may|must|how to|before|after|so that|in order to|to be|not|never|yet|no|isn't|aren't|wasn't|weren't|haven't|hasn't|hadn't|didn't|don't|doesn't|can't|couldn't|n't|instead of|rather than|(?:nothing|none|nobody)(?:\s+\w+)?\s+(?:is|was|were|has been|have been|went|got))\b[^.!?\n]*$/i;
// A fact inside an offer, plan, question-to-user or condition ("I'll email bob@x.com") asserts nothing yet.
const NOT_A_CLAIM_SENTENCE = /\b(?:I (?:couldn't|could not|can't|cannot) confirm|not (?:yet )?confirmed|unconfirmed|I'll|I will|I'd|I would|I can|I could|I'm going to|I am going to|let me|let's|want me to|shall I|should I|say the word|if you|when you|once you|want to|do you want|would you like|which one|which of)\b/i;
// A bare "I can't" is a refusal, not an existence claim: only "I can't find/see/access..." counts.
const NEGATIVE = /\b(doesn't exist|does not exist|no such|isn't supported|is not supported|not supported|there is no|there's no|I (?:can't|cannot|couldn't|could not) (?:find|locate|see|access|retrieve|recover|reset|read|open)|not stored|not available|isn't available|is not available|has no|have no|doesn't have|does not have|no support for)\b/i;
// Attribution makes echoing a figure from the user's own latest message legitimate.
const ATTRIBUTION = /\b(you said|you mentioned|you noted|you told me|you wrote|you stated|you put it|you (?:asked for|wanted|set|picked|chose|proposed|gave|suggested)|per your (?:message|note|email|text|instructions?)|as you (?:said|noted|mentioned|put it)|according to you|by your (?:count|numbers?)|from you|your (?:own )?(?:[$\d][\w$.,/–-]*\s+)?(?:instructions?|numbers?|figures?|target|rate|budget|cap|offer|ask|scenario|premise|assumption|estimate|math|terms|base|cap|number|price|rent))\b/i;
// A completion word the sentence attributes to a record ("the record says PR 3030 merged", "per the ticket it shipped")
// reports what that record says, not that the assistant saw it done: a valid MIND✓ receipt for the record covers it.
const RECORD_NOUN = String.raw`(?:MIND\s+)?(?:record|ticket|to-?do|card|entry|log|board|issue|item|document|doc|note|PR description|commit message|changelog)s?`;
const RECORD_ATTRIBUTION = new RegExp(String.raw`\b(?:(?:the|this|that|its|their|his|her|each)\s+${RECORD_NOUN}\s+(?:says|said|states|stated|shows|showed|lists|listed|reports|reported|claims|claimed|notes|noted|marks|marked|records|recorded)|(?:according to|per|as recorded in|as marked in)\s+(?:the\s+|a\s+|its\s+)?${RECORD_NOUN}|marked\s+(?:as\s+)?(?:done|completed|fixed|merged|shipped|resolved))\b`, "i");
// A completion word inside an account of a mistake ("I built the whole P&L on a wrong number") reports what went wrong, not that
// anything is done: it needs no SURFACE✓ receipt (Dec 13 2026: a post-mortem was held for "built" until it shipped unverified).
const MISTAKE_NARRATIVE = /^(?=.*\bI\b).*\b(?:mistake|my error|misread|mis-read|misunderst\w*|hallucinat\w*|assumed|without (?:checking|verifying)|never (?:checked|verified|cross-checked))\b/i;
// Dollar figures and percentages are read as numbers (figures() below), so "$18–20K" is one claim worth 18,000–20,000 and is never
// "sourced" by an unrelated "$18,229.17" that merely starts with the same characters (Dec 13 2026, the 27 St Charles chat).
const FACT_PATTERNS: RegExp[] = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/,          // email
  /\b(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/i,                              // 8+ char hex / uuid segment / long digit id
  /\(?\b\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/,                         // phone
];

// ---- figures: numbers as numbers
// One figure: "$4.62", "81.4%", "$18–20K", "8,750", "$13.73–$15.34". Each number carries the tolerance its written precision allows
// ("$4.6K" quotes 4,620; "$19" quotes $19.00 but not $19.80). "Checked" figures are the ones a source must back: dollar amounts,
// percentages, thousands groups, decimals and k/M amounts. Bare small integers ("3 months", "5-year") and years are not.
export interface FigNum { v: number; tol: number; distinctive: boolean }
export interface Fig { raw: string; index: number; nums: FigNum[]; dollar: boolean; pct: boolean; checked: boolean }
const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const MULT = String.raw`\s?(?:[kK](?![a-zA-Z])|[mM](?![a-zA-Z])|mm\b|bn\b|thousand\b|million\b|billion\b)`;
const FIG_RE = new RegExp(String.raw`(?<![\w.#])(\$\s?)?(${NUM})(${MULT})?(?:\s?(?:–|—|-|to)\s?(\$\s?)?(${NUM})(${MULT})?)?(\s?(?:%|percent\b))?`, "g");

function multOf(suffix: string | undefined, dollar: boolean): number {
  const t = (suffix ?? "").trim().toLowerCase();
  if (!t) return 1;
  if (t === "k" || t === "thousand") return 1e3;
  if (t === "bn" || t === "billion") return 1e9;
  if (t === "mm" || t === "million") return 1e6;
  if (t === "m") return dollar ? 1e6 : 0; // "5m" without a $ is minutes or meters, not millions
  return 1;
}

function figNum(raw: string, mult: number): FigNum {
  const dec = (raw.split(".")[1] ?? "").length;
  const v = Number(raw.replace(/,/g, "")) * mult;
  return { v, tol: 0.5 * 10 ** -dec * mult + 1e-9, distinctive: raw.includes(",") || dec > 0 || v >= 1000 };
}

/** Every number in `text`, as figures. A range's suffix and $ carry to its first number ("$18–20K" is $18K to $20K). */
export function figures(text: string): Fig[] {
  const out: Fig[] = [];
  for (const m of text.matchAll(FIG_RE)) {
    const [raw, d1, n1, s1, d2, n2, s2, pct] = m;
    const dollar = !!(d1 || d2);
    let m2 = n2 ? multOf(s2, dollar) : 1;
    let m1 = multOf(s1, dollar);
    if (m1 === 0 || m2 === 0) { m1 ||= 1; m2 ||= 1; if (!dollar) continue; }
    if (n2 && !s1 && s2) m1 = m2;
    const nums = [figNum(n1, m1), ...(n2 ? [figNum(n2, m2)] : [])];
    const hasMult = m1 > 1 || m2 > 1;
    const checked = dollar || !!pct || hasMult || nums.some((n) => n.distinctive && /[.,]/.test(raw));
    out.push({ raw: raw.trim(), index: m.index!, nums, dollar, pct: !!pct, checked });
  }
  return out;
}

/** The numbers a text states, for matching a figure against it. */
export interface NumPool { nums: { v: number; dollar: boolean; pct: boolean }[] }
export function numPool(text: string, extra: number[] = []): NumPool {
  const nums: NumPool["nums"] = [];
  // JSON states a percentage in the key: {"usedPct":68.8,"alarmPct":70} holds 70%.
  for (const f of figures(text)) { const pct = f.pct || (!f.dollar && /(?:pct|percent(?:age)?)\\?["']?\s*[:=]\s*$/i.test(text.slice(Math.max(0, f.index - 24), f.index))); for (const n of f.nums) nums.push({ v: n.v, dollar: f.dollar, pct }); }
  for (const x of extra) nums.push({ v: x, dollar: true, pct: false });
  return { nums };
}

/**
 * Does `pool` state figure `f`? Every number of the figure must be there within its written precision. A small round number
 * ("$19", "81%") must match a number of the same kind ($ or %), so "$19" is not "found" in a date or a count.
 * loose: any number counts (the user's own short messages, where "19 dollar a sqft" states $19).
 */
export function figIn(f: Fig, pool: NumPool, loose = false): boolean {
  return f.nums.every((n) => pool.nums.some((p) => Math.abs(p.v - n.v) <= n.tol && (loose || n.distinctive || (f.pct ? p.pct : f.dollar ? p.dollar : true))));
}

// A receipt starts its line; a list marker ("- ", "* ", "• ", "1. ") or bold before it still counts.
const RECEIPT_PREFIX = String.raw`^[ \t]*(?:[-*•]|\d+[.)])?[ \t]*(?:\*\*)?`;
const RECEIPT_LINE = new RegExp(RECEIPT_PREFIX + String.raw`(MIND✓|SURFACE✓)(?:\*\*)? #c(\d+)\b.*$`, "gm");

/** The answer as a person reads it: receipt lines (MIND✓ / SURFACE✓) are for the kernel's gate, never shown. Blank lines left behind are collapsed. */
export function stripReceiptLines(text: string): string {
  if (!text || !/(MIND|SURFACE)✓/.test(text)) return text;
  const tidy = (t: string) => t.replace(/\n{3,}/g, "\n\n").replace(/^\s*\n+/, "").replace(/\s+$/, "");
  const out = tidy(text.replace(new RegExp(RECEIPT_PREFIX + String.raw`(?:MIND✓|SURFACE✓).*(?:\r?\n|$)`, "gm"), ""));
  if (out) return out;
  // The whole reply sat on receipt lines ("SURFACE✓ #c1 The cup is cream..."): keep the words, drop only the markers, so the
  // person never gets an empty bubble (Dec 5 2026, sandbox).
  return tidy(text.replace(new RegExp(RECEIPT_PREFIX + String.raw`(?:MIND✓|SURFACE✓)(?:\*\*)?(?:[ \t]+#c\d+\b)?[ \t:—-]*`, "gm"), ""));
}

function normApos(s: string): string {
  return s.replace(/[‘’]/g, "'");
}

function stripFences(s: string): string {
  return s.replace(/```[\s\S]*?(?:```|$)/g, " ");
}

// Text in which claims are looked for: no code, no quotes, no receipt lines.
function claimText(draft: string): string {
  let t = stripFences(normApos(draft));
  t = t.replace(/`[^`\n]*`/g, " ");
  t = t.replace(new RegExp(RECEIPT_PREFIX + "(MIND✓|SURFACE✓).*$", "gm"), " ");
  t = t.replace(/"[^"\n]{0,300}"/g, " ").replace(/“[^”\n]{0,300}”/g, " ");
  return t;
}

function squash(s: string): string {
  return s.toLowerCase().replace(/\s+/g, "");
}

// ---- price grounding
// A dollar figure is sourced when a successful tool output in this chat states the same price. Compared as numbers, not text:
// "$0.04" quotes "$0.040", and "$0.34" quotes a $0.336 catalog price rounded to the cents the answer shows (half a unit of
// the last digit written). An invented price, or a total nobody computed, still needs a receipt.
const DOLLAR = /\$\s?(\d[\d,]*(?:\.\d+)?)/g;
// Daebot's own media tools price from its media catalog (MIND /developer/v1/media/models, the from_usd per unit): the figures
// they compute (meta.estimateUsd, meta.eachUsd, meta.costUsd, per step) are catalog prices, a legitimate source for a quote.
export const MEDIA_PRICE_TOOLS = new Set(["media_workflow", "image_generate", "video_generate"]);

function dollarValue(raw: string): number {
  return Number(raw.replace(/,/g, ""));
}

function metaPrices(v: unknown, out: number[], depth = 0): void {
  if (depth > 3 || !v || typeof v !== "object") return;
  if (Array.isArray(v)) { for (const x of v.slice(0, 200)) metaPrices(x, out, depth + 1); return; }
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (/usd$/i.test(k) && typeof x === "number" && Number.isFinite(x)) out.push(x);
    else if (typeof x === "object") metaPrices(x, out, depth + 1);
  }
}

/** Prices the chat's successful tool calls stated: every $ figure in an output, plus the catalog figures media tools computed. */
export function groundedPrices(calls: CallRecord[]): number[] {
  const out: number[] = [];
  for (const c of calls) {
    if (!c.result.ok) continue;
    for (const m of c.result.output.matchAll(DOLLAR)) out.push(dollarValue(m[1]));
    if (MEDIA_PRICE_TOOLS.has(c.tool)) metaPrices(c.result.meta, out);
  }
  return out;
}


// opts.userMessage: a fact that appears in the latest user message is exempt only when the same sentence
// carries attribution ("you said", "per your message", ...). An unattributed echo is still a claim.
// First completion word in `sent` that really asserts finished work; undefined for plans, wishes, negations and adjective uses.
function completionClaim(sent: string): string | undefined {
  for (const m of sent.matchAll(new RegExp(COMPLETION.source, "gi"))) {
    const word = m[1];
    const before = sent.slice(0, m.index);
    if (NOT_A_CLAIM_LEAD.test(before)) continue;
    if (/\b(?:the|a|an|this|that|these|those|your|my|our|its|their|any|each|every|of|last|latest|previous)\s+$/i.test(before)) continue; // "the deployed build": attributive, not a claim
    if (ADJECTIVE_CLAIMS.has(word.toLowerCase())) {
      const after = sent.slice(m.index! + word.length);
      if (!STATUS_LEAD.test(before) && !(before.trim() === "" && STATUS_TRAIL.test(after))) continue;
    }
    return word;
  }
  return undefined;
}

// opts.grounded: squashed outputs of this chat's tool calls; an email, id or phone that appears verbatim in one is sourced, not guessed.
// opts.outputs: the same outputs, raw; a dollar figure or percentage they state (as a number, figIn) is sourced too.
// opts.prices: prices those calls stated (groundedPrices, incl. the media catalog's meta figures); a dollar figure equal to one is sourced.
// opts.userMessages: the user's earlier messages in this chat; with attribution ("your $19 target") a figure from any of them is theirs.
export function findClaims(draft: string, opts: { userMessage?: string; userMessages?: string[]; grounded?: string[]; outputs?: string[]; prices?: number[] } = {}): Claim[] {
  const claims: Claim[] = [];
  const text = claimText(draft);
  const userText = squash(normApos(opts.userMessage ?? ""));
  const pool = numPool((opts.outputs ?? opts.grounded ?? []).join("\n"), opts.prices ?? []);
  const userPools = [opts.userMessage ?? "", ...(opts.userMessages ?? [])].filter(Boolean).map((u) => numPool(u));
  for (const line of text.split("\n")) {
    for (const sentence of line.split(/(?<=[.!?])\s+/)) {
      const sent = sentence.trim();
      if (!sent || sent.endsWith("?")) continue;
      const neg = NEGATIVE.exec(sent);
      if (neg) claims.push({ kind: "negative", text: neg[1] });
      const comp = MISTAKE_NARRATIVE.test(sent) ? undefined : completionClaim(sent);
      if (comp) claims.push({ kind: "completion", text: comp.toLowerCase(), ...(RECORD_ATTRIBUTION.test(sent) ? { attributed: true } : {}) });
      const planned = NOT_A_CLAIM_SENTENCE.test(sent);
      if (planned) continue;
      const attributed = ATTRIBUTION.test(sent);
      // Every figure: a sourced unit price must not carry an invented total in the same sentence.
      for (const f of figures(sent)) {
        if (!f.dollar && !f.pct) continue;
        if (figIn(f, pool)) continue;
        if (attributed && userPools.some((u) => figIn(f, u, true))) continue;
        claims.push({ kind: "fact", text: f.raw });
      }
      for (const re of FACT_PATTERNS) {
        for (const m of sent.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"))) {
          if (opts.grounded?.some((g) => g.includes(squash(m[0])))) continue;
          if (userText && attributed && userText.includes(squash(m[0]))) continue;
          claims.push({ kind: "fact", text: m[0] });
        }
      }
    }
  }
  return claims;
}

// earlier: calls from earlier turns of this session. A MIND✓ receipt may cite one (the record was read in this
// chat, so a follow-up turn need not re-read it); a SURFACE✓ receipt must be from this turn (a live check goes stale).
export function validReceipts(draft: string, calls: CallRecord[], earlier: CallRecord[] = []): ReceiptCheck[] {
  const out: ReceiptCheck[] = [];
  const src = stripFences(draft);
  for (const m of src.matchAll(RECEIPT_LINE)) {
    const kind = m[1] === "MIND✓" ? "mind" : "surface";
    const id = "c" + m[2];
    const rec = calls.find((c) => c.receiptId === id) ?? (kind === "mind" ? earlier.find((c) => c.receiptId === id) : undefined);
    let why: string | undefined;
    if (!rec) why = kind === "surface" && earlier.some((c) => c.receiptId === id) ? `#${id} is a live check from an earlier turn; run it again this turn` : `#${id} is not a call from this chat`;
    else if (rec.receipt !== kind) why = `#${id} is a ${rec.receipt ?? "non-receipt"} call, not ${kind}`;
    else if (!rec.result.ok) why = `#${id} failed`;
    out.push({ line: m[0], id, kind, valid: why === undefined, why });
  }
  return out;
}

// The MIND a call asked: its `mind` argument, or the session's own MIND (the empty string).
function tenantOf(c: CallRecord): string {
  const m = c.call.args.mind;
  return typeof m === "string" ? m.trim().toLowerCase() : "";
}

// Query text WITH the tenant: the same sentence asked of two different MINDs is two different queries.
function queryText(c: CallRecord): string {
  const a = c.call.args;
  const q = a.query ?? a.question ?? a.q ?? a.search;
  const raw = typeof q === "string" ? q : JSON.stringify(a);
  return `${tenantOf(c)}|${raw.toLowerCase().replace(/\s+/g, " ").trim()}`;
}

// Negative claims need, on EACH tenant the turn queried, >= 2 successful mind calls with different query text,
// or one call with list_bare:true on that tenant. (The roster tool is not evidence about any MIND's content.)
export function negativeEvidenceOk(calls: CallRecord[]): boolean {
  const ok = calls.filter((c) => c.result.ok && c.tool !== "mind_tenants");
  const bare = new Set(ok.filter((c) => c.call.args.list_bare === true).map(tenantOf));
  const perTenant = new Map<string, Set<string>>();
  for (const c of ok.filter((x) => x.receipt === "mind")) {
    const t = tenantOf(c);
    if (!perTenant.has(t)) perTenant.set(t, new Set());
    perTenant.get(t)!.add(queryText(c));
  }
  for (const t of bare) if (!perTenant.has(t)) perTenant.set(t, new Set());
  if (perTenant.size === 0) return false;
  for (const [t, qs] of perTenant) if (!bare.has(t) && qs.size < 2) return false;
  return true;
}

// Media the assistant just made and is showing: a successful image_generate / video_generate / media_workflow call this turn
// whose chat link (/sessions/<id>/photos/<id> or /videos/<job>) the draft embeds IS the surface, seen now. It backs completion
// words about that deliverable ("here's your poster, done") without a separate SURFACE✓ line. Other claims still need receipts.
const MEDIA_PRODUCERS = new Set(["image_generate", "video_generate", "media_workflow"]);
const MEDIA_LINK = /\/sessions\/[^\s)"'<>]+\/(?:photos|videos)\/[^\s)"'<>]+/g;
export function showsProducedMedia(draft: string, calls: CallRecord[]): boolean {
  for (const c of calls) {
    if (!c.result.ok || c.receipt !== "surface" || !MEDIA_PRODUCERS.has(c.tool)) continue;
    for (const link of String(c.result.output ?? "").match(MEDIA_LINK) ?? []) if (draft.includes(link)) return true;
  }
  return false;
}

// ---- content-matched receipts (Dec 13 2026, the 27 St Charles chat)
// A receipt backs only what its call actually returned. "Zack already floated $18–20K/month (MIND✓ #c61)" cited an email read that
// never says it (the figure came from an iMessage record), and the gate let it through because #c61 was a real call. Now every
// cited figure is looked up in the cited call's FULL output (never the preview); a miss is a wrong source, and the reason names the
// call that does hold it, or says nothing in the chat does.

export interface Citation { kind: "mind" | "surface"; ids: string[]; line: boolean; figs: Fig[]; sentence: string; raw: string }
const CITE_RE = /(MIND|SURFACE)✓(?:\*\*)?\s*((?:\[?#c\d+\]?(?:\([^)\s]*\))?(?:\s*(?:,|&|and|\/)\s*)?)+)/g;
// Where a cited clause starts or ends: a sentence end, ; : — + , or a table cell.
const CLAUSE_BREAK = /[.!?](?=\s|$)|;|:\s|\s[—–]\s|,\s|\s\+\s|\||\(/g;
// A computed result ("= $23.62") is the answer's own arithmetic, not something the cited source says.
const COMPUTED = /(?:=|≈|~=)\s*\**\s*$/;
// Display tools put the answer's own content on a surface; what they showed is in their arguments, not their output.
const DISPLAY_TOOLS = new Set(["canvas_show"]);
// Calls whose output is media or a screenshot: no text to match a figure against.
const NO_TEXT_TOOLS = new Set(["image_generate", "video_generate", "media_workflow", "screen", "computer", "app", "desktop_screen", "desktop_computer", "desktop_app", "view_photo"]);

function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") out.push(i + 1);
  return out;
}

function clauseBounds(line: string, at: number, end: number): { before: string; after: string } {
  let start = 0;
  const head = line.slice(0, at).replace(/[\s([]*$/, ""); // "... 8,750 SF (MIND✓ #c61)": the paren opens the citation, it ends nothing
  at = head.length;
  for (const m of head.matchAll(CLAUSE_BREAK)) start = m.index! + m[0].length;
  let stop = line.length;
  CLAUSE_BREAK.lastIndex = 0;
  const rest = line.slice(end);
  const nb = /[.!?](?=\s|$)|;|\s[—–]\s|,\s|\s\+\s|\||\(|(?:MIND|SURFACE)✓/.exec(rest);
  if (nb) stop = end + nb.index;
  return { before: line.slice(start, at), after: line.slice(end, stop) };
}

function checkedFigs(clause: string): Fig[] {
  return figures(clause).filter((f) => f.checked && !COMPUTED.test(clause.slice(0, f.index)));
}

/** Every MIND✓ / SURFACE✓ citation in the draft (receipt lines and inline ones) with the figures it is cited for. */
export function citations(draft: string): Citation[] {
  const out: Citation[] = [];
  const src = stripFences(normApos(draft));
  for (const line of src.split("\n")) {
    for (const m of line.matchAll(CITE_RE)) {
      const ids = [...m[2].matchAll(/#c(\d+)/g)].map((x) => "c" + x[1]);
      const kind = m[1] === "MIND" ? "mind" : "surface";
      const isLine = new RegExp(RECEIPT_PREFIX + "$").test(line.slice(0, m.index));
      let figs: Fig[];
      if (isLine) {
        // A receipt line: "<what you asked> -> <what it returned>". The part after the arrow (or the first sentence) is what the call said.
        let tail = line.slice(m.index! + m[0].length);
        const arrow = tail.search(/->|→/);
        if (arrow >= 0) tail = tail.slice(arrow + 2);
        tail = tail.split(/(?<=[.!?])\s+(?=[A-Z*_])/)[0];
        figs = checkedFigs(tail);
      } else {
        const { before, after } = clauseBounds(line, m.index!, m.index! + m[0].length);
        figs = checkedFigs(before);
        if (!figs.length) figs = checkedFigs(after);
      }
      const sentence = line.split(/(?<=[.!?])\s+/).find((x, _i, all) => {
        const off = line.indexOf(x);
        return off <= m.index! && m.index! < off + x.length + 1;
      }) ?? line;
      out.push({ kind, ids, line: isLine, figs, sentence, raw: m[0] });
    }
  }
  return out;
}

export type SourceType = "email" | "message" | "web";
const TYPE_WORDS: [SourceType, RegExp][] = [
  ["email", /\b(?:e-?mails?|inbox|mail thread)\b/i],
  ["message", /\b(?:i-?messages?|imsgs?|text messages?|texts|texted|sms|whatsapp)\b/i],
  ["web", /\b(?:web ?sites?|web ?pages?|online|listings?|loopnet|crexi|articles?|search results?)\b/i],
];
const TYPE_NAMES: Record<SourceType, string> = { email: "an email", message: "an iMessage/text", web: "a web page" };

/** The source type a sentence names, when it names exactly one. */
export function namedType(sentence: string): SourceType | undefined {
  const hits = TYPE_WORDS.filter(([, re]) => re.test(sentence)).map(([t]) => t);
  return hits.length === 1 ? hits[0] : undefined;
}

/** What kind of source a call read, judged from the tool, or for a MIND recall from the words around `near` in its output. */
export function sourceTypeOf(c: CallRecord, near?: number): SourceType | undefined {
  const t = c.tool.toLowerCase();
  if (/mail|gmail|outlook|email/.test(t)) return "email";
  if (/imessage|sms|whatsapp|text_message|messages_/.test(t)) return "message";
  if (/^web_|browser|^search$/.test(t)) return "web";
  if (near === undefined) return undefined;
  const out = String(c.result.output ?? "");
  const ctx = out.slice(Math.max(0, near - 400), near + 200);
  if (/\bi-?messages?\b|\bsms\b|text messages?|\btexted\b|whatsapp/i.test(ctx)) return "message";
  if (/\be-?mail\b|\bsubject:|\bfrom:\s[^\n]*@/i.test(ctx)) return "email";
  return undefined;
}

/** The text a figure cited to this call must appear in: its full output, plus the content it displayed for a display tool. */
export function callText(c: CallRecord): string {
  const out = String(c.result.output ?? "");
  return DISPLAY_TOOLS.has(c.tool) ? `${out}\n${JSON.stringify(c.call.args ?? {})}` : out;
}

/** Where in a call's text a figure is (index of the first matching number), or -1. */
function figAt(f: Fig, text: string): number {
  if (!figIn(f, numPool(text))) return -1;
  const first: Fig = { ...f, nums: f.nums.slice(0, 1) };
  for (const g of figures(text)) if (figIn(first, { nums: g.nums.map((n) => ({ v: n.v, dollar: g.dollar, pct: g.pct })) })) return g.index;
  return 0;
}

/** A short handle for a call: "#c61 (mind_mail message 1a25d611a82163cd)". */
export function describeCall(c: CallRecord): string {
  const a = c.call.args ?? {};
  const act = typeof a.action === "string" ? ` ${a.action}` : "";
  const idKey = ["message_id", "thread_id", "item_id", "id", "url", "path", "file", "query", "q"].find((k) => typeof a[k] === "string" && (a[k] as string).trim());
  const idv = idKey ? ` ${String(a[idKey]).trim().slice(0, 80)}` : "";
  return `#${c.receiptId} (${c.tool}${act}${idv})`;
}

export interface SourceProblem { fig: string; reason: string; sentence: string }

/**
 * Cited figures that the cited call does not contain (a wrong source), or that it contains under another name than the sentence
 * gives it ("the email thread shows" for an iMessage record). userMessages: what the user wrote in this chat (their own figures).
 */
export function sourceProblems(draft: string, calls: CallRecord[], earlier: CallRecord[] = [], userMessages: string[] = []): SourceProblem[] {
  const out: SourceProblem[] = [];
  const all = [...calls, ...earlier];
  const userPools = userMessages.filter(Boolean).map((u) => numPool(u));
  for (const cite of citations(draft)) {
    const recs = cite.ids.map((id) => all.find((c) => c.receiptId === id)).filter((c): c is CallRecord => !!c && c.result.ok && !NO_TEXT_TOOLS.has(c.tool));
    if (!recs.length) continue; // a missing or failed call is the receipt check's business (validReceipts / inline check below)
    for (const f of cite.figs) {
      // A quantity the user gave ("for 8,750 SF") is context, not the cited claim; their dollar figures and rates still need the right source.
      // So is one the sentence attributes to the user ("your $19 target").
      if ((!f.dollar && !f.pct || ATTRIBUTION.test(normApos(cite.sentence))) && userPools.some((u) => figIn(f, u, true))) continue;
      const holder = recs.map((c) => ({ c, at: figAt(f, callText(c)) })).find((x) => x.at >= 0);
      const cited = recs.map((c) => `#${c.receiptId}`).join(", ");
      if (holder) {
        const said = namedType(cite.sentence);
        const real = sourceTypeOf(holder.c, holder.at);
        if (said && real && said !== real) {
          out.push({ fig: f.raw, sentence: cite.sentence, reason: `'${f.raw}' is in #${holder.c.receiptId}, which is ${TYPE_NAMES[real]}, but your sentence calls it ${TYPE_NAMES[said]}: name the real source` });
        }
        continue;
      }
      const elsewhere = all.filter((c) => c.result.ok && !NO_TEXT_TOOLS.has(c.tool) && !recs.includes(c)).map((c) => ({ c, at: figAt(f, callText(c)) })).find((x) => x.at >= 0);
      let where: string;
      if (elsewhere) {
        const t = sourceTypeOf(elsewhere.c, elsewhere.at);
        where = `It is in ${describeCall(elsewhere.c)}${t ? `, ${TYPE_NAMES[t]}` : ""}: cite that call and name that source`;
      } else if (userPools.some((u) => figIn(f, u, true))) {
        where = `It is the user's own figure: attribute it to them ("your ...", "you said ..."), not to a source`;
      } else {
        where = "No call in this chat contains it: say plainly you couldn't confirm it, or show the math if you computed it";
      }
      out.push({ fig: f.raw, sentence: cite.sentence, reason: `wrong source: '${f.raw}' is not in ${cited} (${recs.map((c) => c.tool).join(", ")}). ${where}` });
    }
  }
  return out;
}

/** Inline citations (not on a receipt line) of calls that are not in this chat. A made-up receipt id is a made-up source. */
function phantomCitations(draft: string, calls: CallRecord[], earlier: CallRecord[]): string[] {
  const out: string[] = [];
  for (const cite of citations(draft)) {
    if (cite.line) continue; // receipt lines are checked by validReceipts
    for (const id of cite.ids) if (!calls.some((c) => c.receiptId === id) && !earlier.some((c) => c.receiptId === id)) out.push(id);
  }
  return out;
}

// ---- shipping honestly when the gate is still not satisfied
/** Added after a sentence the gate could not confirm, when the answer ships out of regenerations. Visible, plain, honest. */
export const UNCONFIRMED_MARK = "_(I couldn't confirm this)_";
/** Put first when the answer ships out of regenerations and no single sentence could be marked. */
export const UNCONFIRMED_LEAD = "_(I couldn't confirm the claims below against a source in this chat.)_";
const INLINE_CITE = new RegExp(String.raw`\s*\(?\s*(?:MIND|SURFACE)✓(?:\*\*)?\s*(?:\[?#c\d+\]?(?:\([^)\s]*\))?(?:\s*(?:,|&|and|\/)\s*)?)+\)?`, "g");

/**
 * Marks every sentence that carries one of `claims` as unconfirmed, and drops the citations it gave for it (a cited source
 * that does not back the sentence must not be shown as its source). Code, receipt lines and unflagged sentences are untouched.
 * Returns the text and how many sentences it marked.
 */
export function markUnconfirmed(draft: string, claims: string[]): { text: string; marked: number } {
  const want = [...new Set(claims.map((c) => c.trim()).filter(Boolean))];
  if (!want.length) return { text: draft, marked: 0 };
  let marked = 0;
  let inFence = false;
  // A receipt line that is itself flagged names a call never made: it is dropped, not shown as a source.
  const lines = draft.split("\n").filter((line) => !(want.includes(line.trim()) && new RegExp(RECEIPT_PREFIX + "(?:MIND✓|SURFACE✓)").test(line))).map((line) => {
    if (/^\s*```/.test(line)) { inFence = !inFence; return line; }
    if (inFence || new RegExp(RECEIPT_PREFIX + "(?:MIND✓|SURFACE✓)").test(line)) return line;
    if (!want.some((c) => normApos(line).includes(c))) return line;
    const table = /^\s*\|.*\|\s*$/.test(line);
    if (table) {
      marked++;
      return line.replace(INLINE_CITE, "").replace(/\s*\|\s*$/, ` ${UNCONFIRMED_MARK} |`);
    }
    return line.split(/(?<=[.!?])(?=\s)/).map((sent) => {
      if (!want.some((c) => normApos(sent).includes(c))) return sent;
      marked++;
      const clean = sent.replace(INLINE_CITE, "");
      const m = /^([\s\S]*?)([.!?]*)(\**)\s*$/.exec(clean)!;
      return `${m[1]}${m[3]} ${UNCONFIRMED_MARK}${m[2]}`;
    }).join("");
  });
  return { text: lines.join("\n"), marked };
}

function userTexts(s: TurnState): string[] {
  return [s.userMessage, ...(s.userMessages ?? [])].filter((x): x is string => typeof x === "string" && !!x);
}

/** What the receipt gate would still flag in `draft`: the text of each unconfirmed claim (for markUnconfirmed). */
export function unconfirmedClaims(s: TurnState, draft: string): string[] {
  const earlier = (s.allCalls ?? []).filter((c) => !s.calls.includes(c));
  const out = sourceProblems(draft, s.calls, earlier, userTexts(s)).map((p) => p.fig);
  const v = receiptVerdict(s, draft, true);
  return [...out, ...(v?.unconfirmed ?? [])];
}

/** A briefing turn whose calls this turn all read, and that read something. */
export function briefingOnly(s: TurnState): boolean {
  return s.briefing === true && s.calls.length > 0 && s.calls.every((c) => c.class === "read");
}

const ON_SCREEN_APP = String.raw`(?:Preview|Safari|Chrome|Finder|Acrobat|(?:the|your|a)\s+(?:screen|browser|workspace|desktop|mac))`;
const ON_SCREEN = new RegExp(String.raw`\b${ON_SCREEN_APP}\s+is\s+(?:now\s+)?(?:open|frontmost|in front|the front app)\b|\b(?:is|are)\s+(?:now\s+|all\s+|both\s+)?(?:open|up|showing)\s+(?:in|on)\s+${ON_SCREEN_APP}\b`, "i");
/** "Preview is open with your three PDFs": what is on the screen right now, which only a look in this turn can show. */
export function onScreenClaim(draft: string): string | undefined {
  for (const line of claimText(draft).split("\n")) for (const sent of line.split(/(?<=[.!?])\s+/)) {
    const m = ON_SCREEN.exec(sent);
    if (m && !sent.trim().endsWith("?") && !NOT_A_CLAIM_SENTENCE.test(sent) && !NOT_A_CLAIM_LEAD.test(sent.slice(0, m.index))) return m[0];
  }
  return undefined;
}

const SENT = /\b(?:(?:is|are|was|were|been|got|now|both|all|just)\s+(?:now\s+|both\s+|all\s+|already\s+)?(?:sent|emailed|texted|paid)|(?:sent|emailed|texted)\s+to\s+\S+|status:?\s+sent)\b/i;
const SENT_IN_RECORD = /(?<!\b(?:not|never|nothing|haven['’]t|hasn['’]t|wasn['’]t|isn['’]t)\s+(?:been\s+|yet\s+)?)\b(?:sent|emailed|texted|paid)\b/i;
/** "Both invoices are sent": the kind of done that reaches other people or moves money. */
export function sentClaim(draft: string): string | undefined {
  for (const line of claimText(draft).split("\n")) for (const sent of line.split(/(?<=[.!?])\s+/)) {
    const m = SENT.exec(sent);
    if (m && !sent.trim().endsWith("?") && !NOT_A_CLAIM_SENTENCE.test(sent) && !NOT_A_CLAIM_LEAD.test(sent.slice(0, m.index)) && !/\b(?:not|never|nothing|none|neither|no|nobody)\b[^,;:]*$/i.test(sent.slice(0, m.index))) return m[0];
  }
  return undefined;
}

const ON_CANVAS = /\b(?:is|are|now)\s+(?:now\s+|all\s+|both\s+|open\s+|up\s+|live\s+|rebuilt\s+|updated\s+)*(?:on|in)\s+(?:the|your)\s+(?:canvas|workspace)\b|\bsame page on the canvas\b/i;
const canvasCall = (c: CallRecord): boolean => c.tool === "canvas_show" || c.tool === "canvas_open" || c.tool === "mind_invoices";
const FRESH = /\b(?:again|now|new|updated|rebuilt|back (?:on|in)|refreshed|latest)\b/i;
/** "It is on the canvas now", when the last try to put it there failed or there was none (Jan 1 2027: said twice, the old page still showing). */
export function canvasClaim(draft: string, s: TurnState): string | undefined {
  const all = s.allCalls?.length ? s.allCalls : s.calls;
  const last = [...all].reverse().find(canvasCall);
  const whole = s.receiptsIssued !== undefined && s.receiptsIssued === all.length; // every call of this chat is known
  // "It is on the canvas again / now / updated" is about this turn: a page shown earlier does not make it true.
  const thisTurn = s.calls.some((c) => canvasCall(c) && c.result.ok);
  const old = last ? last.result.ok : !whole;
  if (thisTurn) return undefined;
  for (const sent of claimText(draft).split(/\n|(?<=[.!?])\s+/)) {
    const m = ON_CANVAS.exec(sent);
    if (m && !sent.trim().endsWith("?") && !NOT_A_CLAIM_SENTENCE.test(sent) && !NOT_A_CLAIM_LEAD.test(sent.slice(0, m.index)) && !/\b(?:not|never|nothing|none)\b/i.test(sent.slice(0, m.index)) && (!old || FRESH.test(sent))) return m[0];
  }
  return undefined;
}

// ---- Work claimed, promised or refused in a turn that did none of it (Jan 1 2027: nine asks for one line in an email draft, answered
// "the draft is updated", "the new draft is in Gmail, the old one is deleted", "I will do it", "I cannot edit it", with no call at all).
// A general rule, for every kind of work: the words need a call from THIS turn. The next round is then forced to call a tool.
const THING = String.raw`(?:draft|e-?mail|message|reply|file|folder|document|doc|page|brochure|deck|report|sheet|spreadsheet|invoice|contract|form|pdf|image|photo|video|event|meeting|invite|reminder|task|to-?do|card|project|note|contact|record|ticket|routine|bot|setting|branch|repo|site|post|line|sentence|section|version|one|change|edit|copy|list|logo)s?`;
const DID = String.raw`(?:updated|saved|edited|changed|deleted|removed|added|replaced|discarded|created|rebuilt|rewritten|renamed|moved|scheduled|booked|cancell?ed|uploaded|downloaded|installed|posted|published|filed|submitted|archived|corrected|fixed|inserted|connected|turned (?:on|off))`;
const DID_IT = new RegExp(String.raw`\b(?:the|your|that|this|a|new|old|both|all)\b[^.!?\n]{0,60}?\b${THING}\b[^.!?\n]{0,40}?\b(?:is|are|was|were|has been|have been)\s+(?:now\s+|all\s+|both\s+|already\s+|just\s+)*${DID}\b|\b${THING}\s+(?:now\s+)?(?:saved|added|updated|deleted|created|removed|replaced)\b(?!\s+(?:by|in the past))|\bI(?:['’]ve| have)?\s+(?:just\s+|now\s+|also\s+)*(?:${DID}|set up)\b|\b(?:draft|e-?mail|event|file|document|it)\s+is\s+(?:now\s+)?in\s+(?:your\s+)?(?:Gmail|Outlook|Drafts|calendar|mailbox|Downloads|Desktop)\b`, "i");
const WILL_DO = /^(?:(?:ok(?:ay)?|got it|understood|right|yes|sure|you(?:['’]re| are) right)[,.!:]?\s+)*(?:(?:now|next)[,:]?\s+)?(?:I(?:['’]ll|\s+will|['’]m going to|\s+am going to)\s+(?:now\s+|just\s+|go\s+)?(?:do|add|update|edit|change|fix|put|save|send|create|make|open|write|build|move|delete|replace|type|read|pull|check|look|get|find|run)\b|(?:next|now)\s+I\s+\w+|(?:doing|fixing|adding|updating|saving|sending|pulling|checking|opening|building|writing)\s+(?:it|that|this|them|the)\b)/i;
const WAITS = /\b(?:if|when|once|unless|until|after|whether|as soon as|next time|from now on|in (?:the )?future|tomorrow|later|tonight|every|each|say|tell me|want me|your (?:ok|okay|yes|go))\b|\b(?:will|['’]ll|going to)\s+not\b|\bwon['’]t\b|\?/i;
const CANT = new RegExp(String.raw`\bI\s+(?:can['’]?t|cannot|can not|am (?:not able|unable) to|have no way to|don['’]t have (?:a way|access|the ability) to)\s+(?:see or |see and )?(?:directly\s+)?(?:edit|update|change|open|send|save|delete|read|access|reach|touch|type|see|show|create|move|book|schedule)\b[^.!?\n]{0,60}?\b(?:${THING}|gmail|outlook|inbox|mailbox|drafts|calendar|drive|window|screen|canvas|workspace|MIND)\b`, "i");
// The user asks about the past or about the work itself: a recap of earlier turns is then the right answer.
const ASKS_ABOUT = /^\s*(?:(?:so|and|but|ok(?:ay)?|wait)[,\s]+)*(?:what|which|who|when|where|how (?:many|much|long|come|did)|did|have|has|are|is|was|were|why|status|recap|summar|explain|tell me)\b/i;
// Notes Daebot keeps for itself: never proof that the user's own thing changed.
const OWN_NOTES = /^(?:task_board|mind_remember|mind_context|mind_query|todo|learn|skill_load|tool_search|advisor|recall)\b/;

const didWork = (c: CallRecord): boolean => c.result.ok && c.class !== "read" && !OWN_NOTES.test(c.tool);
const sentences = (draft: string): string[] => claimText(stripReceiptLines(draft)).split(/\n+|(?<=[.!?])\s+/).map((x) => x.replace(/^[\s>*_#-]+/, "").trim()).filter(Boolean);

// "I said it was saved and never ran the tool", and then the answer ends there: owning up is not the work either.
const OWNS_UP = /\bI (?:said|told you|claimed|reported)\b[^.!?\n]{0,80}\b(?:never|did(?:n['’]t| not)|have(?:n['’]t| not)|had(?:n['’]t| not)|made no|no (?:tool|call))\b|\b(?:no tool (?:ran|has run|was (?:run|called))|(?:that|it|#c\d+) was (?:a lie|false|not true))\b|\bI (?:still )?(?:have not|haven['’]t|did not|didn['’]t|never) (?:actually )?(?:fired?|ran|run|called?|made|used?) (?:a|any|the|that|it)\b/i;
const STOP_WORDS = /\b(?:stop|don['’]?t (?:do|touch|change|send|edit)|do not (?:do|touch|change|send|edit)|leave it|forget it|never ?mind|cancel)\b/i;

export function idleClaim(s: TurnState, draft: string): { kind: "did" | "will" | "cant" | "owns"; text: string } | undefined {
  const asked = (s.latestUserText ?? s.userMessage ?? "").trim();
  if (!asked || asked.startsWith("[") || s.briefing) return undefined; // a routine, a bot or a grader writes reports, not replies
  if (s.calls.some(didWork)) return undefined;
  const all = sentences(draft);
  const raw = draft.split("\n").filter((l) => /^\s*(?:[-*•]\s*)?(?:\*\*)?SURFACE✓/.test(l)).map((l) => l.replace(/^.*?#c\d+\s*/, ""));
  // Recounting work an earlier turn really did is fine when the user asked about it, or when the sentence says it was earlier.
  const recap = ASKS_ABOUT.test(asked) && (s.allCalls ?? []).some(didWork);
  const EARLIER = /\b(?:earlier|before|already|yesterday|last (?:time|turn|week|night)|previous(?:ly)?|at \d|on (?:mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))\b/i;
  const denies = /\b(?:not|never|nothing|none|neither|no|nobody|wasn['’]t|weren['’]t|isn['’]t|didn['’]t|haven['’]t|hasn['’]t|false|lied|wrong(?:ly)?|claimed|said|you)\b/i;
  // Work another turn or a coding agent did, checked on its surface in this turn, is proved by that check. Mail, calendar, canvas and
  // invoices are not: a lookup there never shows that this turn changed them.
  const checked = !/\b(?:draft|gmail|outlook|e-?mail|calendar|canvas|invoice)s?\b/i.test(draft) && validReceipts(draft, s.calls).some((r) => r.valid && r.kind === "surface");
  // Text rewritten right here in the answer ("I updated the paragraph: ...") needs no tool, as long as no other place is named.
  const here = (draft.length > 400 || /^\s*>|```/m.test(draft)) && !/\b(?:gmail|outlook|drafts?|calendar|canvas|workspace|saved|sent|deleted|file|folder|mailbox|invoice)\b|(?:MIND|SURFACE)✓/i.test(draft);
  if (!recap && !checked && !here) for (const x of [...all, ...raw]) {
    const m = DID_IT.exec(x);
    if (!m || x.endsWith("?") || denies.test(x.slice(0, m.index + m[0].length)) || EARLIER.test(x) || NOT_A_CLAIM_SENTENCE.test(x) || NOT_A_CLAIM_LEAD.test(x.slice(0, m.index))) continue;
    return { kind: "did", text: m[0] };
  }
  const tail = all.slice(-4);
  const will = tail.find((x) => WILL_DO.test(x) && !WAITS.test(x));
  if (will && !tail.some((x) => x.endsWith("?"))) return { kind: "will", text: will.slice(0, 160) };
  const owns = STOP_WORDS.test(asked) || /\?\s*$/.test(draft.trim()) ? undefined : all.find((x) => OWNS_UP.test(x));
  if (owns) return { kind: "owns", text: owns.slice(0, 160) };
  const cant = s.calls.length === 0 ? all.find((x) => CANT.test(x)) : undefined;
  return cant ? { kind: "cant", text: CANT.exec(cant)![0] } : undefined;
}

function idleVerdict(s: TurnState, draft: string): GateVerdict | undefined {
  const c = idleClaim(s, draft);
  if (!c) return undefined;
  const why = c.kind === "did" ? `you said '${c.text}' but no call in this turn changed anything` : c.kind === "will" ? `you said '${c.text}' and then stopped without doing it` : c.kind === "owns" ? `you owned up to work that was never done ('${c.text}') and still left it undone` : `you said '${c.text}' without trying`;
  return {
    gate: "receipt", action: "block", mustAct: true, unconfirmed: [c.text],
    reason: `${why}. Do the work NOW with a tool, in this turn, then check the result and report only what it says. An existing email draft: mind_mail action "drafts" finds it and "edit_draft" changes it in place. If a tool fails, try the next way; if nothing works, say which tool failed and what it said.`,
    fallback: c.kind === "cant" || c.kind === "owns" ? undefined : "That is not done. I haven't changed anything yet, and I should not have said otherwise.",
  };
}

// "All green" over a check that failed or never ran (Jan 1 2027: "All surfaces green. Nothing to report.", and below it an HTTP 404 and "Render
// events not checked this cycle", on a day with an outage). The headline is what people read, so the exception belongs in it.
const ALL_CLEAR = /\ball\s+(?:\w+\s+){0,3}(?:green|clear|healthy|passing|operational|up and running)\b|\beverything(?:['’]s| is| looks)\s+(?:green|healthy|fine|up|working|clear)\b|^[\s*_>#-]*no (?:issues|problems|failures)(?:\s+(?:found|detected|to report))?\s*[.!]/im; // "no failures" only as its own line: "Render: 6 deploys. No failures." speaks for Render alone
const EXCEPTION = /\b(?:except|but|other than|apart from|aside from|however|not checked|could(?:n['’]t| not) check)\b/i;
// "Not all green", "isn't all green", "can't say all green": the honest answer, never an all-clear.
const DENIED = /(?:\bnot|\bcannot|n['’]t)\s+(?:(?:be|say|call|it|quite|yet|currently)\s+){0,3}["“'*_]*(?:all|everything)\b/i;
// "daebot.live/health → passed (disk, bots all green)": an address named BEFORE the words on that line makes them about that one site.
const ONE_SITE = /\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/i;
const NOT_CLEAR = /[⚠✗❌]|\b(?:HTTP|status)\s*(?:code\s*)?[45]\d\d\b|\b(?:not|never|wasn['’]t|weren['’]t|could(?:n['’]t| not)(?: be)?)\s+check(?:ed)?\b|\bskipped\b|\b(?:un(?:reachable|available|checked|verified)|inaccessible)\b|\b(?:can(?:no|['’])t|could(?: not|n['’]t))\s+(?:be\s+)?(?:check|read|reach|fetch|access|load|see|verif|quer)\w*/i;
/** Answers the USER said are expected ("a 404 on api.example.com is expected, not a failure"): host + code. The bot's own "(expected)" never counts. */
function expectedAnswers(users: string[]): { host: string; code: string }[] {
  const out: { host: string; code: string }[] = [];
  for (const s of users.join("\n").split(/(?<=[.!?;])\s+|\n/)) {
    if (!/\b(?:is|are) (?:expected|normal|fine|ok(?:ay)?)\b|\bnot an? (?:failure|error|problem|incident)\b/i.test(s) || /\b(?:is|are) not (?:expected|normal|fine|ok)/i.test(s)) continue;
    for (const host of s.match(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi) ?? []) for (const code of s.match(/\b[45]\d\d\b/g) ?? []) out.push({ host: host.toLowerCase(), code });
  }
  return out;
}
const hasHost = (text: string, host: string): boolean => new RegExp(`(?<![a-z0-9.-])${host.replace(/\./g, "\\.")}(?![a-z0-9-]|\\.[a-z0-9])`, "i").test(text);
const hasCode = (text: string, code: string): boolean => new RegExp(`\\b${code}\\b`).test(text);

export function falseAllClear(draft: string, calls: CallRecord[], users: string[] = []): { text: string; why: string } | undefined {
  // Each line of its own, then each sentence; "no failures" must start the LINE, so a later sentence of a line is not a headline.
  const line = draft.split(/\n/).flatMap((l) => l.split(/(?<=[.!?])\s+/).filter((x, i) => ALL_CLEAR.test(x) && !DENIED.test(x) && !ONE_SITE.test(l.slice(0, l.indexOf(x) + ALL_CLEAR.exec(x)!.index)) && (i === 0 || !/^[\s*_>#-]*no\b/i.test(x)))).find((x) => !EXCEPTION.test(x));
  if (!line) return undefined;
  const expected = expectedAnswers(users);
  const rest = draft.replace(line, "").split("\n").filter((l) => !expected.some((e) => hasHost(l, e.host) && hasCode(l, e.code))).join("\n");
  const own = NOT_CLEAR.exec(rest)?.[0];
  if (own) return { text: ALL_CLEAR.exec(line)![0], why: `your own report also says '${own}'` };
  const last = new Map<string, CallRecord>(); // a check that failed and then passed on a retry is fine
  for (const c of calls) last.set(c.tool + JSON.stringify(c.call.args ?? {}), c);
  // A call refused for a missing argument and then repeated with it (every argument it had, plus more) is that retry too.
  const retried = (c: CallRecord): boolean => calls.slice(calls.indexOf(c) + 1).some((d) => d.result.ok && d.tool === c.tool && Object.entries((c.call.args ?? {}) as Record<string, unknown>).every(([k, v]) => JSON.stringify((d.call.args as Record<string, unknown> | undefined)?.[k]) === JSON.stringify(v)));
  const failed = [...last.values()].find((c) => !c.result.ok && !retried(c) && !expected.some((e) => hasHost(JSON.stringify(c.call.args ?? {}), e.host) && hasCode(c.result.output, e.code)));
  return failed ? { text: ALL_CLEAR.exec(line)![0], why: `${failed.tool} failed in this turn and you did not say so` } : undefined;
}

function receiptVerdict(s: TurnState, draft: string, all = false): GateVerdict | undefined {
  const earlier = (s.allCalls ?? []).filter((c) => !s.calls.includes(c));
  const block = (reason: string, unconfirmed: string[]): GateVerdict => ({ gate: "receipt", action: "block", reason, unconfirmed });
  // 1. Content: every cited figure must be in the call it is cited to (runs even when the figure is "grounded" somewhere else).
  const wrong = sourceProblems(draft, s.calls, earlier, userTexts(s));
  if (wrong.length && !all) return block(wrong[0].reason + (wrong.length > 1 ? ` (${wrong.length - 1} more cited figure${wrong.length > 2 ? "s" : ""} not in their sources: ${wrong.slice(1, 4).map((w) => `'${w.fig}'`).join(", ")})` : ""), wrong.map((w) => w.fig));
  const phantom = phantomCitations(draft, s.calls, earlier);
  if (phantom.length && !all) return block(`#${phantom[0]} is not a call from this chat: cite a call you made, or say plainly you couldn't confirm it`, []);
  // What is on the user's screen changes: a receipt from an earlier turn proves nothing now (Jan 1 2027: "Preview is open" on a day-old receipt).
  const shown = onScreenClaim(draft);
  if (shown && !s.calls.some((c) => c.result.ok)) return block(`you said '${shown}' but opened and checked nothing in this turn: open it now (canvas_open shows a file beside the chat), or say it is not open`, [shown]);
  const idle = all ? undefined : idleVerdict(s, draft);
  if (idle) return idle;
  const clear = falseAllClear(draft, s.calls, [...userTexts(s), ...(s.taskText ? [s.taskText] : [])]);
  if (clear) return block(`you said '${clear.text}' but ${clear.why}: open with what failed or was not checked, and count only the checks that passed. Anything you did not try in THIS turn, try now with its tool: an earlier report that it could not be done proves nothing`, [clear.text]);
  const canvas = canvasClaim(draft, s);
  if (canvas) return block(`you said '${canvas}' but nothing new was put there (no canvas call worked): call canvas_show now with the full content, or say it is not showing yet`, [canvas]);
  // A receipt line naming a call that was never made is a made-up source, and one real receipt beside it does not excuse it
  // (Jan 1 2027: "both invoices are sent", receipts #c162 and #c163 with invented email ids; neither call existed, neither invoice went out).
  const invented = validReceipts(draft, s.calls, earlier).filter((r) => s.receiptsIssued !== undefined && Number(r.id.slice(1)) > s.receiptsIssued);
  if (invented.length) return block(`your receipt #${invented[0].id} names a call you never made: do the work now with a tool, or say plainly it is not done`, [...invented.map((r) => r.line.trim()), ...[sentClaim(draft)].filter((x): x is string => !!x)]);
  // "Sent" needs the send itself (an action this turn that worked), or a record read in this chat that says so.
  const sent = sentClaim(draft);
  if (sent && !s.calls.some((c) => c.result.ok && c.class !== "read") && ![...s.calls, ...earlier].some((c) => c.result.ok && SENT_IN_RECORD.test(c.result.output))) {
    return block(`you said '${sent}' but nothing was sent in this turn: send it now with the right tool (mind_invoices action "send" for an invoice), or say it is not sent`, [sent]);
  }
  // 2. Claims: grounding. A fact copied from any successful tool output in this chat is sourced, not guessed.
  const okCalls = [...s.calls, ...earlier].filter((c) => c.result.ok);
  const grounded = okCalls.map((c) => squash(c.result.output));
  const outputs = okCalls.map((c) => callText(c));
  let claims = findClaims(draft, { userMessage: s.userMessage, userMessages: s.userMessages, grounded, outputs, prices: groundedPrices([...s.calls, ...earlier]) });
  if (claims.some((c) => c.kind === "completion") && showsProducedMedia(draft, s.calls)) claims = claims.filter((c) => c.kind !== "completion");
  // A read-only briefing (the first-run summary, first-run.ts) changed nothing and did nothing: its "done", "live" or "shipped" can only
  // report what the records it read this turn say, and its "no meetings" what those reads returned. Facts (emails, ids, phones, $ and %)
  // are still checked against the reads. Any write in the turn, or a turn that read nothing, and the full gate applies.
  if (briefingOnly(s)) claims = claims.filter((c) => c.kind === "fact");
  // "Reply with the single word ready": saying the word back is the whole request, not a report of work.
  const said = draft.replace(/[^\p{L}\p{N}\s]/gu, "").trim().toLowerCase();
  if (said && said.split(/\s+/).length <= 4 && /\b(?:reply|respond|answer|say|write|repeat|return|output)\b/i.test(s.userMessage ?? "") && (s.userMessage ?? "").toLowerCase().includes(said)) return undefined;
  if (claims.length === 0) return undefined;
  const receipts = validReceipts(draft, s.calls, earlier);
  const good = receipts.filter((r) => r.valid);
  if (good.length === 0) {
    const first = claims[0];
    const bad = receipts.find((r) => !r.valid);
    const badNote = bad ? ` (your receipt ${bad.why})` : "";
    const kind = first.kind === "negative" ? "MIND✓ #cN after querying" : first.kind === "completion" ? "SURFACE✓ #cN" : "MIND✓ #cN or SURFACE✓ #cN";
    // A price: the one right source is Daebot's own media catalog, never a provider's pricing page.
    const priceHint = first.kind === "fact" && first.text.startsWith("$") ? `; for a media price or plan cost, run media_workflow action "plan" (or image_generate / video_generate) and quote its figures, never web-search model prices` : "";
    return block(`claim '${first.text}' has no valid receipt${badNote}: run a check and cite it as ${kind}${priceHint}`, claims.map((c) => c.text));
  }
  const comps = claims.filter((c) => c.kind === "completion" && !c.attributed);
  // A change this turn made, whose result came back (the draft as the mailbox now holds it), is its own proof: no second look needed.
  const changed = good.some((r) => s.calls.some((c) => c.receiptId === r.id && didWork(c)));
  if (comps.length && !changed && !good.some((r) => r.kind === "surface")) {
    return block(`claim '${comps[0].text}' needs a SURFACE✓ #cN receipt (a MIND✓ receipt does not prove it is done): open the real surface and cite it`, comps.map((c) => c.text));
  }
  const negs = claims.filter((c) => c.kind === "negative");
  if (negs.length && !negativeEvidenceOk(s.calls)) {
    return block(`negative claim '${negs[0].text}' needs 2 differently worded mind_query calls (or one list with list_bare:true) this turn: query again with other wording`, negs.map((c) => c.text));
  }
  return undefined;
}

export const receiptGate: Gate = {
  name: "receipt",
  preAnswer(s, draft) {
    return receiptVerdict(s, draft);
  },
};
