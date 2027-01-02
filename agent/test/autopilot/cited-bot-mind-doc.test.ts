// Company autopilot (MIND to-do 69384d94, from d94568f7's replay): AC2's routine-fix memo 4c74ac93 (Dec 28, 9.5/10, no factual error) was
// held because it cites document 2c2fa23c-7767-4c49-a74e-4be9cb6b3cd5, the content bot's daily draft, which lives in that bot's OWN MIND
// (a workspace in the company's account: the same key with X-MIND-Bot). The grader listed and read it there. A company bot's MIND is the
// company's own record: a full document id the main MIND lacks is looked up there, read-only. An id no bot MIND holds still holds the draft.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";

const T0 = Date.parse("2027-01-02T13:00:00Z");
const BOTS: BotLite[] = [{ id: "b_ceo", slug: "co-ceo", name: "CEO", purpose: "Runs it" }, { id: "b_con", slug: "co-content", name: "Content", purpose: "Writes" }];

const BOT_DOC = "2c2fa23c-7767-4c49-a74e-4be9cb6b3cd5";
const reads: Array<{ tool: string; action: string; mind?: string }> = [];
function fake(boardExtra: Array<{ title: string; description?: string; hex?: string }>) {
  reads.length = 0;
  const todos = new Map<string, Record<string, any>>();
  let n = 0;
  const mk = (hex?: string) => { const k = n++; return `${hex ?? String(k).padStart(8, "0")}-0000-4000-8000-${String(k).padStart(12, "0")}`; };
  function add(title: string, status: string, description = "", spec: Record<string, unknown> = {}, hex?: string) {
    const k = mk(hex);
    todos.set(k, { todo_id: k, project_id: "board", title, description, status, priority: "medium", spec, created_at: new Date(T0 - 30 * 86400_000 + n * 60_000).toISOString() });
    return k;
  }
  for (const b of boardExtra) add(b.title, "blocked", b.description ?? "", {}, b.hex);
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
    reads.push({ tool, action: String(args.action ?? ""), ...(args.mind ? { mind: String(args.mind) } : {}) });
    // The content bot's own MIND holds its daily draft; the main MIND does not.
    if (args.mind !== undefined && tool !== "documents") throw new Error(`bot MIND used for ${tool}`);
    if (tool === "documents" && args.mind === "co-content" && args.action === "get" && args.doc_id === BOT_DOC) return { id: BOT_DOC, title: "Draft - American Odds - 2026-12-28" };
    if (tool === "documents" && args.mind !== undefined) throw new Error("Document not found");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return { projects: [{ project_id: "board", title: "Company Autopilot" }] };
    if (tool === "folders") return { folders: [] };
    if (tool === "documents" && args.action === "list") return { documents: [{ id: "g", title: "Company goals" }] };
    if (tool === "documents" && args.doc_id === "g") return { id: "g", content: "# Company goals\nconfirmed\nGrow signups\n" + "x ".repeat(200) };
    if (tool === "documents") throw new Error("Document not found");
    if (tool === "remember") return { id: `ffffffff-0000-4000-8000-${String(++n).padStart(12, "0")}` };
    if (tool === "todos") {
      switch (args.action) {
        case "list": {
          const offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 50);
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
  return { mind, todos };
}

const draft = (cites: string) => "```markdown\n# Routine fix\n" + "A narrowed routine prompt with before and after text and the reason. ".repeat(8)
  + `\n## Sources\n${cites}\n` + "```\n```autopilot\nRESULT: done\nSUMMARY: narrowed prompt\n```";

async function run(cites: string, opts: { board?: Array<{ title: string; description?: string; hex?: string }>; bots?: BotLite[]; cardDescription?: string } = {}) {
  const f = fake(opts.board ?? []);
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-botfile-")), "u_co");
  store.set({ projectId: "board", goalsDocId: "g" });
  const card = await f.mind("todos", { action: "create", project_id: "board", title: "Narrow the Monthly Close prompt to 4 steps", description: opts.cardDescription ?? "", priority: "high", spec: { autopilot: { kind: "work", role: "ceo", value: 5, effort: 2, attempts: 0 } } }) as { todo_id: string };
  const grades: string[] = [];
  await runCycle({
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => opts.bots ?? BOTS, now: () => T0, gate: true, perCycle: 1,
    turn: async (_b, _thread, text): Promise<TurnOut> => {
      if (text.includes("You are the independent grader")) { grades.push(text); return { ok: true, finalText: '```grade\n{"score": 9, "errors": [], "unverified": [], "reasons": []}\n```', threadId: "t" }; }
      return { ok: true, finalText: text.includes("You were handed this item") ? draft(cites) : "[]", threadId: "t" };
    },
  }, "cycle", new AbortController().signal);
  const cited = grades[0] ? grades[0].slice(grades[0].indexOf("CITED SOURCES. The")).split("\n\n")[0] : "";
  return { grades, cited, card: f.todos.get(card.todo_id)! };
}


test("cycle: a document in a company bot's own MIND is the company's own record", async () => {
  const { cited, card } = await run(`- Last run saved MIND Document ${BOT_DOC} in the content bot's MIND`);
  assert.ok(cited, "the gate listed the cited sources");
  assert.ok(!/NOT in the company MIND/.test(cited), cited);
  assert.equal(card.spec.autopilot.grade?.passed, true, JSON.stringify(card.spec.autopilot.grade));
  const botReads = reads.filter((r) => r.mind);
  assert.ok(botReads.length >= 1 && botReads.every((r) => r.tool === "documents" && r.action === "get"), JSON.stringify(botReads));
});

test("cycle: a document id no bot MIND holds still holds the draft", async () => {
  const fakeId = "9d9d9d9d-1111-4222-8333-444455556666";
  const { card } = await run(`- Saved to MIND Document ${fakeId}`);
  assert.equal(card.spec.autopilot.grade?.passed, false, JSON.stringify(card.spec.autopilot.grade));
  assert.ok(card.spec.autopilot.grade?.reasons.some((r: string) => r.includes(fakeId)));
  assert.ok(reads.filter((r) => r.mind).every((r) => r.tool === "documents" && r.action === "get"));
});

test("cycle: only the company's own bots' MINDs are read: a document in another MIND still holds the draft", async () => {
  const { card } = await run(`- Saved to MIND Document ${BOT_DOC}`, { bots: [{ id: "b_ceo", slug: "co-ceo", name: "CEO", purpose: "Runs it" }] });
  assert.equal(card.spec.autopilot.grade?.passed, false, JSON.stringify(card.spec.autopilot.grade));
  assert.deepEqual([...new Set(reads.filter((r) => r.mind).map((r) => r.mind))], ["co-ceo"]);
});
