import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain browser module
import { instrState, MAIN_INSTR_MAX_BYTES } from "../../web/maininstr.js";

const web = (f: string) => readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8");

test("the main Daebot's button opens its own instructions; More settings goes on to the account menu after the click finishes", () => {
  const app = web("app.js");
  assert.match(app, /mainSettings: \(\) => setTimeout\(\(\) => \{ if \(mainInstr\) mainInstr\.open\(\); else openAccountSettings\(\); \}, 0\)/);
  const acct = app.match(/function openAccountSettings\(\) \{[\s\S]*?\n\}/);
  assert.ok(acct, "openAccountSettings exists");
  assert.match(acct![0], /setTimeout\(/); assert.match(acct![0], /openSidebar\(\)/); assert.match(acct![0], /\$\("acct-btn"\)\.click\(\)/); assert.match(acct![0], /am-settings/);
  assert.match(app, /initMainInstructions\(\{ \$, json, onMoreSettings: openAccountSettings \}\)/);
  const html = web("index.html");
  for (const id of ["main-instr-modal", "mi-text", "mi-count", "mi-state", "mi-save", "mi-revert", "mi-more", "mi-close"]) assert.match(html, new RegExp(`id="${id}"`), id);
  const mod = web("maininstr.js");
  assert.match(mod, /\/settings\/daebot\/instructions/);
  assert.doesNotMatch(mod, /innerHTML/);
});

test("instructions editor state: byte count, over the server's 8 KB cap, dirty only when changed", () => {
  assert.equal(MAIN_INSTR_MAX_BYTES, 8192);
  assert.deepEqual(instrState("abc", "abc"), { label: "3 / 8,192 bytes", over: false, dirty: false });
  assert.equal(instrState("é", "").label, "2 / 8,192 bytes", "bytes, not characters");
  assert.equal(instrState("x".repeat(8193), "").over, true);
  assert.equal(instrState("new", "old").dirty, true);
});
