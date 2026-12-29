import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain browser module
import { COLUMNS, WORK_FILTERS, assigneeText, columnsOf, dueInfo, filterCounts, filterTodos, needsYou, parseOptions, parseTags, progressPct, rollup, runningNow, sortWorkspaces, stepsText, workspaceGroups } from "../../web/projects.js";
// @ts-expect-error plain browser module
import { ALWAYS_ROOMS, ROOMS } from "../../web/studio.js";

const T = (o: any) => ({ id: o.id, title: o.title ?? o.id, description: "", projectTitle: "", projectId: "p1", status: "open", priority: "none", tags: [], steps: [], assignee: { type: "unassigned", id: "", label: "" }, dispatch: null, waiting: false, position: 0, ...o });

test("filters: Needs you is an open question/decision or a worker parked for the owner; Running now is dispatch_state running", () => {
  const todos = [
    T({ id: "a", waiting: true }),
    T({ id: "b", dispatch: { state: "running", host: "M5" } }),
    T({ id: "c", dispatch: { state: "needs_anthony" } }),
    T({ id: "d", waiting: true, status: "done" }),
    T({ id: "e", assignee: { type: "agent", id: "daebot:scout", label: "", bot: "scout" }, projectId: "p2" }),
  ];
  assert.deepEqual(filterTodos(todos, "needs").map((t: any) => t.id), ["a", "c"]);
  assert.deepEqual(filterTodos(todos, "running").map((t: any) => t.id), ["b"]);
  assert.deepEqual(filterTodos(todos, "bots").map((t: any) => t.id), ["e"]);
  assert.deepEqual(filterTodos(todos, "all", "", "p2").map((t: any) => t.id), ["e"]);
  assert.deepEqual(filterCounts(todos), { all: 5, needs: 2, running: 1, bots: 1 });
  assert.equal(needsYou(todos[3]), false, "a done card never needs you");
  assert.equal(runningNow(todos[1]), true);
  assert.deepEqual(filterTodos([T({ id: "x", title: "Ship Board" }), T({ id: "y", tags: ["acme"] })], "all", "acme").map((t: any) => t.id), ["y"]);
});

test("columns: needs-you and running first, then priority and due date; done newest first", () => {
  const cols = columnsOf([
    T({ id: "low", priority: "low" }), T({ id: "urg", priority: "urgent" }), T({ id: "wait", waiting: true, priority: "low" }),
    T({ id: "d1", status: "done", completedAt: "2026-11-01" }), T({ id: "d2", status: "done", completedAt: "2026-11-20" }),
    T({ id: "odd", status: "dropped" }),
  ]);
  assert.deepEqual(cols.open.map((t: any) => t.id), ["wait", "urg", "low", "odd"]);
  assert.deepEqual(cols.done.map((t: any) => t.id), ["d2", "d1"]);
  assert.deepEqual(COLUMNS.map((c: string[]) => c[0]), ["open", "in_progress", "blocked", "done"]);
  assert.deepEqual(WORK_FILTERS.map((c: string[]) => c[0]), ["all", "needs", "running", "bots"]);
});

test("small helpers: steps, progress, due, assignee, workspace order, tags and options", () => {
  assert.equal(stepsText([{ done: true }, { done: false }]), "1/2");
  assert.equal(stepsText([]), "");
  assert.equal(progressPct({ percent: 0, total: 4, done: 1 }), 25);
  assert.equal(progressPct({ percent: 62.4 }), 62);
  assert.equal(progressPct(null), 0);
  assert.deepEqual(rollup([T({ id: "1" }), T({ id: "2", status: "done" }), T({ id: "3", waiting: true, status: "blocked" }), T({ id: "4", projectId: "p9" })], "p1"), { total: 3, open: 1, in_progress: 0, blocked: 1, done: 1, waiting_on_reply: 1, percent: 33 });
  assert.deepEqual(dueInfo("2026-11-28", "2026-11-29"), { text: "Due 2026-11-28", late: true, today: false });
  assert.equal(dueInfo("2026-11-29T00:00:00", "2026-11-29")!.text, "Due today");
  assert.equal(dueInfo(null), null);
  assert.equal(assigneeText({ type: "agent", id: "daebot:scout", bot: "scout" }, [{ slug: "scout", name: "Scout" }]), "Scout");
  assert.equal(assigneeText({ type: "user", id: "anthonyjconti", label: "" }), "anthonyjconti");
  assert.equal(assigneeText({ type: "unassigned", id: "" }), "");
  assert.deepEqual(sortWorkspaces([{ name: "B" }, { name: "Z", client: true }, { name: "A" }]).map((w: any) => w.name), ["Z", "A", "B"]);
  assert.deepEqual(parseTags(" acme, , vip "), ["acme", "vip"]);
  assert.deepEqual(parseOptions("Yes\nNo, Later"), ["Yes", "No", "Later"]);
});

test("the workspace picker groups by MIND and folds away the MINDs with no projects, never the open one", () => {
  const ws = [
    { id: "c", name: "Acme portal", client: true, mind: "" }, { id: "o", name: "Mine", mind: "", projects: null },
    { id: "k", name: "Field notes", mind: "acme", projects: 2 }, { id: "p", name: "acme's MIND", mind: "acme", projects: 1 },
    { id: "e", name: "empty1's MIND", mind: "empty1", projects: 0 }, { id: "f", name: "empty2's MIND", mind: "empty2", projects: 0 },
  ];
  const ids = (r: any) => r.groups.map(([l, rows]: any) => [l, rows.map((x: any) => x.name)]);
  const r = workspaceGroups(ws, "f", false);
  assert.deepEqual(ids(r), [["Client portal (Astra AI)", ["Acme portal"]], ["Your workspaces", ["Mine"]], ["Your other MINDs", ["acme: Field notes", "acme's MIND", "empty2's MIND"]]]);
  assert.equal(r.folded, 1);
  const all = workspaceGroups(ws, "o", true);
  assert.equal(all.folded, 0);
  assert.equal(all.groups.flatMap(([, rows]: any) => rows).length, ws.length, "no workspace is ever lost");
});

test("the Studio has a Projects room every office shows, right after the Overview and the Office", () => {
  assert.deepEqual(ROOMS[2], ["projects", "Projects"]);
  assert.ok(ALWAYS_ROOMS.includes("projects"));
});

test("Projects room: DOM only, reads and writes only through /work, office tokens only in its CSS, phone and reduced motion handled", () => {
  const js = readFileSync(new URL("../../web/projects.js", import.meta.url), "utf8");
  assert.ok(!/innerHTML\s*=/.test(js), "no innerHTML");
  const paths = [...js.matchAll(/(?:json|post)\(`?["'`]?(\/[a-z-]+)/g)].map((m) => m[1]);
  assert.ok(paths.length > 5);
  assert.ok(paths.every((p) => p === "/work"), `only /work: ${paths.join(",")}`);
  assert.ok(!/method:\s*"DELETE"|"DELETE"\)/.test(js), "no delete from the board");
  const css = readFileSync(new URL("../../web/style.css", import.meta.url), "utf8");
  const pj = css.slice(css.indexOf("Daebot Studio 7"));
  assert.ok(pj.length > 3000);
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(pj), "no hard-coded colours in the Projects room CSS");
  assert.match(pj, /prefers-reduced-motion: reduce/);
  assert.match(pj, /max-width: 860px/);
  const studio = readFileSync(new URL("../../web/studio.js", import.meta.url), "utf8");
  assert.match(studio, /initProjects\(/);
});
