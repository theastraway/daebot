import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("download page fits a phone: the panel column cannot grow past the screen, commands scroll in their own box", () => {
  const css = readFileSync(new URL("../../web/download/download.css", import.meta.url), "utf8");
  assert.match(css, /grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /\.dl-card, \.dl-term, \.dl-cmd, \.dl-list \{ min-width: 0; max-width: 100%; \}/);
  assert.match(css, /\.dl-cmd code \{[^}]*min-width: 0; overflow-x: auto;/);
});
