// Company autopilot, Dec 15 2026 08:12 ET (MIND to-do ad781f8e): EarthMind's KPI fix card b1f572b6 was graded 10/10 and still held for one
// "unverified" source, "viewer.html". The plan's fallback said "rename `landing.html` to `index.html` and `index.html` to `viewer.html`":
// viewer.html is the file the plan would create, so it was never going to be in the company MIND or repo. A rename/move/copy target and a
// file the text says it will create or add are not citations.
import { test } from "node:test";
import assert from "node:assert/strict";
import { citedSources } from "../../src/autopilot/quality.ts";

// The EarthMind plan line, verbatim (held draft de84d014).
const EARTHMIND = "- If the current host (Vercel/static server) does not support custom root routing without a config change, the alternative is to rename `landing.html` to `index.html` and `index.html` to `viewer.html` in the repo, update the landing page links accordingly, and commit";

test("a rename target is not a cited source; the files being renamed still are", () => {
  const c = citedSources(EARTHMIND);
  assert.ok(!c.paths.includes("viewer.html"), "viewer.html is the file the plan would create");
  assert.ok(c.paths.includes("landing.html"), "the file being renamed is a real file and stays cited");
  assert.ok(c.paths.includes("index.html"));
});

test("move, copy and create/add targets are skipped too", () => {
  assert.deepEqual(citedSources("Move the draft into `docs/archive/old-plan.md` after approval.").paths, []);
  assert.deepEqual(citedSources("Copy the table as docs/kpi/weekly.csv").paths, []);
  assert.deepEqual(citedSources("Create a new file `app/pricing.html` with the three tiers.").paths, []);
  assert.deepEqual(citedSources("Then add `public/robots-staging.txt` to the repo.").paths, []);
});

test("a path cited elsewhere stays cited even when it is also a target in another line", () => {
  const c = citedSources("Source: docs/plan.md (the Dec 12 plan).\nAfter approval, rename `draft.md` to `docs/plan.md`.");
  assert.ok(c.paths.includes("docs/plan.md"));
  assert.ok(c.paths.includes("draft.md"));
});

test("ordinary citations are unchanged", () => {
  const c = citedSources("Figures from docs/kpi/snapshot.md and app/landing.html (title, meta, footer). Added to the board as to-do 5728e761.");
  assert.deepEqual(c.paths.sort(), ["app/landing.html", "docs/kpi/snapshot.md"]);
  assert.ok(c.ids.includes("5728e761"));
});
