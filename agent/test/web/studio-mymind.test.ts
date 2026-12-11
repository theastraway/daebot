import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain browser module
import { ringLayout, clusterSpec, constellation, brainCloud, isFresh, pulsePlan, fmtDocs, docsLine, mymindTotals, mindSummary, fitView, layoutBounds, ellipseStations, palFor, DETAIL_MAX, BEAD_CAP, DAY_MS, ISO, MM_PAL } from "../../web/studio-mymind.js";
// @ts-expect-error plain browser module
import { ROOMS, ALWAYS_ROOMS, MORE_ROOM_HINT, TAB_ROOMS } from "../../web/studio.js";

test("My MIND is a room every office has, under More on phones", () => {
  assert.ok(ROOMS.some((r: string[]) => r[0] === "mymind" && r[1] === "My MIND"));
  assert.ok(ALWAYS_ROOMS.includes("mymind"));
  assert.ok(MORE_ROOM_HINT.mymind);
  assert.ok(!TAB_ROOMS.includes("mymind"));
});

test("ring layout: slabs in two rings, beads past DETAIL_MAX, one +N hub past the bead cap", () => {
  assert.deepEqual(ringLayout(0), { slots: [], more: 0, rings: 0, sq: 1 });
  const narrow = ringLayout(12, 0.66), wide = ringLayout(12);
  narrow.slots.forEach((s: any, i: number) => { assert.ok(Math.abs(s.x) <= Math.abs(wide.slots[i].x) + 1e-9); assert.ok(Math.abs(s.y - s.gy * ISO) < 1e-9); });
  assert.ok(!wide.slots.some((s: any) => Math.abs(s.x) < 1), "ring 1 leaves the line in front of and behind the core free");
  const one = ringLayout(1);
  assert.equal(one.slots.length, 1);
  assert.equal(one.slots[0].kind, "platform");
  assert.ok(one.slots[0].y > 0, "a lone MIND sits in front of the core");
  const twelve = ringLayout(12);
  assert.equal(twelve.rings, 1);
  assert.ok(twelve.slots.every((s: any) => s.kind === "platform" && s.ring === 1));
  const forty = ringLayout(40);
  assert.equal(forty.slots.filter((s: any) => s.ring === 1).length, 16);
  assert.equal(forty.slots.filter((s: any) => s.ring === 2).length, 24);
  assert.equal(forty.rings, 2);
  const many = ringLayout(150);
  assert.equal(many.slots.filter((s: any) => s.kind === "platform").length, DETAIL_MAX);
  assert.equal(many.slots.filter((s: any) => s.kind === "more").length, 1);
  assert.equal(many.slots.length, DETAIL_MAX + BEAD_CAP);
  const beads = many.slots.filter((s: any) => s.kind === "bead").length;
  assert.equal(beads + many.more, 150 - DETAIL_MAX, "every MIND is either drawn or counted in +N");
  // every tenant index is used exactly once, in order
  const idx = many.slots.filter((s: any) => s.i >= 0).map((s: any) => s.i);
  assert.deepEqual(idx, [...Array(idx.length).keys()]);
  // under the cap there is no +N hub
  assert.equal(ringLayout(DETAIL_MAX + BEAD_CAP).more, 0);
  // screen y is the ground y flattened like the workers floor
  for (const s of many.slots) assert.ok(Math.abs(s.y - s.gy * ISO) < 1e-9);
});

test("slabs on a ring never overlap, at any count", () => {
  for (const n of [2, 5, 16, 17, 30, 40]) {
    const slots = ringLayout(n).slots;
    for (let a = 0; a < slots.length; a++) for (let b = a + 1; b < slots.length; b++) {
      if (slots[a].ring !== slots[b].ring) continue;
      const d = Math.hypot(slots[a].x - slots[b].x, slots[a].y - slots[b].y);
      assert.ok(d > 120 * slots[a].scale, `n=${n} ${a},${b} too close (${d.toFixed(0)})`);
    }
  }
  const st = ellipseStations(4, 100, 50);
  assert.equal(st.length, 4);
  assert.deepEqual(ellipseStations(0, 1, 1), []);
});

test("cluster size follows the real document count, and no count means a small uniform cluster with no number", () => {
  assert.deepEqual(clusterSpec(undefined), { n: 7, r: 20, known: false });
  assert.deepEqual(clusterSpec(-3), { n: 7, r: 20, known: false });
  assert.deepEqual(clusterSpec(Number.NaN), { n: 7, r: 20, known: false });
  const small = clusterSpec(12), mid = clusterSpec(2_000), big = clusterSpec(500_000);
  assert.ok(small.known && small.n < mid.n && mid.n < big.n && small.r < big.r);
  assert.ok(big.n <= 30 && big.r <= 46 && clusterSpec(0).n >= 5);
  assert.equal(docsLine(undefined), "");
  assert.equal(fmtDocs(undefined), "");
  assert.equal(docsLine(1), "1 doc");
  assert.equal(docsLine(18_400), "18.4k docs");
  assert.equal(fmtDocs(2_000_000), "2M");
  assert.equal(fmtDocs(960), "960");
});

test("constellations are seeded: the same MIND always looks the same", () => {
  const a = constellation(42, 12), b = constellation(42, 12), c = constellation(43, 12);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.pts, c.pts);
  assert.equal(a.pts.length, 12);
  assert.ok(a.edges.length >= 11, "connected");
  for (const p of a.pts) assert.ok(Math.hypot(p.x, p.y, p.z) <= 1.0001);
  assert.equal(palFor("contoso"), palFor("contoso"));
  assert.ok(MM_PAL.includes(palFor("anything")));
});

test("the core's graph keeps the best-connected real nodes and only their edges", () => {
  const graph = { nodes: [{ id: "A", degree: 5 }, { id: "B", degree: 3 }, { id: "C", degree: 1 }, { id: "D", degree: 0 }], edges: [{ a: "A", b: "B" }, { a: "B", b: "C" }, { a: "C", b: "D" }, { a: "A", b: "Z" }], total: 900 };
  const c = brainCloud(graph, 3);
  assert.deepEqual(c.pts.map((p: any) => p.id), ["A", "B", "C"]);
  assert.equal(c.edges.length, 2);
  assert.equal(c.total, 900);
  assert.deepEqual(brainCloud(null).pts, []);
});

test("freshness and pulses: a MIND updated in the last day pulses more", () => {
  const now = 1_800_000_000_000;
  assert.ok(isFresh(now - 3_600_000, now));
  assert.ok(!isFresh(now - DAY_MS - 1, now));
  assert.ok(!isFresh(undefined, now));
  assert.ok(pulsePlan(now - 1000, now).n > pulsePlan(now - 3 * DAY_MS, now).n);
  assert.ok(pulsePlan(now - 1000, now).speed > pulsePlan(undefined, now).speed);
});

test("HUD totals never invent a document count", () => {
  const now = 1_800_000_000_000;
  const none = mymindTotals({ me: { username: "me" }, tenants: [{ username: "a" }, { username: "b" }] }, now);
  assert.deepEqual(none, { minds: 3, owned: 2, documents: null, partial: false, today: 0 });
  const some = mymindTotals({ me: { username: "me", documents: 10, lastAt: now - 1000 }, tenants: [{ username: "a", documents: 5 }, { username: "b" }] }, now);
  assert.equal(some.documents, 15);
  assert.ok(some.partial);
  assert.equal(some.today, 1);
  const all = mymindTotals({ me: { username: "me", documents: 1 }, tenants: [{ username: "a", documents: 2 }] }, now);
  assert.equal(all.partial, false);
  assert.equal(mindSummary({ username: "a", label: "Contoso", documents: 1200, active: true }, () => "2h ago"), "Contoso, 1,200 documents, open in this Studio");
  assert.equal(mindSummary({ username: "b", lastAt: now }, () => "just now"), "b, updated just now");
});

test("fit keeps everything in view under the HUD, for 1 to 150 MINDs", () => {
  for (const n of [0, 1, 12, 40, 150]) {
    const b = layoutBounds(ringLayout(n));
    for (const [w, h] of [[1440, 820], [390, 560]]) {
      const v = fitView(b, w, h, 100, 20);
      const x0 = b.x * v.k + v.x, x1 = (b.x + b.w) * v.k + v.x, y0 = b.y * v.k + v.y, y1 = (b.y + b.h) * v.k + v.y;
      assert.ok(x0 >= -1 && x1 <= w + 1, `n=${n} ${w}: x ${x0}..${x1}`);
      assert.ok(y0 >= 99 && y1 <= h + 1, `n=${n} ${w}: y ${y0}..${y1}`);
    }
  }
});

test("the room is DOM-only, reads /studio/mymind and /studio/brain, uses the account switch and respects reduced motion", () => {
  const js = readFileSync(new URL("../../web/studio-mymind.js", import.meta.url), "utf8");
  assert.ok(!/innerHTML\s*=/.test(js), "no innerHTML");
  assert.ok(js.includes('json("/studio/mymind")'));
  assert.ok(js.includes("/studio/brain"));
  assert.ok(js.includes('"/auth/switch"'));
  assert.ok(js.includes("prefers-reduced-motion"));
  assert.ok(js.includes("visibilitychange") && js.includes("cancelAnimationFrame"));
  assert.ok(js.includes("devicePixelRatio"));
  assert.ok(!/setActive|accounts\.switch/.test(js), "never switches the desktop app's active account");
  const css = readFileSync(new URL("../../web/style.css", import.meta.url), "utf8");
  const room = css.slice(css.indexOf("the My MIND room"));
  assert.ok(room.length > 1000 && room.includes(".mmr-list:focus-within"));
});
