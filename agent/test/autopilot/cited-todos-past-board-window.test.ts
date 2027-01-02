// Company autopilot, week Dec 26 2026 - Jan 1 2027 (MIND to-do 9188e43d, autopilot scorecard): MIND for Science had the most held drafts
// (25), and 13 of them were near-passes (8/10 or better, no factual error, 1-3 unverified). Its "Cut owner decisions waiting" memos were
// held for "cited source "9037c2ee" is not in the company MIND": 9037c2ee is a real approval on the company's own board (Nov 30), but the
// board has 928 to-dos and the cycle reads the newest BOARD_LIMIT (500). A memo picks the OLDEST waiting approvals first, so exactly the
// items it must name were past the read, and MIND cannot look a to-do up by its 8-character short id.
// The fix: a cited short id that is not on the board read is looked up on the rest of the same board (cycle.ts olderBoardIds).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { BOARD_LIMIT } from "../../src/autopilot/core.ts";
import type { BotLite } from "../../src/autopilot/core.ts";

const T0 = Date.parse("2027-01-02T13:00:00Z");
const BOTS: BotLite[] = [{ id: "b_ceo", slug: "co-ceo", name: "CEO", purpose: "Runs it" }];
const OLD = "9037c2ee";

function fake(extra: number) {
  const todos = new Map<string, Record<string, any>>();
  const lists: Array<{ offset: number; limit: number }> = [];
  let n = 0;
  const mk = (hex?: string) => { const k = n++; return `${hex ?? String(k).padStart(8, "0")}-0000-4000-8000-${String(k).padStart(12, "0")}`; };
  function add(title: string, status: string, hex?: string, spec: Record<string, unknown> = {}) {
    const k = mk(hex);
    todos.set(k, { todo_id: k, project_id: "board", title, status, priority: "medium", spec, created_at: new Date(T0 - 90 * 86400_000 + n * 60_000).toISOString() });
    return k;
  }
  // The oldest to-do on the board: a real approval, cited by the memo by its short id.
  add("Approval needed: Open a metered model-provider account", "done", OLD);
  for (let i = 0; i < extra; i++) add(`Old finished work ${i}`, "done");
  // Newer owner decisions still waiting, so the decisions card has work to do.
  for (let i = 0; i < 7; i++) add(`Approval needed: Send outreach email ${i}`, "blocked", undefined, { autopilot: { kind: "approval", action: `Send outreach ${i}`, bot: "co-ceo", key: `k${i}` } });
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;   // like MIND: a to-do is found by its full id only
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return { projects: [{ project_id: "board", title: "Company Autopilot" }] };
    if (tool === "folders") return { folders: [] };
    if (tool === "documents" && args.action === "list") return { documents: [{ id: "g", title: "Company goals" }] };
    if (tool === "documents" && args.doc_id === "g") return { id: "g", content: "# Company goals\nconfirmed\nOwner decisions waiting: 5 or fewer\n" + "x ".repeat(200) };
    if (tool === "documents") throw new Error("Document not found");
    if (tool === "remember") return { id: `ffffffff-0000-4000-8000-${String(++n).padStart(12, "0")}` };
    if (tool === "todos") {
      switch (args.action) {
        case "list": {
          // Like MIND: newest first, limit and offset honored.
          const offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 50);
          if (args.project_id === "board") lists.push({ offset, limit });
          const all = [...todos.values()].filter((x) => x.project_id === args.project_id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
          return { todos: all.slice(offset, offset + limit), total: all.length };
        }
        case "get": if (!t) throw new Error("Not found"); return t;
        case "create": { const k = mk(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: args.status ?? "open", spec: args.spec ?? {}, created_at: new Date(T0 - 3600_000 + n * 1000).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "title", "description", "notes"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "complete": t!.status = "done"; return t;
        case "start": t!.status = "in_progress"; return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`no route ${tool} ${args.action}`);
  }
  return { mind, todos, lists };
}

const memo = (id: string) => "```markdown\n# Decision memos\n" + "Memo with options, a recommended pick and why. ".repeat(10)
  + `\n## Memo 1: model provider\n- Open a metered model-provider account (to-do ${id}, the oldest waiting approval)\n`
  + "```\n```autopilot\nRESULT: done\nSUMMARY: three memos\n```";

async function run(extra: number, cite = OLD) {
  const f = fake(extra);
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-window-")), "u_co");
  store.set({ projectId: "board", goalsDocId: "g" });
  const card = await f.mind("todos", { action: "create", project_id: "board", title: "Cut owner decisions waiting from 7 to 5: one-page memos with a recommended pick for the top 3", priority: "high", spec: { autopilot: { kind: "work", role: "ceo", value: 5, effort: 2, kpi: "kpi:decisions", attempts: 0 } } }) as { todo_id: string };
  const grades: string[] = [];
  await runCycle({
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => T0, gate: true, perCycle: 1, kpi: true,
    turn: async (_b, _thread, text): Promise<TurnOut> => {
      if (text.includes("You are the independent grader")) { grades.push(text); return { ok: true, finalText: '```grade\n{"score": 9, "errors": [], "unverified": [], "reasons": []}\n```', threadId: "t" }; }
      return { ok: true, finalText: text.includes("You were handed this item") ? memo(cite) : "[]", threadId: "t" };
    },
  }, "cycle", new AbortController().signal);
  return { grades, card: f.todos.get(card.todo_id)!, lists: f.lists };
}

test("cycle: a to-do cited by short id past the first BOARD_LIMIT board items is the company's own record, not a missing source", async () => {
  const { grades, card, lists } = await run(BOARD_LIMIT + 5);
  assert.ok(grades.length >= 1, "the memo was graded");
  const cited = grades[0].slice(grades[0].indexOf("CITED SOURCES. The")).split("\n\n")[0];
  assert.ok(!/NOT in the company MIND/.test(cited), cited);
  assert.match(cited, new RegExp(`Filed by the autopilot itself[^\\n]*"${OLD}`));
  assert.equal(card.spec.autopilot.grade?.passed, true, JSON.stringify(card.spec.autopilot.grade));
  assert.ok(lists.some((l) => l.offset === BOARD_LIMIT), "the rest of the board was read");
});

test("cycle: a short board that fits in one read is not read again", async () => {
  const { card, lists } = await run(20);
  assert.equal(card.spec.autopilot.grade?.passed, true, JSON.stringify(card.spec.autopilot.grade));
  assert.ok(!lists.some((l) => l.offset > 0), JSON.stringify(lists));
});

test("cycle: a short id that is on no page of the board still holds the memo", async () => {
  const { card } = await run(BOARD_LIMIT + 5, "deadbee1");
  assert.equal(card.spec.autopilot.grade?.passed, false, JSON.stringify(card.spec.autopilot.grade));
  assert.ok(card.spec.autopilot.grade?.reasons.some((r: string) => /deadbee1/.test(r)));
});
