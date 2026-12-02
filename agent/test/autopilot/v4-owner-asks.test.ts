// Autopilot v4: one setup ask per provider topic per OWNER. Before v4 every company's bots asked the same person to "connect a support
// mailbox" / "connect analytics" once per company, every cycle a new wording, and the setup queue grew from 22 to 33 (Dec 1-2 2026).
// The asks below are real ones from the Dec 2 2026 boards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queueApprovalTodo, runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, GroupCtx } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { classifyApproval, setupTopic } from "../../src/autopilot/core.ts";
import { OwnerGroups, cleanGroup } from "../../src/autopilot/owner.ts";

const BOTS: BotLite[] = [
  { id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_2", slug: "co-cfo", name: "CFO", purpose: "Finance and pricing" },
  { id: "b_3", slug: "co-support", name: "Support", purpose: "Support inbox" },
];
const NOW = Date.parse("2026-12-02T17:00:30Z"); // 12:00 New York

function fake(prefix: string) {
  const todos = new Map<string, Record<string, any>>();
  const comments = new Map<string, string[]>();
  const docs = new Map<string, { title: string; content: string; tags: string[] }>();
  let n = 0;
  const id = () => `${prefix}000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return a === "list" ? { projects: [{ project_id: "board", title: "Company Autopilot" }] } : { item_id: "board" };
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, v]) => ({ id: k, title: v.title })) };
    if (tool === "documents" && a === "get") { const d = docs.get(String(args.doc_id)); if (!d) throw new Error("404"); return { content: d.content }; }
    if (tool === "remember") { const k = id(); if (args.type === "document") docs.set(k, { title: String(args.title), content: String(args.content), tags: args.tags ?? [] }); return { id: k }; }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      switch (a) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": if (!t) throw new Error("404"); return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: "open", spec: args.spec ?? {}, created_at: new Date(NOW - 3_600_000 + n).toISOString(), updated_at: new Date(NOW).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "notes", "title", "description"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "start": t!.status = "in_progress"; return t;
        case "complete": t!.status = "done"; return t;
        case "comment": comments.set(String(args.todo_id), [...(comments.get(String(args.todo_id)) ?? []), String(args.body)]); return { ok: true };
        case "thread": return { comments: (comments.get(String(args.todo_id)) ?? []).map((body) => ({ body })) };
      }
    }
    throw new Error(`no route ${tool} ${a}`);
  }
  return { mind, todos, comments, docs };
}

const ask = (action: string, why = "") => ({ action, to: "the owner", draft: "", why });
const setupTodos = (f: ReturnType<typeof fake>) => [...f.todos.values()].filter((t) => t.spec.autopilot?.kind === "approval" && t.status !== "done");

test("provider topics: the 37 real Dec 2 setup asks fall into a handful of provider families", () => {
  const cases: [string, string][] = [
    ["** Connect a support mailbox", "support-mailbox"],
    ["Connect the Microsoft 365 mailbox to MIND (Settings > Apps > Microsoft 365) so the hourly inbox triage can read support email", "support-mailbox"],
    ["Set up a support inbox", "support-mailbox"],
    ["Connect a community reader (Discord, and a social reader for X/TikTok/Instagram comments) so the Reply drafts routine has anything to read", "community-channel"],
    ["** Connect a social scheduler / analytics source (Blotato, Buffer, or direct API access for X/Bluesky) so the engagement report can pull real reach", "community-channel"],
    ["Connect social platform APIs (LinkedIn, X) so engagement data comes through automatically instead of public scraping", "community-channel"],
    ["Connect a read-only analytics data source for Initech so the autopilot can measure signups, audience, revenue (for example Vercel Web Analytics, PostHog or a restricted read-only Stripe key)", "analytics"],
    ["connect billing/payment source", "finance-data"],
    ["Restore the Stripe read (or supply a current Stripe aggregate export) so the paying-account count can be reported weekly instead of UNKNOWN", "finance-data"],
    ["Connect financial data sources so the daily revenue/spend snapshot can report actuals — Zeffy (account access or export), Aplos (export or credentials)", "finance-data"],
    ["Reconnect GitHub in Apps (MIND Settings → Apps → GitHub → Reconnect)", "github"],
    ["Connect GitHub account to MIND", "github"],
    ["Connect GitHub in MIND Apps and grant mobile build/store read access (EAS / App Store Connect / Google Play Console / Firebase Crashlytics)", "dev-monitoring"],
    ["** Set up CI visibility and uptime monitoring", "dev-monitoring"],
    ["Connect Vercel API + error tracker for build health observability", "dev-monitoring"],
    ["connect a read-only Render status check and give the Build health routine Actions read access (or move CI checks to hooli-w-tests permanently)", "dev-monitoring"],
  ];
  for (const [a, topic] of cases) assert.equal(setupTopic(a), topic, a);
  assert.equal(classifyApproval({ action: "connect billing/payment source" }), "setup", "a billing source is a setup ask, not an owner decision");
  assert.equal(cleanGroup(" AC2 "), "ac2");
  assert.equal(cleanGroup("../etc"), undefined);
});

test("dedupe guard, one company: a second ask for the same provider is a note on the open ask, never a second ask", async () => {
  const f = fake("aa");
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v4-")), "u_co");
  const d = { mind: f.mind, store, projectId: "board" };
  const first = await queueApprovalTodo(d, { id: "routine:inbox", title: "routine inbox" }, BOTS[2], ask("Connect a support mailbox (Google or Microsoft 365) in MIND Apps"), "routine:2026-12-02T09");
  assert.ok(first);
  // the same bot, next cycle, new wording; and another bot of the company
  assert.equal(await queueApprovalTodo(d, { id: "routine:inbox", title: "routine inbox" }, BOTS[2], ask("Set up a support inbox"), "routine:2026-12-02T10"), undefined);
  assert.equal(await queueApprovalTodo(d, { id: "c1", title: "work" }, BOTS[0], ask("Configure support intake channel", "triage needs a source"), "cycle:2026-12-02T12"), undefined);
  assert.equal(await queueApprovalTodo(d, { id: "c1", title: "work" }, BOTS[0], ask("Configure support intake channel", "triage needs a source"), "cycle:2026-12-02T16"), undefined);
  assert.equal(setupTodos(f).length, 1, "still one ask");
  const notes = f.comments.get(first!) ?? [];
  assert.equal(notes.length, 2, "one note per new wording, a repeat adds nothing");
  assert.match(notes[1], /CEO \(co-ceo\) also needs this: Configure support intake channel Why: triage needs a source/);
  // the owner connects it (marks the ask done): the next request files a fresh ask
  f.todos.get(first!)!.status = "done";
  const again = await queueApprovalTodo(d, { id: "c2", title: "work" }, BOTS[0], ask("Connect a support mailbox"), "cycle:2026-12-03T08");
  assert.ok(again && again !== first);
});

test("dedupe guard, owner group: the owner's second company notes the request on the first company's ask; that company's cycle adds the note", async () => {
  const root = mkdtempSync(join(tmpdir(), "ap-v4g-"));
  const reg = new OwnerGroups(root);
  const fa = fake("aa"), fb = fake("bb");
  const sa = new AutopilotStore(root, "u_ac2"), sb = new AutopilotStore(root, "u_vandelay");
  const ga: GroupCtx = { reg, group: "jordan", owner: "u_ac2", company: "ACsquared", now: () => NOW };
  const gb: GroupCtx = { reg, group: "jordan", owner: "u_vandelay", company: "Vandelay", now: () => NOW };
  const home = await queueApprovalTodo({ mind: fa.mind, store: sa, projectId: "board", group: ga }, { id: "kpi-measure", title: "the KPI measure step" }, BOTS[0], ask("Connect a read-only analytics data source for ACsquared so the autopilot can measure new leads"), "cycle:2026-12-02T12");
  assert.ok(home);
  assert.equal(reg.ask("jordan", "analytics")?.todoId, home);
  // Vandelay's measure step and its CFO want analytics too: nothing is filed on Vandelay's board
  assert.equal(await queueApprovalTodo({ mind: fb.mind, store: sb, projectId: "board", group: gb }, { id: "kpi-measure", title: "the KPI measure step" }, BOTS[0], ask("Connect a read-only analytics data source for Vandelay so the autopilot can measure donations"), "cycle:2026-12-02T12"), undefined);
  assert.equal(await queueApprovalTodo({ mind: fb.mind, store: sb, projectId: "board", group: gb }, { id: "kpi-measure", title: "the KPI measure step" }, BOTS[0], ask("Connect a read-only analytics data source for Vandelay so the autopilot can measure donations"), "cycle:2026-12-02T16"), undefined);
  assert.equal(setupTodos(fb).length, 0);
  assert.equal(reg.ask("jordan", "analytics")?.notes.length, 1, "a repeat from the same company adds no second note");
  // A different provider is its own ask (Vandelay files the mailbox ask and becomes that topic's home)
  const mail = await queueApprovalTodo({ mind: fb.mind, store: sb, projectId: "board", group: gb }, { id: "r", title: "routine" }, BOTS[2], ask("Connect the Microsoft 365 mailbox to MIND"), "cycle:2026-12-02T12");
  assert.ok(mail);
  assert.equal(reg.ask("jordan", "support-mailbox")?.company, "Vandelay");
  // ACsquared's next cycle adds Vandelay's request to its open ask as one comment; a pre-existing duplicate on its board closes into it
  fa.docs.set("goals", { title: "Company goals", content: "# Company goals\n## Mission\nSell.\n" + "detail ".repeat(60), tags: [] });
  sa.set({ projectId: "board", goalsDocId: "goals" });
  const dup = await fa.mind("todos", { action: "create", project_id: "board", title: "Approval needed: Connect the AC2 support mailbox", spec: { autopilot: { kind: "approval", action: "Connect the AC2 support mailbox", to: "Jordan", bot: "co-support" } } }) as { todo_id: string };
  fa.todos.get(dup.todo_id)!.status = "blocked";
  const deps: CycleDeps = { company: "ACsquared", tz: "America/New_York", store: sa, mind: fa.mind, bots: () => BOTS, now: () => NOW, perCycle: 1, group: ga,
    async turn() { return { ok: true, threadId: "t", finalText: "nothing to do" }; } };
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  const c = (fa.comments.get(home!) ?? []).join("\n");
  assert.match(c, /asked for by Vandelay/);
  assert.match(c, /measure donations/);
  assert.equal(rep.setupNoted, 1);
  assert.equal(reg.ask("jordan", "analytics")?.notes.length, 0, "notes are added once");
  const d2 = fa.todos.get(dup.todo_id)!;
  assert.equal(d2.status, "done");
  assert.equal(d2.spec.autopilot.dismissed, "duplicate");
  assert.equal(d2.spec.autopilot.mergedInto, mail, "the AC2 mailbox ask merged into the owner's one mailbox ask (on Vandelay's board)");
  // the owner connects analytics (closes the home ask): the group forgets it, and the next company that needs it files a fresh ask
  fa.todos.get(home!)!.status = "done";
  await runCycle({ ...deps, now: () => NOW + 4 * 3_600_000 }, "cycle", new AbortController().signal);
  assert.equal(reg.ask("jordan", "analytics"), undefined);
  const fresh = await queueApprovalTodo({ mind: fb.mind, store: sb, projectId: "board", group: gb }, { id: "kpi-measure", title: "the KPI measure step" }, BOTS[0], ask("Connect a read-only analytics data source for Vandelay"), "cycle:2026-12-03T08");
  assert.ok(fresh);
  assert.equal(reg.ask("jordan", "analytics")?.company, "Vandelay");
});

test("dedupe guard: an ask the group knows but the approval key does not (an older or reclassified ask) still takes the note", async () => {
  const root = mkdtempSync(join(tmpdir(), "ap-v4h-"));
  const reg = new OwnerGroups(root);
  const f = fake("cc");
  const store = new AutopilotStore(root, "u_astra");
  const g: GroupCtx = { reg, group: "anthony", owner: "u_astra", company: "AstraHQ", now: () => NOW };
  // an ask filed before v4 (no "setup:support-mailbox" key in the store), registered when the company joined the group
  const old = await f.mind("todos", { action: "create", project_id: "board", title: "Approval needed: Set up a support inbox", spec: { autopilot: { kind: "approval", action: "Set up a support inbox", theme: "setup" } } }) as { todo_id: string };
  f.todos.get(old.todo_id)!.status = "blocked";
  reg.register("anthony", "support-mailbox", { owner: "u_astra", company: "AstraHQ", todoId: old.todo_id, at: NOW });
  assert.equal(await queueApprovalTodo({ mind: f.mind, store, projectId: "board", group: g }, { id: "r", title: "routine" }, BOTS[2], ask("Connect a support mailbox so triage can read it"), "routine:2026-12-02T11"), undefined);
  assert.equal(setupTodos(f).length, 1, "no second ask on the same board");
  assert.match((f.comments.get(old.todo_id) ?? []).join(""), /also needs this: Connect a support mailbox/);
});
