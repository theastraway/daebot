import { test } from "node:test";
import assert from "node:assert/strict";
import { createModelCatalog } from "../../src/models.ts";
// @ts-expect-error plain browser module
import { normalizeModels } from "../../web/models.js";
import { baseCfg } from "../core/helpers.ts";

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });

// Dec 13 2026: a MIND deploy made one /profile/models call fail. The picker got the 3-row backup list and kept it
// ("Auto 1, DeepSeek 2") until the app reloaded. A backup list must never stick.
test("catalog: a backup (config) list after a MIND failure is retried within 15 s, not held for the 5-minute TTL", async () => {
  let up = false;
  let calls = 0;
  const mind = (async () => { calls++; return up ? json({ models: [{ id: "deepseek/deepseek-v4-pro", name: "V4 Pro" }, { id: "anthropic/claude-haiku-5.5", name: "Haiku" }] }) : new Response("bad gateway", { status: 502 }); }) as unknown as typeof fetch;
  let t = 1_000_000;
  const cat = createModelCatalog({ cfg: { ...baseCfg(), mindBaseUrl: "https://mind.test/developer/v1" }, fetchImpl: mind, now: () => t });
  const down = await cat.list("k", false);
  assert.equal(down.source, "config");
  t += 5_000;
  await cat.list("k", false);
  assert.equal(calls, 1, "inside 15 s the backup list is reused, so a dead MIND is not hammered");
  up = true;
  t += 11_000;
  const back = await cat.list("k", false);
  assert.equal(back.source, "mind", "after 15 s MIND is asked again");
  assert.ok(back.models.some((m) => m.id === "anthropic/claude-haiku-5.5"));
  t += 60_000;
  await cat.list("k", false);
  assert.equal(calls, 2, "a real MIND list keeps the normal 5-minute cache");
});

test("picker: a backup list is marked partial so the next open fetches again; a MIND list is not", () => {
  assert.equal(normalizeModels({ models: [{ id: "deepseek/deepseek-v4-flash" }], source: "config" }).partial, true);
  assert.equal(normalizeModels({ models: [{ id: "deepseek/deepseek-v4-flash" }], source: "mind" }).partial, undefined);
});
