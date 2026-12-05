// Dec 5 2026: on the sandbox a Workspace canvas page looked clipped into a small top-left box at 390 and 1440. The frame filled the
// panel; the page inside was laid out at 1/DPR of it, only under Playwright's emulated device scale, because Chromium runs the canvas's
// sandboxed frame in its own process (IsolateSandboxedIframes) and applies the emulated scale twice there. Real browsers draw it at
// full size. These tests pin the fix to the screenshot tooling and the check that catches the failure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain script module
import { SCREENSHOT_CHROME_ARGS, screenshotLaunchOptions } from "../../scripts/pw-chrome.mjs";
// @ts-expect-error plain script module
import { frameFits } from "../../scripts/canvas-fit.mjs";

const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

test("screenshot runs launch Chromium without sandboxed-frame process isolation, so an emulated scale does not shrink the canvas", () => {
  assert.deepEqual(SCREENSHOT_CHROME_ARGS, ["--disable-features=IsolateSandboxedIframes"]);
  assert.deepEqual(screenshotLaunchOptions({}), { args: SCREENSHOT_CHROME_ARGS });
  assert.equal(screenshotLaunchOptions({ CHROME_PATH: "/x/chrome" }).executablePath, "/x/chrome");
  // Every script of ours that emulates a device scale launches with it.
  for (const f of ["scripts/studio-shots.mjs", "scripts/canvas-check.mjs"]) {
    const src = read(f);
    if (!/deviceScaleFactor:/.test(src)) continue;
    assert.match(src, /chromium\.launch\(screenshotLaunchOptions\(\)\)/, f);
  }
});

test("the canvas check fails a page laid out at a fraction of its frame and passes one at full size", () => {
  // Measured on the sandbox at 1440, deviceScaleFactor 2, without the flag: the frame 578x803, its page 289x402.
  const shrunk = frameFits({ width: 577.8, height: 803.25 }, { width: 289, height: 402, scrollHeight: 5586 });
  assert.equal(shrunk.ok, false);
  assert.match(shrunk.why, /289x402 inside a 578x803 frame/);
  const full = frameFits({ width: 577.8, height: 803.25 }, { width: 578, height: 803, scrollHeight: 3586 });
  assert.equal(full.ok, true);
  assert.match(full.why, /scrolls/);
  assert.equal(frameFits(null, { width: 1, height: 1, scrollHeight: 1 }).ok, false);
  assert.equal(frameFits({ width: 1, height: 1 }, undefined).ok, false);
});

test("the canvas frame itself fills the stage at every width (the app's own CSS)", () => {
  const css = read("web/style.css");
  assert.match(css, /\.cv-stage \{ position: relative; flex: 1; min-height: 0;/);
  assert.match(css, /\.cv-frame \{ display: block; width: 100%; height: 100%; border: 0;/);
});
