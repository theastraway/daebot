// Company autopilot, Dec 12 2026 08:00 ET (MIND to-do 13d36e4b): every team delegated its KPI card, and 4 of the 5 held KPI cards were
// held only by the gate's own citation check, for sources that do exist:
// - Company C (card 0863a4a8, 9/10): "90ab8964", the to-do the KPI snapshot itself names as the source of the proposed target.
// - AstraHQ (card b0f21fb5, 7.5/10): docs 47b300fc and d739f79a, filed by the execution lane earlier in the same cycle, after the
//   document index was read.
// - ACsquared (card fbb98f4a, 8.5/10): 12 ids that are the company's Leads folders (the grader itself opened them with mind_folders).
// - Company K (card e4adba67, 9/10): "robots.txt", the live site's file.
// (Company W's two repo paths really do not exist: that hold stays.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { checkCitations, citedSources, idsIn } from "../../src/autopilot/quality.ts";

test("citedSources: well-known site files are not MIND paths; real paths still are", () => {
  const c = citedSources("Checked robots.txt, sitemap.xml, sitemap-index.xml and llms.txt on the live site. Plan: docs/social/december_2026_plan.csv");
  assert.deepEqual(c.paths, ["docs/social/december_2026_plan.csv"]);
});

test("idsIn: full UUIDs and 8-hex short ids; plain words and numbers are not ids", () => {
  const ids = idsIn("target PROPOSED by the autopilot (MIND to-do 90ab8964); snapshot 0975e143-d9ee-47b9-acca-5d962091c408; 12345678; deadbeef; facade");
  assert.deepEqual(ids, ["90ab8964", "0975e143-d9ee-47b9-acca-5d962091c408"]);
});

test("checkCitations: a short filed id covers the full UUID it starts", () => {
  const r = checkCitations({ paths: [], ids: ["90ab8964-1111-4111-8111-111111111111", "90ab8964", "ffffffff"] }, [], ["90ab8964"]);
  assert.deepEqual(r.filed, ["90ab8964-1111-4111-8111-111111111111", "90ab8964"]);
  assert.deepEqual(r.missing, ["ffffffff"]);
});

// ---------------------------------------------------------------- a whole cycle
const H = 60 * 60_000;
const T0 = Date.parse("2026-12-12T13:00:00Z");
const KEY = "kpi:decisions";
const BOTS: BotLite[] = [{ id: "b_ceo", slug: "co-ceo", name: "CEO", purpose: "Runs it" }];
const LATE_DOC = "47b300fc-5fb1-4b93-abff-aa889a3af42f";   // filed after the index was read
const FOLDER = "4fc86528-8c63-4941-9c78-9325c9af6345";
const GHOST = "eeeeeeee-0000-4000-8000-000000000000";      // exists nowhere

function fake() {
  const todos = new Map<string, Record<string, any>>();
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return { projects: [{ project_id: "board", title: "Company Autopilot" }] };
    if (tool === "folders") return { folders: [{ id: "aaaaaaaa-0000-4000-8000-000000000001", name: "Projects", children: [{ id: FOLDER, name: "Leads", children: [] }] }] };
    if (tool === "documents" && args.action === "list") return { documents: [{ id: "g", title: "Company goals" }] };
    if (tool === "documents" && args.doc_id === LATE_DOC) return { id: LATE_DOC, title: "Financial Connectors Activation Plan" };
    if (tool === "documents" && args.doc_id === "g") return { id: "g", content: "# Company goals\nconfirmed\nOwner decisions waiting: target 5 or fewer (PROPOSED by the autopilot, MIND to-do 90ab8964; owner to confirm)\n" + "x ".repeat(200) };
    if (tool === "documents") throw new Error("Document not found");
    if (tool === "remember") return { id: id() };
    if (tool === "todos") {
      switch (args.action) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": if (!t) throw new Error("Not found"); return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: args.status ?? "open", spec: args.spec ?? {}, created_at: new Date(T0 - 3 * H + n * 1000).toISOString() }); return { todo_id: k }; }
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

const body = (extra: string) => "```markdown\n# Decision memos\n" + "Memo with options and a recommended pick, source: the board. ".repeat(8)
  + `\nTarget source: MIND to-do 90ab8964. Stripe row: MIND document ${LATE_DOC}. Leads folder ${FOLDER}. Site check: robots.txt allows /.\n${extra}\n` + "```\n```autopilot\nRESULT: done\nSUMMARY: three memos\n```";

async function run(deliverable: string, o: { repos?: string[] } = {}) {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-cite-")), "u_co");
  store.set({ projectId: "board", goalsDocId: "g", ...(o.repos ? { kpi: { repos: o.repos } } : {}) });
  const ghCalls: string[] = [];
  // The company's MIND GitHub connection: only theastraway/earthmind has app/landing.html and app/index.html.
  const mindRest = async (method: string, path: string, body?: any): Promise<unknown> => {
    if (method === "GET" && path === "/mcp/servers") return { servers: [{ id: "gh1", integration: "github", enabled: true }] };
    if (method === "POST" && path === "/mcp/servers/gh1/tools/call") {
      const a = body?.arguments ?? {};
      if (body?.name === "get_file_contents") {
        ghCalls.push(`${a.owner}/${a.repo}/${a.path}`);
        if (a.repo === "earthmind" && ["app/landing.html", "app/index.html", ".github/workflows/tests.yml"].includes(a.path)) return { text: "successfully downloaded text file (SHA: 4ed1b43d)\n<html></html>" };
        return { is_error: true, text: "Not Found" };
      }
      return { text: '{"total_count": 0}' };
    }
    throw new Error(`no rest route ${method} ${path}`);
  };
  for (let i = 0; i < 7; i++) {
    const r = await f.mind("todos", { action: "create", project_id: "board", title: `Approval needed: Choose option ${i}`, priority: "high", spec: { autopilot: { kind: "approval", action: `Choose vendor ${i} for the launch`, bot: "co-ceo", key: `k${i}` } } }) as { todo_id: string };
    f.todos.get(r.todo_id)!.status = "blocked";
  }
  await f.mind("todos", { action: "create", project_id: "board", title: "Cut owner decisions waiting from 9 to 5: one-page memos with a recommended pick for the top 3", priority: "high", spec: { autopilot: { kind: "work", role: "ceo", value: 5, effort: 2, kpi: KEY, attempts: 0 } } });
  const grades: string[] = [];
  await runCycle({
    company: "Co", tz: "America/New_York", store, mind: f.mind, mindRest: mindRest as never, bots: () => BOTS, now: () => T0, gate: true, perCycle: 1, kpi: true,
    turn: async (_b, _thread, text): Promise<TurnOut> => {
      if (text.includes("CITED SOURCES. The quality gate")) grades.push(text);
      return { ok: true, finalText: text.includes("You were handed this item") ? deliverable : "[]", threadId: "t" };
    },
  }, "cycle", new AbortController().signal);
  return Object.assign(grades, { ghCalls });
}

test("cycle: a same-cycle document, a folder id, a site file and an id the company's own goals name are not 'NOT in the company MIND'", async () => {
  const grades = await run(body(""));
  assert.ok(grades.length >= 1, "the grader saw the citation check");
  const g = grades[0].slice(grades[0].indexOf("CITED SOURCES. The")).split("\n\n")[0];
  assert.ok(!/NOT in the company MIND/.test(g), g);
  assert.match(g, new RegExp(`Found: [^\\n]*"${LATE_DOC}"`));
  assert.match(g, new RegExp(`Found: [^\\n]*"${FOLDER}"`));
  assert.match(g, /Filed by the autopilot itself[^\n]*"90ab8964"/);
  assert.ok(!g.includes("robots"), "robots.txt is not a cited MIND source");
});

test("cycle: an id that exists nowhere is still NOT in the company MIND", async () => {
  const grades = await run(body(`Also see MIND document ${GHOST}.`));
  assert.match(grades[0], new RegExp(`NOT in the company MIND: "${GHOST}"`));
});

test("cycle: a cited file in the company's own repo is found there (read-only); a file in no repo is still unverified", async () => {
  const grades = await run(body("Landing page: app/landing.html and index.html (served as app/index.html). Plan file: docs/social/december_2026_plan.csv"), { repos: ["theastraway/earthmind", "theastraway/earthmind-eye"] });
  const g = grades[0].slice(grades[0].indexOf("CITED SOURCES. The")).split("\n\n")[0];
  assert.match(g, /Found: [^\n]*"app\/landing.html"/);
  assert.match(g, /Found: [^\n]*"app\/index.html"/);
  assert.match(g, /Found: [^\n]*"index.html"/, "the bare name matches the repo file found beside it");
  assert.match(g, /NOT in the company MIND: "docs\/social\/december_2026_plan.csv"/);
  assert.ok(grades.ghCalls.every((c) => c.startsWith("theastraway/earthmind")), "only the company's own repos are read");
});

test("cycle: without company repos no GitHub read is made", async () => {
  const grades = await run(body("Landing page: app/landing.html"));
  assert.equal(grades.ghCalls.length, 0);
  assert.match(grades[0], /NOT in the company MIND: "app\/landing.html"/);
});

// Dec 15 2026 (Company K 16:00 ET, card 4e4ba28f): an entry titled "GitHub Actions on main: only tests.yml and claims-prebuild.yml exist".
test("cycle: a bare workflow name is found in .github/workflows; one in no repo stays unverified", async () => {
  const grades = await run(body("Duplicate entry: GitHub Actions on main: only tests.yml and ghost-build.yml exist"), { repos: ["theastraway/earthmind"] });
  const g = grades[0].slice(grades[0].indexOf("CITED SOURCES. The")).split("\n\n")[0];
  assert.match(g, /Found: [^\n]*"tests.yml"/);
  assert.match(g, /NOT in the company MIND: "ghost-build.yml"/);
});
