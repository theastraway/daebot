// Company autopilot, goal target in the heading (Jan 2 2027, to-do 77540f14): MIND's goals document says "## 1. Grow MIND to 1,000 paying
// users" with a "Measure:" line that names what is counted but no number. The target was read from the Measure line only, so 0 paying
// accounts was "not judged", owner decisions was the only KPI behind, and every MIND cycle for a week worked on decision memos (scorecard D).
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyGoalTargets, compareGoals, goalRows, headingTarget, priorityOf } from "../../src/autopilot/kpi.ts";
import type { KpiSnapshot, KpiValue } from "../../src/autopilot/kpi.ts";

const NOW = Date.parse("2027-01-02T13:00:00Z");

// The shape of MIND's real "Company goals" document (98bbfd9d), trimmed.
const MIND_GOALS = `# Company goals

## 1. Grow MIND to 1,000 paying users
- Why: It is the chief aim for MIND.
- Measure: Stripe-paying MIND accounts, excluding comped accounts. Current count: unknown (Stripe read was dark).

## 2. Activate and retain new signups
- Measure: Share of new signups who upload a first document, run a first query, and return within 7 days. Current rates: unknown.
`;

// Astra HQ's goal about MIND users, with only client-revenue feeds: must stay unjudged.
const ASTRA_GOALS = `# Company goals

## 3. Support MIND growth to 1,000 paying users
- Measure: paying MIND users from Stripe. Last trusted snapshot: about 13 active paying subscriptions.
`;

const feed = (key: string, label: string, value: number): KpiValue => ({ key: `feed_${key}`, label, value, display: String(value), target: "per the goals document", source: "KPI export (read-only)" });
const decisions: KpiValue = { key: "decisions", label: "Owner decisions waiting", value: 124, display: "124", target: "5 or fewer (the daily top 5)", ok: false, behindBy: "119 over", source: "board" };
const snapOf = (company: string, values: KpiValue[]): KpiSnapshot => ({ at: NOW, company, values, errors: [] });

test("headingTarget reads the number a goal heading aims at, and nothing from a heading without one", () => {
  assert.equal(headingTarget("Grow MIND to 1,000 paying users"), "1,000 paying users");
  assert.equal(headingTarget("Reach $10k MRR"), "$10k MRR");
  for (const none of ["Activate and retain new signups", "Two active pilot research users", "Make MIND the memory layer for agents"]) assert.equal(headingTarget(none), undefined, none);
});

test("a Measure line with no number takes the heading's target; a Measure line with a number keeps its own", () => {
  const rows = goalRows(MIND_GOALS);
  assert.equal(rows[0].target, "1,000 paying users");
  assert.match(rows[1].target, /^Share of new signups/);
  assert.equal(goalRows("## 1. Grow to 1,000 users\n- Measure: 500 by March\n")[0].target, "500 by March");
});

test("MIND: 0 paying accounts is BEHIND 1,000, and today's priority is growth, not decision memos", () => {
  const snap = applyGoalTargets(snapOf("MIND", [feed("paying_accounts", "Paying accounts", 0), feed("mrr_usd", "MRR (USD)", 5), feed("signups_7d", "Signups, last 7 days", 11), decisions]), MIND_GOALS);
  const paying = snap.values.find((v) => v.key === "feed_paying_accounts")!;
  assert.equal(paying.ok, false);
  assert.equal(paying.target, "1,000 paying users");
  assert.equal(paying.behindBy, "1,000 short");
  // the people-count target is never put against the money feed
  assert.equal(snap.values.find((v) => v.key === "feed_mrr_usd")!.judged, false);
  const p = priorityOf(snap, compareGoals(snap, MIND_GOALS))!;
  assert.equal(p.key, "kpi:feed_paying_accounts");
  assert.match(p.line, /Goal "Grow MIND to 1,000 paying users" is behind/);
});

test("a people-count target is never judged against a revenue feed (Astra HQ keeps its decisions priority)", () => {
  const snap = applyGoalTargets(snapOf("AstraHQ", [feed("client_revenue_billed_30d", "Client revenue billed, last 30 days", 0), feed("client_revenue_paid_30d", "Client revenue paid, last 30 days", 0), decisions]), ASTRA_GOALS);
  assert.ok(snap.values.filter((v) => v.key.startsWith("feed_")).every((v) => v.judged === false));
  assert.equal(priorityOf(snap, compareGoals(snap, ASTRA_GOALS))!.key, "kpi:decisions");
});
