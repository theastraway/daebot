// Owner batch (autopilot v8, Dec 12 2026): ONE daily approval batch for a person who owns several company autopilots.
//
// Before v8 every company kept its own digest (daebot.live/autopilot/digest, signed in AS that company). Anthony owns 8 companies, so 56
// open decisions sat in 8 separate company MINDs he never opened, and nothing shipped (audit e7c90bb5, Dec 11: 0 owner-approved outward
// actions in 13 days). The batch puts them where he already works: one to-do in HIS OWN MIND each morning, one `decide` comment per
// decision (Approve / Reject), grouped by company and deduplicated across companies. An unresolved decide comment puts the to-do in LIFE
// "Needs you". When he answers a comment, the next tick records the decision on every company approval it covers, exactly like the
// company's own one-tap Approve (POST /autopilot/approvals/<id>): the next cycle hands an approved step back to the bot that asked.
// Approving never sends, posts, buys or signs anything by itself; outward steps still need the owner's final "send it".
//
// Who gets a batch is deployment config, not an API: AUTOPILOT_OWNER_BATCH (gateway env) =
//   {"<inbox MIND username>": {"groups": ["<owner group>", ...], "projectId": "<project in the inbox's MIND>", "hour": 9, "max": 25}}
// Only companies whose autopilot is in one of those owner groups (PUT /autopilot/config {ownerGroup}) are read. The inbox account must
// have signed in to this deployment once (its MIND key is what writes the batch).
//
// State: DATA_DIR/autopilot/_owner-batch.json (0600, atomic rename), per inbox: today's batch to-do and which decision comment covers
// which company approvals, and whether it was applied.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PACKET_MAX, sameAction } from "./decisions.ts";
import type { DigestEntry } from "./decisions.ts";
import { gate, PER_COMPANY_MAX } from "./gate.ts";

export interface BatchInbox { groups: string[]; projectId: string; hour: number; max: number }
export type BatchConfig = Record<string, BatchInbox>;

/** Waiting decisions noted on their boards per batch (bounded MIND writes; the rest are noted on a later day). */
export const DEFER_MAX = 80;
/**
 * Dec 12 2026 (to-do 6ab1b430): decisions sent back per batch. Splitting the theme packets put ~1,000 old steps in front of the gate at
 * once (dry run on the Dec 12 boards: 358 would bounce); the rest stay open and are gated in the next batches, so the boards and MIND
 * take a bounded load. Only the first REWORK_PER_COMPANY of a company's rejects get a "Fix and re-queue" work item; the others are
 * closed with the reason only (an old ask nobody acted on is not worth a bot's turn).
 */
export const BOUNCE_MAX = 60;
export const REWORK_PER_COMPANY = 3;
const NAME_RE = /^[a-z0-9][a-z0-9._+-]{0,63}$/i;
const ID_RE = /^[0-9a-f-]{8,64}$/i;

/** Parses AUTOPILOT_OWNER_BATCH. Anything malformed is dropped, never thrown: a bad env must not stop the gateway. */
export function batchConfig(raw: string | undefined): BatchConfig {
  if (!raw || !raw.trim()) return {};
  let j: unknown;
  try { j = JSON.parse(raw); } catch { return {}; }
  if (!j || typeof j !== "object" || Array.isArray(j)) return {};
  const out: BatchConfig = {};
  for (const [name, v] of Object.entries(j as Record<string, unknown>)) {
    if (!NAME_RE.test(name) || !v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    const groups = (Array.isArray(o.groups) ? o.groups : []).filter((g): g is string => typeof g === "string" && /^[a-z0-9][a-z0-9._-]{0,39}$/.test(g));
    const projectId = typeof o.projectId === "string" && ID_RE.test(o.projectId) ? o.projectId : "";
    if (!groups.length || !projectId) continue;
    const hour = typeof o.hour === "number" && o.hour >= 0 && o.hour <= 23 ? Math.floor(o.hour) : 9;
    const max = typeof o.max === "number" && o.max >= 1 && o.max <= 60 ? Math.floor(o.max) : 25;
    out[name.toLowerCase()] = { groups, projectId, hour, max };
  }
  return out;
}

/** The local calendar day (YYYY-MM-DD) and hour in a time zone. */
export function localClock(now: number, tz: string): { day: string; hour: number; label: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" })
    .formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  const label = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" }).format(new Date(now));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, label };
}

/** One company's open decisions as the batch reads them (the live digest plus each approval's draft). */
export interface CompanyDecisions {
  owner: string;
  company: string;
  entries: DigestEntry[];
  children: Record<string, { action: string; to?: string }[]>;
  drafts: Record<string, { to?: string; draft?: string }>;
  setup: DigestEntry[];
}
export interface BatchMember { owner: string; company: string; todoId: string }
export interface BatchDecision { key: string; company: string; title: string; body: string; members: BatchMember[]; score: number }
/** A decision the quality gate sent back to its team instead of the owner (gate.ts): why, and the decision it was merged into. */
export interface Bounced extends BatchMember {
  title: string; reason: string; rule: string; mergedInto?: string;
  /** Dec 12 2026: false = close it with the reason only, no "Fix and re-queue" work item (beyond REWORK_PER_COMPANY in one batch). */
  rework?: boolean;
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

/** "ZetaAI" -> "Zeta AI", "PineAndOak" -> "Pine & Oak": a readable company label from a MIND username. */
export function companyLabel(username: string): string {
  return username.replace(/And(?=[A-Z])/g, " & ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\s+/g, " ").trim();
}

/** The text of one decision comment: company, the ask, what it carries, the draft, the recommendation. */
function decisionBody(c: CompanyDecisions, e: DigestEntry, also: string[]): string {
  const kids = c.children[e.id] ?? [];
  const d = c.drafts[e.id];
  const lines = [`**[${companyLabel(c.company)}${also.length ? ` + ${also.map(companyLabel).join(", ")}` : ""}] ${oneLine(e.title)}**`];
  if (kids.length) {
    lines.push(`${kids.length} step${kids.length === 1 ? "" : "s"}:`);
    // Dec 12 2026: a packet that reaches the owner is one action on at most PACKET_MAX items (gate.ts rule 7), and every item is listed.
    for (const [n, k] of kids.slice(0, PACKET_MAX).entries()) lines.push(`${n + 1}. ${clip(oneLine(k.action), 160)}${k.to ? ` (to: ${clip(oneLine(k.to), 60)})` : ""}`);
  } else {
    if (d?.to) lines.push(`To: ${clip(oneLine(d.to), 120)}`);
    if (d?.draft) lines.push(`Draft: ${clip(d.draft.trim(), 600)}`);
  }
  lines.push(`Recommended: **${e.recommend.pick}**. ${clip(oneLine(e.recommend.why ?? ""), 240)}`);
  lines.push(`Approve hands it back to the team that asked; nothing is sent, posted, bought or signed until your final "send it". Company to-do ${e.id.slice(0, 8)}.`);
  return lines.join("\n");
}

/**
 * Today's batch: every company's open decisions, best first, deduplicated across companies (the same ask at two companies of one
 * owner becomes one decision that covers both), capped at `max`. Setup asks (sign-ins only the owner can do) are listed in the
 * description, not as decisions: there is nothing to approve, only an account to connect.
 */
export function buildBatch(cos: CompanyDecisions[], o: { max: number; label: string; perCompany?: number }): { title: string; description: string; decisions: BatchDecision[]; dropped: number; bounced: Bounced[]; deferred: Bounced[]; held: Bounced[] } {
  const ranked = cos.flatMap((c) => c.entries.map((e) => ({ c, e }))).sort((a, b) => b.e.score - a.e.score || b.e.ageHours - a.e.ageHours);
  // Dec 12 2026: the decision-quality gate (gate.ts). Placeholders, no recipient, nothing concrete, ids that are not MIND ids and
  // repeats of one KPI go back to the team that asked; at most 5 per company reach the owner.
  const g = gate(ranked.map((x) => ({ company: x.c.company, ref: x, input: { entry: x.e, to: x.c.drafts[x.e.id]?.to, draft: x.c.drafts[x.e.id]?.draft, steps: x.c.children[x.e.id] ?? [] } })), { perCompany: o.perCompany ?? PER_COMPANY_MAX });
  const member = (x: { c: CompanyDecisions; e: DigestEntry }): BatchMember => ({ owner: x.c.owner, company: x.c.company, todoId: x.e.id });
  const bounced: Bounced[] = [
    ...g.rejected.map((r) => ({ ...member(r.item.ref), title: oneLine(r.item.ref.e.title), reason: r.reason, rule: r.rule })),
    ...g.merged.map((m) => ({ ...member(m.item.ref), title: oneLine(m.item.ref.e.title), rule: "duplicate", mergedInto: m.into.ref.e.id,
      reason: `a near-duplicate of "${clip(oneLine(m.into.ref.e.title), 100)}" (same KPI); merged into to-do ${m.into.ref.e.id.slice(0, 8)}, which goes to the owner` })),
  ];
  // Dec 12 2026 (to-do 6ab1b430): over the 5-per-company cap, and mixed packets the next cycle splits. Neither is closed: they stay on
  // the company's board, each with the reason (BatchDeps.defer), and compete again in the next batch.
  const deferred: Bounced[] = g.waiting.map((w) => ({ ...member(w.ref), title: oneLine(w.ref.e.title), rule: "cap",
    reason: `not in the ${o.label} owner batch: ${companyLabel(w.company)} already has ${o.perCompany ?? PER_COMPANY_MAX} higher-ranked decisions in it (max ${o.perCompany ?? PER_COMPANY_MAX} per company). It stays open on this board and competes again in the next batch; the team can also drop or merge it` }));
  const held: Bounced[] = g.held.map((h) => ({ ...member(h.item.ref), title: oneLine(h.item.ref.e.title), rule: "packet", reason: `held from the ${o.label} owner batch: ${h.reason}` }));
  const reworks = new Map<string, number>();
  for (const x of bounced) {
    if (x.mergedInto) continue;
    const n = reworks.get(x.company) ?? 0;
    x.rework = n < REWORK_PER_COMPANY;
    reworks.set(x.company, n + 1);
  }
  const flat = g.kept.map((k) => k.ref);
  const groups: { lead: { c: CompanyDecisions; e: DigestEntry }; more: { c: CompanyDecisions; e: DigestEntry }[] }[] = [];
  for (const x of flat) {
    const kids = (x.c.children[x.e.id] ?? []).length;
    // A merged packet (several steps) is only the same decision as another packet with the same title AND the same step count.
    const hit = groups.find((g) => sameAction(g.lead.e.title, x.e.title) && (g.lead.c.children[g.lead.e.id] ?? []).length === kids);
    if (hit) hit.more.push(x); else groups.push({ lead: x, more: [] });
  }
  const kept = groups.slice(0, o.max);
  const decisions: BatchDecision[] = kept.map((g) => {
    const also = [...new Set(g.more.map((m) => m.c.company).filter((n) => n !== g.lead.c.company))];
    return {
      key: `${g.lead.c.owner}:${g.lead.e.id}`,
      company: g.lead.c.company,
      title: oneLine(g.lead.e.title),
      body: decisionBody(g.lead.c, g.lead.e, also),
      members: [g.lead, ...g.more].map((m) => ({ owner: m.c.owner, company: m.c.company, todoId: m.e.id })),
      score: g.lead.e.score,
    };
  });
  // Grouped by company for reading; the comments are posted in this same order.
  const order = [...new Set(decisions.map((x) => x.company))];
  decisions.sort((a, b) => order.indexOf(a.company) - order.indexOf(b.company) || b.score - a.score);
  const per = order.map((co) => `- **${companyLabel(co)}**: ${decisions.filter((x) => x.company === co).length}`);
  const setup = cos.flatMap((c) => c.setup.map((s) => `- ${companyLabel(c.company)}: ${clip(oneLine(s.title), 140)}`));
  const total = decisions.length;
  const dropped = groups.length - kept.length + g.waiting.length;
  const description = [
    `${total} owner decision${total === 1 ? "" : "s"} across ${order.length} compan${order.length === 1 ? "y" : "ies"}, one per comment below. Tap **Approve** or **Reject** on each; the autopilot records it on the company's board within 5 minutes and the next cycle acts on it.`,
    per.join("\n"),
    bounced.length ? `The quality gate sent ${bounced.length} more back to the teams that asked (${[...new Set(bounced.map((b) => b.rule))].join(", ")}): they never needed you as written. Each team's board has the reason.` : "",
    dropped > 0 ? `${dropped} lower-ranked decision${dropped === 1 ? "" : "s"} wait for a later batch (each company's full list: https://daebot.live/autopilot/digest signed in as that company).` : "",
    held.length ? `${held.length} bundled decision${held.length === 1 ? "" : "s"} with several different actions ${held.length === 1 ? "was" : "were"} held back: each company's next cycle splits ${held.length === 1 ? "it" : "them"} into one decision per step.` : "",
    setup.length ? `**Sign-ins only you can do** (no decision needed, connect when you can):\n${setup.slice(0, 20).join("\n")}` : "",
    "Rules unchanged: nothing posts publicly, emails an outsider or spends money until you give the final go on that step.",
  ].filter(Boolean).join("\n\n");
  return { title: `Autopilot approvals - ${o.label} - ${total} decision${total === 1 ? "" : "s"} across ${order.length} compan${order.length === 1 ? "y" : "ies"}`, description, decisions, dropped, bounced, deferred, held };
}

/** A thread comment as MIND returns it (only the fields the batch reads). */
export interface ThreadComment { id: string; kind?: string; body?: string; resolved?: boolean; resolution?: string | null; choice?: string | null; reply_to?: string | null }

/** The owner's answer to one decision comment: the resolution/choice on it, else a reply to it. Undefined while unanswered. */
export function answerOf(c: ThreadComment, all: ThreadComment[]): "approved" | "rejected" | undefined {
  const texts = [c.choice, c.resolution, ...all.filter((r) => r.reply_to === c.id).map((r) => r.body)].filter((t): t is string => typeof t === "string" && !!t.trim());
  if (!c.resolved && !all.some((r) => r.reply_to === c.id)) return undefined;
  for (const t of texts) {
    const s = t.trim().toLowerCase();
    if (/^(approve|approved|yes|go|ship it|send it)\b/.test(s)) return "approved";
    if (/^(reject|rejected|no|decline|skip)\b/.test(s)) return "rejected";
  }
  return undefined;
}

/** How much of the owner's reason is copied onto the company board. */
export const REASON_MAX = 600;

/**
 * Jan 2 2027 (to-do 38acaec4): the owner's WHY on an answered decision, for the company board. Before this the board only got
 * "Rejected by the owner. From the owner batch of <day>", so the teams could not tell "already done" from "never file a new LLC" and
 * re-asked the same thing under a new to-do the next day (Hook & Half LAUNCH=1, EarthMind's $200 LLC, Wick's counsel). The reason is a
 * reply to the decision (or its resolution) with the leading "Approve." / "Reject:" word removed; empty when the owner gave none.
 */
export function reasonOf(c: ThreadComment, all: ThreadComment[]): string {
  const texts = [...all.filter((r) => r.reply_to === c.id).map((r) => r.body), c.resolution].filter((t): t is string => typeof t === "string" && !!t.trim());
  for (const t of texts) {
    const why = t.trim().replace(/^(approve|approved|reject|rejected|yes|no|decline|skip|go|ship it|send it)\b[\s.:;,!-]*/i, "").trim();
    if (why) return why.length > REASON_MAX ? `${why.slice(0, REASON_MAX - 1)}…` : why;
  }
  return "";
}

/** The note recorded on each company approval the owner answered in a batch. A reject says not to re-ask it unchanged. */
export function decisionNote(day: string, inbox: string, ans: "approved" | "rejected", reason: string): string {
  const base = `From the owner batch of ${day} (${inbox}).`;
  if (!reason) return base;
  return `${base} Owner's reason: ${reason}${ans === "rejected" ? " Do not ask for this again unless the facts in this reason change." : ""}`;
}

// ------------------------------------------------------------------------------------------------ state
export interface BatchRecord {
  day: string;
  todoId: string;
  /** decision comment id -> the company approvals it covers, and what was applied. */
  decisions: Record<string, { key: string; members: BatchMember[]; applied?: "approved" | "rejected"; appliedAt?: number; errors?: number }>;
  completed?: boolean;
}
interface BatchFile { v: 1; inboxes: Record<string, BatchRecord> }

export class BatchStore {
  private file: string;
  private dir: string;
  private data: BatchFile = { v: 1, inboxes: {} };

  constructor(root: string) {
    this.dir = join(root, "autopilot");
    this.file = join(this.dir, "_owner-batch.json");
  }

  load(): BatchFile {
    try {
      const j = JSON.parse(readFileSync(this.file, "utf8"));
      if (j && j.v === 1 && j.inboxes && typeof j.inboxes === "object") this.data = j as BatchFile;
    } catch { /* first run */ }
    return this.data;
  }

  get(inbox: string): BatchRecord | undefined { return this.load().inboxes[inbox]; }

  set(inbox: string, rec: BatchRecord): void {
    this.load();
    this.data.inboxes[inbox] = rec;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(tmp, this.file);
    try { chmodSync(this.file, 0o600); } catch { /* best effort */ }
  }
}

// ------------------------------------------------------------------------------------------------ the tick
export interface BatchDeps {
  config: BatchConfig;
  store: BatchStore;
  tz: string;
  now: () => number;
  /** The owner id of a MIND username on this deployment (whether or not it has signed in). */
  ownerOf(username: string): string;
  /** Whether that owner can call MIND (it signed in here once, so its key is stored). */
  canCall(owner: string): boolean;
  /** Every company autopilot on this deployment: owner id, MIND username, owner group (if any). */
  companies(): { owner: string; company: string; group?: string }[];
  /** A company's open decisions (live digest + drafts). */
  decisions(owner: string, company: string, signal?: AbortSignal): Promise<CompanyDecisions>;
  /** One MIND tool call as an owner (the inbox's own key, or a company's). */
  mind(owner: string): (tool: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;
  /** Records the owner's decision on a company approval (same as POST /autopilot/approvals/<id>); false when it is no longer open. */
  record(owner: string, todoId: string, decision: "approved" | "rejected", note: string, signal?: AbortSignal): Promise<boolean>;
  /** Sends a decision the quality gate stopped back to its company's board with the reason (never to the owner). False when not open. */
  bounce?(b: Bounced, signal?: AbortSignal): Promise<boolean>;
  /** Dec 12 2026: notes on a decision left out of the batch (over the cap, or a mixed packet) why it waits. Never closes it. */
  defer?(b: Bounced, signal?: AbortSignal): Promise<boolean>;
  log?(line: string): void;
}

const idOf = (j: unknown): string => {
  const o = (j && typeof j === "object" ? j : {}) as Record<string, unknown>;
  const inner = (o.todo && typeof o.todo === "object" ? o.todo : o.comment && typeof o.comment === "object" ? o.comment : o) as Record<string, unknown>;
  return String(inner.todo_id ?? inner.comment_id ?? inner.id ?? "");
};
// A comment reply carries its parent todo_id too, so the comment id must be read first (v8.1: idOf returned the to-do id here).
const commentIdOf = (j: unknown): string => {
  const o = (j && typeof j === "object" ? j : {}) as Record<string, unknown>;
  const inner = (o.comment && typeof o.comment === "object" ? o.comment : o) as Record<string, unknown>;
  return String(inner.comment_id ?? inner.id ?? "");
};

/**
 * One pass for every configured inbox: apply answered decisions of the current batch, then (once a day, at or after the inbox's hour)
 * write the new batch. Idempotent and safe to call every few minutes: a batch is written once per local day, a decision applied once.
 */
export async function batchTick(d: BatchDeps, signal?: AbortSignal): Promise<{ inbox: string; applied: number; created?: string; error?: string }[]> {
  const out: { inbox: string; applied: number; created?: string; error?: string }[] = [];
  const clock = localClock(d.now(), d.tz);
  for (const [inbox, cfg] of Object.entries(d.config)) {
    const res: { inbox: string; applied: number; created?: string; error?: string } = { inbox, applied: 0 };
    out.push(res);
    const me = d.ownerOf(inbox);
    if (!d.canCall(me)) { res.error = "the inbox account has not signed in to this deployment"; continue; }
    const call = d.mind(me);
    try {
      let rec = d.store.get(inbox);
      // 1) Apply answered decisions of the current batch.
      if (rec && !rec.completed) {
        res.applied = await applyAnswers(d, inbox, rec, call, signal);
        rec = d.store.get(inbox);
      }
      // 2) Today's batch, once, at or after the hour.
      // A batch whose decision links were lost (none recorded, still open) is rewritten once; a written batch with no links is closed below.
      const lost = !!rec && !rec.completed && !!rec.todoId && !Object.keys(rec.decisions).length;
      if ((!rec || rec.day !== clock.day || lost) && clock.hour >= cfg.hour) {
        const cos = d.companies().filter((c) => c.group && cfg.groups.includes(c.group));
        const all: CompanyDecisions[] = [];
        for (const c of cos) {
          try { all.push(await d.decisions(c.owner, c.company, signal)); } catch (e) { d.log?.(`owner batch: ${c.company} digest failed: ${String((e as Error)?.message ?? e).slice(0, 160)}`); }
        }
        const b = buildBatch(all, { max: cfg.max, label: clock.label });
        // The gate's rejects go back to the teams first, so an item is never both posted to the owner and returned.
        if (d.bounce && b.bounced.length) {
          let n = 0;
          for (const x of b.bounced.slice(0, BOUNCE_MAX)) if (await d.bounce(x, signal).catch(() => false)) n++;
          d.log?.(`owner batch for ${inbox}: quality gate sent ${n}/${b.bounced.length} back to the teams (${b.bounced.slice(0, 30).map((x) => `${x.company}:${x.todoId.slice(0, 8)} ${x.rule}`).join(", ")}${b.bounced.length > 30 ? ", …" : ""})`);
        }
        if (d.defer && (b.deferred.length || b.held.length)) {
          let n = 0;
          for (const x of [...b.held, ...b.deferred].slice(0, DEFER_MAX)) if (await d.defer(x, signal).catch(() => false)) n++;
          d.log?.(`owner batch for ${inbox}: ${b.held.length} mixed packet(s) held, ${b.deferred.length} over the per-company cap; ${n} newly noted on their boards`);
        }
        // Yesterday's batch is superseded: its unanswered decisions are still open on the company boards and come back in today's.
        if (rec && !rec.completed && rec.todoId) {
          const why = lost ? "Replaced: this batch lost its links to the company decisions, so answers here would not reach the teams. Answer the new batch instead." : `Superseded by the ${clock.day} batch; unanswered decisions are carried into it.`;
          await call("todos", { action: "complete", todo_id: rec.todoId, notes: why }, signal).catch(() => undefined);
        }
        if (!b.decisions.length) {
          d.store.set(inbox, { day: clock.day, todoId: "", decisions: {}, completed: true });
          continue;
        }
        const created = await call("todos", {
          action: "create", project_id: cfg.projectId, title: b.title, description: b.description, priority: "high",
          spec: { owner: "Daebot autopilot owner batch - do not dispatch", dispatch: "none", autopilotBatch: { day: clock.day, decisions: b.decisions.length } },
        }, signal);
        const todoId = idOf(created);
        if (!todoId) throw new Error("MIND did not return the batch to-do id");
        const decisions: BatchRecord["decisions"] = {};
        // Saved before the comments, so a crash halfway never writes a second batch the same day.
        d.store.set(inbox, { day: clock.day, todoId, decisions });
        for (const x of b.decisions) {
          const c = await call("todos", { action: "decide", todo_id: todoId, body: x.body, options: ["Approve", "Reject"] }, signal).catch(() => undefined);
          const cid = commentIdOf(c);
          if (cid && cid !== todoId) { decisions[cid] = { key: x.key, members: x.members }; d.store.set(inbox, { day: clock.day, todoId, decisions }); }
        }
        if (!Object.keys(decisions).length) {
          // Not one decision could be linked: close the batch so the next tick does not write another one.
          d.store.set(inbox, { day: clock.day, todoId, decisions, completed: true });
          throw new Error(`no decision comment could be posted or linked on to-do ${todoId}`);
        }
        res.created = todoId;
        d.log?.(`owner batch for ${inbox}: to-do ${todoId}, ${Object.keys(decisions).length} decisions from ${all.length} companies`);
      }
    } catch (e) {
      res.error = String((e as Error)?.message ?? e).slice(0, 200);
      d.log?.(`owner batch for ${inbox} failed: ${res.error}`);
    }
  }
  return out;
}

/** Reads the batch to-do's thread and records every newly answered decision on the company approvals it covers. */
async function applyAnswers(d: BatchDeps, inbox: string, rec: BatchRecord, call: ReturnType<BatchDeps["mind"]>, signal?: AbortSignal): Promise<number> {
  if (!rec.todoId) return 0;
  const j = await call("todos", { action: "thread", todo_id: rec.todoId }, signal) as Record<string, unknown>;
  const comments = (Array.isArray(j?.comments) ? j.comments : []) as ThreadComment[];
  const byId = new Map(comments.map((c) => [String(c.id ?? (c as unknown as Record<string, unknown>).comment_id), c]));
  let applied = 0;
  for (const [cid, x] of Object.entries(rec.decisions)) {
    if (x.applied) continue;
    const c = byId.get(cid);
    if (!c) continue;
    const ans = answerOf({ ...c, id: cid }, comments);
    if (!ans) continue;
    let ok = 0;
    const note = decisionNote(rec.day, inbox, ans, reasonOf({ ...c, id: cid }, comments));
    for (const m of x.members) {
      const done = await d.record(m.owner, m.todoId, ans, note, signal).catch(() => false);
      if (done) ok++;
    }
    x.applied = ans;
    x.appliedAt = d.now();
    applied++;
    d.log?.(`owner batch ${inbox}: ${ans} -> ${x.members.map((m) => `${m.company}:${m.todoId.slice(0, 8)}`).join(", ")} (${ok} recorded)`);
  }
  const all = Object.values(rec.decisions);
  if (applied) {
    const left = all.filter((x) => !x.applied).length;
    if (!left) {
      rec.completed = true;
      await call("todos", { action: "complete", todo_id: rec.todoId, notes: `All ${all.length} decisions answered and recorded on the company boards.` }, signal).catch(() => undefined);
    }
    d.store.set(inbox, rec);
  }
  return applied;
}
