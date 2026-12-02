import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BotStore } from "../../src/bots/store.ts";
import type { BotMindApi } from "../../src/bots/store.ts";
import { BotError } from "../../src/bots/types.ts";
import { canonBot, mergeWireBot, validWireBot } from "../../src/sync/bots.ts";
import { assembleStudio, reportsCycle } from "../../src/studio/index.ts";

function fakeMind(): BotMindApi {
  const remote = new Map<string, string>();
  return {
    async list() { return [...remote].map(([slug, label]) => ({ slug, label })); },
    async create(slug: string, label: string) { remote.set(slug, label); },
    async remove(slug: string) { remote.delete(slug); },
  } as BotMindApi;
}
const bad = (code: string) => (e: unknown) => e instanceof BotError && e.code === code;

test("reportsTo: a bot slug or main; rejects itself, unknown slugs and loops; null clears it; it moves the profile clock and survives a reload", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bots-reports-"));
  let t = 1000;
  const store = new BotStore({ dir, owner: "o1", mind: fakeMind(), now: () => t });
  const ceo = await store.create({ slug: "ceo", name: "CEO" });
  const cmo = await store.create({ slug: "cmo", name: "CMO" });
  const seo = await store.create({ slug: "seo", name: "SEO writer" });
  t = 2000;
  const u = store.update(cmo.id, { reportsTo: " CEO " });
  assert.equal(u.reportsTo, "ceo");
  assert.equal(u.profileAt, 2000);
  store.update(seo.id, { reportsTo: "cmo" });
  assert.throws(() => store.update(seo.id, { reportsTo: "seo" }), bad("bad_reports_to"));
  assert.throws(() => store.update(seo.id, { reportsTo: "nobody" }), bad("bad_reports_to"));
  assert.throws(() => store.update(seo.id, { reportsTo: "not a slug!" }), bad("bad_reports_to"));
  assert.throws(() => store.update(ceo.id, { reportsTo: "seo" }), bad("bad_reports_to"), "ceo -> seo -> cmo -> ceo is a loop");
  assert.equal(store.update(cmo.id, { reportsTo: "main" }).reportsTo, undefined, "main is the default, stored as unset");
  store.update(cmo.id, { reportsTo: "ceo" });
  const again = new BotStore({ dir, owner: "o1", mind: fakeMind(), now: () => t });
  assert.equal(again.get(cmo.id)?.reportsTo, "ceo");
  assert.equal(again.update(cmo.id, { reportsTo: null }).reportsTo, undefined);
});

test("device sync carries reportsTo in the look group; a wire that points at itself is dropped", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bots-reports-sync-"));
  let t = 1000;
  const store = new BotStore({ dir, owner: "o1", mind: fakeMind(), now: () => t });
  await store.create({ slug: "ceo", name: "CEO" });
  const b = await store.create({ slug: "cfo", name: "CFO" });
  t = 1500; store.update(b.id, { reportsTo: "ceo" });
  const wire = store.exportSync("cfo")!;
  assert.equal(wire.reportsTo, "ceo");
  assert.ok(validWireBot(wire));
  assert.equal(validWireBot({ ...wire, reportsTo: "Bad Slug" }), false);
  const a = canonBot({ ...wire, reportsTo: "ceo", profileAt: 10 }), c = canonBot({ ...wire, reportsTo: undefined, profileAt: 20 });
  assert.equal(mergeWireBot(a, c).reportsTo, undefined);
  assert.equal(mergeWireBot(c, a).reportsTo, undefined);
  assert.equal(store.applySync(canonBot({ ...wire, reportsTo: undefined, profileAt: 1600 })), true);
  assert.equal(store.get(b.id)?.reportsTo, undefined);
  store.applySync(canonBot({ ...wire, reportsTo: "cfo", profileAt: 1700 }));
  assert.equal(store.get(b.id)?.reportsTo, undefined, "a bot never reports to itself, even from another device");
  // A sync with no reportsTo keeps the old signature (bots from before the org chart do not churn).
  assert.equal(JSON.stringify(canonBot({ ...wire, reportsTo: undefined })).includes("reportsTo"), false);
});

test("reportsCycle walks up from the new manager", () => {
  const bots = [{ slug: "a" }, { slug: "b", reportsTo: "a" }, { slug: "c", reportsTo: "b" }];
  assert.equal(reportsCycle(bots, "a", "c"), true);
  assert.equal(reportsCycle(bots, "c", "a"), false);
  assert.equal(reportsCycle(bots, "a", "main"), false);
  assert.equal(reportsCycle([{ slug: "x", reportsTo: "y" }, { slug: "y", reportsTo: "x" }], "z", "x"), false, "a loop elsewhere ends");
});

test("the Studio view gives each bot its manager by id; unknown, self and loops fall back to the main Daebot", () => {
  const v = assembleStudio({
    main: { name: "Daebot" },
    bots: [
      { id: "b_1", slug: "ceo", name: "CEO" },
      { id: "b_2", slug: "cmo", name: "CMO", reportsTo: "ceo" },
      { id: "b_3", slug: "gone", name: "Orphan", reportsTo: "nobody" },
      { id: "b_4", slug: "p", name: "P", reportsTo: "q" },
      { id: "b_5", slug: "q", name: "Q", reportsTo: "p" },
    ],
    sessions: [], rows: [], pending: [], exchanges: [], chip: { mode: "off", model: "x/y" }, now: 1000,
  } as unknown as Parameters<typeof assembleStudio>[0]);
  const m = new Map(v.bots.map((b) => [b.id, b.reportsTo]));
  assert.equal(m.get("main"), undefined);
  assert.equal(m.get("b_1"), "main");
  assert.equal(m.get("b_2"), "b_1");
  assert.equal(m.get("b_3"), "main");
  assert.equal(m.get("b_4"), "main");
  assert.equal(m.get("b_5"), "main");
});
