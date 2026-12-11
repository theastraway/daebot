// Company autopilot, KPI targets (Dec 10 2026): Bright Harbor's snapshot said "every measured KPI is on target" at 2 visits against a 1,000
// goal. Feed KPIs had no target, and the goals document's weekly KPI table (the one with a current-value column) was never read because a
// "Goal | KPI | Target | Date" table came first. These tests hold feed KPIs to the goals document's targets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyGoalTargets, compareGoals, goalRows, kpiBrief, noPriorityLine, parseTarget, priorityOf, snapshotDoc, statusOf } from "../../src/autopilot/kpi.ts";
import type { KpiSnapshot, KpiValue } from "../../src/autopilot/kpi.ts";

const NOW = Date.parse("2026-12-10T22:00:00Z");

// The shape of Bright Harbor's real "Company goals" document (MIND ef6aa118), trimmed.
const WICK_GOALS = `# Company goals

## Goals for the next 90 days (to 2027-02-27)

| Goal | KPI | Target | Date |
|------|-----|--------|------|
| G1 — Decision unblock | Number of Sam decisions resolved (of ~17 in the go-live packet) | All 17 resolved | 2026-12-31 |
| G5 — Stage-0 launch gates judged | Visits ≥ 1,000 on \`/\` AND calculator use rate ≥ 25% AND signup rate ≥ 5% of calculator users | All three met or not-met adjudicated | 2027-02-27 |

## Weekly KPIs

| KPI | Current value | Target | Source |
|-----|--------------|--------|--------|
| Unique visits to \`/\` | UNKNOWN | 1,000 cumulative (then judge conversion) | No funnel report run |
| Calculator use rate (% of visits) | UNKNOWN | ≥ 25% | No funnel report run |
| Signup rate (% of calculator users) | UNKNOWN | ≥ 5% | No funnel report run |
| Forward paper test days logged | 0 (stopped Oct 23) | 30 consecutive | Morning brief Nov 29 |
| Live revenue | $0 | $0 (checkout closed) | MIND "Revenue" |
`;

const feed = (key: string, label: string, value: number | null): KpiValue => ({ key: `feed_${key}`, label, value, display: value === null ? "could not be read" : String(value), target: "per the goals document", source: "wickandedge.com KPI feed (read-only)" });
const site: KpiValue = { key: "site", label: "Public site up", value: 1, display: "1 of 1 up", target: "all 1 up", ok: true, source: "https://wickandedge.com/" };
const snapOf = (values: KpiValue[]): KpiSnapshot => ({ at: NOW, company: "WickAndEdge", values, errors: [] });
// The live Dec 10 snapshot 7f8723f9: 2 visits, 0 calculator users, 0 signups.
const WICK_LIVE = snapOf([site, feed("visits", "Home page visits, last 7 days", 2), feed("calculator_users", "Calculator users, last 7 days", 0), feed("signups", "Waitlist signups, last 7 days", 0)]);

test("goalRows prefers the weekly KPI table (it has a current-value column) over a goals table listed first", () => {
  const rows = goalRows(WICK_GOALS);
  assert.equal(rows[0].kpi, "Unique visits to `/`");
  assert.equal(rows[0].target, "1,000 cumulative (then judge conversion)");
  assert.equal(rows.length, 5);
  // a document with only a goals table still reads it
  assert.equal(goalRows(WICK_GOALS.split("## Weekly KPIs")[0])[0].kpi, "Number of Sam decisions resolved (of ~17 in the go-live packet)");
});

test("parseTarget reads the number a target starts with, and nothing from a target that does not", () => {
  assert.deepEqual(parseTarget("1,000 cumulative (then judge conversion)"), { op: ">=", value: 1000, pct: false });
  assert.deepEqual(parseTarget("≥ 25%"), { op: ">=", value: 25, pct: true });
  assert.deepEqual(parseTarget(">= 5%"), { op: ">=", value: 5, pct: true });
  assert.deepEqual(parseTarget("≤2 by Feb 27, each with a decision doc"), { op: "<=", value: 2, pct: false });
  assert.deepEqual(parseTarget("10 by 2027-03-31"), { op: ">=", value: 10, pct: false });
  assert.deepEqual(parseTarget("100 waitlist signups, unknown today"), { op: ">=", value: 100, pct: false });
  assert.deepEqual(parseTarget("5 or fewer"), { op: "<=", value: 5, pct: false });
  assert.deepEqual(parseTarget("$0 while free-only stands"), { op: "<=", value: 0, pct: false }, "a zero target means none");
  assert.deepEqual(parseTarget("2.5k"), { op: ">=", value: 2500, pct: false });
  for (const none of ["baseline by Jan 15, then set with owner", "UNKNOWN — owner to set", "All 17 resolved", "", "Signed-off by counsel"]) assert.equal(parseTarget(none), undefined, none);
});

test("2 visits against a 1,000 target is OFF target, and the snapshot no longer says every KPI is on target", () => {
  const snap = applyGoalTargets(WICK_LIVE, WICK_GOALS);
  const by = Object.fromEntries(snap.values.map((v) => [v.key, v]));
  assert.equal(by.feed_visits.ok, false);
  assert.equal(by.feed_visits.behindBy, "998 short");
  assert.equal(by.feed_visits.target, "1,000 cumulative", "remarks in parentheses stay in the goals document");
  assert.equal(by.feed_visits.goal, "Unique visits to `/`");
  assert.equal(statusOf(by.feed_visits), "behind (998 short)");
  // calculator use rate: 0 of 2 visits = 0% against >= 25%: behind by 25 points
  assert.equal(by.feed_calculator_users.ok, false);
  assert.equal(by.feed_calculator_users.behindBy, "25 points short");
  assert.match(by.feed_calculator_users.display, /^0 = 0% of 2 home page visits$/);
  // signup rate of calculator users with 0 calculator users: cannot be judged yet, and says so (never "on target")
  assert.equal(by.feed_signups.ok, undefined);
  assert.equal(by.feed_signups.judged, false);
  assert.match(by.feed_signups.display, /rate not judged yet: 0 calculator users/);
  assert.equal(statusOf(by.feed_signups), "not judged yet (no data for the rate)");
  assert.equal(by.feed_signups.display, "0 (rate not judged yet: 0 calculator users)");
  // the original snapshot is not mutated
  assert.equal(WICK_LIVE.values[1].ok, undefined);

  const checks = compareGoals(snap, WICK_GOALS);
  assert.match(checks[0].line, /^Unique visits to `\/`: measured 2 .*; BEHIND by 998 short$/);
  assert.match(checks[2].line, /goal target ≥ 5%; not judged yet \(no data for the rate\)$/);
  assert.match(checks[1].line, /^Calculator use rate \(% of visits\): measured 0 = 0% of 2 .*BEHIND by 25 points short$/);
  assert.equal(checks[1].kpi?.key, "feed_calculator_users", "the rate row is answered by the numerator, not by visits");
  assert.equal(checks[2].kpi?.key, "feed_signups");

  const pri = priorityOf(snap, checks);
  assert.ok(pri, "a KPI behind target gives a priority");
  assert.equal(pri!.key, "kpi:feed_visits", "top of the funnel first");
  assert.equal(pri!.role, "cmo");
  assert.match(pri!.line, /^Goal "Unique visits to `\/`" is behind: measured 2 against a target of 1,000 cumulative \(gap: 998 short\), so today/);
  assert.match(pri!.task, /^Grow home page visits toward the goal \(2 in the last 7 days vs a target of 1,000 cumulative\): one no-spend move/);
  assert.match(pri!.done, /exactly as the KPI snapshot states them/);
  assert.match(pri!.done, /written as the ESTIMATE line the card gives/);

  const doc = snapshotDoc(snap, "2026-12-10 17:00", checks, pri, []);
  assert.match(doc, /\| Home page visits, last 7 days \| 2 \| 1,000 cumulative \| behind \(998 short\) \|/);
  assert.match(doc, /\| Calculator users, last 7 days \| 0 = 0% of 2 home page visits \| ≥ 25% \| behind \(25 points short\) \|/);
  assert.ok(!doc.includes("Every measured KPI is on target"));
  assert.match(kpiBrief(snap, pri), /Home page visits, last 7 days: 2; target 1,000 cumulative; BEHIND by 998 short/);
});

test("a feed at or above its target is on target; rates are judged on the numbers", () => {
  const snap = applyGoalTargets(snapOf([feed("visits", "Home page visits, last 7 days", 1200), feed("calculator_users", "Calculator users, last 7 days", 360), feed("signups", "Waitlist signups, last 7 days", 12)]), WICK_GOALS);
  const by = Object.fromEntries(snap.values.map((v) => [v.key, v]));
  assert.equal(by.feed_visits.ok, true);
  assert.equal(by.feed_calculator_users.ok, true, "360 of 1200 = 30% >= 25%");
  assert.equal(by.feed_signups.ok, false, "12 of 360 = 3.3% < 5%");
  assert.equal(by.feed_signups.behindBy, "1.7 points short");
  assert.equal(priorityOf(snap, compareGoals(snap, WICK_GOALS))?.key, "kpi:feed_signups");
});

test("a feed KPI with no numeric target is measured, never called on target; an at-most target judges the other way", () => {
  const hook = `| KPI | Current value | Target |\n|---|---|---|\n| Free accounts created | UNKNOWN | baseline by Jan 15, then set with owner |\n| Paid subscribers | UNKNOWN | ≤ 3 |`;
  const snap = applyGoalTargets(snapOf([feed("free_accounts", "Free accounts created, last 7 days", 4), feed("paid_subscribers", "Paid subscribers, total", 5), feed("downloads", "Downloads, last 7 days", 7)]), hook);
  const by = Object.fromEntries(snap.values.map((v) => [v.key, v]));
  assert.equal(by.feed_free_accounts.ok, undefined);
  assert.equal(by.feed_free_accounts.target, "no target in the goals document");
  assert.equal(by.feed_downloads.judged, false);
  assert.equal(by.feed_paid_subscribers.ok, false);
  assert.equal(by.feed_paid_subscribers.behindBy, "2 over");
  const onlyFree = hook.split("\n").slice(0, 3).join("\n");
  const none = applyGoalTargets(snapOf([feed("free_accounts", "Free accounts created, last 7 days", 4)]), onlyFree);
  assert.equal(priorityOf(none, compareGoals(none, onlyFree)), undefined, "nothing behind and no goal without a source");
  assert.match(noPriorityLine(none), /^No measured KPI is behind its target\. Not judged yet \(no numeric target in the goals document, or no data for a rate\): Free accounts created, last 7 days/);
  assert.match(snapshotDoc(none, "x", [], undefined, []), /not judged \(no numeric target\)/);
  // internal KPIs only, all on target: the old line still holds
  assert.equal(noPriorityLine(snapOf([site])), "Every measured KPI is on target; plan from the goals as usual.");
});

test("an unreadable feed KPI is not judged, and a Measure-line goal (EarthMind) supplies a target too", () => {
  const em = `# Company goals\n\n## 3. First 100 people on the waitlist\nWhy: demand proof\nMeasure: 100 waitlist signups, unknown today\n`;
  const snap = applyGoalTargets(snapOf([feed("waitlist_signups", "Waitlist signups, last 7 days", 3), feed("visits", "Viewer visits, last 7 days", null)]), em);
  const by = Object.fromEntries(snap.values.map((v) => [v.key, v]));
  assert.equal(by.feed_waitlist_signups.ok, false);
  assert.equal(by.feed_waitlist_signups.behindBy, "97 short");
  assert.equal(by.feed_visits.ok, undefined);
  assert.equal(statusOf(by.feed_visits), "not read");
});
