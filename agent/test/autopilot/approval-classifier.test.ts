import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyApproval, parseApprovals, setupTopic } from "../../src/autopilot/core.ts";
import { queueApprovalTodo, runCycle } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";

// Real asks from the 8 company approval queues on daebot.live, Nov 30 2026 (204 items, most of them noise).
const NOOP = [
  "None — skipping this cycle.", "** No action — nothing to approve this cycle", "no reply to draft", "Skip this run — no new data.",
  "(none — no new messages, no drafts, no spend, no outward action)", "Note only — no replies to draft; no action required",
  "Re-route: no action to approve this cycle", "None this cycle — no new support items. Consider acting on the open ask below instead of triage confirmations.",
  "Nothing to approve yet", "none — no input to process.", "Log the 06:00 UTC triage run as clean; no action pending on support surfaces",
];
const SETUP = [
  "Connect a mailbox so inbox triage can read support messages",
  "Connect a support mailbox (Google or Microsoft 365) in MIND Apps and tell me its address",
  "Connect the Hook & Half support mailbox (Apps window → Google Gmail or Microsoft 365) so hourly triage can read it",
  "Connect at least one community channel to enable this bot's reply-drafting and summary routines",
  "Connect the GitHub app in the MIND Apps window for the account that owns theastraway/earthmind.",
  "Connect a Stripe or analytics data source",
  "Configure support inbox connection and define escalation rules",
];
const INTERNAL = [
  "update routine \"Nightly smoke test\" (id r_ce8ef9a06fee) to a bounded 8-minute pass: public pages + API/health",
  "Request hh-mgr-ops to add a routine that fetches GitHub Actions CI workflow status via API on a schedule",
  "Produce first KPI baseline for Hook & Half",
  "Patch every worker bot's DAEBOT.md — add \"scope of work\" rule",
  "Submit triage acknowledgment",
  "Log the triage lesson and fact in the Support Lead MIND",
  "Route this proposal to the Company Autopilot board",
  "Review and confirm weekly review",
  "Pause the \"Inbox triage\" routine (hourly) until a support mailbox is connected",
  "Draft two new FAQ Q&A entries for the help center page",
];
const OWNER: { action: string; to?: string }[] = [
  { action: "Post Instagram carousel (Week 4 item 27)", to: "Instagram @hookandhalf" },
  { action: "Stage for Threads", to: "@wickandedge (Threads)" },
  { action: "Send the privacy policy draft (placeholders in) to legal counsel for review", to: "legal counsel, via Andrew" },
  { action: "Sign the launch gate sheet and, only if all gates read YES, set NEXT_PUBLIC_NOINDEX=0 to make the site public" },
  { action: "Decide the storage tier — Professional (1 GB, $199/mo) or stay Starter with a monthly purge routine", to: "Andrew (spend decision)" },
  { action: "Approve registering the domain gokobe.app for Kobe AI" },
  { action: "Set KOBE_PORTAL=1 in the Render environment, redeploy, smoke" },
  { action: "Batch review and merge/close the 3 ALE Pro Everest PRs" },
  { action: "File Articles of Organization with NY Department of State for EarthMind LLC ($200 fee)" },
  { action: "Create this defect to-do in the Ilyven workspace of the Astra AI Client Portal (client-visible write)" },
  { action: "Book a 30-minute screen-share with Andrew Castaldi to confirm the Goal 1 Baseline Sheet numbers" },
  { action: "Ask Afternic/owner of earthmind.com for an acquisition price (no purchase, inquiry only)" },
  { action: "Approve first MCP directory listing submissions" },
  { action: "Run the live USPTO clearance search at https://tmsearch.uspto.gov (or instruct counsel to)" },
  { action: "Decide whether AC2 should proceed with mobile app development (iOS + Android)" },
  { action: "Approve the deploy plan — Cloudflare (Pages + R2) as host, budget up to $8/month" },
  { action: "Unblock KPI measurement — approve all three of: (a) public static deploy of app + tiles" },
];

test("noise is noop, owner-only setup is setup, team work is internal, real acts and decisions stay with the owner", () => {
  for (const a of NOOP) assert.equal(classifyApproval({ action: a }), "noop", a);
  for (const a of SETUP) assert.equal(classifyApproval({ action: a }), "setup", a);
  for (const a of INTERNAL) assert.equal(classifyApproval({ action: a }), "internal", a);
  for (const a of OWNER) assert.equal(classifyApproval(a), "owner", a.action);
});

test("every mailbox ask is one topic; GitHub, community and analytics asks are their own", () => {
  assert.deepEqual(new Set(SETUP.slice(0, 3).map(setupTopic)), new Set(["support-mailbox"]));
  assert.equal(setupTopic(SETUP[3]), "community-channel");
  assert.equal(setupTopic(SETUP[4]), "github");
  assert.equal(setupTopic(SETUP[5]), "analytics");
});

test("parseApprovals drops none/skip blocks and the ** markdown left on fields", () => {
  const text = "Work.\n\nAPPROVAL NEEDED\naction: ** None — no community questions or mentions were found.\nto: ** —\n\nAPPROVAL NEEDED\naction: ** Post Pinterest pin (Week 4 item 28)\nto: ** Pinterest\ndraft: hi\n";
  const got = parseApprovals(text);
  assert.equal(got.length, 1);
  assert.equal(got[0].action, "Post Pinterest pin (Week 4 item 28)");
  assert.equal(got[0].to, "Pinterest");
});

// ---------------------------------------------------------------- queueing and the tidy pass
const BOTS: BotLite[] = [
  { id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs it" },
  { id: "b_2", slug: "co-support", name: "Support Lead", purpose: "Support inbox" },
];

function fake() {
  const todos = new Map<string, Record<string, any>>();
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const calls: { tool: string; args: Record<string, any> }[] = [];
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    calls.push({ tool, args });
    const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return { projects: [{ project_id: "board", title: "Company Autopilot" }] };
    if (tool === "documents" && args.action === "list") return { documents: [{ id: "g", title: "Company goals" }] };
    if (tool === "documents") return { id: "g", content: "# Company goals\nconfirmed\n" + "x ".repeat(200) };
    if (tool === "remember") return { id: id() };
    if (tool === "todos") {
      switch (args.action) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, status: "open", spec: args.spec ?? {}, created_at: new Date(1e12 + n * 1000).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "complete": t!.status = "done"; return t;
        case "start": t!.status = "in_progress"; return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`no route ${tool} ${args.action}`);
  }
  return { mind, todos, calls };
}

test("queueApprovalTodo: one mailbox ask per company however it is worded; internal work goes on the board as work; noop is dropped", async () => {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-cls-")), "u_co");
  const d = { mind: f.mind, store, projectId: "board" };
  const src = { id: "routine:Inbox triage", title: "routine" };
  const mk = (action: string, to = "Owner") => ({ action, to, draft: "", why: "" });
  assert.ok(await queueApprovalTodo(d, src, BOTS[1], mk(SETUP[0]), "routine:x"));
  assert.equal(await queueApprovalTodo(d, { id: "routine:other", title: "r" }, BOTS[1], mk(SETUP[1], "Andrew"), "routine:x"), undefined, "a reworded mailbox ask from another routine is the same item");
  assert.equal(await queueApprovalTodo(d, src, BOTS[1], mk(INTERNAL[0]), "routine:x"), undefined, "internal work is not an approval");
  assert.equal(await queueApprovalTodo(d, src, BOTS[1], mk(INTERNAL[0]), "routine:x"), undefined);
  assert.equal(await queueApprovalTodo(d, src, BOTS[1], mk(NOOP[0]), "routine:x"), undefined);
  const rows = [...f.todos.values()];
  assert.equal(rows.filter((r) => r.spec.autopilot.kind === "approval").length, 1);
  const work = rows.filter((r) => r.spec.autopilot.kind === "work");
  assert.equal(work.length, 1, "the internal item is on the board once");
  assert.equal(work[0].spec.autopilot.role, "co-support");
  assert.equal(work[0].status, "open");
});

test("the cycle's tidy pass closes noise, moves internal asks to work, keeps one of each repeated ask, and never touches an owner decision", async () => {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-tidy-")), "u_co");
  store.set({ projectId: "board" });
  const add = async (action: string, status = "blocked", extra: Record<string, unknown> = {}) => {
    const r = await f.mind("todos", { action: "create", project_id: "board", title: `Approval needed: ${action}`, spec: { autopilot: { kind: "approval", action, to: "Owner", bot: "co-support", ...extra } } }) as { todo_id: string };
    f.todos.get(r.todo_id)!.status = status;
    return r.todo_id;
  };
  const keepMail = await add(SETUP[0]);
  const dupMail = await add(SETUP[1]);
  const noop = await add(NOOP[0]);
  const internal = await add(INTERNAL[2]);
  const post = await add(OWNER[0].action);
  const postAgain = await add(OWNER[0].action);
  const approved = await add(NOOP[1], "done");          // the owner already acted on it: left alone
  const report = await runCycle({
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => Date.parse("2026-11-30T17:00:30Z"),
    turn: async () => ({ ok: true, finalText: "nothing", threadId: "t" }), perCycle: 1,
  }, "cycle", new AbortController().signal);
  const st = (k: string) => f.todos.get(k)!;
  assert.equal(st(keepMail).status, "blocked");
  assert.equal(st(post).status, "blocked");
  for (const k of [dupMail, noop, internal, postAgain]) {
    assert.equal(st(k).status, "done", st(k).title);
    assert.ok(st(k).spec.autopilot.dismissed, st(k).title);
    assert.equal(st(k).spec.autopilot.decided, undefined, "closed, never approved");
  }
  assert.equal(st(dupMail).spec.autopilot.dismissed, "duplicate");
  assert.equal(st(internal).spec.autopilot.dismissed, "internal");
  assert.equal(st(approved).spec.autopilot.dismissed, undefined);
  assert.ok([...f.todos.values()].some((r) => r.spec.autopilot.kind === "work" && /KPI baseline/.test(r.title)), "the internal ask is now board work");
  assert.equal(report.tidied, 4);
  assert.match(report.summary, /4 approval items closed as not needing the owner/);
});
