import { test } from "node:test";
import assert from "node:assert/strict";
import { assembleStudio, dayStartIn, runFiled, runHeadline, trimHeadline, MAIN_ID } from "../../src/studio/index.ts";
import type { StudioInput, StudioRunIn } from "../../src/studio/index.ts";
import { titleOf } from "../../src/routines/runner.ts";

// 2026-12-27 16:30 UTC = 11:30 AM in New York.
const NOW = Date.UTC(2026, 11, 27, 16, 30);
const NY_MIDNIGHT = Date.UTC(2026, 11, 27, 5, 0);
const H = 3600_000;

function input(runs: StudioRunIn[], extra: Partial<StudioInput> = {}): StudioInput {
  return {
    main: { name: "Daebot" },
    bots: [
      { id: "b_scout", slug: "card-scout", name: "Card Scout", color: "#335577", department: "Cards and Wine", purpose: "finds deals" },
      { id: "b_chief", slug: "chief-of-staff", name: "Chief of Staff", color: "#775533", department: "Cards and Wine", purpose: "one short read a day" },
      { id: "b_deal", slug: "deal-desk", name: "Deal Desk", color: "#557733", purpose: "buy, offer or pass" },
    ],
    sessions: [], rows: [], pending: [], exchanges: [],
    chip: { mode: "off", model: "m" },
    now: NOW,
    dayStart: NY_MIDNIGHT,
    ...extra,
    runs,
  };
}

const scoutRun: StudioRunIn = { bot: "b_scout", routine: "r_1", name: "Daily card pick", at: NY_MIDNIGHT + 6.25 * H, status: "ok", model: true, threadId: "th_scout",
  result: "Card Scout - 2026-12-27 - Caleb Williams 2024 Panini Prizm #301 PSA 10 **Look for this card at $324 or less.** **Price:** $361 today; 5 sales in 7 days." };
const briefRun: StudioRunIn = { bot: "b_chief", routine: "r_2", name: "Daily brief", at: NY_MIDNIGHT + 7.5 * H, status: "ok", model: true, threadId: "th_brief", filed: 1,
  title: "Morning Brief — Sunday, December 27, 2026", result: "# Morning Brief — Sunday, December 27, 2026 Look for a [Caleb Williams card](https://example.com/x) at $324 or less. Wine: no pick." };
const yesterday: StudioRunIn = { bot: "b_scout", routine: "r_1", name: "Daily card pick", at: NY_MIDNIGHT - 18 * H, status: "ok", model: true, result: "Card Scout - 2026-12-26 - Old pick **Look.**" };
const heartbeatish: StudioRunIn = { bot: "b_deal", routine: "r_3", name: "Check", at: NY_MIDNIGHT + 9 * H, status: "idle", model: false, result: "nothing to do" };

test("routine runs that finished today count as done today; heartbeats and yesterday's runs do not", () => {
  const v = assembleStudio(input([scoutRun, briefRun, yesterday, heartbeatish]));
  assert.equal(v.today.runs, 2);
  assert.equal(v.today.completed, 2);
  assert.equal(v.today.filed, 1); // only the run that recorded its filing; the scout's record does not say
  assert.equal(v.today.since, NY_MIDNIGHT);
  assert.deepEqual(v.results.map((r) => r.name), ["Daily brief", "Daily card pick", "Daily card pick"]);
  assert.equal(v.brain.inMind, 1);
});

test("each bot carries its latest finding, its next timed run and a run in flight", () => {
  const v = assembleStudio(input([scoutRun, yesterday], {
    scheduled: [{ id: "r_1", name: "Daily card pick", bot: "b_scout", nextDueAt: NOW + 19 * H, enabled: true }, { id: "r_9", name: "Off", bot: "b_scout", nextDueAt: NOW + H, enabled: false }],
    runningRoutines: [{ bot: "b_deal", routine: "r_4", name: "Setup check", at: NOW - 60_000 }],
  }));
  const scout = v.bots.find((b) => b.id === "b_scout")!;
  assert.equal(scout.latest?.headline, "Caleb Williams 2024 Panini Prizm #301 PSA 10");
  assert.equal(scout.latest?.detail, "Look for this card at $324 or less.");
  assert.equal(scout.latest?.threadId, "th_scout");
  assert.deepEqual(scout.next, { name: "Daily card pick", at: NOW + 19 * H });
  const deal = v.bots.find((b) => b.id === "b_deal")!;
  assert.equal(deal.status, "working");
  assert.deepEqual(deal.running, { name: "Setup check", at: NOW - 60_000 });
  assert.equal(deal.latest, undefined);
  assert.equal(v.bots.find((b) => b.id === MAIN_ID)!.latest, undefined);
});

test("a failed run shows as the latest only when the bot has no good report; runs of deleted bots are dropped", () => {
  const fail: StudioRunIn = { bot: "b_scout", routine: "r_1", name: "Daily card pick", at: NOW - H, status: "error", model: true, result: "stopped by the 10-minute progress check" };
  const v = assembleStudio(input([scoutRun, fail, { ...briefRun, bot: "b_gone" }]));
  assert.equal(v.bots.find((b) => b.id === "b_scout")!.latest?.name, "Daily card pick");
  assert.equal(v.bots.find((b) => b.id === "b_scout")!.latest?.status, "ok");
  assert.equal(v.today.failed, 1);
  assert.equal(v.today.completed, 1);
  assert.equal(v.results.length, 2);
  assert.equal(v.results[0].filed, false);
});

test("headlines come from the run's own title, else from the reply's first bold or its date; a label-and-date title leads with the finding", () => {
  assert.deepEqual(runHeadline(briefRun), { headline: "Look for a Caleb Williams card at $324 or less", detail: "" });
  assert.equal(runHeadline({ status: "ok", result: "# Weekend Table: December 24 A bone-in leg of lamb, roasted and carved pink for the table. More." }).headline, "A bone-in leg of lamb, roasted and carved pink for the table");
  assert.equal(runHeadline({ status: "ok", result: "# Pick Scorecard - 2026-12-24 | Pick | Date picked | Price then | Price now |" }).headline, "Pick Scorecard · Dec 24");
  assert.equal(runHeadline({ status: "ok", result: "Now I have the verified sources. Let me compile the list. **Buy list for Dec 23** three cards today." }).headline, "Buy list for Dec 23");
  assert.equal(runHeadline({ status: "ok", result: "_(I couldn't confirm the claims below against a source in this chat.)_ MIND✓ #c62 Morning Brief - 2026-12-23 exists in MIND." }).headline, "Morning Brief · Dec 23");
  assert.equal(runHeadline({ status: "ok", result: "# Wine Investor: no pick this week **Why:** none is under the most to pay. [Evidence: 4 tool calls.]" }).headline, "Wine Investor: no pick this week");
  assert.equal(runHeadline({ status: "ok", result: "# Wine Investor: no pick this week **Why:** none is under the most to pay. [Evidence: 4 tool calls.]" }).detail, "Why: none is under the most to pay.");
});

test("filing is true when recorded or plainly said, unknown otherwise", () => {
  assert.equal(runFiled({ filed: 2 }), true);
  assert.equal(runFiled({ filed: 0, result: "filed in MIND" }), false);
  assert.equal(runFiled({ result: "Prices as of Dec 26. MIND✓ #c31 mind_remember create" }), true);
  assert.equal(runFiled({ result: "Hot Picks — 2026-12-23 filed in MIND. Three picks." }), true);
  assert.equal(runFiled({ result: "Look for this card at $324 or less." }), undefined);
});

test("the owner's day starts at local midnight in the routine's time zone", () => {
  assert.equal(dayStartIn("America/New_York", NOW), NY_MIDNIGHT);
  assert.equal(dayStartIn("Not/AZone", NOW), NOW - 24 * H);
});

test("a run's title is the first plain line of its reply", () => {
  assert.equal(titleOf("# Weekend Table: December 24\n\nA bone-in leg of lamb."), "Weekend Table: December 24");
  assert.equal(titleOf("**MIND✓ #c22**\nCard Scout - 2026-12-27 - [Caleb Williams](https://x.y) PSA 10\nmore"), "Card Scout - 2026-12-27 - Caleb Williams PSA 10");
  assert.equal(titleOf(""), "");
});

test("a headline drops the bot's own name and date in front", () => {
  assert.equal(trimHeadline("Card Scout - 2026-12-27 - Caleb Williams 2024 Panini Prizm #301 PSA 10", "Card Scout"), "Caleb Williams 2024 Panini Prizm #301 PSA 10");
  assert.equal(trimHeadline("Wine Investor: no pick this week", "Wine Investor"), "No pick this week");
  assert.equal(trimHeadline("Morning Brief — Sunday, December 27, 2026", "Chief of Staff"), "Morning Brief — Sunday, December 27, 2026");
  assert.equal(trimHeadline("Card Scout - ok", "Card Scout"), "Card Scout - ok");
});

test("a label the reply repeats straight away is said once", () => {
  assert.equal(runHeadline({ title: "", result: "No pick No pick today. The only card with enough recent sales did not pass the price check.", status: "ok" }).headline.startsWith("No pick today"), true);
  assert.equal(runHeadline({ title: "No pick today", result: "No pick today. Prices were too high.", status: "ok" }).headline, "No pick today");
});
