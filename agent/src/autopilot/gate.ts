// Owner batch decision-quality gate (Dec 12 2026, to-do 4ea8788c).
//
// The first owner batch (Dec 11, to-do 330cce82) put 25 decisions in front of Anthony and most could not be approved in one tap:
// Company K had 9 near-duplicate "approve/deploy the early-access CTA" asks for one KPI, EarthMind drafts read "# this task remains open
// until manual completion", "Draft: N/A" and "Dear [CEO Name]", Company K's said "Hi [Owner's Name]", Hook had 4 overlapping /start-here
// asks, and Astra HQ memos cited "MIND entry #1324", which is not a MIND id. A decision the owner cannot act on stalls the company.
//
// Every decision now passes this gate before it is posted to an owner batch:
//   1. no unfilled placeholders in the draft or recipient ([Name], {{x}}, N/A, TBD, "this task remains open", "[The plan above]",
//      and since Dec 13 2026 (to-do 7f0b778d) "<owner to name the account>"; HTML in a draft is not a placeholder, and a question to the
//      owner may carry <fill-ins> because they are what he answers)
//   2. a named recipient: not empty, not a placeholder, not the company's own bot team ("coo", "EarthMind CEO")
//   3. a concrete action: a draft with real content (or the steps of a merged decision); a bare pointer ("Form changes above") is not
//   4. no record ids that are not MIND ids ("MIND entry #1324", "document #1324")
//   5. one decision per company and KPI: the best one is kept, the rest are merged into it
//   6. at most 5 decisions per company in one batch (the rest wait for a later batch; they are not rejected)
//   7. (Dec 12 2026, to-do 6ab1b430) a packet (one approval carrying several steps) reaches the owner only when every step is ONE action
//      and it lists them all (decisions.ts packetOk, at most PACKET_MAX). A mixed packet ("Other decisions - 81 items + 94 from 3 other
//      companies") is held: never posted, never closed; the company's next cycle splits it into single decisions (cycle.ts).
//   8. (Dec 12 2026) an ask about the approval queue itself ("Clear the owner decision queue", "Unblock the 48-item bundle") is not a
//      decision: the batch already carries the items.
// Rules 1-5 and 8 send the item back to the company's board with the reason (batch.ts -> BatchDeps.bounce); the owner never sees it.
// Pure functions only; unit tested in test/autopilot/gate.test.ts.
import { normTitle } from "./core.ts";
import { OWNER_TO, TEAM_TO, actionKinds, isMetaAsk, packetOk } from "./decisions.ts";
import type { DigestEntry } from "./decisions.ts";

/** How many decisions one company may put in one owner batch. */
export const PER_COMPANY_MAX = 5;
/** A draft needs this many content words to be something the owner can approve as written. */
const MIN_DRAFT_WORDS = 8;

export interface GateInput {
  entry: DigestEntry;
  to?: string;
  draft?: string;
  /** The steps of a merged decision (a packet). A packet carries its content in its steps, not in one draft. */
  steps?: { action: string; to?: string }[];
}
export type Verdict = { ok: true } | { ok: false; rule: "placeholder" | "recipient" | "action" | "unknown-id" | "meta" | "packet"; reason: string };

// [Name], [CEO Name], [Owner's Name], [The plan above], [insert link] - but not a markdown link "[text](url)" or a checkbox "[x]".
const BRACKET = /\[(?!\s*[xX ]?\s*\])([^\]\n]{2,60})\](?!\()/;
const MUSTACHE = /\{\{[^}]{1,60}\}\}|<<[^>]{1,60}>>/;
const FILLER = /\b(TBD|TODO|lorem ipsum|placeholder(?!\s*=)|insert (?:name|link|date|here)|your name here|xx+)\b/i;
// <owner to name the account>, <registered entity name, state, type>, <street, city, state, ZIP>: a fill-in in single angle brackets.
// Only multi-word spans count, so HTML and markup in a draft pass (<br>, <div class="x">, <a href=...>, <form ...>, </p>, <!-- -->),
// as do autolinks (<https://...>, <a@b.com>), single words (<secret> in a curl line, <Button>) and comparisons ("a < b and c > d").
const ANGLE = /<(?=\w)([^<>\n]{2,80}?)>/g;
const HTML_TAGS = new Set(("a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup data datalist dd " +
  "del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd " +
  "label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p param picture pre progress q rp rt ruby s samp script " +
  "search section select slot small source span strong style sub summary sup svg table tbody td template textarea tfoot th thead time title tr track u ul " +
  "var video wbr path g circle rect line polyline polygon use defs").split(" "));
// name="x", name='x', name={x}, name=x, a bare boolean attribute (required, disabled, data-foo), or an elided "..." (<form ...>)
const ATTRS = /^(?:\s+(?:\.\.\.|…|\{\.\.\.\w+\})|\s+[a-zA-Z_:@][\w:.@-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|\{[^}]*\}|[^\s"'=<>`]+))?)*\s*\/?$/;
// HTML boolean attributes: "<input required>" is markup, "<source file>" or "<select the plan>" is a fill-in
const BOOL_ATTRS = new Set("allowfullscreen async autofocus autoplay checked controls default defer disabled formnovalidate hidden inert ismap loop multiple muted nomodule novalidate open playsinline readonly required reversed selected".split(" "));
const bareAttrsOk = (rest: string): boolean => /=/.test(rest) || rest.trim().split(/\s+/).filter(Boolean).every((w) => BOOL_ATTRS.has(w.toLowerCase()) || /^(data|aria)-[\w-]+$/i.test(w) || /^(\.\.\.|…|\{\.\.\.\w+\})$/.test(w) || w === "/");
/** A single-angle-bracket fill-in in a text ("<owner to name the account>"), or undefined. HTML, markup and autolinks are not fill-ins. */
export function angleFillIn(text: string | undefined): string | undefined {
  for (const m of String(text ?? "").matchAll(ANGLE)) {
    const inner = m[1]!;
    if (!/\s/.test(inner.trim())) continue; // one word: a tag (<br>, <Button>), an autolink (<https://x>, <a@b.com>) or a key name
    if (/^[a-z][\w+.-]*:\/\/|^mailto:/i.test(inner)) continue; // autolink
    const tag = /^([a-zA-Z][\w.-]*)/.exec(inner)?.[1] ?? "";
    const rest = inner.slice(tag.length);
    // HTML/JSX: a known element, a custom element (<my-widget>), or a component (<Card.Body>), followed by attributes only;
    // any name="value" attribute also marks it as markup ("<owner to name the account>" is words, not attributes of an <owner> tag)
    const known = HTML_TAGS.has(tag.toLowerCase()) || tag.includes("-") || /^[A-Z][a-z]+[A-Z.]/.test(tag) || /=/.test(rest);
    if (tag && known && ATTRS.test(rest) && bareAttrsOk(rest)) continue;
    return m[0].slice(0, 60);
  }
  return undefined;
}
const STUB = /\b(this task remains open|until manual completion|no draft (?:needed|available|yet)|draft (?:to follow|pending)|to be (?:written|drafted|determined))\b/i;
const NA = /^\W*(n\/?a|none|null|undefined|nil|-+|\.+|empty|see above|see below|as above)\W*$/i;
// A short draft that only points at text the owner cannot see ("Form changes above ready", "Combined CTA updates above").
const POINTER = /\b(above|below|attached|enclosed|earlier|previous (?:message|draft))\b/i;
// A short draft that only reports status ("Form changes and CTA text ready, but deployment approval is pending"): nothing to approve.
const STATUS = /\b(?:is|are|now|still) (?:ready|pending|done|complete|awaiting)\b|\bready (?:for|to) (?:deploy\w*|review|approval|ship)\b|\bapproval (?:is )?pending\b/i;
// "MIND entry #1324", "document #1324", "MIND #c15", "memo #12": record numbers, not MIND ids (MIND ids are hex UUIDs).
const FAKE_ID = /\b(?:MIND(?:\s+(?:entry|doc(?:ument)?|record|memo|note))?|entry|doc(?:ument)?|record|memo)\s*#\s*(?![0-9a-f]{8}\b)[a-z]?\d{1,6}\b/i;

const contentWords = (s: string): number => normTitle(s.replace(/https?:\/\/\S+/g, " ").replace(/[*_>#`|]+/g, " ")).split(" ").filter((w) => w.length > 1).length;

/**
 * The first unfilled placeholder in a text, as written, or undefined. `fillIns: true` lets single-angle-bracket fill-ins through:
 * a question to the owner ("Supply the entity line: <name, state, type>") is the form he answers, not an unfilled draft.
 */
export function placeholderIn(text: string | undefined, o: { fillIns?: boolean } = {}): string | undefined {
  const t = String(text ?? "");
  if (!t.trim()) return undefined;
  if (NA.test(t.replace(/```/g, ""))) return t.trim().slice(0, 40);
  for (const re of [BRACKET, MUSTACHE, STUB, FILLER]) {
    const m = re.exec(t);
    if (m) return m[0].slice(0, 60);
  }
  return o.fillIns ? undefined : angleFillIn(t);
}

/** A record id the text cites that is not a MIND id ("MIND entry #1324"), or undefined. */
export function unknownIdIn(text: string | undefined): string | undefined {
  const m = FAKE_ID.exec(String(text ?? ""));
  return m ? m[0] : undefined;
}

/** Whether a recipient names a person or party the owner can act toward (not empty, not a placeholder, not the company's own bots). */
export function namedRecipient(to: string | undefined, company = ""): boolean {
  const t = String(to ?? "").replace(/\*\*/g, "").trim();
  if (!t || NA.test(t) || placeholderIn(t)) return false;
  // "Dana (CEO)" names Dana; "EarthMind CEO", "coo", "CTO bot" name only the company's own team.
  const bare = t.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  if (!bare) return false;
  if (OWNER_TO.test(bare)) return true;
  if (TEAM_TO.test(bare)) {
    // what is left after the team words must name someone other than the company itself ("EarthMind CEO" leaves only "EarthMind")
    const co = new Set(normTitle(company.replace(/([a-z])([A-Z])/g, "$1 $2")).split(" ").concat(normTitle(company).replace(/ /g, "")).filter(Boolean));
    const rest = normTitle(bare.replace(new RegExp(TEAM_TO.source, "gi"), " ")).split(" ")
      .filter((w) => w.length > 1 && !co.has(w) && !/^(the|and|of|our|company|via|to|web|its|team)$/.test(w));
    return rest.length > 0;
  }
  return true;
}

/** Rules 1-4 for one decision. */
export function checkDecision(x: GateInput, company = ""): Verdict {
  const steps = x.steps ?? [];
  const draft = String(x.draft ?? "");
  const title = x.entry.title.replace(/^KPI priority:\s*/i, "");
  // 7. a packet is one action on a few listed items, or it does not reach the owner
  if (steps.length > 1 && !packetOk(steps)) return { ok: false, rule: "packet", reason: `it bundles ${steps.length} steps of ${actionKinds(steps)} different action${actionKinds(steps) === 1 ? "" : "s"} behind one tap; the next cycle splits it into one decision per step` };
  // 8. an ask about the approval queue itself
  if (!steps.length && isMetaAsk(title)) return { ok: false, rule: "meta", reason: "it is an ask about the approval queue itself, not a decision; the owner batch already carries the items" };
  // 1. placeholders, in the draft, the recipient or the ask itself
  for (const [where, text] of [["draft", draft], ["recipient", x.to], ["ask", title], ...steps.map((s, n) => [`step ${n + 1}`, `${s.action} ${s.to ?? ""}`])] as [string, string | undefined][]) {
    // a question to the owner may carry <fill-ins> for him to answer; an approval may not (the team fills them in from MIND, or asks)
    const p = placeholderIn(text, { fillIns: x.entry.theme === "questions" && where !== "recipient" });
    // a "N/A" recipient is a missing recipient (rule 2), not a placeholder; an empty draft is rule 3
    if (p && !(where === "recipient" && NA.test(String(text)))) return { ok: false, rule: "placeholder", reason: `the ${where} has an unfilled placeholder (${p}); fill it in${p.startsWith("<") ? " from MIND, or ask the owner for it as a question (\"Supply ...\")," : ""} or drop the ask` };
  }
  // 4. record ids that are not MIND ids
  for (const text of [draft, title, x.entry.recommend.why, ...steps.map((s) => s.action)]) {
    const id = unknownIdIn(text);
    if (id) return { ok: false, rule: "unknown-id", reason: `it cites "${id}", which is not a MIND id; cite the real MIND record id (8+ hex characters) or drop the claim` };
  }
  // A merged decision (packet) carries its own steps; each step names its target, so rules 2-3 are about the steps.
  if (steps.length) return { ok: true };
  // Questions to the owner carry their content in the ask itself.
  if (x.entry.theme === "questions") return { ok: true };
  // 3. a concrete action: a draft with real content, not a pointer to text the owner cannot see
  const words = contentWords(draft);
  if (words < MIN_DRAFT_WORDS) return { ok: false, rule: "action", reason: draft.trim() ? `the draft ("${draft.trim().replace(/\s+/g, " ").slice(0, 60)}") is too thin to approve as written; write out the exact text or change` : "there is no draft: nothing concrete to approve; write out the exact message or change" };
  if (POINTER.test(draft) && words < 15) return { ok: false, rule: "action", reason: "the draft only points at text elsewhere (\"above\", \"attached\"); put the full text in the ask" };
  if (STATUS.test(draft) && words < 15) return { ok: false, rule: "action", reason: "the draft is a status line, not the change or message to approve; write out exactly what ships or is sent" };
  // 2. a named recipient
  if (!namedRecipient(x.to, company)) return { ok: false, rule: "recipient", reason: x.to?.trim() ? `"${x.to.trim().slice(0, 60)}" is the company's own team or not a named person; an owner decision needs a named recipient` : "no named recipient: say who it goes to (a person, or the site/repo it changes)" };
  return { ok: true };
}

export interface GateItem<T> { company: string; input: GateInput; ref: T }
export interface GateResult<T> {
  kept: GateItem<T>[];
  /** Sent back to the team: failed rules 1-4. */
  rejected: { item: GateItem<T>; reason: string; rule: string }[];
  /** Sent back to the team as merged into the kept decision of the same company and KPI (rule 5). */
  merged: { item: GateItem<T>; into: GateItem<T> }[];
  /** Over the per-company cap (rule 6): not rejected, they wait for a later batch. */
  waiting: GateItem<T>[];
  /** Mixed packets (rule 7): never posted and never closed; the company's next cycle splits them. */
  held: { item: GateItem<T>; reason: string }[];
}

/** The KPI an entry serves ("feed_visits"), from its kpi field or its recommendation line, or undefined for a non-KPI decision. */
export function kpiKey(e: DigestEntry): string | undefined {
  if (e.kpi) return e.kpi.replace(/^(kpi|baseline):/, "");
  if (e.theme !== "kpi") return undefined;
  return /today's KPI priority \(([^)]+)\)/.exec(e.recommend.why ?? "")?.[1];
}

/** How good a decision is to keep when several serve one KPI: a named recipient, then the fuller draft, then the rank. */
const keepScore = (x: GateInput, company: string): number => (namedRecipient(x.to, company) ? 1000 : 0) + Math.min(contentWords(String(x.draft ?? "")), 400) + (x.steps?.length ?? 0) * 20 + x.entry.score;

/**
 * The gate over one owner batch, items in rank order (best first). Pure: the caller sends `rejected` and `merged` back to the
 * company boards and posts only `kept`.
 */
export function gate<T>(items: GateItem<T>[], o: { perCompany?: number } = {}): GateResult<T> {
  const cap = o.perCompany ?? PER_COMPANY_MAX;
  const res: GateResult<T> = { kept: [], rejected: [], merged: [], waiting: [], held: [] };
  const passed: GateItem<T>[] = [];
  for (const it of items) {
    const v = checkDecision(it.input, it.company);
    if (v.ok) passed.push(it); else if (v.rule === "packet") res.held.push({ item: it, reason: v.reason }); else res.rejected.push({ item: it, reason: v.reason, rule: v.rule });
  }
  // 5. one per company + KPI: the best one leads; the others are merged into it
  const lead = new Map<string, GateItem<T>>();
  const groups = new Map<string, GateItem<T>[]>();
  for (const it of passed) {
    const k = kpiKey(it.input.entry);
    if (!k) continue;
    const key = `${it.company}\n${k}`;
    groups.set(key, [...(groups.get(key) ?? []), it]);
  }
  for (const [key, g] of groups) lead.set(key, [...g].sort((a, b) => keepScore(b.input, b.company) - keepScore(a.input, a.company))[0]!);
  const deduped: GateItem<T>[] = [];
  for (const it of passed) {
    const k = kpiKey(it.input.entry);
    const l = k ? lead.get(`${it.company}\n${k}`) : undefined;
    if (l && l !== it) res.merged.push({ item: it, into: l }); else deduped.push(it);
  }
  // 6. at most `cap` per company (rank order kept)
  const per = new Map<string, number>();
  for (const it of deduped) {
    const n = per.get(it.company) ?? 0;
    if (n >= cap) { res.waiting.push(it); continue; }
    per.set(it.company, n + 1);
    res.kept.push(it);
  }
  return res;
}
