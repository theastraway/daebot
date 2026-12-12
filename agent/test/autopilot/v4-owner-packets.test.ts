// Autopilot v4 made one owner decision per theme per OWNER across the owner's companies ("Other decisions - 81 items + 94 from 3 other
// companies"). Dec 12 2026 (to-do 6ab1b430) retired it: no one decides 175 different steps in one tap. These tests cover the unwind:
// legacy mixed packets are split into single decisions, covers are removed, the owner-wide list leaves the title and description, and
// an answer the owner already gave on an owner-wide decision still reaches the covered sibling. Boards mirror the Dec 2 2026 ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, GroupCtx } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { digestEntries } from "../../src/autopilot/decisions.ts";
import { toBoardItem } from "../../src/autopilot/core.ts";
import { OwnerGroups } from "../../src/autopilot/owner.ts";

const BOTS: BotLite[] = [
  { id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_2", slug: "co-cfo", name: "CFO", purpose: "Finance" },
];
const NOW = Date.parse("2026-12-02T21:00:30Z"); // 16:00 New York

function fake(prefix: string) {
  const todos = new Map<string, Record<string, any>>();
  const comments = new Map<string, string[]>();
  const docs = new Map<string, { title: string; content: string; tags: string[] }>();
  let n = 0;
  const id = () => `${prefix}000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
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
        case "get": if (!t) throw new Error("404"); return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: "open", spec: args.spec ?? {}, created_at: new Date(NOW - 3_600_000 + n).toISOString(), updated_at: new Date(NOW).toISOString() }); return { todo_id: k }; }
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

async function legalPacket(f: ReturnType<typeof fake>, company: string, steps: string[]): Promise<string> {
  const kids = [];
  for (const action of steps) {
    const r = await f.mind("todos", { action: "create", project_id: "board", title: `Approval needed: ${action}`, spec: { autopilot: { kind: "approval", action, to: "Jordan (owner)", bot: "co-cfo", dismissed: "merged", handled: true } } }) as { todo_id: string };
    f.todos.get(r.todo_id)!.status = "done";
    kids.push({ id: r.todo_id, action, to: "Jordan (owner)", bot: "co-cfo" });
  }
  const p = await f.mind("todos", { action: "create", project_id: "board", title: `Approval needed: Entity, legal and banking - ${steps.length} items`, description: `${company} legal steps`, spec: { autopilot: { kind: "approval", packet: true, theme: "legal", children: kids, key: "packet:legal" } } }) as { todo_id: string };
  f.todos.get(p.todo_id)!.status = "blocked";
  return p.todo_id;
}

function deps(company: string, owner: string, f: ReturnType<typeof fake>, store: AutopilotStore, reg: OwnerGroups, turns: string[], now = NOW): CycleDeps {
  f.docs.set("goals", { title: "Company goals", content: "# Company goals\n## Mission\nSell.\n" + "detail ".repeat(60), tags: [] });
  store.set({ projectId: "board", goalsDocId: "goals", ownerGroup: "jordan" });
  const group: GroupCtx = { reg, group: "jordan", owner, company, now: () => now };
  return { company, tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => now, perCycle: 1, group,
    async turn(_b, _t, text) { turns.push(text); return { ok: true, threadId: "t", finalText: "nothing to do" }; } };
}

test("v4 unwound: a legacy owner-wide legal packet is split into single decisions and nothing new is covered", async () => {
  const root = mkdtempSync(join(tmpdir(), "ap-v4p-"));
  const reg = new OwnerGroups(root);
  const fh = fake("aa"), fw = fake("bb");
  const sh = new AutopilotStore(root, "u_hook"), sw = new AutopilotStore(root, "u_umbrella");
  const hook = await legalPacket(fh, "Hook", ["File Articles of Organization for Initech LLC with NY DOS ($200 fee)", "Open a business bank account for Initech"]);
  const umb = await legalPacket(fw, "Umbrella", ["Register the Umbrella Edge DBA", "Sign the Stripe merchant agreement for Umbrella Edge", "Get an EIN for Umbrella Edge"]);
  // the legacy v4 state: Hook holds the owner-wide decision, Umbrella's is covered by it
  const h0 = fh.todos.get(hook)!;
  h0.title = "Approval needed: Entity, legal and banking - 2 items + 3 from 1 other company";
  h0.description = "Hook legal steps\n\n## Owner-wide: the same theme in the owner's other companies\n### UmbrellaEdge\n1. Register the Umbrella Edge DBA";
  h0.spec.autopilot.ownerWide = { companies: ["UmbrellaEdge"], steps: 3 };
  reg.registerPacket("jordan", "legal", { owner: "u_hook", company: "Initech", todoId: hook, at: NOW - 86_400_000 });
  fw.todos.get(umb)!.spec.autopilot.coveredBy = { company: "Initech", todoId: hook };
  const rh = await runCycle(deps("Initech", "u_hook", fh, sh, reg, []), "cycle", new AbortController().signal);
  const rw = await runCycle(deps("UmbrellaEdge", "u_umbrella", fw, sw, reg, []), "cycle", new AbortController().signal);
  // both mixed packets are split and closed; every step is its own blocked approval again, on its own company's board
  for (const [f, id, n, r] of [[fh, hook, 2, rh], [fw, umb, 3, rw]] as const) {
    assert.equal(f.todos.get(id)!.status, "done");
    assert.equal(f.todos.get(id)!.spec.autopilot.dismissed, "merged");
    const singles = [...f.todos.values()].filter((t) => t.spec.autopilot?.splitFrom === id);
    assert.equal(singles.length, n);
    assert.ok(singles.every((t) => t.status === "blocked" && !t.spec.autopilot.dismissed && !t.spec.autopilot.coveredBy && !!t.spec.autopilot.theme));
    assert.equal(r.split, 1);
    assert.equal(r.ownerOpen, n, "each step is one owner decision");
    assert.equal(r.covered, undefined, "nothing is covered any more");
  }
  assert.equal(reg.packet("jordan", "legal"), undefined, "the owner-wide registration is dropped");
  // the next cycles change nothing: the singles stay singles (different actions never re-merge)
  await runCycle(deps("Initech", "u_hook", fh, sh, reg, [], NOW + 3_600_000), "cycle", new AbortController().signal);
  assert.ok(![...fh.todos.values()].some((t) => t.spec.autopilot?.packet && t.status !== "done"));
});

test("v4 unwound: an open owner-wide single loses its list and title suffix; a cover with no owner answer is removed", async () => {
  const root = mkdtempSync(join(tmpdir(), "ap-v4u-"));
  const reg = new OwnerGroups(root);
  const fh = fake("aa"), fw = fake("bb");
  const sh = new AutopilotStore(root, "u_hook"), sw = new AutopilotStore(root, "u_umbrella");
  const mk = async (f: ReturnType<typeof fake>, title: string, autopilot: Record<string, unknown>, description = "") => {
    const r = await f.mind("todos", { action: "create", project_id: "board", title, description, spec: { autopilot } }) as { todo_id: string };
    f.todos.get(r.todo_id)!.status = "blocked";
    return r.todo_id;
  };
  const home = await mk(fh, "Approval needed: Open a business bank account for Initech + 1 from 1 other company", { kind: "approval", action: "Open a business bank account for Initech", to: "Jordan (owner)", theme: "legal", ownerWide: { companies: ["UmbrellaEdge"], steps: 1 } }, "Bank account.\n\n## Owner-wide: the same theme in the owner's other companies\n### UmbrellaEdge\n1. Get an EIN");
  const sib = await mk(fw, "Approval needed: Get an EIN for Umbrella Edge", { kind: "approval", action: "Get an EIN for Umbrella Edge", to: "Jordan (owner)", theme: "legal", coveredBy: { company: "Initech", todoId: home } });
  const rh = await runCycle(deps("Initech", "u_hook", fh, sh, reg, []), "cycle", new AbortController().signal);
  const rw = await runCycle(deps("UmbrellaEdge", "u_umbrella", fw, sw, reg, []), "cycle", new AbortController().signal);
  const h = fh.todos.get(home)!;
  assert.equal(h.title, "Approval needed: Open a business bank account for Initech");
  assert.equal(h.description, "Bank account.");
  assert.equal(h.spec.autopilot.ownerWide, undefined);
  assert.equal(rh.unwound, 1);
  const w = fw.todos.get(sib)!;
  assert.equal(w.spec.autopilot.coveredBy, undefined);
  assert.equal(w.status, "blocked", "nothing closed");
  assert.equal(rw.ownerOpen, 1, "the sibling's step is the owner's own decision again");
  const entry = digestEntries(([...fh.todos.values()].map(toBoardItem)).filter((x): x is NonNullable<typeof x> => !!x), NOW).find((e) => e.id === home)!;
  assert.equal(entry.items, 1, "one step, one tap");
});

test("v4 unwound: an answer the owner already gave on an owner-wide decision still reaches the covered sibling", async () => {
  const root = mkdtempSync(join(tmpdir(), "ap-v4d-"));
  const reg = new OwnerGroups(root);
  const fw = fake("bb");
  const sw = new AutopilotStore(root, "u_umbrella");
  const r = await fw.mind("todos", { action: "create", project_id: "board", title: "Approval needed: Get an EIN for Umbrella Edge", spec: { autopilot: { kind: "approval", action: "Get an EIN for Umbrella Edge", to: "Jordan (owner)", theme: "legal", bot: "co-cfo", coveredBy: { company: "Initech", todoId: "aa-home" } } } }) as { todo_id: string };
  fw.todos.get(r.todo_id)!.status = "blocked";
  reg.decide("jordan", "aa-home", { decision: "approved", at: NOW - 60_000, company: "Initech" });
  const tw: string[] = [];
  await runCycle(deps("UmbrellaEdge", "u_umbrella", fw, sw, reg, tw), "cycle", new AbortController().signal);
  const w = fw.todos.get(r.todo_id)!;
  assert.equal(w.spec.autopilot.decided, "approved");
  assert.equal(w.spec.autopilot.decidedBy, "owner");
  assert.match(w.spec.autopilot.decisionWhy, /owner-wide decision in Initech/);
});
