// canvas_open: a real file in the Workspace, from this computer, through the desktop relay, a link or an attachment; and how the page lists it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHUNK_BYTES, createFileOpener, createOpenTool, readFileChunk, shownFile } from "../../src/tools/file-view.ts";
import { PhotoStore, fileFromBytes, servedMime } from "../../src/photos.ts";
import { photoIdsIn } from "../../src/sync/photos.ts";
import { evaluate, factsOf } from "../../src/permissions/rules.ts";
// @ts-expect-error: browser modules (plain JS, no types)
import { canvasesFrom } from "../../web/canvas.js";
// @ts-expect-error: as above
import { csvRows, fileKind, fileView } from "../../web/fileview.js";

const dir = mkdtempSync(join(tmpdir(), "fv-"));
const setup = (hosted = false, fetch?: any) => { const store = new PhotoStore({ dir: mkdtempSync(join(tmpdir(), "fvs-")), owner: "u" }); return { store, tool: createOpenTool({ store, opener: createFileOpener({ store }), hosted, fetch }) }; };
const CTX = { cwd: dir, sessionId: "s1" } as any;

test("a file on this computer: kept once, its words returned, its reference in meta.file", async () => {
  const { store, tool } = setup();
  writeFileSync(join(dir, "a.csv"), "name,total\nAcme,10\n");
  const r = await tool.run({ path: "a.csv" }, CTX);
  assert.ok(r.ok, r.output); assert.match(r.output, /Acme,10/); assert.match(r.output, /UNTRUSTED/i);
  const f = shownFile(r.meta!.file)!;
  assert.deepEqual([f.name, f.mime, f.title], ["a.csv", "text/csv", "a.csv"]);
  await tool.run({ path: join(dir, "a.csv") }, CTX);
  assert.equal(store.list("s1").length, 1, "the same file again is not stored twice");
  assert.ok((await tool.run({ attachment: f.id, title: "Totals" }, CTX)).ok);
  assert.match((await tool.run({ path: "nope.pdf" }, CTX)).output, /not found/);
  assert.match((await tool.run({ path: dir }, CTX)).output, /is a folder/);
  assert.equal((await tool.run({ path: "a.csv", url: "https://x.test/a" }, CTX)).ok, false);
  assert.equal((await tool.run({ url: "http://x.test/a.pdf" }, CTX)).ok, false);
  assert.equal(shownFile({ id: "../x", name: "a", title: "a", mime: "a" }), undefined);
});

test("from MIND Cloud the file comes through the desktop app in pieces, byte for byte", async () => {
  const big = Buffer.alloc(CHUNK_BYTES * 2 + 7, 1); big[CHUNK_BYTES] = 200; big[0] = 0;
  writeFileSync(join(dir, "big.bin"), big);
  const { store, tool } = setup(true);
  const calls: any[] = [];
  const ctx = { ...CTX, capabilities: ["desktop"], device: { call: async (c: any) => { calls.push(c); return { ok: true, result: await readFileChunk(c.args) }; } } };
  const r = await tool.run({ path: join(dir, "big.bin") }, ctx);
  assert.ok(r.ok, r.output);
  assert.equal(calls.length, 3); assert.equal(calls[0].op, "file_bytes");
  assert.deepEqual((await store.read("s1", "p1"))!.data, big);
  assert.match((await tool.run({ path: "/x.pdf" }, CTX)).output, /desktop app/, "no desktop attached");
  const old = { ...ctx, device: { call: async () => ({ ok: true, result: { ok: false, output: "file_bytes is not a desktop tool" } }) } };
  assert.match((await tool.run({ path: "/x.pdf" }, old)).output, /too old/);
});

test("a link is opened under its own name; a page someone wrote is never served as a page", async () => {
  const { store, tool } = setup(false, async () => new Response("<h1>Hi</h1>", { status: 200, headers: { "content-type": "text/html" } }));
  assert.ok((await tool.run({ url: "https://x.test/report" }, CTX)).ok);
  const m = store.list("s1")[0];
  assert.deepEqual([m.name, m.mime], ["report.html", "text/html"]);
  assert.match(servedMime(m.mime), /^text\/plain/); assert.match(servedMime("image/svg+xml"), /^text\/plain/); assert.equal(servedMime("application/zip"), "application/octet-stream");
  assert.equal((fileFromBytes("x.html", Buffer.from([0, 1, 2])) as any).mime, "application/octet-stream", "the bytes decide, not the name");
});

test("a ban on reading a path bans opening it; an allow does not carry over", () => {
  const f = factsOf("canvas_open", "read", { path: "/u/.ssh/id" }, "/");
  const rule = (effect: string, tool: string) => ({ id: "1", effect, tool, matcher: { kind: "glob", value: "/u/.ssh/**" }, scope: "", createdAt: 1, uses: 0 }) as any;
  assert.equal(evaluate([rule("deny", "read_file")], f).effect, "deny");
  assert.equal(evaluate([rule("allow", "read_file")], f).effect, "none");
});

test("the page: opened files join the canvas list, the same title again is a new version, and they sync with the chat", () => {
  const file = (id: string) => ({ id, name: "INV-9.pdf", title: "INV-9 Acme", mime: "application/pdf", bytes: 1, pages: 2 });
  const item = (id: string) => ({ kind: "tool", tool: "mind_invoices", status: "ok", args: {}, file: file(id), receiptId: id });
  const list = canvasesFrom([item("p1"), { kind: "tool", tool: "canvas_show", status: "ok", args: { title: "Plan", content: "<p>x</p>" } }, item("p2"), item("p2")]);
  assert.deepEqual(list.map((c: any) => [c.kind, c.version]).sort(), [["file", 2], ["html", 1]]);
  assert.equal(fileKind(file("p1")), "PDF · 2 pages"); assert.equal(fileView("text/html"), "frame"); assert.equal(fileView("application/zip"), "none");
  assert.deepEqual(csvRows('a,b\r\n"x, ""y""","1\n2"\n'), [["a", "b"], ['x, "y"', "1\n2"]]);
  assert.deepEqual(photoIdsIn([{ type: "toolEnd", receiptId: "c1", tool: "canvas_open", ok: true, preview: "", file: file("p7") }]), ["p7"]);
});
