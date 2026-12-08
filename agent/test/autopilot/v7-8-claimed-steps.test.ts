// v7.8 (Dec 8 2026): AC² 85ae37e6 (Dec 8 16:00 ET) said "legal bot instructions appended" while its DAEBOT.md addition was only a plain code
// block (no EXECUTE instructions step). The grader passed it at 8.8, the lane ran only the routine_change, and the bot never changed. The
// work prompt now says an old "owner step" line in a card is outdated, and the grader is told which claimed changes have no pending step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { claimsSection, gradePrompt, unbackedClaims } from "../../src/autopilot/quality.ts";
import { RULES, parseResult } from "../../src/autopilot/core.ts";
import { pendingOf } from "../../src/autopilot/cycle.ts";

const AC2 = [
  "# Split the compliance check",
  "Legal bot instructions appended: the legal bot now runs one compliance check per brand.",
  "```text", "Per-brand compliance:", "Run the check for each brand separately.", "```",
  "The combined routine is paused below; the four per-brand routines go to the owner for approval.",
  "```autopilot", "RESULT: done", "SUMMARY: split", "EXECUTE", "kind: routine_change", "title: Pause the combined check", "routine: r_240f5481a6e1", "enabled: off", "```",
].join("\n");

test("v7.8: a claimed instructions append with no instructions step is listed for the grader", () => {
  const res = parseResult(AC2);
  const pending = pendingOf(AC2);
  assert.deepEqual(pending.map((s) => s.kind), ["routine_change"]);
  const u = unbackedClaims(res.body, pending);
  assert.equal(u.length, 1);
  assert.match(u[0], /Legal bot instructions appended/);
  const p = gradePrompt({ company: "AC²", title: "Update legal DAEBOT.md", body: res.body, pending });
  assert.match(p, /CLAIMED CHANGES/);
  assert.match(p, /pending steps of kind routine_change/);
  assert.match(p, /NO pending instructions step/);
});

test("v7.8: with a pending instructions step, the claim is not flagged", () => {
  const withStep = AC2.replace(/```$/, ["EXECUTE", "kind: instructions", "title: Append per-brand check", "bot: legal", "body: Run the check for each brand separately.", "```"].join("\n"));
  const pending = pendingOf(withStep);
  assert.ok(pending.some((s) => s.kind === "instructions"));
  assert.deepEqual(unbackedClaims(parseResult(withStep).body, pending), []);
  assert.doesNotMatch(claimsSection(parseResult(withStep).body, pending), /NO pending instructions step/);
});

test("v7.8: an owner step or a proposal is not a claim", () => {
  assert.deepEqual(unbackedClaims("Owner step: the CEO's instructions are locked, so the text below is to append by hand.\nProposed DAEBOT.md addition below."), []);
});

test("v7.8: the grader always gets the claimed-changes rule, even with no EXECUTE steps", () => {
  const p = gradePrompt({ company: "X", title: "t", body: "Plain research." });
  assert.match(p, /this deliverable has NO EXECUTE steps/);
  assert.doesNotMatch(p, /PENDING EXECUTE STEPS/);
});

test("v7.8: the work prompt says an old owner-step line about instructions is outdated, and code blocks are not applied", () => {
  assert.match(RULES, /that line is outdated: emit the EXECUTE block/);
  assert.match(RULES, /text in a code block is not applied/);
});
