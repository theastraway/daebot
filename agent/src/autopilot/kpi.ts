// Company autopilot, the MEASURE step: every cycle reads 3 to 5 real KPIs for the company, READ-ONLY, files a dated KPI snapshot in the
// company MIND, compares it with the "Company goals" document and hands the plan step one priority ("goal X is behind by Y, so today's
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
  return out;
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
}

export interface KpiSnapshot { at: number; company: string; values: KpiValue[]; errors: string[] }

/** The bars the built-in KPIs are held to (the goals document may add its own targets; those are compared row by row). */
export const BARS = { deliverables7d: 5, grade: 8, decisions: 5, commits7d: 1 } as const;
/** Order of importance when two KPIs are behind: a site that is down beats everything. */
const SEVERITY: Record<string, number> = { site: 100, health: 90, grade: 70, decisions: 60, deliverables: 50, commits: 40, flags: 30 };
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

/** KPIs from the company's own board (always available): deliverables shipped and graded this week, owner decisions waiting. */
export function boardKpis(board: BoardItem[], now: number): KpiValue[] {
  const week = now - 7 * DAY;
  const work = board.filter((i) => !isApproval(i));
  const shipped = work.filter((i) => i.status === "done" && (i.updatedAt ?? 0) >= week && i.auto.kind === "work");
  const graded = work.filter((i) => i.auto.grade && typeof i.auto.grade.score === "number" && (i.updatedAt ?? 0) >= week);
  const avg = graded.length ? Math.round(graded.reduce((s, i) => s + i.auto.grade!.score, 0) / graded.length * 10) / 10 : null;
  const waiting = board.filter((i) => isApproval(i) && i.status !== "done" && !i.auto.decided && !i.auto.dismissed && !i.auto.handled && i.auto.theme !== "setup" && !i.auto.coveredBy);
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
export async function measure(d: KpiDeps, company: string, src: KpiSources, board: BoardItem[], signal: AbortSignal): Promise<KpiSnapshot> {
  const errors: string[] = [];
  const settled = await Promise.allSettled([
    readSites(d, src.sites ?? [], signal, errors),
    readHealth(d, src.health ?? [], signal, errors),
    readFlags(d, src.flags ?? [], signal, errors),
    readCommits(d, src.repos ?? [], signal, errors),
  ]);
  const ext = settled.map((s) => (s.status === "fulfilled" ? s.value : (errors.push(String((s.reason as Error)?.message ?? s.reason)), undefined))).filter((x): x is KpiValue => !!x);
  const feeds = await readFeeds(d, src.feeds ?? [], signal, errors).catch(() => [] as KpiValue[]);
  const all = [...ext, ...feeds, ...boardKpis(board, d.now())];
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

/** The goal KPIs of a "Company goals" document: the rows of its KPI table, or the "Measure:" line of each numbered goal. */
export function goalRows(text: string): GoalRow[] {
  const rows: GoalRow[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const h = cells(lines[i]).map((c) => c.toLowerCase());
    if (!lines[i].trim().startsWith("|") || !h.some((c) => /^kpi\b/.test(c))) continue;
    const ki = h.findIndex((c) => /^kpi\b/.test(c));
    const ci = h.findIndex((c) => /current/.test(c));
    const ti = h.findIndex((c) => /target/.test(c));
    for (let j = i + 1; j < lines.length && lines[j].trim().startsWith("|"); j++) {
      const c = cells(lines[j]);
      if (c.every((x) => /^:?-{2,}:?$/.test(x) || !x)) continue;
      if (c[ki]) rows.push({ kpi: c[ki].slice(0, 160), current: ci >= 0 ? (c[ci] ?? "").slice(0, 200) : "", target: ti >= 0 ? (c[ti] ?? "").slice(0, 200) : "" });
    }
    if (rows.length) return rows.slice(0, 12);
  }
  // No table: "## 1. <goal>" headings with a "Measure:" line.
  let goal = "";
  for (const l of lines) {
    const g = /^#{2,3}\s*\d+[.)]\s*(.+)$/.exec(l);
    if (g) { goal = g[1].trim(); continue; }
    const m = /^\s*[-*]?\s*Measure:\s*(.+)$/i.exec(l);
    if (m && goal) { rows.push({ kpi: goal.slice(0, 160), current: /current[^.]*?:\s*([^.]+)/i.exec(m[1])?.[1]?.trim().slice(0, 200) ?? "", target: m[1].trim().slice(0, 200) }); goal = ""; }
  }
  return rows.slice(0, 12);
}

/** Which measured KPI a goal row is about, or "source" when it needs a business number no read-only source gives yet. */
export function matchRow(row: GoalRow): string | "source" | undefined {
  const t = row.kpi.toLowerCase();
  if (/health|smoke|uptime|\bsite\b.*\b(up|live)\b|surfaces? (confirmed )?live/.test(t)) return "health";
  if (/feature flags?/.test(t)) return "flags";
  if (/decision/.test(t)) return "decisions";
  if (/commit|merge|release|deploy|shipp?ed\b/.test(t)) return "commits";
  if (/deliverable/.test(t)) return "deliverables";
  if (/sign-?ups?|accounts? created|new accounts|subscriber|revenue|\bvisits?\b|traffic|donation|paying|paid|leads?\b|followers?|orders?|customers?|\busers?\b|\bmrr\b|cac\b|pilot|views|conversion/.test(t)) return "source";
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
  const feeds = values.filter((v) => isFeedKey(v.key) && v.value !== null);
  for (const [rowRe, keyRe] of FEED_TOPICS) if (rowRe.test(t)) { const f = feeds.find((v) => keyRe.test(v.key)); if (f) return f; }
  return undefined;
}

export interface GoalCheck { row: GoalRow; kpi?: KpiValue; needsSource: boolean; line: string }

/** Every goal row set against what was measured. */
export function compareGoals(snap: KpiSnapshot, goalsText: string): GoalCheck[] {
  const byKey = new Map(snap.values.map((v) => [v.key, v]));
  return goalRows(goalsText).map((row) => {
    const m = matchRow(row);
    let k = m && m !== "source" ? byKey.get(m) : undefined;
    if (!k && m === "health") k = byKey.get("site");
    if (!k && m === "source") k = feedFor(row, snap.values);
    if (k && k.value !== null) {
      const state = k.ok === undefined ? "measured" : k.ok ? "on track" : `BEHIND${k.behindBy ? ` by ${k.behindBy}` : ""}`;
      return { row, kpi: k, needsSource: false, line: `${row.kpi}: measured ${k.display} (${k.source}); goal target ${row.target || k.target}; ${state}` };
    }
    if (m === "source") return { row, needsSource: true, line: `${row.kpi}: no read-only data source yet (goals doc says current ${row.current || "UNKNOWN"}, target ${row.target || "not set"})` };
    return { row, needsSource: false, line: `${row.kpi}: not measured automatically (goals doc says current ${row.current || "UNKNOWN"}, target ${row.target || "not set"})` };
  });
}

// ------------------------------------------------------------------------------------------------ priority
export interface KpiPriority { key: string; line: string; task: string; done: string; role: string }

const TASK: Record<string, (v: KpiValue) => { task: string; done: string; role: string }> = {
  site: (v) => ({ task: `Diagnose why a public site is down (${v.behindBy ?? v.display}) and write the exact fix steps`, done: "A diagnosis note in the company MIND: what is down, the likely cause from the company's own deploy records, the exact fix steps and who does them.", role: "cto" }),
  health: (v) => ({ task: `Find why a health check is failing (${v.display}) and write the exact fix steps`, done: "A diagnosis note in the company MIND: which check fails, the likely cause, the exact fix steps.", role: "cto" }),
  grade: (v) => ({ task: `Lift deliverable quality to 8/10: rework the lowest-graded deliverable this week (avg ${v.display})`, done: "The lowest-graded deliverable rewritten to pass the 8/10 quality gate, with every number sourced.", role: "ceo" }),
  decisions: (v) => ({ task: `Cut owner decisions waiting from ${v.value} to ${BARS.decisions}: one-page memos with a recommended pick for the top 3`, done: "Three one-page decision memos in the company MIND, each with options, a recommended pick and why; anything the team can decide in policy closed.", role: "ceo" }),
  deliverables: (v) => ({ task: `Unblock the board: finish the oldest blocked item so this week reaches ${BARS.deliverables7d} shipped deliverables (now ${v.value})`, done: "The oldest blocked board item finished as a deliverable, or its blocker written down with the exact next step.", role: "coo" }),
  commits: () => ({ task: "Write the next shippable product change as a spec the engineers can build this week (no commits in 7 days)", done: "A spec in the company MIND: the change, why it moves a goal, acceptance checks.", role: "cto" }),
  flags: (v) => ({ task: `Review which feature flags to turn on next toward the goals (${v.display})`, done: "A flag plan in the company MIND: each off flag, what it unlocks, what must be true first.", role: "cto" }),
};

/** Today's KPI priority: the most important KPI that is behind; else a goal with no data source (build a baseline); else none. */
export function priorityOf(snap: KpiSnapshot, checks: GoalCheck[]): KpiPriority | undefined {
  const behind = snap.values.filter((v) => v.ok === false && TASK[v.key]).sort((a, b) => (SEVERITY[b.key] ?? 0) - (SEVERITY[a.key] ?? 0));
  const v = behind[0];
  if (v) {
    const t = TASK[v.key](v);
    const goal = checks.find((c) => c.kpi?.key === v.key);
    return { key: `kpi:${v.key}`, line: `${goal ? `Goal "${goal.row.kpi}"` : v.label} is behind${v.behindBy ? ` by ${v.behindBy}` : ""} (measured ${v.display}, target ${v.target}), so today's priority is: ${t.task}.`, ...t };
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
export function snapshotDoc(snap: KpiSnapshot, stamp: string, checks: GoalCheck[], pri: KpiPriority | undefined, missing: string[], prev?: { at: number; values: { key: string; value: number | null }[] }): string {
  const was = new Map((prev?.values ?? []).map((v) => [v.key, v.value]));
  const delta = (v: KpiValue) => { const p = was.get(v.key); return typeof p === "number" && typeof v.value === "number" && p !== v.value ? ` (was ${p})` : ""; };
  return [
    `# KPI snapshot - ${snap.company} - ${stamp}`,
    "Read-only measure step of the company autopilot. Nothing was written to any data source; this document is the only write.",
    "## KPIs",
    "| KPI | Value | Target | Status | Source |",
    "|---|---|---|---|---|",
    ...snap.values.map((v) => `| ${v.label} | ${v.display.replace(/\|/g, "/")}${delta(v)} | ${v.target} | ${v.ok === undefined ? (v.value === null ? "not read" : "measured") : v.ok ? "on target" : `behind${v.behindBy ? ` (${v.behindBy})` : ""}`} | ${v.source.replace(/\|/g, "/")} |`),
    `## Goals vs reality (Company goals document)\n${checks.length ? checks.map((c) => `- ${c.line}`).join("\n") : "- The goals document has no KPI table or Measure lines to compare."}`,
    `## Today's priority\n${pri ? pri.line : "Every measured KPI is on target; plan from the goals as usual."}`,
    missing.length ? `## Not measurable yet\nNo read-only source for: ${missing.join(", ")}. One setup ask is in the owner's daily digest.` : "",
    snap.errors.length ? `## Read notes\n${snap.errors.slice(0, 8).map((e) => `- ${e}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

/** What the planning CEO reads: the snapshot in a few lines and today's priority. */
export function kpiBrief(snap: KpiSnapshot, pri: KpiPriority | undefined, docId?: string): string {
  return [
    `KPI snapshot${docId ? ` (MIND document ${docId})` : ""}, read this cycle:`,
    ...snap.values.map((v) => `- ${v.label}: ${v.display}; target ${v.target}${v.ok === false ? `; BEHIND${v.behindBy ? ` by ${v.behindBy}` : ""}` : ""}`),
    pri ? `Today's KPI priority: ${pri.line}` : "Every measured KPI is on target.",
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
