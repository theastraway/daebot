// Autopilot v7.11 (Dec 9 2026): the v7.10 tidy pass still closed new post copy as "duplicate" on Bright Harbor, Acme, Astra HQ and MIND,
// because generic titles ("Post to LinkedIn", "Draft X post") to the same channel matched even when the drafts were different posts,
// and a number on one side only ("Post to X - Dec 11, post 1 of 2" vs "Post to X") was ignored.
// Two approvals are duplicates only when the action, the target AND (when both have real copy) the draft match.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sameAction, sameDecision, sameDraft } from "../../src/autopilot/decisions.ts";

const CREATIVE = "MIND Creative Studio is live. Upload a brief, pick a brand kit and get on-brand images, captions and a posting plan in one place. Every asset is saved to your MIND so the next campaign starts where the last one ended.";
const DEVAPI = "The MIND Developer API is open. One key gives your agent memory, documents, to-dos and contacts over REST, the same tools Claude uses through MCP. Docs and examples at m-i-n-d.ai/developer.";
const LENSES = "MIND answers every question through 6 query lenses: facts, people, decisions, timeline, documents and open work. Ask once and see each angle side by side instead of digging through notes.";

test("sameDraft: different post copy under the same generic title is a different decision", () => {
  assert.equal(sameDraft(CREATIVE, DEVAPI), false);
  assert.equal(sameDecision({ action: "Post to LinkedIn", to: "/company/mind", draft: CREATIVE }, { action: "Post to LinkedIn", to: "/company/mind", draft: DEVAPI }), false);
  assert.equal(sameDecision({ action: "Post to X", to: "@mind", draft: LENSES }, { action: "Post to X", to: "@mind", draft: CREATIVE }), false);
});

test("sameDraft: the same copy, lightly edited or with a link changed, is still a duplicate", () => {
  const edited = CREATIVE.replace("is live", "is now live").replace("in one place", "all in one place") + " https://m-i-n-d.ai/studio";
  assert.equal(sameDraft(CREATIVE, edited), true);
  assert.equal(sameDecision({ action: "Post to LinkedIn", to: "/company/mind", draft: CREATIVE }, { action: "Post to LinkedIn", to: "/company/mind", draft: edited }), true);
});

test("sameDraft: empty or very short drafts fall back to action and target", () => {
  assert.equal(sameDraft("", CREATIVE), true);
  assert.equal(sameDraft("**", "**"), true);
  assert.equal(sameDraft(undefined, undefined), true);
  assert.equal(sameDecision({ action: "Publish blog article", to: "", draft: "" }, { action: "Publish blog article on Globex site", to: "", draft: "**" }), true);
});

test("sameAction: a number on one side only is a different ask", () => {
  assert.equal(sameAction("Post to X - Dec 11, post 1 of 2", "Post to X"), false);
  assert.equal(sameDecision({ action: "Post to X — Dec 11, post 2 of 2", to: "@theastraway", draft: "**" }, { action: "Post to X", to: "@theastraway", draft: "" }), false);
  assert.equal(sameAction("Post to X - Dec 11, post 1 of 2", "Post to X - Dec 11, post 1 of 2"), true, "same numbers still match");
});

test("real Dec 9 wrong closures stay apart", () => {
  assert.equal(sameDecision(
    { action: "Post to Instagram (@brightharbor) and mirror on Threads (@brightharbor)", to: "", draft: "Ladder check: a $4,600 entry with a stop under the weekly low and two targets. We size the trade before we pick it, and we log every fill so the review is honest." },
    { action: "Post to Instagram (@brightharbor) and mirror on Threads (@brightharbor)", to: "", draft: "Two levels we are watching this week, $4,700 above and $4,400 below. Whichever breaks first sets the plan; until then we wait and let price come to us." },
  ), false);
  assert.equal(sameDecision(
    { action: "Draft X post", to: "@acmeai (X)", draft: "First line of every Acme reply is the answer, not a greeting. Here is why short first lines win more replies from busy founders this quarter." },
    { action: "Draft X post", to: "@acmeai (X)", draft: "Evening slot playbook: three questions Acme asks before it books a call, so your calendar only fills with buyers who are ready to talk." },
  ), false);
});
