// The launch checklist (project "Launch", written by fleet-tools launch-a-business) on the company autopilot board.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { isOpenWork, selectNext, toBoardItem } from "../../src/autopilot/core.ts";
import type { BotLite } from "../../src/autopilot/core.ts";

const BOTS: BotLite[] = [
  { id: "b_000000000001", slug: "ceo", name: "Co CEO", purpose: "Runs the company" },
  { id: "b_000000000002", slug: "cmo", name: "Co CMO", purpose: "Marketing and brand" },
  { id: "b_000000000003", slug: "cfo", name: "Co CFO", purpose: "Finance and pricing" },
  { id: "b_000000000004", slug: "growth", name: "Co Head of Growth", purpose: "Analytics, experiments, funnels" },
];
const T0 = Date.parse("2026-11-30T13:00:30Z");
const GOALS = "# Company goals\nStatus: PROPOSED.\n## Goals\n- 100 users\n" + "detail ".repeat(40);

function rig(failLaunchRead = false) {
  const todos = new Map<string, Record<string, any>>();
  const projects: Record<string, any>[] = [{ project_id: "launch-proj", title: "Launch" }];
  const docs = new Map<string, { title: string; content: string }>([["goals-1", { title: "Company goals", content: GOALS }]]);
  const turns: { botId: string; thread: string }[] = [];
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const add = (title: string, role: string, phase: number, extra: Record<string, unknown> = {}) => {
    const k = id();
    todos.set(k, { todo_id: k, project_id: "launch-proj", title, description: "Done when: x", priority: "high", status: "open", spec: { autopilot: { kind: "work", role, value: 4, effort: 3, phase, checklist: "launch-v1", ...extra } }, created_at: new Date(T0 + n).toISOString() });
    return k;
  };
  async function mind(tool: string, args: Record<string, unknown>): Promise<unknown> {
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects" && a === "list") return { projects };
    if (tool === "projects" && a === "create") { const p = { project_id: id(), title: args.title }; projects.push(p); return { item_id: p.project_id }; }
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, v]) => ({ id: k, title: v.title })) };
    if (tool === "documents" && a === "get") return { content: docs.get(String(args.doc_id))?.content ?? "" };
    if (tool === "remember") { const k = id(); if (args.type === "document") docs.set(k, { title: String(args.title), content: String(args.content) }); return { id: k }; }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      if (a === "list") { if (failLaunchRead && args.project_id === "launch-proj") throw new Error("503"); return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) }; }
      if (a === "create") { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, status: "open", spec: args.spec ?? {}, priority: args.priority, created_at: new Date(T0 + n).toISOString() }); return { todo_id: k }; }
      if (a === "update") { for (const f of ["status", "spec", "notes"]) if (args[f] !== undefined) t![f] = args[f]; return t; }
      if (a === "start") { t!.status = "in_progress"; return t; }
      if (a === "complete") { t!.status = "done"; return t; }
      if (a === "comment" || a === "thread") return { comments: [] };
    }
    throw new Error(`fake MIND: no route ${tool} ${a}`);
  }
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store: new AutopilotStore(mkdtempSync(join(tmpdir(), "launch-")), "u_co"), mind, bots: () => BOTS, now: () => T0,
    async turn(botId, thread) {
      turns.push({ botId, thread });
      if (thread === "Autopilot: planning") return { ok: true, finalText: "```json\n" + JSON.stringify([{ title: "Draft the referral program terms", done: "Terms doc", role: "growth", value: 4, effort: 2 }, { title: "Write the onboarding email copy", done: "Copy doc", role: "cmo", value: 3, effort: 2 }]) + "\n```", threadId: "rt_p" };
      return { ok: true, finalText: "# Deliverable\n" + "Real content line. ".repeat(30) + "\nRESULT: done\nSUMMARY: Finished it", threadId: "rt_x" };
    },
  };
  return { deps, todos, turns, add };
}

test("the Launch checklist is on the board: phase 1 goes first, owner-only items are never delegated, open checklist work stops new planning", async () => {
  const r = rig();
  const later = r.add("Brand voice guide", "cmo", 2);
  const first = r.add("Idea brief", "ceo", 1);
  const money = r.add("Business model and pricing tiers", "cfo", 1);
  const scan = r.add("Market and competitor scan", "growth", 1);
  const owner = r.add("Approval queue cleared by owner 2x per day", "owner", 9, { human: true });
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal, true);
  assert.ok(!rep.summary.startsWith("error"), rep.summary);
  assert.equal(rep.created.length, 0, "4 open checklist items: the CEO is not asked to plan more");
  assert.ok(!r.turns.some((t) => t.thread === "Autopilot: planning"));
  const worked = rep.items.map((i) => i.todoId).sort();
  assert.deepEqual(worked, [first, money, scan].sort(), "the three phase 1 items, one per bot");
  assert.ok(!worked.includes(later) && !worked.includes(owner));
  assert.equal(r.todos.get(first)!.status, "done");
  assert.equal(r.todos.get(first)!.project_id, "launch-proj", "the item stays in the Launch project");
  assert.equal(r.todos.get(owner)!.status, "open");
});

test("an unreadable Launch project never stops a cycle: the CEO plans on the old board", async () => {
  const r = rig(true);
  r.add("Idea brief", "ceo", 1);
  const rep = await runCycle(r.deps, "cycle", new AbortController().signal, true);
  assert.ok(!rep.summary.startsWith("error"), rep.summary);
  assert.equal(rep.created.length, 2);
});

test("owner-only items are not open work; equal scores go to the earlier phase", () => {
  const item = (id: string, phase: number, human = false) => toBoardItem({ todo_id: id, title: id, status: "open", priority: "high", spec: { autopilot: { kind: "work", role: "ceo", value: 4, effort: 3, phase, human } }, created_at: "2026-11-30T00:00:00Z" })!;
  assert.equal(isOpenWork(item("h", 1, true)), false);
  assert.deepEqual(selectNext([item("p3", 3), item("p1", 1), item("p2", 2)], 2).map((i) => i.id), ["p1", "p2"]);
});
