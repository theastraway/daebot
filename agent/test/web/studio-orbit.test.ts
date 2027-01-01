import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain browser module
import { discLayout, project, pulsePlan, greeting, osKind, angleOf, sideYaw, handFor } from "../../web/studio-orbit.js";

const bot = (id: string, x: object = {}) => ({ id, name: id, status: "idle", ...x });
const team = (n: number, depts = 3) => { const bots = [bot("main"), ...Array.from({ length: n }, (_, i) => bot(`b${i}`))]; return { bots, departments: [{ slug: "manager-office", name: "Manager office", bots: ["main"] }, ...Array.from({ length: depts }, (_, d) => ({ slug: `d${d}`, name: `D${d}`, palette: "teal", bots: bots.slice(1).filter((_, i) => i % depts === d).map((b) => b.id) }))] }; };

test("every bot gets its own place, once, inside its department's sector", () => {
  for (const n of [1, 3, 9, 20, 50]) {
    const v = team(n), l = discLayout(v);
    assert.equal(l.bots.size, n + 1);
    const at = [...l.bots.values()].map((p: any) => `${(Math.cos(p.a) * p.r).toFixed(3)},${(Math.sin(p.a) * p.r).toFixed(3)}`);
    assert.equal(new Set(at).size, n + 1);
    for (const s of l.sectors) for (const id of v.departments.find((d) => d.slug === s.slug)!.bots) { const p: any = l.bots.get(id); assert.ok(p.a > s.a0 && p.a < s.a1); }
  }
});

test("a bot with no department still shows, and an empty office does not throw", () => {
  const l = discLayout({ bots: [bot("main"), bot("x")], departments: [] });
  assert.ok(l.bots.has("x")); assert.equal(l.sectors[0].name, "Team");
  assert.equal(discLayout({ bots: [bot("main")], departments: [] }).sectors.length, 0);
  assert.equal(discLayout(null).bots.size, 0);
});

test("the disc projects round its centre, and nearer points are larger", () => {
  const cam = { yaw: 0, pitch: .66, dist: 3.4, cx: 100, cy: 50, scale: 10 };
  const c = project({ x: 0, y: 0, z: 0 }, cam); assert.equal(c.x, 100); assert.equal(c.y, 50);
  assert.ok(project({ x: 0, y: 0, z: 1 }, cam).k > project({ x: 0, y: 0, z: -1 }, cam).k);
});

test("pulses are only reports filed today and jobs running now", () => {
  const now = new Date(2026, 11, 28, 9).getTime(), since = new Date(2026, 11, 28).getTime();
  const r = (b: string, at: number, x: object = {}) => ({ bot: b, at, status: "ok", filed: true, ...x });
  const v = { today: { since }, bots: [bot("main"), bot("w", { status: "working" })], results: [r("b", since + 5000), r("a", since + 1000), r("old", since - 1), r("bad", since + 9, { status: "error" }), r("unfiled", since + 9, { filed: false })] };
  assert.deepEqual(pulsePlan(v, now), { filed: ["a", "b"], running: ["w"] });
  assert.deepEqual(pulsePlan({ bots: [], results: [] }, now), { filed: [], running: [] });
});

test("the greeting follows the clock", () => { assert.equal(greeting(new Date(2026, 11, 28, 9)), "Good morning"); assert.equal(greeting(new Date(2026, 11, 28, 15)), "Good afternoon"); assert.equal(greeting(new Date(2026, 11, 28, 20)), "Good evening"); });

test("one person has a personal OS; a teammate makes it a company OS", () => {
  assert.equal(osKind([]), "Your personal OS"); assert.equal(osKind(undefined), "Your personal OS");
  assert.equal(osKind([{ username: "x", teammate: false }]), "Your personal OS");
  assert.equal(osKind([{ username: "x", teammate: true }]), "Your company OS");
});

test("the main Daebot stays front centre however far the ring turns; every other bot turns with it", () => {
  const cam = { dist: 3.4, cx: 0, cy: 0, scale: 100, pitch: .66 };
  for (const yaw of [-2, 0, .7, 3]) {
    const a = angleOf({ a: 1 }, "main", yaw), q = project({ x: Math.cos(a) * .5, y: 0, z: Math.sin(a) * .5 }, { ...cam, yaw });
    assert.ok(Math.abs(q.x) < 1e-6 && q.y > 0);
    assert.equal(angleOf({ a: 1 }, "b1", yaw), 1);
  }
});

test("on a phone a picked bot stops beside the MIND, and nobody is left at the very front", () => {
  const front = (a: number) => Math.acos(Math.max(-1, Math.min(1, Math.cos(a - Math.PI / 2))));
  for (const n of [1, 2, 3, 6, 9]) {
    const l = discLayout(team(n));
    for (const [id, p] of l.bots as Map<string, any>) {
      if (id === "main") continue;
      const yaw = sideYaw(l, id);
      assert.ok(front(p.a + yaw) > 1.2, `${n} ${id} beside`);
      if (n <= 6) for (const [k, q] of l.bots as Map<string, any>) if (k !== "main" && k !== id) assert.ok(front(q.a + yaw) > .35, `${n} ${id} leaves ${k} at the front`);
    }
  }
});

test("a bot that needs you gets a raised hand under it, with what it waits on; others get none", () => {
  const needs = [{ bot: "a", title: "Approve the Friday summary" }, { bot: "b", title: "Which list?" }, { bot: "b", title: "Run the export?" }];
  assert.deepEqual(handFor(bot("a", { status: "blocked" }), needs, "blocked"), { count: 1, label: "Needs you", title: "Approve the Friday summary" });
  assert.deepEqual(handFor(bot("b", { status: "blocked" }), needs, "blocked"), { count: 2, label: "2 need you", title: "Which list?" });
  // blocked with nothing in the list yet still raises the hand
  assert.deepEqual(handFor(bot("c", { status: "blocked" }), needs, "blocked"), { count: 0, label: "Needs you", title: "Waiting for your answer" });
  // a pending ask shows even if the bot's own status has not caught up
  assert.equal(handFor(bot("a"), needs, "idle")!.label, "Needs you");
  assert.equal(handFor(bot("d", { status: "working" }), needs, "working"), null);
  assert.equal(handFor(bot("d"), undefined, "idle"), null);
  assert.equal(handFor(null, needs, "blocked"), null);
});
