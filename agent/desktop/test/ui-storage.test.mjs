import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadUiStorage, normalizeUiStorage, saveUiStorage, uiStoragePath, UI_STORAGE_MAX_CHARS } from "../src/lib/ui-storage.mjs";

const tmp = () => join(mkdtempSync(join(tmpdir(), "uis-")), "ui-storage.json");

test("the file lives in the desktop home", () => {
  assert.equal(uiStoragePath({ DAEBOT_HOME: "/x/home" }), join("/x/home", "ui-storage.json"));
});

test("a saved snapshot comes back on the next launch (Craft switch, theme, model)", () => {
  const p = tmp();
  const items = { "daebot:craft:new": "1", mc_theme: "dark", "daebot:model": "qwen/qwen3.8-flash" };
  assert.equal(saveUiStorage(items, p), true);
  assert.deepEqual(loadUiStorage(p), items);
  if (process.platform !== "win32") assert.equal(statSync(p).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(p, "utf8")).version, 1);
});

test("no file, junk or a wrong shape loads as null (the UI keeps its defaults)", () => {
  const p = tmp();
  assert.equal(loadUiStorage(p), null);
  writeFileSync(p, "{ nope");
  assert.equal(loadUiStorage(p), null);
  writeFileSync(p, JSON.stringify({ items: ["a"] }));
  assert.equal(loadUiStorage(p), null);
});

test("an empty snapshot is valid: everything removed stays removed", () => {
  const p = tmp();
  assert.equal(saveUiStorage({}, p), true);
  assert.deepEqual(loadUiStorage(p), {});
});

test("non-string values are dropped; bad shapes and oversized snapshots are refused without writing", () => {
  assert.deepEqual(normalizeUiStorage({ a: "1", b: 2, c: null, "": "x" }), { a: "1" });
  for (const bad of [null, undefined, "x", 5, ["a"]]) assert.equal(normalizeUiStorage(bad), null);
  const p = tmp();
  assert.equal(saveUiStorage({ big: "x".repeat(UI_STORAGE_MAX_CHARS + 1) }, p), false);
  assert.equal(loadUiStorage(p), null);
  assert.equal(saveUiStorage("nope", p), false);
});
