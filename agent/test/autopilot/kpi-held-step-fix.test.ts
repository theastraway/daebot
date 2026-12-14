// Company autopilot, Dec 14 2026 (to-do 090bbdb8): a KPI card's step the owner-batch gate sent back is reworked first.
// Dec 13 2026, 14:04Z: the owner batch's decision-quality gate held back three KPI-aimed approvals and made "Fix and re-queue" cards
// (Wick f9f1e9e9 -> bd145ff2, Hook 578c9b78 -> 13af052c, EarthMind c2d48788 -> 74603400). At 16:20 ET the measure step read each done KPI
// card as "already worked in the last 20 hours" and no cycle picked the fix cards, so the KPI move died (Wick fell from 2 to 1). These tests
// hold the fix: the fix card is the KPI work, delegated first (kpiMust), matched by spec.autopilot.fixOf or, for cards made before fixOf
// existed, by the "approval to-do <id>" line the gate writes into its description.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FIX_PREFIX, heldStepFix, kpiCardFor, MAX_ATTEMPTS, summarize } from "../../src/autopilot/core.ts";
import type { AutoSpec, BoardItem, CycleReport } from "../../src/autopilot/core.ts";

const NOW = Date.parse("2026-12-13T21:20:00Z");
const H = 60 * 60_000;
const EVERY = 20 * H;
const KEY = "kpi:feed_visits";
const KPI_ID = "06f9bdbc-da6b-4080-a2ec-7cdde909eab2";
const APPROVAL_ID = "f9f1e9e9-fe11-4ced-8d7b-3315a91d4908";

const item = (id: string, title: string, status: BoardItem["status"], auto: Partial<AutoSpec>, ageH = 8, description = ""): BoardItem => ({
  id, title, status, createdAt: NOW - ageH * H, description, auto: auto as AutoSpec, spec: { autopilot: auto },
});
const kpiCard = (ageH = 8) => item(KPI_ID, "Grow home page visits toward the goal", "done", { kind: "work", kpi: KEY, attempts: 1, grade: { score: 8.5, errors: 0, unverified: 0, reasons: [], attempt: 1, passed: true } }, ageH);
const gatedApproval = (extra: Partial<AutoSpec> = {}) => item(APPROVAL_ID, "Approval needed: Post the LinkedIn founder-intro to the founder's personal profile", "done", { kind: "approval", source: KPI_ID, dismissed: "gated", handled: true, ...extra });
// The fix card as the live gateway made it on Dec 13 (no fixOf, no kpi; the approval id only in the description).
const legacyFix = (status: BoardItem["status"] = "open", attempts = 0) => item("bd145ff2-0000-4000-8000-000000000000", `${FIX_PREFIX}Post the LinkedIn founder-intro to the founder's personal profile`, status,
  { kind: "work", role: "wick-marketing", attempts, value: 3, effort: 2, outward: false }, 7,
  `The owner batch quality gate sent this ask back (approval to-do ${APPROVAL_ID}): the draft ("See Piece 1 in the deliverable") is too thin.\nOriginal ask: Post the LinkedIn founder-intro`);

test("Wick Dec 13: a done KPI card whose step the owner gate sent back hands the KPI to its Fix-and-re-queue card", () => {
  const board = [kpiCard(), gatedApproval(), legacyFix()];
  const got = kpiCardFor(board, KEY, NOW, EVERY);
  assert.equal(got?.action, "fix", "not 'keep' (already worked in the last 20 hours)");
  assert.equal(got?.item.id, "bd145ff2-0000-4000-8000-000000000000");
  assert.equal(got?.card?.id, KPI_ID);
});

test("a fix card made with spec.autopilot.fixOf is matched without the description", () => {
  const fix = item("fix-new", `${FIX_PREFIX}Post three educational X posts`, "open", { kind: "work", attempts: 0, fixOf: APPROVAL_ID });
  assert.equal(heldStepFix([kpiCard(), gatedApproval(), fix], kpiCard())?.id, "fix-new");
});

test("a step merged into a packet the gate sent back still finds the packet's fix card", () => {
  const step = item("step-1", "Approval needed: Deploy landing.html", "done", { kind: "approval", source: KPI_ID, mergedInto: "packet-1", dismissed: "merged" });
  const packet = item("packet-1", "Approval needed: 2 site steps (Site)", "done", { kind: "approval", packet: true, dismissed: "gated", children: [{ id: "step-1", action: "Deploy landing.html" }] });
  const fix = item("fix-p", `${FIX_PREFIX}2 site steps`, "open", { kind: "work", attempts: 0, fixOf: "packet-1" });
  assert.equal(kpiCardFor([kpiCard(), step, packet, fix], KEY, NOW, EVERY)?.item.id, "fix-p");
});

test("nothing changes without a live fix card: done, out of attempts, a merged (not gated) step, or another card's step", () => {
  assert.equal(kpiCardFor([kpiCard(), gatedApproval(), legacyFix("done")], KEY, NOW, EVERY)?.action, "keep", "a fix card already worked: the KPI card is kept as before");
  assert.equal(kpiCardFor([kpiCard(), gatedApproval(), legacyFix("open", MAX_ATTEMPTS)], KEY, NOW, EVERY)?.action, "keep");
  assert.equal(kpiCardFor([kpiCard(), gatedApproval({ dismissed: "merged" }), legacyFix()], KEY, NOW, EVERY)?.action, "keep", "a duplicate merged into another decision makes no fix card");
  assert.equal(kpiCardFor([kpiCard(), gatedApproval({ source: "someone-else" }), legacyFix()], KEY, NOW, EVERY)?.action, "keep");
  const plain = item("x", "Fix the hero copy", "open", { kind: "work", attempts: 0 }, 1, `approval to-do ${APPROVAL_ID}`);
  assert.equal(kpiCardFor([kpiCard(), gatedApproval(), plain], KEY, NOW, EVERY)?.action, "keep", "only a Fix-and-re-queue title is matched by description");
});

test("an open KPI card still wins (it is delegated anyway); a KPI card older than a week no longer holds its fix card", () => {
  const live = item("live", "Grow home page visits toward the goal", "open", { kind: "work", kpi: KEY, attempts: 0 }, 1);
  assert.equal(kpiCardFor([live, kpiCard(), gatedApproval(), legacyFix()], KEY, NOW, EVERY)?.item.id, "live");
  assert.equal(kpiCardFor([kpiCard(8 * 24), gatedApproval(), legacyFix()], KEY, NOW, EVERY), undefined, "a fresh KPI card is planned instead");
});

test("the Hook case: a KPI card older than 20 hours with a live fix card is not replanned, its fix card is worked", () => {
  assert.equal(kpiCardFor([kpiCard(32), gatedApproval(), legacyFix()], KEY, NOW, EVERY)?.action, "fix");
});

test("the cycle summary names the state", () => {
  const r = { key: "cycle:2026-12-14T08", items: [], created: [], queuedForApproval: [], handedBack: [], mode: "cycle", kpiCount: 4, kpiItem: "Fix and re-queue: Post the LinkedIn founder-intro", kpiItemState: "fix" } as unknown as CycleReport;
  assert.match(summarize(r), /owner gate sent back: its fix card delegated first/);
});
