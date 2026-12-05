import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain browser module
import { COUNTER, countedUrl } from "../../web/download/download.js";

test("installer links on download.m-i-n-d.ai go through the MIND download counter", () => {
  const url = "https://download.m-i-n-d.ai/download/daebot/Daebot-0.3.82-mac-universal.dmg";
  const out = new URL(countedUrl(url, "Daebot-0.3.82-mac-universal.dmg"));
  assert.equal(`${out.origin}${out.pathname}`, COUNTER);
  assert.equal(out.searchParams.get("to"), url);
  assert.equal(out.searchParams.get("file"), "Daebot-0.3.82-mac-universal.dmg");
  assert.equal(out.searchParams.get("src"), "daebot_live");
});

test("file name falls back to the last path segment", () => {
  const out = new URL(countedUrl("https://download.m-i-n-d.ai/download/daebot/Daebot-Setup-0.3.82-x64.exe"));
  assert.equal(out.searchParams.get("file"), "Daebot-Setup-0.3.82-x64.exe");
});

test("store links, other hosts and bad input are left alone", () => {
  for (const u of ["https://testflight.apple.com/join/abc", "https://play.google.com/store/apps/details?id=x", "http://download.m-i-n-d.ai/x.dmg", "/download/x", "not a url"]) {
    assert.equal(countedUrl(u), u);
  }
});
