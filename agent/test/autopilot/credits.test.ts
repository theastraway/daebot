// A company MIND out of credits (Dec 3 2026: MINDforScience at -0.3 of 350, HTTP 402 usage_limit_reached): the cycle pauses cleanly
// ("blocked", then "skipped") instead of running dead delegations that burn attempts and push real board items to blocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isCreditError, runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore, CREDIT_BLOCK_WINDOW_MS } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";

const BOTS: BotLite[] = [
  { id: "b_000000000001", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_000000000002", slug: "co-cmo", name: "CMO", purpose: "Marketing and brand" },
  { id: "b_000000000003", slug: "co-cfo", name: "CFO", purpose: "Finance and pricing" },
];
const T0 = Date.parse("2026-12-03T13:00:30Z"); // 08:00 New York
const HOUR = 60 * 60_000;
const PLAN = JSON.stringify([
  { title: "Draft the pricing comparison", description: "Compare 5 competitors", done: "A table in MIND", role: "cfo", value: 5, effort: 2, priority: "high" },
  { title: "Write the content calendar", description: "30 days", done: "Calendar doc", role: "cmo", value: 4, effort: 2 },
  { title: "Draft the cash flow forecast", description: "12 weeks", done: "A forecast doc", role: "cfo", value: 4, effort: 2 },
  { title: "Write the brand voice guide", description: "One page", done: "Guide doc", role: "cmo", value: 3, effort: 2 },
  { title: "List the top ten partner prospects", description: "Research", done: "List doc", role: "cmo", value: 3, effort: 2 },
]);
const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Mission\nSell memberships.\n## Goals for the next 90 days\n- 500 members by March\n" + "detail ".repeat(40);
const PAYMENT = 'MIND remember: HTTP 402 {"code":"usage_limit_reached","error":"usage_limit_reached","message":"You have used all of this month\'s credits"}';

function rig() {
  const todos = new Map<string, Record<string, any>>();
  const projects: Record<string, any>[] = [];
  const docs = new Map<string, string>();
  const calls: string[] = [];
  let n = 0;
  let clock = T0;
  let balance: number | null | undefined = 100;
  let broke = false;   // MIND writes refused for credits (documents and entries), like MfS on Dec 3
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, unknown>): Promise<unknown> {
    const a = String(args.action ?? "");
    calls.push(`${tool} ${a}`);
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects" && a === "list") return { projects };
    if (tool === "projects" && a === "create") { const p = { project_id: id(), title: args.title }; projects.push(p); return { item_id: p.project_id }; }
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, title]) => ({ id: k, title })) };
    if (tool === "remember") { if (broke) throw new Error(PAYMENT); const k = id(); if (args.type === "document") docs.set(k, String(args.title)); return { id: k }; }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      switch (a) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, status: "open", spec: args.spec ?? {}, created_at: new Date(clock).toISOString(), updated_at: new Date(clock).toISOString() }); return { todo_id: k }; }
        case "update": if (!t) throw new Error("404"); for (const f of ["status", "spec", "notes"]) if (args[f] !== undefined) t[f] = args[f]; return t;
        case "start": t!.status = "in_progress"; return t;
        case "complete": t!.status = "done"; return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`fake MIND: no route ${tool} ${a}`);
  }
  const turns: string[] = [];
  const dir = mkdtempSync(join(tmpdir(), "autopilot-credits-"));
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store: new AutopilotStore(dir, "u_co"), mind, bots: () => BOTS, now: () => clock,
    credits: async () => balance,
    async turn(_botId, thread, text): Promise<TurnOut> {
      turns.push(thread);
      // Out of credits, the model call is refused and the turn comes back with no answer (what MfS's cycle log showed).
      if (broke) return { ok: true, finalText: "", threadId: "rt_x" };
      if (thread === "Autopilot: company goals") return { ok: true, finalText: "Here it is:\n" + GOALS, threadId: "rt_g" };
      if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n" + PLAN + "\n```", threadId: "rt_p" };
      void text;
      return { ok: true, finalText: "# Deliverable\n" + "Real content line. ".repeat(30) + "\nRESULT: done\nSUMMARY: Finished it", threadId: "rt_x" };
    },
  };
  return {
    deps, todos, calls, turns, store: deps.store,
    at: (t: number) => { clock = t; },
    setBalance: (b: number | null | undefined) => { balance = b; },
    setBroke: (b: boolean) => { broke = b; },
  };
}
const run = (d: CycleDeps) => runCycle(d, "cycle", new AbortController().signal);
const last = (s: AutopilotStore) => s.data.cycles[s.data.cycles.length - 1];

test("isCreditError knows MIND's credit refusals and nothing else", () => {
  assert.equal(isCreditError(new Error(PAYMENT)), true);
  assert.equal(isCreditError(new Error('MIND todos: HTTP 402 {"error":"insufficient_credits"}')), true);
  assert.equal(isCreditError("the MIND plan has no credits left for this call (upgrade or top up at m-i-n-d.ai)"), true);
  assert.equal(isCreditError(new Error("MIND todos: HTTP 500 internal")), false);
  assert.equal(isCreditError(new Error("fetch failed")), false);
  assert.equal(isCreditError(new Error("the turn ended without an answer")), false);
});

test("out of credits: the cycle is blocked before any turn or MIND call, the next one inside 6h is skipped, after 6h it checks again", async () => {
  const r = rig();
  r.setBalance(-0.3);
  const rep = await run(r.deps);
  assert.match(rep.summary, /^blocked: company MIND out of credits \(balance -0\.3\)/);
  assert.match(rep.summary, /m-i-n-d\.ai/);
  assert.equal(last(r.store).status, "blocked");
  assert.equal(r.turns.length, 0, "no model turn");
  assert.equal(r.calls.length, 0, "no MIND call (no board yet, so no card)");

  r.at(T0 + 4 * HOUR);
  const rep2 = await run(r.deps);
  assert.equal(last(r.store).status, "skipped");
  assert.match(rep2.summary, /^skipped: company MIND still out of credits \(balance -0\.3; last blocked at 2026-12-03 13:00Z\)/);
  assert.equal(r.turns.length, 0);
  assert.equal(r.calls.length, 0);

  // Past the window since the last block, a fresh "still 0" read blocks again (and is not silently skipped forever).
  r.at(T0 + 4 * HOUR + CREDIT_BLOCK_WINDOW_MS + HOUR);
  await run(r.deps);
  assert.equal(last(r.store).status, "blocked");
  assert.equal(r.turns.length, 0);
});

test("credits unreadable: a recent credit block still skips; with no block on record the cycle runs", async () => {
  const r = rig();
  r.setBalance(undefined);
  await run(r.deps);
  assert.equal(last(r.store).status, "done", "no credit read and no earlier block: run as normal");
  assert.ok(r.turns.length > 0);

  r.setBalance(0);
  r.at(T0 + HOUR);
  await run(r.deps);
  assert.equal(last(r.store).status, "blocked");
  r.setBalance(null);
  r.at(T0 + 2 * HOUR);
  const turns = r.turns.length;
  const rep = await run(r.deps);
  assert.equal(last(r.store).status, "skipped");
  assert.match(rep.summary, /balance could not be read/);
  assert.equal(r.turns.length, turns);
});

test("the owner gets one board card while paused; credits back closes it and the cycle runs again", async () => {
  const r = rig();
  await run(r.deps);   // a normal first cycle builds the board
  assert.equal(last(r.store).status, "done");

  r.setBalance(-0.3);
  r.at(T0 + HOUR);
  await run(r.deps);
  const cards = [...r.todos.values()].filter((t) => /Autopilot paused: the company MIND is out of credits/.test(t.title));
  assert.equal(cards.length, 1);
  assert.equal(cards[0].status, "open");
  assert.match(cards[0].description, /balance -0\.3/);
  assert.equal(r.store.data.creditCardId, cards[0].todo_id);

  r.at(T0 + 2 * HOUR);
  await run(r.deps);   // skipped: no second card
  assert.equal([...r.todos.values()].filter((t) => /Autopilot paused/.test(t.title)).length, 1);

  r.setBalance(350);
  r.at(T0 + 3 * HOUR);
  const turns = r.turns.length;
  await run(r.deps);
  assert.equal(last(r.store).status, "done");
  assert.ok(r.turns.length > turns, "the cycle ran turns again");
  assert.equal(cards[0].status, "done", "the paused card is closed");
  assert.equal(r.store.data.creditCardId, undefined);
});

test("credits run out mid-cycle: the cycle ends blocked, and the failed delegations burn no attempt", async () => {
  const r = rig();
  r.deps.perCycle = 1;   // one item per cycle, so the board keeps open work and the next cycle delegates without planning
  await run(r.deps);
  r.at(T0 + HOUR);
  // The gate still reads a positive balance (a stale cache), then every write 402s and every turn comes back empty.
  let reads = 0;
  r.deps.credits = async () => (++reads === 1 ? 1 : -0.3);
  r.setBroke(true);
  const before = new Map([...r.todos.values()].map((t) => [t.todo_id, t.spec?.autopilot?.attempts ?? 0]));
  const rep = await run(r.deps);
  assert.equal(last(r.store).status, "blocked");
  assert.match(rep.summary, /^blocked: company MIND out of credits during this cycle/);
  const worked = rep.items.filter((i) => i.bot !== "-");
  assert.ok(worked.length > 0);
  for (const i of worked) {
    assert.match(i.summary, /out of credits \(no attempt counted\)/);
    const t = r.todos.get(i.todoId)!;
    assert.equal(t.spec.autopilot.attempts ?? 0, before.get(i.todoId), "no attempt counted");
    assert.notEqual(t.status, "blocked", "a real board item is not pushed to blocked for the company's credits");
  }
});

test("a credit refusal that kills the cycle is recorded as blocked, not error", async () => {
  const r = rig();
  r.deps.credits = undefined;   // no gate: the refusal comes from the first MIND call
  r.deps.mind = async () => { throw new Error('MIND workspaces: HTTP 402 {"error":"usage_limit_reached"}'); };
  const rep = await run(r.deps);
  assert.equal(last(r.store).status, "blocked");
  assert.match(rep.summary, /^blocked: company MIND out of credits: no MIND API work this cycle/);
});
