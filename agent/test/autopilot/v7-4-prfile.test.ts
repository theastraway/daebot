// Company autopilot v7.4: the file a draft PR commits is the file, never the worker's summary of it.
// Fixtures: the two real bad payloads of Dec 7 2026 (theastraway/earthmind #33 and theastraway/hook-and-half #13), verbatim.
// The private repos' own files are not copied here (this repo is public): the bases are synthetic files of the same size and shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { REPLY_FORMAT, parseResult } from "../../src/autopilot/core.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { executionLane, parseExecute } from "../../src/autopilot/execute.ts";
import { CITATION_MARK, checkSyntax, isNotFound, looksLikeProse, nodeForCheck, parseFileContents, parseFiles, validatePrFile } from "../../src/autopilot/prfile.ts";

// ------------------------------------------------------------------------------------------------ the two real bad payloads
const EARTHMIND_33 = "Step 1 of 8 from the adopted Auth System Direction (Decision - Auth System Direction - 2026-12-03, MIND✓ #c20). Validates X-MIND-Key header against MIND_API_KEY env var. No OAuth, no Neon, no endpoint protection yet. Response pattern follows api/_lib/http.js (SURFACE✓ #c22): res.status().send(JSON.stringify(...)). Header lookup follows api/_lib/meter.js (SURFACE✓ #c23): h['x-mind-key']. Creates branch feat/auth-middleware from main (no such branch existed per SURFACE✓ #c18). No auth.js existed in api/_lib/ (SURFACE✓ #c21).";
const HOOK_AND_HALF_13 = "Updated LAUNCH_SOCIAL_PACK.md with three URL swaps: S03 from /learn/guides to /start-here (both return 404 on live site per SURFACE✓ #c10, #c9), S09 and L01 from /learn/free-course to /start-here (same 404 confirmation). Added source citation for +200 implied-probability arithmetic (standard positive-odds formula 100/(odds+100) per industry reference SURFACE✓ #c13, consistent with Northwind's own +300→25% example per SURFACE✓ #c12). Added change log section at bottom. All held posts, reply templates and owner-step placeholders unchanged.";
const strip = (s: string) => s.replace(/\b(?:SURFACE|MIND)✓\s*(?:#c\d+)?/g, "").replace(/#c\d+/g, "");

/** A social-pack shaped Markdown file of about 11.4 KB (the size of the real one on hook-and-half's default branch). */
const PACK = ["# Launch social pack", "", "Owner steps are marked [OWNER].", ""].concat(
  Array.from({ length: 52 }, (_, i) => [`## S${String(i + 1).padStart(2, "0")}`, "", `Post ${i + 1}: a short line about the launch with a link to https://example.com/start-here and a held flag.`, "Status: held until the owner approves.", "Reply template: thanks for the question, the guide is linked above.", ""].join("\n")),
).join("\n");

const FEEDBACK_YML = [
  "name: Feedback & Feature Request",
  "description: Tell us what you were trying to do and what blocked you.",
  'title: "[Feedback] "',
  "labels: [feedback]",
  "body:",
  "  - type: markdown",
  "    attributes:",
  "      value: |",
  "        Thanks for sharing your feedback. One request per issue, please.",
  "  - type: textarea",
  "    id: goal",
  "    attributes:",
  "      label: What were you trying to do?",
  '      placeholder: "I was trying to..."',
  "    validations:",
  "      required: true",
].join("\n") + "\n";

const AUTH_JS = [
  "// X-MIND-Key check for the API routes.",
  "export function requireKey(req, res) {",
  "  const h = req.headers || {};",
  "  const key = h['x-mind-key'];",
  "  if (!key || key !== process.env.MIND_API_KEY) {",
  "    res.status(401).send(JSON.stringify({ error: 'unauthorized' }));",
  "    return false;",
  "  }",
  "  return true;",
  "}",
].join("\n") + "\n";

// ------------------------------------------------------------------------------------------------ the guards
test("v7.4 guard: the earthmind #33 auth.js payload is refused (citation markers), and without them it still does not parse", () => {
  const v = validatePrFile({ path: "api/_lib/auth.js", content: EARTHMIND_33 });
  assert.equal(v.ok, false);
  assert.match((v as { why: string }).why, /citation markers/);
  const bare = strip(EARTHMIND_33);
  assert.doesNotMatch(bare, CITATION_MARK);
  assert.equal(checkSyntax("api/_lib/auth.js", bare).ok, false, "prose is not JavaScript (node --check)");
  assert.equal(validatePrFile({ path: "api/_lib/auth.js", content: bare }).ok, false);
});

test("v7.4 guard: the hook-and-half #13 payload is refused (markers), and without them for the >70% shrink of the 11 KB pack", () => {
  assert.ok(PACK.length > 10_500 && PACK.length < 12_500, `synthetic base is ${PACK.length} chars`);
  const v = validatePrFile({ path: "docs/gtm/LAUNCH_SOCIAL_PACK.md", content: HOOK_AND_HALF_13, base: PACK, task: "Fix 3 broken URLs and cite the odds math" });
  assert.equal(v.ok, false);
  assert.match((v as { why: string }).why, /citation markers/);
  const s = validatePrFile({ path: "docs/gtm/LAUNCH_SOCIAL_PACK.md", content: strip(HOOK_AND_HALF_13), base: PACK, task: "Fix 3 broken URLs" });
  assert.equal(s.ok, false);
  assert.match((s as { why: string }).why, /shrink from \d+ to \d+ characters \(over 70% cut\)/);
});

test("v7.4 guard: the citation markers in their forms", () => {
  for (const t of ["SURFACE✓ #c22", "per MIND✓", "WEB ✓", "see ✓#c4", "(REPO✓ #c1)"]) assert.match(t, CITATION_MARK, t);
  for (const t of ["MIND_API_KEY", "a ✓ checkmark list", "SURFACE area"]) assert.doesNotMatch(t, CITATION_MARK, t);
});

test("v7.4 guard: real code and config parse and pass; broken or prose code is refused", () => {
  const ok: [string, string][] = [
    ["api/_lib/auth.js", AUTH_JS],
    ["lib/a.cjs", "const x = require('x');\nmodule.exports = { x };\n"],
    ["src/a.ts", "export interface A { n: number }\nexport const f = (a: A): number => a.n * 2;\n"],
    ["app/main.py", "def f(a: int) -> int:\n    return a * 2\n"],
    ["package.json", '{ "name": "x", "version": "1.0.0" }\n'],
    [".github/ISSUE_TEMPLATE/feedback.yml", FEEDBACK_YML],
    ["docs/NOTES.md", "# Notes\n\nA sentence of prose is fine in Markdown. It is a document.\n"],
  ];
  for (const [path, content] of ok) assert.deepEqual(validatePrFile({ path, content }), { ok: true }, path);
  const bad: [string, string, RegExp][] = [
    ["src/a.js", "export function f( {\n  return 1;\n", /not valid JavaScript/],
    ["src/a.ts", "export const f = (a: number => a;\n", /not valid TypeScript/],
    ["package.json", '{ "name": "x", }\n', /not valid JSON/],
    ["config.yml", "This config sets the timeout to thirty seconds. It also enables the cache for all routes.\n", /not a YAML mapping/],
    ["src/b.ts", "// Adds the auth check to every route. It reads the header and compares it to the env var. No OAuth yet, that is step two.\nexport {};\n", /prose sentences/],
  ];
  for (const [path, content, why] of bad) {
    const v = validatePrFile({ path, content });
    assert.equal(v.ok, false, path);
    assert.match((v as { why: string }).why, why, path);
  }
  const py = "def f(:\n  pass\n";
  if (checkSyntax("x.py", py).skipped !== true) assert.match((validatePrFile({ path: "x.py", content: py }) as { why: string }).why, /not valid Python/);
});

test("v7.4 guard: the syntax check runs a real node under any runtime (bun test, the bun-compiled binary) and never spawns itself", () => {
  const isBun = typeof (process.versions as Record<string, string | undefined>).bun === "string";
  assert.equal(nodeForCheck(), isBun ? "node" : process.execPath);
  // the same verdicts whichever runtime runs this file
  assert.deepEqual(checkSyntax("api/_lib/auth.js", AUTH_JS), { ok: true });
  assert.equal(checkSyntax("src/a.js", "export function f( {\n  return 1;\n").ok, false);
  assert.deepEqual(checkSyntax("src/a.ts", "export interface A { n: number }\nexport const f = (a: A): number => a.n * 2;\n"), { ok: true });
  assert.equal(checkSyntax("src/a.ts", "export const f = (a: number => a;\n").ok, false);
});

test("v7.4 guard: shrink rules: >70% cut or under 5 lines refused unless the task says delete / stub", () => {
  const base = Array.from({ length: 20 }, (_, i) => `line ${i} of the guide with some words in it`).join("\n") + "\n";
  const small = "line 0\nline 1\nline 2\n";
  assert.equal(validatePrFile({ path: "docs/guide.md", content: small, base }).ok, false);
  // under 5 lines without a >70% cut
  const fourLong = Array.from({ length: 4 }, () => "x".repeat(200)).join("\n") + "\n";
  const v = validatePrFile({ path: "docs/guide.md", content: fourLong, base });
  assert.equal(v.ok, false);
  assert.match((v as { why: string }).why, /from 20 lines to 4/);
  for (const task of ["Delete the old guide", "Replace the file with a stub", "Truncate the changelog", "Remove the contents of the guide"]) assert.deepEqual(validatePrFile({ path: "docs/guide.md", content: small, base, task }), { ok: true }, task);
  // a normal edit passes; a new file has no base to compare
  assert.deepEqual(validatePrFile({ path: "docs/guide.md", content: base.replace("line 3", "line three"), base }), { ok: true });
  assert.deepEqual(validatePrFile({ path: "docs/new.md", content: small }), { ok: true });
  assert.equal(validatePrFile({ path: "docs/x.md", content: "  \n" }).ok, false);
});

test("v7.4 looksLikeProse: sentences vs code", () => {
  assert.equal(looksLikeProse(strip(EARTHMIND_33)), true);
  assert.equal(looksLikeProse(AUTH_JS), false);
  assert.equal(looksLikeProse(FEEDBACK_YML), false);
});

// ------------------------------------------------------------------------------------------------ the FILE channel
test("v7.4 parseFiles: sentinel blocks keep fences intact, an unclosed block is dropped, the rest is the reply", () => {
  const md = "# Guide\n\n```bash\nnpm test\n```\n";
  const t = `Intro\n<<<FILE docs/guide.md>>>\n${md}<<<END FILE>>>\nmiddle\n<<<FILE: \`src/a.ts\`>>>\nexport const a = 1;\n<<<END FILE>>>\n<<<FILE cut.js>>>\nconst x =`;
  const { files, rest } = parseFiles(t);
  assert.equal(files.get("docs/guide.md"), md);
  assert.equal(files.get("src/a.ts"), "export const a = 1;\n");
  assert.equal(files.has("cut.js"), false);
  assert.match(rest, /^Intro\nmiddle\n<<<FILE cut\.js>>>/);
});

test("v7.4 parseExecute: a pr step takes its file from the FILE block, the body stays the PR description; legacy body still works", () => {
  const reply = [
    "# Auth step 1", "Real write-up. ".repeat(20),
    "```autopilot", "RESULT: done", "SUMMARY: auth middleware",
    "EXECUTE", "kind: pr", "title: Add X-MIND-Key middleware", "repo: theastraway/earthmind", "path: api/_lib/auth.js", `body: ${EARTHMIND_33}`,
    "```",
    "<<<FILE api/_lib/auth.js>>>", AUTH_JS.trimEnd(), "<<<END FILE>>>",
  ].join("\n");
  const [st] = parseExecute(reply);
  assert.equal(st.kind, "pr");
  assert.equal(st.content, AUTH_JS);
  assert.match(st.body, /^Step 1 of 8/);
  assert.equal(executionLane(st, { ownRepos: ["theastraway/earthmind"], company: "EarthMind" }).lane, "execute");
  // the deliverable does not swallow the file
  const r = parseResult(reply);
  assert.doesNotMatch(r.body, /<<<FILE|requireKey/);
  assert.equal(r.status, "done");
  // a pr step with no FILE block keeps the old shape (body is the file), and the guard still refuses the summary
  const [legacy] = parseExecute(["```autopilot", "RESULT: done", "SUMMARY: x", "EXECUTE", "kind: pr", "title: t", "repo: theastraway/earthmind", "path: api/_lib/auth.js", `body: ${EARTHMIND_33}`, "```"].join("\n"));
  assert.equal(legacy.content, undefined);
  assert.equal(validatePrFile({ path: legacy.path!, content: legacy.body }).ok, false);
});

test("v7.4 REPLY_FORMAT asks for the whole file in a FILE block and says what is refused", () => {
  assert.match(REPLY_FORMAT, /<<<FILE/);
  assert.match(REPLY_FORMAT, /<<<END FILE>>>/);
  assert.match(REPLY_FORMAT, /default branch/);
  assert.match(REPLY_FORMAT, /70%/);
});

test("v7.4 parseFileContents / isNotFound: GitHub MCP get_file_contents through MIND's gateway", () => {
  assert.deepEqual(parseFileContents("successfully downloaded text file (SHA: 0123abcd0123abcd)\n# Hi\n"), { sha: "0123abcd0123abcd", content: "# Hi\n" });
  assert.deepEqual(parseFileContents(JSON.stringify({ type: "file", sha: "abc1234", encoding: "base64", content: Buffer.from("x = 1\n").toString("base64") })), { sha: "abc1234", content: "x = 1\n" });
  assert.equal(parseFileContents("Failed to get file contents."), undefined);
  assert.equal(isNotFound("Failed to get file contents. The path does not point to a file or directory, or the file does not exist in the repository."), true);
  assert.equal(isNotFound("rate limited"), false);
});

// ------------------------------------------------------------------------------------------------ the cycle, against a fake GitHub
const BOTS: BotLite[] = [
  { id: "b_000000000001", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_000000000002", slug: "co-cto", name: "CTO", purpose: "Engineering" },
];
const T0 = Date.parse("2026-12-07T13:00:30Z");

function fakeMind() {
  const todos = new Map<string, Record<string, any>>();
  const comments = new Map<string, string[]>();
  const docs = new Map<string, { title: string; content: string }>();
  const projects: Record<string, any>[] = [];
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, unknown>): Promise<unknown> {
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
  return { mind, todos, comments, docs };
}

/** GitHub through MIND's gateway: the default branch is "dae/live" (not main), with one existing file. */
function fakeGithub(files: Record<string, string>) {
  const calls: { name: string; args: Record<string, any> }[] = [];
  async function mindRest(method: string, path: string, body?: unknown): Promise<unknown> {
    if (method === "GET" && path === "/mcp/servers") return { servers: [{ id: "srv_gh", integration: "github", enabled: true }] };
    const b = body as { name: string; arguments: Record<string, any> };
    calls.push({ name: b.name, args: b.arguments });
    switch (b.name) {
      case "search_repositories": return { text: JSON.stringify({ total_count: 1, items: [{ full_name: "theastraway/co", default_branch: "dae/live" }] }) };
      case "get_file_contents": {
        const f = b.arguments.ref === "dae/live" ? files[b.arguments.path] : undefined;
        return f === undefined ? { is_error: true, text: "Failed to get file contents. The path does not point to a file or directory, or the file does not exist in the repository." } : { text: `successfully downloaded text file (SHA: abcdef1234567)\n${f}` };
      }
      case "create_branch": return { text: "{}" };
      case "create_or_update_file": return { text: "{}" };
      case "create_pull_request": return { text: '{"html_url":"https://github.com/theastraway/co/pull/7"}' };
      default: return { is_error: true, text: `no fake for ${b.name}` };
    }
  }
  return { mindRest, calls };
}

const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Goals\n- Launch\n" + "detail ".repeat(40);
const PLAN = JSON.stringify([{ title: "Fix the launch pack links", description: "3 broken URLs", done: "PR open", role: "cto", value: 5, effort: 2, priority: "high" }]);

function rig(work: string) {
  const m = fakeMind();
  const gh = fakeGithub({ "docs/gtm/LAUNCH_SOCIAL_PACK.md": PACK });
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "autopilot-v74-")), "u_co");
  store.set({ kpi: { repos: ["theastraway/co"] } });
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store, mind: m.mind, bots: () => BOTS, now: () => T0, mindRest: gh.mindRest as CycleDeps["mindRest"], sleep: async () => {},
    async turn(_b, thread): Promise<TurnOut> {
      if (thread === "Autopilot: company goals") return { ok: true, finalText: GOALS, threadId: "g" };
      if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n" + PLAN + "\n```", threadId: "p" };
      return { ok: true, finalText: work, threadId: "w" };
    },
  };
  return { m, gh, deps };
}

const WRITE_TOOLS = ["create_branch", "create_or_update_file", "create_pull_request"];
const prStep = (body: string, file?: string) => [
  "# Launch pack fix", "Real write-up of the change. ".repeat(20),
  "```autopilot", "RESULT: done", "SUMMARY: fixed the links",
  "EXECUTE", "kind: pr", "title: Fix 3 broken URLs in the launch pack", "repo: theastraway/co", "path: docs/gtm/LAUNCH_SOCIAL_PACK.md", `body: ${body}`,
  "```",
  ...(file !== undefined ? ["<<<FILE docs/gtm/LAUNCH_SOCIAL_PACK.md>>>", file.trimEnd(), "<<<END FILE>>>"] : []),
].join("\n");

test("v7.4 cycle: the hook-and-half #13 summary as the file -> no branch, no commit, no PR; the to-do goes back needing revision", async () => {
  const r = rig(prStep(HOOK_AND_HALF_13));
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(r.gh.calls.filter((c) => WRITE_TOOLS.includes(c.name)), [], "nothing written to GitHub");
  assert.ok(r.gh.calls.some((c) => c.name === "get_file_contents" && c.args.ref === "dae/live"), "the base was read from the default branch");
  assert.equal(rep.prRejected, 1);
  const item = [...r.m.todos.values()].find((t) => t.title === "Fix the launch pack links")!;
  assert.equal(item.status, "in_progress");
  assert.match(item.spec.autopilot.needsRevision, /citation markers/);
  assert.match(item.spec.autopilot.last, /needs revision: the draft PR was NOT opened/);
  assert.ok(!(item.spec.autopilot.executed ?? []).some((x: { kind: string }) => x.kind === "pr"));
  assert.ok((r.m.comments.get(item.todo_id) ?? []).some((c) => /Needs revision: the draft PR .* was NOT opened/.test(c)));
  assert.equal(rep.items.find((i) => i.todoId === item.todo_id)?.status, "needs_revision");
});

test("v7.4 cycle: the whole edited file in a FILE block -> a draft PR from the default branch, updating the file by its sha", async () => {
  const edited = PACK.replace("https://example.com/start-here", "https://example.com/start");
  const r = rig(prStep("Swaps the 3 broken links for /start.", edited));
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  const w = r.gh.calls.filter((c) => WRITE_TOOLS.includes(c.name));
  assert.deepEqual(w.map((c) => c.name), WRITE_TOOLS);
  assert.equal(w[0].args.from_branch, "dae/live");
  assert.equal(w[1].args.content, edited.trimEnd() + "\n");
  assert.equal(w[1].args.sha, "abcdef1234567");
  assert.equal(w[2].args.base, "dae/live");
  assert.match(w[2].args.body, /^Swaps the 3 broken links for \/start\./);
  assert.ok(!rep.prRejected);
  const item = [...r.m.todos.values()].find((t) => t.title === "Fix the launch pack links")!;
  assert.ok(item.spec.autopilot.executed.some((x: { kind: string; ref: string }) => x.kind === "pr" && x.ref === "https://github.com/theastraway/co/pull/7"));
  assert.equal(item.spec.autopilot.needsRevision, undefined);
});
