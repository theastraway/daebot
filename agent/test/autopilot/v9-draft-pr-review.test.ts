// v9 (Dec 31 2026, to-do 95bb1eb6): a draft PR the execution lane opened is reviewed by the loop once it is a day old. A low-risk one is
// marked ready and squash-merged (with a log line); anything else becomes ONE owner review to-do. earthmind-eye #13 sat as a draft for
// days: nothing merged it, nothing asked anyone to, and its outcome went final as "open".
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildStateOf, runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { OUTCOME_MAX_CHECKS, PR_REVIEW_THREAD, outcomeOf, parsePrReview, prAutoMergeCheck, prReviewPrompt, prStateOf } from "../../src/autopilot/execute.ts";
import type { ExecRecord, PrReviewFacts } from "../../src/autopilot/execute.ts";

const PACK = ["# Launch social pack", "", "Owner steps are marked [OWNER].", ""].concat(
  Array.from({ length: 52 }, (_, i) => [`## S${String(i + 1).padStart(2, "0")}`, "", `Post ${i + 1}: a short line about the launch with a link to https://example.com/start-here and a held flag.`, "Status: held until the owner approves.", "Reply template: thanks for the question, the guide is linked above.", ""].join("\n")),
).join("\n");

const BOTS: BotLite[] = [
  { id: "b_000000000001", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_000000000002", slug: "co-cto", name: "CTO", purpose: "Engineering" },
];

function fakeMind(T0: number) {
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


/** GitHub through MIND's gateway: the lane opens PR #7; later reads return `pr` / `files`; merges change the state. */
function fakeGithub(files: Record<string, string>, pr: { patch: string; filename?: string; commits?: number; mergeable_state?: string; reviews?: unknown[]; refuseMerge?: boolean; build?: "success" | "failure" | "pending" | "none" }) {
  const calls: { name: string; args: Record<string, any> }[] = [];
  let state = "open", merged = false, draft = true;
  async function mindRest(method: string, path: string, body?: unknown): Promise<unknown> {
    if (method === "GET" && path === "/mcp/servers") return { servers: [{ id: "srv_gh", integration: "github", enabled: true }] };
    const b = body as { name: string; arguments: Record<string, any> };
    calls.push({ name: b.name, args: b.arguments });
    const a = b.arguments;
    switch (b.name) {
      case "search_repositories": return { text: JSON.stringify({ total_count: 1, items: [{ full_name: "theastraway/co", default_branch: "main" }] }) };
      case "get_file_contents": {
        const f = a.ref === "main" ? files[a.path] : undefined;
        return f === undefined ? { is_error: true, text: "Failed to get file contents. The path does not point to a file or directory, or the file does not exist in the repository." } : { text: `successfully downloaded text file (SHA: abcdef1234567)\n${f}` };
      }
      case "create_branch": case "create_or_update_file": return { text: "{}" };
      case "create_pull_request": return { text: '{"html_url":"https://github.com/theastraway/co/pull/7"}' };
      case "search_pull_requests": return { text: JSON.stringify({ total_count: 1, items: [{ number: 7, state: merged ? "closed" : state, pull_request: merged ? { merged_at: "2026-12-08T14:00:00Z" } : {} }] }) };
      case "pull_request_read":
        if (a.method === "get") return { text: JSON.stringify({ number: 7, title: "Fix 3 broken URLs in the launch pack", state: merged ? "closed" : state, draft, merged, mergeable_state: pr.mergeable_state ?? "clean", commits: pr.commits ?? 1, head: { ref: "autopilot/x", sha: "7f45374c00bc603611fa44e0b260f8f01c770651" } }) };
        if (a.method === "get_files") return { text: JSON.stringify([{ filename: pr.filename ?? "docs/gtm/LAUNCH_SOCIAL_PACK.md", status: "modified", additions: 1, deletions: 1, patch: pr.patch }]) };
        if (a.method === "get_reviews") return { text: JSON.stringify(pr.reviews ?? []) };
        if (a.method === "get_comments") return { text: "[]" };
        if (a.method === "get_status") {
          const b = pr.build ?? "success";
          return { text: JSON.stringify(b === "none" ? { state: "pending", total_count: 0, statuses: [] } : { state: b, total_count: 1, statuses: [{ state: b, context: "Vercel", description: b === "failure" ? "Deployment has failed" : "Deployment has completed", target_url: "https://vercel.com/theastraway/co/2cj21rmimAZ2Vux4" }] }) };
        }
        return { is_error: true, text: "no such method" };
      case "update_pull_request": if (a.state === "closed") state = "closed"; if (a.draft !== undefined) draft = a.draft; return { text: "{}" };
      case "merge_pull_request":
        if (pr.refuseMerge) return { is_error: true, text: "tool merge_pull_request is not allowed for this connection" };
        merged = true; state = "closed"; return { text: '{"merged":true}' };
      default: return { is_error: true, text: `no fake for ${b.name}` };
    }
  }
  return { mindRest, calls };
}

const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Goals\n- Launch\n" + "detail ".repeat(40);
const PLAN = JSON.stringify([{ title: "Fix the launch pack links", description: "3 broken URLs", done: "PR open", role: "cto", value: 5, effort: 2, priority: "high" }]);

const T0 = Date.parse("2026-12-07T13:00:30Z");
const SAFE_PATCH = "@@ -1,3 +1,3 @@\n # Launch social pack\n-See https://example.com/start-here\n+See https://example.com/start";
const I18N_PATCH = '@@ -57,7 +57,7 @@\n-      <p class="loader-status" data-i18n>Initializing photorealistic world...</p>\n+      <p class="loader-status" data-i18n>God\'s Eye, live aircraft on a 3D globe.</p>';

function rig(pr: Parameters<typeof fakeGithub>[1], review: string | null = "MERGE\nA small docs fix that reads fine on a phone.") {
  let now = T0;
  const m = fakeMind(T0);
  const gh = fakeGithub({ "docs/gtm/LAUNCH_SOCIAL_PACK.md": PACK }, pr);
  const reviews: string[] = [];
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "autopilot-v9-")), "u_co");
  store.set({ kpi: { repos: ["theastraway/co"] } });
  const edited = PACK.replace("https://example.com/start-here", "https://example.com/start");
  const work = [
    "# Launch pack fix", "Real write-up of the change. ".repeat(20),
    "```autopilot", "RESULT: done", "SUMMARY: fixed the links",
    "EXECUTE", "kind: pr", "title: Fix 3 broken URLs in the launch pack", "repo: theastraway/co", "path: docs/gtm/LAUNCH_SOCIAL_PACK.md", "body: Swaps the broken links.",
    "```", "<<<FILE docs/gtm/LAUNCH_SOCIAL_PACK.md>>>", edited.trimEnd(), "<<<END FILE>>>",
  ].join("\n");
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store, mind: m.mind, bots: () => BOTS, now: () => now, mindRest: gh.mindRest as CycleDeps["mindRest"], sleep: async () => {},
    async turn(_b, thread): Promise<TurnOut> {
      if (thread === "Autopilot: company goals") return { ok: true, finalText: GOALS, threadId: "g" };
      if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n" + PLAN + "\n```", threadId: "p" };
      if (thread === PR_REVIEW_THREAD) { reviews.push(_b); return review === null ? { ok: false, finalText: "", threadId: "r", error: "model down" } : { ok: true, finalText: review, threadId: "r" }; }
      return { ok: true, finalText: work, threadId: "w" };
    },
  };
  return { m, gh, deps, reviews, at: (ms: number) => { now = ms; } };
}
const prRecord = (r: ReturnType<typeof rig>) => {
  const item = [...r.m.todos.values()].find((t) => t.title === "Fix the launch pack links")!;
  return { item, rec: (item.spec.autopilot.executed ?? []).find((x: ExecRecord) => x.kind === "pr") as ExecRecord | undefined };
};
const WRITES = ["update_pull_request", "merge_pull_request"];

// ------------------------------------------------------------------------------------------------ the check
const facts = (o: Partial<PrReviewFacts> = {}): PrReviewFacts => ({ repo: "theastraway/co", state: "open", draft: true, merged: false, mergeableState: "clean", commits: 1, feedback: 0,
  files: [{ filename: "app/demo.html", status: "modified", additions: 14, deletions: 1, patch: "@@ -1 +1 @@\n-<h2>Old</h2>\n+<h2>New</h2>" }], ...o });

test("v9 check: a one-file page or docs change the loop alone wrote, small, merging cleanly, is merged by the loop", () => {
  assert.deepEqual(prAutoMergeCheck(facts()), { verdict: "merge" });
  assert.deepEqual(prAutoMergeCheck(facts({ mergeableState: "draft" })), { verdict: "merge" });
  assert.deepEqual(prAutoMergeCheck(facts({ files: [{ filename: "docs/LAUNCH.md", status: "added", additions: 30, deletions: 0, patch: "+# Launch" }] })), { verdict: "merge" });
});

test("v9 check: earthmind-eye #13 (a data-i18n line) goes to the owner: its text lives in the locale catalogs", () => {
  const v = prAutoMergeCheck(facts({ files: [{ filename: "index.html", status: "modified", additions: 1, deletions: 1, patch: I18N_PATCH }] }));
  assert.equal(v.verdict, "owner");
  assert.match((v as { why: string[] }).why.join(" "), /translated text/);
});

test("v9 check: code, config, big, pushed-to, commented, conflicting, or sandbox-only repos go to the owner; unknown mergeability waits", () => {
  const owner = (o: Partial<PrReviewFacts>, re: RegExp) => { const v = prAutoMergeCheck(facts(o)); assert.equal(v.verdict, "owner", JSON.stringify(o)); assert.match((v as { why: string[] }).why.join(" "), re); };
  owner({ files: [{ filename: "api/_lib/auth.js", status: "modified", additions: 3, deletions: 0, patch: "+x" }] }, /not a docs, page or style file/);
  owner({ files: [{ filename: "package.json", status: "modified", additions: 1, deletions: 1, patch: "+x" }] }, /not a docs/);
  owner({ files: [{ filename: ".github/README.md", status: "modified", additions: 1, deletions: 1, patch: "+x" }] }, /not a docs/);
  owner({ files: [{ filename: "a.html", status: "modified", additions: 50, deletions: 20, patch: "+x" }] }, /70 changed lines/);
  owner({ files: [{ filename: "a.html", status: "modified", additions: 1, deletions: 0, patch: '+<script src="/x.js"></script>' }] }, /touch scripts/);
  owner({ files: [{ filename: "a.html", status: "modified", additions: 1, deletions: 0, patch: '+<a onclick="go()">' }] }, /touch scripts/);
  owner({ files: [{ filename: "a.md", status: "removed", additions: 0, deletions: 9, patch: "-x" }] }, /is removed/);
  owner({ files: [{ filename: "a.md", status: "modified", additions: 1, deletions: 0 }] }, /diff could not be read/);
  owner({ commits: 2 }, /someone else pushed/);
  owner({ feedback: 1 }, /review or comment/);
  owner({ mergeableState: "dirty" }, /cannot merge cleanly/);
  owner({ repo: "theastraway/MINDapp" }, /sandbox/);
  owner({ repo: "theastraway/daebot" }, /sandbox/);
  owner({ repo: "theastraway/MIND" }, /sandbox/);
  owner({ files: [facts().files[0], facts().files[0]] }, /2 files changed/);
  const w = prAutoMergeCheck(facts({ mergeableState: "unknown" }));
  assert.equal(w.verdict, "wait");
  // context lines (no +/-) never count, and the diff header lines are not changes
  assert.deepEqual(prAutoMergeCheck(facts({ files: [{ filename: "a.html", status: "modified", additions: 1, deletions: 1, patch: '@@ -1,3 +1,3 @@\n <script src="/x.js"></script>\n-<h2>a</h2>\n+<h2>b</h2>' }] })), { verdict: "merge" });
});

test("v9 outcome: an unreviewed open draft is never settled by age or check count", () => {
  const rec: ExecRecord = { kind: "pr", title: "t", ref: "https://github.com/a/b/pull/1", at: "2026-11-20T00:00:00.000Z", cycle: "c", lane: "auto", outward: false, result: "", checks: OUTCOME_MAX_CHECKS + 3 };
  const o = outcomeOf(rec, { board: [], now: T0, pr: { state: "open" } });
  assert.equal(o.final, false);
  assert.match(o.note, /reviews it once it is a day old/);
  const reviewed = outcomeOf({ ...rec, review: { at: "", verdict: "owner", why: "", ref: "t9" } }, { board: [], now: T0, pr: { state: "open" } });
  assert.equal(reviewed.final, true);
  assert.match(reviewed.note, /owner to review \(to-do t9\)/);
});

// ------------------------------------------------------------------------------------------------ the cycle
test("v9 cycle: a low-risk draft is left alone for a day, then marked ready and squash-merged at the checked head, with a log line", async () => {
  const r = rig({ patch: SAFE_PATCH });
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.ok(prRecord(r).rec, "the lane opened the draft PR");
  r.at(T0 + 3 * 3_600_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(r.gh.calls.filter((c) => WRITES.includes(c.name)), [], "not reviewed before a day");
  r.at(T0 + 25 * 3_600_000);
  const logs: string[] = [];
  const orig = console.log;
  console.log = (...a: unknown[]) => { logs.push(a.join(" ")); };
  let rep;
  try { rep = await runCycle(r.deps, "cycle", new AbortController().signal); } finally { console.log = orig; }
  const w = r.gh.calls.filter((c) => WRITES.includes(c.name));
  assert.deepEqual(w.map((c) => c.name), WRITES);
  assert.equal(w[0].args.draft, false);
  assert.equal(w[0].args.pullNumber, 7);
  assert.equal(w[1].args.merge_method, "squash");
  assert.equal(w[1].args.expectedHeadSha, "7f45374c00bc603611fa44e0b260f8f01c770651");
  const { item, rec } = prRecord(r);
  assert.equal(rec!.review?.verdict, "merged");
  assert.equal(rec!.outcome?.status, "merged");
  assert.equal(rec!.outcome?.final, true);
  assert.equal(rep!.prAutoMerged, 1);
  assert.deepEqual(r.reviews, ["b_000000000001"], "the CEO bot reviewed it once");
  assert.match(rec!.review!.why, /CEO review: MERGE, A small docs fix/);
  assert.ok(logs.some((l) => /^\[autopilot Co\] draft PR https:\/\/github.com\/theastraway\/co\/pull\/7 MERGED: low risk/.test(l)), logs.join("\n"));
  assert.ok((r.m.comments.get(item.todo_id) ?? []).some((c) => /MERGED by the loop after review/.test(c)));
});

test("v9 cycle: the #13 kind of draft (data-i18n) goes to ONE owner review to-do after a day, never merged, never asked twice", async () => {
  const r = rig({ patch: I18N_PATCH, filename: "index.html" });
  await runCycle(r.deps, "cycle", new AbortController().signal);
  r.at(T0 + 25 * 3_600_000);
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(r.gh.calls.filter((c) => WRITES.includes(c.name)), []);
  const asks = () => [...r.m.todos.values()].filter((t) => /^Approval needed: Review and merge or close draft PR #7 in co$/.test(t.title) && String(t.description).includes("https://github.com/theastraway/co/pull/7"));
  assert.equal(asks().length, 1, JSON.stringify([...r.m.todos.values()].map((t) => t.title)));
  assert.match(String(asks()[0].description), /translated text/);
  const { rec } = prRecord(r);
  assert.equal(rec!.review?.verdict, "owner");
  assert.equal(rec!.review?.ref, asks()[0].todo_id);
  assert.equal(rep.prOwnerReview, 1);
  assert.match(rep.prReviews!.join(" "), /owner review/);
  r.at(T0 + 30 * 3_600_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(asks().length, 1, "asked once");
});

test("v9 cycle: a merge GitHub refuses (tool not allowed on the connection) goes to the owner with the reason", async () => {
  const r = rig({ patch: SAFE_PATCH, refuseMerge: true });
  await runCycle(r.deps, "cycle", new AbortController().signal);
  r.at(T0 + 25 * 3_600_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const { rec } = prRecord(r);
  assert.equal(rec!.review?.verdict, "owner");
  assert.match(rec!.review!.why, /merge was refused: tool merge_pull_request is not allowed/);
});

test("v9 cycle: AUTOPILOT_PR_AUTOMERGE=0 sends even a low-risk draft to the owner", async () => {
  process.env.AUTOPILOT_PR_AUTOMERGE = "0";
  try {
    const r = rig({ patch: SAFE_PATCH });
    await runCycle(r.deps, "cycle", new AbortController().signal);
    r.at(T0 + 25 * 3_600_000);
    await runCycle(r.deps, "cycle", new AbortController().signal);
    assert.deepEqual(r.gh.calls.filter((c) => WRITES.includes(c.name)), []);
    assert.match(prRecord(r).rec!.review!.why, /AUTOPILOT_PR_AUTOMERGE is off/);
  } finally { delete process.env.AUTOPILOT_PR_AUTOMERGE; }
});

test("v9 review: the prompt carries the diff and the HOLD rules; the verdict parser is strict", () => {
  const p = prReviewPrompt("Co", { url: "https://github.com/theastraway/co/pull/7", title: "T", body: "B", file: "app/demo.html", patch: "+<div style=\"grid-template-columns:1fr 1fr\">" });
  assert.match(p, /grid-template-columns/);
  assert.match(p, /390 px phone/);
  assert.match(p, /cannot confirm/);
  assert.deepEqual(parsePrReview("MERGE\nfine"), { merge: true, why: "fine" });
  assert.deepEqual(parsePrReview("**MERGE** - fine"), { merge: true, why: "fine" });
  assert.equal(parsePrReview("HOLD\ntwo columns on a phone").merge, false);
  assert.equal(parsePrReview("HOLD\ntwo columns on a phone").why, "two columns on a phone");
  assert.equal(parsePrReview("Looks good to me, MERGE").merge, false, "the verdict must lead");
  assert.equal(parsePrReview("").merge, false);
});

test("v9 cycle: a draft that passes the check but the CEO review holds (the earthmind #35 kind) goes to the owner, never merged", async () => {
  const r = rig({ patch: SAFE_PATCH }, "HOLD\nA fixed two-column grid with no phone breakpoint, and 'Press I' is not confirmed.");
  await runCycle(r.deps, "cycle", new AbortController().signal);
  r.at(T0 + 25 * 3_600_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(r.gh.calls.filter((c) => WRITES.includes(c.name)), []);
  const rec = prRecord(r).rec!;
  assert.equal(rec.review?.verdict, "owner");
  assert.match(rec.review!.why, /CEO held it in review: A fixed two-column grid/);
});

test("v9 cycle: a review turn that fails goes to the owner, never merged", async () => {
  const r = rig({ patch: SAFE_PATCH }, null);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  r.at(T0 + 25 * 3_600_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(r.gh.calls.filter((c) => WRITES.includes(c.name)), []);
  assert.match(prRecord(r).rec!.review!.why, /review did not answer \(model down\)/);
});

// ------------------------------------------------------------------------------------------------ Jan 1 2027: never merge a red build
test("v9.1 cycle: a draft whose Vercel build fails is closed by the loop right after it opens, never merged, and the item goes back", async () => {
  const r = rig({ patch: SAFE_PATCH, build: "failure" });
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  const close = r.gh.calls.filter((c) => c.name === "update_pull_request");
  assert.equal(close.length, 1);
  assert.equal(close[0].args.state, "closed");
  assert.equal(close[0].args.pullNumber, 7);
  assert.ok(!r.gh.calls.some((c) => c.name === "merge_pull_request"));
  assert.equal(rep.prRejected, 1);
  const { item, rec } = prRecord(r);
  assert.equal(rec, undefined, "no open PR is recorded");
  assert.ok((r.m.comments.get(item.todo_id) ?? []).some((c) => /build failed \(Vercel failed: Deployment has failed/.test(c)), JSON.stringify(r.m.comments.get(item.todo_id)));
});

test("v9.1 review: a build that turns red after the lane's wait is closed at review time and never merged", async () => {
  const pr = { patch: SAFE_PATCH, build: "pending" as "pending" | "failure" };
  const r = rig(pr);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.ok(prRecord(r).rec, "a pending build leaves the draft open");
  r.at(T0 + 25 * 3_600_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.ok(!r.gh.calls.some((c) => c.name === "merge_pull_request" || c.name === "update_pull_request"), "still building: not decided");
  assert.equal(prRecord(r).rec!.review, undefined);
  pr.build = "failure";
  r.at(T0 + 27 * 3_600_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.ok(!r.gh.calls.some((c) => c.name === "merge_pull_request"), "never merged");
  assert.deepEqual(r.gh.calls.filter((c) => c.name === "update_pull_request").map((c) => c.args.state), ["closed"]);
  const { item, rec } = prRecord(r);
  assert.equal(rec!.review?.verdict, "closed");
  assert.match(rec!.review!.why, /build failed/);
  assert.deepEqual(r.reviews, [], "the CEO is not asked to review a red build");
  assert.ok((r.m.comments.get(item.todo_id) ?? []).some((c) => /Needs revision: draft PR .* was not merged because the repo's build failed/.test(c)));
});

test("v9.1 buildStateOf reads GitHub's combined status (the Vercel context)", () => {
  const st = (state: string, statuses: unknown[]) => JSON.stringify({ state, total_count: statuses.length, statuses });
  assert.equal(buildStateOf(st("failure", [{ state: "failure", context: "Vercel", description: "Deployment has failed" }])).state, "failure");
  assert.equal(buildStateOf(st("error", [{ state: "error", context: "ci" }])).state, "failure");
  assert.equal(buildStateOf(st("success", [{ state: "success", context: "Vercel" }])).state, "success");
  assert.equal(buildStateOf(st("pending", [{ state: "pending", context: "Vercel" }])).state, "pending");
  assert.equal(buildStateOf(st("pending", [])).state, "none");
  assert.equal(buildStateOf("not json").state, "unknown");
  // the real #18 answer through MIND's gateway
  assert.match(buildStateOf('{"state":"failure","sha":"e818684","total_count":1,"statuses":[{"state":"failure","context":"Vercel","description":"Deployment has failed — run this Vercel CLI command","target_url":"https://vercel.com/theastraway/wick-and-edge/3Vp"}]}').why, /^Vercel failed: Deployment has failed/);
});

test("d3756ff9 review: a build that turns red after the lane's wait -> the close comment and needsRevision carry the build log's error lines", async () => {
  const pr = { patch: SAFE_PATCH, build: "pending" as "pending" | "failure" };
  const r = rig(pr);
  const fetched: string[] = [];
  r.deps.vercelToken = (team) => team === "theastraway" ? "tok_team_abcdefgh" : undefined;
  r.deps.fetchImpl = (async (url: string) => { fetched.push(url); return new Response(JSON.stringify([
    { type: "stderr", text: " FAIL  src/lib/brand-guard.test.ts > brand source of truth > does not hardcode the brand name outside the config file" },
    { type: "stderr", text: "AssertionError: expected [ 'content/articles.ts' ] to deeply equal []" },
  ]), { status: 200 }); }) as unknown as typeof fetch;
  await runCycle(r.deps, "cycle", new AbortController().signal);
  pr.build = "failure";
  r.at(T0 + 25 * 3_600_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(fetched, ["https://api.vercel.com/v3/deployments/dpl_2cj21rmimAZ2Vux4/events?builds=1&limit=-1&slug=theastraway"]);
  const { item, rec } = prRecord(r);
  assert.equal(rec!.review?.verdict, "closed");
  const c = (r.m.comments.get(item.todo_id) ?? []).join("\n");
  assert.match(c, /Needs revision: draft PR .* was not merged because the repo's build failed .*\. The build log \(Vercel deployment dpl_2cj21rmimAZ2Vux4\) says:\n> FAIL src\/lib\/brand-guard\.test\.ts/);
  assert.match(item.spec.autopilot.needsRevision, /AssertionError: expected \[ 'content\/articles\.ts' \]/, "kept on the board item (not overwritten by the outcome write)");
  assert.ok(Array.isArray(item.spec.autopilot.executed) && item.spec.autopilot.executed.length, "the outcome write kept executed");
});

// ------------------------------------------------------------------------------------------------ Jan 2 2027: the PR's own state
test("e200628c prStateOf: only the PR with that number counts (earthmind #35 was called merged because another hit was)", () => {
  const search = JSON.stringify({ total_count: 3, items: [
    { number: 34, state: "closed", pull_request: { merged_at: "2026-12-30T10:00:00Z" } },
    { number: 135, state: "closed", merged_at: "2026-12-29T10:00:00Z" },
    { number: 35, state: "open", pull_request: { merged_at: null } },
  ] });
  assert.deepEqual(prStateOf(search, 35), { state: "open" });
  assert.deepEqual(prStateOf(search, 34), { state: "merged" });
  assert.equal(prStateOf(search, 36), null, "not in the result: unknown, never open or merged");
  assert.deepEqual(prStateOf(JSON.stringify({ number: 35, state: "open", merged: false, draft: true }), 35), { state: "open" });
  assert.deepEqual(prStateOf(JSON.stringify({ number: 35, state: "closed", merged: true }), 35), { state: "merged" });
  assert.deepEqual(prStateOf(JSON.stringify({ number: 35, state: "closed", merged: false }), 35), { state: "closed" });
  assert.equal(prStateOf("not json", 35), null);
  assert.equal(prStateOf(JSON.stringify({ number: 35 }), 35), null);
});

test("e200628c cycle: a draft that went final as 'merged' from the old search (no prVerified) is read again, found open, and reviewed", async () => {
  const r = rig({ patch: I18N_PATCH, filename: "index.html" });
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const { item } = prRecord(r);
  // what the old check wrote on earthmind #35's item on Jan 1: a final "merged" outcome for an open draft, never reviewed
  item.spec.autopilot.executed = item.spec.autopilot.executed.map((x: ExecRecord) => x.kind === "pr"
    ? { ...x, prVerified: undefined, outcome: { status: "merged", note: "the draft PR was merged", at: new Date(T0).toISOString(), final: true } } : x);
  r.at(T0 + 25 * 3_600_000);
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(r.gh.calls.filter((c) => WRITES.includes(c.name)), [], "never merged");
  const asks = [...r.m.todos.values()].filter((t) => /^Approval needed: Review and merge or close draft PR #7 in co$/.test(t.title));
  assert.equal(asks.length, 1);
  const { rec } = prRecord(r);
  assert.equal(rec!.review?.verdict, "owner");
  assert.equal(rec!.outcome?.status, "open");
  assert.equal(rec!.prVerified, true);
  assert.equal(rep.prOwnerReview, 1);
});

test("e200628c cycle: a PR that really was merged is re-read once, stays merged, and is not commented again", async () => {
  const r = rig({ patch: I18N_PATCH, filename: "index.html" });
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const { item } = prRecord(r);
  await r.gh.mindRest("POST", "/mcp/servers/srv_gh/tools/call", { name: "merge_pull_request", arguments: {} });
  item.spec.autopilot.executed = item.spec.autopilot.executed.map((x: ExecRecord) => x.kind === "pr"
    ? { ...x, prVerified: undefined, outcome: { status: "merged", note: "the draft PR was merged", at: new Date(T0).toISOString(), final: true } } : x);
  const before = (r.m.comments.get(item.todo_id) ?? []).length;
  r.at(T0 + 25 * 3_600_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const { rec } = prRecord(r);
  assert.equal(rec!.outcome?.status, "merged");
  assert.equal(rec!.prVerified, true);
  assert.equal(rec!.review, undefined);
  assert.equal((r.m.comments.get(item.todo_id) ?? []).filter((c) => /draft PR was merged/.test(c)).length, (r.m.comments.get(item.todo_id) ?? []).slice(0, before).filter((c) => /draft PR was merged/.test(c)).length, "no new merged comment");
  const reads = r.gh.calls.filter((c) => c.name === "pull_request_read" && c.args.method === "get").length;
  r.at(T0 + 30 * 3_600_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(r.gh.calls.filter((c) => c.name === "pull_request_read" && c.args.method === "get").length, reads, "not read again");
});
