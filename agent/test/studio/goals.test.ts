import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudioError, StudioStore } from "../../src/studio/store.ts";
import { MAX_GOALS, cleanDate, goalViews, goalsText, linkedProjectIds, rollupOf } from "../../src/studio/goals.ts";
import type { WireGoal } from "../../src/studio/goals.ts";
import { assembleStudio } from "../../src/studio/index.ts";
import type { StudioRowIn } from "../../src/studio/index.ts";
import { createStudioTools } from "../../src/tools/studio.ts";
import { exchangePeople } from "../../src/sync/people.ts";

const mk = () => { let t = 1000; const dir = mkdtempSync(join(tmpdir(), "goals-")); return { dir, store: new StudioStore({ dir, owner: "o1", now: () => (t += 10) }) }; };
const row = (id: string, status: StudioRowIn["status"], project?: string, extra: Partial<StudioRowIn> = {}): StudioRowIn => ({ id, sessionId: `s-${id}`, sessionTitle: "S", title: `Task ${id}`, status, updatedAt: 5, ...(project ? { project: { id: project, name: project.toUpperCase() } } : {}), ...extra } as StudioRowIn);

test("goals: save, edit, link a project to one goal at a time, remove leaves a tombstone, bad input is refused, survives a reload", () => {
  const { dir, store } = mk();
  const [a] = store.saveGoal({ title: "  Reach $10k MRR ", measure: "$10,000 MRR", target: "2027-03-31" });
  assert.match(a.id, /^g_[a-f0-9]{12}$/);
  assert.deepEqual([a.title, a.measure, a.target, a.projects], ["Reach $10k MRR", "$10,000 MRR", "2027-03-31", []]);
  const b = store.saveGoal({ title: "50 customers" })[1];
  store.linkProject(a.id, { id: "p-1", name: "Launch" });
  store.linkProject(a.id, { id: "p-2", name: "Site" });
  store.linkProject(b.id, { id: "p-1", name: "Launch v2" });
  const now1 = store.goals();
  assert.deepEqual(now1[0].projects.map((p) => p.id), ["p-2"], "a project moves to its new goal");
  assert.deepEqual(now1[1].projects, [{ id: "p-1", name: "Launch v2" }]);
  store.linkProject(null, { id: "p-1", name: "Launch v2" });
  assert.deepEqual(store.goals()[1].projects, []);
  const edited = store.saveGoal({ id: a.id, target: "" })[0];
  assert.equal(edited.target, undefined, "an empty target clears it");
  assert.equal(edited.measure, "$10,000 MRR", "untouched fields stay");
  assert.ok(edited.updatedAt > a.updatedAt);
  assert.throws(() => store.saveGoal({ title: "" }), (e: unknown) => e instanceof StudioError && e.code === "bad_title");
  assert.throws(() => store.saveGoal({ title: "x", target: "next March" }), (e: unknown) => e instanceof StudioError && e.code === "bad_target");
  assert.throws(() => store.saveGoal({ id: "g_nope000", title: "x" }), (e: unknown) => e instanceof StudioError && e.code === "no_goal");
  assert.throws(() => store.linkProject(a.id, { id: "bad id with spaces", name: "x" }), (e: unknown) => e instanceof StudioError && e.code === "bad_project");
  store.removeGoal(b.id);
  assert.equal(store.goals().length, 1);
  assert.equal(store.wireGoals().find((g) => g.id === b.id)?.deletedAt !== undefined, true, "the removal travels as a tombstone");
  const again = new StudioStore({ dir, owner: "o1" });
  assert.deepEqual(again.goals().map((g) => g.title), ["Reach $10k MRR"]);
  for (let i = 0; i < MAX_GOALS - 1; i++) store.saveGoal({ title: `G${i}` });
  assert.throws(() => store.saveGoal({ title: "one too many" }), (e: unknown) => e instanceof StudioError && e.code === "too_many");
});

test("goals sync between devices: later change wins, a tombstone wins a tie, junk rows are dropped; /api/sync/people carries them", () => {
  const phone = mk().store, mac = mk().store;
  const [g] = phone.saveGoal({ title: "Ship v2" });
  assert.equal(mac.mergeGoals(phone.wireGoals()), true);
  assert.equal(mac.goals()[0].title, "Ship v2");
  const later = { ...mac.wireGoals()[0], title: "Ship v2 by May", updatedAt: g.updatedAt + 100 };
  const older = { ...mac.wireGoals()[0], title: "stale", updatedAt: g.updatedAt - 1 };
  assert.equal(phone.mergeGoals([older, { id: "nope", title: "x", updatedAt: 1 }, "junk"]), false);
  assert.equal(phone.mergeGoals([later]), true);
  assert.equal(phone.goals()[0].title, "Ship v2 by May");
  const tomb: WireGoal = { ...phone.wireGoals()[0], deletedAt: 5 };
  assert.equal(mac.mergeGoals([later]), true);
  assert.equal(mac.mergeGoals([tomb]), true, "same stamp: the removal wins");
  assert.equal(mac.goals().length, 0);
  // The hosted side of the round: goals in, goals out (and an old device that sends none still gets them).
  const server = mk().store;
  server.saveGoal({ title: "Hosted goal" });
  const side = { wire: () => server.wirePeople(), merge: (r: unknown) => server.mergePeople(r), wireGoals: () => server.wireGoals(), mergeGoals: (r: unknown) => server.mergeGoals(r) };
  const out = exchangePeople(side, { people: [], goals: phone.wireGoals() });
  assert.equal(out.changed, true);
  assert.deepEqual(out.goals!.filter((x) => !x.deletedAt).map((x) => x.title).sort(), ["Hosted goal", "Ship v2 by May"]);
  assert.equal(exchangePeople(side, { people: [] }).goals!.length, 2);
});

test("goal progress: board tasks by project plus MIND to-do rollups; cancelled rows skipped; waiting items listed; late only before 100%", () => {
  const goals = [
    { id: "g_aaaaaa", title: "Launch", target: "2026-11-01", measure: "50 customers", projects: [{ id: "p1", name: "Launch" }, { id: "p2", name: "Site" }], createdAt: 1, updatedAt: 2 },
    { id: "g_bbbbbb", title: "Empty", projects: [], createdAt: 1, updatedAt: 2 },
    { id: "g_cccccc", title: "Gone", projects: [{ id: "p1", name: "Launch" }], createdAt: 1, updatedAt: 3, deletedAt: 3 },
  ];
  const rows = [row("a", "ready_to_test", "p1"), row("b", "in_progress", "p1"), row("c", "stopped", "p1", { question: "Go?", bot: "b-1" }), row("d", "cancelled", "p1"), row("e", "not_started", "p2"), row("f", "ready_to_test"), row("a", "ready_to_test", "p1")];
  const [g, empty, ...rest] = goalViews(goals, rows, { p2: { total: 4, done: 3, in_progress: 1, blocked: 1, waiting_on_reply: 0 } }, "2026-12-01");
  assert.equal(rest.length, 0, "removed goals are not shown");
  assert.deepEqual([g.total, g.done, g.working, g.blocked, g.waiting, g.pct], [8, 4, 2, 1, 1, 50]);
  assert.deepEqual(g.projects.map((p) => [p.id, p.total, p.done]), [["p1", 3, 1], ["p2", 5, 3]]);
  assert.deepEqual(g.needs, [{ title: "Task c", sessionId: "s-c", taskId: "c", bot: "b-1" }]);
  assert.equal(g.late, true);
  assert.deepEqual([empty.total, empty.pct, empty.late], [0, 0, false]);
  assert.equal(goalViews([{ ...goals[0], projects: [{ id: "p9", name: "x" }] }], [row("z", "ready_to_test", "p9")], {}, "2026-12-01")[0].late, false, "100% done is never late");
  const text = goalsText([g, empty]);
  assert.match(text, /1\. Launch \(target: 50 customers\) by 2026-11-01 \(LATE\): 50% \(4\/8 done, 2 in progress, 1 blocked, 1 waiting on the owner\)/);
  assert.match(text, /project Site \[p2\]: 3\/5 done, 1 blocked/);
  assert.match(text, /waiting on the owner: Task c/);
  assert.match(text, /no project linked yet/);
  assert.match(goalsText([]), /has not set any company goals/);
  assert.deepEqual(linkedProjectIds(goals), ["p1", "p2"]);
  assert.deepEqual(rollupOf({ progress: { total: 3, done: 1, blocked: 1 } }), { total: 3, done: 1, in_progress: 0, blocked: 1, waiting_on_reply: 0 });
  assert.equal(rollupOf({ error: "x" }), null);
  assert.equal(cleanDate("2026-02-30"), "", "impossible dates are dropped");
});

test("studio_goals: a read-only tool for bots, offered only when the runtime gives it goals", async () => {
  const { store } = mk();
  assert.ok(!createStudioTools({ store, botOf: () => "main" }).some((t) => t.spec.name === "studio_goals"));
  const tools = createStudioTools({ store, botOf: () => "main", goals: async () => goalViews([{ id: "g_aaaaaa", title: "Reach $10k MRR", projects: [], createdAt: 1 }], []) });
  const t = tools.find((x) => x.spec.name === "studio_goals")!;
  assert.equal(t.class, "read");
  const r = await t.run({}, { cwd: "/", sessionId: "s1" });
  assert.equal(r.ok, true);
  assert.match(r.output, /1 company goal\n1\. Reach \$10k MRR: 0%/);
});

test("the Deliverables shelf: finished, unapproved, non-peer tasks, newest first; approved ones carry accepted", () => {
  const v = assembleStudio({
    main: { name: "Dae" }, bots: [], sessions: [], pending: [], exchanges: [], chip: { mode: "off", model: "m" }, now: 100,
    rows: [row("a", "ready_to_test", undefined, { updatedAt: 10 }), row("b", "ready_to_test", undefined, { updatedAt: 20, acceptedAt: 30 }), row("c", "in_progress"), row("d", "ready_to_test", undefined, { updatedAt: 30 }), row("e", "in_progress", undefined, { acceptedAt: 9 })],
  });
  assert.deepEqual(v.deliverables.map((t) => t.id), ["d", "a"]);
  assert.equal(v.tasks.find((t) => t.id === "b")?.accepted, true);
  assert.equal(v.tasks.find((t) => t.id === "e")?.accepted, undefined, "only a finished task can be accepted");
});
