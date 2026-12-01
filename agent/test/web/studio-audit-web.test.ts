import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain browser module
import { AUDIT_FILTERS, outcomeText, auditPath, botChoices } from "../../web/studio-audit.js";
// @ts-expect-error plain browser module
import { outsideBots, outsideDept, beatSnippet, OUTSIDE_SLUG } from "../../web/studio-outside.js";
// @ts-expect-error plain browser module
import { ringOrder, stepSlot, PALETTE_KEYS } from "../../web/studio-editor.js";
// @ts-expect-error plain browser module
import { ALWAYS_ROOMS, MORE_ROOM_HINT, PAL, ROOMS, TAB_ROOMS, coverCount } from "../../web/studio.js";
import { PALETTE } from "../../src/studio/layout.ts";

test("audit room: outcome words, filter keys match the server's groups, the page path", () => {
  assert.deepEqual(AUDIT_FILTERS.map((f: string[]) => f[0]), ["all", "allowed", "approved", "blocked", "asked"]);
  assert.equal(outcomeText({ outcome: "approved", by: "owner" }).text, "You approved");
  assert.equal(outcomeText({ outcome: "approved", by: "rule" }).text, "Allowed by your rule");
  assert.equal(outcomeText({ outcome: "blocked", by: "gate" }).cls, "bad");
  assert.equal(outcomeText({ outcome: "asked" }).text, "Waiting on you");
  assert.equal(outcomeText({ outcome: "expired" }).text, "No answer");
  assert.equal(auditPath({ bot: "all", outcome: "all" }), "/studio/audit?limit=50");
  assert.equal(auditPath({ bot: "b-1", outcome: "blocked", before: "r9" }), "/studio/audit?bot=b-1&outcome=blocked&before=r9&limit=50");
  const view = { bots: [{ id: "main", name: "Dae" }, { id: "b-1", name: "Scout" }] };
  assert.deepEqual(botChoices(view, ["b-1", "b-gone"]).map((b: { name: string }) => b.name), ["Dae", "Scout", "b-gone (removed)"]);
  assert.ok(ALWAYS_ROOMS.includes("audit") && MORE_ROOM_HINT.audit);
});

test("outside agents: an island shaped like a department, desks grey when quiet, a snippet with a placeholder, never a token", () => {
  assert.equal(outsideDept({ departments: [] }), null);
  const view = { departments: [{ palette: "cyan" }], outside: { slot: 3, u: 1, v: 1, agents: [
    { id: "claude-code", name: "Claude Code", kind: "claude-code", status: "working", task: "Refactor", at: 5, since: 1, stale: false },
    { id: "grok", name: "Grok", kind: "grok", status: "working", at: 1, since: 1, stale: true },
  ] } };
  const d = outsideDept(view);
  assert.equal(d.slug, OUTSIDE_SLUG);
  assert.equal(d.palette, "teal", "a palette the office is not using");
  assert.deepEqual([d.u, d.v, d.slot], [1, 1, 3]);
  assert.deepEqual(d.bots, ["ext:claude-code", "ext:grok"]);
  assert.equal(d.counts.working, 1);
  const bots = outsideBots(view);
  assert.deepEqual(bots.map((b: { status: string; stale: boolean; external: boolean }) => [b.status, b.stale, b.external]), [["working", false, true], ["idle", true, true]]);
  const local = beatSnippet({ auth: "token", beat: "/studio/agents/beat" }, "http://127.0.0.1:7788");
  assert.match(local, /^curl -s -X POST http:\/\/127\.0\.0\.1:7788\/studio\/agents\/beat -H "Authorization: Bearer \$DAEBOT_TOKEN"/);
  const hosted = beatSnippet({ auth: "mind-key", beat: "/api/studio/agents/beat" }, "https://daebot.live");
  assert.match(hosted, /https:\/\/daebot\.live\/api\/studio\/agents\/beat -H "X-MIND-Key: \$MIND_API_KEY"/);
  assert.doesNotMatch(hosted + local, /mind_[a-z0-9]{8,}|token=/i);
});

test("office editor: ring order by slot, one step earlier or later swaps places, the Manager office stays put; same palette as the server", () => {
  const depts = [{ slug: "ops", slot: 3 }, { slug: "manager-office", slot: 0 }, { slug: "eng", slot: 1 }, { slug: "x", slot: 9, external: true }];
  assert.deepEqual(ringOrder(depts).map((d: { slug: string }) => d.slug), ["manager-office", "eng", "ops"]);
  assert.equal(stepSlot(depts, "ops", -1), 1);
  assert.equal(stepSlot(depts, "eng", -1), undefined, "first after the Manager office");
  assert.equal(stepSlot(depts, "ops", 1), undefined);
  assert.equal(stepSlot(depts, "manager-office", 1), undefined);
  assert.deepEqual(PALETTE_KEYS, [...PALETTE]);
  for (const k of PALETTE_KEYS) assert.ok(PAL[k], `the floor can draw ${k}`);
});

test("the new Studio CSS uses theme variables only (no hard-coded colours) and has phone rules", () => {
  const css = readFileSync(new URL("../../web/style.css", import.meta.url), "utf8");
  const start = css.indexOf("/* ---- Studio: the Audit room (studio-audit.js) ---- */");
  assert.ok(start > 0);
  const block = css.slice(start);
  assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b/i);
  assert.doesNotMatch(block, /rgba?\(/i);
  for (const sel of [".au-row", ".oe-panel", ".fp-grid", ".oc-desk.stale", ".ox-code"]) assert.ok(block.includes(sel), sel);
  assert.equal((block.match(/@media \(max-width: 760px\)/g) || []).length, 2);
  // no innerHTML in the new modules
  for (const f of ["studio-audit.js", "studio-outside.js", "studio-editor.js"]) assert.doesNotMatch(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"), /innerHTML/);
});

test("rooms: goals, org, audit and portfolio are all in, five phone tabs; the floor counts a card on an island top", () => {
  for (const k of ["goals", "org", "audit", "portfolio"]) { assert.ok(ROOMS.some((r: string[]) => r[0] === k), k); assert.ok(ALWAYS_ROOMS.includes(k), k); assert.ok(MORE_ROOM_HINT[k], k); }
  assert.equal(TAB_ROOMS.length, 5);
  const items = [{ id: "a", w: 100, h: 60 }, { id: "b", w: 100, h: 60 }];
  const diamond = { cx: 500, cy: 300, hw: 100, hh: 50 };
  // a card in the empty corner of the island's box is fine; one over the diamond is not; two cards on each other count both
  assert.equal(coverCount({ a: { x: 560, y: 190 }, b: { x: 100, y: 100 } }, items, [diamond]), 0);
  assert.equal(coverCount({ a: { x: 450, y: 280 }, b: { x: 100, y: 100 } }, items, [diamond]), 1);
  assert.equal(coverCount({ a: { x: 100, y: 100 }, b: { x: 150, y: 120 } }, items, [diamond]), 2);
});
