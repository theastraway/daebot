// Jan 1 2027, to-do d3756ff9.
// 1. wick-and-edge #19 and #20 failed the repo's brand-guard prebuild test, the lane only passed on Vercel's "Deployment has failed", and
//    the writer repeated the mistake. Now the build log's error lines reach the revision comment, the board spec and the next work prompt.
// 2. Daebot prod deployed 6+ times that day and each deploy killed a running company cycle; the one-resume-per-3-hours budget (meant for
//    crash loops) left 7 Wick cycles dead. Now a deploy-stopped cycle (clean SIGTERM) has its own budget; a crash keeps the old one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildStateOf, runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore, RESUMED_AFTER_DEPLOY_NOTE, RESUMED_NOTE } from "../../src/autopilot/store.ts";
import { workPrompt } from "../../src/autopilot/core.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { buildErrorLines, buildLogNote, guardNote, prebuildOf, vercelDeployment, vercelLogLines, vercelTokenFor } from "../../src/autopilot/buildlog.ts";
import { RESUME_ALREADY, RESUME_DEPLOY_ALREADY, RESUME_MAX_AFTER_DEPLOY, createAutopilot } from "../../src/gateway/autopilot.ts";
import { RoutineHub } from "../../src/routines/store.ts";
import { RoutineRunner } from "../../src/routines/runner.ts";

// ------------------------------------------------------------------------------------------------ the real #20 build log (Vercel events)
const E = (text: string, type = "stdout") => ({ type, text, created: 1, payload: { text } });
const WICK_20 = [
  E("Running build in Washington, D.C., USA (East) – iad1"),
  E("npm warn deprecated inflight@1.0.6: This module is not supported"),
  E("> site@0.1.0 prebuild"),
  E("> vitest run src/lib/compliance-guard.test.ts src/lib/brand-guard.test.ts --maxWorkers=1"),
  E(" \x1b[31m❯\x1b[39m src/lib/brand-guard.test.ts \x1b[2m(\x1b[22m\x1b[2m4 tests\x1b[22m\x1b[2m | \x1b[22m\x1b[31m1 failed\x1b[39m\x1b[2m)\x1b[22m"),
  E("\x1b[31m     \x1b[31m×\x1b[31m does not hardcode the brand name outside the config file\x1b[39m\x1b[32m 38\x1b[2mms\x1b[22m\x1b[39m"),
  E("\x1b[41m\x1b[1m FAIL \x1b[22m\x1b[49m src/lib/brand-guard.test.ts\x1b[2m > \x1b[22mbrand source of truth\x1b[2m > \x1b[22mdoes not hardcode the brand name outside the config file", "stderr"),
  E("\x1b[31m\x1b[1mAssertionError\x1b[22m: expected [ 'content/articles.ts' ] to deeply equal []\x1b[39m", "stderr"),
  E("\x1b[41m\x1b[1m FAIL \x1b[22m\x1b[49m src/lib/brand-guard.test.ts\x1b[2m > \x1b[22mbrand source of truth\x1b[2m > \x1b[22mdoes not hardcode the brand name outside the config file", "stderr"),
  E(" Test Files  1 failed | 1 passed (2)"),
  E("Error: [BUILD_UTILS_SPAWN_1] Command \"npm run build\" exited with 1", "stderr"),
];
const WICK_URL = "https://vercel.com/theastraway/wick-and-edge/2cj21rmimAZ2Vux4VsyvTCEfNARd";

test("buildErrorLines: the #20 log gives the failing guard test and the assertion, colors gone, no npm warnings, no duplicates", () => {
  const lines = buildErrorLines(WICK_20);
  assert.ok(lines.some((l) => l === "FAIL src/lib/brand-guard.test.ts > brand source of truth > does not hardcode the brand name outside the config file"), lines.join("\n"));
  assert.ok(lines.includes("AssertionError: expected [ 'content/articles.ts' ] to deeply equal []"));
  assert.ok(lines.some((l) => l.startsWith("× does not hardcode the brand name outside the config file")));
  assert.ok(!lines.some((l) => /npm warn|\x1b/.test(l)));
  assert.equal(lines.filter((l) => l.startsWith("FAIL ")).length, 1, "the repeated FAIL line appears once");
  assert.ok(lines.length <= 12);
  // plain text (a connector's answer) works the same; a Next.js type error keeps its file:line
  assert.deepEqual(buildErrorLines("info ok\n./src/app/page.tsx:12:5\nType error: Property 'x' does not exist on type 'Y'.\nwarning: something"), ["./src/app/page.tsx:12:5", "Type error: Property 'x' does not exist on type 'Y'."]);
  assert.deepEqual(buildErrorLines("all good\nCompiled successfully"), []);
});

test("vercelDeployment, vercelTokenFor, prebuildOf, notes", () => {
  assert.deepEqual(vercelDeployment(WICK_URL), { team: "theastraway", project: "wick-and-edge", id: "dpl_2cj21rmimAZ2Vux4VsyvTCEfNARd" });
  assert.equal(vercelDeployment("https://example.com/x/y/z1234567890"), undefined);
  assert.equal(vercelDeployment(undefined), undefined);
  assert.equal(vercelTokenFor("theastraway", { AUTOPILOT_VERCEL_TOKENS: '{"theastraway":"tok_team"}', AUTOPILOT_VERCEL_TOKEN: "tok_all" }), "tok_team");
  assert.equal(vercelTokenFor("other", { AUTOPILOT_VERCEL_TOKENS: '{"theastraway":"tok_team"}', AUTOPILOT_VERCEL_TOKEN: "tok_all" }), "tok_all");
  assert.equal(vercelTokenFor("other", { AUTOPILOT_VERCEL_TOKENS: "not json" }), undefined);
  assert.equal(prebuildOf('{"scripts":{"prebuild":"vitest run src/lib/brand-guard.test.ts"}}'), "vitest run src/lib/brand-guard.test.ts");
  assert.equal(prebuildOf('{"scripts":{"build":"next build"}}'), undefined);
  assert.equal(buildLogNote([], "x"), "");
  assert.match(buildLogNote(["FAIL a", "AssertionError: b"], "Vercel deployment dpl_1"), /^\. The build log \(Vercel deployment dpl_1\) says:\n> FAIL a\n> AssertionError: b\nFix exactly that\.$/);
  assert.ok(buildLogNote(Array(12).fill(0).map((_, i) => `FAIL ${"x".repeat(200)} ${i}`), "v").length <= 1600, "capped");
  assert.equal(guardNote(undefined, "main"), "");
  assert.match(guardNote("vitest run src/lib/brand-guard.test.ts", "main"), /package\.json prebuild: vitest run src\/lib\/brand-guard\.test\.ts\)\. Read those test files on main/);
});

test("vercelLogLines: reads the events API with the team token, never returns the token, undefined on a refusal", async () => {
  const seen: { url: string; auth: string }[] = [];
  const ok = (async (url: string, init: RequestInit) => { seen.push({ url, auth: String((init.headers as Record<string, string>).Authorization) }); return new Response(JSON.stringify([...WICK_20, E("Error: token tok_secret_123456 rejected")]), { status: 200 }); }) as unknown as typeof fetch;
  const lines = await vercelLogLines(ok, { team: "theastraway", id: "dpl_2cj21rmimAZ2Vux4VsyvTCEfNARd" }, "tok_secret_123456");
  assert.equal(seen[0].url, "https://api.vercel.com/v3/deployments/dpl_2cj21rmimAZ2Vux4VsyvTCEfNARd/events?builds=1&limit=-1&slug=theastraway");
  assert.equal(seen[0].auth, "Bearer tok_secret_123456");
  assert.ok(lines!.some((l) => l.startsWith("FAIL src/lib/brand-guard.test.ts")));
  assert.ok(!lines!.join("\n").includes("tok_secret_123456"), "the token is scrubbed");
  const no = (async () => new Response('{"error":{"code":"forbidden"}}', { status: 403 })) as unknown as typeof fetch;
  assert.equal(await vercelLogLines(no, { team: "t", id: "dpl_x" }, "tok_aaaaaaaa"), undefined);
});

test("buildStateOf keeps the failing status's target_url (where the log is)", () => {
  const b = buildStateOf(JSON.stringify({ state: "failure", statuses: [{ state: "failure", context: "Vercel", description: "Deployment has failed", target_url: WICK_URL }] }));
  assert.equal(b.state, "failure");
  assert.equal(b.url, WICK_URL);
});

test("workPrompt shows the full revision reason (the build log), not just the 300-character last line", () => {
  const rev = `the draft PR https://github.com/theastraway/co/pull/20 was opened and closed again because the repo's build failed (Vercel failed: Deployment has failed)${buildLogNote(buildErrorLines(WICK_20), "Vercel deployment dpl_2cj")}`;
  const p = workPrompt({ name: "Co", goals: "g" } as never, { id: "i", title: "Add the article", status: "in_progress", auto: {} } as never, { cycle: "cycle:2027-01-01T16", previous: "needs revision: short", revision: rev });
  assert.match(p, /Why the last draft PR was refused, in full \(fix exactly this; do not repeat it\):/);
  assert.match(p, /AssertionError: expected \[ 'content\/articles\.ts' \] to deeply equal \[\]/);
  assert.doesNotMatch(workPrompt({ name: "Co", goals: "g" } as never, { id: "i", title: "x", status: "open", auto: {} } as never, { cycle: "c" }), /Why the last draft PR/);
});

// ------------------------------------------------------------------------------------------------ the lane end to end, fake MIND + GitHub
const BOTS: BotLite[] = [
  { id: "b_000000000001", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_000000000002", slug: "co-writer", name: "Writer", purpose: "Content" },
];
const T0 = Date.parse("2027-01-01T13:00:30Z");
const PATH = "src/content/average-cost.md";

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

function fakeGithub(o: { prebuild?: boolean; vercelConnector?: boolean } = {}) {
  const calls: { name: string; args: Record<string, any> }[] = [];
  async function mindRest(method: string, path: string, body?: unknown): Promise<unknown> {
    if (method === "GET" && path === "/mcp/servers") return { servers: [{ id: "srv_gh", integration: "github", enabled: true }, ...(o.vercelConnector ? [{ id: "srv_vc", integration: "vercel", enabled: true }] : [])] };
    const b = body as { name: string; arguments: Record<string, any> };
    calls.push({ name: b.name, args: b.arguments });
    switch (b.name) {
      case "search_repositories": return { text: JSON.stringify({ total_count: 1, items: [{ full_name: "theastraway/co", default_branch: "main" }] }) };
      case "get_file_contents":
        if (b.arguments.path === "package.json" && o.prebuild) return { text: `successfully downloaded text file (SHA: 1234567abcdef)\n${JSON.stringify({ scripts: { prebuild: "vitest run src/lib/compliance-guard.test.ts src/lib/brand-guard.test.ts --maxWorkers=1", build: "next build" } })}` };
        return { is_error: true, text: "Failed to get file contents. The path does not point to a file or directory, or the file does not exist in the repository." };
      case "get_deployment_build_logs": return { text: WICK_20.map((e) => e.text).join("\n") };
      case "create_branch": case "create_or_update_file": return { text: "{}" };
      case "create_pull_request": return { text: '{"html_url":"https://github.com/theastraway/co/pull/20"}' };
      case "pull_request_read":
        if (b.arguments.method === "get_status") return { text: JSON.stringify({ state: "failure", total_count: 1, statuses: [{ state: "failure", context: "Vercel", description: "Deployment has failed", target_url: WICK_URL }] }) };
        return { is_error: true, text: "no fake" };
      case "update_pull_request": return { text: "{}" };
      default: return { is_error: true, text: `no fake for ${b.name}` };
    }
  }
  return { mindRest, calls };
}

const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Goals\n- Launch\n" + "detail ".repeat(40);
const PLAN = JSON.stringify([{ title: "Create the average cost article", description: "one new article", done: "PR open", role: "writer", value: 5, effort: 2, priority: "high" }]);
const WORK = ["# Average cost article", "A real write-up of the new article. ".repeat(20),
  "```autopilot", "RESULT: done", "SUMMARY: added the article", "EXECUTE", "kind: pr", "title: Add average cost calculation article", "repo: theastraway/co", `path: ${PATH}`, "body: Adds one article.", "```",
  `<<<FILE ${PATH}>>>`, "# Average cost", "", "Wick and Edge explains average cost in plain words. ".repeat(5), "<<<END FILE>>>"].join("\n");

function rig(o: { token?: string; fetchLog?: unknown; gh?: ReturnType<typeof fakeGithub> } = {}) {
  const m = fakeMind();
  const gh = o.gh ?? fakeGithub();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "autopilot-buildlog-")), "u_co");
  store.set({ kpi: { repos: ["theastraway/co"] } });
  const prompts: string[] = [];
  const fetched: string[] = [];
  let t = T0;
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store, mind: m.mind, bots: () => BOTS, now: () => t, mindRest: gh.mindRest as CycleDeps["mindRest"], sleep: async () => {},
    vercelToken: () => o.token,
    fetchImpl: (async (url: string) => { fetched.push(url); return new Response(JSON.stringify(o.fetchLog ?? WICK_20), { status: 200 }); }) as unknown as typeof fetch,
    async turn(_b, thread, text): Promise<TurnOut> {
      if (thread === "Autopilot: company goals") return { ok: true, finalText: GOALS, threadId: "g" };
      if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n" + PLAN + "\n```", threadId: "p" };
      if (/^\[Company autopilot, cycle [^\]]+\] You were handed this item/.test(text)) prompts.push(text);
      return { ok: true, finalText: WORK, threadId: "w" };
    },
  };
  const item = () => [...m.todos.values()].find((x) => x.title === "Create the average cost article")!;
  return { m, gh, deps, item, prompts, fetched, setClock: (x: number) => { t = x; } };
}

test("lane: a red build (the #20 brand guard) -> the revision comment, the board spec and the NEXT work prompt carry the log's error lines", async () => {
  const r = rig({ token: "tok_team_abcdefgh" });
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep.prRejected, 1);
  assert.deepEqual(r.fetched, ["https://api.vercel.com/v3/deployments/dpl_2cj21rmimAZ2Vux4VsyvTCEfNARd/events?builds=1&limit=-1&slug=theastraway"]);
  assert.deepEqual(r.gh.calls.filter((c) => c.name === "update_pull_request").map((c) => [c.args.pullNumber, c.args.state]), [[20, "closed"]]);
  const c = (r.m.comments.get(r.item().todo_id) ?? []).join("\n");
  assert.match(c, /opened and closed again because the repo's build failed \(Vercel failed: Deployment has failed/);
  assert.match(c, /The build log \(Vercel deployment dpl_2cj21rmimAZ2Vux4VsyvTCEfNARd\) says:\n> /);
  assert.match(c, /> FAIL src\/lib\/brand-guard\.test\.ts > brand source of truth > does not hardcode the brand name outside the config file/);
  assert.match(c, /> AssertionError: expected \[ 'content\/articles\.ts' \] to deeply equal \[\]/);
  assert.ok(!c.includes("tok_team_abcdefgh"));
  assert.match(r.item().spec.autopilot.needsRevision, /AssertionError: expected \[ 'content\/articles\.ts' \]/);
  // the next cycle: the writer sees the reason in full
  r.setClock(T0 + 4 * 60 * 60_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const next = r.prompts.at(-1)!;
  assert.ok(r.prompts.length >= 2, "the item was handed back to the writer");
  assert.match(next, /Why the last draft PR was refused, in full/);
  assert.match(next, /does not hardcode the brand name outside the config file/);
});

test("lane: no Vercel token -> the company's MIND Vercel connection gives the log", async () => {
  const r = rig({ gh: fakeGithub({ vercelConnector: true }) });
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(r.fetched, [], "no REST call without a token");
  const call = r.gh.calls.find((c) => c.name === "get_deployment_build_logs")!;
  assert.deepEqual(call.args, { idOrUrl: "dpl_2cj21rmimAZ2Vux4VsyvTCEfNARd", teamId: "theastraway", limit: 500 });
  assert.match((r.m.comments.get(r.item().todo_id) ?? []).join("\n"), /> AssertionError: expected \[ 'content\/articles\.ts' \]/);
});

test("lane: no way to read the log -> the repo's own pre-build guard tests are named for the writer; nothing at all -> the old reason", async () => {
  const r = rig({ gh: fakeGithub({ prebuild: true }) });
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const c = (r.m.comments.get(r.item().todo_id) ?? []).join("\n");
  assert.match(c, /the repo runs its own checks before every build \(package\.json prebuild: vitest run src\/lib\/compliance-guard\.test\.ts src\/lib\/brand-guard\.test\.ts --maxWorkers=1\)\. Read those test files on main/);
  const bare = rig();
  const rep = await runCycle(bare.deps, "cycle", new AbortController().signal);
  assert.equal(rep.prRejected, 1);
  assert.match((bare.m.comments.get(bare.item().todo_id) ?? []).join("\n"), /build failed \(Vercel failed: Deployment has failed/);
});

// ------------------------------------------------------------------------------------------------ cycles across deploys
const TR = Date.parse("2027-01-01T17:05:00Z");

test("store: markStopped marks only this process's running cycles, once; a new begin clears the mark", () => {
  const dir = mkdtempSync(join(tmpdir(), "ap-stop-"));
  const s = new AutopilotStore(dir, "u_co", "boot-a");
  s.begin("cycle:2027-01-01T12", TR - 60_000);
  s.begin("report:2027-01-01", TR - 60_000); s.finish("report:2027-01-01", TR - 30_000, "done", "ok");
  new AutopilotStore(dir, "u_other", "boot-a");
  assert.equal(s.markStopped(TR), 1);
  assert.equal(s.markStopped(TR + 1), 0, "already marked");
  const next = new AutopilotStore(dir, "u_co", "boot-b");
  const rec = next.interrupted(TR + 60_000);
  assert.deepEqual(rec.map((c) => [c.key, c.stoppedAt]), [["cycle:2027-01-01T12", TR]], "the mark is on disk for the next process");
  assert.equal(next.markStopped(TR), 0, "another process's record is never marked");
  next.markResumed("cycle:2027-01-01T12", TR + 60_000, RESUMED_AFTER_DEPLOY_NOTE);
  next.begin("cycle:2027-01-01T12", TR + 60_000);
  assert.equal(next.data.cycles.find((c) => c.key === "cycle:2027-01-01T12")!.stoppedAt, undefined, "the resumed run starts unmarked");
});

function gw() {
  const dir = mkdtempSync(join(tmpdir(), "ap-deploy-gw-"));
  let t = TR;
  const hub = new RoutineHub(dir, { now: () => t });
  const runs: string[] = [];
  const runner = new RoutineRunner({
    hub, now: () => t, jitterMs: 0,
    runTurn: async () => ({ ok: true, threadId: "", finalText: "" }),
    state: () => ({ threads: [], board: [] }), ownerOk: (s) => s,
    autopilot: async (a) => { runs.push(a.owner); return { ok: true, summary: "delegated 3" }; },
  });
  hub.book("u_co", "b_000000000001").add({ name: "Company autopilot", kind: "timed", expression: "0 8,12,16 * * *", tz: "America/New_York", autopilot: "cycle", prompt: "cycle", enabled: true });
  const ap = createAutopilot({
    hub, runner: () => runner, runTurn: async () => ({ ok: true, threadId: "", finalText: "" }),
    bots: () => [{ id: "b_000000000001", slug: "co-ceo", name: "CEO", purpose: "Runs the company" }], username: () => "Co",
    readJson: async () => ({}), sendJson: () => {}, now: () => t,
  });
  return { dir, ap, runs, setClock: (x: number) => { t = x; } };
}

/** A run of the Jan 1 day: `n` deploys in a row, each stopping the (resumed) cycle cleanly; returns what each restart did. */
function deployChain(dir: string, n: number, crash = false): (string | boolean)[] {
  const did: (string | boolean)[] = [];
  let key = "cycle:2027-01-01T12";
  new AutopilotStore(dir, "u_co", "boot-0").begin(key, TR - 30 * 60_000);
  for (let i = 1; i <= n; i++) {
    const at = TR + i * 20 * 60_000;
    const prev = new AutopilotStore(dir, "u_co", `boot-${i - 1}`);
    if (!crash) prev.markStopped(at - 1000);   // Render's SIGTERM before the deploy
    const s = new AutopilotStore(dir, "u_co", `boot-${i}`);
    const rec = s.interrupted(at)[0];
    if (!rec) { did.push("nothing"); break; }
    const byDeploy = rec.stoppedAt !== undefined;
    const used = byDeploy ? s.resumedSince("cycle", at, undefined, RESUMED_AFTER_DEPLOY_NOTE) : s.resumedSince("cycle", at);
    if (used >= (byDeploy ? RESUME_MAX_AFTER_DEPLOY : 1)) { did.push(false); break; }
    s.markResumed(rec.key, at, byDeploy ? RESUMED_AFTER_DEPLOY_NOTE : RESUMED_NOTE);
    key = `cycle:2027-01-01T${String(12 + i).padStart(2, "0")}`;
    s.begin(key, at);
    did.push(true);
  }
  return did;
}

test("gateway: a cycle a DEPLOY stopped is resumed again after each of six deploys (Jan 1: 6+ deploys, 7 Wick cycles lost)", async () => {
  const g = gw();
  // the process before this one was running the 12:00 cycle, which was resumed after an earlier deploy, and got Render's SIGTERM
  const a = new AutopilotStore(g.dir, "u_co", "boot-a");
  a.begin("cycle:2027-01-01T11", TR - 50 * 60_000); a.markStopped(TR - 40 * 60_000);
  const b = new AutopilotStore(g.dir, "u_co", "boot-b");
  b.markResumed("cycle:2027-01-01T11", TR - 39 * 60_000, RESUMED_AFTER_DEPLOY_NOTE);
  b.begin("cycle:2027-01-01T12", TR - 20 * 60_000);
  b.markStopped(TR - 60_000);
  const out = g.ap.resumeInterrupted();
  assert.deepEqual(out.map((x) => [x.key, x.started]), [["cycle:2027-01-01T12", true]], JSON.stringify(out));
  await new Promise((res) => setTimeout(res, 20));
  assert.deepEqual(g.runs, ["u_co"]);
  assert.equal(g.ap.storeOf("u_co").data.cycles.find((c) => c.key === "cycle:2027-01-01T12")!.summary, RESUMED_AFTER_DEPLOY_NOTE);
});

test("gateway: the deploy budget still ends a chain (no endless reruns), and a CRASH keeps the one-resume budget", () => {
  const g = gw();
  // RESUME_MAX_AFTER_DEPLOY deploy resumes already in the window, and the newest run was stopped by yet another deploy
  const s0 = new AutopilotStore(g.dir, "u_co", "boot-x");
  for (let i = 0; i < RESUME_MAX_AFTER_DEPLOY; i++) s0.data.cycles.push({ key: `cycle:2027-01-01T0${i}`, status: "error", startedAt: TR - 90 * 60_000, finishedAt: TR - (60 - i) * 60_000, summary: RESUMED_AFTER_DEPLOY_NOTE });
  s0.data.cycles.push({ key: "cycle:2027-01-01T12", status: "running", startedAt: TR - 10 * 60_000, boot: "boot-x", stoppedAt: TR - 60_000 });
  s0.save();
  const out = g.ap.resumeInterrupted();
  assert.deepEqual(out.map((x) => [x.started, x.why]), [[false, RESUME_DEPLOY_ALREADY]]);
  assert.match(g.ap.storeOf("u_co").data.cycles.find((c) => c.key === "cycle:2027-01-01T12")!.summary ?? "", /^stopped by a deploy; not resumed/);

  // a crash (no stoppedAt) after one crash resume in the window: not resumed, as before
  const c = gw();
  const x = new AutopilotStore(c.dir, "u_co", "boot-x");
  x.data.cycles.push({ key: "cycle:2027-01-01T11", status: "error", startedAt: TR - 90 * 60_000, finishedAt: TR - 40 * 60_000, summary: RESUMED_NOTE });
  x.data.cycles.push({ key: "cycle:2027-01-01T12", status: "running", startedAt: TR - 10 * 60_000, boot: "boot-x" });
  x.save();
  assert.deepEqual(c.ap.resumeInterrupted().map((y) => [y.started, y.why]), [[false, RESUME_ALREADY]]);

  // deploy resumes do not use up the crash budget (and the other way round)
  const m = gw();
  const y = new AutopilotStore(m.dir, "u_co", "boot-x");
  y.data.cycles.push({ key: "cycle:2027-01-01T11", status: "error", startedAt: TR - 90 * 60_000, finishedAt: TR - 40 * 60_000, summary: RESUMED_AFTER_DEPLOY_NOTE });
  y.data.cycles.push({ key: "cycle:2027-01-01T12", status: "running", startedAt: TR - 10 * 60_000, boot: "boot-x" });
  y.save();
  assert.deepEqual(m.ap.resumeInterrupted().map((z) => z.started), [true], "a first crash after a deploy resume still resumes");
});

test("store-level chain: six deploys in a row keep the cycle going; the seventh ends it; crashes stop after one", () => {
  assert.deepEqual(deployChain(mkdtempSync(join(tmpdir(), "ap-chain-")), 7), [true, true, true, true, true, true, false]);
  assert.deepEqual(deployChain(mkdtempSync(join(tmpdir(), "ap-chain-")), 3, true), [true, false]);
});

test("gateway: markShutdown marks every running cycle of the loaded companies (the SIGTERM handler's call)", () => {
  const g = gw();
  g.ap.storeOf("u_co").begin("cycle:2027-01-01T12", TR);
  g.ap.storeOf("u_c2").begin("cycle:2027-01-01T12", TR);
  assert.equal(g.ap.markShutdown(), 2);
  assert.equal(g.ap.markShutdown(), 0);
});
