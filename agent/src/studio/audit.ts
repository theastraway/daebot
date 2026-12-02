// The Studio's outward-action audit trail: every outward action a bot (or the main Daebot) took or tried, in one list per account.
// A row is written as the turn runs (runtime.ts feeds each AgentEvent of a turn through an AuditTap), so the Audit room never has to
// scan session files: it reads this account's own append-only log, newest first, bounded and paginated.
//   - a tool call whose class is outward, irreversible or public (web_fetch with a query or body in a bot thread, a mail send, a connector
//     write, a post, a deploy...): allowed, approved by the owner on a permission card, or failed;
//   - a permission card and its answer (approved, denied, timed out), whatever the tool's class: the owner's decisions are the audit;
//   - a kernel block or hold on an outward call (the peer gate's blind-job block, a deny rule, the danger gate's "ask first").
// Nothing secret is kept: the target is a host name, a mail domain, a connector or a repo, never a URL with its path or query, never a
// message body or a command line. Every string is clipped to one line.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentEvent, Tool, ToolClass } from "../types.ts";
import { effectiveClass } from "../tool-class.ts";
import { describeCall, factsOf } from "../permissions/rules.ts";

export const AUDIT_CLASSES: readonly ToolClass[] = ["outward", "irreversible", "public"];
/** Rows kept per account (the file is compacted to this many when it reaches twice as many lines). */
export const MAX_AUDIT_ROWS = 5000;
export const PAGE_MAX = 100;
export const PAGE_DEFAULT = 50;

/** allowed: ran without asking. approved: the owner said yes on a card. blocked: a gate or a deny rule refused it. denied: the owner said no.
 *  expired: nobody answered the card. asked: it waits on the owner (typed "send it" or the task board). failed: it ran and errored. */
export type AuditOutcome = "allowed" | "approved" | "blocked" | "denied" | "expired" | "asked" | "failed";
export const OUTCOMES: readonly AuditOutcome[] = ["allowed", "approved", "blocked", "denied", "expired", "asked", "failed"];
/** The room's outcome filter: a group of outcomes. */
export const OUTCOME_GROUPS: Record<string, readonly AuditOutcome[]> = {
  allowed: ["allowed", "failed"],
  approved: ["approved"],
  blocked: ["blocked", "denied", "expired"],
  asked: ["asked"],
};

export interface AuditRow {
  id: string;
  at: number;
  /** The bot's id, or "main" for the main Daebot. */
  bot: string;
  /** The thread it happened in (the room links to it). */
  session: string;
  tool: string;
  cls: ToolClass;
  /** What it did, in plain words ("Send an email", "Open a web page"). */
  action: string;
  /** Where it went: a host, @domain, a connector or a repo. Never a full URL. */
  target?: string;
  outcome: AuditOutcome;
  /** Who decided: the owner on a card, a saved rule, a kernel gate. */
  by?: "owner" | "rule" | "gate";
  /** One line: the gate's reason or the rule that applied. */
  reason?: string;
}

// eslint-disable-next-line no-control-regex
const oneLine = (v: unknown, max: number): string => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const EMAIL_RE = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;
const URL_RE = /\b(?:https?|wss?):\/\/[^\s"'<>]+/gi;
const seg = (s: string): string => s.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80) || "_";

/** The host of a URL (lower case), never its path, query or credentials. undefined for anything that is not an http(s)/ws(s) URL. */
export function hostOnly(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  try {
    const u = new URL(raw.trim());
    if (!/^(https?|wss?):$/.test(u.protocol) || !u.hostname) return undefined;
    return u.hostname.toLowerCase().slice(0, 120);
  } catch { return undefined; }
}

/** A line with every URL cut to its host and every email address cut to its domain. */
export function scrub(text: unknown, max = 160): string {
  return oneLine(String(text ?? "").replace(URL_RE, (m) => hostOnly(m) ?? "a link").replace(EMAIL_RE, (_m, d: string) => `@${String(d).toLowerCase()}`), max);
}

/** What the call reached, safe to show: a host, @domain(s), a connector or an owner/repo. */
export function targetOf(tool: string, cls: ToolClass, args: Record<string, unknown>): string | undefined {
  let f: ReturnType<typeof factsOf> | undefined;
  try { f = factsOf(tool, cls, args, "/"); } catch { f = undefined; }
  if (f?.host) return f.host;
  for (const k of ["url", "href", "endpoint", "link", "webhook", "to_url"]) { const h = hostOnly(args[k]); if (h) return h; }
  const doms = [...new Set((f?.recipients ?? []).map((e) => `@${e.split("@")[1]}`))];
  if (doms.length) return oneLine(doms.length > 2 ? `${doms.slice(0, 2).join(", ")} +${doms.length - 2}` : doms.join(", "), 80);
  if (f?.connector) return oneLine(f.connector, 60);
  if (typeof args.repo === "string" && /^[\w.-]{1,60}\/[\w.-]{1,80}$/.test(args.repo)) return args.repo;
  return undefined;
}

/** The action in plain words, from the same description the permission card uses (emails and URLs scrubbed). */
export function actionOf(tool: string, cls: ToolClass, args: Record<string, unknown>): string {
  if (tool === "web_fetch") {
    const m = typeof args.method === "string" ? args.method.toUpperCase() : "GET";
    if (args.body !== undefined || m !== "GET") return `Send data to a website (${oneLine(m, 8)})`;
    return "Open a web page with a query";
  }
  try { return scrub(describeCall(factsOf(tool, cls, args, "/"), args).title, 120) || `Use ${tool}`; } catch { return `Use ${oneLine(tool, 60)}`; }
}

/** Feeds one turn's events and returns the audit rows they make. One tap per turn of one session. */
export class AuditTap {
  private o: { bot: string; session: string; classOf: (tool: string, args: Record<string, unknown>) => ToolClass | undefined; now?: () => number; id?: () => string };
  /** Running outward calls by receipt id. */
  private running = new Map<string, AuditRow>();
  /** Permission cards waiting, by card id. */
  private cards = new Map<string, { tool: string; cls: ToolClass; args: Record<string, unknown> }>();
  /** The owner approved a card for this tool: its next start is "approved". */
  private approved = new Map<string, "owner" | "rule">();
  private seq = 0;
  constructor(o: AuditTap["o"]) { this.o = o; }
  private now(): number { return this.o.now ? this.o.now() : Date.now(); }
  private row(tool: string, cls: ToolClass, args: Record<string, unknown>, outcome: AuditOutcome, extra: Partial<AuditRow> = {}): AuditRow {
    const target = targetOf(tool, cls, args);
    return { id: this.o.id ? this.o.id() : `a${this.now().toString(36)}${(++this.seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: this.now(), bot: this.o.bot, session: this.o.session, tool: oneLine(tool, 80), cls, action: actionOf(tool, cls, args), ...(target ? { target } : {}), outcome, ...extra };
  }
  feed(ev: AgentEvent): AuditRow[] {
    switch (ev.type) {
      case "permission": {
        this.cards.set(ev.id, { tool: ev.tool, cls: ev.cls, args: ev.args ?? {} });
        return [];
      }
      case "permissionResolved": {
        const c = this.cards.get(ev.id);
        if (!c) return [];
        this.cards.delete(ev.id);
        const by = ev.by === "rule" ? "rule" : "owner";
        if (ev.outcome === "allowed") { this.approved.set(c.tool, by); return []; }
        return [this.row(c.tool, c.cls, c.args, ev.outcome === "expired" ? "expired" : "denied", { by, ...(ev.remembered ? { reason: scrub(`and set a rule: never ${ev.remembered}`) } : {}) })];
      }
      case "gate": {
        const v = ev.verdict;
        if (!ev.enforced || !ev.tool || (v.action !== "block" && v.action !== "needs-confirmation")) return [];
        const args = ev.args ?? {};
        const cls = this.o.classOf(ev.tool, args) ?? "outward";
        if (!AUDIT_CLASSES.includes(cls) && v.gate !== "peer" && v.gate !== "permission") return [];
        return [this.row(ev.tool, cls, args, v.action === "block" ? "blocked" : "asked", { by: v.gate === "permission" && /rule/.test(v.reason) ? "rule" : "gate", reason: scrub(`${v.gate}: ${v.reason}`) })];
      }
      case "toolStart": {
        const args = ev.args ?? {};
        const by = this.approved.get(ev.tool);
        const cls = this.o.classOf(ev.tool, args);
        if (!cls || (!AUDIT_CLASSES.includes(cls) && !by)) return [];
        if (by) this.approved.delete(ev.tool);
        this.running.set(ev.receiptId, this.row(ev.tool, cls, args, by ? "approved" : "allowed", by ? { by } : {}));
        return [];
      }
      case "toolEnd": {
        const r = this.running.get(ev.receiptId);
        if (!r) return [];
        this.running.delete(ev.receiptId);
        if (!ev.ok) { r.outcome = "failed"; r.reason = scrub(ev.preview, 140); }
        return [r];
      }
      case "done": return this.end();
      default: return [];
    }
  }
  /** Calls still running when the turn stopped (aborted, crashed): kept, as they did start. */
  end(): AuditRow[] {
    const out = [...this.running.values()];
    this.running.clear();
    return out;
  }
}

/** A row read from disk, checked field by field; undefined when it is not one. */
export function validRow(raw: unknown): AuditRow | undefined {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object" || typeof r.id !== "string" || typeof r.at !== "number" || !OUTCOMES.includes(r.outcome as AuditOutcome)) return undefined;
  const cls = (["read", "write", "outward", "irreversible", "public"] as const).find((c) => c === r.cls) ?? "outward";
  const target = typeof r.target === "string" ? oneLine(r.target, 120) : "";
  const reason = typeof r.reason === "string" ? oneLine(r.reason, 200) : "";
  return { id: oneLine(r.id, 40), at: r.at, bot: oneLine(r.bot, 64) || "main", session: oneLine(r.session, 120), tool: oneLine(r.tool, 80), cls, action: oneLine(r.action, 160), ...(target ? { target } : {}), outcome: r.outcome as AuditOutcome, ...(r.by === "owner" || r.by === "rule" || r.by === "gate" ? { by: r.by } : {}), ...(reason ? { reason } : {}) };
}

export interface AuditQuery { bot?: string; outcome?: string; before?: string; limit?: number }
export interface AuditPage { rows: AuditRow[]; next?: string; /** Rows per outcome group for the chosen bot ("all" too). */ counts: Record<string, number>; bots: string[] }

/** One account's audit log: an append-only JSONL file, read once into memory (bounded), newest first on every page. */
export class AuditLog {
  private file: string;
  private rows: AuditRow[] | undefined;
  private lines = 0;
  private max: number;
  constructor(o: { dir: string; owner: string; max?: number }) {
    this.file = join(o.dir, `${seg(o.owner)}.audit.jsonl`);
    this.max = Math.max(10, o.max ?? MAX_AUDIT_ROWS);
  }
  private load(): AuditRow[] {
    if (this.rows) return this.rows;
    const out: AuditRow[] = [];
    let text = "";
    try { text = readFileSync(this.file, "utf8"); } catch { text = ""; }
    const lines = text.split("\n").filter(Boolean);
    this.lines = lines.length;
    for (const l of lines.slice(-this.max)) { try { const r = validRow(JSON.parse(l)); if (r) out.push(r); } catch { /* a torn line is skipped */ } }
    this.rows = out;
    return out;
  }
  append(rows: readonly AuditRow[]): void {
    if (!rows.length) return;
    const list = this.load();
    const clean = rows.map(validRow).filter((r): r is AuditRow => !!r);
    list.push(...clean);
    if (list.length > this.max) list.splice(0, list.length - this.max);
    try {
      const dir = join(this.file, "..");
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
      this.lines += clean.length;
      if (this.lines >= 2 * this.max) {
        const tmp = `${this.file}.tmp`;
        writeFileSync(tmp, list.map((r) => JSON.stringify(r)).join("\n") + "\n", { mode: 0o600 });
        renameSync(tmp, this.file);
        this.lines = list.length;
      } else appendFileSync(this.file, clean.map((r) => JSON.stringify(r)).join("\n") + "\n", { mode: 0o600 });
    } catch { /* the rows stay in memory; the next append tries the disk again */ }
  }
  /** A page, newest first: by bot and by outcome group, `before` = the `next` of the previous page. */
  list(q: AuditQuery = {}): AuditPage {
    const all = this.load();
    const limit = Math.max(1, Math.min(PAGE_MAX, Math.floor(Number(q.limit) || PAGE_DEFAULT)));
    const group = q.outcome && OUTCOME_GROUPS[q.outcome] ? OUTCOME_GROUPS[q.outcome] : undefined;
    const bot = q.bot && q.bot !== "all" ? q.bot : undefined;
    const counts: Record<string, number> = { all: 0, allowed: 0, approved: 0, blocked: 0, asked: 0 };
    const bots = new Set<string>();
    for (const r of all) {
      bots.add(r.bot);
      if (bot && r.bot !== bot) continue;
      counts.all++;
      for (const [g, list] of Object.entries(OUTCOME_GROUPS)) if (list.includes(r.outcome)) counts[g]++;
    }
    let i = all.length - 1;
    if (q.before) { const at = all.findIndex((r) => r.id === q.before); i = at >= 0 ? at - 1 : -1; }
    const rows: AuditRow[] = [];
    for (; i >= 0 && rows.length < limit; i--) {
      const r = all[i];
      if (bot && r.bot !== bot) continue;
      if (group && !group.includes(r.outcome)) continue;
      rows.push(r);
    }
    // A next cursor only when an older matching row exists.
    let more = false;
    for (let k = i; k >= 0; k--) { const r = all[k]; if ((!bot || r.bot === bot) && (!group || group.includes(r.outcome))) { more = true; break; } }
    return { rows, ...(more && rows.length ? { next: rows[rows.length - 1].id } : {}), counts, bots: [...bots] };
  }
}

/** The class a session's tool would have for these args (undefined for a tool this session does not have). */
export function classIn(tools: readonly Tool[]): (tool: string, args: Record<string, unknown>) => ToolClass | undefined {
  return (name, args) => { const t = tools.find((x) => x.spec.name === name); return t ? effectiveClass(t, args) : undefined; };
}
