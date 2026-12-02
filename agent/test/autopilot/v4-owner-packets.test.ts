// Autopilot v4: one owner decision per theme per OWNER across the owner's companies. A sibling's decision of the same theme stays on
// its own board (covered, linked, nothing closed), its steps are listed on the owner-wide decision, and the owner's decision there is
// applied by the sibling. Packets below mirror the Dec 2 2026 boards (Initech and Umbrella Edge both had "Entity, legal and banking").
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

test("owner-wide decisions: the sibling's same-theme packet is covered (not closed), listed on the owner-wide one, and follows the owner's decision", async () => {
  const root = mkdtempSync(join(tmpdir(), "ap-v4p-"));
  const reg = new OwnerGroups(root);
  const fh = fake("aa"), fw = fake("bb");
  const sh = new AutopilotStore(root, "u_hook"), sw = new AutopilotStore(root, "u_umbrella");
  const hook = await legalPacket(fh, "Hook", ["File Articles of Organization for Initech LLC with NY DOS ($200 fee)", "Open a business bank account for Initech"]);
  const umb = await legalPacket(fw, "Umbrella", ["Register the Umbrella Edge DBA", "Sign the Stripe merchant agreement for Umbrella Edge", "Get an EIN for Umbrella Edge"]);
  const th: string[] = [], tw: string[] = [];
  const rh = await runCycle(deps("Initech", "u_hook", fh, sh, reg, th), "cycle", new AbortController().signal);
  assert.equal(rh.ownerOpen, 1);
  const rw = await runCycle(deps("UmbrellaEdge", "u_umbrella", fw, sw, reg, tw), "cycle", new AbortController().signal);
  // Umbrella's packet: still open and blocked on its board, nothing closed, marked covered with a link
  const w = fw.todos.get(umb)!;
  assert.equal(w.status, "blocked");
  assert.deepEqual(w.spec.autopilot.coveredBy, { company: "Initech", todoId: hook });
  assert.equal(w.spec.autopilot.children.length, 3, "its steps are untouched");
  assert.match((fw.comments.get(umb) ?? []).join("\n"), /Covered by the owner-wide decision "Entity, legal and banking" in Initech/);
  assert.equal(rw.covered, 1);
  assert.equal(rw.ownerOpen, 0, "Umbrella's legal steps are counted on the owner-wide decision");
  // Hook's next cycle lists Umbrella's steps on the owner-wide decision
  await runCycle(deps("Initech", "u_hook", fh, sh, reg, th, NOW + 3_600_000), "cycle", new AbortController().signal);
  const h = fh.todos.get(hook)!;
  assert.match(h.title, /Entity, legal and banking - 2 items \+ 3 from 1 other company$/);
  assert.match(h.description, /### UmbrellaEdge/);
  assert.match(h.description, /3\. Get an EIN for Umbrella Edge/);
  assert.deepEqual(h.spec.autopilot.ownerWide, { companies: ["UmbrellaEdge"], steps: 3 });
  const entry = digestEntries(([...fh.todos.values()].map(toBoardItem)).filter((x): x is NonNullable<typeof x> => !!x), NOW).find((e) => e.id === hook)!;
  assert.equal(entry.items, 5, "the digest shows all 5 steps on the one decision");
  // a cycle later nothing churns: same title, same description
  const before = JSON.stringify(h);
  await runCycle(deps("Initech", "u_hook", fh, sh, reg, th, NOW + 2 * 3_600_000), "cycle", new AbortController().signal);
  assert.equal(JSON.stringify(fh.todos.get(hook)!.spec.autopilot.ownerWide), JSON.stringify(JSON.parse(before).spec.autopilot.ownerWide));
  // the owner approves the owner-wide decision as a whole (marks it done): Hook hands back its steps, Umbrella applies the same decision
  fh.todos.get(hook)!.status = "done";
  th.length = 0;
  await runCycle(deps("Initech", "u_hook", fh, sh, reg, th, NOW + 3 * 3_600_000), "cycle", new AbortController().signal);
  assert.ok(th.some((t) => /File Articles of Organization/.test(t)));
  tw.length = 0;
  await runCycle(deps("UmbrellaEdge", "u_umbrella", fw, sw, reg, tw, NOW + 3 * 3_600_000 + 60_000), "cycle", new AbortController().signal);
  const w2 = fw.todos.get(umb)!;
  assert.equal(w2.spec.autopilot.decided, "approved");
  assert.equal(w2.spec.autopilot.decidedBy, "owner");
  assert.match(w2.spec.autopilot.decisionWhy, /owner-wide decision in Initech/);
  assert.ok(tw.some((t) => /Get an EIN for Umbrella Edge/.test(t)), "Umbrella's own bot gets its own step back");
  assert.equal(reg.packet("jordan", "legal"), undefined, "the closed owner-wide decision left the group");
});

test("owner-wide decisions: a partial approval stays with its own company; a sibling can still decide on its own board", async () => {
  const root = mkdtempSync(join(tmpdir(), "ap-v4q-"));
  const reg = new OwnerGroups(root);
  const fh = fake("aa"), fw = fake("bb");
  const sh = new AutopilotStore(root, "u_hook"), sw = new AutopilotStore(root, "u_umbrella");
  const hook = await legalPacket(fh, "Hook", ["Open a business bank account for Initech", "Get an EIN for Initech"]);
  const umb = await legalPacket(fw, "Umbrella", ["Register the Umbrella Edge DBA"]);
  await runCycle(deps("Initech", "u_hook", fh, sh, reg, []), "cycle", new AbortController().signal);
  await runCycle(deps("UmbrellaEdge", "u_umbrella", fw, sw, reg, []), "cycle", new AbortController().signal);
  await runCycle(deps("Initech", "u_hook", fh, sh, reg, [], NOW + 3_600_000), "cycle", new AbortController().signal);
  // "approve 2" on the owner-wide decision approves only Hook's step 2, never Umbrella's
  fh.todos.get(hook)!.status = "done";
  await fh.mind("todos", { action: "comment", todo_id: hook, body: "approve 2" });
  await runCycle(deps("Initech", "u_hook", fh, sh, reg, [], NOW + 2 * 3_600_000), "cycle", new AbortController().signal);
  assert.equal(reg.decisionOf("jordan", hook), undefined);
  // the owner rejects Umbrella's on its own board: decided there, as before v4
  await fw.mind("todos", { action: "comment", todo_id: umb, body: "reject" });
  await runCycle(deps("UmbrellaEdge", "u_umbrella", fw, sw, reg, [], NOW + 2 * 3_600_000 + 60_000), "cycle", new AbortController().signal);
  assert.equal(fw.todos.get(umb)!.spec.autopilot.decided, "rejected");
  assert.equal(fw.todos.get(umb)!.status, "done");
});
