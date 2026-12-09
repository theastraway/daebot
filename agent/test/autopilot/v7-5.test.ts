// Autopilot v7.5 (Dec 8 2026), on top of v7.4. The three hold causes still open after v7.3 (scorecard, Dec 5-7 cycles):
//   a. the grader answered without a grade block (Globex "Supply the 8 open facts", Northwind Dec 5): a labelled plain-text verdict is now
//      read (a passing one only with its error and unverified counts); still none after the format reminder: "ungraded" with the
//      grader's raw reply recorded, not a hold.
//   b. the turn limit cut long revisions (AstraHQ mobile-engineer): revision and correction turns (and their continuations) get a raised
//      limit with a hard cap that keeps room for the re-grade inside the 90-minute cycle; a revision still cut is not a content hold.
//   c. bot_manage append_instructions refused on a non-user turn (Globex globex-dae): allowed on the autopilot's own cycle turn only, for a bot
//      of the same account, append only, logged; CEO / autopilot / Heartbeat / main locked; every other bot-origin change still refused.
process.env.DAEBOT_BOTS_ENABLED = "1";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTINUE_TURN_MS, CYCLE_LIMIT_MS, MAX_GRADER_ERRORS, REVISION_CONTINUE_FACTOR, REVISION_RESERVE_MS, REVISION_TURN_FACTOR, WORK_TURN_MS, revisionLimitMs, runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { MAX_ATTEMPTS } from "../../src/autopilot/core.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { parseGrade, parsePlainGrade, passes } from "../../src/autopilot/quality.ts";
import { BotStore } from "../../src/bots/store.ts";
import { LANE_APPEND_MAX, createBotManageTool } from "../../src/bots/manage-tool.ts";
import { createSettings } from "../../src/settings.ts";
import type { ToolContext } from "../../src/types.ts";

const BOTS: BotLite[] = [
  { id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_2", slug: "co-cmo", name: "CMO", purpose: "Marketing and content" },
];
const NOW = Date.parse("2026-12-08T13:00:30Z");

function fake() {
  const todos = new Map<string, Record<string, any>>();
  const comments = new Map<string, string[]>();
  const docs = new Map<string, { title: string; content: string }>();
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return a === "list" ? { projects: [{ project_id: "board", title: "Company Autopilot" }] } : { item_id: "board" };
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, v]) => ({ id: k, title: v.title })) };
    if (tool === "documents" && a === "get") { const d = docs.get(String(args.doc_id)); if (!d) throw new Error("404"); return { content: d.content }; }
    if (tool === "remember") { const k = id(); if (args.type === "document") docs.set(k, { title: String(args.title), content: String(args.content) }); return { id: k }; }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      switch (a) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, status: "open", spec: args.spec ?? {}, created_at: new Date(NOW - 3_600_000 + n).toISOString(), updated_at: new Date(NOW - 3_600_000 + n).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "notes", "title", "description"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "start": t!.status = "in_progress"; return t;
        case "complete": t!.status = "done"; return t;
        case "comment": comments.set(String(args.todo_id), [...(comments.get(String(args.todo_id)) ?? []), String(args.body)]); return { ok: true };
        case "thread": return { comments: (comments.get(String(args.todo_id)) ?? []).map((body) => ({ body })) };
      }
    }
    throw new Error(`no route ${tool} ${a}`);
  }
  return { mind, todos, comments, docs };
}

const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Mission\nSell.\n" + "detail ".repeat(60);
const DELIV = (tag: string) => "```markdown\n# FAQ package\n" + `Line ${tag}. `.repeat(40) + "\n```\n```autopilot\nRESULT: done\nSUMMARY: FAQ package\n```";
const GRADE = (score: number) => "```grade\n" + JSON.stringify({ score, errors: [], unverified: [], reasons: ["r"] }) + "\n```";
const PROSE = "I checked the six main claims. Overall this is solid work: I would give it about a 9 out of 10, no factual errors.";

function rig(turn: (botId: string, thread: string, text: string) => TurnOut | Promise<TurnOut>) {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v75-")), "u_co");
  f.docs.set("goals", { title: "Company goals", content: GOALS });
  store.set({ projectId: "board", goalsDocId: "goals" });
  const turns: { thread: string; text: string }[] = [];
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => NOW, gate: true, perCycle: 1,
    async turn(botId, thread, text) {
      turns.push({ thread, text });
      if (thread === "Autopilot: planning") return { ok: true, threadId: "p", finalText: "[]" };
      return turn(botId, thread, text);
    },
  };
  return { f, deps, turns };
}
const addItem = (r: ReturnType<typeof rig>, title: string, auto: Record<string, unknown> = {}) =>
  r.f.mind("todos", { action: "create", project_id: "board", title, spec: { autopilot: { kind: "work", role: "cmo", done: "The package", value: 5, effort: 1, ...auto } } });

// ------------------------------------------------------------------------------------------------ a. no grade block
test("a: a labelled plain-text verdict is read; a passing one only with its error and unverified counts; prose stays no verdict", () => {
  const fail = parseGrade("I checked it.\n**Score:** 6.5/10\n- the CRM count has no source\n- pricing tier is stale")!;
  assert.equal(fail.score, 6.5);
  assert.equal(passes(fail), false);
  assert.ok(fail.reasons.includes("the CRM count has no source"));
  const ok = parsePlainGrade("Score: 9/10\nFactual errors: none\nUnverified: 0\nReasons: clear and sourced.")!;
  assert.equal(ok.score, 9);
  assert.equal(passes(ok), true);
  assert.equal(parsePlainGrade("Score: 9/10, looks good"), undefined, "a passing score without the counts is not a verdict");
  const err = parsePlainGrade("Grade: 9 out of 10\nErrors: 2\nUnverified: 1")!;
  assert.equal(err.score, 6, "a factual error caps the score");
  assert.equal(err.errors.length, 2);
  assert.equal(err.unverified.length, 1);
  assert.equal(parseGrade(PROSE), undefined);
  assert.equal(parsePlainGrade("Score: 42"), undefined);
});

test("a: a plain-text failing verdict sends the draft back with its reasons (no hold for a missing block)", async () => {
  let grades = 0;
  const r = rig((_b, thread) => {
    if (thread.startsWith("Autopilot: grade")) return { ok: true, threadId: "g", finalText: ++grades === 1 ? "Score: 5/10\n- no sources for the prices" : GRADE(9) };
    return { ok: true, threadId: "w", finalText: DELIV(String(grades)) };
  });
  await addItem(r, "Supply the 8 open facts for the merged FAQ package");
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep.items[0].revised, true);
  assert.equal(rep.items[0].status, "done");
  assert.ok(r.turns.some((t) => !t.thread.startsWith("Autopilot: grade") && /no sources for the prices/.test(t.text)), "the revision carries the plain-text reason");
  assert.ok(!r.turns.some((t) => /FORMAT REMINDER/.test(t.text)), "no reminder needed");
});

test("a: still no verdict: the grader's raw reply is recorded; after MAX_GRADER_ERRORS it is 'ungraded', in progress, not a hold", async () => {
  const r = rig((_b, thread) => thread.startsWith("Autopilot: grade") ? { ok: true, threadId: "g", finalText: PROSE } : { ok: true, threadId: "w", finalText: DELIV("x") });
  await addItem(r, "Supply the 8 open facts for the merged FAQ package");
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep.items[0].status, "grader_error");
  assert.ok(rep.items[0].graderRaw?.includes("9 out of 10"), "raw reply on the report row");
  const t = [...r.f.todos.values()][0];
  assert.ok(t.spec.autopilot.ungraded.raw.includes("9 out of 10"), "raw reply on the card's spec");
  assert.ok([...r.f.docs.values()].some((d) => d.title.startsWith("Ungraded draft") && d.content.includes("9 out of 10")));

  const r3 = rig((_b, thread) => thread.startsWith("Autopilot: grade") ? { ok: true, threadId: "g", finalText: PROSE } : { ok: true, threadId: "w", finalText: DELIV("y") });
  await addItem(r3, "Draft the onboarding checklist", { graderErrors: MAX_GRADER_ERRORS - 1 });
  const rep3 = await runCycle(r3.deps, "cycle", new AbortController().signal);
  assert.equal(rep3.items[0].status, "ungraded");
  assert.match(rep3.summary, /1 ungraded \(raw grader reply recorded, not held\)/);
  const t3 = [...r3.f.todos.values()][0];
  assert.equal(t3.status, "in_progress", "not blocked");
  assert.equal(t3.spec.autopilot.attempts, MAX_ATTEMPTS, "not delegated again automatically");
  assert.ok((r3.f.comments.get(t3.todo_id) ?? []).some((c) => /Ungraded: the grader's raw reply/.test(c) && c.includes("9 out of 10")));
  // a later verdict clears it
  const r4 = rig((_b, thread) => thread.startsWith("Autopilot: grade") ? { ok: true, threadId: "g", finalText: GRADE(9) } : { ok: true, threadId: "w", finalText: DELIV("z") });
  await addItem(r4, "Draft it again", { graderErrors: 1, ungraded: { cycle: "c", why: "w", raw: "r" } });
  await runCycle(r4.deps, "cycle", new AbortController().signal);
  assert.equal([...r4.f.todos.values()][0].spec.autopilot.ungraded, undefined);
});

// ------------------------------------------------------------------------------------------------ b. turn limit on revisions
test("b: revision turns get a raised limit with a hard cap that keeps room for the re-grade; never below the base", () => {
  assert.equal(revisionLimitMs(NOW, NOW, WORK_TURN_MS, REVISION_TURN_FACTOR), 20 * 60_000);
  assert.equal(revisionLimitMs(NOW, NOW, CONTINUE_TURN_MS, REVISION_CONTINUE_FACTOR), 10 * 60_000);
  // late in the cycle: capped to what is left minus the re-grade reserve, but never below the base limit
  const late = NOW + CYCLE_LIMIT_MS - REVISION_RESERVE_MS - 17 * 60_000;
  assert.equal(revisionLimitMs(NOW, late, WORK_TURN_MS, REVISION_TURN_FACTOR), 17 * 60_000);
  assert.equal(revisionLimitMs(NOW, NOW + 80 * 60_000, WORK_TURN_MS, REVISION_TURN_FACTOR), WORK_TURN_MS);
  assert.equal(revisionLimitMs(NOW, NOW + 80 * 60_000, CONTINUE_TURN_MS, REVISION_CONTINUE_FACTOR), CONTINUE_TURN_MS);
});

test("b: a revision the turn limit still cut is not a content hold: in progress, sent back next cycle (attempt counted)", async () => {
  let work = 0;
  const r = rig((_b, thread) => {
    if (thread.startsWith("Autopilot: grade")) return { ok: true, threadId: "g", finalText: GRADE(6) };
    if (++work >= 2) return { ok: false, threadId: "w", finalText: "", error: "ran past the 20-minute turn limit while still working (stopped by the cycle, not a model failure)" };
    return { ok: true, threadId: "w", finalText: DELIV("r") };
  });
  await addItem(r, "Push server relay endpoint");
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep.items[0].status, "needs_revision");
  assert.match(rep.items[0].summary, /revision not finished, not a content hold/);
  const t = [...r.f.todos.values()][0];
  assert.equal(t.status, "in_progress");
  assert.equal(t.spec.autopilot.attempts, 1);
  assert.match(t.notes, /the revision ran past its turn limit/);
});

// ------------------------------------------------------------------------------------------------ c. append_instructions on the lane
function botRig() {
  const dir = mkdtempSync(join(tmpdir(), "lane-"));
  const store = new BotStore({ dir, owner: "u1", mind: { async list() { return []; }, async create() {}, async remove() {} } });
  const settings = createSettings(dir, "u1");
  const t = createBotManageTool({ bots: store, owner: "u1", hooks: () => undefined, threads: () => 0, main: settings });
  const run = (args: Record<string, unknown>, ctx: Partial<ToolContext> = {}) => t.run(args, { cwd: "/", sessionId: "s", ...ctx });
  return { store, settings, run };
}

test("c: the autopilot lane may APPEND to a same-account bot's DAEBOT.md (tagged, logged, deduped); nothing else", async () => {
  const r = botRig();
  for (const b of [{ slug: "globex-brand", name: "Brand" }, { slug: "globex-ceo", name: "CEO" }, { slug: "globex-heartbeat", name: "Heartbeat" }]) {
    const c = await r.run({ action: "create", ...b, purpose: "x", instructions: "Base rules." }, { origin: "user" });
    assert.equal(c.ok, true, c.output);
  }
  const brand = r.store.bySlug("globex-brand")!;
  const lane = { origin: "bot" as const, lane: "autopilot" as const };
  const ok = await r.run({ action: "append_instructions", slug: "globex-brand", text: "Bounded work: at most 3 drafts per run." }, lane);
  assert.equal(ok.ok, true, ok.output);
  const now = r.store.instructions(brand.id);
  assert.ok(now.startsWith("Base rules."), "append only: the old text is kept");
  assert.match(now, /<!-- Added by the company autopilot lane \(bot_manage append_instructions\), .+ -->\nBounded work: at most 3 drafts per run\.\n$/);
  const again = await r.run({ action: "append_instructions", slug: "globex-brand", text: "Bounded work: at most 3 drafts per run." }, lane);
  assert.equal(JSON.parse(again.output).appended, 0, "deduped");
  // refused: no lane (a peer bot's or a routine's turn), other actions on the lane, locked bots, the main Daebot, unknown bots, too long, secrets
  const refused: [Record<string, unknown>, Partial<ToolContext>, RegExp][] = [
    [{ action: "append_instructions", slug: "globex-brand", text: "x" }, { origin: "bot" }, /Only the user can/],
    [{ action: "patch_instructions", slug: "globex-brand", find: "Base", replace_with: "" }, lane, /Only the user can/],
    [{ action: "write_instructions", slug: "globex-brand", instructions: "y" }, lane, /Only the user can/],
    [{ action: "delete", slug: "globex-brand" }, lane, /Only the user can/],
    [{ action: "append_instructions", slug: "globex-ceo", text: "x" }, lane, /does not change "globex-ceo"/],
    [{ action: "append_instructions", slug: "globex-heartbeat", text: "x" }, lane, /does not change "globex-heartbeat"/],
    [{ action: "append_instructions", slug: "self", text: "x" }, lane, /needs the bot's slug/],
    [{ action: "append_instructions", slug: "other-co-bot", text: "x" }, lane, /no bot "other-co-bot" in this account/],
    [{ action: "append_instructions", slug: "globex-brand", text: "z".repeat(LANE_APPEND_MAX + 1) }, lane, /at most/],
    [{ action: "append_instructions", slug: "globex-brand", text: "key sk-ant-api03-" + "a".repeat(90) }, lane, /secret|key/i],
  ];
  for (const [args, ctx, re] of refused) {
    const res = await r.run(args, ctx);
    assert.equal(res.ok, false, `${JSON.stringify(args).slice(0, 80)} ${JSON.stringify(ctx)} -> ${res.output}`);
    assert.match(res.output, re);
  }
  assert.equal(r.settings.get().main?.instructions ?? undefined, undefined, "the main Daebot is untouched");
  // a user turn still has the full tool
  assert.equal((await r.run({ action: "patch_instructions", slug: "globex-brand", find: "Base rules.", replace_with: "Rules." }, { origin: "user" })).ok, true);
});
