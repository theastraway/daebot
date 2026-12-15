// Company autopilot, Dec 15 2026 16:00 ET (MIND to-do a241e86c): the citation check held two deliverables the grader had verified. MIND's
// .dmg.sig report (97a8a2ea, 10/10) tested two feed URLs and then used their bare file names; EarthMind's auth doc (bc585994, 8.5/10) said a
// file was planned and not yet created. Neither is a company document the deliverable rests on. The lines are verbatim from the held drafts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { QUEUE_MAX, RUBRIC, citedSources, queueSection } from "../../src/autopilot/quality.ts";
import { withReading } from "../../src/autopilot/cycle.ts";

const FEEDS = [
  "| Standard electron-updater feed | `download.m-i-n-d.ai/download/latest-mac.yml` | **HTTP 404** \u2014 file does not exist | [#c22] |",
  "| Windows feed for comparison | `download.m-i-n-d.ai/download/windows-latest.json` | Returns JSON with a `signature` field |",
  "4. **Standard electron-updater feed (`latest-mac.yml`) returns HTTP 404** [#c22].",
  "5. The Windows feed at `windows-latest.json` includes a `signature` field [#c23].",
].join("\n");
const PLANNED = "File `docs/auth-schema.md` (planned deliverable, not yet created) with the full Neon table definitions. Source: [#c49] implementation plan step 6.";

test("the bare name of a file whose URL the text gives is the live file, not a company document", () => {
  assert.deepEqual(citedSources(FEEDS).paths, []);
  assert.deepEqual(citedSources("Feed: https://cdn.example.com/a/feed.json?x=1. Then feed.json was parsed.").paths, []);
});

test("without the URL the same name is still a cited source, and a foldered path is never excused by a URL", () => {
  assert.deepEqual(citedSources("The numbers come from latest-mac.yml.").paths, ["latest-mac.yml"]);
  assert.deepEqual(citedSources("See https://example.com/x/plan.md. Source: docs/plan.md").paths, ["docs/plan.md"]);
});

test("a file the text says is not created yet is not cited", () => {
  assert.deepEqual(citedSources(PLANNED).paths, []);
  assert.deepEqual(citedSources("`docs/a.md` does not exist yet; docs/b.md is not yet written; docs/c.md, to be created in step 2").paths, []);
});

test("the gate still catches invented sources", () => {
  assert.deepEqual(citedSources("Based on seo/audit_homepage.md and ux/feedback_october.md (planned posts: 5).").paths, ["seo/audit_homepage.md", "ux/feedback_october.md"]);
  assert.deepEqual(citedSources("Source: docs/auth-schema.md, section 2.\n" + PLANNED).paths, ["docs/auth-schema.md"], "cited as a source on another line");
});

test("rubric: a claim about the present state is checked at the live source, not taken from an old MIND record", () => {
  assert.ok(RUBRIC.includes("A MIND record only proves what was true on its date"));
});

// Same cycle, MIND decision memo dfefc2eb: passed 9/10 while asking the owner to bulk-approve two packets the board had split and closed on
// Dec 12, and reporting 131 waiting when the snapshot read 126 (the reopened card still carried the older "KPI:" line).
test("queue: a packet that is not on the waiting list is an error; a cut list asks for a lookup first", () => {
  const row = { id: "969bf73c-5016-4eb6-9094-d958c6df5e9e", status: "blocked", title: "Other decisions: clear blocked - 2 items" };
  assert.match(queueSection([row]), /not waiting here was closed, split or decided[^\n]*list it as an error/);
  assert.ok(!/this list is cut/.test(queueSection([row])));
  assert.match(queueSection(Array.from({ length: QUEUE_MAX + 1 }, () => row)), /after looking it up on the board, because this list is cut/);
});

test("withReading: a reopened card carries this cycle's number and snapshot, and only those lines change", () => {
  const card = "KPI: Owner decisions waiting is behind: measured 131 against 5.\n\nKPI snapshot: MIND document 50376956-7977-4ccb-bcac-c16c3d2cb1e8.\n\nDefinition of done: three memos.";
  const next = withReading(card, "Owner decisions waiting is behind: measured 126 against 5 ($& kept).", "3c1a17fd-3773-4364-9fe2-423b16233cf0")!;
  assert.equal(next, "KPI: Owner decisions waiting is behind: measured 126 against 5 ($& kept).\n\nKPI snapshot: MIND document 3c1a17fd-3773-4364-9fe2-423b16233cf0.\n\nDefinition of done: three memos.");
  assert.equal(withReading(next, "Owner decisions waiting is behind: measured 126 against 5 ($& kept).", "3c1a17fd-3773-4364-9fe2-423b16233cf0"), undefined);
  assert.equal(withReading("An older card with no reading.", "x", "y"), undefined);
});
