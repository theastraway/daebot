// My news tab helpers (web/news.js).
import { test } from "node:test";
import assert from "node:assert/strict";
const nw: any = await import(new URL("../../web/news.js", import.meta.url).href);

test("dayLabel and groupByDay", () => {
  const now = new Date(Date.UTC(2027, 0, 2, 15));
  assert.equal(nw.dayLabel("2027-01-02", now), "Today");
  assert.equal(nw.dayLabel("2027-01-01", now), "Yesterday");
  assert.equal(nw.dayLabel("2026-12-29", now), "Tue, Dec 29");
  assert.equal(nw.dayLabel("", now), "");
  const g = nw.groupByDay([{ id: "a", day: "2027-01-02" }, { id: "b", day: "2027-01-02" }, { id: "c", day: "2027-01-01" }]);
  assert.deepEqual(g.map((x: any) => [x.day, x.items.map((i: any) => i.id)]), [["2027-01-02", ["a", "b"]], ["2027-01-01", ["c"]]]);
});

test("addTopic trims, skips repeats and stops at the cap", () => {
  assert.deepEqual(nw.addTopic(["Mets"], "  mets "), ["Mets"]);
  assert.deepEqual(nw.addTopic(["Mets"], " Radiohead   tour "), ["Mets", "Radiohead tour"]);
  assert.deepEqual(nw.addTopic(["Mets"], ""), ["Mets"]);
  const full = Array.from({ length: nw.MAX_TOPICS }, (_, i) => `t${i}`);
  assert.equal(nw.addTopic(full, "one more"), full);
});

test("safeUrl only lets http links through", () => {
  assert.equal(nw.safeUrl("https://espn.com/a"), "https://espn.com/a");
  assert.equal(nw.safeUrl("javascript:alert(1)"), "");
  assert.equal(nw.safeUrl(undefined), "");
});
