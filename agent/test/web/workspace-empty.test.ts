import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain browser module
import { EMPTY_STARTERS } from "../../web/board.js";

const web = (f: string) => readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8");

test("an empty Workspace says what it is for and offers things to build, which only fill the message box", () => {
  assert.equal(EMPTY_STARTERS.length, 5);
  for (const s of EMPTY_STARTERS) { assert.ok(s.label.length <= 24, s.label); assert.ok(s.prompt.length > 10); }
  assert.ok(EMPTY_STARTERS.some((s: { prompt: string }) => s.prompt.endsWith(" ")), "an open-ended one leaves the topic to the user");
  const board = web("board.js");
  assert.match(board, /Daebot's workspace\. The work it does for you shows here as tasks, and what it builds \(pages, charts, documents\) opens here\./);
  assert.doesNotMatch(board, /Nothing on the board yet/, "the old one-line empty note is gone");
  assert.match(board, /if \(st\.loaded && !st\.failed && !st\.rows\.length && app\.start\)/, "only when the board loaded and is empty");
  const app = web("app.js");
  const start = app.slice(app.indexOf("    start: (prompt) => {"), app.indexOf("    start: (prompt) => {") + 400);
  assert.match(start, /els\.input\.value = prompt/);
  assert.match(start, /setSelectionRange\(prompt\.length, prompt\.length\)/);
  assert.doesNotMatch(start, /requestSubmit/, "nothing is sent on its own");
});
