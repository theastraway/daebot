import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain browser module
import { goalOfProject, targetText, goalLine, goalsSummary, shelfItems, sendBackText, mergeLinked } from "../../web/studio-goals.js";
// @ts-expect-error plain browser module
import { goalChipText } from "../../web/projects.js";
// @ts-expect-error plain browser module
import { MORE_ROOM_HINT, ALWAYS_ROOMS, TAB_ROOMS } from "../../web/studio.js";

const g = { id: "g_1", title: "Reach $10k MRR", target: "2026-11-01", pct: 40, total: 10, done: 4, working: 2, blocked: 1, waiting: 2, projects: [{ id: "p1", name: "Launch", total: 10, done: 4 }] };

test("goal helpers: the project's goal, target wording, progress line, totals", () => {
  assert.equal(goalOfProject([g], "p1"), g);
  assert.equal(goalOfProject([g], "p2"), undefined);
  assert.equal(targetText(g, "2026-12-01"), "late: was due 2026-11-01");
  assert.equal(targetText({ ...g, pct: 100 }, "2026-12-01"), "by 2026-11-01");
  assert.equal(targetText(g, "2026-11-01"), "due today");
  assert.equal(targetText({ ...g, target: "" }, "2026-12-01"), "");
  assert.equal(goalLine(g), "4 of 10 done · 2 in progress · 1 blocked · 2 waiting on you");
  assert.equal(goalLine({ total: 0 }), "Nothing filed under it yet");
  assert.deepEqual(goalsSummary([g, { ...g, total: 10, done: 6, late: true, waiting: 0 }]), { goals: 2, total: 20, done: 10, pct: 50, late: 1, waiting: 2 });
  assert.equal(goalChipText(g), "Goal · Reach $10k MRR");
  assert.equal(goalChipText(undefined), "");
});

test("a link change shows at once: the server's project list over the view's progress", () => {
  const out = mergeLinked([g], [{ id: "g_1", title: "Reach $10k MRR", projects: [{ id: "p1", name: "Launch" }, { id: "p3", name: "Ops" }] }, { id: "g_2", title: "New", projects: [] }]);
  assert.deepEqual(out[0].projects.map((p: { id: string; total: number }) => [p.id, p.total]), [["p1", 10], ["p3", 0]]);
  assert.equal(out[0].pct, 40);
  assert.deepEqual([out[1].title, out[1].pct], ["New", 0]);
});

test("the shelf: the view's deliverables, or finished unapproved tasks; the send-back message carries the note", () => {
  assert.deepEqual(shelfItems({ deliverables: [{ id: "a" }], tasks: [] }), [{ id: "a" }]);
  assert.deepEqual(shelfItems({ tasks: [{ id: "a", status: "ready_to_test" }, { id: "b", status: "ready_to_test", accepted: true }, { id: "c", status: "in_progress" }] }).map((t: { id: string }) => t.id), ["a"]);
  assert.deepEqual(shelfItems(null), []);
  const m = sendBackText({ title: "Landing copy" }, "Shorter headline, add pricing");
  assert.match(m, /"Landing copy" is not done yet/);
  assert.match(m, /What to change: Shorter headline, add pricing/);
});

test("Goals is a room every office has, under More on phones; DOM-only, theme tokens only in its CSS", () => {
  assert.ok(ALWAYS_ROOMS.includes("goals"));
  assert.ok(!TAB_ROOMS.includes("goals"), "phones keep five tabs");
  assert.ok(MORE_ROOM_HINT.goals);
  const js = readFileSync(new URL("../../web/studio-goals.js", import.meta.url), "utf8");
  assert.ok(!/innerHTML\s*=/.test(js));
  const css = readFileSync(new URL("../../web/style.css", import.meta.url), "utf8");
  const part = css.slice(css.indexOf("Studio: Goals room and the Deliverables shelf"));
  assert.ok(part.length > 1000);
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(part), "no hard-coded colours");
});

test("Today room: every deliverable and timeline row gets Done and Trash (Trash with Undo), and they go to the server, not a client-side hide", () => {
  const goals = readFileSync(new URL("../../web/studio-goals.js", import.meta.url), "utf8");
  const studio = readFileSync(new URL("../../web/studio.js", import.meta.url), "utf8");
  assert.match(goals, /export function closeBtn\(kind, title\)/);
  assert.match(goals, /`Mark \$\{title\} done` : `Trash \$\{title\}`/, "each icon button has its own accessible name");
  assert.match(goals, /ctx\.done\(t\)[\s\S]*ctx\.trash\(t\)/);
  assert.match(studio, /\/board\/tasks\/\$\{encodeURIComponent\(t\.sessionId\)\}\/\$\{encodeURIComponent\(t\.taskId \|\| t\.id\)\}\/\$\{action\}/);
  assert.match(studio, /\/exchanges\/\$\{encodeURIComponent\(id\)\}\/\$\{hide \? "hide" : "unhide"\}/);
  assert.match(studio, /offerUndo\(`Trashed[\s\S]*closeTask\(t, "restore"\)/, "Trash offers Undo, which restores on the server");
  assert.match(studio, /deliverablesShelf\(\{[^\n]*done: doneTask, trash: trashTask \}\)/);
});

test("the room strip scrolls when it overflows: wheel, edge hover, ‹ › buttons, arrow keys, and the current room kept in view", () => {
  const studio = readFileSync(new URL("../../web/studio.js", import.meta.url), "utf8");
  assert.match(studio, /rooms\.addEventListener\("wheel", [\s\S]*?\{ passive: false \}\)/, "a vertical wheel scrolls it sideways");
  assert.match(studio, /rooms\.addEventListener\("pointermove", [\s\S]*?e\.pointerType !== "mouse"/, "edge hover is mouse only (touch swipes natively)");
  assert.match(studio, /rooms\.addEventListener\("keydown", [\s\S]*?"ArrowLeft", "ArrowRight", "Home", "End"/);
  assert.match(studio, /nextRooms\.hidden = !right; prevRooms\.hidden = !left;/);
  assert.match(studio, /function keepRoomInView\(smooth\)/);
  assert.match(studio, /if \(st\.open\) requestAnimationFrame\(\(\) => \{ keepRoomInView\(false\); edgeRooms\(\); \}\)/, "on open, the current room's tab is brought into view");
  const css = readFileSync(new URL("../../web/style.css", import.meta.url), "utf8");
  assert.match(css, /@container ocbar \(max-width: 900px\)/, "a narrow bar shrinks the tools to icons so the rooms keep their space");
});
