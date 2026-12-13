// Company autopilot, Dec 13 2026: live public counts come from the page, read in the same turn, never from the company MIND.
// Astra AI's decision memo (card 54fbe6a8, held draft 1cbed607) stated "LinkedIn verified at 174 followers" and "X @theastraway, 82 posts".
// Both came from the company MIND, whose graph keeps every past reading of a profile side by side (LinkedIn 174 as of Nov 29, then 176-179;
// X 78, 82 and 90 posts). The rework "checked" them against the same MIND and the grader, reading the live pages (179 and 90), held the memo
// at 6/10 twice. These tests hold the rule in both the first-draft rules and the rework brief.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIVE_COUNT_RULE, RULES, reworkBrief, workPrompt } from "../../src/autopilot/core.ts";
import type { BoardItem } from "../../src/autopilot/core.ts";

const card: BoardItem = {
  id: "54fbe6a8-f60d-4bad-9ee1-5ebb52d18e27", title: "Cut owner decisions waiting from 103 to 5: one-page memos with a recommended pick for the top 3",
  status: "in_progress", priority: "high", createdAt: 0, spec: {},
  auto: {
    kind: "work", role: "ceo", value: 5, effort: 2, attempts: 1, kpi: "kpi:decisions",
    grade: { score: 6, errors: 2, unverified: 0, passed: false, attempt: 2, reasons: ["error: LinkedIn verified at 174 followers -> LinkedIn company page shows 179 followers"] },
  },
};

test("the live-count rule says where a public count must come from, and that MIND holds past readings", () => {
  assert.match(LIVE_COUNT_RULE, /followers, subscribers, posts/);
  assert.match(LIVE_COUNT_RULE, /company MIND holds past readings/);
  assert.match(LIVE_COUNT_RULE, /Never take such a count from MIND or from an earlier draft/);
  assert.match(LIVE_COUNT_RULE, /web_fetch/);
  assert.match(LIVE_COUNT_RULE, /or leave the number out/);
});

test("first drafts get the live-count rule", () => {
  assert.ok(RULES.includes(LIVE_COUNT_RULE));
  const p = workPrompt({ name: "Astra AI" } as never, card, { cycle: "cycle:2026-12-13T16" });
  assert.ok(p.includes(LIVE_COUNT_RULE));
});

test("a rework gets the live-count rule next to the grader's corrections, so it does not re-check a count against MIND", () => {
  const b = reworkBrief(card, "# Memo\nLinkedIn (verified at 174 followers)");
  assert.ok(b.includes(LIVE_COUNT_RULE));
  assert.match(b, /174 followers -> LinkedIn company page shows 179 followers/);
  assert.ok(b.indexOf(LIVE_COUNT_RULE) > b.indexOf("Rules for the rework:"));
});
