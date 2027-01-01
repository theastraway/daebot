import { test } from "node:test";
import assert from "node:assert/strict";
import { mindBrandProblem } from "../../src/tools/mind-brand-check.ts";
const logo = '<img src="https://www.m-i-n-d.ai/landing-v1/mind-wordmark.png">';
test("a MIND page in the retired colours, or with the white logo on a light page, is sent back", () => {
  assert.match(mindBrandProblem(`<style>:root{--c:#FF6B5C}body{background:#0c0c0c}</style>${logo}`)!, /retired coral and teal/);
  assert.match(mindBrandProblem(`<style>h1{color:#ff6b5c}</style><h1>A seat, by m-i-n-d.ai</h1>`)!, /retired/, "no logo file at all");
  assert.match(mindBrandProblem(`<style>body{background:#0c0c0c}</style><b>M<i>i</i>ND</b>`)!, /typed as letters/);
  assert.match(mindBrandProblem(`<style>body{background:#0c0c0c}</style>${logo}<small>Wordmark is the file served at m-i-n-d.ai</small>`)!, /not for the page/);
  assert.match(mindBrandProblem(`<style>body{margin:0;background:#f7f4ef}</style>${logo}`)!, /logo cannot be seen/);
  assert.match(mindBrandProblem(`<style>:root{--paper:#fff}html,body{background:var(--paper)}</style>${logo}`)!, /logo cannot be seen/);
});
test("a MIND page keeps one look: no light version that turns it white under the white logo", () => {
  assert.match(mindBrandProblem(`<style>body{background:#0c0c0c}@media (prefers-color-scheme: light){body{background:#f5f0eb}}</style>${logo}`)!, /one look/);
});
test("the logo is never cropped or recoloured, and a photo may still be cropped", () => {
  const dark = "body{background:#0c0c0c}img{height:28px;object-fit:cover}";
  assert.match(mindBrandProblem(`<style>${dark}</style>${logo}`)!, /cuts letters off/);
  assert.match(mindBrandProblem(`<style>body{background:#0c0c0c}</style>${logo.replace("<img", '<img style="filter: invert(1)"')}`)!, /red accent/);
  assert.equal(mindBrandProblem(`<style>${dark}</style>${logo}<img src="https://example.com/team.jpg">`), undefined);
});
test("a right MIND page, a dark band, the dark logo on light, and other brands pass", () => {
  assert.equal(mindBrandProblem(`<style>body{background:radial-gradient(#F8ECDC22,transparent),#0c0c0c}</style>${logo}`), undefined);
  assert.equal(mindBrandProblem(`<style>body{background:#fff}</style><img data-on-dark src="https://www.m-i-n-d.ai/landing-v1/mind-wordmark.png">`), undefined);
  assert.equal(mindBrandProblem(`<style>body{background:#fff}</style><img src="https://www.m-i-n-d.ai/logo-words.png">`), undefined);
  assert.equal(mindBrandProblem(`<style>body{background:#0c0c0c}</style>${logo}<h1>MIND brand guide</h1><p>Red #F43F3F</p>`), undefined);
  assert.equal(mindBrandProblem(`<h1>Keep in mind</h1><p>Use #19A7A3</p>`), undefined);
  assert.equal(mindBrandProblem(`<style>body{background:#fff;color:#19A7A3}</style><h1>Sea Spa</h1>`), undefined);
});
