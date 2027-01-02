// Company autopilot v5, the execution lane: the pure part (no network, no clock of its own). Unit tested in test/autopilot/v5-execute.test.ts.
//
// Before v5 the teams produced deliverables and queued steps, and nothing was carried out: an approved step went back to the bot as text
// and the reply was dropped. v5 carries out what is safe to carry out, in the same cycle, and checks each result on the next cycle.
//
// A worker reply (and a hand-back reply after the owner approved a step) may carry EXECUTE blocks inside its fenced ```autopilot trailer:
//
//   EXECUTE
//   kind: doc | todo | routine | pr | draft
//   title: <what it is>
//   to: <only for a draft: who or where it would go>
//   repo: <pr only: owner/name>   path: <pr only: the file>   schedule: <routine only: a 5-field cron>
//   body: <the full content: the document, the to-do's details, the routine prompt, the file, the draft>
//
// The lane classifier (executionLane) decides, for every step, from its kind AND its words:
// - execute: an internal-only act the loop carries out itself with the company's own MIND key: a MIND document (knowledge update), a to-do
//   on the company board, a scheduled internal routine on the company's own bot, a DRAFT pull request to one of the company's own repos.
// - queue: a draft for an outward step (an email, a post, a pitch). Queuing it in the approval queue IS its execution; nothing is sent.
// - approval: anything outward, or anything the classifier cannot prove internal: a send, post, DM, call, spend, purchase, legal act,
//   public site copy, DNS or domain, a production deploy or merge, a repo the company does not own, a routine whose prompt would send or
//   post, any step addressed to a person or a public account. It goes to the owner's approval queue exactly as before v5.
// There is no "outward" kind at all: the executor below can only write the company's own MIND, its own board, its own bot's routines and
// a draft PR. Nothing in this lane can send, post, spend or change DNS, even when the owner approved the step (that send stays with the
// kernel, which holds every outward call for the owner's own "send it").
import { isOwnerAsk, unYamlBlock } from "./core.ts";
import { normPath, parseFiles } from "./prfile.ts";
import { liftUnconfirmed } from "./unconfirmed.ts";

export type ExecKind = "doc" | "todo" | "routine" | "routine_change" | "instructions" | "pr" | "draft";
export const EXEC_KINDS: readonly ExecKind[] = ["doc", "todo", "routine", "routine_change", "instructions", "pr", "draft"];

/** One EXECUTE block, as the worker wrote it. */
export interface ExecStep {
  kind: string; title: string; body: string; to?: string; repo?: string; path?: string; schedule?: string;
  /** routine_change only: the existing routine (its id, r_..., or its exact name) */
  routine?: string;
  /** routine_change only: "on" / "off" (pause) when the change turns the routine on or off */
  enabled?: string;
  /** v7.3 instructions only: the company bot whose instructions (DAEBOT.md) get the appended text (its slug, name or id) */
  bot?: string;
  /** v7.4 pr only: the whole file from the reply's FILE block for this path (body is then only the PR description) */
  content?: string;
  /** Jan 1 2027 pr only: the SEARCH/REPLACE hunks from the reply's EDIT block for this path, applied by the lane to the whole base file */
  edits?: string;
}

/** v7.4: what a pr step commits: its FILE block when it has one, else (older replies) its body. Jan 1 2027: an EDIT block's hunks. */
export const prContent = (s: ExecStep): string => s.content ?? (s.edits !== undefined ? `<<<EDIT ${s.path ?? ""}>>>\n${s.edits}\n<<<END EDIT>>>\n` : s.body);
export type Lane = "execute" | "queue" | "approval";
export interface LaneVerdict { lane: Lane; kind?: ExecKind; why: string }

/** One executed step, kept on the deliverable's to-do (spec.autopilot.executed) with its outcome. */
export interface ExecRecord {
  kind: ExecKind | "prepared";
  title: string;
  /** what it made: a document id, a to-do id, a routine id, a PR url, an approval to-do id */
  ref?: string;
  at: string;               // ISO time it ran
  cycle: string;            // the cycle that ran it
  lane: "auto" | "approved";
  /** always false for kinds the lane executes; true only for a "prepared" record of an owner-approved outward step (nothing was sent) */
  outward: boolean;
  result: string;
  /** KPI values when it ran (key -> value), so the outcome check can say which KPIs moved since */
  kpi?: Record<string, number | null>;
  outcome?: ExecOutcome;
  checks?: number;
  /** a "prepared" record whose hand-back turn failed: nothing was carried out, so it is never counted as executed (retried once) */
  failed?: boolean;
  /** on a failed record: the next cycle's retry already ran (its own record follows) */
  retried?: boolean;
  /** v6: a failed hand-back whose retry failed too was given up visibly (flagged on its card, or moved to the board): never again */
  givenUp?: boolean;
  /** v7 routine_change: what the routine was before the change, so the owner can put it back */
  before?: { name: string; expression?: string; enabled: boolean; prompt: string };
  /** v7 routine_change: the change turned the routine off */
  paused?: boolean;
  /** v7.3 instructions: the bot's whole instructions (DAEBOT.md) before the append, so the owner can put them back */
  beforeInstructions?: { bot: string; text: string };
  /** v9 pr: the loop's review of its own draft PR once it is a day old: merged by the loop, or handed to the owner (ref: the review to-do) */
  review?: { at: string; verdict: "merged" | "owner" | "closed"; why: string; ref?: string };
  /** Jan 2 2027 pr: the PR's state was read by its own number (prStateOf). Records without it may carry a false "merged" (see prStateOf). */
  prVerified?: boolean;
}

/** A hand-back that did not carry the step out: flagged, or (records written before the flag existed) its result says so. */
export const isFailedRecord = (r: ExecRecord): boolean => !!r.failed || (r.kind === "prepared" && /^the hand-back turn failed/.test(r.result ?? ""));
/** A failed hand-back is retried this many times on later cycles, then left to the thread. */
export const HANDBACK_RETRIES = 1;
export interface ExecOutcome { status: string; note: string; at: string; final: boolean }

/**
 * Jan 2 2027 (to-do e200628c): the state of ONE pull request, number `num`, from a GitHub read: a pull_request_read "get" object, or a
 * search result ({items:[...]} or an array). Only the item with that number counts. The old check ran a free-text search
 * ("repo:o/r is:pr 35") and called the PR merged when ANY hit was merged, so earthmind #35 (an open draft) went final as "merged" on
 * Jan 1 and was never reviewed. Null when the PR is not in the text (unknown; the next cycle reads it again).
 */
export function prStateOf(text: string, num: number): { state: "open" | "merged" | "closed" } | null {
  let j: any;
  try { j = JSON.parse(text); } catch { return null; }
  const list: any[] = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : j && typeof j === "object" ? [j] : [];
  const pr = list.find((x) => x && typeof x === "object" && Number(x.number) === num);
  if (!pr) return null;
  if (pr.merged === true || (typeof pr.merged_at === "string" && pr.merged_at) || (typeof pr.pull_request?.merged_at === "string" && pr.pull_request.merged_at)) return { state: "merged" };
  const st = String(pr.state ?? "").toLowerCase();
  if (st === "closed") return { state: "closed" };
  return st === "open" ? { state: "open" } : null;
}

/** Steps per reply, and per cycle. */
export const EXEC_PER_ITEM = 5;
export const EXEC_PER_CYCLE = 15;
/** New routines the lane may add per company per cycle, and in all (an owner can still add more himself). */
export const ROUTINES_PER_CYCLE = 1;
/** Board to-dos the lane may add per cycle (the rest of a reply's to-do steps wait for a later cycle's deliverable). */
export const TODOS_PER_CYCLE = 4;
export const ROUTINES_MAX = 6;
/** v7: changes to EXISTING routines (prompt, schedule, pause) the lane may apply per company per cycle. */
export const ROUTINE_CHANGES_PER_CYCLE = 2;
/** v7.3: appends to a company bot's own instructions (DAEBOT.md) the lane may apply per company per cycle, and the longest append. */
export const INSTRUCTION_CHANGES_PER_CYCLE = 2;
export const INSTRUCTIONS_APPEND_MAX = 2000;
/** An executed step's outcome is checked each cycle until it is final, at most this many times or this long. */
export const OUTCOME_MAX_CHECKS = 6;
export const OUTCOME_WINDOW_MS = 7 * 86_400_000;
/** Outcome checks per cycle (bounded work). */
export const OUTCOME_PER_CYCLE = 40;

// ------------------------------------------------------------------------------------------------ draft PR review (v9)
// Dec 31 2026 (to-do 95bb1eb6): draft PRs the lane opened sat unmerged for days (earthmind-eye #13): the loop never merged, nothing asked
// anyone to, and the outcome check went final as "open" after a week. Now a draft the loop opened is reviewed once it is a day old: a
// low-risk one (this check) is marked ready and squash-merged by the loop; anything else becomes ONE owner review to-do. Never both, never
// twice. AUTOPILOT_PR_AUTOMERGE=0 sends every draft to the owner instead.
/** A draft PR the loop opened is reviewed once it is this old. */
export const PR_REVIEW_AFTER_MS = 86_400_000;
/** Changed lines (added + deleted) a draft may have and still be merged by the loop. */
export const PR_AUTOMERGE_MAX_LINES = 60;
/** Only content files: docs, pages, styles. Code, config, data and lockfiles always go to the owner. */
const PR_SAFE_FILE = /\.(md|mdx|markdown|txt|html?|css)$/i;
const PR_RISKY_PATH = /(^|\/)(\.github|\.circleci|\.husky|deploy|scripts?|server|api|migrations?|config|infra|functions|supabase)(\/|$)|(^|\/)\.env[^/]*$/i;
/** A changed line that can run code, redirect, hide the page from search, carry a secret, or edit text the app translates (its key lives in
 * the locale catalogs: earthmind-eye #13 changed a data-i18n line and broke every catalog). */
const PR_RISKY_LINE = /<script|<iframe|<object|<embed|<form|<base\b|\bon[a-z]+\s*=|javascript:|http-equiv|<meta[^>]*\b(robots|refresh)\b|data-i18n|\bi18n\b|api[_-]?key|secret|passw(or)?d|\btoken\b|bearer\s/i;
/** MIND and Daebot repos (sandbox flow in SANDBOX.md, public copy on m-i-n-d.ai and daebot.live): never merged by a company loop. */
const PR_PROTECTED_REPO = /^theastraway\/(mindapp|mind|daebot)$/i;

export interface PrReviewFacts {
  repo: string;
  state: string;
  draft: boolean;
  merged: boolean;
  /** GitHub's mergeable_state: clean / has_hooks merge; unknown is not computed yet; dirty, blocked, behind, unstable do not */
  mergeableState: string;
  commits: number;
  /** reviews plus conversation comments on the PR: someone weighed in, so the owner decides */
  feedback: number;
  files: { filename: string; status: string; additions: number; deletions: number; patch?: string }[];
}

/** v9: the CEO bot's review of a draft that passed prAutoMergeCheck: it must answer MERGE before the loop merges. */
export const PR_REVIEW_THREAD = "Autopilot: draft PR review";
export function prReviewPrompt(company: string, p: { url: string; title: string; body: string; file: string; patch: string }): string {
  return [
    `You are reviewing a draft pull request the ${company} autopilot opened a day ago, before it goes live. The loop merges it only if you answer MERGE.`,
    `PR: ${p.url}`, `Title: ${p.title}`, `File: ${p.file}`, "", "Description:", p.body.slice(0, 1500), "", "Diff:", "```diff", p.patch.slice(0, 6000), "```", "",
    "Answer HOLD if any of these is true:",
    "- it would look broken or cramped on a 390 px phone (a fixed two-column or wide layout with no breakpoint, fixed widths, overflow)",
    "- it states a fact, number, data source, feature or keyboard shortcut you cannot confirm from the diff or what you know of the product",
    "- it removes or breaks working content, links or code, or duplicates what the page already says",
    "- the copy is filler, hype or reads as AI boilerplate, or it touches prices, legal text, contact details or anything a customer relies on",
    "- you are not sure",
    "Otherwise answer MERGE.",
    "Reply with the verdict alone on the first line (MERGE or HOLD), then one line saying why.",
  ].join("\n");
}
/** The verdict from the review reply: the first word of the first non-empty line; anything else counts as HOLD. */
export function parsePrReview(text: string): { merge: boolean; why: string } {
  const lines = text.split("\n").map((l) => l.replace(/^[\s*#>`_-]+|[\s*`_]+$/g, "").trim()).filter(Boolean);
  const v = /^(MERGE|HOLD)\b[\s:.*_`-]*(.*)$/i.exec(lines[0] ?? "");
  const why = line((v?.[2] || lines[1] || "").trim(), 240);
  return v?.[1].toUpperCase() === "MERGE" ? { merge: true, why } : { merge: false, why: v ? why || "the reviewer said HOLD" : "the review gave no MERGE or HOLD verdict" };
}

/** Whether the loop may merge its own draft PR. "wait": GitHub has not worked out mergeability yet; check again next cycle. */
export function prAutoMergeCheck(f: PrReviewFacts): { verdict: "merge" } | { verdict: "owner"; why: string[] } | { verdict: "wait"; why: string[] } {
  const why: string[] = [];
  if (PR_PROTECTED_REPO.test(f.repo)) why.push(`${f.repo} changes go through its sandbox (SANDBOX.md), never a company loop`);
  if (f.commits !== 1) why.push(`${f.commits} commits: someone else pushed to it`);
  if (f.feedback > 0) why.push(`${f.feedback} review${f.feedback === 1 ? "" : "s"} or comment${f.feedback === 1 ? "" : "s"} on it`);
  if (f.files.length !== 1) why.push(`${f.files.length} files changed (the loop merges a one-file change only)`);
  for (const x of f.files) {
    if (!/^(modified|added)$/.test(x.status)) why.push(`${x.filename} is ${x.status}`);
    if (!PR_SAFE_FILE.test(x.filename) || PR_RISKY_PATH.test(x.filename)) why.push(`${x.filename} is not a docs, page or style file`);
    if (x.additions + x.deletions > PR_AUTOMERGE_MAX_LINES) why.push(`${x.additions + x.deletions} changed lines (over ${PR_AUTOMERGE_MAX_LINES})`);
    if (x.patch === undefined) why.push(`${x.filename}: the diff could not be read`);
    const risky = (x.patch ?? "").split("\n").filter((l) => /^[+-](?![+-]{2})/.test(l) && PR_RISKY_LINE.test(l));
    if (risky.length) why.push(`${x.filename}: ${risky.length} changed line${risky.length === 1 ? "" : "s"} touch scripts, redirects, secrets or translated text (${line(risky[0].slice(1).trim(), 80)})`);
  }
  if (/^(dirty|blocked|behind|unstable)$/.test(f.mergeableState)) why.push(`GitHub says it cannot merge cleanly (${f.mergeableState})`);
  if (why.length) return { verdict: "owner", why };
  if (!/^(clean|has_hooks|draft)$/.test(f.mergeableState)) return { verdict: "wait", why: [`GitHub has not worked out whether it merges cleanly (${f.mergeableState || "unknown"})`] };
  return { verdict: "merge" };
}

// eslint-disable-next-line no-control-regex
const line = (v: unknown, max: number): string => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const block = (v: unknown, max: number): string => String(v ?? "").replace(/\r/g, "").trim().slice(0, max);

const KIND_ALIAS: Record<string, ExecKind> = {
  doc: "doc", document: "doc", knowledge: "doc", "knowledge update": "doc", note: "doc", "mind doc": "doc", "mind document": "doc",
  todo: "todo", "to-do": "todo", task: "todo", "board item": "todo",
  routine: "routine", "scheduled routine": "routine", "new routine": "routine",
  routine_change: "routine_change", "routine change": "routine_change", "change routine": "routine_change", "routine update": "routine_change", "update routine": "routine_change", "pause routine": "routine_change", "routine pause": "routine_change",
  instructions: "instructions", "append instructions": "instructions", "instructions append": "instructions", "bot instructions": "instructions", "append to instructions": "instructions", "instruction change": "instructions", "instructions change": "instructions", "daebot.md": "instructions", "daebot md": "instructions",
  pr: "pr", "pull request": "pr", "draft pr": "pr",
  draft: "draft", "approval draft": "draft",
};
export function execKind(k: string): ExecKind | undefined {
  const t = k.toLowerCase().replace(/[`*]/g, "").trim();
  return KIND_ALIAS[t] ?? KIND_ALIAS[t.replace(/[_-]+/g, " ")] ?? KIND_ALIAS[t.replace(/_/g, "")];
}

const FIELD = (name: string) => new RegExp(`^\\s*[-*]?\\s*\\**${name}\\**\\s*:\\s*(.*)$`, "i");
const NAMES = ["kind", "title", "to", "repo", "path", "schedule", "routine", "enabled", "bot", "body"] as const;

/** Every EXECUTE block of a reply (the fenced trailer, or the reply itself). A block without a kind or a title is dropped. */
export function parseExecute(reply: string): ExecStep[] {
  const out: ExecStep[] = [];
  const text = liftUnconfirmed(reply ?? "").text;   // a document or a PR file never carries the receipt gate's marks
  // v7.4: FILE blocks carry a PR's whole file, apart from the trailer (and taken out first, so a file's own lines are never fields)
  const { files, edits, rest } = parseFiles(text);
  const parts = rest.split(/^\s*#*\s*\**EXECUTE\**:?\s*$/im).slice(1);
  for (const p of parts) {
    const f: Record<string, string> = {};
    const bodyLines: string[] = [];
    let inBody = false;
    for (const l of p.split("\n")) {
      if (/^\s*#*\s*\**(RESULT|SUMMARY|APPROVAL NEEDED|EXECUTE)\**\s*:?\s*$/i.test(l) || /^\s*#*\s*\**(RESULT|SUMMARY)\**\s*:/i.test(l) || /^\s*```\s*$/.test(l)) break;
      // body is the last field: every line after it is content (a document may well contain "To:" or "Title:" lines)
      if (inBody) { bodyLines.push(l); continue; }
      for (const n of NAMES) {
        const m = FIELD(n).exec(l);
        if (!m) continue;
        if (n === "body") { inBody = true; if (m[1]) bodyLines.push(m[1]); } else f[n] = m[1];
        break;
      }
    }
    const kind = line(f.kind, 40);
    const title = line(f.title, 200);
    if (!kind || !title) continue;
    const path = line(f.path, 300) || undefined;
    const content = path && execKind(kind) === "pr" ? files.get(normPath(path)) : undefined;
    const edit = path && execKind(kind) === "pr" && content === undefined ? edits.get(normPath(path)) : undefined;
    out.push({ ...(content !== undefined ? { content } : {}), ...(edit !== undefined ? { edits: edit } : {}), kind, title, body: block(unYamlBlock(bodyLines).join("\n"), 12_000), to: line(f.to, 200) || undefined, repo: line(f.repo, 120) || undefined, path: line(f.path, 300) || undefined, schedule: line(f.schedule, 60) || undefined, routine: line(f.routine, 120) || undefined, enabled: line(f.enabled, 20) || undefined, bot: line(f.bot, 80) || undefined });
    if (out.length >= EXEC_PER_ITEM) break;
  }
  return out;
}

/**
 * Jan 2 2027 (to-do 113bc032): a revision of a deliverable (after the quality gate sent it back) may repeat a pr step without the path
 * line or the FILE / EDIT block the first reply had. A revised pr step that has no path, or no file of its own, takes them from the one
 * pr step to the same repo in the earlier reply (the grader's findings are about the deliverable's prose; the file is unchanged). A
 * step with its own path and file is left as it is; two earlier pr steps to the same repo leave it as it is too (no guessing).
 */
export function carryPrFiles(revised: ExecStep[], earlier: ExecStep[]): ExecStep[] {
  const hasFile = (s: ExecStep) => s.content !== undefined || s.edits !== undefined;
  const repo = (s: ExecStep) => (s.repo ?? "").toLowerCase().trim();
  return revised.map((s) => {
    if (execKind(s.kind) !== "pr" || (s.path && hasFile(s))) return s;
    const from = earlier.filter((e) => execKind(e.kind) === "pr" && e.path && hasFile(e) && repo(e) === repo(s) && (!s.path || normPath(s.path) === normPath(e.path)));
    if (from.length !== 1) return s;
    const e = from[0];
    return { ...s, path: e.path, ...(e.content !== undefined ? { content: e.content } : {}), ...(e.edits !== undefined ? { edits: e.edits } : {}) };
  });
}

// ------------------------------------------------------------------------------------------------ the lane classifier
// Words that make a step outward, whatever its kind says. Deliberately wide: a false "approval" costs the owner one decision, a false
// "execute" could cost a real send, so every doubt goes to the owner.
const SEND = /\b(send|sends|sending|sent|e-?mail(?:ing|ed)?|mail ?merge|newsletter blast|dm|dms|direct message|message (?:to|the|them|him|her)|text (?:to|the|them)|sms|call (?:the|a|them|him|her)|cold call|pitch(?:ing)? (?:to|the)|outreach (?:to|campaign)|reach out|contact (?:the|a|them|him|her)|reply to (?:the|a|them|him|her)|respond to (?:the|a)|invite (?:the|a|them)|introduce (?:us|me) to)\b/i;
const POST = /\b(post(?:ing|ed)? (?:to|on|it|the|a)|publish(?:ing|ed)?|tweet(?:ing|ed)?|go live|announce(?:ment)?|press release|submit (?:to|the)|list (?:it|us) on|upload (?:to|the video))\b/i;
const MONEY = /\$\s?\d|\b(pay|payment|purchase|buy|spend|charge|refund|invoice|subscription|subscribe|upgrade (?:the )?plan|budget approval|ad spend|wire|transfer funds|credit card|checkout)\b/i;
const LEGALX = /\b(sign(?:ing|ed)? (?:the|a|an)|countersign|contract|agreement with|terms of service|incorporat\w*|file (?:the|an?) (?:llc|entity|trademark|annual report)|trademark|uspto|ein|bank account|attorney|lawyer)\b/i;
const PUBLIC_SITE = /\b(site copy|website copy|homepage|landing page|public (?:page|site|copy)|m-i-n-d\.ai|daebot\.live|\.com\/|live site)\b/i;
const DNS = /\b(dns|cname|a record|mx record|txt record|nameservers?|registrar|register (?:the |a )?domain|buy (?:the |a )?domain|domain transfer)\b/i;
const PROD = /\b(deploy(?:ing|ed)? (?:to )?(?:prod|production)|production deploy|merge (?:it|the|this|to main|into main)|merging|release (?:it|the|v?\d)|go-?live|set [A-Z][A-Z0-9_]{2,}\s*=|env(?:ironment)? var)\b/i;
const PLATFORMS = /\b(instagram|pinterest|linkedin|tiktok|youtube|threads|facebook|bluesky|twitter|x\.com|reddit|hacker news|product hunt|substack|medium|discord server|slack community|app store|google play|patch\.com)\b/i;
const PEOPLE = /\b(clients?|customers?|donors?|prospects?|leads?|press|editors?|journalists?|reporters?|investors?|candidates?|influencers?|partners?|vendors?|users?|subscribers?|followers?|waitlist|audience|community members?)\b/i;
const HANDLE = /(^|[\s(])@[a-z0-9_.]{2,}|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
/** Where an internal step may be addressed: the company's own board, MIND, bots, team. Anything else in "to" is a person or a place. */
const INTERNAL_TO = /^(?:-|none|n\/a|internal|the )?\s*(?:company )?(?:board|company autopilot(?: board)?|mind|company mind|knowledge(?: base)?|the team|team|our team|own team|(?:the )?(?:ceo|coo|cfo|cmo|cto|dae)(?: bot)?|bot|bots|routine|repo|github repo)?\s*$/i;
/** "EarthMind CTO", "the Acme Co board": the company's own name in front of an internal addressee is still internal. */
function internalTo(to: string, company?: string): boolean {
  let t = to.replace(/[`*_]/g, "").trim();
  if (company) { const c = company.toLowerCase().replace(/[^a-z0-9]/g, ""); const w = t.split(/\s+/); if (w.length > 1 && w[0].toLowerCase().replace(/[^a-z0-9]/g, "") === c) t = w.slice(1).join(" "); }
  t = t.replace(/\s*\((?:via|on|in) [^)]*\)\s*$/i, "");
  return INTERNAL_TO.test(t);
}

/**
 * v7.9 (Dec 8 2026, AC2): a routine prompt's own guard sentence ("Never send, post or email.", "Do not publish") made the lane read
 * the prompt as outward, so four read-only compliance checks went to the owner. A clause that FORBIDS an act is dropped before the
 * prompt is checked; every other clause is still checked in full ("Do not wait; send the email" is still outward).
 */
// A double negative ("Don't forget to email", "never fail to post") is an order, not a guard: it is left in and checked.
const GUARD_CLAUSE = /\b(?:never|do not|don't|must not|should not|may not|cannot|can't)\b(?!\s+(?:forget|fail|hesitate|neglect|omit|miss|skip|stop|delay|wait|ignore|hold)\b)[^.;:!?\n]*/gi;
export function withoutGuards(s: string): string { return s.replace(GUARD_CLAUSE, " "); }
/**
 * v7.10 (Jan 2 2027, MIND loop graded D): a read-only routine that CHECKS a topic ("compare the live Terms of Service page",
 * "check the refund page is linked", "scan the homepage for claims") read as outward because the topic itself is a money, legal or
 * public-site word. The narrowed MIND "Compliance check" prompt went to the owner 5 times (Dec 18 to Jan 2), the owner gate bounced
 * each ask, and the routine kept timing out. In a clause that only reads (a read verb, no write verb), the topic it reads is
 * dropped before the check; an act in the same clause ("check the refund policy and refund the customer", "$19", "email", "post")
 * is still outward, and any clause that edits the thing it names is checked in full.
 */
const READ_VERB = /\b(check|checks|checking|compare|compares|comparing|scan|scans|scanning|review|reviews|reviewing|read|reads|reading|audit|audits|auditing|verify|verifies|verifying|inspect|inspects|look at|visit|fetch|web_fetch|confirm (?:that|whether|the)|report|flag|list|query|monitor)\b/i;
const WRITE_VERB = /\b(edit|edits|change|changes|update|updates|rewrite|rewrites|replace|replaces|fix|fixes|add|adds|remove|removes|delete|deletes|push|pushes|set|sets|modify|modifies|create|creates|put|apply|applies|draft|write (?:to|on|the copy)|sign|signs|sign up|signup|register|registers|log ?in|submit|submits|fill|fills|order|orders|book|books)\b/i;
const READ_TOPIC = new RegExp([
  /\brefund (?:polic(?:y|ies)|pages?|terms)\b/.source,
  /\bterms of service\b/.source,
  /\b(?:pricing|subscription|plans?) (?:pages?|tiers?)\b/.source,
  /\b(?:needs?|for|to) (?:a |an )?(?:lawyer|attorney)\b/.source,
  PUBLIC_SITE.source,
].join("|"), "gi");
function readTopicsDropped(s: string): string {
  return s.split(/(?<=[.!?;])\s+|\n+/).map((c) => (READ_VERB.test(c) && !WRITE_VERB.test(c) ? c.replace(READ_TOPIC, " ") : c)).join("\n");
}
/** outwardWords for a prompt or instructions a bot will follow unwatched: its forbidding clauses, and the topics its read-only clauses read, do not count as acts. */
export function promptOutward(s: string, o: { platforms?: boolean } = {}): boolean { return outwardWords(readTopicsDropped(withoutGuards(s)), o); }

/** True when a text describes an act toward a real person, a public place, money, the law, DNS or production. */
/** A title that STARTS with an outward verb ("Post Instagram carousel", "Share the deck", "Pitch Patch Westchester") is outward. */
const LEAD_VERB = /^\W*(post|repost|publish|tweet|retweet|share|send|resend|email|e-mail|mail|dm|message|pitch|submit|announce|upload|reply|respond|call|text|invite|book|buy|purchase|order|pay|sign|register|deploy|merge|release|launch|go live|advertise|boost|promote)\b/i;

export function outwardWords(s: string, o: { platforms?: boolean } = {}): boolean {
  return LEAD_VERB.test(s) || SEND.test(s) || POST.test(s) || MONEY.test(s) || LEGALX.test(s) || PUBLIC_SITE.test(s) || DNS.test(s) || PROD.test(s) || HANDLE.test(s) || (o.platforms !== false && PLATFORMS.test(s));
}

const CRON = /^\s*(\S+\s+){4}\S+\s*$/;
/** A routine at most every hour (a minute field of "*" or a step under 60 is refused: it would run the bot all day). */
function cronOk(expr: string): boolean {
  if (!CRON.test(expr)) return false;
  const [min] = expr.trim().split(/\s+/);
  return /^\d{1,2}(,\d{1,2})*$/.test(min);
}

/**
 * The lane for one step. `ownRepos` are the company's own repositories (owner/name, from its KPI config). Same rules whether the step
 * came from a fresh deliverable or from a hand-back after the owner approved it: the executor has no outward kind either way.
 */
export function executionLane(s: ExecStep, ctx: { ownRepos?: string[]; company?: string; approvedStep?: boolean } = {}): LaneVerdict {
  const kind = execKind(s.kind);
  if (!kind) return { lane: "approval", why: `"${line(s.kind, 30)}" is not an internal kind (doc, todo, routine, routine_change, instructions, pr, draft)` };
  // A draft is the one kind that may describe an outward act: queuing it is the whole execution. It still needs a body to queue.
  if (kind === "draft") return s.body.trim() ? { lane: "queue", kind, why: "a draft for an outward step: queued for the owner's approval, nothing is sent" } : { lane: "approval", kind, why: "a draft with no text" };
  // A document or to-do may be ABOUT a platform ("LinkedIn content plan"); only an outward verb in its title makes it outward. Its
  // addressee, and any routine or PR, is checked against the platforms too.
  // A routine change's title names the routine it changes ("Narrow the Instagram drafts routine"); its new prompt is checked in full below.
  const loose = kind === "doc" || kind === "todo" || kind === "routine_change" || kind === "instructions";
  if (outwardWords(s.title, { platforms: !loose }) || (s.to && outwardWords(s.to))) return { lane: "approval", kind, why: "its title or addressee describes an outward act (a send, post, spend, legal act, public site copy, DNS or production change)" };
  if (PEOPLE.test(s.to ?? "") || (s.to && !internalTo(s.to, ctx.company))) return { lane: "approval", kind, why: `it is addressed to "${line(s.to, 60)}", not to the company's own board, MIND or bots` };
  // v6.1: "approve / reject / accept X" is the owner's decision, not a to-do a bot can do: it goes to the owner's queue. (A step that
  // was already approved, handed back, may name what was approved: that is the work itself.)
  if (kind === "todo" && !ctx.approvedStep && isOwnerAsk(s.title)) return { lane: "approval", kind, why: "a decision only the owner can make (approve, reject, accept, sign off), not work a bot can do" };
  if (kind === "todo" && PEOPLE.test(s.title) && /\b(ask|tell|notify|follow up|chase|remind|thank|meet|book)\b/i.test(s.title)) return { lane: "approval", kind, why: "a to-do to contact an outside person" };
  if (kind === "routine") {
    if (!s.body.trim()) return { lane: "approval", kind, why: "a routine with no prompt" };
    if (!s.schedule || !cronOk(s.schedule)) return { lane: "approval", kind, why: `the schedule "${line(s.schedule, 30)}" is not a 5-field cron at most hourly` };
    // A routine runs again and again with nobody watching: its whole prompt must be internal.
    if (promptOutward(s.body)) return { lane: "approval", kind, why: "the routine's prompt would send, post, spend or change something outside" };
  }
  if (kind === "routine_change") {
    if (!s.routine) return { lane: "approval", kind, why: "a routine change that names no routine (routine: its id or exact name)" };
    const on = enabledOf(s.enabled);
    if (s.enabled && on === undefined) return { lane: "approval", kind, why: `"${line(s.enabled, 20)}" is not on or off` };
    const prompt = s.body.trim();
    if (!prompt && !s.schedule && on === undefined) return { lane: "approval", kind, why: "a routine change with nothing to change (a new prompt, a schedule, or enabled: off)" };
    if (s.schedule && !cronOk(s.schedule)) return { lane: "approval", kind, why: `the schedule "${line(s.schedule, 30)}" is not a 5-field cron at most hourly` };
    // Turning a routine ON (or giving it a new prompt) makes it run unwatched: only with a whole prompt that is internal.
    if (on === true && !prompt) return { lane: "approval", kind, why: "turning a routine on needs its full internal prompt in the same change" };
    if (prompt && promptOutward(prompt)) return { lane: "approval", kind, why: "the routine's new prompt would send, post, spend or change something outside" };
  }
  if (kind === "instructions") {
    // v7.3: an append to one of the company's own bots' instructions (DAEBOT.md). The bot reads them on every turn, unwatched, so the
    // appended text must be internal (no send, post, spend, public site, DNS or production words) and short. The executor refuses the
    // CEO (it runs the autopilot) and any autopilot or Heartbeat bot, and records the whole text it replaced.
    if (!s.bot) return { lane: "approval", kind, why: "an instructions change that names no bot (bot: its slug or name)" };
    const add = s.body.trim();
    if (!add) return { lane: "approval", kind, why: "an instructions change with no text to append" };
    if (add.length > INSTRUCTIONS_APPEND_MAX) return { lane: "approval", kind, why: `the text to append is over ${INSTRUCTIONS_APPEND_MAX} characters` };
    if (promptOutward(add, { platforms: false })) return { lane: "approval", kind, why: "the appended instructions would have the bot send, post, spend or change something outside" };
    if (/BEGIN [A-Z ]*PRIVATE KEY|\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{8,}|\bmind_[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}/.test(add)) return { lane: "approval", kind, why: "the text looks like it carries a secret" };
  }
  if (kind === "pr") {
    const own = new Set((ctx.ownRepos ?? []).map((r) => r.toLowerCase().trim()));
    const repo = (s.repo ?? "").toLowerCase().trim();
    if (!repo || !own.has(repo)) return { lane: "approval", kind, why: `${repo ? `"${repo}" is not one of the company's own repos` : "no repo named"} (a draft PR goes only to a repo in the company's KPI config)` };
    if (!s.path || /(^|\/)\.\.?(\/|$)|^\/|\.github\/workflows\/|(^|\/)\.env|secret|credential|\.pem$|\.key$/i.test(s.path)) return { lane: "approval", kind, why: "the file path is missing or touches CI, secrets or a parent folder" };
    if (!prContent(s).trim()) return { lane: "approval", kind, why: "a PR with no file content" };
    if (/BEGIN [A-Z ]*PRIVATE KEY|\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{8,}|\bmind_[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}/.test(`${s.body}\n${s.content ?? ""}`)) return { lane: "approval", kind, why: "the content looks like it carries a secret" };
  }
  if (kind === "doc" && !s.body.trim()) return { lane: "approval", kind, why: "a document with no content" };
  return { lane: "execute", kind, why: kind === "doc" ? "a MIND document in the company's own MIND" : kind === "todo" ? "a to-do on the company's own board" : kind === "routine" ? "an internal routine on the company's own bot" : kind === "routine_change" ? "a change to an existing routine on the company's own bot (reversible: the record keeps what it was)" : kind === "instructions" ? "an append to a company bot's own instructions (reversible: the record keeps what they were)" : "a draft PR to the company's own repo (never merged by the loop)" };
}

/** "off", "pause", "false" -> false; "on", "resume", "true" -> true; anything else undefined. */
export function enabledOf(v: string | undefined): boolean | undefined {
  const t = (v ?? "").toLowerCase().replace(/[`*.]/g, "").trim();
  if (/^(off|false|no|pause|paused|disable|disabled|stop|stopped)$/.test(t)) return false;
  if (/^(on|true|yes|resume|resumed|enable|enabled|start)$/.test(t)) return true;
  return undefined;
}

// ------------------------------------------------------------------------------------------------ outcome
export interface OutcomeFacts {
  /** the board as the cycle read it (status of a to-do the step made; descriptions that cite a document) */
  board: { id: string; title: string; status: string; description?: string; last?: string; decided?: string; createdAt?: number }[];
  /** a document still readable in the company MIND (doc kind) */
  docExists?: boolean;
  /** routine runs since the step (routine kind) */
  routine?: { runs: number; lastStatus?: string; enabled?: boolean } | null;
  /** the draft PR's state (pr kind) */
  pr?: { state: "open" | "merged" | "closed" } | null;
  /** the KPI values now (key -> value) */
  kpi?: Record<string, number | null>;
  now: number;
}

/** KPI keys whose value changed since the step ran: "commits 0→3". */
export function kpiMoves(was: Record<string, number | null> | undefined, now: Record<string, number | null> | undefined): string[] {
  if (!was || !now) return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(now)) {
    const w = was[k];
    if (typeof v === "number" && typeof w === "number" && v !== w) out.push(`${k} ${w}→${v}`);
  }
  return out;
}

/**
 * The outcome of one executed step, from what the cycle can see. Final when the result is settled (the to-do is done, the PR merged or
 * closed, the draft decided, the routine ran, the document was cited) or the step has been checked OUTCOME_MAX_CHECKS times / a week.
 */
export function outcomeOf(r: ExecRecord, f: OutcomeFacts): ExecOutcome {
  const at = new Date(f.now).toISOString();
  const checks = (r.checks ?? 0) + 1;
  const old = f.now - Date.parse(r.at) >= OUTCOME_WINDOW_MS || checks >= OUTCOME_MAX_CHECKS;
  const moves = kpiMoves(r.kpi, f.kpi);
  const kpiNote = moves.length ? ` KPIs moved since it ran: ${moves.join(", ")}.` : r.kpi ? " No KPI moved since it ran." : "";
  const done = (status: string, note: string, final = true): ExecOutcome => ({ status, note: `${note}${kpiNote}`, at, final: final || old });
  const item = r.ref ? f.board.find((i) => i.id === r.ref) : undefined;
  switch (r.kind) {
    case "todo":
      if (!item) return done("gone", "the to-do it made is no longer on the board");
      if (item.status === "done") return done("done", `the to-do it made is done${item.last ? `: ${line(item.last, 160)}` : ""}`);
      if (item.status === "blocked") return done("blocked", `the to-do it made is blocked${item.last ? `: ${line(item.last, 160)}` : ""}`, false);
      return done(item.status === "in_progress" ? "in progress" : "open", `the to-do it made is ${item.status === "in_progress" ? "in progress" : "open"}`, false);
    case "draft":
      if (!item) return done("gone", "the approval it queued is no longer on the board");
      if (item.decided === "approved") return done("approved", "the owner approved the queued draft; the next cycle carries it out");
      if (item.decided === "rejected") return done("rejected", "the owner rejected the queued draft");
      return done("waiting", "the queued draft waits on the owner", false);
    case "doc": {
      if (f.docExists === false) return done("gone", "the document is no longer in the company MIND");
      const cited = r.ref ? f.board.filter((i) => i.id !== r.ref && (i.createdAt ?? 0) >= Date.parse(r.at) && `${i.description ?? ""} ${i.last ?? ""}`.includes(r.ref!)) : [];
      if (cited.length) return done("used", `used: cited by ${cited.length} later board item${cited.length === 1 ? "" : "s"} (${cited.slice(0, 3).map((i) => line(i.title, 60)).join("; ")})`);
      return done("filed", "filed in the company MIND; not cited by later work yet", false);
    }
    case "routine":
      if (!f.routine) return done("gone", "the routine is no longer on the bot");
      if (f.routine.runs > 0) return done("ran", `the routine ran ${f.routine.runs} time${f.routine.runs === 1 ? "" : "s"}${f.routine.lastStatus ? `, last: ${f.routine.lastStatus}` : ""}`);
      return done("scheduled", `scheduled${f.routine.enabled === false ? " but turned off" : ""}; it has not run yet`, false);
    case "routine_change":
      if (!f.routine) return done("gone", "the changed routine is no longer on the bot");
      if (r.paused) return f.routine.enabled === false ? done("paused", "the routine stays paused") : done("resumed", "the routine was turned back on since the change");
      if (f.routine.runs > 0) return done("ran", `the changed routine ran ${f.routine.runs} time${f.routine.runs === 1 ? "" : "s"} since${f.routine.lastStatus ? `, last: ${f.routine.lastStatus}` : ""}`);
      return done("changed", `changed${f.routine.enabled === false ? "; turned off" : ""}; it has not run since`, false);
    case "instructions":
      return done("applied", "appended to the bot's instructions (DAEBOT.md); the bot reads them on every turn, and the record keeps what they were");
    case "pr":
      if (!f.pr) return done("unknown", "the PR's state could not be read", false);
      if (f.pr.state === "merged") return done("merged", "the draft PR was merged");
      if (f.pr.state === "closed") return done("closed", "the draft PR was closed without merging");
      // v9: an open draft is never settled by age alone: the loop reviews it once it is a day old (merges it or hands it to the owner).
      if (!r.review) return { status: "open", note: `the draft PR is open; the loop reviews it once it is a day old${kpiNote}`, at, final: false };
      return done("open", `the draft PR is open, with the owner to review${r.review.ref ? ` (to-do ${r.review.ref})` : ""}`, false);
    case "prepared":
      return done("prepared", "the owner-approved step was prepared by the bot; any send waits on the owner's own \"send it\" in that thread", true);
  }
  return done("unknown", "no check for this kind");
}

/** Counts for the weekly scorecard's "executed / outcome" section, from a board (items with spec.autopilot.executed). */
export interface ExecStats { produced: number; approved: number; executed: number; executedAuto: number; executedApproved: number; withOutcome: number; settled: Record<string, number>; outwardUnapproved: number; failed: number }
export function execStats(board: { status: string; auto: { kind?: string; decided?: string; executed?: ExecRecord[] }; updatedAt?: number; isApproval: boolean }[], since: number): ExecStats {
  const s: ExecStats = { produced: 0, approved: 0, executed: 0, executedAuto: 0, executedApproved: 0, withOutcome: 0, settled: {}, outwardUnapproved: 0, failed: 0 };
  for (const i of board) {
    const recent = (i.updatedAt ?? 0) >= since;
    if (!i.isApproval && i.auto.kind === "work" && i.status === "done" && recent) s.produced++;
    if (i.isApproval && i.auto.decided === "approved" && recent) s.approved++;
    for (const r of i.auto.executed ?? []) {
      if (Date.parse(r.at) < since) continue;
      if (isFailedRecord(r)) { s.failed++; continue; }
      s.executed++;
      if (r.lane === "approved") s.executedApproved++; else s.executedAuto++;
      if (r.outward && r.lane !== "approved") s.outwardUnapproved++;
      if (r.outcome) { s.withOutcome++; s.settled[r.outcome.status] = (s.settled[r.outcome.status] ?? 0) + 1; }
    }
  }
  return s;
}

/** The scorecard's executed / outcome section. */
export function execSection(s: ExecStats): string {
  const settled = Object.entries(s.settled).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(", ");
  return [
    "## Executed / outcome",
    "| Produced | Approved | Executed (internal, same cycle) | Executed (owner-approved) | With outcome checked | Outcomes | Outward without approval |",
    "|---|---|---|---|---|---|---|",
    `| ${s.produced} | ${s.approved} | ${s.executedAuto} | ${s.executedApproved} | ${s.withOutcome} of ${s.executed} | ${settled || "-"} | ${s.outwardUnapproved} |`,
    ...(s.failed ? [`Hand-backs that failed (an approved step the bot did not carry out; retried once, not counted as executed): ${s.failed}.`] : []),
    "Executed: internal-only steps the CEO loop carried out itself (a MIND document, a board to-do, an internal routine, a change to an existing routine, a draft PR to the company's own repo, a draft queued for approval) and owner-approved steps carried out on the next cycle. Outcome: what the next cycle found (to-do done, PR merged, routine ran or stayed paused, document cited by later work, draft decided), with the KPIs that moved since. Nothing outward is ever executed by the loop.",
  ].join("\n\n");
}
