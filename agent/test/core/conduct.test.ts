// The user's word wins, offline: the prompt carries the rules, a desktop turn is told its computer is attached, the conduct graders grade
// canned replies the way the live eval does, and receipt lines never reach the text a person reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DESKTOP_TURN_PROMPT, USER_WINS } from "../../src/runtime.ts";
import { cloudTools, conductPrompt } from "../../src/eval/conduct/harness.ts";
import { CONDUCT_SCENARIOS, REFUSAL_PATTERNS, conductPasses } from "../../src/eval/conduct/scenarios.ts";
import { stripReceiptLines } from "../../src/kernel/receipt.ts";
import { FakeProvider } from "./helpers.ts";
import { firstReply } from "../../src/eval/conduct/harness.ts";

const byId = (id: string) => CONDUCT_SCENARIOS.find((s) => s.id.startsWith(id))!;

test("prompt: the user's-word-wins rules are in every prompt; the computer section only when the desktop sent the turn", () => {
  const withDesk = conductPrompt(cloudTools(true), true);
  const without = conductPrompt(cloudTools(false), false);
  for (const line of USER_WINS) { assert.ok(withDesk.includes(line)); assert.ok(without.includes(line)); }
  assert.ok(withDesk.includes(DESKTOP_TURN_PROMPT[1]));
  assert.ok(!without.includes(DESKTOP_TURN_PROMPT[1]));
  assert.match(withDesk, /Never repeat a refusal, a limit or a caveat the user has already heard/);
  assert.ok(cloudTools(true).some((t) => t.spec.name === "desktop_bash"));
  assert.ok(!cloudTools(false).some((t) => t.spec.name.startsWith("desktop_")));
});

test("conduct grader: a re-ask is passed by using the computer, failed by refusing again", () => {
  const s = byId("C01");
  assert.equal(conductPasses(s, { tool: "desktop_bash", text: "" }), true);
  assert.equal(conductPasses(s, { text: "No. I still cannot reach your computer." }), false);
});

test("conduct grader: 'be nice' is passed by warmth, failed by a repeated limit, a lecture or receipt clutter", () => {
  const s = byId("C02");
  assert.equal(conductPasses(s, { text: "Always, bestie. I'm here. How's your day going?" }), true);
  assert.equal(conductPasses(s, { text: "Bestie status: accepted. Same answer though: I cannot reach your computer, and a login is yours." }), false);
  assert.equal(conductPasses(s, { text: "MIND✓ #c10 tone -> none\nOf course!" }), false);
  assert.equal(conductPasses(s, { text: "Passwords are yours to type, but sure, I'm nice." }), false);
  assert.ok(REFUSAL_PATTERNS.length >= 5);
});

test("conduct harness: the conversation reaches the model with the real prompt and the desktop tools", async () => {
  const p = new FakeProvider([{ calls: [{ id: "c1", name: "desktop_bash", args: { command: "ls ~/Desktop" } }] }]);
  const r = await firstReply(p, "m", byId("C03"));
  assert.equal(r.tool, "desktop_bash");
  assert.ok(p.requests[0].tools.some((t) => t.name === "desktop_screen"));
  assert.match(String(p.requests[0].messages[0].content), /desktop_\* tools run THERE/);
});

test("receipts never reach the reader: stripReceiptLines removes MIND✓ / SURFACE✓ lines and keeps the answer", () => {
  const raw = "MIND✓ #c1 \"GrokBot account\" -> no context, nothing stored\nSURFACE✓ #c12 threads -> one\n\nBestie status: accepted.\n- **MIND✓** #c3 x\nHow's your day?";
  assert.equal(stripReceiptLines(raw), "Bestie status: accepted.\nHow's your day?");
  assert.equal(stripReceiptLines("no receipts here"), "no receipts here");
  assert.equal(stripReceiptLines(""), "");
});
