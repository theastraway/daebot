import { test } from "node:test";
import assert from "node:assert/strict";
import { canvasFromArgs, createCanvasTool, MAX_CANVAS_CHARS } from "../../src/tools/canvas.ts";
import { createCanvasBook, canvasDocument, CANVAS_CSP, MAX_TICKETS, CANVAS_TICKET_MS } from "../../src/gateway/canvas.ts";
import { STATIC_CSP } from "../../src/gateway/static.ts";
// @ts-expect-error plain browser module
import { canvasesFrom, canvasFile } from "../../web/canvas.js";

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
