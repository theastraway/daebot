import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the main Daebot's settings button opens the account Settings (after the click finishes, sidebar first on a phone)", () => {
  const app = readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
  const acct = readFileSync(new URL("../../web/account.js", import.meta.url), "utf8");
  // The account menu closes on any click outside it, so opening it synchronously from another button's click shut it at once.
  assert.match(acct, /document\.addEventListener\("click", \(e\) => \{ if \(open && !menu\.contains\(e\.target\) && !btn\.contains\(e\.target\)\) toggleMenu\(false\)/);
  const m = app.match(/mainSettings: \(\) => setTimeout\(\(\) => \{[\s\S]*?\}, 0\),/);
  assert.ok(m, "mainSettings defers past the click");
  assert.match(m![0], /openSidebar\(\)/);
  assert.match(m![0], /\$\("acct-btn"\)\.click\(\)/);
  assert.match(m![0], /am-settings/);
});
