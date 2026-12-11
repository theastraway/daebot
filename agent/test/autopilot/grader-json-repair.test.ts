// Company autopilot, Dec 11 2026 (Wick & Edge forced cycle 14, KPI card 6d7ad32f, draft be3fcc9e):
// 1. The grader wrote a full grade block with an unescaped quote inside one claim; JSON.parse failed and the card was parked as a
//    "grader error, not a content hold". The parser now repairs stray quotes before giving up.
// 2. The same verdict "corrected" a right "99.8% short" (measured 2 of 1,000) into "998 out of 1,000 (99.8% of target reached)".
//    The gate drops a correction that gives the KPI gap as the progress, so the revise pass cannot invert the plan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enforceGate, invertsMeasured, parseGrade, passes, repairJsonQuotes } from "../../src/autopilot/quality.ts";

// The grader's raw reply, verbatim.
const RAW = '```grade\n{"score": 7.5, "errors": [{"claim": "99.8% short", "correct": "998 out of 1,000 (99.8% of target reached)", "source": "MIND document 070b6a1d-3fc0-406c-b89f-6afd4ffe9a5e"}, {"claim": "Undetermined" (estimate for next week)", "correct": "Unverifiable due to lack of live data", "source": "MIND (no live metrics recorded)"}], "unverified": [{"claim": "NEXT_PUBLIC_SITE_LIVE is false"}, {"claim": "Social content delay (November plan drafts)"}], "reasons": ["Claim \'99.8% short\' is mathematically imprecise (MIND records 998 short)", "Estimate \'Undetermined\' lacks live data support", "Unverified claims missing direct MIND citations"]}\n```';

test("parseGrade reads a grade block whose claim holds an unescaped quote", () => {
  const g = parseGrade(RAW);
  assert.ok(g, "a verdict, not a grader error");
  assert.equal(g.errors.length, 2);
  assert.equal(g.errors[1].claim, 'Undetermined" (estimate for next week)');
  assert.equal(g.unverified.length, 2);
  assert.equal(g.score, 6, "factual errors still cap the score");
  assert.equal(g.rawScore, 7.5);
});

test("repairJsonQuotes leaves valid JSON alone and fixes only stray inner quotes", () => {
  const ok = '{"a": "x, y", "b": ["p", "q"], "c": 1, "d": {"e": "f"}}';
  assert.equal(repairJsonQuotes(ok), ok);
  assert.deepEqual(JSON.parse(repairJsonQuotes('{"claim": "he said "hi" twice", "n": 2}')), { claim: 'he said "hi" twice', n: 2 });
  assert.deepEqual(JSON.parse(repairJsonQuotes('{"claim": "a \\"quoted\\" word"}')), { claim: 'a "quoted" word' }, "escaped quotes kept");
  assert.equal(parseGrade('```grade\n{"score": 9, "errors": [], "unverified": [], "reasons": ["fine"]}\n```')?.score, 9);
  assert.equal(parseGrade("```grade\n{\"score\": 9, \"errors\": [\n```"), undefined, "a truncated block is still no verdict");
});

test("invertsMeasured: the gap given as progress is an inverted correction; gap wording and other numbers are not", () => {
  const m = { value: 2, target: 1000 };
  assert.equal(invertsMeasured({ claim: "99.8% short", correct: "998 out of 1,000 (99.8% of target reached)" }, m), true);
  assert.equal(invertsMeasured({ claim: "x", correct: "currently 998 unique visits" }, m), true);
  assert.equal(invertsMeasured({ claim: "x", correct: "998 short of the 1,000 target" }, m), false, "a gap word: a right correction");
  assert.equal(invertsMeasured({ claim: "x", correct: "measured 2 of 1,000" }, m), false);
  assert.equal(invertsMeasured({ claim: "x", correct: "reached 9980 impressions" }, m), false, "a different number");
  assert.equal(invertsMeasured({ claim: "x", correct: "998 reached" }, { value: 2 }), false, "no target known");
});

test("enforceGate drops the inverted correction, keeps the rest, and restores the score only when no error is left", () => {
  const g = parseGrade(RAW)!;
  const out = enforceGate(g, { body: "Measured 2 visits vs a target of 1,000 (99.8% short).", measured: { value: 2, target: 1000 } });
  assert.equal(out.errors.length, 1, "the real (if weak) second error stays");
  assert.equal(out.score, 6, "an error is left: still capped");
  assert.ok(out.reasons.some((r) => /contradicts the measure step/.test(r)));
  const only = parseGrade('```grade\n{"score": 8.5, "errors": [{"claim": "99.8% short", "correct": "998 out of 1,000 reached"}], "unverified": [], "reasons": []}\n```')!;
  assert.equal(only.score, 6);
  const fixed = enforceGate(only, { body: "Measured 2 visits vs a target of 1,000.", measured: { value: 2, target: 1000 } });
  assert.equal(fixed.errors.length, 0);
  assert.equal(fixed.score, 8.5);
  assert.equal(passes(fixed), true);
  const noMeasure = enforceGate(only, { body: "x" });
  assert.equal(noMeasure.errors.length, 1, "without the measure step nothing is dropped");
});
