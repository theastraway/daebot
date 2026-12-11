// Company autopilot, Dec 12 2026: the KPI must-delegate rule and the blocked-input fallback.
// Dec 11 08:00 ET scorecard (MIND to-do 1f555525): on four teams the measure step put the KPI priority card on the board ("already on the
// board") and the cycle delegated other work. Three ways it happened: the card was outscored or its bot was taken by another item; the
// card was still "in progress" with all its attempts spent, so it was kept but never delegated (a second sample company and AstraHQ-like
// boards); and a card its bot had blocked on an input ("missing confirmed community partners") was kept as it was, forever.
// These tests hold the fix: the KPI card is delegated first in the same cycle, spent cards make way for a fresh one, a bot-blocked card is
// reopened, and a bot that answers blocked on an input gets one fallback turn for the no-spend work, with the input filed as an owner ask.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle, withHonesty } from "../../src/autopilot/cycle.ts";
import type { TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { BLOCKED_INPUT_RULE, MAX_ATTEMPTS, RULES, blockedFallbackPrompt, heldRetryLine, kpiCardFor, ownerInputs, selectNext, spentKpiCards } from "../../src/autopilot/core.ts";
import type { AutoSpec, BoardItem, BotLite } from "../../src/autopilot/core.ts";
import { feedHonesty, priorityOf } from "../../src/autopilot/kpi.ts";
import { citesKnownRecord, enforceGate, gapAsCurrent, parseGrade, passes, restatesClaim, statesAbsence } from "../../src/autopilot/quality.ts";
import type { KpiSnapshot } from "../../src/autopilot/kpi.ts";

const H = 60 * 60_000;
const T0 = Date.parse("2026-12-12T13:00:00Z");
const KEY = "kpi:decisions";
const item = (id: string, auto: Partial<AutoSpec>, o: Partial<BoardItem> = {}): BoardItem => ({ id, title: id, status: "open", priority: "medium", createdAt: T0 - 2 * H, auto: { kind: "work", value: 3, effort: 3, attempts: 0, ...auto }, spec: {}, ...o });

// ---------------------------------------------------------------- selection
test("selectNext: the must card is delegated first even when other work outscores it, and its bot is reserved for it", () => {
  const board = [
    item("urgent-1", { role: "ceo", value: 5, effort: 1 }, { priority: "urgent" }),
    item("urgent-2", { role: "coo", value: 5, effort: 1 }, { priority: "urgent" }),
    item("kpi-card", { role: "ceo", value: 5, effort: 2, kpi: KEY }, { priority: "high" }),
  ];
  const botOf = (i: BoardItem) => i.auto.role;
  assert.deepEqual(selectNext(board, 1, botOf).map((i) => i.id), ["urgent-1"], "without the rule the KPI card loses");
  assert.deepEqual(selectNext(board, 1, botOf, ["kpi-card"]).map((i) => i.id), ["kpi-card"]);
  // the CEO is taken by the KPI card, so the CEO's other urgent item waits; the COO's still runs
  assert.deepEqual(selectNext(board, 3, botOf, ["kpi-card"]).map((i) => i.id), ["kpi-card", "urgent-2"]);
  // a must id that is not delegable (spent, an approval, not on the board) changes nothing
  assert.deepEqual(selectNext(board, 1, botOf, ["nope"]).map((i) => i.id), ["urgent-1"]);
});

// ---------------------------------------------------------------- which card
test("kpiCardFor: a card in progress with every attempt spent is not 'kept' (it could never be delegated): a fresh card is planned", () => {
  const spent = item("spent", { kpi: KEY, attempts: MAX_ATTEMPTS, last: "partial: drafted memos" }, { status: "in_progress", createdAt: T0 - 3 * H });
  assert.equal(kpiCardFor([spent], KEY, T0, 20 * H), undefined);
  assert.deepEqual(spentKpiCards([spent, item("other", { kpi: "kpi:grade", attempts: 3 }, { status: "in_progress" })], KEY).map((i) => i.id), ["spent"]);
});

test("kpiCardFor: a card its bot blocked on an input is reopened while it has attempts; out of attempts a fresh card is planned", () => {
  const blocked = item("b", { kpi: KEY, attempts: 2, last: "blocked: Unconfirmed partner lists require verification" }, { status: "blocked" });
  assert.equal(kpiCardFor([blocked], KEY, T0, 20 * H)?.action, "reopen");
  assert.equal(kpiCardFor([{ ...blocked, auto: { ...blocked.auto, attempts: MAX_ATTEMPTS } }], KEY, T0, 20 * H), undefined);
  const line = heldRetryLine(blocked);
  assert.match(line, /Unconfirmed partner lists/);
  assert.match(line, /OWNER INPUT NEEDED/);
  assert.ok(line.length <= 600);
});

test("kpiCardFor: a card worked in the interval (done, or prepared and waiting on the owner's approval) is kept, not repeated", () => {
  const passed = { score: 8, errors: 0, unverified: 0, passed: true, attempt: 1, reasons: [] };
  assert.equal(kpiCardFor([item("d", { kpi: KEY }, { status: "done", createdAt: T0 - 5 * H })], KEY, T0, 20 * H)?.action, "keep");
  assert.equal(kpiCardFor([item("w", { kpi: KEY, attempts: 1, grade: passed }, { status: "blocked", createdAt: T0 - 5 * H })], KEY, T0, 20 * H)?.action, "keep");
  assert.equal(kpiCardFor([item("w", { kpi: KEY, attempts: 1, grade: passed }, { status: "blocked", createdAt: T0 - 30 * H })], KEY, T0, 20 * H), undefined, "after the interval a new move is planned");
});

// ---------------------------------------------------------------- the blocked-input rule
test("the work rules say a missing input is never a stop; OWNER INPUT NEEDED lines are read, deduped and capped", () => {
  assert.ok(RULES.includes(BLOCKED_INPUT_RULE));
  assert.match(BLOCKED_INPUT_RULE, /NEVER a reason to stop/);
  assert.match(BLOCKED_INPUT_RULE, /draft outreach list marked UNCONFIRMED/);
  const text = "Plan...\nOWNER INPUT NEEDED: confirmed community partners, from the owner\n**OWNER INPUT NEEDED:** confirmed community partners, from the owner\nOWNER INPUT NEEDED: none\n- OWNER INPUT NEEDED: the press contact list";
  assert.deepEqual(ownerInputs(text), ["confirmed community partners, from the owner", "the press contact list"]);
  assert.deepEqual(ownerInputs("no such line"), []);
  const p = blockedFallbackPrompt("TASK TEXT", "missing confirmed community partners");
  assert.ok(p.startsWith("TASK TEXT"));
  assert.match(p, /missing confirmed community partners/);
  assert.match(p, /UNCONFIRMED/);
  assert.match(p, /OWNER INPUT NEEDED/);
});

// ---------------------------------------------------------------- Hook & Half's 6/10 (Fix 3)
test("a feed KPI card states the only measured numbers, the window, and forbids invented analytics", () => {
  const v = { key: "feed_visits", label: "New visitors (first landing), last 7 days", value: 11, display: "11", target: "1,000 cumulative", ok: false, behindBy: "989 short", source: "feed" };
  const h = feedHonesty(v as any);
  assert.match(h, /New visitors \(first landing\), last 7 days: 11; target 1,000 cumulative; gap 989 short/);
  assert.match(h, /counts only the last 7 days; no cumulative total is measured/);
  assert.match(h, /never restate the target as a last 7 days target/);
  assert.match(h, /No traffic-source split, device mix, search ranking/);
  assert.match(h, /ESTIMATE: at least 11 \(this week's count; any lift from this move is unmeasured until next week's snapshot\)/);
  assert.match(h, /never name a file or document you did not open/);
  const snap = { at: T0, values: [v] } as unknown as KpiSnapshot;
  assert.equal(priorityOf(snap, [])?.honesty, h, "the priority carries it to the card");
  const plain = feedHonesty({ ...v, target: "≥ 5%" } as any);
  assert.ok(!/cumulative total/.test(plain), "no window note when the target is not cumulative");
});

// ---------------------------------------------------------------- whole cycles
const BOTS: BotLite[] = [{ id: "b_ceo", slug: "co-ceo", name: "CEO", purpose: "Runs it" }, { id: "b_coo", slug: "co-coo", name: "COO", purpose: "Ops" }, { id: "b_cmo", slug: "co-cmo", name: "CMO", purpose: "Marketing" }];

function fake() {
  const todos = new Map<string, Record<string, any>>();
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return { projects: [{ project_id: "board", title: "Company Autopilot" }] };
    if (tool === "documents" && args.action === "list") return { documents: [{ id: "g", title: "Company goals" }] };
    if (tool === "documents") return { id: "g", content: "# Company goals\nconfirmed\n" + "x ".repeat(200) };
    if (tool === "remember") return { id: id() };
    if (tool === "todos") {
      switch (args.action) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: args.status ?? "open", spec: args.spec ?? {}, created_at: new Date(T0 - 3 * H + n * 1000).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "title", "description", "notes"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "complete": t!.status = "done"; return t;
        case "start": t!.status = "in_progress"; return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`no route ${tool} ${args.action}`);
  }
  return { mind, todos };
}

const DELIVERABLE = "```markdown\n# Decision memos\n" + "Memo with options and a recommended pick, source: the board. ".repeat(10) + "\n```\n```autopilot\nRESULT: done\nSUMMARY: three memos\n```";

async function setup(o: { kpiCard?: Record<string, any>; kpiStatus?: string } = {}) {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-must-")), "u_co");
  store.set({ projectId: "board", goalsDocId: "g" });
  const make = async (title: string, autopilot: Record<string, unknown>, status = "open", priority = "medium") => {
    const r = await f.mind("todos", { action: "create", project_id: "board", title, priority, spec: { autopilot } }) as { todo_id: string };
    f.todos.get(r.todo_id)!.status = status;
    return r.todo_id;
  };
  // 7 owner decisions waiting (target 5 or fewer): the "decisions" KPI is behind, so today's priority is the CEO's memo card.
  for (let i = 0; i < 7; i++) await make(`Approval needed: Choose option ${i}`, { kind: "approval", action: `Choose vendor ${i} for the launch`, bot: "co-ceo", key: `k${i}` }, "blocked", "high");
  // Higher-scoring work for the same CEO bot: on Dec 11 this kind of item took the CEO's slot.
  const urgent = await make("Urgent CEO tidy", { kind: "work", role: "ceo", value: 5, effort: 1, attempts: 0 }, "open", "urgent");
  await make("COO checklist", { kind: "work", role: "coo", value: 3, effort: 3, attempts: 0 });
  await make("COO review", { kind: "work", role: "coo", value: 3, effort: 3, attempts: 0 });
  await make("CMO calendar", { kind: "work", role: "cmo", value: 3, effort: 3, attempts: 0 });
  const card = o.kpiCard ? await make("Cut owner decisions waiting from 9 to 5: one-page memos with a recommended pick for the top 3", { kind: "work", role: "ceo", value: 5, effort: 2, kpi: KEY, ...o.kpiCard }, o.kpiStatus ?? "open", "high") : undefined;
  return { f, store, urgent, card };
}

async function cycle(s: Awaited<ReturnType<typeof setup>>, turn: (botId: string, text: string) => TurnOut) {
  const turns: { botId: string; text: string }[] = [];
  const r = await runCycle({
    company: "Co", tz: "America/New_York", store: s.store, mind: s.f.mind, bots: () => BOTS, now: () => T0, perCycle: 1, kpi: true,
    turn: async (botId, _thread, text) => { turns.push({ botId, text }); return turn(botId, text); },
  }, "cycle", new AbortController().signal);
  return { r, turns };
}

const workTurns = (turns: { botId: string; text: string }[]) => turns.filter((t) => t.text.includes("You were handed this item"));

test("cycle: the KPI card is delegated in the same cycle although an urgent item for the same bot outscores it", async () => {
  const s = await setup({ kpiCard: { attempts: 0 } });
  const { r, turns } = await cycle(s, (_b, text) => ({ ok: true, finalText: text.includes("You were handed this item") ? DELIVERABLE : "[]", threadId: "t" }));
  assert.match(r.kpiPriority ?? "", /Owner decisions waiting is behind/);
  assert.equal(r.kpiCard, s.card);
  assert.equal(r.kpiDelegated, true);
  const w = workTurns(turns);
  assert.equal(w.length, 1, "perCycle 1: one delegation, and it is the KPI card");
  assert.match(w[0].text, /Item: Cut owner decisions waiting/);
  assert.equal(r.items[0].todoId, s.card);
  assert.notEqual(s.f.todos.get(s.urgent)!.status, "in_progress", "the urgent item waits for a later cycle");
});

test("cycle: a KPI card stuck in progress with every attempt spent is replaced by a fresh card, and the fresh card is delegated", async () => {
  const s = await setup({ kpiCard: { attempts: MAX_ATTEMPTS, last: "partial: drafted memos" }, kpiStatus: "in_progress" });
  const { r, turns } = await cycle(s, (_b, text) => ({ ok: true, finalText: text.includes("You were handed this item") ? DELIVERABLE : "[]", threadId: "t" }));
  const fresh = [...s.f.todos.values()].filter((t) => t.spec?.autopilot?.kpi === KEY && t.todo_id !== s.card);
  assert.equal(fresh.length, 1, "one fresh KPI card");
  assert.equal(s.f.todos.get(s.card!)!.status, "blocked", "the spent card is closed");
  assert.match(s.f.todos.get(s.card!)!.notes ?? "", /replaced by a fresh card/);
  assert.equal(r.kpiCard, fresh[0].todo_id);
  assert.equal(r.kpiDelegated, true);
  assert.match(workTurns(turns)[0].text, /Item: Cut owner decisions waiting/);
});

test("cycle: a card its bot blocked on an input is reopened; the bot answers blocked again, the fallback turn does the work and the input becomes an owner ask", async () => {
  const s = await setup({ kpiCard: { attempts: 1, last: "blocked: missing confirmed community partners" }, kpiStatus: "blocked" });
  const FALLBACK = "```markdown\n# Partner outreach list (UNCONFIRMED)\n" + "Candidate partner and why it fits, no contact made, UNCONFIRMED. ".repeat(10) + "\n```\nOWNER INPUT NEEDED: confirmed community partners, from the owner\n```autopilot\nRESULT: partial\nSUMMARY: draft list, partners unconfirmed\n```";
  const { r, turns } = await cycle(s, (_b, text) => {
    if (text.includes("You answered RESULT: blocked")) return { ok: true, finalText: FALLBACK, threadId: "t" };
    if (text.includes("You were handed this item")) return { ok: true, finalText: "Cannot proceed.\n```autopilot\nRESULT: blocked\nSUMMARY: missing confirmed community partners\n```", threadId: "t" };
    return { ok: true, finalText: "[]", threadId: "t" };
  });
  assert.equal(r.kpiDelegated, true);
  const w = workTurns(turns);
  assert.match(w[0].text, /blocked last time: missing confirmed community partners/, "the reopened card carries the reason and the rule");
  assert.ok(turns.some((t) => t.text.includes("You answered RESULT: blocked")), "one fallback turn ran");
  const row = r.items.find((i) => i.todoId === s.card)!;
  assert.equal(row.status, "partial");
  assert.equal(row.fallback, true);
  assert.equal(row.ownerInputs, 1);
  const asks = [...s.f.todos.values()].filter((t) => String(t.title).startsWith("Approval needed") && /confirmed community partners/.test(String(t.title) + String(t.spec?.autopilot?.action ?? "")));
  assert.equal(asks.length, 1, "exactly one owner ask for the input (the blocked reason and the OWNER INPUT line are the same input)");
  assert.notEqual(s.f.todos.get(s.card!)!.status, "blocked", "the card is not blocked: it produced the no-spend work");
});

test("the reopened held card's retry line says to delete flagged claims, not to write about them", () => {
  // Hook & Half, forced cycle Dec 11 17:25 ET: the revision wrote "the 15% claim is unverified" and the grader counted it as an error.
  const held = { score: 7.5, errors: 0, unverified: 1, passed: false, attempt: 2, reasons: ["unverified: Improved mobile UX expected to boost engagement by 15%"] };
  const line = heldRetryLine(item("h", { kpi: "kpi:feed_visits", attempts: 1, grade: held }, { status: "blocked" }));
  assert.match(line, /delete the claim/);
  assert.match(line, /Do not write about a finding/);
  assert.match(line, /label any forecast ESTIMATE/);
  assert.ok(line.length <= 600);
});

test("withHonesty: a card without the brief gets it; an older brief is swapped for today's numbers; the same brief is left alone", () => {
  const v = { key: "feed_visits", label: "Viewer visits, last 7 days", value: 8, display: "8", target: "1,000 cumulative", ok: false, behindBy: "992 short", source: "feed" };
  const h = feedHonesty(v as any);
  const old = "KPI: viewer visits behind\n\nUse only the company's own records.\n\nDefinition of done: a plan";
  const once = withHonesty(old, h)!;
  assert.ok(once.includes(h));
  assert.equal(withHonesty(once, h), undefined, "nothing to change");
  const h2 = feedHonesty({ ...v, value: 9, display: "9", behindBy: "991 short" } as any);
  const swapped = withHonesty(`KPI: x\n\n${h}\n\nDefinition of done: a plan`, h2)!;
  assert.ok(swapped.includes(h2) && !swapped.includes(h), "today's numbers replace yesterday's");
  assert.match(swapped, /Definition of done: a plan$/);
  assert.equal(withHonesty(old, undefined), undefined);
  assert.match(h, /Add no conversion rate, multiplier or lift percentage/);
});

test("a grade block no JSON repair can read still yields its failing score and the claims it names; a passing score is never read that way", () => {
  // Hook & Half, forced cycle Dec 11 17:34 ET, the grader's raw reply (reasons broken into two arrays)
  const raw = '```grade\n{"score": 6.0, "errors": [], "unverified": [{"claim": "5-10% increase if implemented. Basis: historical page optimization results"}, {"claim": "Estimate: 15 new visitors assuming unverified 15% improvement"}], "reasons": ["Estimate claims 15 new visitors without clear evidence"], ["Estimate assumes unverified 15% improvement"]}]\n```';
  const g = parseGrade(raw)!;
  assert.ok(g, "a verdict is read");
  assert.equal(g.score, 6);
  assert.equal(passes(g), false);
  assert.ok(g.reasons.some((r) => /historical page optimization results/.test(r)), "the named claims reach the author");
  const pass = raw.replace('"score": 6.0', '"score": 9.0');
  assert.equal(parseGrade(pass), undefined, "a passing score with unreadable counts is still no verdict");
});

test("a grader 'error' whose correction restates the claim (plus a source) is dropped; a real correction stays", () => {
  // Hook & Half, forced cycle Dec 11 17:44 ET
  const same = { claim: "1,000 cumulative (gap: 989 short)", correct: "1,000 cumulative (gap: 989 short) (MIND✓ #c44d8d5b-de83) (MIND document c44d8d5b-de83-4fd4-9cc8-f4416ace91db)" };
  const real = { claim: "Current Visits: 998", correct: "the snapshot read 2; 998 is the gap" };
  assert.equal(restatesClaim(same), true);
  assert.equal(restatesClaim(real), false);
  assert.equal(restatesClaim({ claim: "x", correct: "x" }), false, "too short to judge");
  const g = enforceGate({ score: 6, rawScore: 8.5, errors: [same], unverified: [], reasons: [] }, { body: "plan" });
  assert.equal(g.errors.length, 0);
  assert.equal(g.score, 8.5, "the cap came only from the dropped error");
  assert.equal(passes(g), true);
  const g2 = enforceGate({ score: 6, rawScore: 8.5, errors: [same, real], unverified: [], reasons: [] }, { body: "plan" });
  assert.equal(g2.errors.length, 1);
  assert.equal(passes(g2), false);
});

// ---------------------------------------------------------------- Hook & Half Dec 11 17:00 ET forced cycle (held draft c9105baf)
test("gate: 'current gap: 989 short' is not the gap read as the current figure; the real inversion is still caught", () => {
  const m = { value: 11, target: 1000, label: "in the last 7 days" };
  const ok = "**Objective**: Grow 11 new visitors (first landing) in the last 7 days toward the goal of 1,000 cumulative visitors (current gap: 989 short).";
  assert.deepEqual(gapAsCurrent(ok, m), []);
  assert.deepEqual(gapAsCurrent("Currently 989 short of the goal.", m), []);
  assert.equal(gapAsCurrent("Current visits: 989 ... 11 visits needed to close", m).length, 1);
  assert.equal(gapAsCurrent("Measured: 989 new visitors this week", m).length, 1);
});

test("gate: an 'unverified' finding that only cites a record the company MIND holds, or only says data does not exist, is dropped", () => {
  const snap = "42307fa5-8bde-4c9c-bc70-5cf478fb1a09";
  const cite = { claim: `the AUTOPilot itself filed [MIND doc ${snap}] when it is named by its MIND document` };
  const absent = { claim: "no traffic-source data (search, referrals, social, etc.) or content performance metrics exist in records to diagnose the gap" };
  const real = { claim: `a 15x lift in visits per doc ${snap}` };
  assert.equal(citesKnownRecord(cite.claim, [snap]), true);
  assert.equal(citesKnownRecord(real.claim, [snap]), false, "a figure riding on a real citation is still a claim");
  assert.equal(citesKnownRecord(cite.claim, []), false);
  assert.equal(statesAbsence(absent.claim), true);
  assert.equal(statesAbsence("Pinterest drives 40% of traffic"), false);
  const body = "**Objective**: Grow 11 new visitors in the last 7 days toward the goal of 1,000 cumulative (current gap: 989 short).";
  const g = enforceGate({ score: 8, errors: [], unverified: [cite, absent], reasons: [] }, { body, citations: { found: [snap], missing: [], filed: [] }, measured: { value: 11, target: 1000 } });
  assert.equal(g.errors.length, 0);
  assert.equal(g.unverified.length, 0);
  assert.equal(passes(g), true);
  const g2 = enforceGate({ score: 8, errors: [], unverified: [cite, real], reasons: [] }, { body, citations: { found: [snap], missing: [], filed: [] } });
  assert.deepEqual(g2.unverified, [real]);
  assert.equal(passes(g2), false);
});
