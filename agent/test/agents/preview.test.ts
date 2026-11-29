import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answers, extractHtml, previewFor, serveDir, serveHtml, staticRoot } from "../../src/likeness/preview.ts";

const PAGE = "<!doctype html><html><head><title>x</title></head><body><h1>Example Domain</h1></body></html>";

test("extractHtml: the largest html fence, else the bare document; prose alone is no page", () => {
  assert.equal(extractHtml(`Here it is:\n\`\`\`html\n${PAGE}\n\`\`\`\nPREVIEW: http://localhost:8000/`), PAGE);
  assert.equal(extractHtml(`\`\`\`css\nbody{}\n\`\`\`\n\`\`\`html\n<div>snippet</div>\n\`\`\`\n\`\`\`\n${PAGE}\n\`\`\``), PAGE, "a fragment or css fence is not the page");
  assert.equal(extractHtml(`Done.\n${PAGE}\nThat is all.`), PAGE);
  assert.equal(extractHtml("<HTML><body>hi</body></HTML>"), "<HTML><body>hi</body></HTML>");
  assert.equal(extractHtml("I built it and served it on port 8000."), undefined);
  assert.equal(extractHtml(undefined as unknown as string), undefined);
});

test("serveHtml: the page at / on 127.0.0.1, 404 elsewhere, closed after", async () => {
  const p = await serveHtml(PAGE);
  assert.match(p.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  const r = await fetch(p.url);
  assert.equal(r.status, 200); assert.match(r.headers.get("content-type")!, /text\/html/);
  assert.equal(await r.text(), PAGE);
  assert.equal((await fetch(p.url + "index.html")).status, 200);
  assert.equal((await fetch(p.url + "etc/passwd")).status, 404);
  assert.equal((await fetch(p.url, { method: "POST", body: "x" })).status, 404);
  await p.close();
  assert.equal(await answers(p.url, 1000), false, "nothing answers once closed");
});

test("serveDir: static files with types, a folder's index.html, nothing outside the folder (dot-dot or symlink)", async () => {
  const base = mkdtempSync(join(tmpdir(), "pv-"));
  const site = join(base, "site");
  mkdirSync(join(site, "sub"), { recursive: true });
  writeFileSync(join(site, "index.html"), PAGE);
  writeFileSync(join(site, "app.css"), "body{color:red}");
  writeFileSync(join(site, "sub", "index.html"), "<p>sub</p>");
  writeFileSync(join(base, "secret.txt"), "TOP SECRET");
  symlinkSync(join(base, "secret.txt"), join(site, "leak.txt"));
  const p = await serveDir(site);
  try {
    assert.equal(await (await fetch(p.url)).text(), PAGE);
    const css = await fetch(p.url + "app.css");
    assert.match(css.headers.get("content-type")!, /text\/css/);
    assert.equal(await (await fetch(p.url + "sub/")).text(), "<p>sub</p>");
    assert.equal((await fetch(p.url + "missing.png")).status, 404);
    for (const bad of ["..%2fsecret.txt", "%2e%2e/secret.txt", "leak.txt"]) {
      const r = await fetch(p.url + bad);
      assert.notEqual(r.status, 200, bad);
      assert.doesNotMatch(await r.text(), /TOP SECRET/, bad);
    }
  } finally { await p.close(); }
});

test("staticRoot: the checkout's index.html (root first, then dist/build/out/public/site/docs)", () => {
  const a = mkdtempSync(join(tmpdir(), "sr-"));
  assert.equal(staticRoot(a), undefined);
  mkdirSync(join(a, "public")); writeFileSync(join(a, "public", "index.html"), PAGE);
  assert.equal(staticRoot(a), join(a, "public"));
  mkdirSync(join(a, "dist")); writeFileSync(join(a, "dist", "index.html"), PAGE);
  assert.equal(staticRoot(a), join(a, "dist"));
  writeFileSync(join(a, "index.html"), PAGE);
  assert.equal(staticRoot(a), a);
});

test("previewFor: write serves the draft; build uses a live PREVIEW, else the checkout's index.html, else says why", async () => {
  const w = await previewFor({ mode: "write", report: `\`\`\`html\n${PAGE}\n\`\`\`` });
  assert.ok(w.preview); assert.equal(await (await fetch(w.url!)).text(), PAGE); await w.preview!.close();
  assert.match((await previewFor({ mode: "write", report: "Done. PREVIEW: http://localhost:8000/" })).note!, /the draft has no HTML page/);

  const live = await serveHtml(PAGE);
  try {
    const b1 = await previewFor({ mode: "build", report: "", claimed: live.url });
    assert.equal(b1.url, live.url); assert.equal(b1.preview, undefined, "the helper's own server is used as is");
  } finally { await live.close(); }

  const co = mkdtempSync(join(tmpdir(), "co-"));
  mkdirSync(join(co, "dist")); writeFileSync(join(co, "dist", "index.html"), PAGE);
  const b2 = await previewFor({ mode: "build", report: "", cwd: co, claimed: "http://127.0.0.1:9/", check: async () => false });
  assert.ok(b2.preview, "a dead PREVIEW falls back to the checkout"); assert.equal(await (await fetch(b2.url!)).text(), PAGE); await b2.preview!.close();

  const empty = mkdtempSync(join(tmpdir(), "co-"));
  assert.match((await previewFor({ mode: "build", report: "", cwd: empty, claimed: "http://localhost:4000/", check: async () => false })).note!, /nothing answers at http:\/\/localhost:4000/);
  assert.match((await previewFor({ mode: "build", report: "", cwd: empty })).note!, /no preview URL and the checkout has no index.html/);
});
