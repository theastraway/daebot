import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain browser module
import { initials, personColor, mentionAt, mentionMatches, parseMentions, mergePeople, paletteItems, timeline, partOfDay, briefFor, PERSON_COLORS, QUICK_REPLIES, dropBrief, joinBrief, PHONE_DESKS, presenceText, byPresence } from "../../web/studio-plus.js";
// @ts-expect-error plain browser module
import { ROOMS, ALWAYS_ROOMS, FALLBACK_MS, PRESENCE_MS, REFRESH_MS, PAL, MORE_ROOM_HINT } from "../../web/studio.js";

const bots = [
  { id: "main", slug: "main", name: "Dae", purpose: "Your main Daebot", status: "idle" },
  { id: "b1", slug: "scout", name: "Scout", purpose: "Finds leads", status: "working", task: { title: "Find 40 leads" } },
  { id: "b2", slug: "quill", name: "Quill Writer", purpose: "Writes copy", status: "blocked" },
];
const people = [{ username: "maya.ortiz", label: "Maya Ortiz", role: "Design lead" }, { username: "sam", label: "Sam Lee" }];

test("initials and a stable colour per person", () => {
  assert.equal(initials("Maya Ortiz"), "MO");
  assert.equal(initials("sam"), "S");
  assert.equal(initials("jordan.k"), "JK");
  assert.equal(initials(""), "?");
  assert.equal(personColor("maya.ortiz"), personColor("maya.ortiz"));
  assert.ok(PERSON_COLORS.includes(personColor("anyone")));
});

test("@mention: finds the word being typed before the caret, and only after a space or the start", () => {
  assert.deepEqual(mentionAt("ask @sc", 7), { start: 4, q: "sc" });
  assert.deepEqual(mentionAt("@", 1), { start: 0, q: "" });
  assert.equal(mentionAt("mail me@example", 15), null);
  assert.equal(mentionAt("ask @scout now", 14), null);
});

test("@mention suggestions rank prefix matches over contains, bots and people together", () => {
  const m = mentionMatches("s", bots, people);
  assert.deepEqual(m.slice(0, 2).map((x: { label: string }) => x.label).sort(), ["Sam Lee", "Scout"]);
  assert.equal(mentionMatches("dae", bots, people)[0].id, "main");
  assert.equal(mentionMatches("zzz", bots, people).length, 0);
  assert.equal(mentionMatches("", bots, people, 3).length, 3);
});

test("parseMentions: bots by slug, name or first name; people by username, full name or first name; no duplicates", () => {
  assert.deepEqual(parseMentions("@scout and @dae please, cc @maya.ortiz and @Sam", bots, people), { bots: ["b1", "main"], people: ["maya.ortiz", "sam"] });
  assert.deepEqual(parseMentions("@quill @QuillWriter @mayaortiz @maya", bots, people), { bots: ["b2"], people: ["maya.ortiz"] });
  assert.deepEqual(parseMentions("email me@x.com", bots, people), { bots: [], people: [] });
});

test("mergePeople: teammates first, plus whoever shares threads with you, one row each", () => {
  const rows = mergePeople([{ username: "sam", label: "Sam Lee", addedAt: 1 }], [{ owner: { username: "Sam", label: "Sam" } }, { owner: { username: "lee", label: "Lee" } }, { owner: { username: "lee", label: "Lee" } }]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].username, "sam");
  assert.equal(rows[0].teammate, true);
  assert.equal(rows[0].sharedWithMe, 1);
  assert.deepEqual([rows[1].username, rows[1].teammate, rows[1].sharedWithMe], ["lee", false, 2]);
});

test("the command bar: bots and people first with no query; a query searches tasks too", () => {
  const view = { bots, tasks: [{ id: "t1", sessionId: "s1", title: "Build the pricing page", status: "in_progress", botName: "Forge" }] };
  const empty = paletteItems(view, people, ROOMS, "");
  assert.equal(empty[0].kind, "bot");
  assert.ok(!empty.some((x: { kind: string }) => x.kind === "task"), "no tasks without a query");
  const q = paletteItems(view, people, ROOMS, "pricing");
  assert.deepEqual(q.map((x: { kind: string }) => x.kind), ["task"]);
  assert.ok(paletteItems(view, people, ROOMS, "people").some((x: { kind: string; id: string }) => x.kind === "room" && x.id === "people"));
});

test("Today: the last day's task moves and bot talk, newest first; older rows drop out", () => {
  const now = Date.UTC(2026, 10, 30, 18);
  const view = {
    bots: [{ id: "b1", color: "#5ee0ff" }],
    tasks: [
      { id: "a", sessionId: "s", title: "Old", status: "ready_to_test", updatedAt: now - 2 * 86_400_000, bot: "b1", botName: "Scout" },
      { id: "b", sessionId: "s", title: "Leads", status: "in_progress", updatedAt: now - 60_000, bot: "b1", botName: "Scout" },
      { id: "c", sessionId: "s", title: "Brief", status: "ready_to_test", updatedAt: now - 120_000, bot: "b1", botName: "Scout" },
    ],
    meetings: [{ id: "x", a: "b1", b: "main", aName: "Scout", bName: "Dae", last: { from: "b1", fromName: "Scout", text: "done", at: now - 30_000 } }],
  };
  const rows = timeline(view, now);
  assert.deepEqual(rows.map((r: { verb: string }) => r.verb), ["told Dae", "is working on", "finished"]);
  assert.equal(rows[1].color, "#5ee0ff");
  assert.match(partOfDay(new Date(2026, 0, 1, 9).getTime()), /Morning/);
  assert.match(partOfDay(new Date(2026, 0, 1, 20).getTime()), /Evening/);
});

test("a teammate's brief names them, so Dae and the person read the same thing", () => {
  const p = { username: "maya.ortiz", label: "Maya Ortiz" };
  assert.match(briefFor(p, "Design the hero"), /^Task for Maya Ortiz \(@maya\.ortiz\)\..*Design the hero$/);
  assert.equal(briefFor(p, "hi", "message"), "Note for Maya Ortiz (@maya.ortiz): hi");
});

test("Studio 7 rooms: People and Today are always there; busy offices refresh faster; the palette keeps its keys", () => {
  for (const r of ["people", "today"]) { assert.ok(ROOMS.some((x: string[]) => x[0] === r)); assert.ok(ALWAYS_ROOMS.includes(r)); }
  assert.ok(FALLBACK_MS >= 30000, "the live feed carries changes; the poll is only a slow fallback");
  assert.ok(PRESENCE_MS >= FALLBACK_MS);
  for (const [k] of ROOMS) if (!ALWAYS_ROOMS.includes(k)) assert.ok(MORE_ROOM_HINT[k], `the More sheet explains ${k}`);
  assert.ok(REFRESH_MS > 0);
  assert.deepEqual(Object.keys(PAL).sort(), ["cyan", "green", "indigo", "orange", "pink", "purple", "teal", "yellow"]);
});

test("dropping a task on a desk: the new bot hears what it is, who had it and where it stopped", () => {
  const t = { title: "Find 40 leads", status: "stopped", question: "Which region?", bot: "b1", botName: "Scout" };
  const b = dropBrief(t, { id: "b2", name: "Quill" });
  assert.match(b, /^Take over this task: "Find 40 leads" \(waiting on you\)\. Scout had it\. It stopped on: "Which region\?"\./);
  assert.ok(!dropBrief({ ...t, status: "in_progress" }, { id: "b1", name: "Scout" }).includes("had it"), "no 'had it' when it is the same bot");
});

test("joining two bots' talk: the bot you address hears the other's name and the last word", () => {
  const m = { a: "b1", b: "main", aName: "Scout", bName: "Dae", last: { fromName: "Dae", text: "Go wider" } };
  assert.equal(joinBrief(m, "b1", "Try Ohio."), `I'm joining your conversation with Dae. The last word was Dae's: "Go wider". Try Ohio.`);
  assert.match(joinBrief({ ...m, last: undefined }, "main", "hi"), /^I'm joining your conversation with Scout\. hi$/);
  for (const k of ["question", "decision", "review"]) assert.ok(QUICK_REPLIES[k].length >= 2);
  assert.equal(PHONE_DESKS, 3);
});

test("presence words and order: online first, then away, then the most recently seen", () => {
  const ago = (t: number) => `${Math.round((1000 - t) / 60)}m ago`;
  assert.equal(presenceText({ state: "online" }, ago), "Online");
  assert.equal(presenceText({ state: "away", lastSeen: 900 }, ago), "Away");
  assert.equal(presenceText({ state: "offline", lastSeen: 880 }, ago), "Last seen 2m ago");
  assert.equal(presenceText({ state: "offline" }, ago), "Not seen on Daebot yet");
  assert.equal(presenceText(undefined, ago), "");
  const rows = [
    { label: "Zed", presence: { state: "offline", lastSeen: 5 } },
    { label: "Amy", presence: { state: "away" } },
    { label: "Bo", presence: { state: "online" } },
    { label: "Cy", presence: { state: "offline", lastSeen: 50 } },
    { label: "Al" },
  ];
  assert.deepEqual([...rows].sort(byPresence).map((r) => r.label), ["Bo", "Amy", "Cy", "Zed", "Al"]);
});
