import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain browser module
import { leadFind, elapsedText, tickText, propOf, readLook, clockText, whenText, nextText, dutyOf, onCall, dayLine, upcoming, roomPlan, roomSpan, FRESH_MS, OFF_MS } from "../../web/studio-hq.js";

// Times are built in local time so the tests read the same in any zone.
const at = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const NOW = at(2026, 12, 27, 11, 30); // a Sunday

test("HQ is the office unless the viewer picked the classic one; the URL can force either", () => {
  assert.equal(readLook("", null), "hq");
  assert.equal(readLook("", "classic"), "classic");
  assert.equal(readLook("?office=classic", "hq"), "classic");
  assert.equal(readLook("?a=1&office=hq", "classic"), "hq");
  assert.equal(readLook("?office=nope", "junk"), "hq");
});

test("times read like a person says them", () => {
  assert.equal(clockText(at(2026, 12, 27, 6, 15)), "6:15 AM");
  assert.equal(clockText(at(2026, 12, 27, 0, 5)), "12:05 AM");
  assert.equal(clockText(at(2026, 12, 27, 16, 0)), "4:00 PM");
  assert.equal(whenText(at(2026, 12, 27, 7, 30), NOW), "7:30 AM");
  assert.equal(whenText(at(2026, 12, 26, 6, 30), NOW), "yesterday 6:30 AM");
  assert.equal(whenText(at(2026, 12, 23, 21, 14), NOW), "Wed 9:14 PM");
  assert.equal(whenText(at(2026, 12, 12, 9, 0), NOW), "Dec 12");
  assert.equal(nextText(at(2026, 12, 27, 18, 0), NOW), "today 6:00 PM");
  assert.equal(nextText(at(2026, 12, 28, 6, 15), NOW), "tomorrow 6:15 AM");
  assert.equal(nextText(at(2026, 12, 30, 6, 30), NOW), "Wed 6:30 AM");
  assert.equal(nextText(at(2027, 1, 9, 6, 30), NOW), "Jan 9");
});

test("a desk's duty comes from real state only", () => {
  assert.equal(dutyOf({ id: "b", status: "working" }, NOW), "working");
  assert.equal(dutyOf({ id: "b", status: "blocked" }, NOW), "blocked");
  assert.equal(dutyOf({ id: "b", status: "idle", latest: { status: "ok", at: NOW - FRESH_MS + 1000 } }, NOW), "fresh");
  assert.equal(dutyOf({ id: "b", status: "idle", latest: { status: "ok", at: NOW - FRESH_MS - 1000 }, next: { at: NOW + 1 } }, NOW), "idle");
  // no schedule, no task, nothing for a week: off duty (a paused bot)
  assert.equal(dutyOf({ id: "b", status: "idle", lastSeen: NOW - OFF_MS - 1, latest: { status: "ok", at: NOW - OFF_MS - 1 } }, NOW), "off");
  assert.equal(dutyOf({ id: "main", status: "idle" }, NOW), "idle");
});

const view = (o: Record<string, unknown> = {}) => ({
  bots: [{ id: "main", name: "Daebot", status: "idle" }, { id: "b1", name: "Card Scout", status: "idle" }, { id: "b2", name: "Deal Desk", status: "working", running: { name: "Setup check", at: NOW } }],
  results: [
    { id: "a", bot: "b3", botName: "Weekend Planner", name: "Father and son weekend", at: at(2026, 12, 27, 11, 1), status: "ok" },
    { id: "b", bot: "b4", botName: "Chief of Staff", name: "Daily brief", at: at(2026, 12, 27, 7, 30), status: "ok" },
    { id: "c", bot: "b1", botName: "Card Scout", name: "Daily card pick", at: at(2026, 12, 27, 6, 15), status: "ok" },
    { id: "d", bot: "b5", botName: "Wine Investor", name: "Wine pick", at: at(2026, 12, 26, 6, 30), status: "ok" },
  ],
  today: { completed: 3, since: at(2026, 12, 27, 0, 0) },
  needsYou: [],
  scheduled: [{ name: "Weekly scorecard", botName: "Chief of Staff", nextDueAt: at(2026, 12, 27, 18, 0) }, { name: "Old", botName: "X", nextDueAt: NOW - 3_600_000 }],
  ...o,
});

test("the day line says what happened today, who is at work and what runs next", () => {
  assert.deepEqual(dayLine(view(), NOW), [
    "3 reports in today from Weekend Planner, Chief of Staff and Card Scout",
    "1 at work now: Deal Desk (Setup check)",
    "Next: Chief of Staff, Weekly scorecard, today 6:00 PM",
  ]);
});

test("a quiet day still explains itself: the last report and the next run, never zeros", () => {
  const quiet = view({ bots: [{ id: "b1", name: "Card Scout", status: "idle" }], results: [{ id: "d", botName: "Wine Investor", at: at(2026, 12, 26, 6, 30), status: "ok" }], today: { completed: 0, since: at(2026, 12, 27, 0, 0) } });
  const line = dayLine(quiet, NOW);
  assert.equal(line[0], "Quiet so far today. Last report: Wine Investor, yesterday 6:30 AM");
  assert.ok(line.every((p: string) => !/^0 /.test(p)));
  assert.deepEqual(dayLine(view({ results: [], scheduled: [], bots: [], today: { completed: 0 } }), NOW), ["No reports yet"]);
  assert.deepEqual(upcoming(view(), NOW).map((s: { name: string }) => s.name), ["Weekly scorecard"]);
  // a team with no schedule says so in words, and how to change it
  assert.deepEqual(dayLine(view({ results: [], scheduled: [], today: { completed: 0 } }), NOW), ["2 bots ready. Give one a daily job to start.", "1 at work now: Deal Desk (Setup check)"]);
});

test("the building: Manager office, then the Brain, then departments by size; room widths on a 12-column floor", () => {
  const plan = roomPlan({ departments: [
    { slug: "paused", name: "Paused", bots: ["a", "b"] },
    { slug: "manager-office", name: "Manager office", bots: ["main"] },
    { slug: "cards", name: "Cards and Wine", bots: ["c", "d", "e", "f", "g"] },
    { slug: "empty", name: "Empty", bots: [] },
    { slug: "wine", name: "Wine", bots: ["h", "i"] },
  ] });
  // every working room first (so they fit on one screen), then the Brain, then Paused
  assert.deepEqual(plan.map((r: { kind: string; dept?: { slug: string } }) => r.kind === "dept" ? r.dept!.slug : r.kind), ["manager-office", "cards", "wine", "brain", "paused", "board"]);
  assert.equal(roomSpan("brain", 0), 6);
  assert.equal(roomSpan("board", 0), 6);
  assert.equal(roomSpan("dept", 3), 9);
  assert.equal(roomSpan("dept", 1), 3);
  assert.equal(roomSpan("dept", 2), 6);
  assert.equal(roomSpan("dept", 5), 12);
});

test("a desk prop comes from the bot's own name or purpose, a mug when nothing matches", () => {
  assert.equal(propOf({ name: "Sommelier" }), "wine");
  assert.equal(propOf({ name: "Card Scout" }), "card");
  assert.equal(propOf({ name: "Travel Scout" }), "plane");
  assert.equal(propOf({ name: "Chief of Staff" }), "clipboard");
  assert.equal(propOf({ name: "Deal Desk" }), "tag");
  assert.equal(propOf({ name: "Wine Investor" }), "chart");
  assert.equal(propOf({ name: "Card Collection Manager" }), "binder");
  assert.equal(propOf({ name: "Quinn", purpose: "Triage new TCPA claims" }), "mug");
});

test("a running job says how long it has run, from its real start time", () => {
  const t = Date.parse("2026-12-27T17:30:00Z");
  assert.equal(elapsedText("2026-12-27T17:29:40Z", t), "under a minute so far");
  assert.equal(elapsedText("2026-12-27T17:26:00Z", t), "4 min so far");
  assert.equal(elapsedText("2026-12-27T16:05:00Z", t), "1 h 25 min so far");
  assert.equal(elapsedText(t - 7 * 60_000, t), "7 min so far");
  assert.equal(elapsedText("not a time", t), "");
});

test("the line over the floor leads with today's newest real finding, and says nothing on a day without one", () => {
  const v = view({ results: [{ id: "a", botName: "Card Scout", headline: "Caleb Williams 2024 Panini Prizm #301 PSA 10", threadId: "t1", at: at(2026, 12, 27, 6, 15), status: "ok" }] });
  assert.deepEqual(leadFind(v, NOW), { text: "Card Scout: Caleb Williams 2024 Panini Prizm #301 PSA 10", threadId: "t1" });
  assert.equal(leadFind(view({ results: [{ id: "d", botName: "Wine Investor", headline: "x", at: at(2026, 12, 26, 6, 30), status: "ok" }] }), NOW), null);
});

test("tickText is a real stopwatch of the running job", () => {
  assert.equal(tickText(0), "0 s");
  assert.equal(tickText(247_000), "4 min 07 s");
  assert.equal(tickText(3_729_000), "1 h 02 min");
  assert.equal(tickText(-5), "");
  assert.equal(tickText(NaN), "");
});

test("a bot with a purpose and no timed routine is on call, not idle without a job", () => {
  const NOW = Date.now();
  const desk = { id: "deal", status: "idle", purpose: "Send it any card or bottle for sale", lastSeen: NOW - OFF_MS - 1 };
  assert.equal(onCall(desk), true);
  assert.equal(dutyOf(desk, NOW), "idle");
  assert.equal(onCall({ ...desk, next: { at: NOW + 1000 } }), false, "a timed routine means it is not on demand");
  assert.equal(onCall({ ...desk, department: "paused" }), false, "paused stays paused");
  assert.equal(onCall({ id: "b", purpose: "" }), false);
  assert.equal(dutyOf({ id: "b", status: "idle", lastSeen: NOW - OFF_MS - 1 }, NOW), "off", "no purpose: still no job yet");
  assert.equal(onCall({ id: "main" }), true);
});
