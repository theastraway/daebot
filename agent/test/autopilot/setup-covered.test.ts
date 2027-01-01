// Dec 13 2026 (to-do b284c037): the owner batch listed 8 "Sign-ins only you can do"; several were connections the operator already had
// (a Stripe aggregate made on the operator's Mac, Astra's invoice totals). A setup ask is now checked against what is already connected
// (the company's live MIND apps and MCP servers, and the operator's kpi.covered notes) before it is filed, kept or listed, and an operator
// KPI export document is read like a feed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queueApprovalTodo, runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { coveredEntry, coveredTopics, setupTopic, SETUP_LABEL } from "../../src/autopilot/core.ts";
import { cleanSources, exportStamp, exportValues, EXPORT_MAX_AGE_MS } from "../../src/autopilot/kpi.ts";

const BOTS: BotLite[] = [
  { id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_2", slug: "co-cfo", name: "CFO", purpose: "Finance and pricing" },
];
const NOW = Date.parse("2026-12-13T17:00:30Z"); // 12:00 New York

function fake() {
  const todos = new Map<string, Record<string, any>>();
  const comments = new Map<string, string[]>();
  const docs = new Map<string, { title: string; content: string }>();
  let n = 0;
  const id = () => `dd000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return a === "list" ? { projects: [{ project_id: "board", title: "Company Autopilot" }] } : { item_id: "board" };
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, v]) => ({ id: k, title: v.title })) };
    if (tool === "documents" && a === "get") { const d = docs.get(String(args.doc_id)); if (!d) throw new Error("404"); return { content: d.content }; }
    if (tool === "remember") { const k = id(); if (args.type === "document") docs.set(k, { title: String(args.title), content: String(args.content) }); return { id: k }; }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      switch (a) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": if (!t) throw new Error("404"); return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: "open", spec: args.spec ?? {}, created_at: new Date(NOW - 3_600_000 + n).toISOString(), updated_at: new Date(NOW).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "notes", "title", "description"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "start": t!.status = "in_progress"; return t;
        case "complete": t!.status = "done"; t!.completion_note = args.notes; return t;
        case "comment": comments.set(String(args.todo_id), [...(comments.get(String(args.todo_id)) ?? []), String(args.body)]); return { ok: true };
        case "thread": return { comments: (comments.get(String(args.todo_id)) ?? []).map((body) => ({ body })) };
      }
    }
    throw new Error(`no route ${tool} ${a}`);
  }
  return { mind, todos, comments, docs };
}
const ask = (action: string) => ({ action, to: "the owner", draft: "", why: "" });
const openAsks = (f: ReturnType<typeof fake>) => [...f.todos.values()].filter((t) => t.spec.autopilot?.kind === "approval" && t.status !== "done");

test("covered topics: operator notes and live connections; a connection that needs a reconnect is still a real ask", () => {
  assert.deepEqual(coveredEntry("finance-data: weekly Stripe aggregate export by the operator"), { topic: "finance-data", note: "weekly Stripe aggregate export by the operator" });
  assert.equal(coveredEntry("stripe: done"), undefined, "only known setup topics");
  assert.equal(coveredEntry("analytics:"), undefined, "a note is required");
  const m = coveredTopics(["analytics: daily KPI export (invoices, site forms)"], [
    { provider: "github", ok: true }, { provider: "google", ok: false }, { provider: "blotato", ok: true }, { provider: "notion", ok: true },
  ]);
  assert.equal(m.get("analytics"), "daily KPI export (invoices, site forms)");
  assert.match(m.get("github")!, /github is connected/);
  assert.match(m.get("community-channel")!, /blotato/);
  assert.equal(m.has("support-mailbox"), false, "Google needs a reconnect: the mailbox ask stays");
  assert.equal(m.size, 3);
  const live = coveredTopics([], [{ provider: "vercel", ok: true }, { provider: "microsoft", ok: true, mail: false }]);
  assert.equal(live.has("analytics"), false, "a Vercel app gives the measure step no number: only an operator note covers analytics");
  assert.equal(live.has("support-mailbox"), false, "a calendar-only Microsoft app is not a mailbox");
  assert.equal(coveredTopics([], [{ provider: "google", ok: true, mail: true }]).has("support-mailbox"), true);
});

test("cleanSources keeps exports and covered, drops junk", () => {
  const s = cleanSources({ exports: true, covered: ["finance-data: Stripe aggregate", "  nonsense", 7, "x".repeat(300)], missing: [] });
  assert.equal(s.exports, true);
  assert.deepEqual(s.covered, ["finance-data: Stripe aggregate"]);
  assert.equal(cleanSources({ exports: "yes" }).exports, undefined);
});

test("export docs: newest title stamp, fenced JSON read like a feed, stale or broken exports are notes", () => {
  assert.equal(exportStamp("KPI export MIND 2026-12-13 12:30", "MIND"), "2026-12-13 12:30");
  assert.equal(exportStamp("KPI export MINDforScience 2026-12-13 12:30", "MIND"), undefined, "another company's export is never read");
  assert.equal(exportStamp("KPI snapshot MIND 2026-12-13 12:30", "MIND"), undefined);
  const body = "# KPI export\n\n```json\n{\"source\":\"Stripe\",\"window\":\"7d\",\"kpis\":[{\"key\":\"paying_accounts\",\"label\":\"Paying accounts (outside customers)\",\"value\":3},{\"key\":\"bad key\",\"value\":1},{\"key\":\"mrr_usd\",\"value\":\"12\"}]}\n```\n";
  const errors: string[] = [];
  const v = exportValues(body, "2026-12-13 12:30", NOW, errors);
  assert.equal(v.length, 1);
  assert.equal(v[0].key, "feed_paying_accounts");
  assert.equal(v[0].value, 3);
  assert.match(v[0].source, /Stripe \(read-only export, 2026-12-13 12:30 UTC\)/);
  assert.deepEqual(errors, []);
  const e2: string[] = [];
  assert.deepEqual(exportValues(body, "2026-12-01 00:00", Date.parse("2026-12-01T00:00:00Z") + EXPORT_MAX_AGE_MS + 1, e2), []);
  assert.match(e2[0], /older than 8 days/);
  const e3: string[] = [];
  assert.deepEqual(exportValues("no json here", "2026-12-13 12:30", NOW, e3), []);
  assert.match(e3[0], /no KPI JSON/);
});

test("queueApprovalTodo: a setup ask for a covered topic is never filed; other topics still are", async () => {
  const root = mkdtempSync(join(tmpdir(), "ap-cov-q-"));
  const f = fake();
  const st = new AutopilotStore(root, "u_mind");
  st.set({ kpi: cleanSources({ covered: ["finance-data: weekly Stripe aggregate export by the operator"] }) });
  const src = { id: "r", title: "routine" };
  assert.equal(await queueApprovalTodo({ mind: f.mind, store: st, projectId: "board" }, src, BOTS[1], ask("Restore the Stripe read (or supply a current Stripe aggregate export) so the paying-account count can be reported weekly instead of UNKNOWN"), "cycle:1"), undefined);
  assert.equal(openAsks(f).length, 0);
  // live connections passed by the cycle win too
  assert.equal(await queueApprovalTodo({ mind: f.mind, store: st, projectId: "board", covered: new Map([["github", "github is connected to the company MIND"]]) }, src, BOTS[0], ask("Connect GitHub account to MIND"), "cycle:1"), undefined);
  assert.ok(await queueApprovalTodo({ mind: f.mind, store: st, projectId: "board" }, src, BOTS[0], ask("Set up a support inbox"), "cycle:1"), "a mailbox nobody connected is still the owner's ask");
  assert.equal(openAsks(f).length, 1);
});

test("cycle: an open setup ask whose connection exists is closed as connected; the KPI step reads the export and files no analytics ask", async () => {
  const root = mkdtempSync(join(tmpdir(), "ap-cov-c-"));
  const f = fake();
  const st = new AutopilotStore(root, "u_mind");
  f.docs.set("goals", { title: "Company goals", content: "# Company goals\n## Mission\nGrow MIND.\n## KPIs\n| KPI | Current | Target |\n|---|---|---|\n| Paying accounts | unknown | 10 |\n" + "detail ".repeat(60) });
  f.docs.set("exp1", { title: "KPI export MIND 2026-12-12 12:00", content: "```json\n{\"source\":\"Stripe\",\"kpis\":[{\"key\":\"paying_accounts\",\"value\":1}]}\n```" });
  f.docs.set("exp2", { title: "KPI export MIND 2026-12-13 12:00", content: "```json\n{\"source\":\"Stripe\",\"kpis\":[{\"key\":\"paying_accounts\",\"value\":2}]}\n```" });
  st.set({ projectId: "board", goalsDocId: "goals", kpi: cleanSources({ exports: true, covered: ["finance-data: weekly Stripe aggregate export by the operator"] }) });
  const stripe = await f.mind("todos", { action: "create", project_id: "board", title: "Approval needed: Restore the Stripe read (or supply a current Stripe aggregate export)", spec: { autopilot: { kind: "approval", theme: "setup", action: "Restore the Stripe read (or supply a current Stripe aggregate export) so the paying-account count can be reported weekly", bot: "co-cfo" } } }) as { todo_id: string };
  f.todos.get(stripe.todo_id)!.status = "blocked";
  const gh = await f.mind("todos", { action: "create", project_id: "board", title: "Approval needed: Connect GitHub account to MIND", spec: { autopilot: { kind: "approval", theme: "setup", action: "Connect GitHub account to MIND", bot: "co-ceo" } } }) as { todo_id: string };
  f.todos.get(gh.todo_id)!.status = "blocked";
  const mail = await f.mind("todos", { action: "create", project_id: "board", title: "Approval needed: Set up a support inbox", spec: { autopilot: { kind: "approval", theme: "setup", action: "Set up a support inbox", bot: "co-ceo" } } }) as { todo_id: string };
  f.todos.get(mail.todo_id)!.status = "blocked";
  const rest = async (method: string, path: string): Promise<unknown> => {
    if (method === "GET" && path === "/integrations") return { providers: [{ provider: "github", connected: true }, { provider: "google", connected: false }] };
    if (method === "GET" && path === "/mcp/servers") return { servers: [] };
    throw new Error(`no route ${method} ${path}`);
  };
  const deps: CycleDeps = { company: "MIND", tz: "America/New_York", store: st, mind: f.mind, bots: () => BOTS, now: () => NOW, perCycle: 1, kpi: true, mindRest: rest as CycleDeps["mindRest"],
    fetchImpl: (async () => new Response("", { status: 404 })) as unknown as typeof fetch, resolve: async () => ["93.184.216.34"],
    async turn() { return { ok: true, threadId: "t", finalText: "nothing to do" }; } };
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  const s = f.todos.get(stripe.todo_id)!;
  assert.equal(s.status, "done");
  assert.equal(s.spec.autopilot.dismissed, "connected");
  assert.match(String(s.completion_note), /already connected, no sign-in needed: weekly Stripe aggregate export/);
  assert.equal(f.todos.get(gh.todo_id)!.spec.autopilot.dismissed, "connected", "GitHub is live in the company MIND");
  assert.equal(f.todos.get(mail.todo_id)!.status, "blocked", "no mailbox is connected: the owner's ask stays");
  assert.ok((rep.setupCovered ?? 0) >= 2);
  // the snapshot carries the NEWEST export's number, read-only
  const snap = [...f.docs.values()].find((d) => d.title.startsWith("KPI snapshot MIND"));
  assert.ok(snap, "snapshot filed");
  assert.match(snap!.content, /read-only export, 2026-12-13 12:00 UTC/);
  assert.ok(!openAsks(f).some((t) => /analytics data source/i.test(t.title)), "paying accounts are measured: no analytics ask");
});

// Dec 31 2026 (to-do 9fbcd1d5): the Dec 31 owner batch listed 13 sign-ins again. Four were feedback intake (Hook, Acme, MIND for Science, and
// Wick's contact-form Blob token) and fell into "other:" topics, which no kpi.covered note can match, so they came back every day.
test("feedback intake is its own setup topic, so an operator note covers it; mailbox and CI asks keep their topics", async () => {
  const cases: [string, string][] = [
    ["Connect a feedback channel", "feedback"],
    ["Enable one reachable feedback channel for Acme AI", "feedback"],
    ["Set up a feedback intake channel for MIND for Science", "feedback"],
    ["Request Jordan to authorize a Vercel Blob read token for the contact form", "feedback"],
    ["Decide whether to pause the Feedback triage routine or connect a feedback intake channel", "feedback"],
    ["Set up a support inbox", "support-mailbox"],
    ["** Connect a support mailbox or define the support channel for triage", "support-mailbox"],
    ["Connect the support inbox so customer feedback can be triaged", "support-mailbox"],
    ["Connect GitHub to this CTO bot for CI visibility", "dev-monitoring"],
    ["Connect social analytics so weekly reports include live reach, engagement and follower data", "community-channel"],
  ];
  for (const [a, topic] of cases) assert.equal(setupTopic(a), topic, a);
  assert.ok(SETUP_LABEL.feedback);
  assert.deepEqual(coveredEntry("feedback: hourly operator router files each contact-form message on this board"), { topic: "feedback", note: "hourly operator router files each contact-form message on this board" });
  const root = mkdtempSync(join(tmpdir(), "ap-cov-fb-"));
  const f = fake();
  const st = new AutopilotStore(root, "u_hook");
  st.set({ kpi: cleanSources({ covered: ["feedback: hourly operator router files each contact-form message on this board"] }) });
  const src = { id: "r", title: "routine" };
  assert.equal(await queueApprovalTodo({ mind: f.mind, store: st, projectId: "board" }, src, BOTS[0], ask("Connect a feedback channel"), "cycle:1"), undefined);
  assert.equal(openAsks(f).length, 0, "a covered feedback ask is never filed");
  assert.ok(await queueApprovalTodo({ mind: f.mind, store: st, projectId: "board" }, src, BOTS[0], ask("Set up a support inbox"), "cycle:1"), "the mailbox ask is a different topic and still filed");
});
