import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccountStore } from "../src/lib/accounts.mjs";
import { fetchPortfolio, partitionFor } from "../src/lib/portfolio.mjs";

const K1 = "mind_TESTKEY_aaaaaaaaaaaa"; // throwaway test values
const K2 = "mind_TESTKEY_bbbbbbbbbbbb";
const K3 = "mind_TESTKEY_cccccccccccc";

test("portfolio asks each account with its own key, never changes the active account, never returns a key", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dae-pf-"));
  const path = join(dir, "accounts.json");
  const store = new AccountStore(path);
  const a = store.add({ key: K1, name: "ann" });
  store.add({ key: K2, name: "co" });
  store.add({ key: K3, name: "gone" });
  store.switchTo(a.id);
  const before = readFileSync(path, "utf8");
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push([url, init.headers["x-mind-key"]]);
    if (init.headers["x-mind-key"] === K3) return new Response("{}", { status: 401 });
    const n = init.headers["x-mind-key"] === K1 ? 2 : 7;
    return new Response(JSON.stringify({ name: "x", bots: n, working: 1, needsYou: 3, doneToday: 4, proposed: 1 }), { status: 200 });
  };
  const rows = await fetchPortfolio({ store, base: "https://daebot.live/", fetchImpl });
  assert.deepEqual(seen.map((s) => s[0]), Array(3).fill("https://daebot.live/api/sync/portfolio"));
  assert.deepEqual(seen.map((s) => s[1]).sort(), [K1, K2, K3].sort(), "each account's own key");
  assert.deepEqual(rows.map((r) => [r.name, r.active, r.ok, r.bots ?? null]), [["ann", true, true, 2], ["co", false, true, 7], ["gone", false, false, null]]);
  assert.match(rows[2].error, /Sign in/);
  assert.ok(!JSON.stringify(rows).includes("mind_"), "no key in what the UI gets");
  assert.equal(readFileSync(path, "utf8"), before, "accounts.json (and so the active account) is untouched");
  assert.equal(store.active().id, a.id);
  const down = await fetchPortfolio({ store, fetchImpl: async () => { throw new Error("offline"); } });
  assert.ok(down.every((r) => r.ok === false && /reach/.test(r.error)));
});

test("each account's window gets its own cookie partition", () => {
  assert.equal(partitionFor("a_0123456789abcdef"), "persist:portfolio-a_0123456789abcdef");
  assert.equal(partitionFor("../x y"), "persist:portfolio-xy");
});
