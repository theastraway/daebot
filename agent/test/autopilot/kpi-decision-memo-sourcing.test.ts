// Dec 14 2026: the decision-memo KPI card (owner decisions waiting) carries a sourcing brief: figures only from the KPI snapshot or a
// record opened this turn, contacts only from the company CRM, counts that add up (AC2 dd766b8f, MIND 330f56d0, client b4669fbb).
import { test } from "node:test";
import assert from "node:assert/strict";
import { withHonesty } from "../../src/autopilot/cycle.ts";
import { decisionsHonesty, feedHonesty, priorityOf } from "../../src/autopilot/kpi.ts";
import type { KpiSnapshot } from "../../src/autopilot/kpi.ts";

const dec = { key: "decisions", label: "Owner decisions waiting", value: 131, display: "131", target: "5 or fewer (the daily top 5)", ok: false, behindBy: "126 over", source: "approval queue on the board" };

test("the decisions brief quotes the snapshot and requires sourced figures, CRM-only contacts and counts that add up", () => {
  const h = decisionsHonesty(dec as any);
  assert.match(h, /Owner decisions waiting: 131; target 5 or fewer \(the daily top 5\); gap 126 over\. Quote them exactly so\./);
  assert.match(h, /price, fee, load time, storage size/);
  assert.match(h, /re-checked against its source in this turn, never copied/);
  assert.match(h, /"unknown, owner to confirm"/);
  assert.match(h, /only when the company CRM record you opened in this turn holds it/);
  assert.match(h, /"contact: not in the CRM"/);
  assert.match(h, /Counts must add up/);
  // Dec 14 16:00 ET holds: AC2 4575d9c6 ("~230 MB/month", "335-hour-old blocker"), Astra AI e0038bb0 (queue items with no to-do id)
  assert.match(h, /Ages, durations and rates are figures too/);
  assert.match(h, /computed from a created_at or a reading in a record you opened in this turn/);
  assert.match(h, /Name a queue or board item only with its to-do id/);
  assert.ok(h.length < 2000, "fits the 5000-char card description with room to spare");
});

test("priorityOf gives the decisions KPI card its brief; a grade card gets none", () => {
  const snap = { at: 0, values: [dec] } as unknown as KpiSnapshot;
  const p = priorityOf(snap, [])!;
  assert.equal(p.key, "kpi:decisions");
  assert.equal(p.role, "ceo");
  assert.equal(p.honesty, decisionsHonesty(dec as any));
  const grade = { key: "grade", label: "Average quality grade", value: 7, display: "7/10", target: "8/10 or better", ok: false, source: "board" };
  const g = priorityOf({ at: 0, values: [grade] } as unknown as KpiSnapshot, [])!;
  assert.equal(g.key, "kpi:grade");
  assert.equal(g.honesty, undefined);
});

test("a feed card still gets the feed brief, not the decisions one", () => {
  const v = { key: "feed_visits", label: "Viewer visits, last 7 days", value: 8, display: "8", target: "1,000 cumulative", ok: false, behindBy: "992 short", source: "feed" };
  assert.equal(priorityOf({ at: 0, values: [v] } as unknown as KpiSnapshot, [])?.honesty, feedHonesty(v as any));
});

test("withHonesty adds the brief to an older decisions card and swaps yesterday's count for today's", () => {
  const old = "KPI: Owner decisions waiting is behind\n\nUse only the company's own records (and the snapshot).\n\nDefinition of done: Three one-page decision memos";
  const h = decisionsHonesty(dec as any);
  const once = withHonesty(old, h)!;
  assert.ok(once.includes(h));
  assert.equal(withHonesty(once, h), undefined);
  const h2 = decisionsHonesty({ ...dec, value: 134, display: "134", behindBy: "129 over" } as any);
  const swapped = withHonesty(once, h2)!;
  assert.ok(swapped.includes("Owner decisions waiting: 134") && !swapped.includes("Owner decisions waiting: 131"));
  assert.match(swapped, /Definition of done: Three one-page decision memos/);
});
