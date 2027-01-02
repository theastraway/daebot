// Company autopilot, Jan 2 2027 (MINDforScience forced cycle 01:25 ET, card d9ae9a22, held draft 4ffa566a at 9.3/10): the only
// "unverified" finding was a fee the author had already marked UNVERIFIED FROM PRIMARY SOURCE (the state site returned 503). The rubric
// says such a claim is an honest gap, not unverified, and the grader said "properly marked UNVERIFIED" itself. Dropped in code now.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enforceGate, markedByAuthor } from "../../src/autopilot/quality.ts";
import type { Grade } from "../../src/autopilot/quality.ts";

const MFS = "2.4% card processing fee ($1 min) — properly marked UNVERIFIED FROM PRIMARY SOURCE because wyobiz.wyo.gov and sos.wyo.gov return 503 (SURFACE✓ #c4)";

test("markedByAuthor: a claim the author labeled UNVERIFIED, UNKNOWN or ESTIMATE", () => {
  assert.equal(markedByAuthor(MFS), true);
  assert.equal(markedByAuthor("Q1 signups 40-60, labeled ESTIMATE by the author"), true);
  assert.equal(markedByAuthor("Paying users: marked as UNKNOWN (no Stripe access)"), true);
  assert.equal(markedByAuthor("Pilot lab count flagged `UNVERIFIED` in the memo"), true);
});

test("markedByAuthor: a claim stated as fact, or one that should have been marked, stays unverified", () => {
  assert.equal(markedByAuthor("2.4% card processing fee ($1 min), no source"), false);
  assert.equal(markedByAuthor("2.4% fee is not marked UNVERIFIED although no source confirms it"), false);
  assert.equal(markedByAuthor("The 40% figure should be marked UNVERIFIED"), false);
  assert.equal(markedByAuthor("the status field is marked unverified in lower case by the grader"), false);
  assert.equal(markedByAuthor(""), false);
});

test("enforceGate: the Jan 2 MfS 9.3/10 memo passes; a real unverified claim beside it still holds", () => {
  const g: Grade = { score: 9.3, errors: [], unverified: [{ claim: MFS }], reasons: [] };
  const out = enforceGate(g, { body: "memo" });
  assert.equal(out.unverified.length, 0);
  assert.ok(out.reasons.some((r) => /already marked UNVERIFIED or UNKNOWN/.test(r)), JSON.stringify(out.reasons));
  const mixed = enforceGate({ ...g, unverified: [{ claim: MFS }, { claim: "NIGMS pays $300k a year" }] }, { body: "memo" });
  assert.deepEqual(mixed.unverified.map((u) => u.claim), ["NIGMS pays $300k a year"]);
});
