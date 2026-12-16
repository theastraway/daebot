// Dec 16 2026 (to-do 40e0e464): a card moved between the team's work and the owner's queue on every cycle. convertOwnerAsks read
// "Approve X" as the owner's decision; triage read the same title as internal ("company autopilot board", "superseded") and put it back.
// Each move wrapped the text again, until the length cap cut the real draft off. The titles are the real ones from the Dec 16 boards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { OWNER_ASK_WHY, carriedAsk, isOwnerAskItem, toBoardItem } from "../../src/autopilot/core.ts";
import { triage } from "../../src/autopilot/decisions.ts";
import { checkDecision } from "../../src/autopilot/gate.ts";

const CLEANUP = "Approve cleanup Step 2 Dae creates \"Archive 2026-11\" in the main MIND and moves ~500 700 superseded stale docs";
const WHY = "Bot writes to the main MIND are failing; archiving the superseded block is the only reversible path back under quota";
const DRAFT = "I approve the MIND cleanup plan of Nov 29 2026: Dae may create an Archive 2026-11 folder and move the listed documents into it, batch by batch. No deletions.";
const TRAILER = "\n\nDefinition of done: Done by the team itself; no owner approval needed (internal work).\nRole: dae · value 3/5 · effort 2/5\nAdded by the CEO autopilot, cycle cycle:2026-12-15T16.";
const WRAP = `Why: ${OWNER_ASK_WHY}\n\nDraft from the bot:\n`;
const NOW = Date.parse("2026-12-16T13:00:30Z"); // 08:00 New York

function rig() {
  const todos = new Map<string, Record<string, any>>();
  let n = 0, clock = NOW;
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-bounce-")), "u_co");
  store.set({ projectId: "board", goalsDocId: "goals" });
  const mind = async (tool: string, args: Record<string, any>): Promise<unknown> => {
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return a === "list" ? { projects: [{ project_id: "board", title: "Company Autopilot" }] } : { item_id: "board" };
    if (tool === "documents" && a === "list") return { documents: [{ id: "goals", title: "Company goals" }] };
    if (tool === "documents" && a === "get") return { content: "# Company goals\n## Mission\nSell.\n" + "detail ".repeat(60) };
    if (tool === "remember") return { id: `d${++n}` };
    if (tool === "todos") {
      const t = todos.get(String(args.todo_id));
      if (a === "list") return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
      if (a === "create") {
        const k = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
        todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, status: "open", spec: args.spec ?? {}, created_at: new Date(clock).toISOString() });
        return { todo_id: k };
      }
      if (a === "update") { for (const f of ["status", "spec", "notes", "title", "description"]) if (args[f] !== undefined) t![f] = args[f]; return t; }
      if (a === "start") { t!.status = "in_progress"; return t; }
      if (a === "complete") { t!.status = "done"; return t; }
      if (a === "comment") return { ok: true };
      if (a === "thread") return { comments: [] };
    }
    throw new Error(`no route ${tool} ${a}`);
  };
  const threads: string[] = [];
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store, mind, now: () => clock, gate: true, perCycle: 1,
    bots: () => [{ id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs the company" }, { id: "b_2", slug: "dae", name: "Dae", purpose: "Operations" }],
    async turn(_b, thread) { threads.push(thread); return { ok: true, threadId: "t", finalText: thread === "Autopilot: planning" ? "[]" : "ok" }; },
  };
  const cycle = async () => { const r = await runCycle(deps, "cycle", new AbortController().signal); clock += 4 * 3_600_000; return r; };
  return { todos, mind, cycle, threads };
}
const add = (r: ReturnType<typeof rig>, title: string, description: string, auto: Record<string, unknown> = {}) =>
  r.mind("todos", { action: "create", project_id: "board", title, description, spec: { autopilot: { kind: "work", role: "dae", value: 3, effort: 2, attempts: 0, ...auto } } });

test("two cycles: an owner decision moves to the owner once, stays there, and keeps its draft", async () => {
  const r = rig();
  await add(r, CLEANUP, `Why: ${WHY}\n\nDraft from the bot:\n${DRAFT}${TRAILER}`);
  for (let k = 0; k < 2; k++) {
    await r.cycle();
    const cards = [...r.todos.values()].filter((t) => /cleanup Step 2/.test(t.title));
    assert.equal(cards.length, 1, `cycle ${k + 1}: no copy of the card is made`);
    const { status, description, spec: { autopilot: a } } = cards[0];
    assert.equal(status, "blocked");
    assert.equal(a.kind, "approval");
    assert.equal(a.why, WHY);
    assert.equal(a.draft, DRAFT);
    assert.equal(description, `To: Owner\nWhy: ${WHY}\nDraft:\n${DRAFT}`);
    const v = checkDecision({ entry: { title: a.action, theme: "other", recommend: { pick: "decide", why: "" }, score: 1 } as never, to: a.to, draft: a.draft }, "Co");
    assert.deepEqual(v, { ok: true }, "the owner batch accepts it");
  }
});

test("two cycles: an approval sent back to the team is not made an approval again", async () => {
  const r = rig();
  // addressed to the company's own team: triage sends it back whatever the title says
  await add(r, `Approval needed: ${CLEANUP}`, "", { kind: "approval", action: CLEANUP, to: "CTO", why: OWNER_ASK_WHY, draft: `${WRAP}Why: ${WHY}\n\nDraft from the bot:\n${DRAFT}${TRAILER}`, bot: "dae" });
  for (let k = 0; k < 2; k++) {
    const rep = await r.cycle();
    assert.equal(rep.ownerAsksConverted ?? 0, 0, `cycle ${k + 1}`);
    const work = [...r.todos.values()].filter((t) => t.spec.autopilot?.kind === "work" && /cleanup Step 2/.test(t.title));
    assert.equal(work.length, 1, "and the input it misses stays with it, not a second card");
    assert.ok(work[0].spec.autopilot.fromApproval);
    assert.ok(work[0].description.startsWith(`Why: ${WHY}\n\nDraft from the bot:\n${DRAFT}\n\nDefinition of done:`));
  }
});

test("a Fix and re-queue card stays the bot's work", () => {
  const t = "Fix and re-queue: Owner decides: provide the missing input for Connect microsoft account";
  const card = (auto: Record<string, unknown>) => toBoardItem({ todo_id: "x", title: t, status: "open", spec: { autopilot: { kind: "work", ...auto } } })!;
  assert.equal(isOwnerAskItem(card({ fixOf: "a1" })), false);
  assert.equal(isOwnerAskItem(card({})), false, "cards made before fixOf existed");
});

test("carriedAsk drops the loop's own text and nothing else", () => {
  const inner = `Why: ${WHY}\n\nDraft from the bot:\n${DRAFT}`;
  assert.deepEqual(carriedAsk(WRAP.repeat(5) + inner + TRAILER.repeat(5)), { to: "", why: WHY, draft: DRAFT });
  assert.deepEqual(carriedAsk(WRAP.repeat(40).slice(0, 3000) + TRAILER), { to: "", why: "", draft: "" }, "a wrapper cut by the length cap");
  assert.deepEqual(carriedAsk("Pitch draft in doc 2262eb42."), { to: "", why: "", draft: "Pitch draft in doc 2262eb42." });
  assert.equal(carriedAsk("Pick one.\n\nDefinition of done: The plan is chosen.\nRole: ceo · value 3/5 · effort 2/5\nAdded by the CEO autopilot, cycle c.").draft, "Pick one.\n\nDefinition of done: The plan is chosen.");
  assert.deepEqual(carriedAsk(undefined), { to: "", why: "", draft: "" });
});

test("triage agrees with the owner-ask rule; asks about the board itself are closed", () => {
  const kind = (action: string) => triage({ action, to: "" }, { today: "2026-12-16" }).kind;
  assert.equal(kind(CLEANUP), "owner");
  assert.equal(kind("Review and approve this roadmap update for the Company Autopilot board"), "ceo");
  assert.equal(kind("Approve the three decision memos in the Company Autopilot board"), "meta");
  assert.equal(kind("Approve or reject items on the Company Autopilot board. Each \"Approval needed\" to-do has a single action"), "meta");
  assert.equal(kind("Mark the superseded drafts"), "internal", "the team's own work is still internal");
  assert.equal(kind("Owner decides: provide the missing input for Run mind_remember on co-dae: nothing to do"), "internal", "a loop-written ask about internal work");
  assert.equal(kind("Approve the 3 decision memos Entity formation, Brand voice, Pricing"), "owner", "names real decisions");
});
