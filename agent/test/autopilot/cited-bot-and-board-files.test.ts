// Company autopilot, week Dec 26 2026 - Jan 1 2027 (MIND to-do d94568f7, from scorecard 9188e43d): 19 near-pass drafts (9-9.5/10, no
// factual error) were held only for a file name the company MIND does not hold as a document.
// - "DAEBOT.md" (9 holds: MIND for Science, Wick & Edge, AC2, YSF): the company bot's own instruction file, which the grader read with
//   bot_manage read_instructions. Not a MIND document, but the company's own record whenever the company has bots.
// - "latest-mac.yml", "latest.yml" (MIND CEO memos Dec 26 and 27): file names quoted from the title of an approval the memo cites by id
//   ("Approval needed: Restore the auto-update feed: serve latest-mac.yml ..."). The claim rests on that cited to-do, which is checked.
//   A file some other board item names (design/tokens.json, in no repo) does not count.
// The rework card's own text (which quotes the gate's finding) never counts, and a file nobody names still holds the draft.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { namesFile, ownRecordText } from "../../src/autopilot/quality.ts";

const T0 = Date.parse("2027-01-02T13:00:00Z");
const BOTS: BotLite[] = [{ id: "b_ceo", slug: "co-ceo", name: "CEO", purpose: "Runs it" }, { id: "b_soc", slug: "co-social", name: "Social", purpose: "Posts" }];

function fake(boardExtra: Array<{ title: string; description?: string; hex?: string }>) {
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

test("cycle: DAEBOT.md, the company bot's own instruction file, is not a missing source", async () => {
  const { cited, card } = await run("- Company fact from DAEBOT.md (bot_manage read_instructions co-social)");
  assert.ok(cited, "the gate listed the cited sources");
  assert.ok(!/NOT in the company MIND/.test(cited), cited);
  assert.equal(card.spec.autopilot.grade?.passed, true, JSON.stringify(card.spec.autopilot.grade));
});

test("cycle: <bot slug>/DAEBOT.md is the bot's own file too", async () => {
  const { card } = await run("- co-social/DAEBOT.md, Never section");
  assert.equal(card.spec.autopilot.grade?.passed, true, JSON.stringify(card.spec.autopilot.grade));
});

test("cycle: DAEBOT.md under a folder that is no company bot still holds the draft", async () => {
  const { card } = await run("- templates/DAEBOT.md");
  assert.equal(card.spec.autopilot.grade?.passed, false, JSON.stringify(card.spec.autopilot.grade));
  assert.ok(card.spec.autopilot.grade?.reasons.some((r: string) => /templates\/DAEBOT\.md/.test(r)));
});

test("cycle: file names on the same line as a board to-do's id, quoted from that to-do, are the company's own records", async () => {
  const { cited, card } = await run("| 19 | `f3ea0040` | Restore the auto-update feed: serve latest-mac.yml, latest.yml | **Approve** |", {
    board: [{ hex: "f3ea0040", title: "Approval needed: Restore the auto-update feed: serve latest-mac.yml, latest.yml, latest-linux.yml", description: "Every update file returns HTTP 404: /latest-mac.yml, /latest.yml" }],
  });
  assert.ok(!/NOT in the company MIND/.test(cited), cited);
  assert.equal(card.spec.autopilot.grade?.passed, true, JSON.stringify(card.spec.autopilot.grade));
});

test("cycle: a file name only an uncited board to-do names (not the to-do on its line) still holds the draft", async () => {
  const { card } = await run("- Dark hex from design/tokens.json (see to-do 85ec8047 for the other choice)", {
    board: [{ hex: "85ec8047", title: "Approval needed: Confirm dark hex", description: "Pick ink #0A0A0A or #1C1917" }, { title: "Approval needed: Confirm dark hex", description: "Choose dark hex from design/tokens.json: ink #0A0A0A" }],
  });
  assert.equal(card.spec.autopilot.grade?.passed, false, JSON.stringify(card.spec.autopilot.grade));
});

test("cycle: a file name only the rework card itself quotes (the gate's own finding) still holds the draft", async () => {
  const { card } = await run("- design/tokens.json", { cardDescription: "Fix and re-queue.\n- Cites 1 source the company MIND does not have (\"design/tokens.json\")\n- design/tokens.json" });
  assert.equal(card.spec.autopilot.grade?.passed, false, JSON.stringify(card.spec.autopilot.grade));
  assert.ok(card.spec.autopilot.grade?.reasons.some((r: string) => /design\/tokens\.json/.test(r)));
});

test("namesFile matches whole file names only; ownRecordText drops the gate's own findings", () => {
  assert.equal(namesFile("serve /latest-mac.yml and latest.yml", "latest.yml"), true);
  assert.equal(namesFile("serve notlatest.yml", "latest.yml"), false);
  assert.equal(namesFile("serve latest.yml.bak", "latest.yml"), false);
  assert.equal(namesFile("LATEST-MAC.YML", "latest-mac.yml"), true);
  const t = ownRecordText(["Real: feed.yml", "Unverified: \"cited source \"x.json\" is not in the company MIND\"", "- Cites 1 source the company MIND does not have (\"y.json\")"]);
  assert.equal(namesFile(t, "feed.yml"), true);
  assert.equal(namesFile(t, "x.json"), false);
  assert.equal(namesFile(t, "y.json"), false);
});
