import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const web = (f: string) => readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8");

test("Studio on a phone: one header row; the tools move into the title row and back to the bar on wider screens", () => {
  const js = web("studio.js");
  assert.match(js, /if \(phone \? tools\.parentElement !== top : tools\.parentElement !== bar\) \{ if \(phone\) top\.insertBefore\(tools, timeBox\); else bar\.append\(tools\); \}/);
  const css = web("style.css");
  assert.match(css, /\.studio\.phone \.oc-bar \{ display: none; \}/);
  assert.match(css, /\.studio\.phone \.oc-title, \.studio\.phone \.oc-runs \.oc-chip\.live \{ display: none; \}/, "the app header says Daebot; Live is a bottom tab");
});

test("Projects on a phone: the explainer goes so the first projects and to-dos are on screen; desktop keeps it", () => {
  const css = web("style.css");
  assert.match(css, /\.studio\.phone \.pj-sub \{ display: none; \}/);
  assert.match(css, /\.pj-sub \{ margin: 6px 0 0;/, "the desktop rule is untouched");
});
