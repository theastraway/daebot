// Autopilot v6 (Dec 3 2026): unblock delegations and hand-backs.
// - The quality gate's re-grade is anchored to the first grade: it checks that the first findings were fixed, and only new or changed
//   text can add new unverified claims. The bar (8/10, no factual errors, no unverified claims) is unchanged; errors anywhere still fail.
// - A CEO-approved direction's hand-back no longer tries to do the whole job in a 5-minute turn: it files EXECUTE board work.
// - A failed hand-back leaves a comment on its card; an empty "ok" reply is a failed hand-back; when the retry fails too it is given up
//   visibly (owner step: blocked, "manual fix needed"; CEO direction: moved to the board as ordinary work).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyHandback, runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { anchorRegrade, changedLines, gradePrompt, passes } from "../../src/autopilot/quality.ts";
import type { Grade } from "../../src/autopilot/quality.ts";
import type { ExecRecord } from "../../src/autopilot/execute.ts";

// ------------------------------------------------------------------------------------------------ the anchored re-grade (pure)
const BEFORE = ["# Tip library", "The library has 40 tips from the members survey of November 2026.", "Our open rate is 52 percent.", "Each tip is one sentence."].join("\n");
const AFTER = ["# Tip library", "The library has 40 tips from the members survey of November 2026.", "Our open rate is UNKNOWN (no source yet).", "Each tip is one sentence."].join("\n");
const G1: Grade = { score: 7, errors: [], unverified: [{ claim: "Our open rate is 52 percent." }], reasons: ["the open rate has no source"] };

test("changedLines: only the lines the revision added or changed", () => {
  assert.equal(changedLines(BEFORE, AFTER), "Our open rate is UNKNOWN (no source yet).");
  assert.equal(changedLines(BEFORE, BEFORE), "");
});

test("anchorRegrade: an unverified claim in unchanged text the first grade did not flag is not counted; the bar still applies", () => {
  const g2: Grade = { score: 8.5, errors: [], unverified: [{ claim: "The library has 40 tips from the members survey of November 2026" }], reasons: [] };
  const a = anchorRegrade(g2, G1, BEFORE, AFTER);
  assert.equal(a.setAside.length, 1);
  assert.equal(a.grade.unverified.length, 0);
  assert.equal(passes(a.grade), true);
  assert.match(a.grade.reasons.join("\n"), /not counted by the anchored re-grade/);
  // the same re-grade with a score below 8 still fails: the bar is unchanged
  assert.equal(passes(anchorRegrade({ ...g2, score: 7.5 }, G1, BEFORE, AFTER).grade), false);
});

test("anchorRegrade: a first-grade finding still there, a claim in changed text, a paraphrase and every error are kept", () => {
  // the revision did not fix the first finding
  const unfixed = anchorRegrade({ score: 8.5, errors: [], unverified: [{ claim: "Our open rate is 52 percent." }], reasons: [] }, G1, BEFORE, BEFORE);
  assert.equal(unfixed.grade.unverified.length, 1);
  assert.equal(passes(unfixed.grade), false);
  // a claim the revision added
  const added = AFTER + "\nWe sent 1,200 emails last week.";
  assert.equal(anchorRegrade({ score: 9, errors: [], unverified: [{ claim: "We sent 1,200 emails last week." }], reasons: [] }, G1, BEFORE, added).grade.unverified.length, 1);
  // the grader's own wording (no verbatim match): kept, the safe side
  assert.equal(anchorRegrade({ score: 9, errors: [], unverified: [{ claim: "40 tips (no source cited)" }], reasons: [] }, G1, BEFORE, AFTER).grade.unverified.length, 1);
  // a factual error in unchanged text still fails the item
  const err = anchorRegrade({ score: 6, errors: [{ claim: "The library has 40 tips from the members survey of November 2026", correct: "38 tips" }], unverified: [], reasons: [] }, G1, BEFORE, AFTER);
  assert.equal(err.grade.errors.length, 1);
  assert.equal(passes(err.grade), false);
});

test("gradePrompt: the re-grade carries the first findings and the changed lines; the first grade does not", () => {
  const p = gradePrompt({ company: "Co", title: "Tips", body: AFTER, previous: { grade: G1, changed: changedLines(BEFORE, AFTER) } });
  assert.match(p, /RE-GRADE/);
  assert.match(p, /Unverified: "Our open rate is 52 percent\."/);
  assert.match(p, /<<<CHANGED\nOur open rate is UNKNOWN/);
  assert.match(p, /A factual error anywhere in the deliverable is still an error/);
  assert.doesNotMatch(gradePrompt({ company: "Co", title: "Tips", body: AFTER }), /RE-GRADE/);
});

test("emptyHandback: a bare acknowledgement is empty; a real reply or one with EXECUTE steps is not", () => {
  assert.equal(emptyHandback("ok"), true);
  assert.equal(emptyHandback("Noted.\n```autopilot\nRESULT: done\nSUMMARY: ok\n```"), true);
  assert.equal(emptyHandback("```autopilot\nRESULT: done\n```"), true);
  assert.equal(emptyHandback("Final post text is ready below; the send waits on the owner.\n```autopilot\nRESULT: done\nSUMMARY: post prepared\n```"), false);
  assert.equal(emptyHandback("```autopilot\nRESULT: done\nSUMMARY: filed it\nEXECUTE\nkind: todo\ntitle: Draft the calendar\nbody: Week of Dec 7.\n```"), false);
});

// ------------------------------------------------------------------------------------------------ the cycle
const BOTS: BotLite[] = [
  { id: "b_000000000001", slug: "hh-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_000000000002", slug: "hh-cmo", name: "CMO", purpose: "Marketing and brand" },
];
const T0 = Date.parse("2026-12-03T13:00:30Z"); // 08:00 New York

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

const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Goals\n- 500 members by March\n" + "detail ".repeat(40);
const PLAN = JSON.stringify([{ title: "Write the tip library", description: "10 tips", done: "A library doc", role: "cmo", value: 5, effort: 2, priority: "high" }]);
const INTRO = "Intro paragraph about how the team uses the tips every week. ".repeat(8);
const TRAILER = "\n```autopilot\nRESULT: done\nSUMMARY: Wrote the library\n```";
const fence = (g: Grade) => "```grade\n" + JSON.stringify(g) + "\n```";

interface Script { draft1: string; draft2: string; g1: Grade; g2: Grade }
function rig(s?: Script) {
  const m = fakeMind();
  const dir = mkdtempSync(join(tmpdir(), "autopilot-v6-"));
  let clock = T0;
  const prompts: { thread: string; text: string }[] = [];
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store: new AutopilotStore(dir, "u_co"), mind: m.mind, bots: () => BOTS, now: () => clock, gate: !!s,
    async turn(_b, thread, text): Promise<TurnOut> {
      prompts.push({ thread, text });
      if (thread === "Autopilot: company goals") return { ok: true, finalText: GOALS, threadId: "g" };
      if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n" + PLAN + "\n```", threadId: "p" };
      if (s && thread.startsWith("Autopilot: grade 1")) return { ok: true, finalText: fence(s.g1), threadId: "g1" };
      if (s && thread.startsWith("Autopilot: grade 2")) return { ok: true, finalText: fence(s.g2), threadId: "g2" };
      if (s && thread === "Autopilot: Write the tip library") return { ok: true, finalText: (/did not pass the grader/.test(text) ? s.draft2 : s.draft1) + TRAILER, threadId: "w" };
      return { ok: true, finalText: "# Done\n" + "Content. ".repeat(40) + "\n```autopilot\nRESULT: done\nSUMMARY: ok\n```", threadId: "x" };
    },
  };
  return { m, deps, prompts, setClock: (t: number) => { clock = t; } };
}

const D1 = `# Tip library\n${INTRO}\nThe library has 40 tips from the members survey of November 2026.\nOur open rate is 52 percent.`;
const D2 = `# Tip library\n${INTRO}\nThe library has 40 tips from the members survey of November 2026.\nOur open rate is UNKNOWN (no source yet).`;
const item = (r: ReturnType<typeof rig>) => [...r.m.todos.values()].find((t) => t.title === "Write the tip library")!;

test("cycle: a revision that fixes the first findings ships, even when the re-grade lists an old unchanged claim", async () => {
  const r = rig({ draft1: D1, draft2: D2, g1: G1, g2: { score: 8.5, errors: [], unverified: [{ claim: "The library has 40 tips from the members survey of November 2026" }], reasons: [] } });
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  const row = rep.items.find((x) => x.title === "Write the tip library")!;
  assert.equal(row.held, undefined, "not held");
  assert.equal(row.status, "done");
  assert.ok(row.docId, "filed as a deliverable");
  assert.equal(row.regradeSetAside, 1);
  assert.equal(item(r).status, "done");
  assert.equal(item(r).spec.autopilot.grade.passed, true);
  // the second grader saw the first findings and what changed
  const g2 = r.prompts.find((p) => p.thread.startsWith("Autopilot: grade 2"))!;
  assert.match(g2.text, /RE-GRADE/);
  assert.match(g2.text, /Our open rate is 52 percent/);
  assert.match(g2.text, /<<<CHANGED\nOur open rate is UNKNOWN/);
  assert.doesNotMatch(r.prompts.find((p) => p.thread.startsWith("Autopilot: grade 1"))!.text, /RE-GRADE/);
});

test("cycle: the bar is unchanged: an unfixed first finding or a factual error still holds the item (blocked, not error)", async () => {
  const unfixed = rig({ draft1: D1, draft2: D1, g1: G1, g2: { score: 8.5, errors: [], unverified: [{ claim: "Our open rate is 52 percent." }], reasons: [] } });
  const rep = await runCycle(unfixed.deps, "cycle", new AbortController().signal);
  const row = rep.items.find((x) => x.title === "Write the tip library")!;
  assert.match(row.held ?? "", /below the quality bar after one revision: 8\.5\/10, 1 unverified/);
  assert.equal(row.status, "blocked");
  assert.equal(item(unfixed).status, "blocked");
  assert.match(rep.summary ?? "", /^KPI|delegated/);   // a done cycle, not an error
  const wrong = rig({ draft1: D1, draft2: D2, g1: G1, g2: { score: 9, errors: [{ claim: "The library has 40 tips from the members survey of November 2026", correct: "38" }], unverified: [], reasons: [] } });
  const rep2 = await runCycle(wrong.deps, "cycle", new AbortController().signal);
  const row2 = rep2.items.find((x) => x.title === "Write the tip library")!;
  assert.match(row2.held ?? "", /6\/10, 1 factual error/);
});

// ------------------------------------------------------------------------------------------------ hand-backs
/** An approval the CEO decided in policy (as tidyApprovals marks one), waiting for its hand-back. */
function ceoApproval(r: ReturnType<typeof rig>, action = "Approve the content calendar for next week"): string {
  const k = "00000000-0000-4000-9000-000000000001";
  r.m.todos.set(k, { todo_id: k, project_id: r.deps.store.data.projectId, title: `Approval needed: ${action}`, status: "blocked", created_at: new Date(T0).toISOString(), updated_at: new Date(T0).toISOString(),
    spec: { autopilot: { kind: "approval", action, to: "", draft: "", why: "the week's plan", bot: "hh-cmo", decided: "approved", decidedBy: "ceo", decisionWhy: "internal, reversible, $0" } } });
  return k;
}
const CEO_HANDBACK = /^\[Company autopilot\] The CEO approved this as the working direction/;

test("hand-back (CEO direction): the prompt files board work instead of doing the job in the 5-minute turn", async () => {
  const r = rig();
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const id = ceoApproval(r);
  r.setClock(T0 + 4 * 60 * 60_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const p = r.prompts.find((x) => CEO_HANDBACK.test(x.text))!;
  assert.ok(p, "the CEO direction was handed back");
  assert.match(p.text, /Do NOT carry out the work in this turn/);
  assert.match(p.text, /EXECUTE/);
  assert.match(p.text, /at most 2 tool calls/);
  assert.equal(r.m.todos.get(id)!.spec.autopilot.handled, true);
});

test("hand-back: a failure is commented on the card; an owner step whose retry fails too is blocked with 'manual fix needed'", async () => {
  const r = rig();
  const base = r.deps.turn.bind(r.deps);
  let handbacks = 0;
  r.deps.turn = async (b, thread, text, ...rest) => {
    if (/APPROVED this step/.test(text)) { handbacks++; return { ok: false, finalText: "", threadId: "h", error: "ran past the 5-minute turn limit" } as TurnOut; }
    return base(b, thread, text, ...rest);
  };
  await runCycle(r.deps, "cycle", new AbortController().signal);
  // an owner-approved step (the owner marks the approval done)
  const k = "00000000-0000-4000-9000-000000000002";
  r.m.todos.set(k, { todo_id: k, project_id: r.deps.store.data.projectId, title: "Approval needed: Send the welcome email to the waitlist", status: "done", created_at: new Date(T0).toISOString(), updated_at: new Date(T0).toISOString(),
    spec: { autopilot: { kind: "approval", action: "Send the welcome email to the waitlist", to: "the waitlist", draft: "Welcome!", why: "launch", bot: "hh-cmo" } } });
  r.setClock(T0 + 4 * 60 * 60_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(handbacks, 1);
  assert.match(r.m.comments.get(k)!.join("\n"), /Hand-back to CMO failed: ran past the 5-minute turn limit\. .*Will retry next cycle\./);
  assert.equal(r.m.todos.get(k)!.status, "done", "not blocked after the first failure");
  r.setClock(T0 + 8 * 60 * 60_000);
  const rep3 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(handbacks, 2, "retried once");
  assert.equal(rep3.handbackGivenUp, 1);
  assert.match(rep3.summary ?? "", /1 failed hand-back given up/);
  const t = r.m.todos.get(k)!;
  assert.equal(t.status, "blocked");
  assert.match(r.m.comments.get(k)!.join("\n"), /failed 2 times: manual fix needed.*Nothing was sent/);
  const ex: ExecRecord[] = t.spec.autopilot.executed;
  assert.ok(ex.every((x) => x.failed), "never counted as executed");
  r.setClock(T0 + 12 * 60 * 60_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(handbacks, 2, "no third attempt");
});

test("hand-back: a CEO direction whose retry fails too becomes ordinary board work for the bot", async () => {
  const r = rig();
  const base = r.deps.turn.bind(r.deps);
  r.deps.turn = async (b, thread, text, ...rest) => CEO_HANDBACK.test(text) ? { ok: false, finalText: "", threadId: "h", error: "ran past the 5-minute turn limit" } as TurnOut : base(b, thread, text, ...rest);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const id = ceoApproval(r, "Write the content calendar for next week");
  r.setClock(T0 + 4 * 60 * 60_000);
  await runCycle(r.deps, "cycle", new AbortController().signal);
  r.setClock(T0 + 8 * 60 * 60_000);
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep.handbackGivenUp, 1);
  const work = [...r.m.todos.values()].find((t) => t.title === "Write the content calendar for next week" && t.spec.autopilot?.kind === "work");
  assert.ok(work, "the direction is on the board as ordinary work");
  assert.equal(work!.spec.autopilot.role, "hh-cmo");
  assert.equal(work!.spec.autopilot.outward, false);
  assert.match(r.m.comments.get(id)!.join("\n"), /moved to the board as ordinary work for CMO \(to-do /);
  assert.notEqual(r.m.todos.get(id)!.status, "blocked");
});

test("hand-back: a step whose retry already failed before v6 is given up once, with no new turn", async () => {
  const r = rig();
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const action = "Approve the content direction for today Thursday and tomorrow Friday";
  const fail = (at: number, retried: boolean, retry: boolean): ExecRecord => ({ kind: "prepared", title: action, ref: "t", at: new Date(at).toISOString(), cycle: `cycle:x${at}`, lane: "auto", outward: false, failed: true,
    result: `the hand-back turn failed (ran past the 5-minute turn limit); ${retry ? "the retry failed too, it is not retried again" : "the next cycle retries it once"}`, ...(retried ? { retried: true } : {}) });
  const k = "00000000-0000-4000-9000-000000000003";
  r.m.todos.set(k, { todo_id: k, project_id: r.deps.store.data.projectId, title: `Approval needed: ${action}`, status: "done", created_at: new Date(T0).toISOString(), updated_at: new Date(T0).toISOString(),
    spec: { autopilot: { kind: "approval", action, bot: "hh-cmo", decided: "approved", decidedBy: "ceo", handled: true, executed: [fail(T0 + 60_000, true, false), fail(T0 + 3 * 60 * 60_000, false, true)] } } });
  const base = r.deps.turn.bind(r.deps);
  let handbacks = 0;
  r.deps.turn = async (b, thread, text, ...rest) => { if (CEO_HANDBACK.test(text)) handbacks++; return base(b, thread, text, ...rest); };
  r.setClock(T0 + 4 * 60 * 60_000);
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(handbacks, 0, "no new turn for a used-up retry");
  assert.equal(rep.handbackGivenUp, 1);
  assert.ok([...r.m.todos.values()].some((t) => t.title === action && t.spec.autopilot?.kind === "work"), "moved to the board");
  assert.equal(r.m.todos.get(k)!.spec.autopilot.executed.at(-1).givenUp, true);
  r.setClock(T0 + 8 * 60 * 60_000);
  const rep2 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep2.handbackGivenUp ?? 0, 0, "given up once only");
  assert.equal(r.m.comments.get(k)!.filter((c) => /not retried again/.test(c)).length, 1);
});

test("hand-back: an empty 'ok' reply is a failed hand-back (not executed), retried next cycle", async () => {
  const r = rig();
  const base = r.deps.turn.bind(r.deps);
  let n = 0;
  r.deps.turn = async (b, thread, text, ...rest) => {
    if (CEO_HANDBACK.test(text)) { n++; return n === 1 ? { ok: true, finalText: "ok", threadId: "h" } : { ok: true, finalText: "Planned.\n```autopilot\nRESULT: done\nSUMMARY: calendar work filed\nEXECUTE\nkind: todo\ntitle: Draft the calendar for the week of Dec 7\nbody: Seven posts, one per day.\n```", threadId: "h" }; }
    return base(b, thread, text, ...rest);
  };
  await runCycle(r.deps, "cycle", new AbortController().signal);
  const id = ceoApproval(r);
  r.setClock(T0 + 4 * 60 * 60_000);
  const rep2 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep2.handbackFailed, 1);
  const ex: ExecRecord[] = r.m.todos.get(id)!.spec.autopilot.executed;
  assert.equal(ex.length, 1);
  assert.equal(ex[0].failed, true);
  assert.match(ex[0].result ?? "", /the reply was empty \("ok"\)/);
  // next cycle: retried, now it files the board work
  r.setClock(T0 + 8 * 60 * 60_000);
  const rep3 = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(rep3.handbackRetried, 1);
  assert.ok([...r.m.todos.values()].some((t) => t.title === "Draft the calendar for the week of Dec 7"));
  assert.ok(r.m.todos.get(id)!.spec.autopilot.executed.some((x: ExecRecord) => x.kind === "prepared" && !x.failed));
});
