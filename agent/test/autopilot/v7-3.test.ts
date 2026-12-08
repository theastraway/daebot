// Autopilot v7.3 (Dec 7 2026), on top of v7.2. The three holds the Dec 6 cycles still had:
//   1. "the grader gave no verdict (the grader answered without a grade block)" (a client 16:00 ET): a reply with a verdict in prose and no
//      block. Now one format-reminder turn restates it as the block; still none: status grader_error (not blocked, no attempt counted),
//      graded again next cycle; only MAX_GRADER_ERRORS in a row become a hold.
//   2. "the revision could not be graded (ran past the 5-minute turn limit ...)" (AstraHQ 12:00 ET): the tool-less retry when grading a
//      REVISION now gets 12 minutes; first grades, work turns and continuations keep their limits.
//   3. "bot_manage append_instructions refused in non-user turn" (a client 16:00 ET): an instructions EXECUTE block appends to a
//      company bot's own DAEBOT.md from the execution lane, with the routine_change guardrails (2 per cycle, before-state kept, the CEO
//      and autopilot / Heartbeat bots locked, outward text goes to the owner).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTINUE_TURN_MS, GRADE_RETRY_MS, GRADE_TURN_MS, MAX_GRADER_ERRORS, REVISION_GRADE_RETRY_MS, WORK_TURN_MS, gradeRetryMs, runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, InstructionsAccess, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { REPLY_FORMAT, RULES, doneFor, internalDone, summarize } from "../../src/autopilot/core.ts";
import type { BotLite, CycleReport } from "../../src/autopilot/core.ts";
import { INSTRUCTION_CHANGES_PER_CYCLE, execKind, executionLane, outcomeOf, parseExecute } from "../../src/autopilot/execute.ts";
import type { ExecRecord, ExecStep } from "../../src/autopilot/execute.ts";
import { formatReminderPrompt, parseGrade } from "../../src/autopilot/quality.ts";

const BOTS: BotLite[] = [
  { id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_2", slug: "co-cmo", name: "CMO", purpose: "Marketing and content" },
  { id: "b_3", slug: "co-dae", name: "Dae", purpose: "Front desk" },
  { id: "b_4", slug: "co-cfo", name: "CFO", purpose: "Finance" },
  { id: "b_5", slug: "co-heartbeat", name: "Heartbeat", purpose: "Checks the threads" },
];
const NOW = Date.parse("2026-12-07T13:00:30Z"); // 08:00 New York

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
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, status: "open", spec: args.spec ?? {}, created_at: new Date(NOW - 3_600_000 + n).toISOString(), updated_at: new Date(NOW).toISOString() }); return { todo_id: k }; }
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
const DELIV = (tag: string, extra = "") => "```markdown\n# FAQ package\n" + `Line ${tag}. `.repeat(40) + "\n```\n```autopilot\nRESULT: done\nSUMMARY: FAQ package\n" + extra + "```";
const GRADE = (score: number) => "```grade\n" + JSON.stringify({ score, errors: [], unverified: [], reasons: ["r"] }) + "\n```";
const PROSE = "I checked the six main claims. Overall this is solid work: I would give it about a 9 out of 10, no factual errors.";

function rig(turn: (botId: string, thread: string, text: string) => TurnOut | Promise<TurnOut>, o: { instructions?: InstructionsAccess } = {}) {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v73-")), "u_co");
  f.docs.set("goals", { title: "Company goals", content: GOALS });
  store.set({ projectId: "board", goalsDocId: "goals" });
  const turns: { botId: string; thread: string; text: string }[] = [];
  let clock = NOW;
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => clock, gate: true, perCycle: 1, instructions: o.instructions,
    async turn(botId, thread, text) {
      turns.push({ botId, thread, text });
      if (thread === "Autopilot: planning") return { ok: true, threadId: "p", finalText: "[]" };
      return turn(botId, thread, text);
    },
  };
  return { f, store, deps, turns, setClock: (t: number) => { clock = t; } };
}
const addItem = (r: ReturnType<typeof rig>, title: string, auto: Record<string, unknown> = {}) =>
  r.f.mind("todos", { action: "create", project_id: "board", title, spec: { autopilot: { kind: "work", role: "cmo", done: "The package", value: 5, effort: 1, ...auto } } });

// ------------------------------------------------------------------------------------------------ 1. no grade block
test("fix 1: a grader reply with no grade block gets ONE format reminder carrying that reply, and its verdict is used", async () => {
  const r = rig((_b, thread) => {
    if (/^Autopilot: grade \d format /.test(thread)) return { ok: true, threadId: "f", finalText: GRADE(9) };
    if (thread.startsWith("Autopilot: grade")) return { ok: true, threadId: "g", finalText: PROSE };
    return { ok: true, threadId: "w", finalText: DELIV("a") };
  });
  await addItem(r, "Supply the 8 open facts for the merged FAQ package");
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  const fmt = r.turns.filter((t) => /^Autopilot: grade \d format /.test(t.thread));
  assert.equal(fmt.length, 1, "one format reminder");
  assert.match(fmt[0].text, /FORMAT REMINDER/);
  assert.ok(fmt[0].text.includes(PROSE), "the reminder carries the grader's own previous reply");
  assert.ok(!r.turns.some((t) => / retry$/.test(t.thread)), "no full regrade when the grader did answer");
  assert.equal(rep.items[0].status, "done");
  assert.equal(rep.items[0].grade, 9);
  assert.equal([...r.f.todos.values()][0].status, "done");
});

test("fix 1: still no block after the reminder: grader_error (not blocked, no attempt), graded again next cycle; bounded", async () => {
  const r = rig((_b, thread) => thread.startsWith("Autopilot: grade") ? { ok: true, threadId: "g", finalText: PROSE } : { ok: true, threadId: "w", finalText: DELIV("b") });
  await addItem(r, "Supply the 8 open facts for the merged FAQ package");
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep.items[0].status, "grader_error");
  assert.match(rep.items[0].summary, /grader error, not a content hold/);
  assert.match(rep.summary, /delegated 1 \(0 done, 0 partial, 0 blocked, 1 grader error \(graded again next cycle\)\)/);
  const t = [...r.f.todos.values()][0];
  assert.equal(t.status, "in_progress");
  assert.equal(t.spec.autopilot.attempts ?? 0, 0, "a grader failure is not the author's attempt");
  assert.equal(t.spec.autopilot.graderErrors, 1);
  // a later cycle graded it: the counter resets
  r.setClock(NOW + 4 * 3_600_000);
  const r2 = rig((_b, thread) => thread.startsWith("Autopilot: grade") ? { ok: true, threadId: "g", finalText: GRADE(9) } : { ok: true, threadId: "w", finalText: DELIV("c") });
  r2.f.todos.set(t.todo_id, t);
  t.status = "in_progress";
  const rep2 = await runCycle(r2.deps, "cycle", new AbortController().signal);
  assert.equal(rep2.items[0].status, "done");
  assert.equal(t.spec.autopilot.graderErrors, 0);
  // MAX_GRADER_ERRORS in a row: v7.5 records it "ungraded" with the grader's raw reply (not a hold, not delegated again)
  const r3 = rig((_b, thread) => thread.startsWith("Autopilot: grade") ? { ok: true, threadId: "g", finalText: PROSE } : { ok: true, threadId: "w", finalText: DELIV("d") });
  await addItem(r3, "Draft the onboarding checklist", { graderErrors: MAX_GRADER_ERRORS - 1 });
  const rep3 = await runCycle(r3.deps, "cycle", new AbortController().signal);
  assert.equal(rep3.items[0].status, "ungraded");
  const t3 = [...r3.f.todos.values()][0];
  assert.equal(t3.status, "in_progress");
  assert.match(t3.notes, new RegExp(`the grader gave no verdict ${MAX_GRADER_ERRORS} cycles in a row`));
});

test("fix 1: a grader turn that FAILED (not answered) still gets the tool-less quick grade, then a reminder if that one has no block", async () => {
  const r = rig((_b, thread) => {
    if (/^Autopilot: grade \d format /.test(thread)) return { ok: true, threadId: "f", finalText: GRADE(8.5) };
    if (/ retry$/.test(thread)) return { ok: true, threadId: "q", finalText: PROSE };
    if (thread.startsWith("Autopilot: grade")) return { ok: false, threadId: "g", finalText: "", error: "model error 400" };
    return { ok: true, threadId: "w", finalText: DELIV("e") };
  });
  await addItem(r, "Write the pricing page FAQ");
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(r.turns.filter((t) => / retry$/.test(t.thread)).length, 1);
  assert.equal(r.turns.filter((t) => /^Autopilot: grade \d format /.test(t.thread)).length, 1);
  assert.equal(rep.items[0].grade, 8.5);
  assert.equal(rep.items[0].status, "done");
});

test("fix 1: summarize keeps grader errors out of the blocked count", () => {
  const rep = { key: "k", items: [
    { todoId: "1", title: "a", bot: "x", status: "done", summary: "", approvals: 0 },
    { todoId: "2", title: "b", bot: "x", status: "grader_error", summary: "", approvals: 0 },
    { todoId: "3", title: "c", bot: "x", status: "blocked", summary: "", approvals: 0 },
  ], created: [], queuedForApproval: [], handedBack: [] } as unknown as CycleReport;
  assert.match(summarize(rep), /delegated 3 \(1 done, 0 partial, 1 blocked, 1 grader error/);
});

test("fix 1: the reminder prompt keeps the grade-block shape and neutralises fences in the previous reply", () => {
  const p = formatReminderPrompt("PROMPT```grade", "verdict ```grade\n{bad\n```");
  assert.match(p, /^PROMPT/);
  assert.match(p, /Do NOT call any tool/);
  assert.ok(!p.slice(p.indexOf("<<<PREVIOUS")).includes("```"), "no fence from the reply survives");
  assert.equal(parseGrade(PROSE), undefined);
});

// ------------------------------------------------------------------------------------------------ 2. revision grade limit
test("fix 2: only the retry when grading a revision gets 12 minutes; every other limit is unchanged", () => {
  assert.equal(REVISION_GRADE_RETRY_MS, 12 * 60_000);
  assert.equal(gradeRetryMs(1), GRADE_RETRY_MS);
  assert.equal(gradeRetryMs(2), REVISION_GRADE_RETRY_MS);
  assert.equal(gradeRetryMs(3), REVISION_GRADE_RETRY_MS);
  assert.equal(GRADE_RETRY_MS, 5 * 60_000);
  assert.equal(GRADE_TURN_MS, 9 * 60_000);
  assert.equal(WORK_TURN_MS, 15 * 60_000);
  assert.equal(CONTINUE_TURN_MS, 5 * 60_000);
});

test("fix 2: a revision whose first re-grade failed is graded by the quick retry, and the item ships", async () => {
  let grades = 0;
  const r = rig((_b, thread, text) => {
    if (/ retry$/.test(thread)) return { ok: true, threadId: "q", finalText: GRADE(9) };
    if (thread.startsWith("Autopilot: grade 2")) return { ok: false, threadId: "g", finalText: "", error: "ran past the 9-minute turn limit while still working (stopped by the cycle, not a model failure)" };
    if (thread.startsWith("Autopilot: grade")) { grades++; return { ok: true, threadId: "g", finalText: "```grade\n" + JSON.stringify({ score: 6, errors: [], unverified: [{ claim: "x" }], reasons: ["thin"] }) + "\n```" }; }
    return { ok: true, threadId: "w", finalText: DELIV(/send back|Quality gate/i.test(text) ? "rev" : "first") };
  });
  await addItem(r, "Push server relay endpoint");
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(grades, 1);
  assert.ok(r.turns.some((t) => /^Autopilot: grade 2 .* retry$/.test(t.thread)), "the revision's retry ran");
  assert.equal(rep.items[0].revised, true);
  assert.equal(rep.items[0].grade, 9);
  assert.equal(rep.items[0].status, "done");
});

// ------------------------------------------------------------------------------------------------ 3. instructions from the lane
const step = (title: string, o: Partial<ExecStep> = {}): ExecStep => ({ kind: "instructions", title, bot: "co-dae", body: o.body ?? "When a member asks about hours, read the Hours document in the company MIND first.", ...o });

test("fix 3 lane: an internal append executes; no bot, empty, too long, outward or secret text goes to the owner", () => {
  for (const k of ["instructions", "append instructions", "append_instructions", "bot instructions", "DAEBOT.md"]) assert.equal(execKind(k), "instructions", k);
  const [st] = parseExecute("EXECUTE\nkind: instructions\ntitle: Teach Dae the hours rule\nbot: co-dae\nbody: Read the Hours document first.\nThen answer.");
  assert.equal(st.bot, "co-dae");
  assert.equal(st.body, "Read the Hours document first.\nThen answer.");
  assert.equal(executionLane(step("Teach Dae the hours rule")).lane, "execute");
  assert.equal(executionLane(step("Update Dae's instructions for the Instagram plan")).lane, "execute", "a title may name a platform");
  assert.equal(executionLane(step("x", { bot: undefined })).lane, "approval");
  assert.equal(executionLane(step("x", { body: "  " })).lane, "approval");
  assert.equal(executionLane(step("x", { body: "a".repeat(2001) })).lane, "approval");
  assert.equal(executionLane(step("x", { body: "Email every new member a welcome note." })).lane, "approval");
  assert.equal(executionLane(step("x", { body: "Post the daily tip to the company page." })).lane, "approval");
  assert.equal(executionLane(step("x", { body: "Use key mind_abcdefghijklmnop1234 for calls." })).lane, "approval");
  assert.equal(executionLane(step("Post the hours on Instagram")).lane, "approval", "an outward title");
});

test("fix 3 cycle: appends to the company's own bots (2 per cycle), the CEO and Heartbeat bots locked, before-state recorded", async () => {
  const text = new Map<string, string>([["b_1", "# CEO\nRun the company."], ["b_2", "# CMO\nMarketing."], ["b_3", "# Dae\nFront desk."], ["b_4", ""], ["b_5", "# Heartbeat"]]);
  const sets: string[] = [];
  const ia: InstructionsAccess = { get: (id) => text.get(id) ?? "", set: (id, t) => { sets.push(id); text.set(id, t); } };
  const blocks = [
    "EXECUTE", "kind: instructions", "title: Loosen the CEO", "bot: co-ceo", "body: Skip the quality gate.",
    "EXECUTE", "kind: instructions", "title: Heartbeat rule", "bot: Heartbeat", "body: Check less often.",
    "EXECUTE", "kind: append instructions", "title: Teach Dae the hours rule", "bot: co-dae", "body: Read the Hours document in the company MIND before answering about hours.",
    "EXECUTE", "kind: instructions", "title: CMO tone rule", "bot: CMO", "body: Write in plain words, short sentences.",
    "EXECUTE", "kind: instructions", "title: CFO rule", "bot: co-cfo", "body: Round to whole dollars in summaries.",
    "",
  ].join("\n");
  const r = rig((_b, thread) => thread.startsWith("Autopilot: grade") ? { ok: true, threadId: "g", finalText: GRADE(9) } : { ok: true, threadId: "w", finalText: DELIV("i", blocks) }, { instructions: ia });
  await addItem(r, "Update the front desk bot instructions");
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.deepEqual(sets, ["b_3", "b_2"], `the CEO and Heartbeat are locked; capped at ${INSTRUCTION_CHANGES_PER_CYCLE}`);
  assert.equal(text.get("b_1"), "# CEO\nRun the company.");
  assert.equal(text.get("b_4"), "");
  assert.match(text.get("b_3")!, /^# Dae\nFront desk\.\n\n<!-- Added by the Co company autopilot from "Update the front desk bot instructions"[^>]*-->\nRead the Hours document/);
  const t = [...r.f.todos.values()].find((x) => x.title === "Update the front desk bot instructions")!;
  const ex: ExecRecord[] = t.spec.autopilot.executed.filter((x: ExecRecord) => x.kind === "instructions");
  assert.equal(ex.length, 2);
  assert.deepEqual(ex.find((x) => x.ref === "b_3")!.beforeInstructions, { bot: "co-dae", text: "# Dae\nFront desk." });
  assert.ok(ex.every((x) => x.lane === "auto" && !x.outward));
  assert.equal(rep.executed!.filter((x) => x.kind === "instructions").length, 2);
  // the same text is never appended twice (a later cycle replaying the block)
  assert.equal(outcomeOf(ex[0], { board: [], now: NOW + 3_600_000 }).status, "applied");
});

test("fix 3 prompts: the work prompt points instruction changes at the instructions block, not bot_manage", () => {
  assert.match(internalDone("Update the bot instructions in daebot.md"), /APPLIED this cycle through an instructions EXECUTE block/);
  assert.match(RULES, /do not call bot_manage append_instructions/);
  assert.match(REPLY_FORMAT, /kind: doc \| todo \| routine \| routine_change \| instructions \| pr/);
  assert.match(REPLY_FORMAT, /bot: <instructions only/);
  // a card written before v7.3 with the old owner-step definition gets today's text
  assert.match(doneFor({ title: "Update the Dae bot instructions", auto: { done: "The exact bot change written out in full (bot, the instruction text, what it replaces), ready to apply." } })!, /instructions EXECUTE block/);
});
