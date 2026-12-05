import { test } from "node:test";
import assert from "node:assert/strict";
import { createContext, runInContext } from "node:vm";
import { canvasFromArgs, createCanvasTool, MAX_CANVAS_CHARS, outsideScripts } from "../../src/tools/canvas.ts";
import { createCanvasBook, canvasDocument, CANVAS_CSP, CANVAS_PRELUDE, MAX_TICKETS, CANVAS_TICKET_MS, withCanvasPrelude } from "../../src/gateway/canvas.ts";
import { STATIC_CSP } from "../../src/gateway/static.ts";
// @ts-expect-error plain browser module
import { canvasesFrom, canvasFile, looksLikeMarkdown } from "../../web/canvas.js";

test("canvas_show validates: title, kind, content size, svg needs <svg>; the id is stable and slugged", async () => {
  assert.equal(typeof canvasFromArgs({ content: "<p>x</p>" }), "string");
  assert.equal(typeof canvasFromArgs({ title: "A", kind: "pdf", content: "x" }), "string");
  assert.equal(typeof canvasFromArgs({ title: "A", content: "   " }), "string");
  assert.match(String(canvasFromArgs({ title: "A", content: "x".repeat(MAX_CANVAS_CHARS + 1) })), /at most/);
  assert.equal(typeof canvasFromArgs({ title: "A", kind: "svg", content: "<p>no</p>" }), "string");
  const c = canvasFromArgs({ title: "Q4 Pipeline!", content: "<h1>Hi</h1>" });
  assert.ok(typeof c !== "string");
  assert.equal(c.kind, "html"); assert.equal(c.id, "q4-pipeline");
  const r = await createCanvasTool().run({ title: "Q4", content: "<h1>x</h1>" }, {} as never);
  assert.equal(r.ok, true);
  assert.equal(createCanvasTool().class, "read", "shown to the user only: nothing outward");
});

test("view tickets: per canvas, expire, bounded; only html and svg are framed", () => {
  let t = 1_000;
  const book = createCanvasBook(() => t);
  const a = book.issue("u1", { kind: "html", content: "<p>hi</p>", title: "A" });
  assert.ok("ticket" in a);
  assert.match((book.view(a.ticket) as { html: string }).html, /<p>hi<\/p>/);
  assert.equal(book.view("nope"), undefined);
  assert.ok("error" in book.issue("u1", { kind: "markdown", content: "# x" }));
  assert.ok("error" in book.issue("u1", { kind: "html", content: "" }));
  t += CANVAS_TICKET_MS + 1;
  assert.equal(book.view(a.ticket), undefined, "expired");
  for (let i = 0; i < MAX_TICKETS + 50; i++) book.issue("u", { kind: "svg", content: "<svg></svg>" });
  assert.ok(book.size() <= MAX_TICKETS + 1);
});

test("the frame's policy allows inline script and style but no network, forms or framing by others; the app may frame itself", () => {
  assert.match(CANVAS_CSP, /connect-src 'none'/);
  assert.match(CANVAS_CSP, /form-action 'none'/);
  assert.match(CANVAS_CSP, /frame-ancestors 'self'/);
  assert.doesNotMatch(CANVAS_CSP, /script-src[^;]*https?:/);
  assert.match(STATIC_CSP, /frame-src 'self'/);
  assert.match(canvasDocument("svg", "<svg></svg>", "T<x>"), /<title>T&lt;x&gt;<\/title>/);
  assert.equal(canvasDocument("html", "<!doctype html><html><body>x</body></html>", "T"), "<!doctype html><html><body>x</body></html>");
});

test("the web canvas list: newest version per id, failed calls skipped, order of first appearance", () => {
  const tool = (args: unknown, status = "ok") => ({ kind: "tool", tool: "canvas_show", status, args, receiptId: "r" });
  const list = canvasesFrom([
    tool({ title: "Plan", content: "# v1", kind: "markdown" }),
    { kind: "assistant", text: "hi" },
    tool({ title: "Chart", content: "<svg></svg>", kind: "svg", id: "chart" }),
    tool({ title: "Plan", content: "# v2", kind: "markdown" }),
    tool({ title: "Broken", content: "<p>x</p>" }, "fail"),
  ]);
  assert.deepEqual(list.map((c: { id: string; version: number }) => `${c.id}@${c.version}`), ["plan@2", "chart@1"]);
  assert.equal(list[0].content, "# v2");
});

test("a canvas downloads as a file named after its title, with the right extension and type", () => {
  assert.deepEqual(canvasFile({ title: "Q4 Pipeline / Draft!", kind: "html" }), { name: "Q4 Pipeline Draft.html", type: "text/html;charset=utf-8" });
  assert.equal(canvasFile({ title: "Plan", kind: "markdown" }).name, "Plan.md");
  assert.equal(canvasFile({ title: "Chart", kind: "svg" }).type, "image/svg+xml;charset=utf-8");
  assert.equal(canvasFile({ title: "///", kind: "html" }).name, "canvas.html");
});

// Dec 5 2026, sandbox at 390 (and the same at 1440): a costed plan page showed its title, subtitle and first heading and nothing under
// them. The page drew its body in script, and the script died: the frame's opaque origin makes localStorage throw, and a CDN script is
// refused by the frame's policy. Reproduced in Chromium through the real gateway with both shapes of page.
const PLAN_HEAD = '<!doctype html><html><head><meta charset="utf-8"><title>Linen Lookbook</title></head><body><h1>Linen Lookbook</h1><p>5 looks · one consistent model</p><h2>Plan &amp; cost breakdown</h2><table id="t"></table>';

test("the served canvas page starts with the prelude, before any of the page's own scripts; what is saved or published has none", () => {
  const book = createCanvasBook();
  const page = `${PLAN_HEAD}<script>const theme = localStorage.getItem("theme");</script></body></html>`;
  const a = book.issue("u1", { kind: "html", content: page, title: "Plan" });
  assert.ok("ticket" in a);
  const html = (book.view(a.ticket) as { html: string }).html;
  assert.ok(html.startsWith('<!doctype html><html><head><script data-canvas-prelude>'), "first thing in <head>");
  assert.ok(html.indexOf("data-canvas-prelude") < html.indexOf("localStorage.getItem(\"theme\")"));
  assert.equal(withCanvasPrelude(html), html, "never twice");
  // A fragment and an svg get their shell, then the prelude in its head.
  const frag = (book.view((book.issue("u1", { kind: "html", content: "<h1>x</h1>", title: "F" }) as { ticket: string }).ticket) as { html: string }).html;
  assert.match(frag, /^<!doctype html><html><head><script data-canvas-prelude>/);
  // Save to MIND and Publish use canvasDocument / inlineApp, never the served copy.
  assert.doesNotMatch(canvasDocument("html", page, "Plan"), /data-canvas-prelude/);
  // An app's html files get it too; its scripts and styles are served as written.
  const app = book.issue("u1", { kind: "app", files: [{ path: "index.html", content: "<html><head></head><body><script src=\"app.js\"></script></body></html>" }, { path: "app.js", content: "localStorage.x=1" }] });
  assert.ok("ticket" in app);
  assert.match(book.file(app.ticket, "index.html")!.content, /^<html><head><script data-canvas-prelude>/);
  assert.equal(book.file(app.ticket, "app.js")!.content, "localStorage.x=1");
});

/** Runs the prelude in a window like the canvas frame's: storage and cookies throw, as they do in an opaque origin. */
function sandboxedWindow(svgs: unknown[] = [], paths: unknown[] = []) {
  const notes: string[] = [];
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const ctx = createContext({ notes, listeners, svgs, paths, innerWidth: 1400, getComputedStyle: (el: { computedFill?: string }) => ({ paddingLeft: "24", paddingRight: "24", fill: el?.computedFill ?? "rgb(0, 0, 0)" }), setTimeout: () => 0 });
  runInContext(`
    const deny = () => { throw new Error("SecurityError: The document is sandboxed and lacks the 'allow-same-origin' flag."); };
    globalThis.window = globalThis;
    globalThis.document = {
      body: { appendChild: (d) => notes.push(d.textContent) },
      createElement: () => ({ setAttribute() {}, style: {}, textContent: "" }),
      addEventListener: (t, f) => { (listeners["doc:" + t] ??= []).push(f); },
      querySelectorAll: (sel) => (sel === "svg" ? svgs : paths),
    };
    Object.defineProperty(document, "cookie", { get: deny, set: deny, configurable: true });
    globalThis.addEventListener = (t, f) => { (listeners["win:" + t] ??= []).push(f); };
    for (const n of ["localStorage", "sessionStorage"]) Object.defineProperty(globalThis, n, { get: deny, configurable: true });
  `, ctx);
  const src = CANVAS_PRELUDE.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "");
  return { notes, listeners, run: (code: string) => runInContext(code, ctx), boot: () => runInContext(src, ctx) };
}

test("the prelude: a page that keeps a theme in localStorage runs to the end in the canvas frame", () => {
  const w = sandboxedWindow();
  // Without the prelude, the first line of such a page throws: this is the blank page.
  assert.throws(() => w.run('localStorage.getItem("theme")'), /sandboxed/);
  w.boot();
  assert.equal(w.run('localStorage.getItem("theme")'), null);
  w.run('localStorage.setItem("theme", "dark"); sessionStorage.setItem("k", 1)');
  assert.equal(w.run('localStorage.getItem("theme")'), "dark");
  assert.equal(w.run('sessionStorage.getItem("k")'), "1");
  assert.equal(w.run("localStorage.length"), 1);
  assert.equal(w.run("document.cookie"), "");
  w.run('document.cookie = "a=1"');
});

test("the prelude: a script that still fails, or an outside script the policy refused, leaves a visible note instead of blank space", () => {
  const w = sandboxedWindow();
  w.boot();
  for (const f of w.listeners["win:error"] ?? []) f({ message: "Uncaught ReferenceError: marked is not defined" });
  for (const f of w.listeners["doc:securitypolicyviolation"] ?? []) f({ effectiveDirective: "script-src-elem", blockedURI: "https://cdn.jsdelivr.net/npm/marked/marked.min.js" });
  for (const f of w.listeners["doc:securitypolicyviolation"] ?? []) f({ effectiveDirective: "img-src", blockedURI: "http://x/y.png" }); // not a script: no note
  assert.equal(w.notes.length, 2);
  assert.match(w.notes[0], /did not finish drawing: Uncaught ReferenceError: marked is not defined/);
  assert.match(w.notes[1], /script from the web \(https:\/\/cdn\.jsdelivr\.net\/npm\/marked\/marked\.min\.js\)/);
});

test("canvas_show refuses a page that loads scripts from the web (they cannot load there) and says how to fix it; inline and local scripts are fine", async () => {
  const cdn = `${PLAN_HEAD}<div id="md"></div><script src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"></script><script>md.innerHTML = marked.parse("| a |")</script></body></html>`;
  const r = canvasFromArgs({ title: "Linen Lookbook", content: cdn });
  assert.equal(typeof r, "string");
  assert.match(String(r), /cdn\.jsdelivr\.net\/npm\/marked\/marked\.min\.js/);
  assert.match(String(r), /inline/);
  const res = await createCanvasTool().run({ title: "Linen Lookbook", content: cdn }, {} as never);
  assert.equal(res.ok, false, "a failed call: the web canvas skips it and the model rebuilds the page");
  assert.deepEqual(outsideScripts('<script src="//unpkg.com/x"></script><script type="module">import { a } from "https://esm.sh/a"; import "https://esm.sh/b"; const m = await import("https://esm.sh/c");</script>'), ["//unpkg.com/x", "https://esm.sh/a", "https://esm.sh/b", "https://esm.sh/c"]);
  assert.deepEqual(outsideScripts('<script>const u = "https://example.com"; fetch(u)</script><script src="app.js"></script><script type="module">import x from "./util.js"</script><a href="https://x">x</a>'), []);
  assert.ok(typeof canvasFromArgs({ title: "ok", content: `${PLAN_HEAD}<script>t.innerHTML = "<tr><td>$0.50</td></tr>"</script></body></html>` }) !== "string");
  // An app's module that imports from a CDN is refused the same way.
  assert.match(String(canvasFromArgs({ title: "a", kind: "app", files: [{ path: "index.html", content: "<script type=module src=app.js></script>" }, { path: "app.js", content: 'import { Chart } from "https://cdn.jsdelivr.net/npm/chart.js";' }] })), /app\.js loads a script from the web/);
});

test("markdown sent under the default kind (html) is shown as a document, never as raw text in a frame", () => {
  const md = "# Linen Lookbook\n5 looks · one consistent model\n\n## Plan & cost breakdown\n| # | Step | Model | Cost |\n|---|---|---|---|\n| 1 | Packshots | Nano Banana Pro | $0.50 |\n\n- Photos of each shirt\n- Model description";
  const c = canvasFromArgs({ title: "Linen Lookbook", content: md });
  assert.ok(typeof c !== "string");
  assert.equal(c.kind, "markdown");
  assert.equal(looksLikeMarkdown(md), true);
  assert.equal(looksLikeMarkdown(`${PLAN_HEAD}</body></html>`), false);
  assert.equal(looksLikeMarkdown("Just a sentence."), false);
  const [shown] = canvasesFrom([{ kind: "tool", tool: "canvas_show", status: "ok", receiptId: "c1", args: { title: "Linen Lookbook", content: md } }]);
  assert.equal(shown.kind, "markdown", "transcripts made before the fix are read the same way");
  assert.equal((canvasFromArgs({ title: "p", content: "<h1>x</h1>" }) as { kind: string }).kind, "html");
});

// Dec 5 2026, sandbox at 1440: an "Active Projects" map (title, subtitle, an SVG of ~15 nodes) drew at about 40% of the canvas, tiny,
// the rest of the frame empty. The diagram was sized by its own width/height attributes; the same page overflows a phone.
/** A fake <svg>: attributes, inline style, and the box the browser gave it. */
function fakeSvg(attrs: Record<string, string>, box: { width: number }, opts: { styleWidth?: string; nested?: boolean; hidden?: boolean; parentWidth?: number } = {}) {
  const a = { ...attrs };
  return {
    attrs: a,
    style: { width: opts.styleWidth ?? "" } as Record<string, string>,
    hasAttribute: (n: string) => n in a, getAttribute: (n: string) => a[n] ?? null, setAttribute: (n: string, v: string) => { a[n] = v; },
    getBoundingClientRect: () => ({ width: box.width, height: 0 }),
    getClientRects: () => (opts.hidden ? [] : [{}]),
    parentElement: { closest: () => (opts.nested ? {} : null), clientWidth: opts.parentWidth ?? 0, parentElement: { clientWidth: 900, parentElement: null } },
  };
}

test("the prelude fits diagrams to the frame: attribute-sized or fallback-sized SVGs take the width; icons and page-sized SVGs stay", () => {
  const fixed = fakeSvg({ width: "600", height: "400", viewBox: "0 0 600 400" }, { width: 600 });
  const noBox = fakeSvg({ width: "600", height: "400" }, { width: 600 });
  const fallback = fakeSvg({ viewBox: "0 0 800 500" }, { width: 300 });
  const collapsed = fakeSvg({ viewBox: "0 0 800 500" }, { width: 0 });
  const icon = fakeSvg({ width: "16", height: "16", viewBox: "0 0 16 16" }, { width: 16 });
  const cssSized = fakeSvg({ width: "600", height: "400", viewBox: "0 0 600 400" }, { width: 250 });
  const inlineSized = fakeSvg({ width: "600", height: "400" }, { width: 600 }, { styleWidth: "300px" });
  const percent = fakeSvg({ width: "100%", viewBox: "0 0 600 400" }, { width: 900 });
  const nested = fakeSvg({ width: "600", height: "400" }, { width: 600 }, { nested: true });
  const sprite = fakeSvg({ viewBox: "0 0 800 500" }, { width: 0 }, { hidden: true });
  const w = sandboxedWindow([fixed, noBox, fallback, collapsed, icon, cssSized, inlineSized, percent, nested, sprite]);
  w.boot();
  for (const f of w.listeners["doc:DOMContentLoaded"] ?? []) f({});
  for (const svg of [fixed, noBox, fallback]) {
    assert.equal(svg.style.width, "100%");
    assert.equal(svg.style.height, "auto");
    assert.equal(svg.style.maxHeight, "calc(100vh - 32px)");
    assert.ok("data-canvas-fit" in svg.attrs);
  }
  assert.equal(noBox.attrs.viewBox, "0 0 600 400", "a viewBox from its own size, so the drawing scales instead of clipping");
  assert.equal(collapsed.style.width, "852px", "collapsed to nothing in a shrink-to-fit box: the nearest laid-out ancestor's content width");
  for (const svg of [icon, cssSized, percent, nested, sprite]) { assert.equal(svg.style.width, "", JSON.stringify(svg.attrs)); assert.ok(!("data-canvas-fit" in svg.attrs)); }
  assert.equal(inlineSized.style.width, "300px");
  // Runs again for diagrams a script draws after load; a fitted one is not touched twice.
  assert.ok((w.listeners["win:load"] ?? []).length >= 1);
});

// The same sandbox page: elbow connectors (<path d="M.. L.. L.." stroke=.. marker-end=..> with no fill) drew as black wedges, SVG's
// default fill, over the diagram at 390 and 1440.
function fakeLine(tag: string, attrs: Record<string, string>, opts: { styleFill?: string; computedFill?: string } = {}) {
  const a = { ...attrs };
  return { tagName: tag.toUpperCase(), attrs: a, style: { fill: opts.styleFill ?? "" }, computedFill: opts.computedFill, hasAttribute: (n: string) => n in a, getAttribute: (n: string) => a[n] ?? null, setAttribute: (n: string, v: string) => { a[n] = v; } };
}
test("the prelude draws connector lines as lines: an arrowed path or stroked polyline left at the default black fill gets fill none", () => {
  const elbow = fakeLine("path", { d: "M685,106 L685,140 L150,140", stroke: "#b8864e", "marker-end": "url(#arrow)", "stroke-dasharray": "3,2" });
  const poly = fakeLine("polyline", { points: "0,0 10,10 20,0", stroke: "#333" });
  const dashed = fakeLine("path", { d: "M235,256 L235,280 L375,280", stroke: "#6a9fc4", "stroke-dasharray": "4,2" }); // no marker, still a line
  const closed = fakeLine("path", { d: "M0,0 L10,0 L5,8 Z", stroke: "#000" }); // a stroked closed shape keeps its fill
  const arrowHead = fakeLine("path", { d: "M0,0 L10,5 L0,10 Z", fill: "#b8864e" });
  const shape = fakeLine("path", { d: "M0,0 L10,5 L0,10 Z" }); // a plain shape: black is its intended (default) look
  const styled = fakeLine("path", { d: "M0,0 L5,5 L9,0", "marker-end": "url(#a)" }, { styleFill: "red" });
  const cssFilled = fakeLine("path", { d: "M0,0 L5,5 L9,0", "marker-end": "url(#a)" }, { computedFill: "rgb(14, 165, 233)" });
  const w = sandboxedWindow([], [elbow, poly, dashed, closed, arrowHead, shape, styled, cssFilled]);
  w.boot();
  for (const f of w.listeners["doc:DOMContentLoaded"] ?? []) f({});
  assert.equal(elbow.attrs.fill, "none");
  assert.equal(poly.attrs.fill, "none");
  assert.equal(dashed.attrs.fill, "none");
  assert.equal(closed.attrs.fill, undefined);
  assert.equal(arrowHead.attrs.fill, "#b8864e");
  assert.equal(shape.attrs.fill, undefined);
  assert.equal(styled.attrs.fill, undefined);
  assert.equal(cssFilled.attrs.fill, undefined, "a fill the page's CSS set is kept");
});
