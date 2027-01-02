// Company autopilot, Jan 2 2027 (MIND to-do 113bc032): a revision keeps the draft PR the first reply wrote.
// MIND for Science's QA bot answered the CSS contrast item with a pr step (repo theastraway/mind-for-science, path app/static/style.css)
// and an EDIT block. The grader sent the prose back for one wrong contrast figure (3.96:1, really 3.73:1). The revise prompt asked only for
// "RESULT and SUMMARY", so the revised reply kept the pr step but dropped its path line and EDIT block; the lane sent the fix to the owner
// ("the file path is missing or touches CI, secrets or a parent folder") instead of opening the draft PR.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { carryPrFiles, executionLane, parseExecute } from "../../src/autopilot/execute.ts";
import { KEEP_STEPS, correctionPrompt, revisePrompt } from "../../src/autopilot/quality.ts";
import type { Grade } from "../../src/autopilot/quality.ts";

const REPO = "theastraway/mind-for-science";
const PATH = "app/static/style.css";
const CSS = [
  ":root{--bg:#0a0a0a;--text:#ececec;--red:#f43f3f;--red2:#ff5a6e;--cyan:#37e6ff;--radius:14px}",
  "button{background:var(--red);color:#fff;border:0;border-radius:10px;padding:12px 16px}",
  "input:focus,textarea:focus{outline:none;border-color:var(--cyan)}",
  "",
].join("\n");
const EDIT = [`<<<EDIT ${PATH}>>>`, "<<<<<<< SEARCH", "--red:#f43f3f", "=======", "--red:#d63030", ">>>>>>> REPLACE",
  "<<<<<<< SEARCH", "input:focus,textarea:focus{outline:none;border-color:var(--cyan)}", "=======", "input:focus,textarea:focus{outline:none;box-shadow:0 0 0 2px var(--cyan)}", ">>>>>>> REPLACE", "<<<END EDIT>>>"];
const PROSE = (ratio: string) => "```markdown\n# CSS accessibility fixes\n" + `White on #f43f3f is ${ratio}; white on #d63030 is 4.86:1 (WCAG AA needs 4.5:1). `.repeat(8) + "\n```";
// what the QA bot wrote first (path and EDIT block), and the revision (path line and EDIT block gone; body written YAML-style)
const FIRST = [PROSE("3.96:1"), "```autopilot", "RESULT: done", "SUMMARY: draft PR with the two CSS fixes", "EXECUTE", "kind: pr", "title: Fix button contrast and focus indicator for WCAG AA", `repo: ${REPO}`, `path: ${PATH}`, "body: Two CSS accessibility fixes.", "```", "", ...EDIT].join("\n");
const REVISED = [PROSE("3.73:1"), "```autopilot", "RESULT: done", "SUMMARY: corrected the contrast figure", "EXECUTE", "kind: pr", "title: CSS accessibility fixes button contrast + focus indicator", `repo: ${REPO}`, "body: |", "  Two WCAG-driven fixes to app/static/style.css.", "```"].join("\n");

test("revise and correction prompts ask for every EXECUTE step again, with its path and FILE/EDIT block", () => {
  const g: Grade = { score: 6, errors: ["3.96:1 -> 3.73:1"], unverified: [], reasons: [] } as unknown as Grade;
  assert.match(revisePrompt(g, { task: "t", draft: "d" }), /RESULT and SUMMARY and every EXECUTE block from your last reply again, in full \(a pr step with its repo: and path: lines, and its FILE or EDIT block after the fence\)/);
  assert.ok(correctionPrompt(g, { task: "t", draft: "d" }).includes(KEEP_STEPS));
});

test("carryPrFiles: the revised pr step takes the path and EDIT hunks of the first reply's step to the same repo", () => {
  const [rev] = parseExecute(REVISED);
  assert.equal(rev.path, undefined, "the revision lost its path");
  assert.equal(executionLane(rev, { ownRepos: [REPO] }).lane, "approval", "as on Jan 2: sent to the owner");
  const [fixed] = carryPrFiles([rev], parseExecute(FIRST));
  assert.equal(fixed.path, PATH);
  assert.match(fixed.edits ?? "", /--red:#d63030/);
  assert.equal(fixed.title, rev.title, "the revision's own title and body stay");
  assert.equal(executionLane(fixed, { ownRepos: [REPO] }).lane, "execute");
});

test("carryPrFiles leaves alone: a step with its own path and file, another repo, a different path, two candidates, other kinds", () => {
  const first = parseExecute(FIRST);
  const own = parseExecute(FIRST)[0];
  assert.equal(carryPrFiles([own], first)[0], own);
  const other = { ...parseExecute(REVISED)[0], repo: "theastraway/other" };
  assert.equal(carryPrFiles([other], first)[0].path, undefined);
  const wrongPath = { ...parseExecute(REVISED)[0], path: "app/static/app.js" };
  assert.equal(carryPrFiles([wrongPath], first)[0].edits, undefined);
  const two = [...first, { ...first[0], path: "app/static/login.css" }];
  assert.equal(carryPrFiles(parseExecute(REVISED), two)[0].path, undefined, "two earlier pr steps to the repo: no guessing");
  const doc = { kind: "doc", title: "note", body: "x" };
  assert.deepEqual(carryPrFiles([doc], first), [doc]);
});

// ------------------------------------------------------------------------------------------------ the whole cycle, gate on
const BOTS: BotLite[] = [{ id: "b_000000000001", slug: "mfs-ceo", name: "CEO", purpose: "Runs the company" }, { id: "b_000000000002", slug: "mfs-qa", name: "QA Tester", purpose: "QA and web fixes" }];
const T0 = Date.parse("2027-01-02T16:00:30Z");
const GOALS = "# Company goals\nconfirmed\n## Goals\n- Pilot labs\n" + "detail ".repeat(40);
const FAIL = '```grade\n{"score": 6, "errors": ["the deliverable says 3.96:1 for white on #f43f3f; it is 3.73:1"], "unverified": [], "reasons": ["one wrong contrast figure"]}\n```';
const PASS = '```grade\n{"score": 10, "errors": [], "unverified": [], "reasons": ["figures verified"]}\n```';

function fakeMind() {
  const todos = new Map<string, Record<string, any>>();
  const docs = new Map<string, { title: string; content: string }>([["goals", { title: "Company goals", content: GOALS }]]);
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, unknown>): Promise<unknown> {
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co", name: "Co" }] };
    if (tool === "projects") return { projects: [{ project_id: "board", title: "Company Autopilot" }] };
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, v]) => ({ id: k, title: v.title })) };
    if (tool === "documents") { const d = docs.get(String(args.doc_id)); if (!d) throw new Error("404"); return { id: args.doc_id, content: d.content }; }
    if (tool === "remember") { const k = id(); docs.set(k, { title: String(args.title), content: String(args.content) }); return { id: k }; }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      switch (a) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority ?? "medium", status: "open", spec: args.spec ?? {}, created_at: new Date(T0 - 3_600_000 + n).toISOString(), updated_at: new Date(T0).toISOString() }); return { todo_id: k }; }
        case "update": if (!t) throw new Error("404"); for (const f of ["status", "spec", "notes", "title", "description", "priority"]) if (args[f] !== undefined) t[f] = args[f]; return t;
        case "start": t!.status = "in_progress"; return t;
        case "complete": t!.status = "done"; return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`fake MIND: no route ${tool} ${a}`);
  }
  return { mind, todos };
}

function fakeGithub() {
  const calls: { name: string; args: Record<string, any> }[] = [];
  async function mindRest(method: string, path: string, body?: unknown): Promise<unknown> {
    if (method === "GET" && path === "/mcp/servers") return { servers: [{ id: "srv_gh", name: "github", enabled: true }] };
    const b = body as { name: string; arguments: Record<string, any> };
    calls.push({ name: b.name, args: b.arguments });
    switch (b.name) {
      case "search_repositories": return { text: JSON.stringify({ total_count: 1, items: [{ full_name: REPO, default_branch: "main" }] }) };
      case "get_file_contents":
        if (b.arguments.path !== PATH) return { is_error: true, text: "Failed to get file contents. The path does not point to a file or directory, or the file does not exist in the repository." };
        return { ok: true, text: `successfully downloaded text file (SHA: abcdef1234567)\n${CSS}`, truncated: false };
      case "create_branch": case "create_or_update_file": return { text: "{}" };
      case "create_pull_request": return { text: `{"html_url":"https://github.com/${REPO}/pull/12"}` };
      case "pull_request_read": return { text: JSON.stringify({ state: "pending", total_count: 0, statuses: [] }) };
      default: return { is_error: true, text: `no fake for ${b.name}` };
    }
  }
  return { mindRest, calls };
}

test("cycle: the grader sends the prose back, the revision drops the path and EDIT block, and the draft PR still opens", async () => {
  const m = fakeMind();
  const gh = fakeGithub();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-rev-pr-")), "u_mfs");
  store.set({ projectId: "board", goalsDocId: "goals", kpi: { repos: [REPO] } as never });
  const item = (await m.mind("todos", { action: "create", project_id: "board", title: "Web engineer deploy CSS accessibility fixes button contrast + focus indicator", priority: "high", spec: { autopilot: { kind: "work", role: "qa", value: 3, effort: 2, attempts: 0 } } }) as { todo_id: string }).todo_id;
  for (let k = 0; k < 4; k++) await m.mind("todos", { action: "create", project_id: "board", title: `Draft pilot lab note ${k}`, priority: "low", spec: { autopilot: { kind: "work", role: "ceo", value: 1, effort: 5, attempts: 0 } } });
  let grades = 0;
  const work: string[] = [];
  const deps: CycleDeps = {
    company: "MINDforScience", tz: "America/New_York", store, mind: m.mind, bots: () => BOTS, now: () => T0, gate: true, perCycle: 1, mindRest: gh.mindRest as CycleDeps["mindRest"], sleep: async () => {},
    async turn(_b, _thread, text): Promise<TurnOut> {
      if (text.includes("You are the independent grader")) return { ok: true, finalText: grades++ === 0 ? FAIL : PASS, threadId: "g" };
      if (text.includes("did not pass the grader")) { work.push(text); return { ok: true, finalText: REVISED, threadId: "w" }; }
      if (text.includes("You were handed this item")) { work.push(text); return { ok: true, finalText: FIRST, threadId: "w" }; }
      return { ok: true, finalText: "[]", threadId: "p" };
    },
  };
  await runCycle(deps, "cycle", new AbortController().signal);
  assert.equal(work.length, 2, "the first reply and one revision");
  assert.ok(work[1].includes(KEEP_STEPS), "the revise prompt asks for the steps again");
  const names = gh.calls.map((c) => c.name);
  assert.ok(names.includes("create_pull_request"), `a draft PR opened: ${names.join(",")} ${JSON.stringify(m.todos.get(item)!.spec.autopilot)}`);
  const commit = gh.calls.find((c) => c.name === "create_or_update_file")!;
  assert.equal(commit.args.path, PATH);
  assert.match(commit.args.content, /--red:#d63030/);
  assert.match(commit.args.content, /box-shadow:0 0 0 2px var\(--cyan\)/);
  assert.equal(gh.calls.find((c) => c.name === "create_pull_request")!.args.draft, true);
  const approvals = [...m.todos.values()].filter((t) => String(t.title).startsWith("Approval needed: CSS accessibility"));
  assert.equal(approvals.length, 0, "nothing sent to the owner");
  assert.ok(m.todos.get(item)!.spec.autopilot.executed.some((x: { kind: string; ref: string }) => x.kind === "pr" && x.ref === `https://github.com/${REPO}/pull/12`));
});
