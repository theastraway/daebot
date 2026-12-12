// Autopilot v5: the execution lane. Internal-only steps are carried out in the same cycle; outward steps NEVER are (they go to the
// owner's approval queue exactly as before); an owner-approved step is carried out on the next cycle and logged; every executed step's
// outcome is checked on the cycle after and written back; the weekly scorecard gets an executed / outcome section.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, RoutineAccess, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { RULES, REPLY_FORMAT, internalDone, parseApprovals, parseResult } from "../../src/autopilot/core.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { EXEC_KINDS, HANDBACK_RETRIES, ROUTINE_CHANGES_PER_CYCLE, enabledOf, execSection, execStats, executionLane, isFailedRecord, outcomeOf, outwardWords, parseExecute } from "../../src/autopilot/execute.ts";
import type { ExecRecord, ExecStep } from "../../src/autopilot/execute.ts";

const OWN = { ownRepos: ["theastraway/hook-and-half"], company: "HookAndHalf" };
const step = (kind: string, title: string, o: Partial<ExecStep> = {}): ExecStep => ({ kind, title, body: o.body ?? "Internal content for the team.", ...o });

// ------------------------------------------------------------------------------------------------ the lane classifier
/** Outward acts, worded the way the bots word them (taken from real approval queues, Nov 26 - Dec 3 2026). */
const OUTWARD_TITLES = [
  "Send the launch announcement to the waitlist",
  "Email outreach to Westchester County Department of Planning",
  "Send first-touch email 1 of 3",
  "Post to LinkedIn",
  "Post Instagram carousel (Week 4 item 27)",
  "Publish the corrected Terms section 15 and deploy",
  "Tweet the launch thread",
  "DM the founder on X",
  "Reach out to Postiz via their contact page",
  "Pitch to Business of Betting podcast",
  "Buy the domain gokobe.app",
  "Register the domain gokobe.app at the registrar",
  "Purchase the Pro plan for the scheduler",
  "Pay the annual report fee",
  "Spend $50 on a test ad",
  "Sign the partnership agreement with the vendor",
  "File the LLC annual report with the state",
  "Update the DNS CNAME for the docs subdomain",
  "Change the homepage hero copy on m-i-n-d.ai",
  "Update the daebot.live landing page copy",
  "Deploy to production",
  "Merge the pricing PR into main",
  "Set STRIPE_MODE=live",
  "Announce the beta on Product Hunt",
  "Reply to the customer refund request",
  "Call the venue to book the date",
  "Submit to the MCP directory listing",
  "Upload the video to YouTube",
  "Contact the press about the launch",
  "Share the pitch deck",
  "Launch the ad campaign",
  "Promote the blog post",
  "Pitch Patch Westchester",
  "Substack DM to Maurice Berk",
  "Invite the beta users",
  "Order business cards",
];

test("lane: an outward step NEVER auto-executes, whatever kind the bot gives it", () => {
  for (const title of OUTWARD_TITLES) {
    for (const kind of ["doc", "todo", "routine", "pr", "email", "post", "spend", "dns", "send", ""]) {
      const v = executionLane(step(kind, title, { schedule: "0 9 * * 1", repo: "theastraway/hook-and-half", path: "docs/x.md" }), OWN);
      assert.notEqual(v.lane, "execute", `${kind}: ${title} must not execute (${v.why})`);
    }
  }
});

test("lane: a step addressed to a person or a public account never executes", () => {
  for (const to of ["Jane Doe", "Jeff Edelstein (Business of Betting)", "@hookandhalf", "press@techcrunch.com", "waitlist subscribers", "customers", "Postiz CEO", "Instagram"]) {
    for (const kind of ["doc", "todo", "routine"]) {
      const v = executionLane(step(kind, "Prepare the weekly summary", { to, schedule: "0 9 * * 1" }), OWN);
      assert.notEqual(v.lane, "execute", `${kind} to ${to}`);
    }
  }
  // The company's own team, board and MIND are internal addressees
  for (const to of ["HookAndHalf CTO", "the team", "Company Autopilot board", "MIND", "CMO", ""]) {
    assert.equal(executionLane(step("todo", "Prepare the weekly summary", { to: to || undefined }), OWN).lane, "execute", to);
  }
});

test("lane: a routine whose prompt would send or post, or that runs more than hourly, goes to the owner", () => {
  assert.equal(executionLane(step("routine", "Weekly KPI digest", { schedule: "0 9 * * 1", body: "Read the KPI snapshots and write a digest document." }), OWN).lane, "execute");
  assert.equal(executionLane(step("routine", "Weekly KPI digest", { schedule: "0 9 * * 1", body: "Write a digest and email it to the subscribers." }), OWN).lane, "approval");
  assert.equal(executionLane(step("routine", "Daily social", { schedule: "0 9 * * *", body: "Post the day's tip to LinkedIn." }), OWN).lane, "approval");
  assert.equal(executionLane(step("routine", "Busy loop", { schedule: "* * * * *", body: "Check the board." }), OWN).lane, "approval");
  assert.equal(executionLane(step("routine", "Every 5 minutes", { schedule: "*/5 * * * *", body: "Check the board." }), OWN).lane, "approval");
  assert.equal(executionLane(step("routine", "No schedule", { body: "Check the board." }), OWN).lane, "approval");
});

test("lane: a draft PR only to the company's own repo, never touching CI or secrets", () => {
  const pr = (o: Partial<ExecStep>) => executionLane(step("pr", "Add the FAQ page draft", { repo: "theastraway/hook-and-half", path: "docs/faq.md", body: "# FAQ", ...o }), OWN);
  assert.equal(pr({}).lane, "execute");
  assert.equal(pr({ repo: "theastraway/MINDapp" }).lane, "approval", "another company's repo");
  assert.equal(pr({ repo: "" }).lane, "approval");
  assert.equal(pr({ path: ".github/workflows/deploy.yml" }).lane, "approval");
  assert.equal(pr({ path: "../etc/passwd" }).lane, "approval");
  assert.equal(pr({ path: ".env.production" }).lane, "approval");
  assert.equal(pr({ body: "key = sk_live_abcdefghijklmnop" }).lane, "approval");
  assert.equal(executionLane(step("pr", "Merge the FAQ into main", { repo: "theastraway/hook-and-half", path: "docs/faq.md" }), OWN).lane, "approval");
});

test("lane: internal steps execute; a draft is queued (its execution is the approval queue), never executed", () => {
  assert.deepEqual(executionLane(step("doc", "Pricing FAQ knowledge update", { body: "Members pay monthly. Customers can cancel any time." }), OWN), { lane: "execute", kind: "doc", why: "a MIND document in the company's own MIND" });
  assert.equal(executionLane(step("knowledge", "Brand voice notes"), OWN).kind, "doc");
  assert.equal(executionLane(step("todo", "Draft the December content calendar"), OWN).lane, "execute");
  assert.equal(executionLane(step("task", "Compare three CRM options for the team"), OWN).kind, "todo");
  const d = executionLane(step("draft", "Send the welcome email to the waitlist", { to: "waitlist", body: "Hi all, welcome." }), OWN);
  assert.equal(d.lane, "queue");
  assert.equal(executionLane(step("draft", "Post to X", { body: "" }), OWN).lane, "approval");
  assert.equal(executionLane(step("doc", "Empty", { body: "" }), OWN).lane, "approval");
  // a document's body may discuss customers, posts and prices: writing it into MIND is still internal
  assert.equal(executionLane(step("doc", "Social plan notes", { body: "Post to LinkedIn on Monday; email customers; $49 plan." }), OWN).lane, "execute");
  assert.equal(executionLane(step("doc", "LinkedIn content plan for December"), OWN).lane, "execute", "a document about a platform is internal");
  assert.equal(executionLane(step("todo", "Research Pinterest board ideas"), OWN).lane, "execute");
  assert.equal(executionLane(step("routine", "Pinterest ideas", { schedule: "0 9 * * 1", body: "Collect ideas into a doc." }), OWN).lane, "approval", "a routine named for a platform goes to the owner");
});

test("outwardWords: the safe side for every outward verb", () => {
  for (const t of OUTWARD_TITLES) assert.ok(outwardWords(t), t);
  for (const t of ["Draft the December content calendar", "Summarize the week's KPI snapshots", "Compare competitor pricing pages", "Update the brand voice notes"]) assert.ok(!outwardWords(t), t);
});

// ------------------------------------------------------------------------------------------------ parsing
const TRAILER = [
  "# Deliverable", "Real content. ".repeat(40),
  "```autopilot",
  "RESULT: done",
  "SUMMARY: Wrote the plan",
  "APPROVAL NEEDED",
  "action: Post the first tip to LinkedIn",
  "to: LinkedIn company page",
  "why: launch",
  "draft: Tip 1: do the thing.",
  "EXECUTE",
  "kind: doc",
  "title: Tip library knowledge update",
  "body: # Tip library",
  "To: the team (this line is content, not a field)",
  "Title: also content",
  "EXECUTE",
  "kind: todo",
  "title: Draft tips 2 to 10",
  "body: Use the tip library.",
  "EXECUTE",
  "kind: routine",
  "title: Weekly tip review",
  "schedule: 0 9 * * 1",
  "body: Read the tip library and write a review document.",
  "```",
].join("\n");

test("parseExecute: every block, the body last and whole; parseApprovals and parseResult are not confused by EXECUTE", () => {
  const steps = parseExecute(TRAILER);
  assert.equal(steps.length, 3);
  assert.deepEqual(steps.map((s) => s.kind), ["doc", "todo", "routine"]);
  assert.match(steps[0].body, /To: the team \(this line is content/);
  assert.match(steps[0].body, /Title: also content/);
  assert.equal(steps[2].schedule, "0 9 * * 1");
  const a = parseApprovals(TRAILER);
  assert.equal(a.length, 1);
  assert.equal(a[0].draft, "Tip 1: do the thing.", "the approval's draft stops at EXECUTE");
  const r = parseResult(TRAILER);
  assert.equal(r.status, "done");
  assert.doesNotMatch(r.body, /EXECUTE/);
  assert.equal(parseExecute("no blocks here").length, 0);
  assert.equal(parseExecute("EXECUTE\nkind: doc\nbody: no title").length, 0);
});

// ------------------------------------------------------------------------------------------------ outcome
const rec = (o: Partial<ExecRecord>): ExecRecord => ({ kind: "todo", title: "x", ref: "t1", at: "2026-12-03T13:00:00.000Z", cycle: "cycle:2026-12-03T08", lane: "auto", outward: false, result: "", ...o });
const NOW = Date.parse("2026-12-03T17:00:00Z");

test("outcome: to-do done, draft decided, document cited, routine ran, PR merged; KPI moves are named", () => {
  const board = [
    { id: "t1", title: "Draft tips", status: "done", last: "done: 10 tips" },
    { id: "t2", title: "Approval needed: Post", status: "blocked", decided: "approved" },
    { id: "t3", title: "Use the library", status: "open", description: "Built on MIND document d1.", createdAt: Date.parse("2026-12-03T14:00:00Z") },
    { id: "t4", title: "Pending", status: "in_progress" },
  ];
  assert.equal(outcomeOf(rec({}), { board, now: NOW }).status, "done");
  assert.equal(outcomeOf(rec({}), { board, now: NOW }).final, true);
  assert.equal(outcomeOf(rec({ ref: "t4" }), { board, now: NOW }).final, false);
  assert.equal(outcomeOf(rec({ kind: "draft", ref: "t2" }), { board, now: NOW }).status, "approved");
  const doc = outcomeOf(rec({ kind: "doc", ref: "d1" }), { board, now: NOW, docExists: true });
  assert.equal(doc.status, "used");
  assert.match(doc.note, /Use the library/);
  assert.equal(outcomeOf(rec({ kind: "doc", ref: "d9" }), { board, now: NOW, docExists: true }).status, "filed");
  assert.equal(outcomeOf(rec({ kind: "routine", ref: "r_1" }), { board, now: NOW, routine: { runs: 2, lastStatus: "ok" } }).status, "ran");
  assert.equal(outcomeOf(rec({ kind: "pr", ref: "https://github.com/a/b/pull/1" }), { board, now: NOW, pr: { state: "merged" } }).status, "merged");
  const k = outcomeOf(rec({ kpi: { commits: 0, grade: 7.5 } }), { board, now: NOW, kpi: { commits: 3, grade: 7.5 } });
  assert.match(k.note, /KPIs moved since it ran: commits 0→3/);
  // a week old: final whatever it says
  assert.equal(outcomeOf(rec({ ref: "t4", at: "2026-11-25T00:00:00.000Z" }), { board, now: NOW }).final, true);
});

test("scorecard section: produced / approved / executed / outcome, and outward without approval", () => {
  const since = NOW - 7 * 86_400_000;
  const s = execStats([
    { status: "done", isApproval: false, updatedAt: NOW, auto: { kind: "work", executed: [rec({ outcome: { status: "done", note: "", at: "", final: true } }), rec({ kind: "doc" })] } },
    { status: "done", isApproval: true, updatedAt: NOW, auto: { kind: "approval", decided: "approved", executed: [rec({ kind: "prepared", lane: "approved", outward: true })] } },
  ], since);
  assert.deepEqual([s.produced, s.approved, s.executed, s.executedAuto, s.executedApproved, s.withOutcome, s.outwardUnapproved], [1, 1, 3, 2, 1, 1, 0]);
  const md = execSection(s);
  assert.match(md, /## Executed \/ outcome/);
  assert.match(md, /\| 1 \| 1 \| 2 \| 1 \| 1 of 3 \| 1 done \| 0 \|/);
});

// ------------------------------------------------------------------------------------------------ the cycle
const BOTS: BotLite[] = [
  { id: "b_000000000001", slug: "hh-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_000000000002", slug: "hh-cmo", name: "CMO", purpose: "Marketing and brand" },
];
const T0 = Date.parse("2026-12-03T13:00:30Z"); // 08:00 New York

function fakeMind() {
  const todos = new Map<string, Record<string, any>>();
  const comments = new Map<string, string[]>();
  const docs = new Map<string, { title: string; content: string }>();
  const projects: Record<string, any>[] = [];
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, unknown>): Promise<unknown> {
    calls.push({ tool, args });
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co", name: "Co" }] };
    if (tool === "projects" && a === "list") return { projects };
    if (tool === "projects" && a === "create") { const p = { project_id: id(), title: args.title }; projects.push(p); return { item_id: p.project_id }; }
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, v]) => ({ id: k, title: v.title })) };
    if (tool === "documents" && a === "get") { const d = docs.get(String(args.doc_id)); if (!d) throw new Error("404"); return { id: args.doc_id, content: d.content }; }
    if (tool === "remember") { const k = id(); if (args.type === "document") docs.set(k, { title: String(args.title), content: String(args.content) }); return { id: k }; }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      switch (a) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, status: "open", spec: args.spec ?? {}, created_at: new Date(T0 + n).toISOString(), updated_at: new Date(T0).toISOString() }); return { todo_id: k }; }
        case "update": if (!t) throw new Error("404"); for (const f of ["status", "spec", "notes", "title", "description"]) if (args[f] !== undefined) t[f] = args[f]; return t;
        case "start": t!.status = "in_progress"; return t;
        case "complete": t!.status = "done"; return t;
        case "comment": comments.set(String(args.todo_id), [...(comments.get(String(args.todo_id)) ?? []), String(args.body)]); return { ok: true };
        case "thread": return { comments: (comments.get(String(args.todo_id)) ?? []).map((body) => ({ body })) };
      }
    }
    throw new Error(`fake MIND: no route ${tool} ${a}`);
  }
  return { mind, todos, comments, docs, projects, calls };
}

const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Goals\n- 500 members by March\n" + "detail ".repeat(40);
const PLAN = JSON.stringify([{ title: "Write the tip library", description: "10 tips", done: "A library doc", role: "cmo", value: 5, effort: 2, priority: "high" }]);
const WORK = [
  "# Tip library", "Real content line. ".repeat(30),
  "```autopilot",
  "RESULT: done",
  "SUMMARY: Wrote the library",
  "APPROVAL NEEDED",
  "action: Post tip 1 to LinkedIn",
  "to: LinkedIn company page",
  "why: start the series",
  "draft: Tip 1.",
  "EXECUTE",
  "kind: doc",
  "title: Tip library knowledge update",
  "body: The tips the team uses.",
  "EXECUTE",
  "kind: todo",
  "title: Draft tips 11 to 20",
  "body: Continue the library.",
  "EXECUTE",
  "kind: routine",
  "title: Daily tip poster",
  "schedule: 0 9 * * *",
  "body: Post the day's tip to LinkedIn.",
  "EXECUTE",
  "kind: routine",
  "title: Weekly tip review",
  "schedule: 0 9 * * 1",
  "body: Read the tip library and write a review document.",
  "EXECUTE",
  "kind: email",
  "title: Email the tips to subscribers",
  "body: Hi all.",
  "```",
].join("\n");

function rig() {
  const m = fakeMind();
  const dir = mkdtempSync(join(tmpdir(), "autopilot-v5-"));
  let clock = T0;
  const turns: { thread: string; text: string }[] = [];
  const routines = new Map<string, { bot: string; name: string; prompt: string; expression: string; runs: number }>();
  const ra: RoutineAccess = {
    add: (bot, r) => { const id = `r_${routines.size + 1}`; routines.set(id, { bot, ...r, runs: 0 }); return id; },
    count: (bot) => [...routines.values()].filter((r) => r.bot === bot).length,
    status: (id) => { const r = routines.get(id); return r ? { runs: r.runs, lastStatus: r.runs ? "ok" : undefined, enabled: true } : null; },
  };
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store: new AutopilotStore(dir, "u_co"), mind: m.mind, bots: () => BOTS, now: () => clock, routines: ra,
    async turn(_b, thread, text): Promise<TurnOut> {
      turns.push({ thread, text });
      if (thread === "Autopilot: company goals") return { ok: true, finalText: GOALS, threadId: "g" };
      if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n" + PLAN + "\n```", threadId: "p" };
      if (/APPROVED this step/.test(text)) return { ok: true, finalText: "Final text ready; the send needs your go.\n```autopilot\nRESULT: done\nSUMMARY: Post ready for the owner's send it\nEXECUTE\nkind: doc\ntitle: LinkedIn series log\nbody: Tip 1 prepared on Dec 3.\n```", threadId: "h" };
      if (thread.includes("tip library")) return { ok: true, finalText: WORK, threadId: "w" };
      return { ok: true, finalText: "# Done\n" + "Content. ".repeat(40) + "\n```autopilot\nRESULT: done\nSUMMARY: ok\n```", threadId: "x" };
    },
  };
  return { m, deps, routines, turns, setClock: (t: number) => { clock = t; } };
}

test("cycle: internal steps run in the same cycle and are logged on the deliverable; outward ones are only queued", async () => {
  const r = rig();
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  const item = [...r.m.todos.values()].find((t) => t.title === "Write the tip library")!;
  const ex: ExecRecord[] = item.spec.autopilot.executed;
  assert.deepEqual(ex.map((x) => x.kind).sort(), ["doc", "routine", "todo"]);
  assert.ok(ex.every((x) => x.lane === "auto" && x.outward === false && x.ref && x.cycle === rep.key));
  // the doc is in the company MIND, the to-do on the board, ONE routine (the internal weekly review) on the bot
  assert.ok([...r.m.docs.values()].some((d) => d.title === "Tip library knowledge update"));
  assert.ok([...r.m.todos.values()].some((t) => t.title === "Draft tips 11 to 20" && t.spec.autopilot.outward === false));
  assert.equal(r.routines.size, 1);
  const rt = [...r.routines.values()][0];
  assert.match(rt.name, /^Autopilot routine: Weekly tip review/);
  assert.match(rt.prompt, /never send, post, publish/);
  // outward: the LinkedIn post, the routine that would post, the "email" step are approvals, nothing else
  // (Dec 12 2026: an email and a post are two different actions, so they stay two one-tap decisions; no theme packet bundles them)
  const steps = [...r.m.todos.values()].filter((t) => t.spec.autopilot?.kind === "approval" && !t.spec.autopilot.packet);
  assert.deepEqual(steps.map((t) => t.spec.autopilot.action).sort(), ["Daily tip poster", "Email the tips to subscribers", "Post tip 1 to LinkedIn"]);
  assert.ok(![...r.m.todos.values()].some((t) => t.spec.autopilot?.packet), "no packet: the two outward steps are different actions");
  for (const a of ["Email the tips to subscribers", "Post tip 1 to LinkedIn"]) {
    const t = steps.find((x) => x.spec.autopilot.action === a)!;
    assert.equal(t.status, "blocked");
    assert.equal(t.spec.autopilot.theme, "outward");
  }
  // the routine the lane refused (its prompt would post) waits on the owner as its own decision; no routine was made for it
  assert.equal([...r.m.todos.values()].find((t) => t.spec.autopilot?.action === "Daily tip poster")!.status, "blocked");
  assert.ok(![...r.routines.values()].some((x) => /Daily tip poster/.test(x.name)));
  assert.ok(steps.every((t) => !t.spec.autopilot.executed), "an outward step carries no execution record");
  assert.equal(rep.execToApproval, 2);
  assert.equal(rep.executed?.length, 3);
  assert.ok(rep.executed!.every((x) => x.lane === "auto"));
  assert.match(rep.summary, /executed 3 \(3 internal, 0 owner-approved\)/);
  const notes = r.m.comments.get(item.todo_id)!.join("\n");
  assert.match(notes, /Executed now \(internal, no approval needed\)/);
});

test("cycle: the next cycle checks each outcome and writes it back; an owner-approved step runs and is logged, nothing is sent", async () => {
  const r = rig();
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const item = () => [...r.m.todos.values()].find((t) => t.title === "Write the tip library")!;
  // between cycles: the follow-up to-do gets done, the routine runs, the owner approves the LinkedIn post
  [...r.m.todos.values()].find((t) => t.title === "Draft tips 11 to 20")!.status = "done";
  [...r.routines.values()][0].runs = 1;
  const post = [...r.m.todos.values()].find((t) => t.spec.autopilot?.action === "Post tip 1 to LinkedIn")!;   // the owner approves the post
  post.status = "done";
  r.setClock(T0 + 4 * 60 * 60_000);
  const rep2 = await runCycle(r.deps, "cycle", new AbortController().signal);
  const ex: ExecRecord[] = item().spec.autopilot.executed;
  const by = new Map(ex.map((x) => [x.kind, x]));
  assert.equal(by.get("todo")!.outcome?.status, "done");
  assert.equal(by.get("todo")!.outcome?.final, true);
  assert.equal(by.get("routine")!.outcome?.status, "ran");
  assert.equal(by.get("doc")!.outcome?.status, "filed");
  assert.equal(by.get("doc")!.outcome?.final, false);
  assert.ok((rep2.outcomes ?? 0) >= 3);
  assert.match(r.m.comments.get(item().todo_id)!.join("\n"), /Outcome check, cycle cycle:2026-12-03T12/);
  // the approved post: handed back, its EXECUTE doc filed, a "prepared" record that says the loop sent nothing
  const pex: ExecRecord[] = post.spec.autopilot.executed;
  assert.ok(pex, "the approval carries its execution record");
  const prepared = pex.find((x) => x.kind === "prepared")!;
  assert.equal(prepared.lane, "approved");
  assert.equal(prepared.outward, true);
  assert.match(prepared.result, /the loop sent nothing/);
  assert.ok(pex.some((x) => x.kind === "doc" && x.lane === "approved"));
  assert.ok(rep2.executed!.some((x) => x.lane === "approved"));
  // no outward act anywhere: every executed record is internal, or a prepared owner-approved step
  for (const t of r.m.todos.values()) for (const x of (t.spec.autopilot?.executed ?? []) as ExecRecord[]) assert.ok(!x.outward || x.lane === "approved", `${t.title}: ${x.title}`);
  assert.ok(!r.m.calls.some((c) => /send|post|publish|email/i.test(c.tool)), "the cycle only ever calls MIND tools");
});

test("cycle: EXEC kinds are exactly the internal set", () => {
  assert.deepEqual([...EXEC_KINDS].sort(), ["doc", "draft", "instructions", "pr", "routine", "routine_change", "todo"]);
});

test("cycle: a failed hand-back is not counted as executed, the next cycle retries it once, then never again", async () => {
  const r = rig();
  let fail = 99;   // every hand-back this cycle fails
  const base = r.deps.turn.bind(r.deps);
  let handbacks = 0;
  r.deps.turn = async (b, thread, text, ...rest) => {
    if (/APPROVED this step/.test(text)) { handbacks++; if (fail > 0) { fail--; return { ok: false, finalText: "", threadId: "h", error: "ran past the 5-minute turn limit" } as TurnOut; } }
    return base(b, thread, text, ...rest);
  };
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const post = [...r.m.todos.values()].find((t) => t.spec.autopilot?.action === "Post tip 1 to LinkedIn")!;
  post.status = "done";   // the owner approves the theme decision
  r.setClock(T0 + 4 * 60 * 60_000);
  const rep2 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.ok(handbacks >= 1);
  let pex: ExecRecord[] = post.spec.autopilot.executed;
  assert.ok(pex.length >= 1 && pex.every((x) => x.failed && x.outcome?.status === "failed" && x.outcome.final), "only failed records, settled as failed");
  assert.ok(!(rep2.executed ?? []).some((x) => x.kind === "prepared"), "a failed hand-back is not reported as executed");
  assert.equal(rep2.handbackFailed, pex.length);
  assert.match(rep2.summary, /hand-backs? failed \(not executed\)/);
  assert.match(pex[0].result, /the next cycle retries it once/);
  const s = execStats([{ status: "done", isApproval: true, updatedAt: r.deps.now(), auto: post.spec.autopilot }], T0 - 86_400_000);
  assert.equal(s.executed, 0);
  assert.equal(s.failed, pex.length);
  assert.match(execSection(s), /Hand-backs that failed/);

  // next cycle: each failed step is handed back again, and now succeeds
  const failedN = pex.length;
  r.setClock(T0 + 8 * 60 * 60_000);
  fail = 0;
  const rep3 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep3.handbackRetried, failedN);
  pex = post.spec.autopilot.executed;
  assert.ok(pex.filter((x) => x.failed).every((x) => x.retried), "each failed record is marked retried");
  const ok = pex.filter((x) => x.kind === "prepared" && !x.failed);
  assert.equal(ok.length, failedN);
  assert.ok(ok.every((x) => x.lane === "approved" && /prepared it/.test(x.result)));
  assert.match(rep3.summary, /retried \d+ failed hand-backs?/);

  // after a success, never again
  const before = handbacks;
  r.setClock(T0 + 12 * 60 * 60_000);
  const rep4 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep4.handbackRetried ?? 0, 0);
  assert.equal(handbacks, before);
  assert.ok(!r.m.calls.some((c) => /send|post|publish|email/i.test(c.tool)));
});

test("cycle: a retry that fails too is not retried again", async () => {
  const r = rig();
  const base = r.deps.turn.bind(r.deps);
  let handbacks = 0;
  r.deps.turn = async (b, thread, text, ...rest) => {
    if (/APPROVED this step/.test(text)) { handbacks++; return { ok: false, finalText: "", threadId: "h", error: "no reply" } as TurnOut; }
    return base(b, thread, text, ...rest);
  };
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const post = [...r.m.todos.values()].find((t) => t.spec.autopilot?.action === "Post tip 1 to LinkedIn")!;
  post.status = "done";
  r.setClock(T0 + 4 * 60 * 60_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const first = handbacks;
  r.setClock(T0 + 8 * 60 * 60_000);
  const rep3 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(handbacks, first * 2);
  assert.match(post.spec.autopilot.executed.at(-1).result, /the retry failed too, it is not retried again/);
  assert.equal(rep3.handbackFailed, first);
  r.setClock(T0 + 12 * 60 * 60_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(handbacks, first * 2, "no third attempt");
  assert.equal(execStats([{ status: "done", isApproval: true, updatedAt: r.deps.now(), auto: post.spec.autopilot }], T0 - 86_400_000).executed, 0);
});

test("isFailedRecord: flagged or legacy failed hand-backs; HANDBACK_RETRIES is 1", () => {
  const base = { title: "x", at: new Date(T0).toISOString(), cycle: "c", lane: "approved" as const, outward: false };
  assert.equal(isFailedRecord({ ...base, kind: "prepared", result: "the hand-back turn failed (ran past the 5-minute turn limit)" }), true);
  assert.equal(isFailedRecord({ ...base, kind: "prepared", result: "CEO prepared it: ok", failed: true }), true);
  assert.equal(isFailedRecord({ ...base, kind: "prepared", result: "CEO prepared it: ok" }), false);
  assert.equal(isFailedRecord({ ...base, kind: "doc", result: "the hand-back turn failed" }), false);
  assert.equal(HANDBACK_RETRIES, 1);
});


// ------------------------------------------------------------------------------------------------ v7: routine_change
// Dec 5 2026 scorecard: teams wrote the same "routine change spec, owner applies" deliverable cycle after cycle and never moved. v7 lets
// the lane APPLY an internal change to an existing routine (new internal prompt, schedule, pause), reversible, at most 2 per cycle.
test("v7 lane: routine_change parses and is executed when internal; outward or empty changes go to the owner", () => {
  const [st] = parseExecute("EXECUTE\nkind: routine_change\ntitle: Narrow the Instagram drafts routine\nroutine: r_abc123\nschedule: 0 9 * * 1\nenabled: off\nbody: Read the board and write a summary document.");
  assert.equal(st.routine, "r_abc123");
  assert.equal(st.enabled, "off");
  assert.equal(st.schedule, "0 9 * * 1");
  assert.equal(executionLane(st, OWN).lane, "execute");
  assert.equal(executionLane(step("Routine Change", "Pause the noisy routine", { routine: "Daily digest", enabled: "off", body: "" }), OWN).lane, "execute");
  assert.equal(executionLane(step("routine-change", "Change it", { routine: "Daily digest", body: "Post the tip to LinkedIn every day." }), OWN).lane, "approval");
  assert.equal(executionLane(step("routine_change", "Change it", { body: "Internal only." }), OWN).lane, "approval", "no routine named");
  assert.equal(executionLane(step("routine_change", "Change it", { routine: "x", body: "" }), OWN).lane, "approval", "nothing to change");
  assert.equal(executionLane(step("routine_change", "Turn it on", { routine: "x", enabled: "on", body: "" }), OWN).lane, "approval", "turning on needs the full prompt");
  assert.equal(executionLane(step("routine_change", "Retime", { routine: "x", schedule: "* * * * *", body: "" }), OWN).lane, "approval", "more than hourly");
  assert.equal(executionLane(step("routine_change", "Retime", { routine: "x", enabled: "maybe", body: "" }), OWN).lane, "approval");
  assert.equal(enabledOf("Paused"), false);
  assert.equal(enabledOf("resume"), true);
  assert.equal(enabledOf(""), undefined);
});

test("v7 prompts: routine items are applied through routine_change, not written up as an owner spec", () => {
  assert.match(internalDone("Narrow the Post drafts routine to internal output"), /APPLIED this cycle through a routine_change EXECUTE block/);
  assert.match(internalDone("Update the bot instructions in daebot.md"), /APPLIED this cycle through an instructions EXECUTE block/);
  assert.doesNotMatch(RULES, /cannot be created, changed, paused or removed/);
  assert.match(RULES, /routine_change/);
  assert.match(REPLY_FORMAT, /routine: <routine_change only/);
});

test("v7 outcome: a paused routine settles as paused; a changed one as ran once it runs", () => {
  const base: ExecRecord = { kind: "routine_change", title: "x", ref: "r_1", at: new Date(T0).toISOString(), cycle: "c", lane: "auto", outward: false, result: "" };
  assert.equal(outcomeOf({ ...base, paused: true }, { board: [], routine: { runs: 0, enabled: false }, now: T0 + 3600_000 }).status, "paused");
  assert.equal(outcomeOf(base, { board: [], routine: { runs: 0, enabled: true }, now: T0 + 3600_000 }).final, false);
  assert.equal(outcomeOf(base, { board: [], routine: { runs: 2, enabled: true }, now: T0 + 3600_000 }).status, "ran");
  assert.equal(outcomeOf(base, { board: [], routine: null, now: T0 + 3600_000 }).status, "gone");
});

test("v7 cycle: routine_change blocks are applied to existing routines (capped, locked ones untouched) and recorded with what they were", async () => {
  const r = rig();
  type Rt = { bot: string; name: string; prompt: string; expression: string; enabled: boolean; locked?: boolean; runs: number };
  const existing = new Map<string, Rt>([
    ["r_post", { bot: BOTS[1].id, name: "Post drafts", prompt: "Draft and post the daily social post.", expression: "0 * * * *", enabled: true, runs: 0 }],
    ["r_dig", { bot: BOTS[1].id, name: "Daily digest", prompt: "Write the digest.", expression: "0 8 * * *", enabled: true, runs: 0 }],
    ["r_wk", { bot: BOTS[0].id, name: "Weekly review", prompt: "Review the week.", expression: "0 9 * * 1", enabled: true, runs: 0 }],
    ["r_ceo", { bot: BOTS[0].id, name: "Company autopilot", prompt: "cycle", expression: "0 8,12,16 * * *", enabled: true, locked: true, runs: 0 }],
  ]);
  const view = (id: string, x: Rt) => ({ id, botId: x.bot, name: x.name, prompt: x.prompt, expression: x.expression, enabled: x.enabled, timed: true, locked: !!x.locked });
  const ra = r.deps.routines!;
  ra.find = (ref, botIds) => { for (const [id, x] of existing) if (botIds.includes(x.bot) && (id === ref || x.name.toLowerCase() === ref.toLowerCase())) return view(id, x); return null; };
  ra.list = (botIds) => [...existing].filter(([, x]) => botIds.includes(x.bot)).map(([id, x]) => view(id, x));
  ra.update = (id, p) => { const x = existing.get(id)!; if (p.prompt !== undefined) x.prompt = p.prompt; if (p.expression !== undefined) x.expression = p.expression; if (p.enabled !== undefined) x.enabled = p.enabled; };
  const statusV5 = ra.status;
  ra.status = (id, since) => { const x = existing.get(id); return x ? { runs: x.runs, enabled: x.enabled } : statusV5(id, since); };
  const CHANGE = [
    "# Routine fixes", "What changes and why. ".repeat(30),
    "```autopilot", "RESULT: done", "SUMMARY: Three routine fixes",
    "EXECUTE", "kind: routine_change", "title: Pause the company autopilot", "routine: r_ceo", "enabled: off",
    "EXECUTE", "kind: routine_change", "title: Pause Post drafts", "routine: Post drafts", "enabled: off",
    "EXECUTE", "kind: routine_change", "title: Make the digest weekly", "routine: daily digest", "schedule: 0 8 * * 1", "body: Read the board and write the weekly digest document in the company MIND.",
    "EXECUTE", "kind: routine_change", "title: Retime the weekly review", "routine: r_wk", "schedule: 0 10 * * 1",
    "```",
  ].join("\n");
  const PLAN2 = JSON.stringify([{ title: "Fix the noisy social routines", description: "Post drafts posts hourly", done: "The routines fixed", role: "cmo", value: 5, effort: 2, priority: "high" }]);
  const base = r.deps.turn.bind(r.deps);
  let sawList = "";
  r.deps.turn = async (b, thread, text, ...rest) => {
    if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n" + PLAN2 + "\n```", threadId: "p" };
    if (/Fix the noisy social routines/.test(text) && !thread.startsWith("Autopilot: planning")) { sawList = text; return { ok: true, finalText: CHANGE, threadId: "w" }; }
    return base(b, thread, text, ...rest);
  };
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.match(sawList, /r_post \| CMO \| Post drafts \| 0 \* \* \* \* \| on/, "the routine item's prompt lists the company's routines");
  assert.match(sawList, /r_ceo .*\[locked\]/);
  assert.equal(existing.get("r_ceo")!.enabled, true, "the autopilot's own routine is never changed");
  assert.equal(existing.get("r_post")!.enabled, false);
  assert.equal(existing.get("r_dig")!.expression, "0 8 * * 1");
  assert.match(existing.get("r_dig")!.prompt, /weekly digest[\s\S]*never send, post, publish/);
  assert.equal(existing.get("r_wk")!.expression, "0 9 * * 1", `capped at ${ROUTINE_CHANGES_PER_CYCLE} per cycle`);
  const item = [...r.m.todos.values()].find((t) => t.title === "Fix the noisy social routines")!;
  const ex: ExecRecord[] = item.spec.autopilot.executed;
  const ch = ex.filter((x) => x.kind === "routine_change");
  assert.equal(ch.length, 2);
  const post = ch.find((x) => x.ref === "r_post")!;
  assert.equal(post.paused, true);
  assert.deepEqual(post.before, { name: "Post drafts", expression: "0 * * * *", enabled: true, prompt: "Draft and post the daily social post." });
  assert.match(post.result, /paused/);
  assert.ok(rep.executed!.filter((x) => x.kind === "routine_change").length === 2);
  // next cycle: the outcome check sees the paused routine stay paused
  r.setClock(T0 + 4 * 60 * 60_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const ex2: ExecRecord[] = item.spec.autopilot.executed;
  assert.equal(ex2.find((x) => x.ref === "r_post")!.outcome?.status, "paused");
});
