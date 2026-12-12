import { test } from "node:test";
import assert from "node:assert/strict";
import { createComputerTool } from "../../src/tools/computer.ts";
import { COMMIT_RE, guardedModel } from "../../src/tools/computer-guard.ts";

// Frame 1366x768: 0-1000 maps x*1.366, y*0.768.
const SHOT_OUT = "DAEBOT_SHOT 1366 768 2732 1536 10 20\r\nQUJD\r\nDAEBOT_DONE\r\n";
const qwen = (sessionId = "s") => ({ cwd: "/", sessionId, model: "qwen/qwen4-35b-a3b" });
const env = {} as NodeJS.ProcessEnv;

function harness() {
  const scripts: string[] = [];
  const tool = createComputerTool(async (script) => { scripts.push(script); return { code: 0, stdout: SHOT_OUT, stderr: "" }; }, undefined, { env, native: false, desktopPid: undefined });
  return { tool, scripts };
}

test("guard: on for Qwen, off for Claude, env override both ways", () => {
  assert.equal(guardedModel("qwen/qwen4-35b-a3b", env), true);
  assert.equal(guardedModel("openrouter/qwen/qwen4-max", env), true);
  assert.equal(guardedModel("anthropic/claude-opus-5.5", env), false);
  assert.equal(guardedModel(undefined, env), false);
  assert.equal(guardedModel("mind:qwen/qwen4-35b-a3b", env), true);
  assert.equal(guardedModel("anthropic/claude-opus-5.5", { DAEBOT_COMPUTER_GUARD: "1" }), true);
  assert.equal(guardedModel("qwen/qwen4-35b-a3b", { DAEBOT_COMPUTER_GUARD: "0" }), false);
});

test("guard: commit labels are recognised, ordinary cells are not", () => {
  for (const t of ["Next >", "Save", "OK", "Finish", "Close estimate", "Yes", "Apply"]) assert.ok(COMMIT_RE.test(t), t);
  for (const t of ["Quantity cell, row 3", "Line items tab", "Room: Kitchen", "Description field"]) assert.ok(!COMMIT_RE.test(t), t);
});

test("guard: Claude keeps the unchanged pixel path (no target needed, no verify)", async () => {
  const { tool, scripts } = harness();
  const r = await tool.run({ action: "click", x: 5, y: 6 }, { cwd: "/", sessionId: "c", model: "anthropic/claude-opus-5.5" });
  assert.equal(r.ok, true);
  assert.ok(scripts[0].includes("P 5 6"));
  assert.doesNotMatch(r.output, /Guarded/);
});

test("guard: screenshot first, then 0-1000 coordinates map to screenshot pixels", async () => {
  const { tool, scripts } = harness();
  const early = await tool.run({ action: "click", x: 500, y: 500, target: "Quantity cell, row 3" }, qwen());
  assert.equal(early.ok, false);
  assert.match(early.output, /screenshot first/);
  const shot = await tool.run({ action: "screenshot" }, qwen());
  assert.equal(shot.ok, true);
  assert.match(shot.output, /Guarded mode: x\/y are 0-1000/);
  const out = await tool.run({ action: "click", x: 500, y: 500, target: "Quantity cell, row 3" }, qwen());
  assert.equal(out.ok, true);
  assert.ok(scripts[scripts.length - 1].includes("P 683 384"), "500,500 -> 683,384 in a 1366x768 shot");
  const bad = await tool.run({ action: "verify", target: "Quantity cell, row 3", ok: true }, qwen());
  assert.equal(bad.ok, true);
  const range = await tool.run({ action: "click", x: 1200, y: 5, target: "Description field" }, qwen());
  assert.equal(range.ok, false);
  assert.match(range.output, /x must be 0-1000/);
});

test("guard: every click needs a target, and must be the last input of its call", async () => {
  const { tool } = harness();
  await tool.run({ action: "screenshot" }, qwen());
  const noTarget = await tool.run({ action: "click", x: 10, y: 10 }, qwen());
  assert.equal(noTarget.ok, false);
  assert.match(noTarget.output, /needs target/);
  const typeAfter = await tool.run({ actions: [{ action: "click", x: 10, y: 10, target: "Quantity cell" }, { action: "type", text: "12" }] }, qwen());
  assert.equal(typeAfter.ok, false);
  assert.match(typeAfter.output, /last input of its call/);
  const blind = await tool.run({ action: "click", x: 10, y: 10, target: "Quantity cell", screenshot: false }, qwen());
  assert.equal(blind.ok, false);
  assert.match(blind.output, /must return a screenshot/);
});

test("guard: no typing until the click is verified; a verified click unlocks typing", async () => {
  const { tool, scripts } = harness();
  await tool.run({ action: "screenshot" }, qwen());
  assert.equal((await tool.run({ action: "click", x: 300, y: 400, target: "Quantity cell, row 3" }, qwen())).ok, true);
  const typed = await tool.run({ action: "type", text: "12" }, qwen());
  assert.equal(typed.ok, false);
  assert.match(typed.output, /not verified/);
  const n = scripts.length;
  const v = await tool.run({ action: "verify", target: "Quantity cell, row 3", ok: true, seen: "row 3 quantity cell in edit mode" }, qwen());
  assert.equal(v.ok, true);
  assert.equal(scripts.length, n, "verify runs no script");
  assert.match(v.output, /You may type/);
  const ok = await tool.run({ action: "type", text: "12" }, qwen());
  assert.equal(ok.ok, true);
  assert.ok(scripts[scripts.length - 1].includes("SendWait('12')"));
});

test("guard: a commit control needs hover, verify, then the same spot with recheck", async () => {
  const { tool } = harness();
  await tool.run({ action: "screenshot" }, qwen());
  const direct = await tool.run({ action: "click", x: 900, y: 950, target: "Next >" }, qwen());
  assert.equal(direct.ok, false);
  assert.match(direct.output, /saves or commits/);
  assert.equal((await tool.run({ action: "move", x: 900, y: 950, target: "Next >" }, qwen())).ok, true);
  const early = await tool.run({ action: "click", x: 900, y: 950, target: "Next >", recheck: true }, qwen());
  assert.equal(early.ok, false, "the hover is not verified yet");
  const v = await tool.run({ action: "verify", target: "Next >", ok: true, seen: "pointer on Next >" }, qwen());
  assert.match(v.output, /recheck:true/);
  const far = await tool.run({ action: "click", x: 700, y: 950, target: "Next >", recheck: true }, qwen());
  assert.equal(far.ok, false, "a different spot than the verified hover");
  const good = await tool.run({ action: "click", x: 902, y: 948, target: "Next >", recheck: true }, qwen());
  assert.equal(good.ok, true);
  // The armed hover is used up: a second commit click needs a new hover.
  await tool.run({ action: "verify", target: "Next >", ok: true }, qwen());
  const again = await tool.run({ action: "click", x: 902, y: 948, target: "Next >", recheck: true }, qwen());
  assert.equal(again.ok, false);
});

test("guard: two failed verifies lock all input for the session, other sessions are unaffected", async () => {
  const { tool } = harness();
  await tool.run({ action: "screenshot" }, qwen());
  await tool.run({ action: "click", x: 300, y: 400, target: "Quantity cell, row 3" }, qwen());
  const f1 = await tool.run({ action: "verify", target: "Quantity cell, row 3", ok: false, seen: "row 4 is selected" }, qwen());
  assert.match(f1.output, /failed \(1 of 2\)/);
  assert.equal((await tool.run({ action: "key", keys: "escape" }, qwen())).ok, true, "escape is allowed after a failure");
  await tool.run({ action: "click", x: 300, y: 380, target: "Quantity cell, row 3" }, qwen());
  // Verifying a different target than the one clicked counts as a failure.
  const f2 = await tool.run({ action: "verify", target: "Price cell", ok: true }, qwen());
  assert.match(f2.output, /STOPPED/);
  assert.match(f2.output, /client to-do/);
  const locked = await tool.run({ action: "click", x: 10, y: 10, target: "Description field" }, qwen());
  assert.equal(locked.ok, false);
  assert.match(locked.output, /locked/);
  assert.equal((await tool.run({ action: "screenshot" }, qwen())).ok, true, "looking is still allowed");
  await tool.run({ action: "screenshot" }, qwen("other"));
  assert.equal((await tool.run({ action: "click", x: 10, y: 10, target: "Description field" }, qwen("other"))).ok, true);
});

test("guard: read-only blocks typing, keys and commit clicks but allows navigation", async () => {
  const { tool } = harness();
  await tool.run({ action: "screenshot", read_only: true }, qwen());
  assert.equal((await tool.run({ action: "click", x: 100, y: 100, target: "Line items tab" }, qwen())).ok, true);
  await tool.run({ action: "verify", target: "Line items tab", ok: true }, qwen());
  const t = await tool.run({ action: "type", text: "x" }, qwen());
  assert.equal(t.ok, false);
  assert.match(t.output, /read-only/);
  const k = await tool.run({ action: "key", keys: "ctrl+s" }, qwen());
  assert.equal(k.ok, false);
  const c = await tool.run({ action: "click", x: 900, y: 950, target: "Save" }, qwen());
  assert.equal(c.ok, false);
  assert.match(c.output, /read-only/);
  // read_only is sticky for the session even when a later call omits it.
  assert.equal((await tool.run({ action: "type", text: "x", read_only: false }, qwen())).ok, false);
  const ro = createComputerTool(async () => ({ code: 0, stdout: SHOT_OUT, stderr: "" }), undefined, { env: { DAEBOT_COMPUTER_READONLY: "1" }, native: false });
  await ro.run({ action: "screenshot" }, qwen());
  assert.equal((await ro.run({ action: "type", text: "x" }, qwen())).ok, false);
});

test("guard: a dry-run click does not need a verify", async () => {
  const { tool } = harness();
  await tool.run({ action: "screenshot" }, qwen());
  const d = await tool.run({ action: "click", x: 10, y: 10, target: "Description field", dry_run: true }, qwen());
  assert.equal(d.ok, true);
  assert.equal((await tool.run({ action: "click", x: 20, y: 20, target: "Description field" }, qwen())).ok, true);
});

test("computer: a Windows dry run clicks and types nothing, and still returns a screenshot", async () => {
  const scripts: string[] = [];
  const tool = createComputerTool(async (script) => { scripts.push(script); return { code: 0, stdout: SHOT_OUT, stderr: "" }; }, undefined, { env, native: false });
  const r = await tool.run({ actions: [{ action: "click", x: 5, y: 6 }, { action: "type", text: "12" }], dry_run: true }, { cwd: "/", sessionId: "d" });
  assert.equal(r.ok, true);
  assert.match(r.output, /Would do: DRY RUN click at 5,6; DRY RUN type 2 chars\. Dry run: nothing was clicked or typed/);
  assert.equal(scripts.length, 1);
  assert.ok(!scripts[0].includes("P 5 6") && !scripts[0].includes("SendWait('12')"), "no input in the script");
  assert.ok(scripts[0].includes("Take-Shot"));
  const envDry = createComputerTool(async (script) => { scripts.push(script); return { code: 0, stdout: SHOT_OUT, stderr: "" }; }, undefined, { env: { DAEBOT_COMPUTER_DRY_RUN: "1" }, native: false });
  await envDry.run({ action: "click", x: 7, y: 8 }, { cwd: "/", sessionId: "d" });
  assert.ok(!scripts[scripts.length - 1].includes("P 7 8"));
});
