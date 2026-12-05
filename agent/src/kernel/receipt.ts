import type { CallRecord, Gate, GateVerdict } from "../types.ts";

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
const NOT_A_CLAIM_LEAD = /\b(?:want(?:s|ed)?|need(?:s|ed)?|get(?:s|ting)?|if|when|once|until|unless|whether|will|won't|going to|gonna|let me|let's|can|could|should|would|might|may|must|how to|before|after|so that|in order to|to be|not|never|yet|no|isn't|aren't|wasn't|weren't|haven't|hasn't|hadn't|didn't|don't|doesn't|can't|couldn't|n't|instead of|rather than)\b[^.!?\n]*$/i;
// A fact inside an offer, plan, question-to-user or condition ("I'll email bob@x.com") asserts nothing yet.
const NOT_A_CLAIM_SENTENCE = /\b(?:I'll|I will|I'd|I would|I can|I could|I'm going to|I am going to|let me|let's|want me to|shall I|should I|say the word|if you|when you|once you|want to|do you want|would you like|which one|which of)\b/i;
// A bare "I can't" is a refusal, not an existence claim: only "I can't find/see/access..." counts.
const NEGATIVE = /\b(doesn't exist|does not exist|no such|isn't supported|is not supported|not supported|there is no|there's no|I (?:can't|cannot|couldn't|could not) (?:find|locate|see|access|retrieve|recover|reset|read|open)|not stored|not available|isn't available|is not available|has no|have no|doesn't have|does not have|no support for)\b/i;
// Attribution makes echoing a figure from the user's own latest message legitimate.
const ATTRIBUTION = /\b(you said|you mentioned|you noted|you told me|you wrote|you stated|you put it|per your (?:message|note|email|text)|as you (?:said|noted|mentioned|put it)|according to you|by your (?:count|numbers?))\b/i;
// A completion word the sentence attributes to a record ("the record says PR 3030 merged", "per the ticket it shipped")
// reports what that record says, not that the assistant saw it done: a valid MIND✓ receipt for the record covers it.
const RECORD_NOUN = String.raw`(?:MIND\s+)?(?:record|ticket|to-?do|card|entry|log|board|issue|item|document|doc|note|PR description|commit message|changelog)s?`;
const RECORD_ATTRIBUTION = new RegExp(String.raw`\b(?:(?:the|this|that|its|their|his|her|each)\s+${RECORD_NOUN}\s+(?:says|said|states|stated|shows|showed|lists|listed|reports|reported|claims|claimed|notes|noted|marks|marked|records|recorded)|(?:according to|per|as recorded in|as marked in)\s+(?:the\s+|a\s+|its\s+)?${RECORD_NOUN}|marked\s+(?:as\s+)?(?:done|completed|fixed|merged|shipped|resolved))\b`, "i");
const FACT_PATTERNS: RegExp[] = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/,          // email
  /\$\s?\d[\d,]*(?:\.\d+)?/,                                       // dollar amount
  /\b\d+(?:\.\d+)?\s?%/,                                           // percentage
  /\b\d+(?:\.\d+)?\s?percent\b/i,                                 // percentage, spelled out
  /\b(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/i,                              // 8+ char hex / uuid segment / long digit id
  /\(?\b\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/,                         // phone
];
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

function priceSourced(fact: string, prices: readonly number[]): boolean {
  const m = /^\$\s?(\d[\d,]*(?:\.(\d+))?)$/.exec(fact.trim());
  if (!m || !prices.length) return false;
  const v = dollarValue(m[1]);
  const tol = 0.5 * 10 ** -(m[2]?.length ?? 0) + 1e-9;
  return prices.some((p) => Math.abs(p - v) <= tol);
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

// opts.grounded: squashed outputs of this turn's tool calls; a fact that appears verbatim in one is sourced, not guessed.
// opts.prices: prices those calls stated (groundedPrices); a dollar figure equal to one is sourced too.
export function findClaims(draft: string, opts: { userMessage?: string; grounded?: string[]; prices?: number[] } = {}): Claim[] {
  const claims: Claim[] = [];
  const text = claimText(draft);
  const userText = squash(normApos(opts.userMessage ?? ""));
  for (const line of text.split("\n")) {
    for (const sentence of line.split(/(?<=[.!?])\s+/)) {
      const sent = sentence.trim();
      if (!sent || sent.endsWith("?")) continue;
      const neg = NEGATIVE.exec(sent);
      if (neg) claims.push({ kind: "negative", text: neg[1] });
      const comp = completionClaim(sent);
      if (comp) claims.push({ kind: "completion", text: comp.toLowerCase(), ...(RECORD_ATTRIBUTION.test(sent) ? { attributed: true } : {}) });
      const planned = NOT_A_CLAIM_SENTENCE.test(sent);
      if (planned) continue;
      for (const re of FACT_PATTERNS) {
        // Every match: a sourced unit price must not carry an invented total in the same sentence.
        for (const m of sent.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"))) {
          if (opts.grounded?.some((g) => g.includes(squash(m[0])))) continue;
          if (opts.prices && priceSourced(m[0], opts.prices)) continue;
          if (userText && ATTRIBUTION.test(sent) && userText.includes(squash(m[0]))) continue;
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

export const receiptGate: Gate = {
  name: "receipt",
  preAnswer(s, draft) {
    // Grounding: a fact copied verbatim from any successful tool output in this chat is sourced, not guessed.
    const earlier = (s.allCalls ?? []).filter((c) => !s.calls.includes(c));
    const grounded = [...s.calls, ...earlier].filter((c) => c.result.ok).map((c) => squash(c.result.output));
    let claims = findClaims(draft, { userMessage: s.userMessage, grounded, prices: groundedPrices([...s.calls, ...earlier]) });
    if (claims.some((c) => c.kind === "completion") && showsProducedMedia(draft, s.calls)) claims = claims.filter((c) => c.kind !== "completion");
    if (claims.length === 0) return undefined;
    const receipts = validReceipts(draft, s.calls, earlier);
    const good = receipts.filter((r) => r.valid);
    const block = (reason: string): GateVerdict => ({ gate: "receipt", action: "block", reason });
    if (good.length === 0) {
      const first = claims[0];
      const bad = receipts.find((r) => !r.valid);
      const badNote = bad ? ` (your receipt ${bad.why})` : "";
      const kind = first.kind === "negative" ? "MIND✓ #cN after querying" : first.kind === "completion" ? "SURFACE✓ #cN" : "MIND✓ #cN or SURFACE✓ #cN";
      // A price: the one right source is Daebot's own media catalog, never a provider's pricing page.
      const priceHint = first.kind === "fact" && first.text.startsWith("$") ? `; for a media price or plan cost, run media_workflow action "plan" (or image_generate / video_generate) and quote its figures, never web-search model prices` : "";
      return block(`claim '${first.text}' has no valid receipt${badNote}: run a check and cite it as ${kind}${priceHint}`);
    }
    const comp = claims.find((c) => c.kind === "completion" && !c.attributed);
    if (comp && !good.some((r) => r.kind === "surface")) {
      return block(`claim '${comp.text}' needs a SURFACE✓ #cN receipt (a MIND✓ receipt does not prove it is done): open the real surface and cite it`);
    }
    const neg = claims.find((c) => c.kind === "negative");
    if (neg && !negativeEvidenceOk(s.calls)) {
      return block(`negative claim '${neg.text}' needs 2 differently worded mind_query calls (or one list with list_bare:true) this turn: query again with other wording`);
    }
    return undefined;
  },
};
