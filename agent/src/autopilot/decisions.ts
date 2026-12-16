// Company autopilot, the decision load: what the CEO loop decides itself, what it merges, and the owner's daily top-5 digest.
// Pure functions only (the cycle applies them to the board); unit tested in test/autopilot/decisions.test.ts.
//
// Policy (Autopilot v3, Nov 30 2026), per company: the CEO may decide a queued approval itself only when it is reversible and costs
// nothing: spend <= $0, no outward send or post, no contact with a new outside party, no legal or money commitment. That covers:
//   - approving an internal working document as the working direction (a calendar, roadmap, plan, goals, spec, snapshot, standup)
//   - internal work that was queued as an approval (split a routine, run a read-only check, file or restore a document)
//   - meta asks ("approve the 6 stalled items", "re-prompt"): the digest already carries the items themselves
//   - posts whose date slot has passed: skipped, the team re-plans them
// Everything else stays with the owner, merged into one decision per theme (all the staged posts are one decision, all the outreach
// drafts are one, all the entity and banking steps are one), and the top 5 of those are the owner's daily digest.
import { APPROVAL_PREFIX, isApproval, isOwnerAsk, looksOutward, normTitle, sameWork } from "./core.ts";
import type { BoardItem } from "./core.ts";

export type Triage =
  | { kind: "ceo"; why: string }        // the CEO approves it itself (internal, reversible, $0)
  | { kind: "internal"; why: string }   // internal work: back on the board for the bot that asked
  | { kind: "meta"; why: string }       // an ask about the queue itself: closed
  | { kind: "expired"; why: string }    // a dated post whose slot has passed: skipped
  | { kind: "setup"; topic: string }
  | { kind: "owner"; theme: Theme };

export type Theme = "legal" | "spend" | "production" | "outward" | "questions" | "other";

export const THEME_LABEL: Record<Theme, string> = {
  legal: "Entity, legal and banking",
  spend: "Spend, domains and accounts",
  production: "Merges, deploys and site changes",
  outward: "Posts and outreach drafts",
  questions: "Questions only you can answer",
  other: "Other decisions",
};
/** How much a theme weighs in the top 5 (money and legal deadlines first, posts last). */
const THEME_WEIGHT: Record<Theme, number> = { legal: 5, spend: 4.5, production: 4, questions: 4, outward: 2.5, other: 2.5 };

const SPEND = /\$\s?\d|\b(purchase|buy|paid|fees?|subscription|upgrade|tier|budget|spend|costs?|price|invoice|metered|per-minute|engage\w*|retain\w*)\b/i;
const LEGAL = /\b(sign|countersign|articles of organi[sz]ation|formation|incorporat\w*|counsel|attorney|lawyer|legal|entity|LLC|EIN|bank|banking|payment accounts?|trademark|USPTO|privacy policy|refund policy|terms|cookie notice|liability|compliance|reinstatement)\b/i;
const PRODUCTION = /\b(merge|merging|deploy|redeploy|go-?live|env(ironment)? (var|flag)|set [A-Z][A-Z0-9_]{2,}\s*=|NOINDEX|production|publish|release|rebase|PR \d+|pull request|static deploy|footer link)\b/i;
const DOMAINS = /\b(domains?|registrar|afternic|hugedomains|porkbun|namecheap|godaddy|\.(com|ai|app|io)\b|handles?|social accounts?|facebook page|x account)\b/i;
const SOCIAL = /\b(post|posts|carousel|pin|stage for|instagram|pinterest|linkedin|tiktok|youtube|threads|facebook|bluesky|twitter|x\.com|show hn|hacker news|article|blog)\b/i;
const OUTREACH = /\b(outreach|intro|introduction|pitch|partner\w*|apply to|application|influencer|prospects?|sponsor|cross-?promo|editor|press)\b/i;
const QUESTION = /^\W*(answer|reply with|supply|provide|confirm|tell|name|send (the )?(\d+ |nine |eight )?(funnel |pricing |formation |entity[- ]documents )?(questions|request|inputs)|send the .{0,60}\bto jordan|send the .{0,60}\bto anthony|hand the .{0,80}\bto jordan|book (a |the )?\d+-minute)/i;

const REVIEW = /^\W*(\*\*\s*)?(review|approve|confirm|accept|sign[- ]off on|amend|edit|okay|ok)\b/i;
const ARTIFACT = /\b(monthly close(?! blockers)|(monthly )?finance summary|calendar|roadmap|plan|goals?|kpis?|spec|checklist|stand-?up|standup note|blocker list|brief|snapshot|direction|priorities|strategy|report|sheet|keyword strategy|content plan|article briefs|config spec)\b/i;
// Dec 12 2026 (to-do 6ab1b430): asks to clear the owner's queue or "unblock the 48-item bundle" are about the queue too ("Clear the owner
// decision queue 6 theme decisions at daebot.live autopilot digest", "Unblock the 48-item Other decisions bundle"): the batch carries the items.
const META = /\b(approve or batch-?reject|review and resolve the \d+ (blocked|stalled) approval|re-?prompt|the \d+ stalled approval|(stalled|blocked) approval items|(clear|empty|work through|unblock) the (owner(?:'s)? )?(decision |approval )?(queue|backlog)|owner decision queue|\d+-item [a-z" ]{0,40}\b(bundle|packet)|unblock the [a-z0-9" -]{0,40}\b(bundle|packet)|theme decisions at)\b/i;
// Dec 16 2026 (to-do 40e0e464): "Approve or reject items on the Company Autopilot board", "Approve the three decision memos in the Company
// Autopilot board": they point at the board's own approvals, which the batch already carries one by one.
const META_BOARD = /\b(?:approve|reject)\b[^.]{0,30}\b(?:items|to-?dos|approvals|(?:two|three|four|five|\d+) decision memos)\b[^.]{0,20}\b(?:on|in) the company autopilot board\b/i;
/** A loop-written ask for an input one board card is missing (cycle.ts work()). */
export const MISSING_INPUT = /^(?:fix and re-queue: )*owner decides: provide the missing input for\b/i;
/** Whether an ask is about the approval queue itself (not a decision of its own). */
export const isMetaAsk = (action: string): boolean => { const t = action.replace(/\*\*/g, ""); return META.test(t) || META_BOARD.test(t); };
const INTERNAL = /\b(split\b[^.]{0,40}\broutines?|narrower prompts|routines? into|triage sweep|post to company autopilot board|company autopilot board|verification step|measurement only|instrumented .{0,30}run|repo discovery|scope assessment|restore or re-?issue|re-?save|full-account json export|archive \d{4}|superseded|drafts? only|no send|workspace_id|run mind_remember|tag and consolidate)\b/i;
const OUTSIDE_TO = /@[a-z0-9_.]{2,}|\b(substack|contact form|via .{0,30}contact|linkedin dm|\.org\b|\.com\b)/i;
// "To:" names only the company's own bots (its CTO, CEO, Dae, an engineer): a question between team members, not an owner decision
// (Dec 1: EarthMind's desktop engineer asked its CTO which repo and CI to use, and it sat in the owner queue).
export const TEAM_TO = /\b(daebot|main session|[a-z-]+`? bot|ceo|cto|cfo|coo|cmo|cpo|dae|chief [a-z]+ officer|director of [a-z]+|engineer|manager|analyst|team)\b/i;
// Owner words, plus the owners' own names from DAEBOT_OWNER_NAMES (comma-separated, set per deployment so no customer name lives in this repo).
const ownerNames = (): string[] => (process.env.DAEBOT_OWNER_NAMES ?? "").split(",").map((n) => n.trim().toLowerCase()).filter((n) => /^[a-z][a-z' -]{1,40}$/.test(n)).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
export const OWNER_TO = { test: (to: string): boolean => new RegExp(`\\b(${["owner", "founder", "you", "human", "board", ...ownerNames()].join("|")})\\b`, "i").test(to) };

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** The latest calendar date a text names ("Nov 29", "2026-11-30", "Nov 29-30"), as YYYY-MM-DD in `year`, or undefined. */
export function namedDate(text: string, year: number): string | undefined {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(20\d\d)-(\d\d)-(\d\d)\b/g)) out.push(`${m[1]}-${m[2]}-${m[3]}`);
  for (const m of text.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\b/gi)) {
    const mo = MONTHS[m[1].toLowerCase().slice(0, 3)];
    const d = Number(m[3] ?? m[2]);
    if (d >= 1 && d <= 31) out.push(`${year}-${String(mo + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  }
  return out.sort().pop();
}

/** The owner theme of a decision (first match wins: money and legal before posts). */
export function themeOf(text: string): Theme {
  const action = text;
  if (QUESTION.test(action)) return "questions";
  if (/^\W*(post|stage|draft)\b/i.test(action)) return "outward";
  if (LEGAL.test(action)) return "legal";
  if (DOMAINS.test(action) && /\b(buy|register|purchase|acquisition|asking price|claim|create|verify ownership|appeal|pick the one|close or repurpose)\b/i.test(action)) return "spend";
  if (OUTREACH.test(action) || looksOutward(action)) return "outward";
  if (SOCIAL.test(action) && !PRODUCTION.test(action.replace(/\bpublish(ing)?\b/gi, ""))) return "outward";
  if (PRODUCTION.test(action)) return "production";
  if (SPEND.test(action)) return "spend";
  return "other";
}

/**
 * What the CEO loop does with one pending approval. `setup` comes from the existing classifier (the caller passes it in so there is one
 * source of truth for setup topics). `today` is the company's local date (YYYY-MM-DD).
 */
export function triage(a: { action: string; to?: string; why?: string; draft?: string }, o: { setupTopic?: string; today: string }): Triage {
  const action = a.action.replace(/^[\s*#>-]+/, "").replace(/\*\*/g, "").trim();
  const to = (a.to ?? "").replace(/\*\*/g, "").trim();
  const all = `${action} ${to}`;
  if (isMetaAsk(action)) return { kind: "meta", why: "an ask about the approval queue itself; the digest carries the items" };
  if (o.setupTopic) return { kind: "setup", topic: o.setupTopic };
  if (/^\W*(connect|reconnect|share)\b[^.]{0,60}\b(billing|payment source|token|financial data|stripe)\b|\bdecide on connecting\b/i.test(action) && !/\$\s?\d/.test(action)) return { kind: "setup", topic: /stripe|billing|payment|financial/i.test(action) ? "finance-data" : `other:${normTitle(action).split(" ").slice(0, 4).join(" ")}` };
  const social = SOCIAL.test(action) || /\b(instagram|pinterest|linkedin|threads|bluesky|facebook|x)\b/i.test(to) && /\b(post|stage|draft|approve)\b/i.test(action);
  if (social) {
    const date = namedDate(`${action} ${to} ${a.why ?? ""}`, Number(o.today.slice(0, 4)));
    if (date && date < o.today) return { kind: "expired", why: `the post was planned for ${date}, which has passed; the team re-plans it` };
  }
  if (/^\W*split\b[^.]{0,80}\broutines?\b|^\W*authori[sz]e dae to split\b/i.test(action)) return { kind: "internal", why: "internal work the team can do itself (a routine change); no owner needed" };
  const money = SPEND.test(all) && !/\bno (spend|purchase|commitment)\b/i.test(all);
  const legal = LEGAL.test(action);
  const prod = PRODUCTION.test(action);
  const outward = looksOutward(action) || OUTREACH.test(action) || social || OUTSIDE_TO.test(to);
  // Dec 16 2026: "approve / reject / accept X" is never the team's own work, whatever X mentions (the same rule as classifyApproval). Called
  // internal here, it went to the board as bot work, where convertOwnerAsks made it an approval again, every cycle. A loop-written "provide
  // the missing input for <internal work>" is not such a decision: the team still settles it (cycle.ts marks it fromApproval, so it stays).
  if (!money && !legal && !prod && !outward && (!isOwnerAsk(action) || MISSING_INPUT.test(action)) && INTERNAL.test(all)) return { kind: "internal", why: "internal work the team can do itself; no owner needed" };
  if (!money && !legal && !prod && !outward && TEAM_TO.test(to) && !OWNER_TO.test(to)) return { kind: "internal", why: "addressed to the company's own team, not the owner; the team decides it itself" };
  if (!money && !legal && !prod && !outward && REVIEW.test(action) && ARTIFACT.test(action)) {
    return { kind: "ceo", why: "approved by the CEO as the working direction: an internal document, reversible, $0, nothing sent or posted. Any send, post, spend or legal step in it still comes to the owner on its own." };
  }
  return { kind: "owner", theme: themeOf(all) };
}

// ------------------------------------------------------------------------------------------------ packets (merged decisions)
export interface PacketChild { id: string; action: string; to?: string; draft?: string; why?: string; bot?: string }

/**
 * Dec 12 2026 (to-do 6ab1b430): one-tap packets only. The Dec 12 owner batch carried "Other decisions - 81 items + 94 from 3 other
 * companies": 175 different steps behind one Approve button, which nobody can decide in one tap. A packet is now allowed only when every
 * step in it is ONE identical action (same verb on the same kind of thing, e.g. "archive these 6 stale drafts") and it is small enough
 * to read: at most PACKET_MAX steps, all listed. Anything else is split back into single decisions, which go through the owner batch
 * gate (gate.ts) one by one and count against the 5-per-company cap.
 */
export const PACKET_MAX = 10;
const SIG_SKIP = new Set([...["the", "a", "an", "and", "of", "for", "to", "in", "on", "with", "via", "or", "at", "by", "from", "into", "about", "as", "is", "be", "our", "your", "its", "their", "this", "these", "that", "those", "all", "each", "every", "new", "one", "two", "three", "draft", "drafts", "write", "create", "build", "plan"],
  "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec", "january", "february", "march", "april", "june", "july", "august", "september", "october", "november", "december", "today", "tomorrow", "week", "post", "item", "items", "step", "steps", "of"]);
/** A leading approval wrapper that is not the action itself ("Approve: post to X" is the action "post to X"). */
const WRAPPER = /^\W*(?:\*\*\s*)?(?:(?:please\s+)?(?:approve|review|confirm|ok(?:ay)?|accept|sign[- ]off on|green-?light|authori[sz]e)\s*(?:and\s+)?(?:[:-]\s*)?)+(?=\S)/i;

/** "Owner decides:" / "CEO decision -" style labels the teams put in front of an ask; they are not the action. */
const DECIDER = /^\W*(?:owner|ceo|founder|anthony)\s+(?:decides?|decision|input|call|question)\s*[:-]\s*/i;
/** Asks that need the owner's own answer, not a yes: each one is its own decision. */
const INPUT_ASK = /^\W*(?:provide|answer|decide|choose|pick|select|set|specify|give|tell|name|supply|share|enter|fill|send me|let us know|what|which|who|whom|when|where|why|how|should|do|does|did|is|are|can|could|will|would)\b|\bmissing input\b|\binput (?:needed|required)\b/i;
/** Words that cannot start an action (left after a wrapper such as "Review and approve the ..."). */
const LEAD_SKIP = new Set(["the", "a", "an", "this", "these", "that", "those", "our", "your", "its", "their", "all", "each", "every"]);

/**
 * The action a step asks for, as "verb object": the verb, then the first content word after it that is not a number, a date or a
 * filler word. "Post to LinkedIn - Dec 11, post 1 of 2" -> "post linkedin"; "Archive stale draft: Q3 plan" -> "archive stale";
 * "Send draft to Sam" -> "send sam". Two steps with the same signature are the same action on different items.
 */
export function actionSig(action: string): string {
  const raw = String(action ?? "").replace(/\*\*/g, "").replace(/https?:\/\/\S+/g, " ").replace(DECIDER, "");
  const wrap = raw.match(WRAPPER)?.[0] ?? "";
  // Dec 12 2026 (6ab1b430 run 2): a step that needs the owner's own input ("Owner decides: provide the missing input for X",
  // "Set a deploy date", "Confirm eye.m-i-n-d.ai as the launch URL", "Which bank?") has no shared action: four answers are four taps.
  // It gets no signature, so packetOk never bundles it and the cycle splits it into single decisions.
  if (/\b(?:confirm|clarify)\b/i.test(wrap) || INPUT_ASK.test(raw.replace(WRAPPER, "")) || /\?\s*$/.test(raw.trim())) return "";
  const stripped = raw.replace(WRAPPER, "") || raw;
  const words = normTitle(stripped).split(" ").filter(Boolean);
  // "Review and approve the weekly summary": the wrapper was the whole verb, so the action is approving that thing.
  const lead = words.findIndex((w) => !LEAD_SKIP.has(w));
  const verb = wrap && lead > 0 ? "approve" : words[Math.max(lead, 0)] ?? "";
  const rest = wrap && lead > 0 ? words.slice(lead) : words.slice(Math.max(lead, 0) + 1);
  const obj = rest.find((w) => !SIG_SKIP.has(w) && !/\d/.test(w) && w.length > 1) ?? "";
  return `${verb} ${obj}`.trim();
}

/** A packet the owner can decide in one tap: 2 to PACKET_MAX steps, every one the same action. */
export function packetOk(kids: { action: string }[]): boolean {
  if (kids.length < 2 || kids.length > PACKET_MAX) return kids.length === 1;
  const sig = actionSig(kids[0].action);
  return !!sig && kids.every((k) => actionSig(k.action) === sig);
}

/** How many different actions a packet carries (1 for a one-tap packet). */
export const actionKinds = (kids: { action: string }[]): number => new Set(kids.map((k) => actionSig(k.action))).size;

export type SplitTriage = Triage | { kind: "noop" };
/**
 * Splits one packet's steps (pure; the cycle applies it to the board). Repeats inside the packet merge into the first of them (`dupes`).
 * A one-tap packet (packetOk) keeps every owner step and only reopens the steps that no longer need the owner. Any other packet is
 * split: every step is reopened as a decision of its own, and the cycle triages each like a new step: the CEO decides the in-policy ones
 * itself (with its reason on the step), internal work goes back to the board, stale and meta asks are closed with the reason, and the
 * rest go to the owner one by one through the batch gate. `kpiStep` marks steps a KPI card asked for (they always leave the packet).
 */
export function splitPacket(kids: PacketChild[], triageOf: (k: PacketChild) => SplitTriage, kpiStep: (k: PacketChild) => boolean = () => false): { keep: PacketChild[]; reopen: { child: PacketChild; triage: SplitTriage }[]; dupes: { child: PacketChild; into: PacketChild }[]; split: boolean } {
  const uniq: PacketChild[] = [];
  const dupes: { child: PacketChild; into: PacketChild }[] = [];
  for (const k of kids) {
    const into = uniq.find((x) => sameDecision({ action: x.action, to: x.to, draft: x.draft }, { action: k.action, to: k.to, draft: k.draft }));
    if (into) dupes.push({ child: k, into }); else uniq.push(k);
  }
  const keep: PacketChild[] = [];
  const reopen: { child: PacketChild; triage: SplitTriage }[] = [];
  const t = uniq.map((k) => ({ k, t: triageOf(k) }));
  const owner = t.filter((x) => x.t.kind === "owner" && !kpiStep(x.k)).map((x) => x.k);
  const split = !packetOk(owner);
  for (const x of t) {
    if (!split && x.t.kind === "owner" && !kpiStep(x.k)) keep.push(x.k); else reopen.push({ child: x.k, triage: x.t });
  }
  return { keep, reopen, dupes, split };
}

/** The merged decision for one theme: its title, its description (every child listed) and the recommendation. */
export function packetText(company: string, theme: Theme, kids: PacketChild[]): { title: string; description: string; recommend: Recommendation } {
  const rec = recommend(theme, kids);
  // Dec 12 2026: a packet is one action on several items, so its title names that action ("Other decisions: archive stale - 6 items").
  const sig = actionSig(kids[0]?.action ?? "");
  const one = kids.length > 1 && packetOk(kids) && sig;
  const title = one ? `${APPROVAL_PREFIX}${THEME_LABEL[theme]}: ${sig} - ${kids.length} items` : `${APPROVAL_PREFIX}${THEME_LABEL[theme]} - ${kids.length} item${kids.length === 1 ? "" : "s"}`;
  const description = [
    `${company}: ${kids.length} queued step${kids.length === 1 ? "" : "s"} merged into one decision by the CEO autopilot.`,
    `Recommended: ${rec.pick.toUpperCase()}. ${rec.why}`,
    "",
    ...kids.map((k, n) => `${n + 1}. ${k.action}${k.to ? ` -> ${k.to}` : ""}${k.bot ? ` (asked by ${k.bot})` : ""}${k.why ? `\n   Why: ${k.why}` : ""}`),
    "",
    "Approve all: mark this to-do done (or tap Approve on the daebot.live digest). Reject all: comment \"reject\". Approve only some: comment \"approve 1,3\".",
    "Approving hands each step back to the bot that asked; anything outward still waits for your final \"send it\" in that bot's thread. Nothing is sent, posted, bought or signed by the autopilot.",
  ].join("\n");
  return { title: title.slice(0, 140), description: description.slice(0, 5000), recommend: rec };
}

/** pick: "approve", "reject", or for a choice the option the CEO recommends (e.g. "Option B: 7-day refunds", "approve 1,2,4"). */
export interface Recommendation { pick: string; why: string; by?: "ceo" | "rule" }

/** The CEO's recommended pick per theme. Deterministic: it never invents facts about the items. */
export function recommend(theme: Theme, kids: PacketChild[]): Recommendation {
  const n = kids.length;
  switch (theme) {
    case "outward": return { pick: "decide", why: `${n} draft${n === 1 ? "" : "s"} the team staged: posts for the company's own accounts and first contact with new outside parties. Approve the posts you like and only the contacts you want the company known by ("approve 1,3"); every send or post still waits for your final "send it".` };
    case "legal": return { pick: "decide", why: "legal and money commitments are yours alone; the team has prepared the inputs and drafts." };
    case "spend": return { pick: "decide", why: "each one costs money or changes an account (plans, domains, handles); the autopilot policy is $0 spend, so approve only what is already in your budget." };
    case "production": return { pick: "approve", why: "site and code changes the team staged; approving lets the engineer open the PR, and the merge and deploy still follow the normal release." };
    case "questions": return { pick: "decide", why: "the team needs your answers to continue; each question is listed." };
    default: return { pick: "decide", why: "listed below as asked." };
  }
}

/** Parses "approve 1,3" / "approve 2" in an owner comment: the 1-based child numbers approved, or undefined when it is not that. */
export function partialApproval(comments: string[]): number[] | undefined {
  for (const c of comments) {
    const m = /\bapprove\s+((?:\d+\s*(?:,|and|&|\s)\s*)*\d+)\b/i.exec(c);
    if (m) return [...new Set(m[1].split(/[^\d]+/).filter(Boolean).map(Number))].filter((n) => n >= 1);
  }
  return undefined;
}

// ------------------------------------------------------------------------------------------------ KPI approvals (Dec 11 2026)
/**
 * Dec 11 2026: Wick's KPI growth plan asked for one outward approval ("Submit revised plan to the owner"). The tidy pass merged it into
 * "Other decisions - 57 items", so the owner never saw the one decision that moves the behind-target KPI. An approval asked by a KPI
 * card (its source card carries auto.kpi) now stays a decision of its own, theme "kpi", and ranks above every theme in the digest, so
 * it is in the owner's top 5. The quality-rework key ("kpi:grade") is not a business KPI and is left to the usual themes.
 */
export const KPI_THEME_LABEL = "KPI priority";
/** Above any other entry's best score (legal 5 + 6 steps x 0.3 + 72h / 24 = 9.8), so a KPI approval is always in the top 5. */
const KPI_WEIGHT = 10;

/** The KPI key an approval moves: its own auto.kpi, else the auto.kpi of the card that asked for it (auto.source). */
export function kpiOfApproval(a: BoardItem, byId: Map<string, BoardItem>): string | undefined {
  const k = a.auto.kpi ?? (a.auto.source ? byId.get(a.auto.source)?.auto.kpi : undefined);
  return k && k !== "kpi:grade" ? k : undefined;
}

/** The recommendation on a KPI approval: approve unless it spends or signs, since it is today's KPI priority. */
export function kpiRecommend(kpi: string, action: string): Recommendation {
  const k = kpi.replace(/^(kpi|baseline):/, "");
  return { pick: "decide", why: `today's KPI priority (${k}): the one step the team needs from you to move the behind-target number. Nothing is sent until you approve it here.${SPEND.test(action) ? " It may cost money: check the draft." : ""}`, by: "rule" };
}

// ------------------------------------------------------------------------------------------------ the digest
export type DigestTheme = Theme | "setup" | "single" | "kpi";
export interface DigestEntry { id: string; title: string; theme: DigestTheme; items: number; recommend: Recommendation; ageHours: number; score: number; /** the KPI key a KPI decision moves (gate.ts dedupes on it) */ kpi?: string }

/** Rank of an open owner decision: theme weight, how many steps it carries, and how long it has waited. A KPI approval outranks all. */
export function digestScore(theme: DigestTheme, items: number, ageHours: number): number {
  const w = theme === "kpi" ? KPI_WEIGHT : theme === "setup" ? 3 : theme === "single" ? 2.5 : THEME_WEIGHT[theme];
  return w + Math.min(items, 6) * 0.3 + Math.min(ageHours, 72) / 24;
}

/** The open owner decisions on a board (approval items still waiting), each as a digest entry, best first. */
export function digestEntries(board: BoardItem[], now: number): DigestEntry[] {
  const out: DigestEntry[] = [];
  const byId = new Map(board.map((i) => [i.id, i]));
  for (const i of board) {
    if (!isApproval(i) || i.status === "done" || i.auto.decided || i.auto.dismissed || i.auto.handled) continue;
    // v4: a decision covered by the owner-wide decision of its theme (another company's board) is counted there, with its steps.
    if (i.auto.coveredBy) continue;
    // Dec 11 2026: a single approval a KPI card asked for is the KPI's own decision, whatever theme it was given before.
    const kpi = !i.auto.packet && i.auto.theme !== "setup" ? kpiOfApproval(i, byId) : undefined;
    const theme: DigestTheme = kpi ? "kpi" : (i.auto.theme as DigestTheme | undefined) ?? "single";
    const items = (Array.isArray(i.auto.children) ? i.auto.children.length : 1) + (i.auto.ownerWide?.steps ?? 0);
    const ageHours = Math.max(0, (now - (i.createdAt ?? now)) / 3_600_000);
    const rec = (i.auto.recommend as Recommendation | undefined) ?? (kpi ? kpiRecommend(kpi, i.auto.action ?? i.title) : { pick: "decide" as const, why: i.auto.why ?? "" });
    const title = i.title.replace(APPROVAL_PREFIX, "");
    out.push({ id: i.id, title: kpi ? `${KPI_THEME_LABEL}: ${title}` : title, theme, items, recommend: rec, ageHours, score: digestScore(theme, items, ageHours), ...(kpi ? { kpi } : {}) });
  }
  return out.sort((a, b) => b.score - a.score || b.ageHours - a.ageHours);
}

/** The daily digest document: the top 5 decisions with a recommended pick and the one-tap approve, then the setup asks, then the rest. */
export function digestDoc(company: string, date: string, entries: DigestEntry[], o: { decidedByCeo: number; merged: number; closed: number }): string {
  const decisions = entries.filter((e) => e.theme !== "setup");
  const setup = entries.filter((e) => e.theme === "setup");
  const top = decisions.slice(0, 5);
  const rest = decisions.slice(5);
  const li = (e: DigestEntry, n: number) => `${n}. **${e.title}** (${e.items} step${e.items === 1 ? "" : "s"}, waiting ${Math.round(e.ageHours)}h)\n   Recommended${e.recommend.by === "ceo" ? " by the CEO" : ""}: **${e.recommend.pick}**. ${e.recommend.why}\n   One tap: approve at https://daebot.live/autopilot/digest, or mark MIND to-do ${e.id} done. Reject: comment "reject" on it.`;
  return [
    `# Owner decisions digest - ${company} - ${date}`,
    `Written by the CEO autopilot. ${decisions.length} decision${decisions.length === 1 ? "" : "s"} wait on you${setup.length ? `, plus ${setup.length} account connection${setup.length === 1 ? "" : "s"}` : ""}. Since the last digest the CEO decided ${o.decidedByCeo} in-policy item${o.decidedByCeo === 1 ? "" : "s"} itself (internal, reversible, $0), merged ${o.merged} into the decisions below, and closed ${o.closed} that never needed you.`,
    `## Today's top ${top.length}\n${top.map((e, n) => li(e, n + 1)).join("\n") || "Nothing waits on you."}`,
    setup.length ? `## Accounts only you can connect\n${setup.map((e) => `- ${e.title}: ${e.recommend.why} (MIND to-do ${e.id})`).join("\n")}` : "",
    rest.length ? `## Also waiting (${rest.length})\n${rest.map((e) => `- ${e.title} (to-do ${e.id})`).join("\n")}` : "",
    "Nothing is sent, posted, bought or signed by the autopilot. Approving hands the step back to the bot that asked; outward steps still need your final \"send it\".",
  ].filter(Boolean).join("\n\n");
}

const DEDUPE_STOP = new Set(["the", "a", "an", "and", "of", "for", "to", "in", "on", "with", "draft", "write", "create", "build", "plan", "via", "or", "at", "by"]);
const wordsOf = (s: string): Set<string> => new Set(normTitle(s).split(" ").filter((w) => w && !DEDUPE_STOP.has(w)));
const overlap = (a: Set<string>, b: Set<string>): number => { let n = 0; for (const w of a) if (b.has(w)) n++; return n; };
const within = (a: Set<string>, b: Set<string>): boolean => a.size > 0 && overlap(a, b) === a.size;

/**
 * Two asks name the same action: the same words, or a close rewording (see below), and never two different numbers. sameWork alone is
 * one-way, so a short ask matched any long ask that contained its words ("Compliance: Northwind" vs a 16-word ask about page drafts
 * that mentions a compliance footer).
 */
export function sameAction(a: string, b: string): boolean {
  const na = normTitle(a), nb = normTitle(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const wa = wordsOf(a), wb = wordsOf(b);
  if (!wa.size || !wb.size) return false;
  // different numbers are different asks ("outreach (7 prospects)" vs "(3 oldest prospects)", "week 2" vs "week 3", "PR #31" vs "#32")
  const num = (w: Set<string>) => [...w].filter((x) => /\d/.test(x)).sort().join(" ");
  // v7.11: a number on one side only is a different ask too ("Post to X - Dec 11, post 1 of 2" is not the undated "Post to X @theastraway")
  if (num(wa) !== num(wb)) return false;
  // a rewording: one side's words are all in the other's and cover at least half of it (an elaboration of the same ask). When each
  // side carries words the other lacks ("carousel" vs "single image", "morning" vs "afternoon") they are two asks.
  return (within(wa, wb) || within(wb, wa)) && overlap(wa, wb) / Math.max(wa.size, wb.size) >= 0.5;
}

/** A destination as compared for duplicates: its words without the notes in parentheses ("Anthony (CMO)" is "anthony"). */
const targetWords = (to?: string): Set<string> => wordsOf(String(to ?? "").replace(/\([^)]*\)/g, " ").replace(/\*\*/g, " "));

/**
 * Same destination: both unnamed; or both named and one's words are all in the other ("Sam" and "Sam Rivera CEO"); or only one is
 * named and the other ask's own action names it ("Post to X - x.com/theastraway" and to "@theastraway"). Anything else is a different target.
 */
function sameTarget(a: { action: string; to?: string }, b: { action: string; to?: string }): boolean {
  const ta = targetWords(a.to), tb = targetWords(b.to);
  if (!ta.size && !tb.size) return true;
  if (ta.size && tb.size) return within(ta, tb) || within(tb, ta);
  return ta.size ? within(ta, wordsOf(b.action)) : within(tb, wordsOf(a.action));
}

/**
 * Two pending owner asks are the same decision only when they have the same target AND the same action (v7.10, Dec 8 2026). Before,
 * a missing target matched every target and a short action matched any longer one that contained its words, so AC2's "Compliance: Hook
 * & Half" was closed as a duplicate of "Approve Northwind page drafts ... add compliance footer ...", and distinct asks were closed in
 * the week before (outreach to 7 prospects vs 3, a LinkedIn post vs an X post, a Week 2 carousel vs a single-image post).
 */
export function sameDecision(a: { action: string; to?: string; draft?: string }, b: { action: string; to?: string; draft?: string }): boolean {
  return sameAction(a.action, b.action) && sameTarget(a, b) && sameDraft(a.draft, b.draft);
}

/** The words of a draft that carry its content (markdown, links and the stop words dropped). */
const draftWords = (s?: string): Set<string> => wordsOf(String(s ?? "").replace(/https?:\/\/\S+/g, " ").replace(/[*_>#`|-]+/g, " "));
/** A draft needs this many content words before it can tell two asks apart (a bare "**" or "see above" cannot). */
const DRAFT_MIN_WORDS = 8;

/**
 * v7.11 (Dec 9 2026): two asks with the same short title ("Post to X", "Post to LinkedIn") are different decisions when both carry a
 * real draft and the drafts share under half their words. The title of an outward post names the channel, not the post: on Dec 9 the
 * tidy pass closed six new posts with new copy (MIND, Acme, Bright Harbor, AstraHQ) as duplicates of older, different posts, so the owner never
 * saw them. When either side has no real draft the titles and targets decide, as before.
 */
export function sameDraft(a?: string, b?: string): boolean {
  const wa = draftWords(a), wb = draftWords(b);
  if (wa.size < DRAFT_MIN_WORDS || wb.size < DRAFT_MIN_WORDS) return true;
  return overlap(wa, wb) / Math.min(wa.size, wb.size) >= 0.5;
}

// ------------------------------------------------------------------------------------------------ the CEO's picks for the digest
/** The prompt for the CEO's one daily pass over the top decisions: one concrete pick and one line of why per decision. */
export function picksPrompt(company: string, top: { id: string; title: string; detail: string }[]): string {
  return [
    `[Company autopilot, owner digest] You are the CEO of ${company}. Nobody is watching this thread. The owner will read today's top ${top.length} decisions in one digest and tap approve or reject. For each, recommend ONE concrete pick and say why in one line.`,
    "A pick is \"approve\", \"reject\", \"approve 1,3\" (only some steps of a merged decision, by number), or for an either-or question the exact option you recommend (e.g. \"Option B: 7-day refunds\"). Never \"decide\" or \"it depends\": choose. Base it on the company goals and the company MIND (mind_query mind:\"main\", at most 3 searches); the policy is $0 spend unless budgeted, no contact with new outside parties unless it moves a 90-day goal, legal steps only when the inputs are ready. Do not invent facts; if a pick needs a fact you lack, pick the safe option and say what is missing. Finish within 3 minutes.",
    ...top.map((t, n) => `${n + 1}. [${t.id}] ${t.title}\n${t.detail}`),
    "Reply with ONLY a fenced JSON array: ```json\n[{\"id\": \"<id>\", \"pick\": \"<pick>\", \"why\": \"<one line>\"}]\n```",
  ].join("\n\n");
}

/** The CEO's picks from its reply, by decision id. Bad rows are dropped. */
export function parsePicks(text: string, ids: string[]): Map<string, Recommendation> {
  const out = new Map<string, Recommendation>();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text ?? "");
  const raw = fence ? fence[1] : (text ?? "").slice((text ?? "").indexOf("["), (text ?? "").lastIndexOf("]") + 1);
  let arr: unknown;
  try { arr = JSON.parse(raw.trim()); } catch { return out; }
  if (!Array.isArray(arr)) return out;
  for (const r of arr as Record<string, unknown>[]) {
    const id = String(r?.id ?? "").trim();
    const pick = String(r?.pick ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    const why = String(r?.why ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (!ids.includes(id) || !pick || /^(decide|it depends|tbd|unknown)$/i.test(pick)) continue;
    out.set(id, { pick, why, by: "ceo" });
  }
  return out;
}
