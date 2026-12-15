// Company autopilot, Dec 15 2026 08:12 ET (MIND to-do ad781f8e): MIND's decision-memo card dfefc2eb was held at 7.5/10. Two of its six
// "unverified" findings were the grader's own blind spots, not the memo's:
// - The KPI snapshot document read "Owner decisions waiting | 131 (was 134)". The memo quoted "(was 134)", and the grader, whose MEASURED
//   block came from kpiBrief without the "(was N)", wrote "MEASURED data shows only '131' with no parenthetical".
// - The memo's receipt markers (SURFACE✓ #c11) number tool calls in the author's turn; the grader called them "fictional references not
//   from this turn's tool calls" instead of checking the claims.
import { test } from "node:test";
import assert from "node:assert/strict";
import { kpiBrief, snapshotDoc } from "../../src/autopilot/kpi.ts";
import type { KpiSnapshot, KpiValue } from "../../src/autopilot/kpi.ts";
import { gradePrompt, measuredSection, RUBRIC } from "../../src/autopilot/quality.ts";

const decisions = (value: number): KpiValue => ({
  key: "decisions", label: "Owner decisions waiting", value, display: String(value), target: "5 or fewer (the daily top 5)",
  source: "approval queue on the board", ok: false, behindBy: `${value - 5} over`,
} as KpiValue);

const snap = (v: KpiValue): KpiSnapshot => ({ company: "MIND", at: Date.parse("2026-12-15T13:12:00Z"), values: [v], errors: [] } as unknown as KpiSnapshot);

const PREV = { at: Date.parse("2026-12-14T21:12:00Z"), values: [{ key: "decisions", value: 134 }] };

test("the grader's MEASURED facts carry the same '(was N)' the snapshot document shows", () => {
  const s = snap(decisions(131));
  const doc = snapshotDoc(s, "2026-12-15 08:12", [], undefined, [], PREV);
  assert.match(doc, /\| Owner decisions waiting \| 131 \(was 134\) \|/);
  const brief = kpiBrief(s, undefined, "50376956-7977-4ccb-bcac-c16c3d2cb1e8", PREV);
  assert.match(brief, /- Owner decisions waiting: 131 \(was 134\); target 5 or fewer/);
  assert.match(measuredSection(`This cycle: ${brief}`), /131 \(was 134\)/);
});

test("no '(was N)' when there is no earlier snapshot or the value did not change", () => {
  const s = snap(decisions(131));
  assert.doesNotMatch(kpiBrief(s, undefined), /was/);
  assert.doesNotMatch(kpiBrief(s, undefined, undefined, { at: 0, values: [{ key: "decisions", value: 131 }] }), /was/);
  assert.doesNotMatch(kpiBrief(s, undefined, undefined, { at: 0, values: [{ key: "decisions", value: null }] }), /was/);
});

test("the rubric tells the grader a receipt marker is the author's tool call: neither proof nor a fabrication", () => {
  assert.match(RUBRIC, /receipt marker \(SURFACE✓ #c12, MIND✓ #c3\) numbers a tool call in the AUTHOR's own turn/);
  assert.match(RUBRIC, /a #c id missing from your turn is never a finding/);
  assert.match(RUBRIC, /check it yourself as above \(fetch the vendor page, query the company MIND\)/);
  const p = gradePrompt({ company: "MIND", title: "Cut owner decisions waiting from 131 to 5", done: "three memos", body: "MIND Pro $249/mo [SURFACE✓ #c11]", flags: [] });
  assert.ok(p.includes("neither proof nor a fabrication"), "the rule reaches the grader's prompt");
});
