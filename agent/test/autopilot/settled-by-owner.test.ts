// Company autopilot, Dec 16 2026 08:00 ET (MIND to-do a241e86c):
// - MIND card dfefc2eb passed at 9/10 telling the owner to undo his own newer pricing decision: neither the author nor the grader had been
//   given what the owner already settled. The goals document's "## Settled by the owner" section now reaches both, whole.
// - ACsquared card 19f267ca (9.5/10) was held for "tax.ny.gov/pit/efile/annual_filing_fee.htm", a government page read as a MIND path.
// - EarthMind card d04b672d (8.5/10) was held for three files of its own repo named without their folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { SETTLED_MAX, planPrompt, splitSettled, workPrompt } from "../../src/autopilot/core.ts";
import type { BoardItem, BotLite } from "../../src/autopilot/core.ts";
import { citedSources, gradePrompt } from "../../src/autopilot/quality.ts";

const SETTLED = "- Pricing (owner, Dec 2 2026): Basic $49, Pro $249. The older $29 and $149 are retired.";
const GOALS = `# Company goals\nconfirmed\n\n## 1. Grow\n${"- a long goal line\n".repeat(200)}\n## Settled by the owner\n${SETTLED}\n### Operator\n- Example LLC runs the site.\n\n## Weekly KPIs\n\n| KPI | Current value | Target |\n|---|---|---|\n| Visits | 2 | 1,000 |\n`;

test("splitSettled: takes the section out whole, sub-headings included, and leaves the rest of the goals", () => {
  const s = splitSettled(GOALS);
  assert.equal(s.settled, `${SETTLED}\n### Operator\n- Example LLC runs the site.`);
  assert.ok(!s.goals.includes("$249") && s.goals.includes("## 1. Grow") && s.goals.includes("| Visits | 2 | 1,000 |"));
  assert.deepEqual(splitSettled("# Company goals\nGrow"), { goals: "# Company goals\nGrow", settled: "" });
  assert.equal(splitSettled("## Settled by the owner\n- last section").settled, "- last section");
  assert.equal(splitSettled(`## Settled by the owner\n${"x".repeat(SETTLED_MAX * 2)}`).settled.length, SETTLED_MAX);
});

test("the author, the planner and the grader all read the settled section, even when the goals are cut", () => {
  const { goals, settled } = splitSettled(GOALS);
  const c = { name: "Co", goals, goalsProposed: false, settled };
  const item = { id: "i", title: "Decision memos", status: "open", auto: {} } as unknown as BoardItem;
  for (const p of [workPrompt(c, item, { cycle: "c" }), planPrompt(c, { board: [], roster: [], cycle: "c", want: 1 })]) {
    assert.ok(p.includes(SETTLED));
    assert.match(p, /never contradict one, recommend undoing one, or ask the owner to decide one again/);
  }
  const g = gradePrompt({ company: "Co", title: "t", body: "b", settled });
  assert.ok(g.includes(SETTLED));
  assert.match(g, /SETTLED BY THE OWNER\..*has a factual error/);
  // Nothing changes for a company with no such section.
  const none = { name: "Co", goals: "Grow", goalsProposed: false };
  assert.doesNotMatch(workPrompt(none, item, { cycle: "c" }) + planPrompt(none, { board: [], roster: [], cycle: "c", want: 1 }) + gradePrompt({ company: "Co", title: "t", body: "b" }), /Settled by the owner/i);
});

test("citedSources: a government or .edu page without its scheme is a web address, not a MIND path", () => {
  const line = "| NY LLC annual filing fee (Form IT-204-LL) | **$25** (annual) | tax.ny.gov/pit/efile/annual_filing_fee.htm [#c10] |";
  assert.deepEqual(citedSources(line).paths, []);
  assert.deepEqual(citedSources("See law.cornell.edu/uscode/text.html and dos.ny.gov/forming-llc.html.").paths, []);
  // Real paths stay citations, also when a folder or file name starts like a domain.
  assert.deepEqual(citedSources("Source: docs/gov/plan.md and foo.config.json").paths, ["docs/gov/plan.md", "foo.config.json"]);
});

// ---------------------------------------------------------------- a whole cycle
const BOTS: BotLite[] = [{ id: "b_ceo", slug: "co-ceo", name: "CEO", purpose: "Runs it" }];
const APP_FILES = ["app/godseye-land.json", "app/demo.html"];

async function run(deliverable: string, repos: string[]) {
  const todos = new Map<string, Record<string, any>>();
  let n = 0;
  const mind = async (tool: string, args: Record<string, any>): Promise<unknown> => {
    const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return { projects: [{ project_id: "board", title: "Company Autopilot" }] };
    if (tool === "folders") return { folders: [] };
    if (tool === "documents" && args.action === "list") return { documents: [{ id: "g", title: "Company goals" }] };
    if (tool === "documents" && args.doc_id === "g") return { id: "g", content: GOALS };
    if (tool === "documents") throw new Error("Document not found");
    if (tool === "remember") return { id: `r${++n}` };
    if (tool === "todos") {
      switch (args.action) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": if (!t) throw new Error("Not found"); return t;
        case "create": { const k = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`; todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, status: "open", spec: args.spec ?? {}, created_at: "2026-12-16T10:00:00Z" }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "title", "description", "notes"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "complete": t!.status = "done"; return t;
        case "start": t!.status = "in_progress"; return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`no route ${tool} ${args.action}`);
  };
  const reads: string[] = [];
  const mindRest = async (method: string, path: string, body?: any): Promise<unknown> => {
    if (method === "GET" && path === "/mcp/servers") return { servers: [{ id: "gh1", integration: "github", enabled: true }] };
    if (method === "POST" && body?.name === "get_file_contents") {
      const a = body.arguments;
      reads.push(`${a.repo}/${a.path}`);
      if (a.repo === "earthmind" && APP_FILES.includes(a.path)) return { text: "successfully downloaded text file (SHA: 4ed1b43d)\n{}" };
      if (a.repo === "earthmind" && a.path === "README.md") return { text: "successfully downloaded text file (SHA: 4ed1b43e)\n# EarthMind\n`index.json` + `overview.json` (county terrain)." };
      return { is_error: true, text: "Not Found" };
    }
    return { text: '{"total_count": 0}' };
  };
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-settled-")), "u_co");
  store.set({ projectId: "board", goalsDocId: "g", kpi: { repos } });
  await mind("todos", { action: "create", project_id: "board", title: "Draft the public deploy plan", spec: { autopilot: { kind: "work", role: "ceo", value: 5, effort: 2, attempts: 0 } } });
  const work: string[] = [], grades: string[] = [];
  await runCycle({
    company: "Co", tz: "America/New_York", store, mind: mind as never, mindRest: mindRest as never, bots: () => BOTS, now: () => Date.parse("2026-12-16T13:00:00Z"), gate: true, perCycle: 1,
    turn: async (_b, _thread, text): Promise<TurnOut> => {
      if (text.includes("quality gate] You are the independent grader")) grades.push(text);
      if (text.includes("You were handed this item")) { work.push(text); return { ok: true, finalText: deliverable, threadId: "t" }; }
      return { ok: true, finalText: "[]", threadId: "t" };
    },
  }, "cycle", new AbortController().signal);
  return { work, grades, reads };
}

const PLAN = "```markdown\n# Deploy plan\n" + "A step with its reason and its source in the repo listing. ".repeat(10)
  + "\n| Index files | `overview.json` per tile set | README |\n`godseye-land.json`, `demo.html`, `ghost-data.json`\nBuild output directory: `app/`\n```\n```autopilot\nRESULT: done\nSUMMARY: the plan\n```";

test("cycle: the settled section reaches the author and the grader from the goals document", async () => {
  const r = await run(PLAN, []);
  assert.ok(r.work.length >= 1 && r.grades.length >= 1);
  assert.ok(r.work[0].includes(SETTLED));
  assert.match(r.grades[0], /<<<SETTLED\n- Pricing \(owner, Dec 2 2026\)/);
});

test("cycle: repo files named without their folder, or described by the README, are found; an invented one is not", async () => {
  const r = await run(PLAN, ["theastraway/earthmind", "theastraway/earthmind-eye"]);
  const g = r.grades[0].slice(r.grades[0].indexOf("CITED SOURCES. The")).split("\n\n")[0];
  for (const f of ["overview.json", "godseye-land.json", "demo.html"]) assert.match(g, new RegExp(`Found: [^\\n]*"${f}"`), g);
  assert.match(g, /NOT in the company MIND: "ghost-data.json"/);
  assert.equal(r.reads.filter((x) => x === "earthmind/README.md").length, 1, "each README is read once per cycle");
});
