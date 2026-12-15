import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error plain browser module
import { installHost, installCommands } from "../../web/download/download.js";

const ROOT = join(import.meta.dirname, "..", "..");

test("install commands name daebot.m-i-n-d.ai when the page was loaded from it", () => {
  assert.deepEqual(installCommands("daebot.m-i-n-d.ai"), {
    sh: "curl -fsSL https://daebot.m-i-n-d.ai/install.sh | bash",
    ps1: "irm https://daebot.m-i-n-d.ai/install.ps1 | iex",
  });
  assert.equal(installHost("DAEBOT.M-I-N-D.AI."), "daebot.m-i-n-d.ai");
});

test("daebot.live and every other host keep the daebot.live commands", () => {
  for (const h of ["daebot.live", "sandbox.daebot.live", "localhost", "127.0.0.1", "m-i-n-d.ai", "daebot.m-i-n-d.ai.evil.com", "evil.com", "", undefined]) {
    assert.equal(installHost(h), "daebot.live", String(h));
  }
  assert.equal(installCommands("daebot.live").sh, "curl -fsSL https://daebot.live/install.sh | bash");
});

test("the page's command boxes are tagged so the script can swap the host, and keep daebot.live without scripts", () => {
  const html = readFileSync(join(ROOT, "web", "download", "index.html"), "utf8");
  assert.match(html, /<div class="dl-cmd" data-install="sh"><code>curl -fsSL https:\/\/daebot\.live\/install\.sh \| bash<\/code>/);
  assert.match(html, /<div class="dl-cmd" data-install="ps1"><code>irm https:\/\/daebot\.live\/install\.ps1 \| iex<\/code>/);
});

test("CLI help offers daebot.m-i-n-d.ai where daebot.live is blocked", () => {
  const src = readFileSync(join(ROOT, "src", "cli.ts"), "utf8");
  assert.ok(src.includes("If your network blocks daebot.live, use daebot.m-i-n-d.ai in its place"));
});

test("iOS calendar denial text names no host", () => {
  const swift = readFileSync(join(ROOT, "ios", "ios", "App", "App", "DaebotCalendar.swift"), "utf8");
  assert.ok(swift.includes(`Self.failure("Calendar access is only available to Daebot's own pages.")`));
  assert.ok(!swift.includes("own pages on daebot.live"));
});
