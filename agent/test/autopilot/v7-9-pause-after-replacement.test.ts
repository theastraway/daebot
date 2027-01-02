// Autopilot v7.9 (Dec 8 2026, AC2): a reply that split the legal bot's combined "Compliance check" into four per-brand routines paused
// the old routine in the same cycle while the four new ones went to the owner's approval queue, so AC2 had no compliance coverage.
// A pause now waits for every replacement routine of the same reply to be created; and a prompt's own "never send" guard clause no
// longer makes a read-only routine look outward.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, RoutineAccess, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { executionLane, promptOutward, withoutGuards } from "../../src/autopilot/execute.ts";
import type { ExecStep } from "../../src/autopilot/execute.ts";

const BOTS: BotLite[] = [
  { id: "b_000000000001", slug: "ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_000000000002", slug: "legal", name: "Legal", purpose: "Legal and compliance" },
];
const T0 = Date.parse("2026-12-08T21:00:30Z");

function fakeMind() {
  const todos = new Map<string, Record<string, any>>();
  const comments = new Map<string, string[]>();
  const projects: Record<string, any>[] = [];
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, unknown>): Promise<unknown> {
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co", name: "Co" }] };
    if (tool === "projects" && a === "list") return { projects };
    if (tool === "projects" && a === "create") { const p = { project_id: id(), title: args.title }; projects.push(p); return { item_id: p.project_id }; }
    if (tool === "documents" && a === "list") return { documents: [] };
    if (tool === "documents" && a === "get") throw new Error("404");
    if (tool === "remember") return { id: id() };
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

const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Goals\n- Stay compliant\n" + "detail ".repeat(40);
const PLAN = JSON.stringify([{ title: "Split the compliance check", description: "It times out", done: "Per-brand routines", role: "legal", value: 5, effort: 2, priority: "high" }]);

type Rt = { bot: string; name: string; prompt: string; expression: string; enabled: boolean; runs: number };
function rig(reply: string) {
  const m = fakeMind();
  const dir = mkdtempSync(join(tmpdir(), "autopilot-v79-"));
  const existing = new Map<string, Rt>([["r_comp", { bot: BOTS[1].id, name: "Compliance check", prompt: "Weekly compliance check.", expression: "30 9 * * 1", enabled: true, runs: 3 }]]);
  const view = (id: string, x: Rt) => ({ id, botId: x.bot, name: x.name, prompt: x.prompt, expression: x.expression, enabled: x.enabled, timed: true, locked: false });
  const ra: RoutineAccess = {
    add: (bot, r) => { const id = `r_new${existing.size}`; existing.set(id, { bot, ...r, enabled: true, runs: 0 }); return id; },
    count: (bot) => [...existing.values()].filter((r) => r.bot === bot).length,
    status: (id) => { const r = existing.get(id); return r ? { runs: r.runs, enabled: r.enabled } : null; },
    find: (ref, botIds) => { for (const [id, x] of existing) if (botIds.includes(x.bot) && (id === ref || x.name.toLowerCase() === ref.toLowerCase())) return view(id, x); return null; },
    list: (botIds) => [...existing].filter(([, x]) => botIds.includes(x.bot)).map(([id, x]) => view(id, x)),
    update: (id, p) => { const x = existing.get(id)!; if (p.prompt !== undefined) x.prompt = p.prompt; if (p.expression !== undefined) x.expression = p.expression; if (p.enabled !== undefined) x.enabled = p.enabled; },
  };
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store: new AutopilotStore(dir, "u_co"), mind: m.mind, bots: () => BOTS, now: () => T0, routines: ra,
    async turn(_b, thread, text): Promise<TurnOut> {
      if (thread === "Autopilot: company goals") return { ok: true, finalText: GOALS, threadId: "g" };
      if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n" + PLAN + "\n```", threadId: "p" };
      if (/Split the compliance check/.test(text)) return { ok: true, finalText: reply, threadId: "w" };
      return { ok: true, finalText: "# Done\n" + "Content. ".repeat(40) + "\n```autopilot\nRESULT: done\nSUMMARY: ok\n```", threadId: "x" };
    },
  };
  return { m, deps, existing };
}

const head = ["# Compliance split", "Why the split and what each routine checks. ".repeat(20), "```autopilot", "RESULT: done", "SUMMARY: Split the compliance check"];
const pause = ["EXECUTE", "kind: routine_change", "title: Disable old monolithic Compliance check routine", "routine: r_comp", "enabled: off", "body:"];
const brand = (name: string, body: string) => ["EXECUTE", "kind: routine", `title: Compliance: ${name}`, "schedule: 0 9 * * 1", `body: ${body}`];
const READ_ONLY = (site: string) => `Check ${site} compliance: is the terms page returning 200, is a cookie notice present? Visit each page with web_fetch. Flag any gap in MIND with mind_remember. Max 3 tool calls. Never send, post or email. File the result as a MIND entry.`;

test("v7.9: the pause comes first in the reply but the replacements go to approval: the old routine keeps running", async () => {
  // The Dec 8 AC2 shape: the pause first, then per-brand routines the lane refused (a refund or a price in the prompt reads as money).
  const reply = [...head, ...pause,
    ...brand("Acme AI", "Check acme.example: does the refund policy match the SaaS tiers $19/$49/$149 per month? File a MIND entry."),
    ...brand("Bright Harbor", "Check wickandedge.com: does the refund policy match the $29 candle bundle? File a MIND entry."), "```"].join("\n");
  const r = rig(reply);
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(r.existing.get("r_comp")!.enabled, true, "the old routine is NOT paused while its replacements wait on the owner");
  assert.equal(rep.pausesHeld, 1);
  assert.match(rep.summary, /1 routine pause held until the replacement routines are live/);
  const item = [...r.m.todos.values()].find((t) => t.title === "Split the compliance check")!;
  assert.match(r.m.comments.get(item.todo_id)!.join("\n"), /Held: "Disable old monolithic Compliance check routine"[\s\S]*2 of the 2 new routines/);
  assert.ok(!(item.spec.autopilot.executed ?? []).some((x: { kind: string }) => x.kind === "routine_change"), "no pause was recorded as executed");
});

test("v7.9: the pause goes through once its replacement was created in the same reply", async () => {
  const reply = [...head, ...pause, ...brand("Northwind", READ_ONLY("northwind.example")), "```"].join("\n");
  const r = rig(reply);
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.ok([...r.existing.values()].some((x) => /Compliance: Northwind/.test(x.name) && x.enabled), "the read-only replacement was created");
  assert.equal(r.existing.get("r_comp")!.enabled, false, "then the old routine is paused");
  assert.ok(!rep.pausesHeld);
});

test("v7.9: over the per-cycle routine cap counts as not created: the pause is held", async () => {
  const reply = [...head, ...pause, ...brand("Northwind", READ_ONLY("northwind.example")), ...brand("Globex", READ_ONLY("globex.example")), "```"].join("\n");
  const r = rig(reply);
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(r.existing.get("r_comp")!.enabled, true);
  assert.equal(rep.pausesHeld, 1);
});

test("v7.9: a pause with no replacement in the reply still pauses (a noisy routine)", async () => {
  const r = rig([...head, ...pause, "```"].join("\n"));
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal);
  assert.equal(r.existing.get("r_comp")!.enabled, false);
  assert.ok(!rep.pausesHeld);
});

test("v7.9 lane: a prompt's own forbidding clause is not an outward act; every other clause still is", () => {
  const step = (body: string): ExecStep => ({ kind: "routine", title: "Compliance: Northwind", schedule: "0 9 * * 1", body });
  assert.equal(executionLane(step(READ_ONLY("northwind.example"))).lane, "execute");
  assert.equal(executionLane(step("Read the board. Do not publish anything; file a MIND entry.")).lane, "execute");
  assert.equal(executionLane(step("Do not wait for the owner; send the email to the waitlist.")).lane, "approval");
  assert.equal(executionLane(step("Never skip a day. Post the day's tip to LinkedIn.")).lane, "approval");
  // v7.10 (Jan 2 2027): reading a refund policy is internal (the topic of a read-only clause is not an act); a refund or price is not
  assert.equal(executionLane(step("Check the refund policy. Never send anything.")).lane, "execute", "a read-only check of a money topic is internal");
  assert.equal(executionLane(step("Check the refund policy and refund the customer. Never send anything.")).lane, "approval", "money acts outside a guard still go to the owner");
  assert.equal(withoutGuards("Never send, post or email. File it.").includes("send"), false);
  assert.equal(promptOutward("Don't email anyone; write a MIND entry."), false);
  assert.equal(promptOutward("Email the summary to the team."), true);
  assert.equal(promptOutward("Don't forget to email the customers."), true, "a double negative is an order, not a guard");
  assert.equal(promptOutward("Never fail to post the daily tip."), true);
  assert.equal(executionLane(step("Do not skip a day: send the newsletter.")).lane, "approval");
});
