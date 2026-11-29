import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAutopilot } from "../../src/gateway/autopilot.ts";
import { RoutineHub } from "../../src/routines/store.ts";

const BOTS = [{ id: "b_000000000001", slug: "ceo", name: "Co CEO", purpose: "Runs it" }, { id: "b_000000000002", slug: "social", name: "Co Social Media Manager", purpose: "Posts" }];
const REPLY = "Three drafts are ready.\n\nAPPROVAL NEEDED\naction: Post the launch thread on X\nto: X @co\nwhy: launch week\ndraft: We are live.\n";

function rig(withBoard = true) {
  const dir = mkdtempSync(join(tmpdir(), "rt-appr-"));
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  let n = 0;
  const ap = createAutopilot({
    hub: new RoutineHub(dir), runner: () => { throw new Error("unused"); }, runTurn: async () => ({ ok: true, finalText: "", threadId: "" }),
    async mindCall(_o, tool, args) { calls.push({ tool, args }); return JSON.stringify(args.action === "create" ? { todo_id: `00000000-0000-4000-8000-00000000000${++n}` } : { ok: true }); },
    bots: () => BOTS, username: () => "Co", readJson: async () => ({}), sendJson: () => undefined, now: () => Date.parse("2026-11-30T13:30:00Z"),
  });
  if (withBoard) ap.storeOf("u_co").set({ projectId: "board-1" });
  return { ap, calls };
}

test("a bot routine's APPROVAL NEEDED block lands on the Company Autopilot board as a blocked approval, once", async () => {
  const { ap, calls } = rig();
  assert.equal(await ap.routineApprovals("u_co", "b_000000000002", "Routine: Post drafts", REPLY), 1);
  const made = calls.find((c) => c.args.action === "create")!;
  assert.equal(made.args.project_id, "board-1");
  assert.match(String(made.args.title), /^Approval needed: Post the launch thread on X/);
  assert.equal((made.args.spec as any).autopilot.kind, "approval");
  assert.equal((made.args.spec as any).autopilot.bot, "social");
  assert.ok(calls.some((c) => c.args.action === "update" && c.args.status === "blocked"));
  assert.equal(await ap.routineApprovals("u_co", "b_000000000002", "Routine: Post drafts", REPLY), 0, "the same step is never queued twice");
});

test("no board, no approval block, or an unknown bot: nothing is queued and nothing throws", async () => {
  assert.equal(await rig(false).ap.routineApprovals("u_co", "b_000000000002", "t", REPLY), 0);
  const { ap, calls } = rig();
  assert.equal(await ap.routineApprovals("u_co", "b_000000000002", "t", "Just a summary, nothing outward."), 0);
  assert.equal(await ap.routineApprovals("u_co", "b_nope", "t", REPLY), 0);
  assert.equal(calls.length, 0);
});

test("Studio: the Company Autopilot and Launch projects become Projects-board rows with their to-do counts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rt-studio-"));
  const todos: Record<string, unknown[]> = {
    p_auto: [{ todo_id: "a", title: "x", status: "done" }, { todo_id: "b", title: "Approval needed: y", status: "blocked" }],
    p_launch: [{ todo_id: "c", title: "P1 Idea brief", status: "in_progress" }, { todo_id: "d", title: "P1 Market", status: "open" }, { todo_id: "e", title: "P3 Company MIND account", status: "done" }],
  };
  let calls = 0;
  const ap = createAutopilot({
    hub: new RoutineHub(dir), runner: () => { throw new Error("unused"); }, runTurn: async () => ({ ok: true, finalText: "", threadId: "" }),
    async mindCall(_o, tool, args) {
      calls++;
      if (tool === "workspaces") return JSON.stringify({ workspaces: [{ workspace_id: "ws_personal_co" }] });
      if (tool === "projects") return JSON.stringify({ projects: [{ project_id: "p_auto", title: "Company Autopilot" }, { project_id: "p_launch", title: "Launch" }, { project_id: "p_x", title: "Other" }] });
      return JSON.stringify({ todos: todos[String(args.project_id)] ?? [] });
    },
    bots: () => BOTS, username: () => "Co", readJson: async () => ({}), sendJson: () => undefined, now: () => 1_000_000,
  });
  const rows = await ap.boardProjects("u_co");
  assert.deepEqual(rows, [
    { id: "p_auto", name: "Company Autopilot", total: 2, done: 1, working: 0, waiting: 1, next: 0 },
    { id: "p_launch", name: "Launch", total: 3, done: 1, working: 1, waiting: 0, next: 1 },
  ]);
  const n = calls;
  await ap.boardProjects("u_co");
  assert.equal(calls, n, "cached");
});
