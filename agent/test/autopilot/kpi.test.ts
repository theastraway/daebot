// Company autopilot, the measure step: real KPIs each cycle, read-only, a dated snapshot in the company MIND, goals vs reality, and one
// KPI priority item on the board. The goals tables are real rows from the Nov 30 2026 company goals documents.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KPI_DOC_RETRY, runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { approvalKey, classifyApproval, setupTopic, toBoardItem } from "../../src/autopilot/core.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import {
  GH_READ_TOOLS, KPI_MAX, boardKpis, commitCount, cleanSources, compareGoals, ghRead, goalRows, matchRow, measure, missingOf, priorityOf, privateAddress, safeUrl, setupAskAction, snapshotDoc,
} from "../../src/autopilot/kpi.ts";
import type { KpiDeps, KpiSnapshot } from "../../src/autopilot/kpi.ts";

const NOW = Date.parse("2026-12-01T13:00:30Z"); // 8:00 New York
const DAY = 86_400_000;

const HOOK_GOALS = `# Company goals
Status: PROPOSED by the CEO bot.
## Weekly KPIs (a table: KPI, current value or UNKNOWN, target)

| KPI | Current value | Target (weekly, by Feb 2027) |
|---|---|---|
| /api/health + smoke checks passing | Last recorded ok on Nov 11 2026; today UNKNOWN | 100% of weekly checks pass |
| Free accounts created | UNKNOWN (no funnel data) | baseline by Jan 15, then set with owner |
| Revenue | UNKNOWN; checkout flags off per Nov 11 record | $0 while free-only stands |
| Open decisions waiting on Andrew | 5+ known | ≤2 by Feb 27, each with a decision doc |

## Constraints
none`;

const MFS_GOALS = `# Company goals
Status: PROPOSED by the launch pipeline from the venture brief.

## 1. Two active pilot research users
Why: demand proof comes from weekly use
Measure: two pilot research users using a workflow at least weekly by Dec 31 2026
## 2. Weekly corpus refresh
Measure: corpus refreshed every week`;

// ------------------------------------------------------------------------------------------------ safety
test("safeUrl takes only public https names; privateAddress catches every inside range", () => {
  assert.equal(safeUrl("https://hookandhalf.com/api/health"), "https://hookandhalf.com/api/health");
  for (const bad of ["http://hookandhalf.com", "https://127.0.0.1/", "https://[::1]/", "https://localhost/", "https://db.internal/x", "https://a.b:8443/", "https://u:p@hookandhalf.com/", "file:///etc/passwd", "ftp://x.com", 42, "https://intranet"]) {
    assert.equal(safeUrl(bad), undefined, String(bad));
  }
  for (const ip of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "172.16.5.4", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) assert.equal(privateAddress(ip), true, ip);
  for (const ip of ["76.76.21.21", "216.24.57.1", "2606:4700::6810:84e5"]) assert.equal(privateAddress(ip), false, ip);
});

test("cleanSources drops unsafe URLs, bad repo names and unknown fields; caps the lists", () => {
  const c = cleanSources({ sites: [{ label: "Site", url: "https://hookandhalf.com" }, "https://169.254.169.254/", "http://x.com", { url: "https://wickandedge.com" }], health: [{ url: "https://localhost/h" }], repos: ["theastraway/hook-and-half", "../etc", "a b/c"], evil: true, missing: ["signups", "", 3] });
  assert.deepEqual(c, { sites: [{ label: "Site", url: "https://hookandhalf.com/" }, { label: "wickandedge.com", url: "https://wickandedge.com/" }], repos: ["theastraway/hook-and-half"], missing: ["signups"] });
  assert.deepEqual(cleanSources("nope"), {});
});

test("ghRead refuses every tool that is not a read tool, before any request", async () => {
  let calls = 0;
  const d: KpiDeps = { fetch: (async () => { throw new Error("no"); }) as typeof fetch, now: () => NOW, mindRest: async () => { calls++; return { ok: true, text: "[]" }; } };
  for (const t of ["merge_pull_request", "create_or_update_file", "delete_file", "push_files", "issue_write", "create_branch"]) {
    await assert.rejects(ghRead(d, "srv", t, {}), /refused/);
  }
  assert.equal(calls, 0);
  assert.deepEqual([...GH_READ_TOOLS].sort(), ["list_commits", "list_releases", "search_commits", "search_issues", "search_pull_requests"]);
});

test("commitCount reads total_count from a search reply cut off at 20 KB, and falls back to counting shas", async () => {
  const cut = '{"total_count":21,"incomplete_results":false,"items":[{"sha":"9b1d' + "x".repeat(20_000);
  const d1: KpiDeps = { fetch: fetch, now: () => NOW, mindRest: async () => ({ ok: true, is_error: false, text: cut.slice(0, 20_000) }) };
  assert.deepEqual(await commitCount(d1, "srv", "theastraway/MINDapp", "2026-11-24T00:00:00Z"), { count: 21, atLeast: false });
  const sha = (n: number) => String(n).padStart(40, "a");
  const list = "[" + [1, 2, 3].map((n) => `{"sha":"${sha(n)}","node_id":"C_${n}","commit":{"message":"${"m".repeat(9000)}"}}`).join(",");
  const d2: KpiDeps = { fetch: fetch, now: () => NOW, mindRest: async (_m, _p, body) => ((body as { name: string }).name === "search_commits" ? { ok: true, is_error: true, text: "rate limited" } : { ok: true, is_error: false, text: list.slice(0, 20_000) }) };
  assert.deepEqual(await commitCount(d2, "srv", "theastraway/earthmind", "2026-11-24T00:00:00Z"), { count: 3, atLeast: true });
});

test("the setup ask is classified setup, topic analytics (one per company in the digest, never an owner decision)", () => {
  const a = setupAskAction("HookAndHalf", ["signups", "revenue"]);
  assert.equal(classifyApproval({ action: a }), "setup");
  assert.equal(setupTopic(a), "analytics");
});

// ------------------------------------------------------------------------------------------------ goals
test("goalRows reads a KPI table, or the Measure line of each numbered goal", () => {
  const t = goalRows(HOOK_GOALS);
  assert.equal(t.length, 4);
  assert.deepEqual(t[1], { kpi: "Free accounts created", current: "UNKNOWN (no funnel data)", target: "baseline by Jan 15, then set with owner" });
  assert.equal(matchRow(t[0]), "health");
  assert.equal(matchRow(t[1]), "source");
  assert.equal(matchRow(t[2]), "source");
  assert.equal(matchRow(t[3]), "decisions");
  const m = goalRows(MFS_GOALS);
  assert.deepEqual(m.map((r) => r.kpi), ["Two active pilot research users", "Weekly corpus refresh"]);
  assert.equal(matchRow(m[0]), "source");
});

// ------------------------------------------------------------------------------------------------ measuring
function deps(o: { pages?: Record<string, { status: number; body: string }>; dns?: Record<string, string[]>; commits?: number; noGithub?: boolean; requests?: string[] }): KpiDeps {
  return {
    now: () => NOW,
    resolve: async (h) => o.dns?.[h] ?? ["76.76.21.21"],
    fetch: (async (u: string, init?: RequestInit) => {
      o.requests?.push(`${init?.method ?? "GET"} ${u}`);
      const p = o.pages?.[u];
      if (!p) throw new Error("connect ECONNREFUSED");
      return new Response(p.body, { status: p.status });
    }) as typeof fetch,
    mindRest: async (method, path, body) => {
      o.requests?.push(`MIND ${method} ${path}${body ? ` ${(body as { name: string }).name}` : ""}`);
      if (path === "/mcp/servers") return { servers: o.noGithub ? [] : [{ id: "srv_gh", name: "github", integration: "github", enabled: true }] };
      return { ok: true, is_error: false, text: JSON.stringify(Array.from({ length: o.commits ?? 0 }, (_, i) => ({ sha: String(i) }))) };
    },
  };
}

const item = (id: string, o: Record<string, unknown>) => toBoardItem({ todo_id: id, title: id, status: "open", updated_at: new Date(NOW - DAY).toISOString(), created_at: new Date(NOW - 2 * DAY).toISOString(), ...o })!;

test("measure: sites, health, flags and GitHub commits, read-only, plus the board; at most 5 KPIs", async () => {
  const requests: string[] = [];
  const d = deps({
    requests, commits: 4,
    pages: {
      "https://hookandhalf.com/": { status: 200, body: "<html>" },
      "https://hookandhalf.com/api/health": { status: 200, body: '{"status":"ok"}' },
      "https://gokobe.ai/api/config": { status: 200, body: '{"demo":false,"auth_required":true,"inline_jobs":true,"early_access_open":true,"plan_ready":false,"platforms":[]}' },
    },
  });
  const board = [
    item("a", { status: "done", spec: { autopilot: { kind: "work", grade: { score: 8.5, errors: 0, unverified: 0, reasons: [], attempt: 1, passed: true } } } }),
    item("b", { status: "blocked", spec: { autopilot: { kind: "work", grade: { score: 6.5, errors: 0, unverified: 1, reasons: [], attempt: 2, passed: false } } } }),
    ...["1", "2", "3", "4"].map((n) => item(`s${n}`, { status: "done", spec: { autopilot: { kind: "work" } } })),
  ];
  const snap = await measure(d, "Co", cleanSources({ sites: ["https://hookandhalf.com"], health: ["https://hookandhalf.com/api/health"], flags: ["https://gokobe.ai/api/config"], repos: ["theastraway/hook-and-half"] }), board, new AbortController().signal);
  assert.ok(snap.values.length <= KPI_MAX);
  const by = Object.fromEntries(snap.values.map((v) => [v.key, v]));
  assert.equal(by.site.ok, true);
  assert.equal(by.health.ok, true);
  assert.equal(by.flags.value, 3);
  assert.match(by.flags.display, /3 of 5 on \(auth_required, inline_jobs, early_access_open\)/);
  assert.equal(by.commits.value, 4);
  // 7 KPIs exist; the cap drops the board KPIs that are on target (deliverables 5 of 5, decisions 0), never one that is behind
  assert.deepEqual(snap.values.map((v) => v.key), ["site", "health", "flags", "commits", "grade"]);
  assert.ok(by.grade, "the grade (7.5, behind) is kept");
  assert.equal(by.grade.ok, false);
  // read-only: only GETs to the sites, and only the list_commits read tool through MIND
  assert.ok(requests.every((r) => r.startsWith("GET https://") || r === "MIND GET /mcp/servers" || /^MIND POST \/mcp\/servers\/srv_gh\/tools\/call (search_commits|list_commits)$/.test(r)), requests.join("\n"));
});

test("measure: a public name that resolves inside is never fetched; a down site and no GitHub are notes, not errors", async () => {
  const requests: string[] = [];
  const d = deps({ requests, noGithub: true, dns: { "evil.example.com": ["10.0.0.5"] }, pages: {} });
  const snap = await measure(d, "Co", cleanSources({ sites: ["https://evil.example.com", "https://wickandedge.com"], repos: ["theastraway/wick-and-edge"] }), [], new AbortController().signal);
  assert.ok(!requests.some((r) => r.includes("evil.example.com")), "never fetched");
  const site = snap.values.find((v) => v.key === "site")!;
  assert.equal(site.value, 0);
  assert.equal(site.ok, false);
  assert.match(snap.errors.join(" "), /public address/);
  assert.equal(snap.values.find((v) => v.key === "commits")!.value, null);
});

test("boardKpis: deliverables this week, average grade, owner decisions waiting (setup asks are not decisions)", () => {
  const board = [
    ...["1", "2"].map((n) => item(`d${n}`, { status: "done", spec: { autopilot: { kind: "work" } } })),
    item("old", { status: "done", updated_at: new Date(NOW - 9 * DAY).toISOString(), spec: { autopilot: { kind: "work" } } }),
    ...["1", "2", "3", "4", "5", "6"].map((n) => item(`q${n}`, { title: `Approval needed: step ${n}`, status: "blocked", spec: { autopilot: { kind: "approval" } } })),
    item("s", { title: "Approval needed: Connect Stripe", status: "blocked", spec: { autopilot: { kind: "approval", theme: "setup" } } }),
  ];
  const k = Object.fromEntries(boardKpis(board, NOW).map((v) => [v.key, v]));
  assert.equal(k.deliverables.value, 2);
  assert.equal(k.deliverables.behindBy, "3 short");
  assert.equal(k.decisions.value, 6);
  assert.equal(k.decisions.behindBy, "1 over");
  assert.equal(k.grade.value, null);
});

test("priority: a down site beats everything; else a goal with no source gets a baseline; the line says goal X is behind by Y, so Z", () => {
  const snap = (values: KpiSnapshot["values"]): KpiSnapshot => ({ at: NOW, company: "Co", values, errors: [] });
  const down = snap([
    { key: "site", label: "Public site up", value: 0, display: "0 of 1 up", target: "all 1 up", ok: false, behindBy: "1 down: hookandhalf.com", source: "x" },
    { key: "decisions", label: "Owner decisions waiting", value: 9, display: "9", target: "5 or fewer", ok: false, behindBy: "4 over", source: "x" },
  ]);
  const p = priorityOf(down, compareGoals(down, HOOK_GOALS))!;
  assert.equal(p.key, "kpi:site");
  assert.match(p.line, /^Goal "\/api\/health \+ smoke checks passing" is behind by 1 down: hookandhalf.com .*so today's priority is: Diagnose why a public site is down/);
  const fine = snap([{ key: "site", label: "Public site up", value: 1, display: "1 of 1 up", target: "all 1 up", ok: true, source: "x" }]);
  const checks = compareGoals(fine, HOOK_GOALS);
  const b = priorityOf(fine, checks)!;
  assert.equal(b.key, "baseline:free-accounts-created");
  assert.match(b.line, /Goal "Free accounts created" cannot be checked against reality yet/);
  assert.deepEqual(missingOf({}, checks), ["signups", "revenue"]);
  assert.deepEqual(missingOf({ missing: ["donations"] }, checks), ["donations"]);
  assert.equal(priorityOf(fine, []), undefined);
  const doc = snapshotDoc(down, "2026-12-01 08:00", compareGoals(down, HOOK_GOALS), p, ["signups"], { at: NOW - DAY, values: [{ key: "decisions", value: 7 }] });
  assert.match(doc, /# KPI snapshot - Co - 2026-12-01 08:00/);
  assert.match(doc, /\| Owner decisions waiting \| 9 \(was 7\) \|/);
  assert.match(doc, /## Today's priority\nGoal "/);
  assert.match(doc, /No read-only source for: signups/);
});

// ------------------------------------------------------------------------------------------------ in the cycle
const BOTS: BotLite[] = [
  { id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_2", slug: "co-cfo", name: "CFO", purpose: "Finance and pricing" },
  { id: "b_3", slug: "co-cto", name: "CTO", purpose: "Engineering and the site" },
];

function fake() {
  const todos = new Map<string, Record<string, any>>();
  const docs = new Map<string, { title: string; content: string; tags: string[] }>();
  const entries: { title: string; content: string }[] = [];
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return { projects: [{ project_id: "board", title: "Company Autopilot" }] };
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, v]) => ({ id: k, title: v.title })) };
    if (tool === "documents" && a === "get") { const d = docs.get(String(args.doc_id)); if (!d) throw new Error("404"); return { content: d.content }; }
    if (tool === "remember") { const k = id(); if (args.type === "document") docs.set(k, { title: String(args.title), content: String(args.content), tags: args.tags ?? [] }); else entries.push({ title: String(args.title), content: String(args.content) }); return { id: k }; }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      switch (a) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: "open", spec: args.spec ?? {}, created_at: new Date(NOW - 60_000 + n).toISOString(), updated_at: new Date(NOW).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "notes", "title", "description"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "start": t!.status = "in_progress"; return t;
        case "complete": t!.status = "done"; return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`no route ${tool} ${a}`);
  }
  return { mind, todos, docs, entries };
}

test("a cycle with the measure step on: snapshot filed, one KPI priority item delegated first, one setup ask, the log cites both", async () => {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "kpi-")), "Co");
  f.docs.set("goals", { title: "Company goals", content: HOOK_GOALS, tags: [] });
  store.set({ projectId: "board", goalsDocId: "goals", kpi: cleanSources({ sites: ["https://hookandhalf.com"], health: ["https://hookandhalf.com/api/health"], repos: ["theastraway/hook-and-half"] }) });
  // something already open so the CEO does not plan: the KPI item must still appear and be picked first
  for (const t of ["Draft a content calendar", "Write the FAQ", "Price sheet"]) await f.mind("todos", { action: "create", project_id: "board", title: t, spec: { autopilot: { kind: "work", role: "co-cfo", value: 3, effort: 3 } } });
  const turns: { botId: string; thread: string; text: string }[] = [];
  const d = deps({ commits: 2, pages: { "https://hookandhalf.com/": { status: 200, body: "ok" }, "https://hookandhalf.com/api/health": { status: 503, body: '{"status":"down"}' } } });
  const cd: CycleDeps = {
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => NOW, perCycle: 1, kpi: true,
    fetchImpl: d.fetch, resolve: d.resolve, mindRest: d.mindRest,
    async turn(botId, thread, text): Promise<TurnOut> { turns.push({ botId, thread, text }); return { ok: true, threadId: "t", finalText: "```markdown\n# Diagnosis\n" + "The health endpoint answers 503. ".repeat(20) + "\n```\n```autopilot\nRESULT: done\nSUMMARY: diagnosis written\n```" }; },
  };
  const r = await runCycle(cd, "cycle", new AbortController().signal);
  assert.equal(r.summary.startsWith("error"), false, r.summary);
  // the snapshot
  const snapDoc = [...f.docs].find(([, v]) => v.tags.includes("kpi-snapshot"));
  assert.ok(snapDoc, "a KPI snapshot document is filed");
  assert.equal(snapDoc![1].title, "KPI snapshot Co 2026-12-01 08:00");
  assert.match(snapDoc![1].content, /Health checks passing \| 0 of 1 passing/);
  assert.match(snapDoc![1].content, /Free accounts created: no read-only data source yet/);
  assert.equal(r.kpiDocId, snapDoc![0]);
  assert.equal(store.data.kpiLast?.docId, snapDoc![0]);
  // the KPI item: made for the failing health check, cites the snapshot, delegated this cycle ahead of the older items
  const kpiItem = [...f.todos.values()].find((t) => t.spec?.autopilot?.kpi === "kpi:health")!;
  assert.ok(kpiItem, "a KPI priority item is on the board");
  assert.match(kpiItem.description, /^KPI: Goal "\/api\/health \+ smoke checks passing" is behind by 1 failing/);
  assert.match(kpiItem.description, new RegExp(`KPI snapshot: MIND document ${snapDoc![0]}`));
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].todoId, kpiItem.todo_id);
  assert.equal(r.items[0].bot, "co-cto");
  // one setup ask for the business numbers the goals need
  const asks = [...f.todos.values()].filter((t) => /^Approval needed: Connect a read-only analytics data source for Co/.test(t.title));
  assert.equal(asks.length, 1);
  assert.match(asks[0].title, /signups, revenue/);
  // the cycle log cites the snapshot and the priority
  const log = f.entries.find((e) => e.title.startsWith("Company autopilot cycle Co"))!;
  assert.match(log.content, new RegExp(`Measure step: KPI snapshot MIND document ${snapDoc![0]}\\. Goal "/api/health`));
  assert.match(r.summary, /KPI snapshot: \d KPIs read, 1 KPI priority item planned/);

  // the next cycle (same hour forced): a new snapshot, but no second item for the same priority and no second setup ask
  const r2 = await runCycle({ ...cd, now: () => NOW + 4 * 3_600_000 }, "cycle", new AbortController().signal, true);
  assert.equal(r2.summary.startsWith("error"), false, r2.summary);
  assert.equal([...f.todos.values()].filter((t) => t.spec?.autopilot?.kpi === "kpi:health").length, 1);
  assert.equal([...f.todos.values()].filter((t) => /^Approval needed: Connect a read-only analytics/.test(t.title)).length, 1);
  assert.equal([...f.docs.values()].filter((v) => v.tags.includes("kpi-snapshot")).length, 2);
  assert.match([...f.docs.values()].filter((v) => v.tags.includes("kpi-snapshot"))[1].content, /\(was \d+\)|Health checks passing/);
});

test("the measure step never breaks a cycle: every source failing still files a snapshot from the board", async () => {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "kpi-")), "Co");
  f.docs.set("goals", { title: "Company goals", content: MFS_GOALS, tags: [] });
  store.set({ projectId: "board", goalsDocId: "goals", kpi: cleanSources({ sites: ["https://down.example.com"] }) });
  for (const t of ["A", "B", "C"]) await f.mind("todos", { action: "create", project_id: "board", title: t, spec: { autopilot: { kind: "work", role: "co-cfo", value: 1, effort: 5 } } });
  const cd: CycleDeps = {
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => NOW, perCycle: 1, kpi: true,
    fetchImpl: (async () => { throw new Error("boom"); }) as unknown as typeof fetch, resolve: async () => { throw new Error("dns down"); },
    mindRest: async () => { throw new Error("MIND down"); },
    async turn(): Promise<TurnOut> { return { ok: true, threadId: "t", finalText: "```autopilot\nRESULT: done\nSUMMARY: ok\n```" }; },
  };
  const r = await runCycle(cd, "cycle", new AbortController().signal);
  assert.equal(r.summary.startsWith("error"), false, r.summary);
  assert.ok([...f.docs.values()].some((v) => v.tags.includes("kpi-snapshot")));
  assert.ok(r.kpiPriority, "the down site is today's priority");
});

test("a failed snapshot save is retried once; if it still fails the summary and the log say so (never silent)", async () => {
  KPI_DOC_RETRY.ms = 1;
  for (const failures of [1, 2]) {
    const f = fake();
    let left = failures;
    const mind: CycleDeps["mind"] = async (tool, args) => {
      if (tool === "remember" && args.type === "document" && ((args.tags ?? []) as string[]).includes("kpi-snapshot") && left > 0) { left--; throw new Error("MIND 502"); }
      return f.mind(tool, args);
    };
    const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "kpi-")), "Co");
    f.docs.set("goals", { title: "Company goals", content: MFS_GOALS, tags: [] });
    store.set({ projectId: "board", goalsDocId: "goals", kpi: cleanSources({ sites: ["https://down.example.com"] }) });
    for (const x of ["A", "B", "C"]) await f.mind("todos", { action: "create", project_id: "board", title: x, spec: { autopilot: { kind: "work", role: "co-cfo", value: 1, effort: 5 } } });
    const cd: CycleDeps = {
      company: "Co", tz: "America/New_York", store, mind, bots: () => BOTS, now: () => NOW, perCycle: 1, kpi: true,
      fetchImpl: (async () => { throw new Error("boom"); }) as unknown as typeof fetch, resolve: async () => { throw new Error("dns down"); },
      mindRest: async () => { throw new Error("MIND down"); },
      async turn(): Promise<TurnOut> { return { ok: true, threadId: "t", finalText: "```autopilot\nRESULT: done\nSUMMARY: ok\n```" }; },
    };
    const r = await runCycle(cd, "cycle", new AbortController().signal);
    assert.equal(r.summary.startsWith("error"), false, r.summary);
    const snaps = [...f.docs].filter(([, v]) => v.tags.includes("kpi-snapshot"));
    const log = f.entries.find((e) => e.title.startsWith("Company autopilot cycle Co"))!;
    if (failures === 1) {
      assert.equal(snaps.length, 1, "the retry files the snapshot");
      assert.equal(r.kpiDocId, snaps[0][0]);
      assert.equal(r.kpiDocError, undefined);
      assert.doesNotMatch(r.summary, /NOT saved/);
    } else {
      assert.equal(snaps.length, 0);
      assert.equal(r.kpiDocId, undefined);
      assert.match(r.kpiDocError ?? "", /MIND 502/);
      assert.match(r.summary, /KPI snapshot: \d KPIs? read, snapshot doc NOT saved/);
      assert.match(log.content, /snapshot document not saved: MIND 502/);
      assert.ok(r.kpiPriority, "the plan still runs on the measured values");
    }
  }
  KPI_DOC_RETRY.ms = 3_000;
});

test("missing sources: an open analytics ask gets one note instead of a second ask; a stale remembered ask is queued fresh", async () => {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "kpi-")), "Co");
  f.docs.set("goals", { title: "Company goals", content: HOOK_GOALS, tags: [] });
  store.set({ projectId: "board", goalsDocId: "goals" });
  for (const t of ["A", "B", "C"]) await f.mind("todos", { action: "create", project_id: "board", title: t, spec: { autopilot: { kind: "work", role: "co-cfo", value: 1, effort: 5 } } });
  await f.mind("todos", { action: "create", project_id: "board", title: "Approval needed: Connect a Stripe or analytics data source", spec: { autopilot: { kind: "approval", action: "Connect a Stripe or analytics data source", theme: "setup" } } });
  const comments: string[] = [];
  const mind = async (tool: string, args: Record<string, any>) => { if (tool === "todos" && args.action === "comment") comments.push(`${args.todo_id}|${args.body}`); return f.mind(tool, args); };
  const cd: CycleDeps = {
    company: "Co", tz: "America/New_York", store, mind, bots: () => BOTS, now: () => NOW, perCycle: 1, kpi: true,
    fetchImpl: (async () => { throw new Error("no"); }) as unknown as typeof fetch,
    async turn(): Promise<TurnOut> { return { ok: true, threadId: "t", finalText: "```autopilot\nRESULT: done\nSUMMARY: ok\n```" }; },
  };
  await runCycle(cd, "cycle", new AbortController().signal);
  await runCycle({ ...cd, now: () => NOW + 3_600_000 }, "cycle", new AbortController().signal, true);
  const asks = [...f.todos.values()].filter((t) => /^Approval needed: Connect a/.test(t.title));
  assert.equal(asks.length, 1, "no second ask");
  const notes = comments.filter((c) => c.includes("The KPI measure step needs this connection too: the company goals ask for signups, revenue"));
  assert.equal(notes.length, 1, "one note, not one per cycle");
  // the open ask is closed by the owner; the remembered key is stale: the next cycle queues the KPI ask itself
  asks[0].status = "done";
  store.noteApproval(approvalKey({ action: "setup:analytics", to: "", draft: "", why: "" }, "setup"), asks[0].todo_id);
  await runCycle({ ...cd, now: () => NOW + 2 * 3_600_000 }, "cycle", new AbortController().signal, true);
  assert.equal([...f.todos.values()].filter((t) => /^Approval needed: Connect a read-only analytics data source for Co/.test(t.title)).length, 1);
});
