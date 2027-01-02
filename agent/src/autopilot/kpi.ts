// Company autopilot, the MEASURE step: every cycle reads 3 to 5 real KPIs for the company, READ-ONLY, files a dated KPI snapshot in the
// company MIND, compares it with the "Company goals" document and hands the plan step one priority ("goal X is behind: measured Y against Z, so today's
// priority is Z"). A business source the company cannot read yet (signups, revenue, traffic) becomes ONE setup ask in the owner's digest,
// never a blocker.
//
// Sources, all read-only:
//   - public pages of the company's own sites (GET only, https only, public hosts only, short timeouts): up, health JSON, feature flags
//   - GitHub through the company's own MIND GitHub connection (MIND's MCP gateway, owner's key); only the read tools in GH_READ_TOOLS
//   - the company's own MIND board: deliverables shipped, quality grade, owner decisions waiting
//   - KPI feeds: the company's own site exposes GET <feed> -> {"kpis":[{"key","label","value"}]} (aggregate counts such as visits,
//     signups, revenue). A feed may need a bearer secret; it lives in the gateway env AUTOPILOT_KPI_FEED_SECRETS, bound to one owner AND
//     one host, and is never in the company config, a snapshot, a prompt or a log.
// Nothing here writes to a source. The only writes are to the company's own MIND (the snapshot document) by the cycle.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { BoardItem } from "./core.ts";
import { isApproval } from "./core.ts";

// ------------------------------------------------------------------------------------------------ config
export interface KpiUrl { label: string; url: string }
export interface KpiSources {
  /** Public pages that must answer (2xx/3xx). */
  sites?: KpiUrl[];
  /** Health endpoints: 2xx and, when the body is JSON with a status, status ok/healthy/up. */
  health?: KpiUrl[];
  /** A public JSON config whose top-level booleans are feature flags ("N of M flags on"). */
  flags?: KpiUrl[];
  /** KPI feeds on the company's own sites: GET JSON {"kpis":[{"key","label","value"}]}; business numbers (visits, signups, revenue). */
  feeds?: KpiUrl[];
  /** GitHub repos ("owner/name") read through the company's MIND GitHub connection. */
  repos?: string[];
  /** Business numbers the goals need that no read-only source covers yet, named for the setup ask (e.g. "signups", "revenue"). */
  missing?: string[];
  /**
   * Dec 13 2026: KPI exports. A read the gateway cannot make itself (a Stripe aggregate made with a key that must not leave the operator's
   * Mac, an invoice total) is filed by the operator as a document "KPI export <Company> <YYYY-MM-DD HH:MM>" in the company MIND, holding the
   * same JSON as a feed ({"source", "kpis":[{"key","label","value"}]}). With exports on, the measure step reads the newest one (8 days at most).
   */
  exports?: boolean;
  /**
   * Setup topics already wired outside a MIND app, as "topic: how" (e.g. "finance-data: weekly Stripe aggregate export by the operator").
   * A covered topic is never filed or listed as a sign-in for the owner (core.ts coveredTopics).
   */
  covered?: string[];
}

const LABEL_MAX = 60;
const MAX_URLS = 4;
const MAX_REPOS = 4;
const MAX_FEEDS = 2;
/** At most this many KPIs from one feed. */
export const FEED_KPIS_MAX = 3;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

/** A URL the KPI step may GET: https, default port, a public DNS name (never an IP literal, localhost or an internal name). */
export function safeUrl(u: unknown): string | undefined {
  if (typeof u !== "string" || u.length > 500) return undefined;
  let x: URL;
  try { x = new URL(u); } catch { return undefined; }
  if (x.protocol !== "https:" || x.port || x.username || x.password) return undefined;
  const h = x.hostname.toLowerCase();
  if (!h.includes(".") || isIP(h.replace(/^\[|\]$/g, "")) || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|onion)$/.test(h)) return undefined;
  return x.toString();
}

/** A private, loopback, link-local or otherwise non-public address (checked after DNS, so a public name cannot point inside). */
export function privateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return privateAddress(v.slice(7));
  return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb") || v.startsWith("ff");
}

/** Owner-supplied KPI sources, cleaned: unknown fields dropped, unsafe URLs and bad repo names refused. */
export function cleanSources(raw: unknown): KpiSources {
  const r = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const urls = (v: unknown): KpiUrl[] => (Array.isArray(v) ? v : []).map((x) => {
    const o: Record<string, unknown> = x && typeof x === "object" ? x as Record<string, unknown> : { url: x };
    const url = safeUrl(o.url);
    if (!url) return undefined;
    const label = typeof o.label === "string" && o.label.trim() ? o.label.trim().slice(0, LABEL_MAX) : new URL(url).hostname;
    return { label, url };
  }).filter((x): x is KpiUrl => !!x).slice(0, MAX_URLS);
  const out: KpiSources = {};
  const sites = urls(r.sites), health = urls(r.health), flags = urls(r.flags), feeds = urls(r.feeds).slice(0, MAX_FEEDS);
  if (sites.length) out.sites = sites;
  if (feeds.length) out.feeds = feeds;
  if (health.length) out.health = health;
  if (flags.length) out.flags = flags;
  const repos = (Array.isArray(r.repos) ? r.repos : []).filter((x): x is string => typeof x === "string" && REPO_RE.test(x) && !x.split("/").some((seg) => /^\.+$/.test(seg))).slice(0, MAX_REPOS);
  if (repos.length) out.repos = repos;
  const missing = (Array.isArray(r.missing) ? r.missing : []).filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim().slice(0, 40)).slice(0, 6);
  if (missing.length) out.missing = missing;
  if (r.exports === true) out.exports = true;
  const covered = (Array.isArray(r.covered) ? r.covered : []).filter((x): x is string => typeof x === "string" && /^\s*[a-z][a-z-]{1,30}\s*:\s*\S/i.test(x)).map((x) => x.trim().replace(/\s+/g, " ").slice(0, 200)).slice(0, 8);
  if (covered.length) out.covered = covered;
  return out;
}

// ------------------------------------------------------------------------------------------------ exports
/** Title of an operator KPI export doc: "KPI export <Company> <YYYY-MM-DD HH:MM>". Returns the stamp, or undefined. */
export function exportStamp(title: string, company: string): string | undefined {
  const t = title.trim();
  const head = `KPI export ${company} `;
  if (!t.toLowerCase().startsWith(head.toLowerCase())) return undefined;
  const m = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2})$/.exec(t.slice(head.length).trim());
  return m ? m[1] : undefined;
}

/** An export older than this is stale: its numbers are not read (the snapshot says so). */
export const EXPORT_MAX_AGE_MS = 8 * 86_400_000;
const EXPORT_KPIS_MAX = 4;

/**
 * The KPIs of one operator export doc: the first JSON object in the text that has a "kpis" array, validated like a feed (key [a-z0-9_],
 * finite number). Keys become feed_<key> so the goals compare them like feed numbers. A stale or unreadable export is an error note.
 */
export function exportValues(text: string, stamp: string, now: number, errors: string[]): KpiValue[] {
  const at = Date.parse(`${stamp.replace(" ", "T")}:00Z`);
  if (!Number.isFinite(at)) { errors.push(`export ${stamp}: bad date`); return []; }
  if (now - at > EXPORT_MAX_AGE_MS) { errors.push(`export ${stamp}: older than 8 days, not read`); return []; }
  let j: { source?: unknown; window?: unknown; kpis?: unknown } | undefined;
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  for (const cand of [fence?.[1], text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)]) {
    if (!cand) continue;
    try { const x = JSON.parse(cand); if (x && typeof x === "object" && Array.isArray((x as { kpis?: unknown }).kpis)) { j = x; break; } } catch { /* next */ }
  }
  if (!j) { errors.push(`export ${stamp}: no KPI JSON in the document`); return []; }
  const src = typeof j.source === "string" && j.source.trim() ? j.source.trim().replace(/[|\n]/g, " ").slice(0, 60) : "operator export";
  const win = typeof j.window === "string" && /^[0-9]{1,3}d$/.test(j.window) ? j.window : "";
  const rows = (j.kpis as unknown[]).filter((x): x is { key: string; label?: unknown; value: number } => !!x && typeof x === "object" && typeof (x as { key?: unknown }).key === "string" && /^[a-z0-9_]{1,40}$/i.test((x as { key: string }).key) && typeof (x as { value?: unknown }).value === "number" && Number.isFinite((x as { value: number }).value));
  if (!rows.length) { errors.push(`export ${stamp}: no KPIs`); return []; }
  return rows.slice(0, EXPORT_KPIS_MAX).map((x) => ({
    key: `feed_${x.key.toLowerCase()}`,
    label: (typeof x.label === "string" && x.label.trim() ? x.label.trim() : `${x.key.replace(/_/g, " ")}${win ? `, last ${win}` : ""}`).replace(/[|\n]/g, " ").slice(0, LABEL_MAX + 20),
    value: x.value,
    display: String(x.value),
    target: "per the goals document",
    source: `${src} (read-only export, ${stamp} UTC)`,
  }));
}

// ------------------------------------------------------------------------------------------------ values
export interface KpiValue {
  key: string;            // stable id: site, health, flags, commits, deliverables, grade, decisions, or feed_<key> from a KPI feed
  label: string;
  value: number | null;   // null = could not be read this cycle
  display: string;        // what the snapshot shows
  target: string;         // the bar, in words
  ok?: boolean;           // meets the bar (undefined when it could not be read)
  behindBy?: string;      // how far off the bar, in words
  source: string;         // where it was read
  goal?: string;          // the goals-document KPI row a feed KPI answers (applyGoalTargets)
  judged?: boolean;       // false: a feed KPI with no numeric target (or a rate with a 0 denominator), so neither on target nor behind
}

export interface KpiSnapshot { at: number; company: string; values: KpiValue[]; errors: string[] }

/** The bars the built-in KPIs are held to (the goals document may add its own targets; those are compared row by row). */
export const BARS = { deliverables7d: 5, grade: 8, decisions: 5, commits7d: 1 } as const;
/** Order of importance when two KPIs are behind: a site that is down beats everything. */
const SEVERITY: Record<string, number> = { site: 100, health: 90, feed: 80, grade: 70, decisions: 60, deliverables: 50, commits: 40, flags: 30 };
/** At most this many KPIs per snapshot (the to-do: 3 to 5). */
export const KPI_MAX = 5;
const KPI_ORDER = ["site", "health", "feed", "flags", "commits", "deliverables", "grade", "decisions"];
const orderOf = (key: string): number => KPI_ORDER.indexOf(key.startsWith("feed_") ? "feed" : key);
export const isFeedKey = (key: string): boolean => key.startsWith("feed_");
const DAY = 86_400_000;

/** The read-only GitHub MCP tools the KPI step may call. Anything else (create, merge, write, delete) is refused before any request. */
export const GH_READ_TOOLS = new Set(["search_commits", "list_commits", "search_pull_requests", "search_issues", "list_releases"]);

export interface KpiDeps {
  /** Public GET (global fetch in production). */
  fetch: typeof fetch;
  /** DNS lookup of every address of a host (node:dns in production). */
  resolve?: (host: string) => Promise<string[]>;
  /** MIND REST with the OWNER's key (the company account), e.g. GET /mcp/servers. Absent = no GitHub reads. */
  mindRest?: (method: "GET" | "POST", path: string, body?: unknown, signal?: AbortSignal) => Promise<unknown>;
  now: () => number;
  /** The bearer secret for a KPI feed URL, bound to this company's owner and that exact host (gateway env). Absent: feeds are read unauthenticated. */
  feedSecret?: (url: string) => string | undefined;
}

/**
 * The feed secret for one company and one URL from AUTOPILOT_KPI_FEED_SECRETS (JSON {"<MIND username>": {"<host>": "<secret>"}}). Exact host match,
 * https only, owner matched case-insensitively: a company can never get another company's secret, nor send one to a host it chose.
 */
export function feedSecretFor(raw: string | undefined, owner: string, url: string): string | undefined {
  if (!raw) return undefined;
  const u = safeUrl(url);
  if (!u) return undefined;
  let j: unknown;
  try { j = JSON.parse(raw); } catch { return undefined; }
  if (!j || typeof j !== "object") return undefined;
  const entry = Object.entries(j as Record<string, unknown>).find(([k]) => k.toLowerCase() === owner.toLowerCase())?.[1];
  if (!entry || typeof entry !== "object") return undefined;
  const v = (entry as Record<string, unknown>)[new URL(u).hostname.toLowerCase()];
  return typeof v === "string" && v.length >= 16 ? v : undefined;
}

const defaultResolve = async (host: string): Promise<string[]> => (await lookup(host, { all: true })).map((a) => a.address);

async function publicGet(d: KpiDeps, url: string, signal: AbortSignal, bearer?: string): Promise<{ status: number; ms: number; body: string }> {
  const u = safeUrl(url);
  if (!u) throw new Error("not a public https URL");
  const addrs = await (d.resolve ?? defaultResolve)(new URL(u).hostname);
  if (!addrs.length || addrs.some(privateAddress)) throw new Error("host does not resolve to a public address");
  const t0 = d.now();
  const ac = new AbortController();
  const stop = () => ac.abort();
  signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, 10_000);
  try {
    // redirect "manual": a 3xx counts as up and is never followed (a redirect cannot lead the step to another host).
    const res = await d.fetch(u, { method: "GET", redirect: "manual", signal: ac.signal, headers: { "User-Agent": "daebot-autopilot-kpi/1 (read-only)", Accept: "application/json, text/html;q=0.8", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) } });
    const body = (await res.text().catch(() => "")).slice(0, 20_000);
    return { status: res.status, ms: d.now() - t0, body };
  } finally { clearTimeout(timer); signal.removeEventListener("abort", stop); }
}

const up = (s: number) => s >= 200 && s < 400;

async function readSites(d: KpiDeps, list: KpiUrl[], signal: AbortSignal, errors: string[]): Promise<KpiValue | undefined> {
  if (!list.length) return undefined;
  const rows = await Promise.all(list.map(async (s) => { try { const r = await publicGet(d, s.url, signal); return { s, ok: up(r.status), why: `HTTP ${r.status}, ${r.ms} ms` }; } catch (e) { errors.push(`site ${s.label}: ${(e as Error).message}`); return { s, ok: false, why: "no answer" }; } }));
  const n = rows.filter((r) => r.ok).length;
  const down = rows.filter((r) => !r.ok);
  return { key: "site", label: `Public site${list.length > 1 ? "s" : ""} up`, value: n, display: `${n} of ${list.length} up (${rows.map((r) => `${r.s.label}: ${r.why}`).join("; ")})`, target: `all ${list.length} up`, ok: n === list.length, behindBy: down.length ? `${down.length} down: ${down.map((r) => r.s.label).join(", ")}` : undefined, source: list.map((s) => s.url).join(", ") };
}

async function readHealth(d: KpiDeps, list: KpiUrl[], signal: AbortSignal, errors: string[]): Promise<KpiValue | undefined> {
  if (!list.length) return undefined;
  const rows = await Promise.all(list.map(async (s) => {
    try {
      const r = await publicGet(d, s.url, signal);
      let status = "";
      try { const j = JSON.parse(r.body); status = String(j?.status ?? j?.state ?? ""); } catch { /* not JSON: the HTTP status decides */ }
      const ok = r.status >= 200 && r.status < 300 && (!status || /^(ok|healthy|up|pass|green)$/i.test(status));
      return { s, ok, why: `HTTP ${r.status}${status ? ` ${status}` : ""}` };
    } catch (e) { errors.push(`health ${s.label}: ${(e as Error).message}`); return { s, ok: false, why: "no answer" }; }
  }));
  const n = rows.filter((r) => r.ok).length;
  return { key: "health", label: "Health checks passing", value: n, display: `${n} of ${list.length} passing (${rows.map((r) => `${r.s.label}: ${r.why}`).join("; ")})`, target: "100% passing", ok: n === list.length, behindBy: n < list.length ? `${list.length - n} failing` : undefined, source: list.map((s) => s.url).join(", ") };
}

async function readFlags(d: KpiDeps, list: KpiUrl[], signal: AbortSignal, errors: string[]): Promise<KpiValue | undefined> {
  const s = list[0];
  if (!s) return undefined;
  try {
    const r = await publicGet(d, s.url, signal);
    const j = JSON.parse(r.body) as Record<string, unknown>;
    const bools = Object.entries(j).filter(([, v]) => typeof v === "boolean");
    const on = bools.filter(([, v]) => v === true).map(([k]) => k);
    return { key: "flags", label: "Feature flags on", value: on.length, display: `${on.length} of ${bools.length} on${on.length ? ` (${on.join(", ")})` : ""}`, target: "per the goals document", source: s.url };
  } catch (e) { errors.push(`flags ${s.label}: ${(e as Error).message}`); return { key: "flags", label: "Feature flags on", value: null, display: "could not be read", target: "per the goals document", source: s.url }; }
}

/** Business KPIs from the company's own feeds (aggregate counts). A feed that fails is a read note, never an exception. */
async function readFeeds(d: KpiDeps, list: KpiUrl[], signal: AbortSignal, errors: string[]): Promise<KpiValue[]> {
  const out: KpiValue[] = [];
  for (const f of list) {
    try {
      const secret = d.feedSecret?.(f.url);
      const r = await publicGet(d, f.url, signal, secret);
      if (r.status === 401 || r.status === 403) throw new Error(`HTTP ${r.status} (${secret ? "the feed secret was refused" : "the feed needs a secret; none is set for this company and host"})`);
      if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`);
      const j = JSON.parse(r.body) as { kpis?: unknown; window?: unknown };
      const win = typeof j.window === "string" && /^[0-9]{1,3}d$/.test(j.window) ? j.window : "";
      const rows = (Array.isArray(j.kpis) ? j.kpis : []).filter((x): x is { key: string; label?: unknown; value: number } => !!x && typeof x === "object" && typeof (x as { key?: unknown }).key === "string" && /^[a-z0-9_]{1,40}$/i.test((x as { key: string }).key) && typeof (x as { value?: unknown }).value === "number" && Number.isFinite((x as { value: number }).value));
      if (!rows.length) throw new Error("no KPIs in the feed");
      for (const x of rows.slice(0, FEED_KPIS_MAX)) {
        const label = (typeof x.label === "string" && x.label.trim() ? x.label.trim() : `${x.key.replace(/_/g, " ")}${win ? `, last ${win}` : ""}`).replace(/[|\n]/g, " ").slice(0, LABEL_MAX + 20);
        out.push({ key: `feed_${x.key.toLowerCase()}`, label, value: x.value, display: String(x.value), target: "per the goals document", source: `${f.label} KPI feed (read-only)` });
      }
    } catch (e) { errors.push(`feed ${f.label}: ${(e as Error).message}`.slice(0, 200)); }
  }
  return out;
}

/** The text payload of a MIND MCP gateway tool call ({ok, is_error, text}). */
export function toolText(j: unknown): string {
  const r = j as Record<string, unknown> | null;
  if (r && r.is_error === true) throw new Error(String(r.text ?? r.message ?? "tool error").slice(0, 160));
  return typeof r?.text === "string" ? r.text : typeof j === "string" ? j : JSON.stringify(j ?? "");
}

/** One read-only GitHub call through the company's MIND GitHub connection. Refuses any tool outside GH_READ_TOOLS. */
export async function ghRead(d: KpiDeps, server: string, name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
  if (!GH_READ_TOOLS.has(name)) throw new Error(`refused: ${name} is not a read-only tool`);
  if (!d.mindRest) throw new Error("no MIND access");
  return toolText(await d.mindRest("POST", `/mcp/servers/${encodeURIComponent(server)}/tools/call`, { name, arguments: args }, signal));
}

export async function githubServer(d: KpiDeps, signal: AbortSignal): Promise<string | undefined> {
  if (!d.mindRest) return undefined;
  const j = await d.mindRest("GET", "/mcp/servers", undefined, signal) as Record<string, unknown>;
  const list = (Array.isArray(j?.servers) ? j.servers : []) as Record<string, unknown>[];
  const gh = list.find((s) => s.enabled !== false && (s.integration === "github" || s.name === "github"));
  return gh ? String(gh.id) : undefined;
}

/**
 * Commits on the default branch since a date. The search API's total_count is read with a pattern (MIND's gateway cuts long tool output
 * at 20 KB, so a busy repo's JSON arrives cut off); list_commits, counting shas, is the fallback.
 */
export async function commitCount(d: KpiDeps, server: string, repo: string, sinceIso: string, signal?: AbortSignal): Promise<{ count: number; atLeast: boolean }> {
  try {
    const t = await ghRead(d, server, "search_commits", { query: `repo:${repo} committer-date:>=${sinceIso.slice(0, 10)}`, perPage: 1 }, signal);
    const m = /"total_count"\s*:\s*(\d+)/.exec(t);
    if (m) return { count: Number(m[1]), atLeast: false };
  } catch { /* fall back to list_commits */ }
  const [owner, name] = repo.split("/");
  const t = await ghRead(d, server, "list_commits", { owner, repo: name, since: sinceIso, perPage: 100 }, signal);
  try { const arr = JSON.parse(t); if (Array.isArray(arr)) return { count: arr.length, atLeast: arr.length >= 100 }; } catch { /* cut off: count what arrived */ }
  const shas = new Set([...t.matchAll(/"sha"\s*:\s*"([0-9a-f]{40})"\s*,\s*"node_id"/g)].map((x) => x[1]));
  if (!shas.size && !/^\s*\[/.test(t)) throw new Error("unreadable commit list");
  return { count: shas.size, atLeast: true };
}

async function readCommits(d: KpiDeps, repos: string[], signal: AbortSignal, errors: string[]): Promise<KpiValue | undefined> {
  if (!repos.length || !d.mindRest) return undefined;
  let server: string | undefined;
  try { server = await githubServer(d, signal); } catch (e) { errors.push(`github: ${(e as Error).message}`); }
  if (!server) return { key: "commits", label: "Commits shipped, last 7 days", value: null, display: "no GitHub connection in this company's MIND", target: `${BARS.commits7d}+ per week`, source: "GitHub (not connected)" };
  const since = new Date(d.now() - 7 * DAY).toISOString();
  const per: string[] = [];
  let total = 0, read = 0;
  for (const repo of repos) {
    try {
      const n = await commitCount(d, server, repo, since, signal);
      total += n.count; read++;
      per.push(`${repo}: ${n.count}${n.atLeast ? "+" : ""}`);
    } catch (e) { errors.push(`github ${repo}: ${(e as Error).message}`); per.push(`${repo}: not readable`); }
  }
  if (!read) return { key: "commits", label: "Commits shipped, last 7 days", value: null, display: per.join("; "), target: `${BARS.commits7d}+ per week`, source: "GitHub via the company MIND" };
  return { key: "commits", label: "Commits shipped, last 7 days", value: total, display: `${total} (${per.join("; ")})`, target: `${BARS.commits7d}+ per week`, ok: total >= BARS.commits7d, behindBy: total < BARS.commits7d ? `${BARS.commits7d - total} short` : undefined, source: "GitHub via the company MIND (read-only)" };
}

/** The owner decisions waiting on the board: the "decisions" KPI counts exactly these (and the decision-memo grader is given them, cycle.ts). */
export function decisionsWaiting(board: BoardItem[]): BoardItem[] {
  return board.filter((i) => isApproval(i) && i.status !== "done" && !i.auto.decided && !i.auto.dismissed && !i.auto.handled && i.auto.theme !== "setup" && !i.auto.coveredBy);
}

/** KPIs from the company's own board (always available): deliverables shipped and graded this week, owner decisions waiting. */
export function boardKpis(board: BoardItem[], now: number): KpiValue[] {
  const week = now - 7 * DAY;
  const work = board.filter((i) => !isApproval(i));
  const shipped = work.filter((i) => i.status === "done" && (i.updatedAt ?? 0) >= week && i.auto.kind === "work");
  const graded = work.filter((i) => i.auto.grade && typeof i.auto.grade.score === "number" && (i.updatedAt ?? 0) >= week);
  const avg = graded.length ? Math.round(graded.reduce((s, i) => s + i.auto.grade!.score, 0) / graded.length * 10) / 10 : null;
  const waiting = decisionsWaiting(board);
  const out: KpiValue[] = [
    { key: "deliverables", label: "Deliverables shipped, last 7 days", value: shipped.length, display: String(shipped.length), target: `${BARS.deliverables7d}+ per week`, ok: shipped.length >= BARS.deliverables7d, behindBy: shipped.length < BARS.deliverables7d ? `${BARS.deliverables7d - shipped.length} short` : undefined, source: "Company Autopilot board" },
    avg === null
      ? { key: "grade", label: "Average quality grade, last 7 days", value: null, display: "nothing graded this week", target: `${BARS.grade}/10 or better`, source: "quality gate grades on the board" }
      : { key: "grade", label: "Average quality grade, last 7 days", value: avg, display: `${avg}/10 over ${graded.length} graded`, target: `${BARS.grade}/10 or better`, ok: avg >= BARS.grade, behindBy: avg < BARS.grade ? (() => { const gap = Math.round((BARS.grade - avg) * 10) / 10; return `${gap} point${gap === 1 ? "" : "s"}`; })() : undefined, source: "quality gate grades on the board" },
    { key: "decisions", label: "Owner decisions waiting", value: waiting.length, display: String(waiting.length), target: `${BARS.decisions} or fewer (the daily top 5)`, ok: waiting.length <= BARS.decisions, behindBy: waiting.length > BARS.decisions ? `${waiting.length - BARS.decisions} over` : undefined, source: "approval queue on the board" },
  ];
  return out;
}

/** Reads every KPI the company has a source for, in parallel, bounded; a source that fails is a note, never an exception. */
export async function measure(d: KpiDeps, company: string, src: KpiSources, board: BoardItem[], signal: AbortSignal, extra: { values: KpiValue[]; errors: string[] } = { values: [], errors: [] }): Promise<KpiSnapshot> {
  const errors: string[] = [...extra.errors];
  const settled = await Promise.allSettled([
    readSites(d, src.sites ?? [], signal, errors),
    readHealth(d, src.health ?? [], signal, errors),
    readFlags(d, src.flags ?? [], signal, errors),
    readCommits(d, src.repos ?? [], signal, errors),
  ]);
  const ext = settled.map((s) => (s.status === "fulfilled" ? s.value : (errors.push(String((s.reason as Error)?.message ?? s.reason)), undefined))).filter((x): x is KpiValue => !!x);
  const feeds = await readFeeds(d, src.feeds ?? [], signal, errors).catch(() => [] as KpiValue[]);
  const all = [...ext, ...feeds, ...extra.values, ...boardKpis(board, d.now())];
  // At most KPI_MAX: drop what could not be read first, then board KPIs on target, then other KPIs on target; a KPI that is behind stays.
  const values = all.sort((a, b) => orderOf(a.key) - orderOf(b.key));
  const dropLast = (pred: (v: KpiValue) => boolean): boolean => { for (let i = values.length - 1; i >= 0; i--) if (pred(values[i])) { values.splice(i, 1); return true; } return false; };
  const fromBoard = new Set(["deliverables", "grade", "decisions"]);
  // A business number from a feed is what the goals are about: it is kept over any internal KPI that is on target.
  while (values.length > KPI_MAX) if (!dropLast((v) => v.value === null) && !dropLast((v) => fromBoard.has(v.key) && v.ok !== false) && !dropLast((v) => v.ok !== false && !isFeedKey(v.key)) && !dropLast((v) => v.ok !== false)) values.pop();
  return { at: d.now(), company, values, errors };
}

// ------------------------------------------------------------------------------------------------ goals
export interface GoalRow { kpi: string; current: string; target: string }

const cells = (line: string): string[] => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/**
 * The goal KPIs of a "Company goals" document: the rows of its KPI table, or the "Measure:" line of each numbered goal. When the document
 * has several tables with a KPI column (a goals table "Goal | KPI | Target | Date" and a "Weekly KPIs" table "KPI | Current value |
 * Target"), the one with a current-value column is the KPI table: its rows are what a cycle can measure. Dec 10 2026: Bright Harbor's goals
 * table came first, so its weekly targets (1,000 visits, 25% calculator use, 5% signups) were never read.
 */
export function goalRows(text: string): GoalRow[] {
  const lines = text.split("\n");
  const tables: { rows: GoalRow[]; current: boolean }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const h = cells(lines[i]).map((c) => c.toLowerCase());
    if (!lines[i].trim().startsWith("|") || !h.some((c) => /^kpi\b/.test(c))) continue;
    const rows: GoalRow[] = [];
    const ki = h.findIndex((c) => /^kpi\b/.test(c));
    const ci = h.findIndex((c) => /current/.test(c));
    const ti = h.findIndex((c) => /target/.test(c));
    let j = i + 1;
    for (; j < lines.length && lines[j].trim().startsWith("|"); j++) {
      const c = cells(lines[j]);
      if (c.every((x) => /^:?-{2,}:?$/.test(x) || !x)) continue;
      if (c[ki]) rows.push({ kpi: c[ki].slice(0, 160), current: ci >= 0 ? (c[ci] ?? "").slice(0, 200) : "", target: ti >= 0 ? (c[ti] ?? "").slice(0, 200) : "" });
    }
    if (rows.length) tables.push({ rows, current: ci >= 0 });
    i = j - 1;
  }
  const pick = tables.find((t) => t.current) ?? tables[0];
  if (pick) return pick.rows.slice(0, 12);
  const rows: GoalRow[] = [];
  // No table: "## 1. <goal>" headings with a "Measure:" line.
  let goal = "";
  for (const l of lines) {
    const g = /^#{2,3}\s*\d+[.)]\s*(.+)$/.exec(l);
    if (g) { goal = g[1].trim(); continue; }
    const m = /^\s*[-*]?\s*Measure:\s*(.+)$/i.exec(l);
    if (m && goal) {
      const measure = m[1].trim();
      rows.push({ kpi: goal.slice(0, 160), current: /current[^.]*?:\s*([^.]+)/i.exec(measure)?.[1]?.trim().slice(0, 200) ?? "", target: (parseTarget(measure) ? measure : headingTarget(goal) ?? measure).slice(0, 200) });
      goal = "";
    }
  }
  return rows.slice(0, 12);
}

/**
 * The target a numbered goal's heading states ("Grow MIND to 1,000 paying users" -> "1,000 paying users"), for a goal whose "Measure:" line
 * names what is counted but no number. Jan 2 2027 (to-do 77540f14): MIND's goals document says "## 1. Grow MIND to 1,000 paying users" with
 * "Measure: Stripe-paying MIND accounts, excluding comped accounts", so 0 paying accounts was never judged against 1,000. The only KPI behind
 * was owner decisions, and every MIND cycle for a week worked on "cut owner decisions" memos instead of growth (week-1 2027 scorecard: D).
 */
export function headingTarget(goal: string): string | undefined {
  const m = /\b(?:to|reach(?:es|ing)?|hit(?:s|ting)?)\s+((?:[$€£]\s*)?[0-9][0-9,]*(?:\.[0-9]+)?\s*[km]?\b\s*%?\s*[a-z][^.;:(]*)/i.exec(goal);
  return m && parseTarget(m[1]) ? m[1].trim() : undefined;
}

/** A target that counts people or accounts ("1,000 paying users") is never judged against a money feed (revenue, MRR, USD). */
const countsPeople = (target: string): boolean => /\b(users?|accounts?|customers?|members?|subscribers?|people|students?|clients?)\b/i.test(target) && !/[$€£]|\b(revenue|mrr|usd|dollars?)\b/i.test(target);
const moneyFeed = (v: KpiValue): boolean => /revenue|mrr|usd/i.test(v.key);

/** Which measured KPI a goal row is about, or "source" when it needs a business number no read-only source gives yet. */
export function matchRow(row: GoalRow): string | "source" | undefined {
  const t = row.kpi.toLowerCase();
  if (/health|smoke|uptime|\bsite\b.*\b(up|live)\b|surfaces? (confirmed )?live/.test(t)) return "health";
  if (/feature flags?/.test(t)) return "flags";
  if (/decision/.test(t)) return "decisions";
  if (/commit|merge|release|deploy|shipp?ed\b/.test(t)) return "commits";
  if (/deliverable/.test(t)) return "deliverables";
  if (/sign-?ups?|waitlist|accounts? created|new accounts|subscriber|revenue|\bvisits?\b|traffic|donation|paying|paid|leads?\b|followers?|orders?|customers?|\busers?\b|\bmrr\b|cac\b|pilot|views|conversion/.test(t)) return "source";
  return undefined;
}

/** The feed KPI a business goal row is about (visits, signups, revenue...), by the words of the row and of the feed KPI. */
const FEED_TOPICS: [RegExp, RegExp][] = [
  [/\bvisits?\b|traffic|visitors?|page ?views?|views/, /visit|traffic|view/],
  [/sign-?ups?|waitlist|accounts? created|new accounts/, /signup|sign_up|waitlist|account/],
  [/calculator/, /calculator/],
  [/revenue|mrr|paying|paid|orders?|sales/, /revenue|mrr|paying|paid|order|sales/],
  [/subscribers?|followers?/, /subscriber|follower/],
  [/leads?\b/, /lead/],
  [/downloads?/, /download/],
];
export function feedFor(row: GoalRow, values: KpiValue[]): KpiValue | undefined {
  const t = row.kpi.toLowerCase();
  const people = countsPeople(row.target);
  const feeds = values.filter((v) => isFeedKey(v.key) && v.value !== null && !(people && moneyFeed(v)));
  for (const [rowRe, keyRe] of FEED_TOPICS) if (rowRe.test(t)) { const f = feeds.find((v) => keyRe.test(v.key)); if (f) return f; }
  return undefined;
}

/** A feed KPI that answers the row's topic in a piece of text (the numerator or the denominator of a rate). */
function feedForText(text: string, values: KpiValue[], skip?: string, people = false): KpiValue | undefined {
  const t = text.toLowerCase();
  const feeds = values.filter((v) => isFeedKey(v.key) && v.value !== null && v.key !== skip && !(people && moneyFeed(v)));
  for (const [rowRe, keyRe] of FEED_TOPICS) if (rowRe.test(t)) { const f = feeds.find((v) => keyRe.test(v.key)); if (f) return f; }
  return undefined;
}

// ------------------------------------------------------------------------------------------------ targets
export interface Target { op: ">=" | "<="; value: number; pct: boolean }

/**
 * The number a goal row's target holds, when it starts with one: "1,000 cumulative" (at least 1000), "≥ 25%", "≤2 by Feb 27", "10 by
 * 2027-03-31", "$0 while free-only stands" (a zero target means none: at most 0). A target that does not start with a number ("baseline
 * by Jan 15", "UNKNOWN - owner to set", "All 17 resolved") has none: the KPI is measured but not judged.
 */
export function parseTarget(text: string): Target | undefined {
  const m = /^\s*(≥|>=|≤|=<|<=|at least|at most|min(?:imum)?|max(?:imum)?|under|below|up to|over|above|more than|fewer than|less than|<|>)?\s*(?:[$€£]\s*)?([0-9][0-9,]*(?:\.[0-9]+)?)\s*([km])?\b\s*(%)?/i.exec(text);
  if (!m) return undefined;
  let value = Number(m[2].replace(/,/g, ""));
  if (!Number.isFinite(value)) return undefined;
  if (m[3]) value *= m[3].toLowerCase() === "k" ? 1_000 : 1_000_000;
  const cmp = (m[1] ?? "").toLowerCase();
  const rest = text.slice(m[0].length).toLowerCase();
  const atMost = /^(≤|=<|<=|at most|max|maximum|under|below|up to|fewer than|less than|<)$/.test(cmp) || (!cmp && /^\s*(or (fewer|less|under)|max\b|at most)/.test(rest)) || (!cmp && value === 0);
  return { op: atMost ? "<=" : ">=", value, pct: !!m[4] };
}

const num = (n: number): string => (Math.round(n * 10) / 10).toLocaleString("en-US");

/** A rate row ("Calculator use rate (% of visits)", "Signup rate (% of calculator users)"): its numerator and denominator text. */
function rateParts(row: GoalRow, t: Target): { num: string; den: string } | undefined {
  const k = row.kpi;
  const of = /%\s*of\s+([^)]+)/i.exec(k) ?? /\brate\b[^%]*?\bof\s+([^)]+)/i.exec(k);
  if (!of || !(t.pct || /\brate\b|%/.test(k))) return undefined;
  const head = k.slice(0, of.index).replace(/\(\s*$/, "").replace(/\brate\b/i, "").trim();
  return head ? { num: head, den: of[1].trim() } : undefined;
}

/**
 * Holds each business KPI from a feed to its target in the goals document's KPI table, so a snapshot can say "behind" (Dec 10 2026: Wick &
 * Edge's snapshot said "every measured KPI is on target" at 2 visits against a 1,000 goal, because feed KPIs had no target).
 * - A count row ("Unique visits to /", target "1,000 cumulative") judges the matching feed KPI against the number.
 * - A rate row ("Calculator use rate (% of visits)", target "≥ 25%") judges the numerator feed as a percentage of the denominator feed; with
 *   a denominator of 0 the rate cannot be judged yet and says so.
 * - A feed KPI no row gives a numeric target to stays measured, with "no target in the goals document".
 * Returns a new snapshot; the feed values carry the goal row they answer (goal), the target in words and ok/behindBy.
 */
export function applyGoalTargets(snap: KpiSnapshot, goalsText: string): KpiSnapshot {
  const values = snap.values.map((v) => ({ ...v }));
  const judged = new Set<string>();
  for (const row of goalRows(goalsText)) {
    if (matchRow(row) !== "source") continue;
    const t = parseTarget(row.target);
    if (!t) continue;
    // The target in words, without the row's remarks in parentheses ("1,000 cumulative (then judge conversion)" -> "1,000 cumulative").
    const target = (row.target.replace(/\|/g, "/").split(/\s+\(/)[0] || row.target).trim().slice(0, 60);
    const rate = rateParts(row, t);
    if (rate) {
      const n = feedForText(rate.num, values);
      const d = n && feedForText(rate.den, values, n.key);
      if (!n || !d || judged.has(n.key)) continue;
      judged.add(n.key);
      const goal = row.kpi;
      if (!d.value) {
        Object.assign(n, { goal, target: `${target} of ${d.label.replace(/,? last \d+ days?$/i, "").toLowerCase()}`, ok: undefined, behindBy: undefined, display: `${n.display} (rate not judged yet: ${d.value === 0 ? "0" : "no"} ${d.label.replace(/,? last \d+ days?$/i, "").toLowerCase()})`, judged: false });
        continue;
      }
      const pct = Math.round((n.value! / d.value) * 1000) / 10;
      const ok = t.op === ">=" ? pct >= t.value : pct <= t.value;
      const gap = Math.round(Math.abs(t.value - pct) * 10) / 10;
      Object.assign(n, { goal, target, ok, behindBy: ok ? undefined : `${gap} point${gap === 1 ? "" : "s"} ${t.op === ">=" ? "short" : "over"}`, display: `${n.display} = ${num(pct)}% of ${num(d.value)} ${d.label.replace(/,? last \d+ days?$/i, "").toLowerCase()}`, judged: true });
      continue;
    }
    const f = feedForText(row.kpi, values, undefined, countsPeople(target));
    if (!f || judged.has(f.key)) continue;
    judged.add(f.key);
    const ok = t.op === ">=" ? f.value! >= t.value : f.value! <= t.value;
    const gap = Math.abs(t.value - f.value!);
    Object.assign(f, { goal: row.kpi, target, ok, behindBy: ok ? undefined : `${num(gap)} ${t.op === ">=" ? "short" : "over"}`, judged: true });
  }
  for (const v of values) if (isFeedKey(v.key) && v.value !== null && !judged.has(v.key)) Object.assign(v, { target: "no target in the goals document", ok: undefined, behindBy: undefined, judged: false });
  return { ...snap, values };
}

export interface GoalCheck { row: GoalRow; kpi?: KpiValue; needsSource: boolean; line: string }

/** Every goal row set against what was measured. */
export function compareGoals(snap: KpiSnapshot, goalsText: string): GoalCheck[] {
  const byKey = new Map(snap.values.map((v) => [v.key, v]));
  return goalRows(goalsText).map((row) => {
    const m = matchRow(row);
    let k = m && m !== "source" ? byKey.get(m) : undefined;
    if (!k && m === "health") k = byKey.get("site");
    if (!k && m === "source") k = snap.values.find((v) => v.goal === row.kpi) ?? feedFor(row, snap.values);
    if (k && k.value !== null) {
      const state = k.ok === undefined ? (k.judged === false ? statusOf(k) : "measured") : k.ok ? "on track" : `BEHIND${k.behindBy ? ` by ${k.behindBy}` : ""}`;
      return { row, kpi: k, needsSource: false, line: `${row.kpi}: measured ${k.display} (${k.source}); goal target ${row.target || k.target}; ${state}` };
    }
    if (m === "source") return { row, needsSource: true, line: `${row.kpi}: no read-only data source yet (goals doc says current ${row.current || "UNKNOWN"}, target ${row.target || "not set"})` };
    return { row, needsSource: false, line: `${row.kpi}: not measured automatically (goals doc says current ${row.current || "UNKNOWN"}, target ${row.target || "not set"})` };
  });
}

// ------------------------------------------------------------------------------------------------ priority
export interface KpiPriority { key: string; line: string; task: string; done: string; role: string; /** feed and decisions KPIs: the data-honesty brief the card carries (feedHonesty, decisionsHonesty) */ honesty?: string }

const TASK: Record<string, (v: KpiValue) => { task: string; done: string; role: string }> = {
  site: (v) => ({ task: `Diagnose why a public site is down (${v.behindBy ?? v.display}) and write the exact fix steps`, done: "A diagnosis note in the company MIND: what is down, the likely cause from the company's own deploy records, the exact fix steps and who does them.", role: "cto" }),
  health: (v) => ({ task: `Find why a health check is failing (${v.display}) and write the exact fix steps`, done: "A diagnosis note in the company MIND: which check fails, the likely cause, the exact fix steps.", role: "cto" }),
  grade: (v) => ({ task: `Lift deliverable quality to 8/10: rework the lowest-graded deliverable this week (avg ${v.display})`, done: "The lowest-graded deliverable rewritten to pass the 8/10 quality gate, with every number sourced.", role: "ceo" }),
  decisions: (v) => ({ task: `Cut owner decisions waiting from ${v.value} to ${BARS.decisions}: one-page memos with a recommended pick for the top 3`, done: "Three one-page decision memos in the company MIND, each with options, a recommended pick and why; anything the team can decide in policy closed.", role: "ceo" }),
  deliverables: (v) => ({ task: `Unblock the board: finish the oldest blocked item so this week reaches ${BARS.deliverables7d} shipped deliverables (now ${v.value})`, done: "The oldest blocked board item finished as a deliverable, or its blocker written down with the exact next step.", role: "coo" }),
  commits: () => ({ task: "Write the next shippable product change as a spec the engineers can build this week (no commits in 7 days)", done: "A spec in the company MIND: the change, why it moves a goal, acceptance checks.", role: "cto" }),
  // A business KPI from the company's own site (visits, signups, paid accounts) behind its goal target: growth work, internal drafts only.
  // Dec 11 2026: the measured number is a count over the feed's window ("last 7 days") while a goal target may be cumulative ("1,000
  // cumulative"); the title said "2 vs 1,000 cumulative", and graders marked the plan's own numbers as factual errors. The window is now
  // spelled out, the plan quotes the snapshot as written, and the forecast the plan must give is labeled an estimate.
  feed: (v) => ({ task: `Grow ${v.label.replace(/,? last \d+ days?$/i, "").toLowerCase()} toward the goal (${v.display.split(" (")[0]}${windowOf(v.label) ? ` in the ${windowOf(v.label)}` : ""} vs a target of ${v.target}): one no-spend move this week, drafted for owner approval`, done: `A one-page plan in the company MIND for ${v.label.toLowerCase()}: the measured number and target exactly as the KPI snapshot states them (cite the snapshot document), why it is behind, the ONE no-spend channel or page change to try this week, every outward piece drafted and queued for owner approval (nothing sent), and the number expected at next week's snapshot, written as the ESTIMATE line the card gives.`, role: "cmo" }),
  flags: (v) => ({ task: `Review which feature flags to turn on next toward the goals (${v.display})`, done: "A flag plan in the company MIND: each off flag, what it unlocks, what must be true first.", role: "cto" }),
};

/**
 * Dec 12 2026 (Company C, the 6/10 hold on Dec 11 08:00 ET): the CMO restated the target "1,000 cumulative" against a count the feed
 * takes over the last 7 days, and the grader called it a factual error; the same plan, and every revision after it, invented its own
 * analytics ("70% organic", "65% of visits on mobile", "a Jan 23 A/B test: +22%", "4.8k group members") with made-up MIND references, the
 * unverified claims that held it at 7.5-8/10. The feed is the only analytics these companies have, so the card says so in plain words.
 */
export function feedHonesty(v: KpiValue): string {
  const win = windowOf(v.label);
  const cum = /\bcumulative\b/i.test(v.target ?? "");
  return [
    `The KPI snapshot holds the ONLY measured numbers for this goal: ${v.label}: ${v.display.split(" (")[0]}; target ${v.target}${v.behindBy ? `; gap ${v.behindBy}` : ""}. Quote them exactly so.`,
    win && cum ? `The feed counts only the ${win}; no cumulative total is measured. Never call the ${win} count a cumulative total, and never restate the target as a ${win} target.` : "",
    "No traffic-source split, device mix, search ranking, bounce rate, group size, past A/B test, conversion rate or engagement rate exists in the company records unless you open the MIND document that holds it in this turn and cite it. Do not state any other percentage, ratio, multiplier, ranking, count or test result as fact. Cite only the snapshot document and pages you opened in this turn; never name a file or document you did not open. Write why it is behind as reasoning from the snapshot and the live site (say it is reasoning).",
    v.value !== null && v.value !== undefined ? `For the number expected at next week's snapshot write exactly: "ESTIMATE: at least ${v.value} (this week's count; any lift from this move is unmeasured until next week's snapshot)". Add no conversion rate, multiplier or lift percentage to it.` : "",
  ].filter(Boolean).join(" ");
}

/**
 * Dec 14 2026 (the decision-memo card, cycle 08:00 ET): AC2's CEO memo (dd766b8f) was held at 6/10 on Dec 13 for $199 instead of $249,
 * 480 ms instead of the snapshot's 577 ms, and two contact emails not in the AC2 CRM; on Dec 14 it passed at 8.5 but still named an
 * email "not stored in CRM", and the same card was held at MIND (330f56d0, 7.5/10: an unsourced backlog figure and a fee schedule) and
^ * a client team (b4669fbb, 8.5/10: an unsourced date and a two-week claim on a 7-day snapshot; first draft 5.5/10, memo counts not adding up).
 * The memo card now carries the same kind of sourcing brief as the feed card.
 * Dec 14 2026 (cycle 16:00 ET): the brief reached every memo card and MIND 330f56d0 passed at 9/10, but AC2 4575d9c6 (7.5/10: "~230 MB/month
 * growth rate", a "335-hour-old blocker") and Astra AI e0038bb0 (8.5/10: four queue items named and described with no to-do id, "staged since
 * Nov 29") were held for DERIVED figures and board items the bot had not opened. Ages, durations and rates are figures too, and a named queue
 * item needs its to-do id.
 */
export function decisionsHonesty(v: KpiValue): string {
  return [
    `The KPI snapshot holds the ONLY measured numbers for this goal: ${v.label}: ${v.display}; target ${v.target}${v.behindBy ? `; gap ${v.behindBy}` : ""}. Quote them exactly so.`,
    "Every other figure in a memo (a price, fee, load time, storage size, count, date, past backlog size or a trend over more than the snapshot's window) must come from the KPI snapshot, or from a MIND document, CRM record or live page you open in this turn, and is cited next to it. A figure from an earlier draft, memo or older MIND note is re-checked against its source in this turn, never copied. A figure you cannot source in this turn is left out or written as \"unknown, owner to confirm\".",
    "Ages, durations and rates are figures too (\"335 hours old\", \"staged since Nov 29\", \"230 MB a month\"): state one only when it is computed from a created_at or a reading in a record you opened in this turn, cited next to it; otherwise leave it out.",
    "Name a queue or board item only with its to-do id from a list or record you opened in this turn, and describe it only in that record's own words.",
    "Name a person's email, phone number or handle only when the company CRM record you opened in this turn holds it; otherwise write \"contact: not in the CRM\" and do not look one up elsewhere.",
    "Counts must add up: the total the memos claim to clear equals the sum of the counts in each memo, and none is counted twice.",
  ].join(" ");
}

/** The measuring window a feed label names ("Home page visits, last 7 days" -> "last 7 days"), or "" when it names none. */
export function windowOf(label: string): string {
  const m = /last (\d+) (days?)$/i.exec(label.trim());
  return m ? `last ${m[1]} ${m[2].toLowerCase()}` : "";
}

/** Today's KPI priority: the most important KPI that is behind; else a goal with no data source (build a baseline); else none. */
export function priorityOf(snap: KpiSnapshot, checks: GoalCheck[]): KpiPriority | undefined {
  const kind = (k: string): string => (isFeedKey(k) ? "feed" : k);
  const behind = snap.values.filter((v) => v.ok === false && TASK[kind(v.key)]).sort((a, b) => (SEVERITY[kind(b.key)] ?? 0) - (SEVERITY[kind(a.key)] ?? 0));
  const v = behind[0];
  if (v) {
    const t = TASK[kind(v.key)](v);
    const goal = checks.find((c) => c.kpi?.key === v.key);
    return { key: `kpi:${v.key}`, line: `${goal ? `Goal "${goal.row.kpi}"` : v.label} is behind: measured ${v.display} against a target of ${v.target}${v.behindBy ? ` (gap: ${v.behindBy})` : ""}, so today's priority is: ${t.task}.`, ...t, ...(kind(v.key) === "feed" ? { honesty: feedHonesty(v) } : v.key === "decisions" ? { honesty: decisionsHonesty(v) } : {}) };
  }
  const gap = checks.find((c) => c.needsSource);
  if (gap) {
    const slug = gap.row.kpi.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
    return {
      key: `baseline:${slug}`,
      line: `Goal "${gap.row.kpi}" cannot be checked against reality yet (no read-only data source; the goals doc says current ${gap.row.current || "UNKNOWN"}, target ${gap.row.target || "not set"}), so today's priority is a baseline for it from the company's own records.`,
      task: `Build a first baseline for "${gap.row.kpi.slice(0, 80)}" from the company's own records`,
      done: `A baseline note in the company MIND: the best current figure for "${gap.row.kpi.slice(0, 80)}" from the company's own records with where each number came from (or UNKNOWN), and the exact read-only source that would measure it automatically.`,
      role: "cfo",
    };
  }
  return undefined;
}

// ------------------------------------------------------------------------------------------------ text
/** The status cell of one KPI: on target, behind (by how much), not judged (no numeric target), measured, or not read. */
export function statusOf(v: KpiValue): string {
  if (v.ok === true) return "on target";
  if (v.ok === false) return `behind${v.behindBy ? ` (${v.behindBy})` : ""}`;
  if (v.value === null) return "not read";
  if (v.judged === false) return v.target === "no target in the goals document" ? "not judged (no numeric target)" : "not judged yet (no data for the rate)";
  return "measured";
}

/** With no KPI behind: say so, and never claim "on target" for a KPI that has no target to be on. */
export function noPriorityLine(snap: KpiSnapshot): string {
  const open = snap.values.filter((v) => v.ok === undefined && v.value !== null && v.judged === false);
  return open.length
    ? `No measured KPI is behind its target. Not judged yet (no numeric target in the goals document, or no data for a rate): ${open.map((v) => v.label).join(", ")}; plan from the goals as usual and propose targets for these to the owner.`
    : "Every measured KPI is on target; plan from the goals as usual.";
}

/** The last snapshot's values, for the " (was N)" a changed KPI shows (snapshotDoc and kpiBrief must say the same thing). */
export interface PrevKpi { at: number; values: { key: string; value: number | null }[] }

function deltaOf(prev?: PrevKpi): (v: KpiValue) => string {
  const was = new Map((prev?.values ?? []).map((v) => [v.key, v.value]));
  return (v) => { const p = was.get(v.key); return typeof p === "number" && typeof v.value === "number" && p !== v.value ? ` (was ${p})` : ""; };
}

export function snapshotDoc(snap: KpiSnapshot, stamp: string, checks: GoalCheck[], pri: KpiPriority | undefined, missing: string[], prev?: PrevKpi, covered?: string): string {
  const delta = deltaOf(prev);
  return [
    `# KPI snapshot - ${snap.company} - ${stamp}`,
    "Read-only measure step of the company autopilot. Nothing was written to any data source; this document is the only write.",
    "## KPIs",
    "| KPI | Value | Target | Status | Source |",
    "|---|---|---|---|---|",
    ...snap.values.map((v) => `| ${v.label} | ${v.display.replace(/\|/g, "/")}${delta(v)} | ${v.target.replace(/\|/g, "/")} | ${statusOf(v)} | ${v.source.replace(/\|/g, "/")} |`),
    `## Goals vs reality (Company goals document)\n${checks.length ? checks.map((c) => `- ${c.line}`).join("\n") : "- The goals document has no KPI table or Measure lines to compare."}`,
    `## Today's priority\n${pri ? pri.line : noPriorityLine(snap)}`,
    missing.length ? `## Not measurable yet\nNo read-only source for: ${missing.join(", ")}. ${covered ? `No owner sign-in is asked for: the operator wires this (${covered}).` : "One setup ask is in the owner's daily digest."}` : "",
    snap.errors.length ? `## Read notes\n${snap.errors.slice(0, 8).map((e) => `- ${e}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

/**
 * What the planning CEO reads (and the KPI card's grader, as MEASURED FACTS): the snapshot in a few lines and today's priority.
 * Dec 15 2026 (MIND decision memo dfefc2eb, held 7.5/10): the snapshot document says "131 (was 134)", the memo quoted it, and the grader,
 * whose MEASURED block came from this brief without the "(was N)", marked "was 134" unverified. Both now carry the same delta.
 */
export function kpiBrief(snap: KpiSnapshot, pri: KpiPriority | undefined, docId?: string, prev?: PrevKpi): string {
  const delta = deltaOf(prev);
  return [
    `KPI snapshot${docId ? ` (MIND document ${docId})` : ""}, read this cycle:`,
    ...snap.values.map((v) => `- ${v.label}: ${v.display}${delta(v)}; target ${v.target}${v.ok === false ? `; BEHIND${v.behindBy ? ` by ${v.behindBy}` : ""}` : v.ok === true ? "; on target" : ""}`),
    pri ? `Today's KPI priority: ${pri.line}` : noPriorityLine(snap),
  ].join("\n");
}

/** The setup ask for the business numbers no source covers (classified "setup", topic "analytics": one per company, deduped). */
export function setupAskAction(company: string, missing: string[]): string {
  return `Connect a read-only analytics data source for ${company} so the autopilot can measure ${missing.slice(0, 4).join(", ")} (for example Vercel Web Analytics, PostHog or a restricted read-only Stripe key)`;
}

/** The business numbers the goals ask for that no source covers: the configured list, else the goal rows that need a source. */
export function missingOf(src: KpiSources, checks: GoalCheck[]): string[] {
  if (src.missing?.length) return src.missing;
  const out: string[] = [];
  for (const c of checks) if (c.needsSource) {
    const t = c.row.kpi.toLowerCase();
    const k = /revenue|paying|paid|mrr|donation/.test(t) ? "revenue" : /sign-?ups?|accounts?|users?|pilot/.test(t) ? "signups" : /visits?|traffic|views|conversion/.test(t) ? "traffic" : /subscriber|followers?/.test(t) ? "audience" : /leads?|customers?|orders?/.test(t) ? "leads and orders" : "";
    if (k && !out.includes(k)) out.push(k);
  }
  return out;
}
