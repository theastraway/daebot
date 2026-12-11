// The model dropdown owns the .mm-* classes. Dec 10 2026: the My MIND room reused .mm-list
// (a visually hidden list) and collapsed the model list to nothing. Every other .mm-* rule
// must be scoped to its own menu (e.g. ".mode-menu .mm-item"), never a bare selector.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(import.meta.dirname, "../../web/style.css"), "utf8");

test("bare .mm-* rules exist only in the model menu block", () => {
  const lines = css.split("\n");
  const start = lines.findIndex((l) => l.startsWith(".model-menu {"));
  assert.ok(start > 0, "model menu block found");
  const end = start + 60;
  const stray = lines
    .map((l, i) => ({ l, i }))
    .filter(({ l, i }) => (i < start || i > end) && !l.trimStart().startsWith("/*") &&/(^|[\s,{(])\.mm-[a-z]/.test(l) && !/\.(mode-menu|model-menu|perm-menu)\s+\.mm-/.test(l))
    .map(({ l, i }) => `${i + 1}: ${l.slice(0, 100)}`);
  assert.deepEqual(stray, [], "a bare .mm-* rule outside the model menu would restyle the model dropdown");
});

test("the My MIND room uses its own mmr- prefix", () => {
  const room = readFileSync(join(import.meta.dirname, "../../web/studio-mymind.js"), "utf8");
  assert.doesNotMatch(room, /\bmm-[a-z]/);
});
