import { test } from "node:test";
import assert from "node:assert/strict";
import { DAE_DEFINITIONS, DAE_STOCK, LATEST_DAE_VERSION, daeBase } from "../../src/bots/dae.ts";
import { promptInjectionProblem } from "../../src/learn/guard.ts";

test("the stock Dae definition: director role, sizes work, delegates, verifies, records; passes its own guard", () => {
  const b = daeBase();
  assert.equal(b, DAE_DEFINITIONS[LATEST_DAE_VERSION].base);
  assert.equal(daeBase(999), b);
  for (const must of ["Director of Engineering and Automations", "trivial, small, standard or large", "bot_talk", "handoff card", "receipt", "MIND", "write_file", "Never:"]) assert.ok(b.includes(must), must);
  assert.equal(promptInjectionProblem(b), null);
  assert.ok(b.length < 4000, "short enough to sit in every main prompt");
  assert.equal(DAE_STOCK.name, "Dae");
});

test("Dae 3.0 is the builder and writes a secret itself; 2.0 and 1.0 are kept", () => {
  const b = daeBase();
  assert.equal(LATEST_DAE_VERSION, 3);
  for (const must of ["the builder", "bot_manage", "loop tool", "9/10", "delegate", "git worktree", "code_map", "recursive"]) assert.ok(b.toLowerCase().includes(must.toLowerCase()), must);
  assert.ok(b.includes("write_file") && b.includes("desktop_write_file"));
  assert.match(b, /Never tell the user to open a terminal/);
  assert.ok(!/read at the moment of use/.test(b));
  assert.ok(DAE_DEFINITIONS[2].base.includes("stock Daebot definition 2.0"));
  assert.ok(DAE_DEFINITIONS[2].base.includes("read at the moment of use"));
  assert.ok(DAE_DEFINITIONS[1].base.includes("stock Daebot definition 1.0"));
  assert.ok(DAE_DEFINITIONS[1].base.includes("secure documents"));
  assert.equal(DAE_STOCK.title, "The Builder");
});
