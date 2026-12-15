// Dec 15 2026 16:00 ET (MIND to-do a241e86c): the receipt gate's "(I couldn't confirm this)" marks sat inside posts and emails queued for
// owners to send, and cost EarthMind's KPI card 990a3d4d its grade. They are lifted out of the copy; the sentences go to the grader and the Why.
import { test } from "node:test";
import assert from "node:assert/strict";
import { UNCONFIRMED_LEAD, UNCONFIRMED_MARK, markUnconfirmed } from "../../src/kernel/receipt.ts";
import { parseApprovals, parseResult } from "../../src/autopilot/core.ts";
import { parseExecute } from "../../src/autopilot/execute.ts";
import { gradePrompt } from "../../src/autopilot/quality.ts";
import { liftUnconfirmed } from "../../src/autopilot/unconfirmed.ts";

// Wick & Edge, card 23316b61, verbatim shape: the post is a fence nested in the deliverable's own fence.
const POST = "The site is deployed and accessible now at wickandedge.com. The calculator works in your browser.";
const DELIVERABLE = `\`\`\`markdown\n# Plan: grow home page visits\n\n### Draft: LinkedIn post\n\n\`\`\`\n${POST}\n\`\`\`\n\nMeasured: 2 visits.\n\`\`\``;

test("the kernel's own marks come out exactly: the copy is what the author wrote", () => {
  const marked = markUnconfirmed(DELIVERABLE, ["deployed"]).text;
  assert.ok(marked.includes(UNCONFIRMED_MARK), "the nested fence reads as chat text to the receipt gate (the bug's cause)");
  const l = liftUnconfirmed(marked);
  assert.equal(l.text, DELIVERABLE);
  assert.deepEqual(l.claims, ["The site is deployed and accessible now at wickandedge.com"]);
});

test("table rows, several marks on a line, the lead line, and clean text", () => {
  const row = markUnconfirmed("| Yonkers | 200k pop |", ["200k"]).text;
  assert.deepEqual(liftUnconfirmed(row), { text: "| Yonkers | 200k pop |", claims: ["Yonkers | 200k pop"] });
  assert.deepEqual(liftUnconfirmed(`Fine. A is live ${UNCONFIRMED_MARK}. B is done ${UNCONFIRMED_MARK}! End.`), { text: "Fine. A is live. B is done! End.", claims: ["A is live", "B is done"] });
  assert.equal(liftUnconfirmed(`${UNCONFIRMED_LEAD}\n\n# Title`).text, "\n# Title");
  assert.deepEqual(liftUnconfirmed("plain  text \n"), { text: "plain  text \n", claims: [] });
});

test("parseResult: a clean body, and the marked sentences beside it", () => {
  const r = parseResult(`\`\`\`markdown\n# Plan\n\nThe site is live ${UNCONFIRMED_MARK}. It has a calculator.\n\`\`\`\n\`\`\`autopilot\nRESULT: done\nSUMMARY: The site is live ${UNCONFIRMED_MARK}\n\`\`\``);
  assert.equal(r.status, "done");
  assert.ok(!r.body.includes("couldn't confirm") && !r.summary.includes("couldn't confirm"));
  assert.ok(r.unconfirmed?.includes("The site is live"));
  assert.equal(parseResult("```markdown\n# Plan\n\nOk.\n```\n```autopilot\nRESULT: done\nSUMMARY: ok\n```").unconfirmed, undefined);
});

test("parseApprovals: the draft is clean to send and the Why says what was not confirmed", () => {
  const [a] = parseApprovals(`APPROVAL NEEDED\nAction: Email draft to Monevator\nTo: editor@example.com\nDraft: Hello,\nOur calculator is live ${UNCONFIRMED_MARK}.\nWhy: ${"first outreach ".repeat(40)}`);
  assert.equal(a.draft, "Hello,\nOur calculator is live.");
  assert.match(a.why, /NOT CONFIRMED against a source, check before approving: "Our calculator is live"/, "kept even when the Why is long");
  const [b] = parseApprovals("APPROVAL NEEDED\nAction: Email draft to Monevator\nTo: editor@example.com\nDraft: Hello\nWhy: first outreach");
  assert.equal(b.why, "first outreach");
});

test("parseExecute: a document or file body carries no marks", () => {
  const s = parseExecute(`EXECUTE\nKind: doc\nTitle: Posting plan\nBody: The page is live ${UNCONFIRMED_MARK}.`);
  assert.equal(s.length, 1);
  assert.ok(!JSON.stringify(s).includes("couldn't confirm"));
});

test("gradePrompt: the grader gets the sentences to check, only when there are some", () => {
  const p = gradePrompt({ company: "Co", title: "Plan", body: "text", unconfirmed: ["The site is live"] });
  assert.match(p, /SENTENCES TO CHECK FIRST[^\n]*\n- The site is live/);
  assert.ok(!gradePrompt({ company: "Co", title: "Plan", body: "text" }).includes("SENTENCES TO CHECK FIRST"));
});
