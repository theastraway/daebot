// Company autopilot, Dec 13 2026 08:00 ET (MIND to-dos 45d1be8c and b7782167): every team whose KPI priority was "Owner decisions
// waiting" had its decision-memo card held by the quality gate:
// - Company D 6/10 (6 unverified), AC2 7.5/10 (3 unverified), AstraHQ 6/10 (1 unverified): the memos named the board's own to-dos by their
//   8-character short id ("to-do 70b4126a, blocked"). The gate's to-do lookup only resolves a full id, so 9 of those 10 real board items
//   were listed as "cited source ... is not in the company MIND".
// - MIND 8.5/10: the only finding was "No FAQ exists at /faq, confirmed HTTP 404, no source cited": a claim the grader confirmed itself.
// The fix: a cited id that starts a to-do on the board read this cycle is the company's own record; the board's waiting owner decisions
// are given to the decision-memo grader as checked facts (quality.ts queueSection); a finding that only faults the citation of a claim the
// grader confirmed is dropped (quality.ts confirmedByGrader).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { confirmedByGrader, enforceGate, QUEUE_MAX, queueSection } from "../../src/autopilot/quality.ts";
import type { Grade } from "../../src/autopilot/quality.ts";

// ---------------------------------------------------------------- units
test("confirmedByGrader: the Dec 13 MIND finding is a citation quibble on a confirmed claim", () => {
  assert.equal(confirmedByGrader("No FAQ exists at /faq — confirmed HTTP 404 — no source cited next to this claim"), true);
  assert.equal(confirmedByGrader("Pricing $29/mo verified on the pricing page but not cited"), true);
});

test("confirmedByGrader: a claim the grader could not check, or a missing source with no confirmation, stays unverified", () => {
  assert.equal(confirmedByGrader("Could not be confirmed: 40% of donors give monthly; no source cited"), false);
  assert.equal(confirmedByGrader("40% of donors give monthly — no source cited"), false);
  assert.equal(confirmedByGrader("Lucra Agency partnership (to-do 4f8ffb0b, blocked)"), false);
  assert.equal(confirmedByGrader("unconfirmed: verified count of 90 posts, no citation"), false);
});

test("enforceGate: a confirmed-but-uncited finding no longer holds an 8.5 memo; a real unverified one still does", () => {
  const g: Grade = { score: 8.5, errors: [], unverified: [{ claim: "No FAQ exists at /faq — confirmed HTTP 404 — no source cited next to this claim" }], reasons: [] };
  const out = enforceGate(g, { body: "memo" });
  assert.equal(out.unverified.length, 0);
  assert.ok(out.reasons.some((r) => /faults the citation of a claim the grader confirmed/.test(r)));
  const real = enforceGate({ ...g, unverified: [{ claim: "Stripe has 14 paying customers" }] }, { body: "memo" });
  assert.equal(real.unverified.length, 1);
});

test("queueSection: lists the waiting decisions by short id, says the total, caps the list", () => {
  const items = Array.from({ length: QUEUE_MAX + 5 }, (_, i) => ({ id: `${String(i).padStart(8, "a").slice(-8)}-0000-4000-8000-000000000000`, status: "blocked", title: `Approval needed: option ${i}` }));
  const s = queueSection(items, items.length);
  assert.match(s, new RegExp(`${items.length} owner decisions waiting`));
  assert.match(s, /aaaaaaa0 \| blocked \| Approval needed: option 0/);
  assert.match(s, /\[\.\.\. 5 more not listed\]/);
  assert.equal(queueSection([], 0), "");
});

// ---------------------------------------------------------------- a whole cycle
const T0 = Date.parse("2026-12-13T13:00:00Z");
const BOTS: BotLite[] = [{ id: "b_ceo", slug: "co-ceo", name: "CEO", purpose: "Runs it" }];

function fake() {
  const todos = new Map<string, Record<string, any>>();
  let n = 0;
  const hex = ["70b4126a", "4f8ffb0b", "2797630e", "cb4c9b9d", "ca95e3cd", "1674b256", "442928c0"];
  const id = () => { const k = n++; return `${hex[k] ?? String(k).padStart(8, "0")}-0000-4000-8000-${String(k).padStart(12, "0")}`; };
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    // Like MIND: a to-do is found by its full id only.
    const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return { projects: [{ project_id: "board", title: "Company Autopilot" }] };
    if (tool === "folders") return { folders: [] };
    if (tool === "documents" && args.action === "list") return { documents: [{ id: "g", title: "Company goals" }] };
    if (tool === "documents" && args.doc_id === "g") return { id: "g", content: "# Company goals\nconfirmed\nOwner decisions waiting: 5 or fewer\n" + "x ".repeat(200) };
    if (tool === "documents") throw new Error("Document not found");
    if (tool === "remember") return { id: `ffffffff-0000-4000-8000-${String(++n).padStart(12, "0")}` };
    if (tool === "todos") {
      switch (args.action) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": if (!t) throw new Error("Not found"); return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: args.status ?? "open", spec: args.spec ?? {}, created_at: new Date(T0 - 3 * 3600_000 + n * 1000).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "title", "description", "notes"]) if (args[f] !== undefined) t![f] = args[f]; return t;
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

const MEMO = "```markdown\n# Decision memos\n" + "Memo with options, a recommended pick and why. ".repeat(10)
  + "\n## Memo 1: agency partnerships\n- Cosmos Creativ agency partnership (to-do 70b4126a, blocked)\n- Lucra Agency partnership (to-do 4f8ffb0b, blocked)\n- Option Alpha partnership (to-do 2797630e, blocked)\n"
  + "## Policy closures\n| to-do | action |\n|---|---|\n| to-do cb4c9b9d | close |\n| to-do ca95e3cd | close |\n"
  + "Also: no FAQ page exists at /faq.\n```\n```autopilot\nRESULT: done\nSUMMARY: three memos\n```";

async function run(gradeReply: string, memo = MEMO) {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-memo-")), "u_co");
  store.set({ projectId: "board", goalsDocId: "g" });
  for (let i = 0; i < 7; i++) {
    const r = await f.mind("todos", { action: "create", project_id: "board", title: `Approval needed: Send outreach email ${i}`, priority: "high", spec: { autopilot: { kind: "approval", action: `Send outreach ${i}`, bot: "co-ceo", key: `k${i}` } } }) as { todo_id: string };
    f.todos.get(r.todo_id)!.status = "blocked";
  }
  const card = await f.mind("todos", { action: "create", project_id: "board", title: "Cut owner decisions waiting from 7 to 5: one-page memos with a recommended pick for the top 3", priority: "high", spec: { autopilot: { kind: "work", role: "ceo", value: 5, effort: 2, kpi: "kpi:decisions", attempts: 0 } } }) as { todo_id: string };
  const grades: string[] = [];
  await runCycle({
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => T0, gate: true, perCycle: 1, kpi: true,
    turn: async (_b, _thread, text): Promise<TurnOut> => {
      if (text.includes("You are the independent grader")) { grades.push(text); return { ok: true, finalText: gradeReply, threadId: "t" }; }
      return { ok: true, finalText: text.includes("You were handed this item") ? memo : "[]", threadId: "t" };
    },
  }, "cycle", new AbortController().signal);
  return { grades, card: f.todos.get(card.todo_id)! };
}

test("cycle: board to-dos cited by short id are the company's own records, and the grader is shown the waiting decisions", async () => {
  const { grades } = await run('```grade\n{"score": 9, "errors": [], "unverified": [], "reasons": []}\n```');
  assert.ok(grades.length >= 1, "the memo was graded");
  const g = grades[0];
  const cited = g.slice(g.indexOf("CITED SOURCES. The")).split("\n\n")[0];
  assert.ok(!/NOT in the company MIND/.test(cited), cited);
  for (const id of ["70b4126a", "4f8ffb0b", "2797630e", "cb4c9b9d", "ca95e3cd"]) assert.match(cited, new RegExp(`Filed by the autopilot itself[^\\n]*"${id}"`));
  // The fixture's 7 approvals are merged into one theme packet by the cycle's own tidy step: the grader sees what the KPI counts.
  const q = /OWNER DECISIONS ON THE BOARD\. [^\n]*?(\d+) owner decisions? waiting[^\n]*\n<<<QUEUE\n([\s\S]*?)\nQUEUE>>>/.exec(g);
  assert.ok(q, "the decision-memo grader sees the waiting owner decisions");
  assert.equal(q![2].split("\n").length, Number(q![1]), "one row per waiting decision");
  assert.match(q![2], /^[0-9a-f]{8} \| blocked \| /m);
});

test("cycle: the Dec 13 held grades (board ids, a confirmed-but-uncited claim) now pass the gate", async () => {
  const reply = '```grade\n' + JSON.stringify({
    score: 8.5, errors: [],
    unverified: [
      { claim: "Cosmos Creativ agency partnership (to-do 70b4126a, blocked)" },
      { claim: "Lucra Agency partnership (to-do 4f8ffb0b, blocked)" },
      { claim: "No FAQ exists at /faq — confirmed HTTP 404 — no source cited next to this claim" },
    ],
    reasons: ["Otherwise accurate, complete, specific, useful and internally consistent"],
  }) + "\n```";
  const { card } = await run(reply);
  const a = card.spec.autopilot;
  assert.equal(a.grade?.passed, true, JSON.stringify(a.grade));
  assert.equal(a.grade?.unverified, 0);
  assert.notEqual(card.status, "blocked");
});

test("cycle: a cited id that is on no board and in no document still holds the memo", async () => {
  const reply = '```grade\n{"score": 9, "errors": [], "unverified": [], "reasons": []}\n```';
  const { card } = await run(reply, MEMO.replace("Also: no FAQ", "Also see to-do deadbee1. No FAQ"));
  const a = card.spec.autopilot;
  assert.equal(a.grade?.passed, false, JSON.stringify(a.grade));
  assert.ok(a.grade?.reasons.some((r: string) => /deadbee1/.test(r)));
});
