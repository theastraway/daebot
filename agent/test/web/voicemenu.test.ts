import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain browser module
import { VOICE_MODES, isOn } from "../../web/voicemenu.js";

const src = readFileSync(new URL("../../web/voicemenu.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");

test("one voice control: the menu lists every voice mode, each driving a button that still exists", () => {
  assert.deepEqual(VOICE_MODES.map((m: { id: string }) => m.id), ["btn-vchat", "btn-convo", "btn-speak"]);
  for (const m of VOICE_MODES) { assert.match(html, new RegExp(`id="${m.id}"`)); assert.ok(m.hint.length > 10); }
  assert.match(html, /id="btn-voice-more"[^>]*aria-haspopup="menu"/);
  assert.match(html, /id="voice-menu"[^>]*role="menu"/);
  assert.match(html, /class="vm-modes" hidden/, "the old Speak and Hands-free buttons stay wired but out of the header");
  assert.doesNotMatch(src, /innerHTML/);
  assert.equal(isOn({ getAttribute: () => "true" }), true);
  assert.equal(isOn({ getAttribute: () => null }), false);
  assert.equal(isOn(null), false);
});
