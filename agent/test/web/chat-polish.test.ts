import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

test("a retracted draft stays in its bubble, dimmed, and the rewrite streams into it; the gate card behind it is not printed", () => {
  const app = read("web/app.js");
  assert.doesNotMatch(app, /REWRITING_NOTE/);
  assert.match(app, /asst\.revising = true; asst\.streaming = true; paintAssistant\(asst\);/);
  assert.match(app, /if \(asst && asst\.revising\) \{ asst\.text = ""; asst\.revising = false; tr\.revising = null; \}/);
  assert.match(app, /if \(tr\.revising && tr\.revising === asst\) return asst;/);
  assert.match(app, /case "retract": \{ \/\/ the withheld draft never shows in a saved chat/);
  assert.match(app, /if \(!afterRetract\) items\.push\(\{ kind: "gate"/);
  assert.match(read("web/style.css"), /\.msg-asst\.revising \{ opacity: \.45;/);
  // The premise: every enforced retract in the runtime is followed by a gate event with the same verdict.
  const loop = read("src/loop.ts");
  for (const m of loop.matchAll(/yield \{ type: "retract", reason: (\w+)\.reason \};\s*\n\s*yield \{ type: "gate", verdict: (\w+),/g)) assert.equal(m[1], m[2]);
  // The one retract that is not a gate verdict: a deliverable's document moved to the canvas (skills/deliver.ts). It shows the same
  // "Rewriting" note and is followed by the canvas_show call, not by a gate card. Same retract when the document is already on the canvas
  // and the draft pasted it into the chat too (canvasTrimDue): one yield, two reasons.
  const canvasMoves = (loop.match(/type: "retract", reason: move \? "moving the document to the canvas" : "the document is already on the canvas"/g) || []).length;
  assert.equal(canvasMoves, 1);
  // The other one: the notes a model writes to itself before its answer are cut (dropRecheckTalk), and the answer streams in at once.
  const tidied = (loop.match(/type: "retract", reason: "removing notes to itself before the answer" \}; yield \{ type: "text", delta: finalText \}/g) || []).length;
  assert.equal(tidied, 1);
  assert.equal((loop.match(/type: "retract"/g) || []).length - canvasMoves - tidied, (loop.match(/yield \{ type: "retract", reason: \w+\.reason \};\s*\n\s*yield \{ type: "gate"/g) || []).length);
});

test("phones: the docked mascot comes up only while Daebot works, and a hidden mascot is never a tap target", () => {
  const css = read("web/brand/brand.css");
  const js = read("web/brand/brand.js");
  assert.match(js, /dock\.classList\.toggle\("busy", streaming \|\| thinking\)/);
  assert.match(css, /\.bot-dock:not\(\.show\):not\(\.voice-live\) m-bot \{ pointer-events: none; \}/);
  const phone = css.slice(css.indexOf("@media (max-width: 760px)"));
  assert.match(phone, /\.bot-dock\.show:not\(\.busy\):not\(\.voice-live\) \{ opacity: 0;/);
  assert.match(phone, /\.bot-dock\.show:not\(\.busy\):not\(\.voice-live\) m-bot \{ pointer-events: none; \}/);
});
