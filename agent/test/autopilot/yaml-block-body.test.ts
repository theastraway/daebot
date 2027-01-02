// Company autopilot, Jan 2 2027 (MIND to-do 113bc032): mind-for-science#12, the first PR the MIND for Science loop opened, began its
// description with a lone "|" and indented every line by two spaces: the QA bot wrote "body: |" YAML-style and the parser kept it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseApprovals, unYamlBlock } from "../../src/autopilot/core.ts";
import { parseExecute } from "../../src/autopilot/execute.ts";

test("unYamlBlock drops a lone block marker and the shared indent; leaves other text alone", () => {
  assert.deepEqual(unYamlBlock(["|", "  ## CSS fixes", "", "  - one", "    - nested"]), ["## CSS fixes", "", "- one", "  - nested"]);
  assert.deepEqual(unYamlBlock([">-", "\tA", "\tB"]), ["A", "B"]);
  assert.deepEqual(unYamlBlock(["Two fixes | both CSS", "  indented"]), ["Two fixes | both CSS", "  indented"]);
  assert.deepEqual(unYamlBlock([]), []);
  assert.deepEqual(unYamlBlock(["|"]), []);
});

test("parseExecute: a pr body written 'body: |' reaches the PR without the marker or the indent", () => {
  const reply = ["```autopilot", "RESULT: done", "SUMMARY: s", "EXECUTE", "kind: pr", "title: CSS fix", "repo: theastraway/mind-for-science", "path: app/static/style.css",
    "body: |", "  ## CSS Accessibility Fixes", "", "  - `--red` changed", "```"].join("\n");
  const [s] = parseExecute(reply);
  assert.equal(s.body, "## CSS Accessibility Fixes\n\n- `--red` changed");
});

test("parseExecute: an ordinary one-line or multi-line body is unchanged", () => {
  const reply = ["EXECUTE", "kind: doc", "title: Note", "body: First line", "  second line kept as written", "```"].join("\n");
  assert.equal(parseExecute(reply)[0].body, "First line\n  second line kept as written");
});

test("parseApprovals: a draft written 'draft: |' loses the marker and the indent", () => {
  const reply = ["APPROVAL NEEDED", "action: Approve the CSS change", "to: owner", "draft: |", "  ## CSS Accessibility Fixes", "  Two fixes.", "why: it touches the live app", "```"].join("\n");
  const [a] = parseApprovals(reply);
  assert.equal(a.draft, "## CSS Accessibility Fixes\nTwo fixes.");
});
