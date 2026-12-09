// Autopilot v7.10 (Dec 8 2026, AC2): the approval tidy pass closed "Compliance: Hook & Half" (no target) as a duplicate of
// "Approve Hook & Half page drafts ... (add compliance footer, verify frequency numbers)", so a real ask to the owner disappeared.
// Two approvals are duplicates only when they have the same target AND the same action.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sameAction, sameDecision } from "../../src/autopilot/decisions.ts";
import { runCycle } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";

const DRAFTS = "Approve Hook & Half page drafts \"How Betting Odds Work\" and \"Key Numbers in Sports Betting\" with noted fixes (add compliance footer, verify frequency numbers)";

test("sameDecision: a short ask is not the same as a longer ask that contains its words", () => {
  assert.equal(sameDecision({ action: "Compliance: Hook & Half" }, { action: DRAFTS, to: "Andrew / CMO" }), false);
  assert.equal(sameDecision({ action: "Compliance: Hook & Half", to: "" }, { action: DRAFTS, to: "" }), false, "same (empty) target, different action");
  assert.equal(sameAction("Compliance: Hook & Half", DRAFTS), false);
});

test("sameDecision: same action to a different or unknown target is a different decision", () => {
  assert.equal(sameDecision({ action: "Send outreach email", to: "Stock Moe LLC" }, { action: "Send outreach email", to: "Vandelay Industries" }), false);
  assert.equal(sameDecision({ action: "Send outreach email", to: "Stock Moe LLC" }, { action: "Send outreach email" }), false, "a missing target no longer matches every target");
});

test("sameDecision: same action and same target is a duplicate, including light rewording", () => {
  assert.equal(sameDecision({ action: "Compliance: Wick & Edge" }, { action: "compliance - wick & edge", to: "" }), true);
  assert.equal(sameDecision({ action: "Publish the cookie notice page", to: "hookandhalf.com" }, { action: "Publish the cookie notice page", to: "HookAndHalf.com" }), true);
  assert.equal(sameDecision({ action: "Publish the refund policy page on the site", to: "Owner" }, { action: "Publish refund policy page on site", to: "Owner" }), true);
  assert.equal(sameDecision({ action: "Compliance: Wick & Edge" }, { action: "Compliance: Kobe AI" }), false);
});

// Real closes from the Dec 1-8 2026 boards: true repeats still close, distinct asks don't.
test("sameDecision: real repeats from the boards still dedupe", () => {
  assert.equal(sameDecision({ action: "Submit proposal to start YSF Electron desktop repo", to: "Andrew Castaldi" }, { action: "Submit proposal to start YSF Electron desktop repo", to: "Andrew Castaldi (CEO/CMO)" }), true);
  assert.equal(sameDecision({ action: "Publish blog article", to: "" }, { action: "Publish blog article on YSF site", to: "" }), true);
  assert.equal(sameDecision({ action: "Sign off Brand Voice Guide v1 as canonical", to: "Anthony (CMO/Astra HQ owner)" }, { action: "Sign off Brand Voice Guide v1 as canonical", to: "Anthony (CMO)" }), true);
  assert.equal(sameDecision({ action: "Decide how to populate the sales pipeline", to: "Andrew (CEO)" }, { action: "Decide how to populate the sales pipeline", to: "Andrew (Kobe AI CEO)" }), true);
  assert.equal(sameDecision({ action: "Post to LinkedIn", to: "@mindforscience" }, { action: "Post to LinkedIn - @mindforscience page", to: "" }), true);
  assert.equal(sameDecision({ action: "Approve and publish the Support FAQ v0 draft (or reject with changes)", to: "COO" }, { action: "Approve and publish the Support FAQ v0 draft", to: "COO" }), true);
});

test("sameDecision: real distinct asks from the boards stay apart", () => {
  assert.equal(sameDecision({ action: "Approve and send outreach (7 prospects)", to: "Owner" }, { action: "Approve and send outreach (3 oldest prospects)", to: "Owner" }), false);
  assert.equal(sameDecision({ action: "Review and approve LAB guest pitch", to: "" }, { action: "Send the guest pitch", to: "" }), false);
  assert.equal(sameDecision({ action: "Draft Week 2 Instagram + Threads carousel post", to: "@wickandedge" }, { action: "Draft Week 2 Instagram + Threads single-image post", to: "@wickandedge" }), false, "two different posts to one channel");
  assert.equal(sameDecision({ action: "Post X Dec 5 afternoon", to: "@theastraway (X)" }, { action: "Post X Dec 5 morning", to: "@theastraway (X)" }), false);
  assert.equal(sameDecision({ action: "Schedule post", to: "LinkedIn /company/mind" }, { action: "Schedule post", to: "X @MIND" }), false, "two channels");
});

// ---------------------------------------------------------------- the cycle's tidy pass, end to end
const BOTS: BotLite[] = [
  { id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs it" },
  { id: "b_2", slug: "co-legal", name: "Legal", purpose: "Legal and compliance" },
];

function fake() {
  const todos = new Map<string, Record<string, any>>();
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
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
        case "update": for (const f of ["status", "spec", "title", "description"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "complete": t!.status = "done"; return t;
        case "start": t!.status = "in_progress"; return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`no route ${tool} ${args.action}`);
  }
  return { mind, todos };
}

test("tidy pass: distinct asks stay with the owner (alone or carried in a packet); only a true repeat closes as a duplicate", async () => {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-dedupe-")), "u_co");
  store.set({ projectId: "board" });
  const add = async (action: string, to: string) => {
    const r = await f.mind("todos", { action: "create", project_id: "board", title: `Approval needed: ${action}`, spec: { autopilot: { kind: "approval", action, to, bot: "co-legal" } } }) as { todo_id: string };
    f.todos.get(r.todo_id)!.status = "blocked";
    return r.todo_id;
  };
  const drafts = await add(DRAFTS, "Andrew / CMO");
  const hook = await add("Compliance: Hook & Half", "");
  const wick = await add("Compliance: Wick & Edge", "");
  const wickAgain = await add("Compliance: Wick & Edge", "");
  await runCycle({
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => Date.parse("2026-12-08T21:00:30Z"),
    turn: async () => ({ ok: true, finalText: "nothing", threadId: "t" }), perCycle: 1,
  }, "cycle", new AbortController().signal);
  const st = (k: string) => f.todos.get(k)!;
  // a pending ask is "with the owner" while it is open, or when a packet that is still open lists it as a step
  const packets = [...f.todos.values()].filter((r) => r.spec?.autopilot?.packet && r.status !== "done");
  const carried = (k: string) => st(k).status !== "done" || packets.some((p) => (p.spec.autopilot.children ?? []).some((c: any) => c.id === k));
  for (const k of [drafts, hook, wick]) {
    assert.notEqual(st(k).spec.autopilot.dismissed, "duplicate", st(k).title);
    assert.ok(carried(k), `${st(k).title} is still in front of the owner`);
  }
  assert.equal(st(wickAgain).spec.autopilot.dismissed, "duplicate", "the exact repeat (same action, same target) is closed");
  assert.equal(st(wickAgain).spec.autopilot.decided, undefined, "closed, never approved");
});
