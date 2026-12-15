// The public sign-in page names the company and links its privacy policy and terms, and carries no curl-pipe installer
// (signals web filters use to tell a real product from a credential-phishing page; to-do 989414c5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../../web/login.html", import.meta.url), "utf8");

test("login page: company, privacy and terms are linked over https", () => {
  assert.match(html, /Astra AI LLC/);
  assert.match(html, /href="https:\/\/www\.m-i-n-d\.ai\/privacy"/);
  assert.match(html, /href="https:\/\/www\.m-i-n-d\.ai\/terms"/);
  assert.match(html, /href="https:\/\/theastraway\.com"/);
});

test("login page: no curl-pipe or irm-pipe installer", () => {
  assert.doesNotMatch(html, /curl\s+-fsSL|\|\s*bash|irm\s+https?:\/\/\S+\s*\|\s*iex/i);
});
