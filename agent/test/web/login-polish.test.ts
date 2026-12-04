import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const web = (f: string) => readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8");

test("sign-in: the app size is in decimal MB, the same number the download page shows", () => {
  assert.match(web("login.js"), /Math\.round\(file\.size \/ 1e6\)\} MB/);
  assert.doesNotMatch(web("login.js"), /1048576/);
  assert.match(web("download/download.js"), /Math\.round\(bytes \/ 1e6\)\} MB/);
});

test("sign-in: the owner code is a small toggle that says what it is, not an uppercase heading over nothing", () => {
  const html = web("login.html"), css = web("login.css");
  assert.match(html, /<summary>Have an owner access code\?<\/summary>/);
  assert.match(css, /\.login-owner summary \{[^}]*list-style: none;/);
  assert.match(css, /\.login-owner summary::before \{/);
  assert.match(css, /\.login-owner\[open\] summary::before \{ transform: rotate\(45deg\); \}/);
  assert.doesNotMatch(css, /\.login-owner summary \{[^}]*text-transform: uppercase/);
});

test("sign-in: the footer no longer repeats the Download button right above it", () => {
  assert.doesNotMatch(web("login.html"), /login-foot-link/);
  assert.match(web("login.html"), /class="get-app-other" href="\/download\/"/, "the other platforms link stays");
});
