// Company autopilot, Jan 1 2027: a content PR never deletes existing code.
// theastraway/wick-and-edge #18 rewrote the whole 46 KB src/content/articles.ts to add one article. MIND's MCP gateway returns at most
// 20,000 characters of a tool result, so the copy it rewrote from was cut: Lesson 4, dozens of paragraphs and the exported
// articleBySlug / articleWordCount were gone, and the Vercel build failed (TS2305). The repo is private: the base here is a synthetic file
// of the same shape and size (an Article[] array of long paragraph strings, then the two exported helpers).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PR_READ_MAX_TEXT, runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { REPLY_FORMAT } from "../../src/autopilot/core.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { parseExecute, prContent } from "../../src/autopilot/execute.ts";
import { WHOLE_FILE_MAX, applyHunks, deletedLines, exportedNames, parseFiles, parseHunks, validatePrFile } from "../../src/autopilot/prfile.ts";

// ------------------------------------------------------------------------------------------------ a synthetic articles.ts
const para = (l: number, p: number) => `          "Lesson ${l} paragraph ${p}. The worksheet shows the rung, the cash it needs and the average cost after it fills, with made-up numbers and no advice in it at all, just arithmetic you can check by hand.",`;
const lesson = (l: number, title: string) => [
  "  {",
  `    slug: "lesson-${l}",`,
  `    kicker: "Lesson ${l} · ${title}",`,
  `    title: "${title}",`,
  "    sections: [",
  "      {",
  `        heading: "${title}",`,
  "        paragraphs: [",
  ...Array.from({ length: 48 }, (_, p) => para(l, p)),
  "        ],",
  "      },",
  "    ],",
  "  },",
].join("\n");
const ARTICLES = [
  'import { CITATIONS, type Citation } from "@/content/citations";',
  "",
  "export interface Article { slug: string; kicker: string; title: string; sections: { heading?: string; paragraphs: string[] }[] }",
  "",
  "export const articles: Article[] = [",
  lesson(1, "Ladders"), lesson(2, "Average cost"), lesson(3, "Spacing"), lesson(4, "Cash and risk"),
  "];",
  "",
  "export function articleBySlug(slug: string): Article | undefined {",
  "  return articles.find((article) => article.slug === slug);",
  "}",
  "",
  "export function articleWordCount(article: Article): number {",
  '  return article.sections.flatMap((s) => s.paragraphs).join(" ").split(/\\s+/).filter(Boolean).length;',
  "}",
  "",
].join("\n");
const PATH = "src/content/articles.ts";
const NEW_ARTICLE = ["  {", '    slug: "how-to-calculate-average-cost-when-buying-in-stages",', '    kicker: "Guide",', '    title: "How to calculate average cost when buying in stages",', "    sections: [{ paragraphs: [\"Add the dollars, add the shares, divide.\"] }],", "  },"].join("\n");

test("the synthetic base is the #18 shape: over the gateway's 20,000 characters, four lessons, two exported helpers", () => {
  assert.ok(ARTICLES.length > 40_000 && ARTICLES.length < 60_000, String(ARTICLES.length));
  assert.deepEqual([...exportedNames(PATH, ARTICLES)].sort(), ["Article", "articleBySlug", "articleWordCount", "articles"]);
});

// ------------------------------------------------------------------------------------------------ the guard
test("guard: the #18 whole-file rewrite (Lesson 4 and the helpers gone, one article added) is refused", () => {
  const cut = ARTICLES.slice(0, ARTICLES.indexOf("  {\n    slug: \"lesson-4\"")) + NEW_ARTICLE + "\n];\n";
  assert.ok(cut.length > ARTICLES.length * 0.3, "the old 70% size check alone would have let it through");
  const v = validatePrFile({ path: PATH, content: cut, base: ARTICLES, task: "Create the page at /learn/how-to-calculate-average-cost", wholeFile: true });
  assert.equal(v.ok, false);
  assert.match((v as { why: string }).why, /too long to rewrite whole.*EDIT block/);
  // the same damage sent another way (not as a whole file) is still refused: it deletes a quarter of the lines
  const v2 = validatePrFile({ path: PATH, content: cut, base: ARTICLES, task: "Create the page" });
  assert.match((v2 as { why: string }).why, /deletes \d+ of its \d+ lines \(over 20%\)/);
});

test("guard: removing an exported name is refused even when few lines go, unless the task names it", () => {
  const base = ["export const articles = [", ...Array.from({ length: 30 }, (_, p) => para(1, p)), "];", "export function articleBySlug(slug: string) { return slug; }", "export const keep = 1;", ""].join("\n");
  const without = base.replace("export function articleBySlug(slug: string) { return slug; }\n", "");
  const v = validatePrFile({ path: "src/a.ts", content: without, base });
  assert.equal(v.ok, false);
  assert.match((v as { why: string }).why, /removes the export articleBySlug/);
  assert.deepEqual(validatePrFile({ path: "src/a.ts", content: without, base, task: "Remove the unused articleBySlug helper" }), { ok: true });
});

test("guard: over 20% of the lines deleted is refused; a small edit passes; a file the lane could not read whole is refused", () => {
  const base = Array.from({ length: 40 }, (_, i) => `Line ${i} of the guide, with enough words to count.`).join("\n") + "\n";
  const lines = base.split("\n");
  const cut = [...lines.slice(0, 10), ...lines.slice(20)].join("\n");
  assert.match((validatePrFile({ path: "docs/g.md", content: cut, base }) as { why: string }).why, /deletes 10 of its 40 lines/);
  assert.deepEqual(validatePrFile({ path: "docs/g.md", content: base.replace("Line 3 ", "Line three "), base }), { ok: true });
  assert.deepEqual(validatePrFile({ path: "docs/g.md", content: cut, base, task: "Delete the old section" }), { ok: true });
  assert.match((validatePrFile({ path: "docs/g.md", content: base + "more\n", base, baseTruncated: true }) as { why: string }).why, /longer than the autopilot could read/);
  assert.deepEqual(validatePrFile({ path: "docs/new.md", content: "# New\n" }), { ok: true }, "a new file has nothing to delete");
});

test("exportedNames and deletedLines", () => {
  const src = "// export const commented = 1\nexport default function main() {}\nexport async function a() {}\nexport const b = 1, z = 2;\nexport type C = string;\nexport { d, e as f, type G };\nconst h = 1;\n";
  assert.deepEqual([...exportedNames("x.ts", src)].sort(), ["C", "G", "a", "b", "d", "default", "f", "main"]);
  assert.deepEqual([...exportedNames("x.md", src)], []);
  assert.deepEqual(deletedLines("a\nb\nb\n\nc\n", "b\nc\nd\n"), ["a", "b"]);
});

// ------------------------------------------------------------------------------------------------ EDIT hunks
const hunk = (search: string, replace: string) => ["<<<<<<< SEARCH", search, "=======", replace, ">>>>>>> REPLACE"].join("\n");

test("parseHunks / applyHunks: exact once, trailing spaces forgiven, missing / repeated / empty SEARCH refused, nothing half-applied", () => {
  const hs = parseHunks(`${hunk("export const articles: Article[] = [", `export const articles: Article[] = [\n${NEW_ARTICLE}`)}\n\n${hunk('    kicker: "Lesson 2 · Average cost",', '    kicker: "Lesson 2 · Average cost per share",')}`)!;
  assert.equal(hs.length, 2);
  const r = applyHunks(PATH, ARTICLES, hs);
  assert.ok(r.ok);
  const out = (r as { content: string }).content;
  assert.ok(out.includes(NEW_ARTICLE) && out.includes("Lesson 2 · Average cost per share"));
  assert.deepEqual(deletedLines(ARTICLES, out), ['kicker: "Lesson 2 · Average cost",']);
  assert.equal(out.length, ARTICLES.length + NEW_ARTICLE.length + 1 + " per share".length);
  // trailing spaces on the worker's copy
  assert.ok(applyHunks(PATH, ARTICLES, [{ search: "export const articles: Article[] = [   ", replace: "export const articles: Article[] = [" }]).ok);
  assert.match((applyHunks(PATH, ARTICLES, [{ search: "not in the file", replace: "x" }]) as { why: string }).why, /not in the file on the default branch/);
  assert.match((applyHunks(PATH, ARTICLES, [{ search: "        paragraphs: [", replace: "x" }]) as { why: string }).why, /appears 4 times/);
  assert.match((applyHunks(PATH, ARTICLES, [{ search: " ", replace: "x" }]) as { why: string }).why, /empty SEARCH/);
  assert.equal(parseHunks("just some text"), undefined);
  assert.equal(parseHunks("<<<<<<< SEARCH\na\n=======\nb\n"), undefined, "an unclosed hunk");
});

test("parseFiles lifts EDIT blocks out of the reply; parseExecute gives a pr step its EDIT hunks; the grader sees them", () => {
  const reply = ["Write-up.", "```autopilot", "RESULT: done", "EXECUTE", "kind: pr", "title: Add the average cost article", "repo: theastraway/co", `path: ${PATH}`, "body: Adds one article.", "```",
    `<<<EDIT ${PATH}>>>`, hunk("export const articles: Article[] = [", `export const articles: Article[] = [\n${NEW_ARTICLE}`), "<<<END EDIT>>>"].join("\n");
  const p = parseFiles(reply);
  assert.equal(p.edits.size, 1);
  assert.ok(!p.rest.includes("SEARCH"));
  const [s] = parseExecute(reply);
  assert.equal(s.content, undefined);
  assert.match(s.edits!, /^<<<<<<< SEARCH/);
  assert.equal(s.body, "Adds one article.");
  assert.match(prContent(s), /^<<<EDIT src\/content\/articles.ts>>>\n<<<<<<< SEARCH/);
});

test("REPLY_FORMAT asks for EDIT hunks on an existing file and names every refusal", () => {
  for (const re of [/<<<EDIT path/, /<<<<<<< SEARCH/, />>>>>>> REPLACE/, /<<<END EDIT>>>/, /20,000 characters/, /more than 20% of an existing file's lines/, /removes an exported name/, /Vercel preview/]) assert.match(REPLY_FORMAT, re);
  assert.equal(WHOLE_FILE_MAX, 12_000);
});

// ------------------------------------------------------------------------------------------------ the lane, against a fake GitHub
const BOTS: BotLite[] = [
  { id: "b_000000000001", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_000000000002", slug: "co-writer", name: "Writer", purpose: "Content" },
];
const T0 = Date.parse("2027-01-01T13:00:30Z");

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
  return { mind, todos, comments };
}

/** MIND's gateway in front of GitHub: 20,000 characters unless max_text asks for more (MINDapp tools/call max_text, at most 200,000). */
function fakeGithub(o: { gatewayCap?: number; build?: string } = {}) {
  const calls: { name: string; args: Record<string, any>; maxText?: number }[] = [];
  async function mindRest(method: string, path: string, body?: unknown): Promise<unknown> {
    if (method === "GET" && path === "/mcp/servers") return { servers: [{ id: "srv_gh", integration: "github", enabled: true }] };
    const b = body as { name: string; arguments: Record<string, any>; max_text?: number };
    calls.push({ name: b.name, args: b.arguments, maxText: b.max_text });
    switch (b.name) {
      case "search_repositories": return { text: JSON.stringify({ total_count: 1, items: [{ full_name: "theastraway/co", default_branch: "main" }] }) };
      case "get_file_contents": {
        if (b.arguments.path !== PATH || b.arguments.ref !== "main") return { is_error: true, text: "Failed to get file contents. The path does not point to a file or directory, or the file does not exist in the repository." };
        const text = `successfully downloaded text file (SHA: abcdef1234567)\n${ARTICLES}`;
        const cap = Math.min(o.gatewayCap ?? 200_000, b.max_text ?? 20_000);
        return { ok: true, text: text.slice(0, cap), truncated: text.length > cap };
      }
      case "create_branch": case "create_or_update_file": return { text: "{}" };
      case "create_pull_request": return { text: '{"html_url":"https://github.com/theastraway/co/pull/19"}' };
      case "pull_request_read":
        if (b.arguments.method === "get_status") return { text: JSON.stringify({ state: o.build ?? "success", total_count: 1, statuses: [{ state: o.build ?? "success", context: "Vercel", description: "Deployment has completed" }] }) };
        return { is_error: true, text: "no fake" };
      case "update_pull_request": return { text: "{}" };
      default: return { is_error: true, text: `no fake for ${b.name}` };
    }
  }
  return { mindRest, calls };
}

const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Goals\n- Launch\n" + "detail ".repeat(40);
const PLAN = JSON.stringify([{ title: "Create the average cost article", description: "one new article", done: "PR open", role: "writer", value: 5, effort: 2, priority: "high" }]);
const WRITE_TOOLS = ["create_branch", "create_or_update_file", "create_pull_request"];

function rig(work: string, gh = fakeGithub()) {
  const m = fakeMind();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "autopilot-v91-")), "u_co");
  store.set({ kpi: { repos: ["theastraway/co"] } });
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store, mind: m.mind, bots: () => BOTS, now: () => T0, mindRest: gh.mindRest as CycleDeps["mindRest"], sleep: async () => {},
    async turn(_b, thread): Promise<TurnOut> {
      if (thread === "Autopilot: company goals") return { ok: true, finalText: GOALS, threadId: "g" };
      if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n" + PLAN + "\n```", threadId: "p" };
      return { ok: true, finalText: work, threadId: "w" };
    },
  };
  const item = () => [...m.todos.values()].find((t) => t.title === "Create the average cost article")!;
  return { m, gh, deps, item };
}
const reply = (block: string[]) => ["# Average cost article", "A real write-up of the new article. ".repeat(20),
  "```autopilot", "RESULT: done", "SUMMARY: added the article", "EXECUTE", "kind: pr", "title: Add average cost calculation article", "repo: theastraway/co", `path: ${PATH}`, "body: Adds one Article entry; nothing else changes.", "```", ...block].join("\n");

test("lane: the #18 task as EDIT hunks -> the whole 46 KB base read past the 20k cap, the article added, nothing deleted, a draft PR", async () => {
  const r = rig(reply([`<<<EDIT ${PATH}>>>`, hunk("export const articles: Article[] = [", `export const articles: Article[] = [\n${NEW_ARTICLE}`), "<<<END EDIT>>>"]));
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  const read = r.gh.calls.find((c) => c.name === "get_file_contents")!;
  assert.equal(read.maxText, PR_READ_MAX_TEXT);
  const w = r.gh.calls.filter((c) => WRITE_TOOLS.includes(c.name));
  assert.deepEqual(w.map((c) => c.name), WRITE_TOOLS, JSON.stringify(r.m.comments.get(r.item().todo_id)));
  const committed = String(w[1].args.content);
  assert.equal(committed, ARTICLES.replace("export const articles: Article[] = [", `export const articles: Article[] = [\n${NEW_ARTICLE}`));
  assert.deepEqual(deletedLines(ARTICLES, committed), [], "nothing deleted");
  assert.ok(committed.includes('kicker: "Lesson 4 · Cash and risk"') && committed.includes("export function articleWordCount"));
  assert.equal(w[1].args.sha, "abcdef1234567");
  assert.match(w[2].args.body, /^Adds one Article entry; nothing else changes\./);
  assert.ok(r.gh.calls.some((c) => c.name === "pull_request_read" && c.args.method === "get_status" && c.args.pullNumber === 19), "the build status was read");
  assert.ok(!r.gh.calls.some((c) => c.name === "update_pull_request"), "a green build stays open");
  assert.ok(!rep.prRejected);
  assert.ok(r.item().spec.autopilot.executed.some((x: { kind: string; ref: string }) => x.kind === "pr" && x.ref === "https://github.com/theastraway/co/pull/19"));
});

test("lane: the #18 whole-file rewrite -> no branch, no commit, no PR; the to-do goes back with the EDIT instructions", async () => {
  const cut = ARTICLES.slice(0, ARTICLES.indexOf('  {\n    slug: "lesson-3"')) + NEW_ARTICLE + "\n];\n";   // what a worker that saw only the gateway's first 20,000 characters writes
  const r = rig(reply([`<<<FILE ${PATH}>>>`, cut.trimEnd(), "<<<END FILE>>>"]));
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(r.gh.calls.filter((c) => WRITE_TOOLS.includes(c.name)), [], "nothing written to GitHub");
  assert.equal(rep.prRejected, 1);
  const c = (r.m.comments.get(r.item().todo_id) ?? []).join("\n");
  assert.match(c, /Needs revision: the draft PR .* was NOT opened\. src\/content\/articles\.ts is \d+ characters, too long to rewrite whole/);
  assert.match(c, /<<<EDIT src\/content\/articles\.ts>>>/);
});

test("lane: a MIND gateway that still cuts the file (older MINDapp, max_text ignored) -> nothing committed", async () => {
  const r = rig(reply([`<<<EDIT ${PATH}>>>`, hunk("export const articles: Article[] = [", `export const articles: Article[] = [\n${NEW_ARTICLE}`), "<<<END EDIT>>>"]), fakeGithub({ gatewayCap: 20_000 }));
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(r.gh.calls.filter((c) => WRITE_TOOLS.includes(c.name)), []);
  assert.equal(rep.prRejected, 1);
  assert.match((r.m.comments.get(r.item().todo_id) ?? []).join("\n"), /longer than the autopilot could read/);
});

test("lane: an EDIT whose SEARCH is not in the file, or an EDIT for a file that does not exist, is refused with the reason", async () => {
  const r = rig(reply([`<<<EDIT ${PATH}>>>`, hunk("export const posts = [", "export const posts = [\n  {},"), "<<<END EDIT>>>"]));
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(r.gh.calls.filter((c) => WRITE_TOOLS.includes(c.name)), []);
  assert.match((r.m.comments.get(r.item().todo_id) ?? []).join("\n"), /SEARCH text is not in the file on the default branch/);
});

test("lane: a red Vercel build closes the new draft PR and the item goes back (no broken PR is left open)", async () => {
  const r = rig(reply([`<<<EDIT ${PATH}>>>`, hunk("export const articles: Article[] = [", `export const articles: Article[] = [\n${NEW_ARTICLE}`), "<<<END EDIT>>>"]), fakeGithub({ build: "failure" }));
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(r.gh.calls.filter((c) => c.name === "update_pull_request").map((c) => [c.args.pullNumber, c.args.state]), [[19, "closed"]]);
  assert.equal(rep.prRejected, 1);
  assert.ok(!(r.item().spec.autopilot.executed ?? []).some((x: { kind: string }) => x.kind === "pr"));
  assert.match((r.m.comments.get(r.item().todo_id) ?? []).join("\n"), /opened and closed again because the repo's build failed/);
});
