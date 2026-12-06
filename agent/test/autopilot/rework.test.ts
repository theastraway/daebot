// Autopilot v3.1: the "rework the lowest-graded deliverable" item and the cut-off drafts. The Nov 30 20:00 ET cycles held every rework
// item (AstraHQ 4/10, EarthMind 4/10, UmbrellaEdge 5/10, MIND 6/10, ACsquared over the turn limit): the CEO got only the item's title,
// the deliverable parser stopped at the first inner code fence, and the grader counted its own 14,000-character cut against the author.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BoardItem, BotLite } from "../../src/autopilot/core.ts";
import { RULES, cutOff, cycleLog, doneFor, fencedDraft, internalDone, parseResult, reworkTarget, stitch } from "../../src/autopilot/core.ts";
import { BODY_MAX, gradePrompt } from "../../src/autopilot/quality.ts";

const BOTS: BotLite[] = [
  { id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_2", slug: "co-brand", name: "Brand", purpose: "Brand and logo" },
];
const NOW = Date.parse("2026-12-01T13:00:30Z"); // 8:00 New York

function fake() {
  const todos = new Map<string, Record<string, any>>();
  const comments = new Map<string, string[]>();
  const docs = new Map<string, { title: string; content: string; tags: string[] }>();
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return a === "list" ? { projects: [{ project_id: "board", title: "Company Autopilot" }] } : { item_id: "board" };
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, v]) => ({ id: k, title: v.title })) };
    if (tool === "documents" && a === "get") { const d = docs.get(String(args.doc_id)); if (!d) throw new Error("404"); return { content: d.content }; }
    if (tool === "remember") { const k = id(); if (args.type === "document") docs.set(k, { title: String(args.title), content: String(args.content), tags: args.tags ?? [] }); return { id: k }; }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      switch (a) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: args.status ?? "open", spec: args.spec ?? {}, created_at: new Date(NOW - 3_600_000 + n).toISOString(), updated_at: new Date(NOW - 12 * 3_600_000).toISOString() }); return { todo_id: k }; }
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

const GOALS = "# Company goals\nStatus: confirmed.\n## Mission\nSell.\n" + "detail ".repeat(60);
const SVG = "```svg\n<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\"><path d=\"M8 8h48v48H8z\"/></svg>\n```";
const LOGO = (tag: string) => "```markdown\n# Logo set\n" + `Mark geometry ${tag}, source: MIND doc brand-sheet. `.repeat(12) + "\n\n## 1. Mark\n" + SVG + "\n\n## 2. Favicon\n" + SVG + "\n\nAll sizes listed.\n```\n```autopilot\nRESULT: done\nSUMMARY: logo set with SVG source\n```";
const PASS = '```grade\n{"score": 8.6, "errors": [], "unverified": [], "reasons": []}\n```';

function rig(store: AutopilotStore, f: ReturnType<typeof fake>, turn: (botId: string, thread: string, text: string) => TurnOut | Promise<TurnOut>) {
  const turns: { botId: string; thread: string; text: string }[] = [];
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => NOW, gate: true, perCycle: 1,
    async turn(botId, thread, text) { turns.push({ botId, thread, text }); return turn(botId, thread, text); },
  };
  return { deps, turns };
}

async function seed(f: ReturnType<typeof fake>, store: AutopilotStore, o: { reworks?: number; target?: boolean } = {}) {
  f.docs.set("goals", { title: "Company goals", content: GOALS, tags: [] });
  store.set({ projectId: "board", goalsDocId: "goals" });
  if (o.target !== false) {
    await f.mind("todos", { action: "create", project_id: "board", title: "P2 Logo, mark, favicon, app icons all sizes", status: "blocked", spec: { autopilot: {
      kind: "work", role: "brand", bot: "co-brand", done: "The logo set as SVG source", value: 3, effort: 2, attempts: 1, last: "blocked: held by the quality gate",
      ...(o.reworks ? { reworks: o.reworks } : {}),
      grade: { score: 4, errors: 1, unverified: 0, reasons: ["error: \"complete SVG source code\" -> no SVG markup present", "section 3.1 cuts off mid-sentence"], attempt: 2, passed: false } } } });
    f.docs.set("held", { title: "Held draft P2 Logo, mark, favicon, app icons all sizes", content: "# Held draft: P2 Logo\n\nNOT SHIPPED. Co - written by Brand.\n\nGrade 4/10.\n\n---\n\n# Logo set\nThe mark is a square with a notch (HELD-DRAFT-MARKER).", tags: ["held-draft"] });
  }
  await f.mind("todos", { action: "create", project_id: "board", title: "Lift deliverable quality to 8 10: rework the lowest-graded deliverable this week avg 7.5 10 over 6 graded", spec: { autopilot: {
    kind: "work", role: "ceo", done: "The lowest-graded deliverable rewritten to pass the 8/10 quality gate, with every number sourced.", value: 5, effort: 2, attempts: 0, kpi: "kpi:grade" } } });
}
const card = (f: ReturnType<typeof fake>, prefix: string) => [...f.todos.values()].find((t) => String(t.title).startsWith(prefix))!;

// ------------------------------------------------------------------------------------------------ pure parts
test("the deliverable keeps its own code blocks: an inner ```svg fence no longer ends the draft", () => {
  const body = fencedDraft(LOGO("a"))!;
  assert.match(body, /<svg xmlns/);
  assert.match(body, /## 2\. Favicon/);
  assert.match(body, /All sizes listed\./);
  assert.match(parseResult(LOGO("a")).body, /All sizes listed\./);
  // An unclosed draft runs to the trailer, never past it.
  assert.equal(fencedDraft("```markdown\n# A\ntext\n```autopilot\nRESULT: done\n```"), "# A\ntext");
});

test("v3.5 -> v7: a routine item's definition of done is the change APPLIED through routine_change; other internal work is unchanged", () => {
  assert.match(internalDone("Narrow the \"Keyword report\" routine prompt so one run fits 10 minutes"), /APPLIED this cycle through a routine_change EXECUTE block/);
  assert.match(internalDone("Tag and consolidate loose MIND items"), /^Done by the team itself/);
  // a card filed before v3.5 (generic text) or before v7 (owner-applied spec) gets today's routine wording; a specific definition is kept
  assert.match(doneFor({ title: "Reset support triage routine until inbox is connected", auto: { done: "Done by the team itself; no owner approval needed (internal work)." } })!, /routine_change/);
  assert.match(doneFor({ title: "Reset support triage routine", auto: { done: "The exact routine or bot change written out in full (bot, routine name and id, new prompt, schedule, what it replaces), ready to apply. Applying it is one owner step: bots cannot change routines on an autopilot turn." } })!, /routine_change/);
  assert.equal(doneFor({ title: "Split routine X", auto: { done: "Two routines, each under 10 minutes." } }), "Two routines, each under 10 minutes.");
  assert.match(RULES, /kind routine_change changes an EXISTING routine/);
});

test("v3.5: an unlabeled inner block (a replacement prompt in bare ``` fences) stays inside the draft; the last bare fence closes it", () => {
  const reply = [
    "Done.", "```markdown", "# Narrow the Keyword report routine", "Replace the routine's prompt with this text:", "```",
    "Pull 5 keywords from MIND and write one line each.", "```", "## Acceptance", "One run fits 10 minutes.", "```",
    "```autopilot", "RESULT: done", "SUMMARY: narrowed", "```",
  ].join("\n");
  const body = fencedDraft(reply)!;
  assert.match(body, /Pull 5 keywords from MIND/);
  assert.match(body, /## Acceptance\nOne run fits 10 minutes\.$/);
  assert.match(parseResult(reply).body, /Pull 5 keywords/);
  // a labeled inner block and a normal close still behave as before; nothing after the close leaks in
  assert.equal(fencedDraft("```markdown\n# A\n```json\n{}\n```\nend\n```\nafter\n```autopilot\nRESULT: done\n```"), "# A\n```json\n{}\n```\nend");
});

test("cutOff spots a reply the output limit stopped; stitch merges the continuation's repeated words", () => {
  const partial = "Here it is.\n```markdown\n# Design system\n## 9. Nav\n| token | use |\n| nav str";
  assert.equal(cutOff(partial), true);
  assert.equal(cutOff(LOGO("a")), false);
  assert.equal(cutOff("```markdown\n# A\n" + SVG), true, "a closed inner block does not close the draft");
  const whole = stitch(partial, "| token | use |\n| nav strip | top bar |\n```\n```autopilot\nRESULT: done\nSUMMARY: x\n```");
  assert.match(whole, /\| nav strip \| top bar \|/);
  assert.equal(whole.match(/\| token \| use \|/g)?.length, 1);
  assert.equal(cutOff(whole), false);
});

test("v3.3: an unfenced draft that stops with no trailer is cut; a short reply or one with a RESULT line is not", () => {
  const unfenced = "# Defect tagging convention\n\n" + "A rule with its source. ".repeat(20) + "\n\n**The example to-do, convention applied:**";
  assert.equal(cutOff(unfenced), true);
  assert.equal(cutOff(unfenced + "\n\nRESULT: partial\nSUMMARY: example left for the next turn"), false);
  assert.equal(cutOff("Blocked: no access to the portal."), false);
  const whole = stitch(unfenced, "convention applied:**\n\n- title: [defect] x\n\n```autopilot\nRESULT: done\nSUMMARY: s\n```");
  assert.equal(whole.match(/convention applied:\*\*/g)?.length, 1);
  assert.equal(cutOff(whole), false);
});

test("the grader reads a 15,000-character deliverable whole, and a cut past the cap is the gate's, not the author's", () => {
  const long = "x".repeat(15_000);
  assert.ok(!/GRADER NOTE/.test(gradePrompt({ company: "Co", title: "t", body: long })));
  assert.match(gradePrompt({ company: "Co", title: "t", body: "y".repeat(BODY_MAX + 10) }), /Do not count this cut as "cut off"/);
});

test("reworkTarget: the lowest failing grade of the week, never a rework item, an owner-blocked one or one being worked", () => {
  const it = (id: string, score: number, extra: Partial<BoardItem["auto"]> = {}, age = 0): BoardItem => ({ id, title: id, status: "blocked", updatedAt: NOW - age, auto: { kind: "work", grade: { score, errors: 0, unverified: 0, reasons: [], attempt: 1, passed: score >= 8 }, ...extra }, spec: {} });
  const self: BoardItem = { id: "self", title: "rework", status: "open", auto: { kind: "work", kpi: "kpi:grade" }, spec: {} };
  const board = [self, it("a", 6), it("b", 4), it("c", 3, { reworkBlocked: "needs a Stripe key" }), it("d", 2, {}, 9 * 86_400_000), it("e", 9), it("f", 1, { kpi: "kpi:grade" })];
  assert.equal(reworkTarget(board, self, NOW)?.id, "b");
  assert.equal(reworkTarget(board, self, NOW, new Set(["b"]))?.id, "a");
  assert.equal(reworkTarget([self, it("e", 9)], self, NOW), undefined);
});

// ------------------------------------------------------------------------------------------------ the cycle
test("rework: the author gets the held draft and every finding, the result is graded as that deliverable, and only it carries the grade", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-rw-")), "u_co"); await seed(f, store);
  const { deps, turns } = rig(store, f, (_b, thread) => thread.startsWith("Autopilot: grade") ? { ok: true, threadId: "g", finalText: PASS } : { ok: true, threadId: "w", finalText: LOGO("b") });
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  const work = turns.find((t) => !t.thread.startsWith("Autopilot: grade") && t.thread !== "Autopilot: planning")!;
  assert.equal(work.botId, "b_2", "the bot that wrote it reworks it, not the CEO");
  assert.match(work.text, /Item: P2 Logo, mark, favicon/);
  assert.match(work.text, /HELD-DRAFT-MARKER/, "the held draft is in the prompt");
  assert.match(work.text, /no SVG markup present/, "the grader's findings are in the prompt");
  assert.match(work.text, /NEEDS OWNER/);
  const grader = turns.find((t) => t.thread.startsWith("Autopilot: grade"))!;
  assert.match(grader.text, /Item: P2 Logo, mark, favicon/, "graded against the deliverable's own definition of done");
  assert.match(grader.text, /<svg xmlns/, "the SVG source reaches the grader");
  const target = card(f, "P2 Logo"); const meta = card(f, "Lift deliverable quality");
  assert.equal(target.status, "done");
  assert.equal(target.spec.autopilot.grade.score, 8.6);
  assert.equal(target.spec.autopilot.reworks, 1);
  assert.equal(meta.status, "done");
  assert.equal(meta.spec.autopilot.grade, undefined, "the rework item is not a second graded deliverable");
  assert.equal(meta.spec.autopilot.reworkOf, target.todo_id);
  const row = rep.items[0];
  assert.equal(row.rework, "P2 Logo, mark, favicon, app icons all sizes");
  assert.equal(row.grade, 8.6);
  assert.match(cycleLog("Co", rep), /Rework of "P2 Logo, mark, favicon, app icons all sizes" -> co-brand: DONE \(grade 8\.6\/10/);
  assert.match(cycleLog("Co", rep), /not a deliverable of its own/);
  assert.ok([...f.docs.values()].some((d) => d.tags.includes("deliverable") && /<svg xmlns/.test(d.content)));
});

test("rework that needs the owner is blocked with the reason: no grade, nothing shipped, never picked again", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-rw-")), "u_co"); await seed(f, store);
  const { deps, turns } = rig(store, f, () => ({ ok: true, threadId: "w", finalText: "```autopilot\nRESULT: blocked\nSUMMARY: NEEDS OWNER: the approved brand colors and the final wordmark\n```" }));
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  assert.ok(!turns.some((t) => t.thread.startsWith("Autopilot: grade")), "nothing to grade");
  const target = card(f, "P2 Logo"); const meta = card(f, "Lift deliverable quality");
  assert.equal(target.status, "blocked");
  assert.match(target.spec.autopilot.reworkBlocked, /approved brand colors/);
  assert.equal(target.spec.autopilot.grade.score, 4, "the old grade stays; no new grade is invented");
  assert.equal(meta.status, "blocked");
  assert.equal(rep.items[0].grade, undefined);
  assert.ok(![...f.docs.values()].some((d) => d.tags.includes("deliverable")));
});

test("a deliverable already reworked once is not reworked again blind: blocked for the owner with what it still needs", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-rw-")), "u_co"); await seed(f, store, { reworks: 1 });
  const { deps, turns } = rig(store, f, () => ({ ok: true, threadId: "w", finalText: LOGO("c") }));
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  assert.equal(turns.filter((t) => t.thread !== "Autopilot: planning").length, 0, "no work turn, no grade turn");
  const target = card(f, "P2 Logo");
  assert.equal(target.status, "blocked");
  assert.match(target.spec.autopilot.reworkBlocked, /reworked once already and still 4\/10/);
  assert.equal(card(f, "Lift deliverable quality").status, "blocked");
  assert.match(rep.items[0].summary, /Not reworked again/);
});

test("nothing below the bar: the rework item closes without a turn and without a grade", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-rw-")), "u_co"); await seed(f, store, { target: false });
  const { deps, turns } = rig(store, f, () => ({ ok: true, threadId: "w", finalText: LOGO("d") }));
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  assert.equal(turns.filter((t) => t.thread !== "Autopilot: planning").length, 0);
  assert.equal(card(f, "Lift deliverable quality").status, "done");
  assert.match(rep.items[0].summary, /Nothing to rework/);
});

test("a draft the output limit cut off gets a continuation turn, and the grader sees the whole stitched deliverable", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-rw-")), "u_co");
  f.docs.set("goals", { title: "Company goals", content: GOALS, tags: [] }); store.set({ projectId: "board", goalsDocId: "goals" });
  await f.mind("todos", { action: "create", project_id: "board", title: "Write the design system", spec: { autopilot: { kind: "work", role: "brand", done: "A design system", value: 5, effort: 1 } } });
  const first = "```markdown\n# Design system\n" + "Token row, source: MIND doc tokens. ".repeat(20) + "\n## 9. Nav\n| token | use |\n| nav str";
  const rest = "| token | use |\n| nav strip | top bar |\n\nEnd of section 9.\n```\n```autopilot\nRESULT: done\nSUMMARY: design system\n```";
  let workTurns = 0;
  const { deps, turns } = rig(store, f, (_b, thread) => thread.startsWith("Autopilot: grade") ? { ok: true, threadId: "g", finalText: PASS } : thread === "Autopilot: planning" ? { ok: true, threadId: "p", finalText: "```json\n[]\n```" } : { ok: true, threadId: "w", finalText: ++workTurns === 1 ? first : rest });
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  assert.equal(workTurns, 2);
  assert.ok(turns.some((t) => /cut off by the model.s output limit/.test(t.text)), "the continuation asks for the rest");
  const grader = turns.find((t) => t.thread.startsWith("Autopilot: grade"))!;
  assert.match(grader.text, /End of section 9\./);
  assert.equal(rep.items[0].status, "done");
});

test("a rework that passes the gate as PARTIAL (an owner step is left) closes the rework card as done; the deliverable stays in progress", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-rw-")), "u_co"); await seed(f, store);
  const partial = LOGO("p").replace("RESULT: done", "RESULT: partial").replace("SUMMARY: logo set with SVG source", "SUMMARY: SVG source done; PNG rasters are an owner step");
  const { deps } = rig(store, f, (_b, thread) => thread.startsWith("Autopilot: grade") ? { ok: true, threadId: "g", finalText: PASS } : { ok: true, threadId: "w", finalText: partial });
  await runCycle(deps, "cycle", new AbortController().signal);
  const target = card(f, "P2 Logo"); const meta = card(f, "Lift deliverable quality");
  assert.equal(target.spec.autopilot.grade.score, 8.6);
  assert.equal(target.status, "in_progress");
  assert.equal(meta.status, "done");
  assert.match(f.comments.get(meta.todo_id)!.at(-1)!, /now 8\.6\/10, filed as MIND document .*stays in progress for what is left: SVG source done/);
});
