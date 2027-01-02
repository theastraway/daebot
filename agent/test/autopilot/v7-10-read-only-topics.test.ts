// Autopilot v7.10 (Jan 2 2027, MIND loop graded D in week 1): the narrowed MIND "Compliance check" routine prompt only READS pages
// (Terms of Service, refund page, homepage), but the lane read those topic words as money/legal/public-site acts and sent the change
// to the owner 5 times (Dec 18 to Jan 2). Each ask had no "to", so the owner batch gate bounced it into another Fix and re-queue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { executionLane, promptOutward } from "../../src/autopilot/execute.ts";
import type { ExecStep } from "../../src/autopilot/execute.ts";
import { namedRecipient } from "../../src/autopilot/gate.ts";

// The exact prompt from MIND approval to-do 02c37b25 (cycle:2027-01-02T08).
const MIND_COMPLIANCE = `Compliance check — one area per week. Do exactly one of these by the Monday week number (1-5):
- Week 1: Terms of Service — compare live page (m-i-n-d.ai/terms) against last approved version in MIND. Report mismatches or "all clear".
- Week 2: Privacy Policy — compare live page (m-i-n-d.ai/privacy) against last approved version. Report mismatches or "all clear".
- Week 3: Cookie notice and refund policy — check live cookie banner and refund page exist and are linked from footer. Report findings or "all clear".
- Week 4: New data uses or public claims — scan the site homepage and /about for claims that need legal review. Report or "all clear".
- Week 5 (if month has one): Filings or renewals due in 60 days — query MIND for upcoming deadlines. Report or "none due".

Stop after one area. Output 3 lines max. If action needed, end with an APPROVAL NEEDED block (action:, to:, why:, draft:). Never reach a real person, publish, spend, deploy or sign.`;

const change = (body: string): ExecStep => ({ kind: "routine_change", title: "Compliance check narrowed to one area per week", routine: "r_f2d1b972a06b", body });

test("v7.10: the MIND read-only Compliance check prompt is internal: the lane applies it", () => {
  assert.equal(promptOutward(MIND_COMPLIANCE), false);
  assert.equal(executionLane(change(MIND_COMPLIANCE), { company: "MIND" }).lane, "execute");
});

test("v7.10: a read clause's topic is dropped, an act in the same clause is not", () => {
  assert.equal(promptOutward("Check the refund policy is linked from the footer. File a MIND entry."), false);
  assert.equal(promptOutward("Check the refund policy and refund the customer."), true, "refund as an act stays outward");
  assert.equal(promptOutward("Check the pricing page: do the tiers still say $19/$49?"), true, "a price stays money");
  assert.equal(promptOutward("Review the homepage and email the summary to the team."), true, "email stays outward");
  assert.equal(promptOutward("Scan the homepage and post the findings to LinkedIn."), true);
  assert.equal(promptOutward("Compare the Terms of Service page with MIND and countersign the agreement."), true, "countersign stays legal");
});

test("v7.10: a clause that edits the thing it names is checked in full", () => {
  assert.equal(promptOutward("Check the homepage and update the headline."), true);
  assert.equal(promptOutward("Rewrite the refund policy page."), true);
  assert.equal(promptOutward("Fix the Terms of Service wording on m-i-n-d.ai."), true);
  assert.equal(promptOutward("Update the homepage copy."), true, "no read verb: nothing is dropped");
  assert.equal(promptOutward("Visit m-i-n-d.ai and sign up a new account."), true, "signing up is an act on the public site");
  assert.equal(promptOutward("Check the pricing page and submit the form."), true);
});

test("v7.10: a lane refusal of the company's own routine names the owner as recipient, so the owner gate keeps it", () => {
  // the shape cycle.ts now writes when the lane refuses a routine change with no "to"
  assert.equal(namedRecipient(`owner (approves a change to routine "r_f2d1b972a06b" on the legal bot)`, "MIND"), true);
  assert.equal(namedRecipient("", "MIND"), false, "what it wrote before: bounced as 'no named recipient'");
});
