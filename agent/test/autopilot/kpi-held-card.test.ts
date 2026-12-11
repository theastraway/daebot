// Company autopilot, Dec 11 2026: the KPI growth card the quality gate held.
// Bright Harbor and a second sample company planned "Grow home page visits toward the goal" on Dec 10 18:00 ET. The grader held both plans
// (6/10): it marked the plan's own headline number (from the KPI snapshot) a factual error, and the next-week forecast the definition of
// done asks for an unverified claim. The held card then sat "blocked" for good and no new KPI card was planned ("already on the board"),
// so the behind-target KPI was never worked again. These tests hold the fix: held cards come back for a revision, and the grader gets the
// measure step's numbers as checked facts and reads a labeled forecast as an estimate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { heldRetryLine, kpiCardFor, MAX_ATTEMPTS } from "../../src/autopilot/core.ts";
import type { AutoSpec, BoardItem } from "../../src/autopilot/core.ts";
import { gradePrompt, measuredSection, RUBRIC } from "../../src/autopilot/quality.ts";
import { windowOf } from "../../src/autopilot/kpi.ts";

const NOW = Date.parse("2026-12-11T17:00:00Z");
const H = 60 * 60_000;
const EVERY = 20 * H;
const KEY = "kpi:feed_visits";
const card = (id: string, status: BoardItem["status"], auto: Partial<AutoSpec>, ageH = 23): BoardItem => ({
  id, title: "Grow home page visits toward the goal", status, createdAt: NOW - ageH * H, auto: { kind: "work", kpi: KEY, ...auto }, spec: {},
});
const heldGrade = { score: 6, errors: 1, unverified: 1, passed: false, attempt: 2, reasons: ["error: Current progress: 2 unique visits", "unverified: Projected 50-100 additional visits"] };

test("a KPI card the gate held, with attempts left, is reopened instead of blocking the KPI for good", () => {
  const held = card("held-1", "blocked", { attempts: 1, grade: heldGrade, draftDoc: "draft-1" });
  const got = kpiCardFor([held], KEY, NOW, EVERY);
  assert.equal(got?.action, "reopen");
  assert.equal(got?.item.id, "held-1");
});

test("an open or in-progress KPI card is kept; a recent done card is kept; an old done card is not", () => {
  for (const st of ["open", "in_progress"] as const) assert.equal(kpiCardFor([card("x", st, {})], KEY, NOW, EVERY)?.action, "keep");
  // Dec 12 2026 (kpi-must-delegate.test.ts): a card its bot blocked on an input is reopened (it does the no-spend work possible and
  // files the input as an owner ask). Before, it was "kept" and the KPI was never worked again (EarthMind, Dec 10-11).
  assert.equal(kpiCardFor([card("o", "blocked", { attempts: 1, last: "blocked: NEEDS OWNER: partner list" })], KEY, NOW, EVERY)?.action, "reopen");
  assert.equal(kpiCardFor([card("d", "done", {}, 5)], KEY, NOW, EVERY)?.action, "keep");
  assert.equal(kpiCardFor([card("d", "done", {}, 30)], KEY, NOW, EVERY), undefined);
  // a passed grade on a blocked card is not a gate hold
  // (inside the interval: it is prepared and waiting on the owner; after it, a new move is planned for the still-behind KPI)
  assert.equal(kpiCardFor([card("p", "blocked", { attempts: 1, grade: { ...heldGrade, passed: true } }, 5)], KEY, NOW, EVERY)?.action, "keep");
});

test("a held card out of attempts stops counting after the planning interval, so a fresh card is planned", () => {
  const spent = card("s", "blocked", { attempts: MAX_ATTEMPTS, grade: heldGrade }, 30);
  assert.equal(kpiCardFor([spent], KEY, NOW, EVERY), undefined);
  // Dec 12 2026 must-delegate rule: a spent card no longer blocks the KPI for the rest of the interval; a fresh card is planned now.
  assert.equal(kpiCardFor([{ ...spent, createdAt: NOW - 2 * H }], KEY, NOW, EVERY), undefined, "replanned at once: the KPI must be worked this cycle");
});

test("only cards for this KPI count, and an open card wins over a held one", () => {
  const other = card("other", "open", { kpi: "kpi:decisions" });
  assert.equal(kpiCardFor([other], KEY, NOW, EVERY), undefined);
  const held = card("h", "blocked", { attempts: 1, grade: heldGrade });
  assert.equal(kpiCardFor([held, card("open", "open", {})], KEY, NOW, EVERY)?.item.id, "open");
});

test("the reopened card's last-attempt line carries the grade, the held draft and every finding", () => {
  const line = heldRetryLine(card("a", "blocked", { attempts: 1, grade: heldGrade, draftDoc: "draft-1" }));
  assert.match(line, /held by the quality gate at 6\/10/);
  assert.match(line, /held draft: MIND document draft-1/);
  assert.match(line, /Projected 50-100 additional visits/);
  assert.match(line, /label any forecast ESTIMATE/);
  assert.ok(line.length <= 600);
});

test("the grader gets the measure step's numbers as checked facts", () => {
  const facts = "This cycle: KPI snapshot (MIND document snap-1), read this cycle:\n- Home page visits, last 7 days: 2; target 1,000 cumulative; BEHIND by 998 short";
  const p = gradePrompt({ company: "Bright Harbor", title: "Grow home page visits", body: "x".repeat(400), facts });
  assert.match(p, /MEASURED FACTS/);
  assert.match(p, /NOT a factual error and NOT unverified/);
  assert.match(p, /Home page visits, last 7 days: 2; target 1,000 cumulative/);
  assert.ok(p.indexOf("MEASURED FACTS") < p.indexOf("<<<DELIVERABLE"), "facts come before the deliverable");
  assert.ok(!gradePrompt({ company: "c", title: "t", body: "b" }).includes("MEASURED FACTS"), "no section without facts");
  assert.ok(!measuredSection("a ```b``` c").includes("```"), "no fences inside the facts");
});

test("a labeled forecast the definition of done asks for is not an unverified claim; unlabeled facts still are", () => {
  assert.match(RUBRIC, /a forecast or expected number the definition of done asks for when it is labeled as an estimate/);
  assert.match(RUBRIC, /unverified: a claim the deliverable states AS FACT/);
});

test("windowOf reads the feed label's window", () => {
  assert.equal(windowOf("Home page visits, last 7 days"), "last 7 days");
  assert.equal(windowOf("Page views, last 1 day"), "last 1 day");
  assert.equal(windowOf("Owner decisions waiting"), "");
});
