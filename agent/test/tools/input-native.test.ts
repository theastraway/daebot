import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPlan, ensureInputHelper, nativeInputEnabled, toKeyOp } from "../../src/tools/input-native.ts";
import type { NativePlan } from "../../src/tools/input-native.ts";
import { createComputerTool } from "../../src/tools/computer.ts";

const ctx = { cwd: "/", sessionId: "s" };
const SHOT_OUT = "DAEBOT_STEP 1\r\nDAEBOT_SHOT 1366 768 2732 1536 10 20\r\nQUJD\r\nDAEBOT_DONE\r\n";
const O = { maxWidth: 1366, settleMs: 600, stepSettleMs: 150, maxText: 2000, maxWaitS: 10 };

test("native input: key combos map to virtual keys", () => {
  assert.deepEqual(toKeyOp("ctrl+s"), { mods: [0x11], ch: "s" });
  assert.deepEqual(toKeyOp("Ctrl+Shift+S"), { mods: [0x11, 0x10], ch: "s" });
  assert.deepEqual(toKeyOp("alt+f4"), { mods: [0x12], vk: 0x73 });
  assert.deepEqual(toKeyOp("enter"), { mods: [], vk: 0x0d });
  assert.deepEqual(toKeyOp("win"), { mods: [], vk: 0x5b });
  assert.deepEqual(toKeyOp("win+shift+s"), { mods: [0x5b, 0x10], ch: "s" });
  assert.deepEqual(toKeyOp("ctrl++"), { mods: [0x11], ch: "+" });
  assert.ok("error" in toKeyOp("ctrl+alt+delete"));
  assert.ok("error" in toKeyOp("hyper+x"));
  assert.ok("error" in toKeyOp("ctrl+banana"));
  assert.ok("error" in toKeyOp("+"));
});

test("native input: a batch becomes one plan with the same markers, settles and screenshots", () => {
  const p = buildPlan([
    { action: "click", args: { x: 5, y: "6" }, shot: true },
    { action: "type", args: { text: "O'Brien {x}" }, shot: false },
    { action: "key", args: { keys: "enter" }, shot: false },
  ], true, { ...O, hidePid: 42 });
  assert.ok("plan" in p);
  const plan = (p as { plan: NativePlan }).plan;
  assert.equal(plan.hidePid, 42);
  assert.ok(plan.consoleProcs.includes("powershell") && plan.consoleClasses.includes("ConsoleWindowClass"));
  assert.deepEqual(plan.ops, [
    { op: "click", x: 5, y: 6, button: "left", count: 1 }, { op: "mark", n: 1 }, { op: "shot", settle: 150 },
    { op: "type", text: "O'Brien {x}" }, { op: "mark", n: 2 }, { op: "sleep", ms: 150 },
    { op: "key", mods: [], vk: 0x0d }, { op: "mark", n: 3 }, { op: "shot", settle: 600 },
  ]);
  const dbl = buildPlan([{ action: "double_click", args: { x: 1, y: 2 }, shot: false }], false, O);
  assert.ok("plan" in dbl && dbl.plan.ops[0].op === "click" && (dbl.plan.ops[0] as { count: number }).count === 2);
  assert.ok("error" in buildPlan([{ action: "click", args: {}, shot: false }], true, O));
  assert.ok("error" in buildPlan([{ action: "type", args: { text: "x".repeat(2001) }, shot: false }], true, O));
  assert.ok("error" in buildPlan([{ action: "scroll", args: { amount: 0 }, shot: false }], true, O));
  const w = buildPlan([{ action: "wait", args: { seconds: 99 }, shot: false }], false, O);
  assert.ok("plan" in w && (w.plan.ops[0] as { ms: number }).ms === 10_000);
});

test("native input: the computer tool uses the native runner and reads its output", async () => {
  let seen: NativePlan | undefined;
  let psCalled = false;
  const tool = createComputerTool(async () => { psCalled = true; return { code: 0, stdout: "", stderr: "" }; }, undefined, {
    desktopPid: 7, native: async (plan) => { seen = plan; return { code: 0, stdout: SHOT_OUT, stderr: "" }; },
  });
  const r = await tool.run({ action: "click", x: 5, y: 6 }, ctx);
  assert.equal(r.ok, true);
  assert.equal(psCalled, false);
  assert.deepEqual(r.images, ["data:image/jpeg;base64,QUJD"]);
  assert.match(r.output, /Did click at 5,6\. Screenshot 1366x768/);
  assert.equal(seen?.hidePid, 7);
  assert.deepEqual(seen?.ops.slice(0, 2), [{ op: "click", x: 5, y: 6, button: "left", count: 1 }, { op: "mark", n: 1 }]);
});

test("native input: a console target is refused, and an unavailable helper falls back to PowerShell", async () => {
  const blocked = await createComputerTool(async () => ({ code: 0, stdout: SHOT_OUT, stderr: "" }), undefined, {
    native: async () => ({ code: 3, stdout: "DAEBOT_BLOCKED WindowsTerminal | CASCADIA_HOSTING_WINDOW_CLASS | x\n", stderr: "" }),
  }).run({ action: "type", text: "dir" }, ctx);
  assert.equal(blocked.ok, false);
  assert.match(blocked.output, /refused/);
  let psScript = "";
  const fb = await createComputerTool(async (s) => { psScript = s; return { code: 0, stdout: SHOT_OUT, stderr: "" }; }, undefined, {
    native: async () => ({ code: null, stdout: "", stderr: "NATIVE_UNAVAILABLE no csc" }),
  }).run({ action: "click", x: 1, y: 2 }, ctx);
  assert.equal(fb.ok, true);
  assert.ok(psScript.includes("P 1 2"));
});

test("native input: switch and platform", () => {
  assert.equal(nativeInputEnabled({}, "win32"), true);
  assert.equal(nativeInputEnabled({ DAEBOT_NATIVE_INPUT: "0" }, "win32"), false);
  assert.equal(nativeInputEnabled({}, "darwin"), false);
});

test("native input: the helper compiles and answers a probe on Windows", { skip: process.platform !== "win32" }, async () => {
  const home = mkdtempSync(join(tmpdir(), "daebot-input-test-"));
  try {
    const r = await ensureInputHelper(home);
    assert.ok(r.path, r.error);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
