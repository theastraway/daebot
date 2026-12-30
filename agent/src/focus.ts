// Focused context (DAEBOT_FOCUSED_CONTEXT, default ON): inject only what the current message needs.
// Everything here is pure (no I/O) except relevantFromMind, which takes the MIND client it should use.
// Audit that motivated it: 59% of turns in the main working thread carried unrelated content (boot priorities, stale tasks,
// an "agent sessions first" lesson) on greetings like "Hello, how are you?".
import type { MindClient, Tool } from "./types.ts";
import { clip, tokenSet } from "./learn/text.ts";
import { MIND_RECALL_HEADER } from "./mind/origin.ts";
import { screenUntrustedText, withScreenNotice } from "./tools/text-screen.ts";

/** DAEBOT_FOCUSED_CONTEXT: on unless explicitly 0 / off / false / no. */
export function focusedContextOn(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.DAEBOT_FOCUSED_CONTEXT ?? "").trim().toLowerCase();
  return !(v === "0" || v === "off" || v === "false" || v === "no");
}

export const BOOT_BLOCK_MAX_CHARS = 6_000;
export const RELEVANT_BLOCK_MAX_CHARS = 3_000;
export const RELEVANT_MAX_ITEMS = 3;
export const MAX_MCP_TOOLS = 40;
export const RECENT_ROUNDS = 3;

// ---------------------------------------------------------------- trivial messages (port of Hermes' TRIVIAL_PROMPT_RE idea)
const TRIVIAL_PHRASES = [
  "yes", "yep", "yeah", "yup", "yea", "no", "nope", "nah", "ok", "okay", "k", "kk", "thanks", "thank you", "thx", "ty", "cheers",
  "cool", "nice", "great", "perfect", "awesome", "got it", "sure", "fine", "alright", "right", "hi", "hello", "hey", "yo", "sup", "hiya", "howdy",
  "good morning", "good afternoon", "good evening", "good night", "gm", "gn", "how are you", "how are you doing", "how are you today", "how r u",
  "how's it going", "how is it going", "what's up", "whats up", "continue", "go on", "go ahead", "keep going", "proceed", "do it", "go", "send it",
  "ship it", "sounds good", "lgtm", "looks good", "yes please", "please do", "stop", "status", "ping", "test", "testing", "again", "next", "done", "bye", "goodbye",
  "see you", "later", "welcome", "np", "no problem", "you too", "same", "agreed", "correct", "exactly", "i see", "understood", "makes sense",
  "dae", "daebot", "there", "friend", "buddy", "please", "so much", "a lot", "very much", "and you", "you", "and", "good", "well", "pika", "today", "tonight", "everyone", "all", "doing", "going",
];
const TRIVIAL_RE = new RegExp(`(?<![a-z0-9'])(?:${[...TRIVIAL_PHRASES].sort((a, b) => b.length - a.length).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![a-z0-9])`, "g");

/** A greeting, an acknowledgement or a bare "go": nothing in MIND, no skill and no extra tool can help with it. */
export function isTrivialMessage(message: string): boolean {
  const m = String(message ?? "").toLowerCase().replace(/[’`]/g, "'").trim();
  if (!m) return true;
  if (m.length > 90 || /\[photo /.test(m)) return false;
  const rest = m.replace(TRIVIAL_RE, " ").replace(/[^a-z0-9]+/g, " ").trim();
  return rest === "";
}

/** A turn started by a timer, a heartbeat, a check-in or another agent: never gets per-turn recall or pruning. */
export function isAutomatedMessage(message: string): boolean {
  return /^\s*\[(?:Routine|Heartbeat|Check-in|Check in|Cron|Scheduled|From bot|Bot request)/i.test(String(message ?? ""));
}

// ---------------------------------------------------------------- groups
export type Group =
  | "bot" | "board" | "decision" | "photos" | "sessions" | "astra" | "computer" | "work" | "voice" | "mail" | "connect"
  | "people" | "mind" | "env" | "docs" | "build";

export const GROUP_TRIGGERS: Record<Group, RegExp> = {
  // build: a change to software, not a lookup. Narrower than "work" (which fires on "find" or "file"): the Build protocol skill loads only here.
  build: /\b(?:build|builds|building|implement\w*|refactor\w*|feature|features|bug ?fix\w*|fix(?:es|ed|ing)? (?:the |a |this |that )?(?:bug|issue|error|test|build|crash|failure)|failing tests?|pull request|prs?\b|merge|ship (?:it|this|the)|deploy\w*|migration|migrate|endpoint|api|schema|rewrite|write (?:a |the |some )?(?:code|function|module|script|test|tests)|add (?:a |the |an )?(?:tool|test|tests|route|endpoint|field|column|flag|option|command)|code ?review|review (?:the |this |my )?(?:code|diff|pr|change|changes|branch)|worktree|typecheck|lint|unit tests?|regression)\b/i,
  bot: /\b(?:bots?|daebots?|workforce|work ?force|teams?|org ?chart|hire[ds]?|hiring|staff(?:ed|ing)?|departments?|agents?|employees?|sales ?reps?|assistants?|routines?|schedul\w*|heartbeats?|cron|persona|personas|dae ?bot\.md|every (?:day|morning|evening|night|hour|week|weekday|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:daily|weekly|hourly|monthly|nightly))\b/i,
  board: /\b(?:tasks?|task ?board|board|to-?dos?|checklists?|kanon|projects?|priorit\w+|what'?s next|backlog|punch list|life board|outcome|on my plate|my day|agenda|catch me up|brief(?:ing)?|what needs me|needs my attention|overdue|deadlines?|due (?:today|tomorrow|this week)|what (?:do|should) i (?:have|do|work on|focus on)|plan (?:my|the) (?:day|week))\b/i,
  decision: /\b(?:decide|decision|decisions|options?|should (?:we|i)|recommend\w*|pros and cons|trade-?offs?|which (?:one|option|should)|choose|ooc|emr|worth it)\b/i,
  photos: /\[photo |\b(?:photos?|pictures?|images?|screenshots?|jpe?g|png|logo|attached|attachment|diagram|illustration|videos?|clips?|animat\w*|footage|b-?roll|commercial|draw|drawing|poster|thumbnail|mockup|veo|seedance|kling|hailuo|nano banana|seedream|gpt image|grok imagine|wan 3|storyboard|brand kit|ugc|turntable|talking avatar|lookbooks?|packshots?|headshots?|photo ?shoots?|product (?:shots?|photos?|shoot)|editorial|fashion (?:film|shoot)|keyframes?|ad creatives?|(?:ad|brand|product|fashion) campaigns?|character sheet|consistent (?:character|model|face)|(?:content|media|creative|ad|video|image|photo|production) (?:workflows?|pipelines?)|(?:run|use|save|saved|my) [\w -]{0,30}workflows?)\b/i,
  sessions: /\b(?:sessions?|grok|conversations?|chat history|threads?|mind sync|claude code|agent sessions?|inbox)\b/i,
  astra: /\b(?:astra|portfolio|projects? board|astra board)\b/i,
  computer: /\b(?:open|click\w*|screen|window|windows|safari|chrome|firefox|edge|browser|desktop|mouse|keyboard|screenshots?|launch\w*|finder|terminal|powershell|cmd|command prompt|type into|scroll|app|notepad|installer)\b/i,
  work: /(?:^|\s)\/loop\b|\b(?:loops?|rubric|9\/10|delegate|helpers?|sub-?agents?|in parallel|code ?map|codebase|depends? on|dependen\w+|impact|refactor\w*|architecture|search|look ?up|google|find|research|url|https?:\/\/|www\.|website|web ?page|link|fetch|browse|news|weather|price|file|files|folder|script|code|repo|repository|git|github|commit|branch|pr|pull request|test|tests|build|run|install|convert|bash|shell|command|deploy|fix|bug|implement|edit|write|read|download|csv|json|pdf|docx|xlsx)\b/i,
  voice: /\b(?:voice|speak|talk to me|call me|phone|audio|say it)\b/i,
  mail: /\b(?:e-?mails?|mail|inbox|gmail|outlook|send|sends|sending|reply|replies|respond to|forward|draft|drafts|letter|cc|bcc|resend|smtp|calendar|meetings?|events?|appointments?|invites?|contacts?|apple|schedule|availability|free time|reminders?|on my plate|my day|agenda|catch me up|brief(?:ing)?|plan (?:my|the) (?:day|week)|tomorrow)\b/i,
  connect: /\b(?:connect\w*|connectors?|integrat\w+|mcp|app store|authori[sz]e|sign ?in|re-?sign|install\w*|github|dropbox|n8n|slack|linear|render|vercel|stripe|supabase|cloudflare|notion|jira|asana|google|microsoft|drive|onedrive|sharepoint|apps?)\b/i,
  people: /\b(?:contacts?|persons?|people|who is|crm|leads?|clients?|pipeline|customers?|prospects?|jessica|follow-?ups?)\b/i,
  mind: /\b(?:knowledge ?graph|kg|charter|taxonomy|bootstrap|organi[sz]e|mind|folders?|documents?|docs?|notes?|profile|tenants?|feed|share|sense|mood|social|remember|memory|memories|knowledge|context|insights?|history|what do you know)\b/i,
  env: /\b(?:render|env(?:ironment)? ?vars?|environment variables?|deploys?|deployment|service)\b/i,
  docs: /\b(?:docs?|documents?|notes?|drafts?|saves?|saved|files?|folders?|dropbox|drive|write|writeup|memo|report)\b/i,
};

/** Tool -> group. A tool in no group is core: always offered. */
const TOOL_GROUP: Record<string, Group> = {
  bot_manage: "bot",
  task_board: "board", mind_life: "board", mind_life_write: "board", mind_tasks: "board", mind_tasks_write: "board", mind_todos: "board", mind_todos_write: "board",
  mind_checklists: "board", mind_checklists_write: "board",
  task_decision: "decision", decide: "decision", mind_decision_record: "decision",
  view_photo: "photos", image_generate: "photos", video_generate: "photos", media_workflow: "photos",
  mind_sessions: "sessions", list_sessions: "sessions", read_session: "sessions", post_to_session: "sessions", search_chats: "sessions",
  astra_board: "astra",
  computer: "computer", screen: "computer", app: "computer", terminal: "computer",
  start_voice_agent: "voice",
  mind_mail: "mail", mind_calendar: "mail", mind_contacts: "mail", mind_apps: "mail", apple_calendar: "mail", send_email: "mail",
  mcp_connect: "connect",
  mind_crm: "people", mind_crm_write: "people",
  mind_context: "mind", mind_sense: "mind", mind_profile: "mind", mind_tenants: "mind", mind_folders: "mind", mind_folders_read: "mind", mind_social: "mind", mind_feed_post: "mind", mind_agents: "mind", mind_kg: "mind",
  render_env_set: "env",
  code_map: "work", delegate: "work", loop: "work",
};

/** Always sent, whatever the message says. decide + mind_decision_record ride with bot_talk: the "No blind jobs" gate refuses a
 *  bot_talk request:true without a decision_receipt filed this turn, and a bot asked to act needs both to answer. Leaving them in the
 *  "decision" group dead-ended any delegation not phrased with "decide" (2026-12-02: "brief Wren, Juno... with bot_talk" was refused). */
export const CORE_TOOLS = new Set([
  "mind_query", "mind_remember", "web_search", "web_fetch", "read_file", "write_file", "edit_file", "glob", "grep", "bash", "process", "bot_talk", "bot_self", "advisor",
  "decide", "mind_decision_record", "skill_load",
]);

export function groupOfTool(name: string): Group | undefined { return TOOL_GROUP[name]; }

/** A short message that refers back to the previous reply instead of naming its own subject. */
export function followUp(message: string): boolean {
  const m = String(message ?? "").trim();
  return !!m && m.length <= 160 && (isTrivialMessage(m) || /\b(?:it|that|this|them|those|these|the (?:draft|letter|email|message|reply|one))\b/i.test(m));
}

export function groupsForMessage(message: string): Set<Group> {
  const out = new Set<Group>();
  const m = String(message ?? "");
  if (!m.trim()) return out;
  for (const g of Object.keys(GROUP_TRIGGERS) as Group[]) if (GROUP_TRIGGERS[g].test(m)) out.add(g);
  // A tool named outright in the message brings its group (and the tool itself, see selectTools).
  for (const [tool, g] of Object.entries(TOOL_GROUP)) if (m.includes(tool)) out.add(g);
  return out;
}

export interface TurnFocus {
  /** Groups whose skill text and tools are in play for this turn. */
  groups: ReadonlySet<Group>;
  /** Names of the tools offered this round. */
  toolNames: ReadonlySet<string>;
  /** Names of the file skills (skills/<name>/SKILL.md) whose full text is in play this turn; the rest get one index line. */
  skills: ReadonlySet<string>;
  /** Changes whenever the prompt or tool list would change (the loop rebuilds the system prompt on a change). */
  key: string;
}

/** What computeFocus needs to know about a file skill (src/skills). Kept here so skills can be matched without importing the loader. */
export interface SkillRef {
  name: string;
  /** The focus group that loads it (a built-in Group or the skill's own name). */
  group: string;
  /** Extra trigger on the message text, from the skill's frontmatter. */
  triggers?: RegExp;
  /** A tool the model used in the last rounds that brings the skill along. */
  tools: readonly string[];
  /** The skill is offered only when the session has at least one of these tools (empty = always). */
  needs: readonly string[];
  /** "canvas": the result is shown on the Workspace canvas (skills/deliver.ts). */
  output?: "canvas";
}

/** Which file skills are in play: group in focus, own trigger on the message, a recently used tool of the skill, or the skill named outright; never one whose `needs` the session lacks. */
export function activeSkills(skills: readonly SkillRef[], o: { message: string; groups: ReadonlySet<string>; recent: ReadonlySet<string>; toolNames: ReadonlySet<string> }): Set<string> {
  const out = new Set<string>();
  const lower = String(o.message ?? "").toLowerCase();
  for (const s of skills) {
    if (s.needs.length && !s.needs.some((n) => o.toolNames.has(n))) continue;
    const named = lower.includes(s.name.toLowerCase());
    const byTool = s.tools.some((t) => o.recent.has(t));
    if (named || byTool || o.groups.has(s.group) || (s.triggers?.test(o.message) ?? false)) out.add(s.name);
  }
  return out;
}

/**
 * The skills the USER asked for this turn: named, matched by trigger, or in a group the message's own words open (a short follow-up such
 * as "yes, do it" also counts the previous reply's words). Unlike activeSkills in computeFocus, a tool the model happened to use does not
 * count: every deliverable skill lists mind_query, so after any MIND lookup all of them were "in play", and the canvas rule
 * (skills/deliver.ts canvasDue) moved every long answer out of the chat (live on daebot.live Dec 15 2026: the first-run answer).
 */
export function askedSkills(skills: readonly SkillRef[] = [], message: string, context = "", toolNames: ReadonlySet<string> = new Set()): Set<string> {
  const none = new Set<string>();
  const out = activeSkills(skills, { message, groups: groupsForMessage(message), recent: none, toolNames });
  if (context && followUp(message)) for (const n of activeSkills(skills, { message: context, groups: groupsForMessage(context), recent: none, toolNames })) out.add(n);
  return out;
}

function mcpServerOf(t: Tool): string | undefined {
  if (t.mcp?.server) return t.mcp.server;
  const m = /^([a-z0-9][a-z0-9-]{0,30})__/.exec(t.spec.name);
  return m?.[1];
}

/**
 * Decide the tool list and the skill groups for one round.
 *  - core tools always; grouped tools when the message matches the group or the model used a tool of the group in the last RECENT_ROUNDS rounds;
 *  - a tool the model is mid-use of is never removed;
 *  - in a bot thread, `job` (the bot's own instructions) keeps the tools and the connected servers it names in play on every turn: a payroll
 *    bot whose instructions say "gusto" has gusto__ tools for "when is payday?" too;
 *  - mind_apps ("what is connected") comes with the connect group as well as with mail;
 *  - MCP connector tools (<server>__<tool>) only for a server the message names or the model just used, or tools whose name/description match the message; capped at MAX_MCP_TOOLS, ranked by match.
 */
export function computeFocus(all: readonly Tool[], message: string, recentRounds: readonly (readonly string[])[], skills: readonly SkillRef[] = [], context = "", job = ""): TurnFocus {
  const recent = new Set(recentRounds.slice(-RECENT_ROUNDS).flat());
  const groups = groupsForMessage(message);
  // A short follow-up ("send it", "yes do that", "go ahead") acts on the previous reply: its groups count too. Dec 13 2026: "okay I like
  // it - send it" after a drafted letter got no mail tools, so the model drove a signed-out browser instead of mind_mail.
  if (context && followUp(message)) for (const g of groupsForMessage(context)) groups.add(g);
  for (const n of recent) { const g = groupOfTool(n); if (g) groups.add(g); }
  const lower = String(message ?? "").toLowerCase();
  const jobLower = String(job ?? "").toLowerCase();
  const q = tokenSet(message);
  const names = new Set<string>();
  const mcp: { t: Tool; score: number }[] = [];
  for (const t of all) {
    const n = t.spec.name;
    const server = mcpServerOf(t);
    if (server) {
      const word = new RegExp(`(?<![a-z0-9])${server.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`);
      const named = word.test(lower) || lower.includes(n.toLowerCase());
      const inJob = !!jobLower && word.test(jobLower);
      const used = recent.has(n);
      const d = tokenSet(`${n.replace(/__/g, " ")} ${t.spec.description ?? ""}`);
      let overlap = 0;
      for (const x of q) if (d.has(x)) overlap++;
      if (used || named || inJob || overlap >= 3) mcp.push({ t, score: (used ? 1000 : 0) + (named ? 100 : 0) + (inJob ? 50 : 0) + overlap });
      continue;
    }
    const g = groupOfTool(n);
    if (!g || CORE_TOOLS.has(n) || groups.has(g) || recent.has(n) || lower.includes(n) || (!!jobLower && jobLower.includes(n)) || (n === "mind_apps" && groups.has("connect"))) names.add(n);
  }
  mcp.sort((a, b) => b.score - a.score);
  for (const { t } of mcp.slice(0, MAX_MCP_TOOLS)) names.add(t.spec.name);
  // MCP use or naming a connected app brings the connector skill text.
  if (mcp.length) groups.add("connect");
  const on = activeSkills(skills, { message, groups, recent, toolNames: names });
  const key = `${[...groups].sort().join(",")}|${names.size}|${[...names].filter((n) => n.includes("__")).length}|${[...on].sort().join(",")}`;
  return { groups, toolNames: names, skills: on, key };
}

// ---------------------------------------------------------------- per-turn "Relevant from MIND" block
export const RELEVANT_LABEL = "Relevant from MIND for this message (use only if it applies; ignore it if it does not)";

const GENERIC_ANSWER = /(?:i (?:don'?t|do not|could ?n'?t|cannot|can'?t) (?:have|find)|no (?:relevant|matching|related|results?|information|data)|not found|nothing (?:relevant|found)|no (?:documents?|entries|records) (?:found|match)|unable to (?:find|locate)|does not (?:contain|include) (?:any )?information|insufficient information)/i;

/** Splits retrieved text into candidate items (paragraph / chunk separators). */
function chunksOf(text: string): string[] {
  return String(text ?? "")
    .split(/\n\s*\n+|\n-{3,}\n|\n(?=#{1,3} )|\n(?=\[\d+\])/)
    .map((c) => c.trim())
    .filter((c) => c.length > 20);
}

/**
 * The block of MIND text that really bears on this message, or undefined. A truthy answer is not a relevant one:
 * empty and generic ("I don't have information") answers inject nothing, and each item must share at least two meaningful
 * terms with the message. At most 3 items, 3,000 chars.
 */
export function selectRelevant(message: string, text: string): string | undefined {
  const q = tokenSet(message);
  if (q.size < 2) return undefined;
  const scored: { c: string; n: number }[] = [];
  for (const c of chunksOf(text)) {
    if (GENERIC_ANSWER.test(c) && c.length < 400) continue;
    const d = tokenSet(c);
    let n = 0;
    for (const x of q) if (d.has(x)) n++;
    if (n >= 2) scored.push({ c, n });
  }
  if (!scored.length) return undefined;
  scored.sort((a, b) => b.n - a.n);
  const lines: string[] = [];
  let used = RELEVANT_LABEL.length + 4;
  for (const { c } of scored.slice(0, RELEVANT_MAX_ITEMS)) {
    const line = "- " + clip(c.replace(/\s+/g, " "), 900);
    if (used + line.length + 1 > RELEVANT_BLOCK_MAX_CHARS) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.length ? `${RELEVANT_LABEL}:\n${lines.join("\n")}` : undefined;
}

/** One mind_query for this message (retrieve only), filtered by selectRelevant. Fails open to undefined; bounded by timeoutMs. */
export async function relevantFromMind(client: MindClient, message: string, timeoutMs = 3_000): Promise<string | undefined> {
  if (isTrivialMessage(message) || isAutomatedMessage(message) || tokenSet(message).size < 2) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const text = await Promise.race([
      client.query(clip(String(message).replace(/\s+/g, " ").trim(), 400), { mode: "hybrid", maxContextTokens: 1500 }),
      new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), timeoutMs); }),
    ]);
    if (!text) return undefined;
    // Screen the retrieved text, then select. A clean answer uses the original text so the block stays byte-identical apart from the header.
    const screened = screenUntrustedText(text);
    const source = screened.withheld ? screened.text : text;
    const block = selectRelevant(message, source);
    if (!block && !screened.withheld) return undefined;
    if (!screened.withheld) return `${MIND_RECALL_HEADER}\n${block}`;
    return `${MIND_RECALL_HEADER}\n${withScreenNotice({ text: block ?? "", withheld: screened.withheld })}`;
  } catch { return undefined; }
  finally { if (timer) clearTimeout(timer); }
}

// ---------------------------------------------------------------- boot cap
/** Caps the always-on boot block (soul + rules) to a digest: each section gets a share, so a long rulebook cannot crowd out the soul. */
export function capBoot(context: string, max = BOOT_BLOCK_MAX_CHARS): { text: string; chars: number; truncated: boolean } {
  const chars = context.length;
  if (chars <= max) return { text: context, chars, truncated: false };
  const secs = context.split(/\n\n(?=## )/);
  const share = secs.length > 1 ? Math.floor((max - 120) / secs.length) : max - 120;
  const cutOne = (t: string, n: number) => {
    if (t.length <= n) return t;
    const c = t.slice(0, n);
    const at = Math.max(c.lastIndexOf("\n"), Math.floor(n * 0.8));
    return `${c.slice(0, at).trimEnd()}\n[...digest: ${t.length - at} more chars; mind_query for the rest]`;
  };
  // Short sections keep their room; the long ones split what is left.
  const short = secs.filter((t) => t.length <= share).reduce((n, t) => n + t.length, 0);
  const longN = secs.filter((t) => t.length > share).length || 1;
  const longShare = Math.floor((max - 120 - short) / longN);
  const text = secs.map((t) => cutOne(t, t.length <= share ? t.length : longShare)).join("\n\n");
  return { text, chars, truncated: true };
}
