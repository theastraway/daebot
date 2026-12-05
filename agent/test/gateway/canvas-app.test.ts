// Multi-file apps on the canvas (canvas_show kind app), their inlined preview, Save to MIND / Publish through /ws/mind/canvas/save, and
// canvas_show on hosted Daebot (a page shown to the user only, in a sandboxed frame with no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { canvasFromArgs, canvasFiles, MAX_CANVAS_FILES } from "../../src/tools/canvas.ts";
import { createCanvasBook, inlineApp, canvasAppCsp, appFilePath, appType, CANVAS_APP_TICKET_MS, CANVAS_CSP, MAX_BOOK_CHARS, MAX_TICKETS } from "../../src/gateway/canvas.ts";
import { createMindWorkApi } from "../../src/gateway/mind-work.ts";
import { hostedToolAllowed } from "../../src/hosted.ts";
// @ts-expect-error plain browser module
import { canvasesFrom, canvasSource } from "../../web/canvas.js";

const FILES = [
  { path: "index.html", content: '<html><head><link rel="stylesheet" href="./style.css"></head><body><img src="img/logo.svg"><a href="about.html">About</a><script src="js/app.js"></script><script src="https://cdn.example/x.js"></script></body></html>' },
  { path: "style.css", content: "h1{color:red}" },
  { path: "js/app.js", content: "document.title='ok'; const s='</script>';" },
  { path: "img/logo.svg", content: "<svg xmlns='http://www.w3.org/2000/svg'/>" },
];

test("canvas_show kind app: files validated, entry found, paths refused when they escape", () => {
  // The fixture's index.html also asks for a CDN script (for inlineApp below): the canvas cannot load it, so canvas_show refuses that page.
  assert.match(String(canvasFromArgs({ title: "Tip calc", kind: "app", files: FILES })), /index\.html loads a script from the web \(https:\/\/cdn\.example\/x\.js\)/);
  const local = FILES.map((f) => (f.path === "index.html" ? { ...f, content: f.content.replace('<script src="https://cdn.example/x.js"></script>', "") } : f));
  const c = canvasFromArgs({ title: "Tip calc", kind: "app", files: local });
  assert.ok(typeof c !== "string");
  assert.equal(c.kind, "app"); assert.equal(c.entry, "index.html"); assert.equal(c.files!.length, 4);
  assert.match(String(canvasFromArgs({ title: "x", kind: "app", files: [{ path: "a.css", content: "" }] })), /index\.html/);
  for (const bad of ["../x.html", "/etc/x", ".git/config", "a\\b"]) assert.equal(typeof canvasFiles([{ path: bad, content: "" }]), "string", bad);
  assert.match(String(canvasFiles(Array.from({ length: MAX_CANVAS_FILES + 1 }, (_, i) => ({ path: `f${i}.js`, content: "" })))), /at most/);
  assert.match(String(canvasFiles([{ path: "a", content: "" }, { path: "./a", content: "" }])), /twice/);
});

test("inlineApp: local css, js and svg go inline (a </script> inside a script cannot close it); remote scripts and page links stay", () => {
  const html = inlineApp(FILES, "index.html");
  assert.match(html, /<style data-file="style.css">\nh1\{color:red\}/);
  assert.match(html, /<script data-file="js\/app.js">\ndocument.title='ok'; const s='<\\\/script>';\n<\/script>/);
  assert.match(html, /src="data:image\/svg\+xml;base64,/);
  assert.match(html, /<script src="https:\/\/cdn.example\/x.js"><\/script>/, "remote: left alone (the frame's policy blocks it anyway)");
  assert.match(html, /href="about.html"/);
});

test("an app canvas gets a ticket for its files: each file at its own path, nothing else", () => {
  const book = createCanvasBook(() => 1);
  const r = book.issue("u1", { kind: "app", files: FILES, title: "T" });
  assert.ok("ticket" in r);
  assert.equal(r.entry, "index.html");
  assert.deepEqual(book.view(r.ticket), { kind: "app", entry: "index.html", owner: "u1" });
  assert.equal(book.file(r.ticket, "style.css")!.content, "h1{color:red}");
  assert.equal(book.file(r.ticket, "js/app.js")!.type, "text/javascript; charset=utf-8");
  assert.equal(book.file(r.ticket, "")!.path, "index.html", "the folder itself is its index.html");
  assert.equal(book.file(r.ticket, "img/logo.svg")!.type, "image/svg+xml; charset=utf-8");
  assert.ok("error" in book.issue("u1", { kind: "app", files: [{ path: "a.js", content: "x" }] }));
  assert.equal((book.issue("u1", { kind: "app", files: [{ path: "index.html", content: "x" }], entry: "style.css" }) as { entry: string }).entry, "index.html", "an unknown entry falls back to index.html");
});

test("app files: traversal, .git, encoded escapes and other tickets' files are refused; unknown tickets and paths are nothing", () => {
  const book = createCanvasBook(() => 1);
  const a = book.issue("u1", { kind: "app", files: FILES }) as { ticket: string };
  const b = book.issue("u2", { kind: "app", files: [{ path: "index.html", content: "<p>b</p>" }, { path: "secret.js", content: "b" }] }) as { ticket: string };
  for (const bad of ["../index.html", "js/../../x", "%2e%2e/index.html", "js%2F..%2F..%2Fx", ".git/config", "a\\b", "%00", "%E0%A4%A", "nope.js", "secret.js"]) assert.equal(book.file(a.ticket, bad), undefined, bad);
  assert.equal(book.file(b.ticket, "secret.js")!.content, "b");
  assert.equal(book.file("nope", "index.html"), undefined);
  const page = book.issue("u1", { kind: "html", content: "<p>x</p>" }) as { ticket: string };
  assert.equal(book.file(page.ticket, "index.html"), undefined, "a page ticket serves no files");
  assert.equal(appFilePath("docs/"), "docs/index.html");
  assert.equal(appFilePath("a%20b.html"), "a b.html");
  assert.equal(appType("x.unknown"), "text/plain; charset=utf-8");
  assert.equal(appType("m.mjs"), "text/javascript; charset=utf-8");
});

test("app tickets last an hour, then they are gone; the book is bounded by count and by size", () => {
  let t = 1_000;
  const book = createCanvasBook(() => t);
  const a = book.issue("u1", { kind: "app", files: FILES }) as { ticket: string };
  t += CANVAS_APP_TICKET_MS - 1;
  assert.ok(book.file(a.ticket, "style.css"));
  t += 2;
  assert.equal(book.file(a.ticket, "style.css"), undefined);
  assert.equal(book.view(a.ticket), undefined);
  const big = [{ path: "index.html", content: "x".repeat(110_000) }];
  for (let i = 0; i < Math.ceil(MAX_BOOK_CHARS / 110_000) + 20; i++) book.issue("u", { kind: "app", files: big });
  assert.ok(book.chars() <= MAX_BOOK_CHARS, `${book.chars()} chars held`);
  assert.ok(book.size() <= MAX_TICKETS);
});

test("an app file's policy: scripts, styles and images from its own ticket path only; no fetch, forms or outside framing", () => {
  const csp = canvasAppCsp("https://daebot.live/canvas/view/T1/");
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'unsafe-inline' https:\/\/daebot.live\/canvas\/view\/T1\/;/);
  assert.match(csp, /style-src 'unsafe-inline' https:\/\/daebot.live\/canvas\/view\/T1\/;/);
  assert.match(csp, /connect-src 'none'/);
  assert.match(csp, /form-action 'none'/);
  assert.match(csp, /frame-ancestors 'self'; sandbox allow-scripts /);
  assert.doesNotMatch(csp, /allow-same-origin/, "opened in a tab of its own it is still an opaque origin, never Daebot");
  assert.match(CANVAS_CSP, /; sandbox allow-scripts /);
  assert.doesNotMatch(CANVAS_CSP, /allow-same-origin/);
  assert.doesNotMatch(csp.split("frame-ancestors")[0], /'self'/, "nothing else on Daebot is reachable");
  assert.doesNotMatch(canvasAppCsp("https://x/; script-src *"), /script-src \*/, "a hostile Host header cannot add a directive");
});

test("the web canvas list reads apps from their files; source of an app is its files as JSON", () => {
  const list = canvasesFrom([{ kind: "tool", tool: "canvas_show", status: "ok", args: { title: "App", kind: "app", files: FILES } }, { kind: "tool", tool: "canvas_show", status: "ok", args: { title: "Empty", kind: "app", files: [] } }]);
  assert.equal(list.length, 1);
  assert.equal(list[0].kind, "app"); assert.equal(list[0].files.length, 4);
  assert.equal(JSON.parse(canvasSource(list[0])).files[2].path, "js/app.js");
});

test("canvas_show is offered on hosted Daebot", () => assert.equal(hostedToolAllowed("canvas_show"), true));

const deps = (rest: any, body: unknown) => ({ rest, readJson: async () => body as any, sendJson: (res: any, status: number, b: unknown) => { res.status = status; res.body = b; res.writableEnded = true; } });
async function post(body: unknown, rest: any) {
  const res: any = { on() {}, writableEnded: false };
  await createMindWorkApi(deps(rest, body)).handle(Readable.from([]) as any, res, "/ws/mind/canvas/save", new URLSearchParams(), "POST");
  return res;
}

test("Save to MIND: an app becomes a MIND repo with every file; a page becomes a document titled with its kind; nothing is shared", async () => {
  const calls: any[] = [];
  const rest = async (r: any) => { calls.push(r); if (r.path === "/folders") return { folder: { id: "rf1", name: r.body.name, kind: "repo" } }; if (r.path === "/documents") return { id: "d9" }; return { created: true }; };
  const a = await post({ title: "Tip calc", kind: "app", files: FILES }, rest);
  assert.equal(a.body.saved, "repo"); assert.equal(a.body.files, 4);
  assert.deepEqual(calls.filter((c) => c.method === "PUT").map((c) => c.body.path), ["index.html", "style.css", "js/app.js", "img/logo.svg"]);
  calls.length = 0;
  const p = await post({ title: "One pager", kind: "html", content: "<h1>x</h1>" }, rest);
  assert.equal(p.body.saved, "doc"); assert.equal(calls[0].body.title, "One pager.html");
  calls.length = 0;
  const pg = await post({ title: "Tip calc", kind: "app", files: FILES, as: "page" }, rest);
  assert.equal(pg.body.saved, "doc"); assert.match(calls[0].body.content, /h1\{color:red\}/, "Publish saves the app as one inlined page");
  assert.ok(!calls.some((c) => /share/.test(c.path)));
});

test("Save to MIND on a MIND without repos keeps the app as one page and says so", async () => {
  const calls: any[] = [];
  const rest = async (r: any) => { calls.push(r); if (r.path === "/folders") return { folder: { id: "plain", name: "x" } }; if (r.path === "/documents") return { id: "d1" }; return {}; };
  const res = await post({ title: "Tip calc", kind: "app", files: FILES }, rest);
  assert.equal(res.body.saved, "doc"); assert.match(res.body.note, /cannot hold repos/);
  assert.ok(calls.some((c) => c.method === "DELETE" && c.path === "/folders/plain"));
});
