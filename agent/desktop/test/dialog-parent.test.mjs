// macOS: an Electron dialog with no parent window runs an app-modal loop that stops the main process until somebody answers. The page
// keeps drawing frames nobody takes, and the graphics helper grew to 540 GB on Dec 28 2026 behind an unanswered "Daebot X is ready".
// Every dialog call in the desktop app must name its window. The updater gets its dialog injected and is covered in updater.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(mjs|cjs|js)$/.test(n) ? [p] : [];
  });
}

test("no dialog in the desktop app opens without a parent window", () => {
  const bad = [];
  for (const f of files(src)) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (line.includes("// dialog-parent: ok")) return; // reviewed exception, the reason is on the same line
      // dialog.showMessageBox({ ... }), dialog.showOpenDialog({ ... }), dialog.showMessageBoxSync(...) and friends
      if (/dialog\.show\w*Sync\(/.test(line) || /dialog\.show(MessageBox|OpenDialog|SaveDialog)\(\s*(\{|undefined|null|opts\))/.test(line)) {
        bad.push(`${relative(src, f)}:${i + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(bad, [], `window-less dialogs stall the main process on macOS:\n${bad.join("\n")}`);
});

test("the guard catches the forms that leaked", () => {
  const leaks = ["dialog.showMessageBox({ type: 'info' })", "dialog.showMessageBox(undefined, {})", "dialog.showOpenDialog({ title: 'x' })", "dialog.showMessageBoxSync(w, {})"];
  for (const l of leaks) assert.ok(/dialog\.show\w*Sync\(/.test(l) || /dialog\.show(MessageBox|OpenDialog|SaveDialog)\(\s*(\{|undefined|null|opts\))/.test(l), l);
});
