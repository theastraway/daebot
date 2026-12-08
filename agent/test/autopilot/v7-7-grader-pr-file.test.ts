// v7.7 (Dec 8 2026): the grader reads a pending pr's file. parseResult strips FILE blocks from the deliverable, so EarthMind 4aaac7cb
// (a code fix) was held at 3.5 and 4/10 in the Dec 8 08:00 cycle for "only describes the work ... the execution lane has no file content
// to push": the grader could never see the code the lane would commit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PR_FILE_GRADE_MAX, gradePrompt, prFileSection } from "../../src/autopilot/quality.ts";
import { parseResult } from "../../src/autopilot/core.ts";
import { pendingOf } from "../../src/autopilot/cycle.ts";

const AUTH_JS = "export function requireKey(req) {\n  return Boolean(req.headers['x-mind-key']);\n}\n";
const reply = (kind: string, withFile: boolean, body = "Adds the X-MIND-Key check.") => [
  "# Auth step 1", "Real write-up of the change. ".repeat(10),
  "```autopilot", "RESULT: done", "SUMMARY: auth middleware",
  "EXECUTE", `kind: ${kind}`, "title: Add X-MIND-Key middleware", "repo: theastraway/earthmind", "path: api/_lib/auth.js", `body: ${body}`,
  "```",
  ...(withFile ? ["<<<FILE api/_lib/auth.js>>>", AUTH_JS.trimEnd(), "<<<END FILE>>>"] : []),
].join("\n");

test("v7.7: the grader prompt carries the pr file the lane will commit (FILE blocks are stripped from the deliverable)", () => {
  const text = reply("pull request", true);
  const res = parseResult(text);
  assert.doesNotMatch(res.body, /requireKey/, "the deliverable body still has no file (unchanged v7.4 behaviour)");
  const pending = pendingOf(text);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].kind, "pr", "kind aliases are normalized");
  assert.equal(pending[0].content, AUTH_JS);
  assert.equal(pending[0].fromBody, false);
  const p = gradePrompt({ company: "EarthMind", title: "Auth step 1", body: res.body, pending });
  assert.match(p, /PENDING PR FILES/);
  assert.match(p, /theastraway\/earthmind:api\/_lib\/auth\.js/);
  assert.match(p, /return Boolean\(req\.headers\['x-mind-key'\]\);/);
  assert.match(p, /it IS the work, not a description of it/);
  assert.match(p, /PENDING EXECUTE STEPS/, "the v7.1 pending section is still there");
});

test("v7.7: a pr with no FILE block shows the body the lane would commit, and says so", () => {
  const pending = pendingOf(reply("pr", false));
  assert.equal(pending[0].fromBody, true);
  const s = prFileSection(pending);
  assert.match(s, /NO <<<FILE>>> block/);
  assert.match(s, /Adds the X-MIND-Key check\./);
  assert.match(prFileSection([{ kind: "pr", title: "t", repo: "o/r", path: "a.js", content: "  " }]), /NO FILE in the reply/);
});

test("v7.7: no pr step, no section; non-pr steps carry no content; a long file is cut with a note", () => {
  assert.equal(prFileSection([{ kind: "routine", title: "x" }]), "");
  const todo = pendingOf(["```autopilot", "RESULT: done", "SUMMARY: x", "EXECUTE", "kind: todo", "title: Follow up", "body: do it", "```"].join("\n"));
  assert.equal(todo[0].content, undefined);
  assert.equal(gradePrompt({ company: "C", title: "t", body: "b", pending: todo }).includes("PENDING PR FILES"), false);
  const big = "a".repeat(PR_FILE_GRADE_MAX + 50);
  const s = prFileSection([{ kind: "pr", title: "Big", repo: "o/r", path: "b.md", content: big }]);
  assert.match(s, new RegExp(`file cut at ${PR_FILE_GRADE_MAX} characters`));
  assert.ok(s.length < PR_FILE_GRADE_MAX + 1000);
});
