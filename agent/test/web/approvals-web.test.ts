import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
// @ts-expect-error plain browser module
import { CHECK_MS, initApprovals, noteFor, pick, raise } from "../../web/approvals.js";

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../web/${p}`, import.meta.url)), "utf8");
const item = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `Approve "${id}"?`, message: "It posts to Instagram.", url: `https://evie.m-i-n-d.ai/pipeline/${id}`, at: "", ...over });

/** Just enough page: the bar's elements, visibility, one interval, storage and the desktop bridge. */
function page(o: { storage?: "broken"; desktop?: boolean } = {}) {
  const el = () => { const on: Record<string, () => void> = {}; return { hidden: true, textContent: "", title: "", href: "", addEventListener: (k: string, f: () => void) => { on[k] = f; }, click: () => on.click() }; };
  const els: Record<string, ReturnType<typeof el>> = Object.fromEntries(["evie-bar", "evie-title", "evie-more", "evie-open", "evie-x"].map((id) => [id, el()]));
  let vis = () => {}, tick = () => {}, every = 0;
  const store = new Map<string, string>(), notes: { title: string; body: string }[] = [];
  const doc = { hidden: false, getElementById: (id: string) => els[id], addEventListener: (_: string, f: () => void) => { vis = f; } };
  const win = {
    localStorage: { getItem: (k: string) => { if (o.storage) throw new Error("private"); return store.get(k) ?? null; }, setItem: (k: string, v: string) => { if (o.storage) throw new Error("private"); store.set(k, v); } },
    setInterval: (f: () => void, ms: number) => { tick = f; every = ms; },
    ...(o.desktop === false ? {} : { daebotDesktop: { notify: (n: { title: string; body: string }) => notes.push(n) } }),
  };
  return { els, doc, win, notes, visible: () => vis(), tick: () => tick(), every: () => every };
}
const settle = () => new Promise((r) => setImmediate(r));

test("bar: title as text, Evie link, how many more; dismiss shows the next one and is remembered after a reload", async () => {
  const p = page(); let list = [item("a", { title: "<b>A</b>" }), item("b")];
  const json = async (path: string) => { assert.equal(path, "/api/approvals"); return { approvals: list }; };
  initApprovals({ json, doc: p.doc, win: p.win }); await settle();
  assert.equal(p.els["evie-bar"].hidden, false);
  assert.equal(p.els["evie-title"].textContent, "<b>A</b>");
  assert.equal(p.els["evie-open"].href, "https://evie.m-i-n-d.ai/pipeline/a");
  assert.equal(p.els["evie-more"].textContent, "1 more");
  p.els["evie-x"].click();
  assert.equal(p.els["evie-title"].textContent, 'Approve "b"?'); assert.equal(p.els["evie-more"].hidden, true);
  p.els["evie-x"].click(); assert.equal(p.els["evie-bar"].hidden, true);
  initApprovals({ json, doc: p.doc, win: p.win }); await settle();
  assert.equal(p.els["evie-bar"].hidden, true, "still dismissed");
  list = [item("c", { url: "https://evil.example/" })]; p.tick(); await settle();
  assert.equal(p.els["evie-bar"].hidden, false); assert.equal(p.els["evie-open"].href, "https://evie.m-i-n-d.ai/pipeline");
  list = []; p.tick(); await settle();
  assert.equal(p.els["evie-bar"].hidden, true, "decided in Evie: the bar goes away");
});

test("asks on load, when visible again and once a minute, never while hidden; a failed read keeps the bar", async () => {
  const p = page(); let n = 0, fail = false;
  initApprovals({ json: async () => { n++; if (fail) throw new Error("x"); return { approvals: [item("a")] }; }, doc: p.doc, win: p.win }); await settle();
  assert.equal(n, 1); assert.equal(p.every(), CHECK_MS); assert.equal(CHECK_MS, 60_000);
  p.doc.hidden = true; p.tick(); p.visible(); assert.equal(n, 1);
  p.doc.hidden = false; p.visible(); await settle(); assert.equal(n, 2);
  fail = true; p.tick(); await settle(); assert.equal(n, 3); assert.equal(p.els["evie-bar"].hidden, false);
});

test("native notification: once per new id, also with storage blocked; several at once are one notification", async () => {
  for (const storage of [undefined, "broken"] as const) {
    const p = page({ storage }); let list = [item("a")];
    initApprovals({ json: async () => ({ approvals: list }), doc: p.doc, win: p.win }); await settle();
    p.tick(); await settle();
    assert.deepEqual(p.notes, [{ title: 'Approve "a"?', body: "It posts to Instagram." }]);
    list = [item("a"), item("b"), item("c")]; p.tick(); await settle(); p.tick(); await settle();
    assert.equal(p.notes.length, 2); assert.match(p.notes[1].title, /^2 Evie shorts are waiting/);
  }
});

test("browser Notification only with permission already granted; permission is never requested", () => {
  const made: string[] = [];
  const N = (permission: string) => Object.assign(function (this: unknown, t: string) { made.push(t); }, { permission, requestPermission() { throw new Error("asked"); } });
  const note = { title: "T", body: "B" };
  assert.equal(raise(note, { Notification: N("default") }), false); assert.equal(raise(note, { Notification: N("denied") }), false); assert.equal(raise(note, {}), false);
  assert.equal(raise(note, { Notification: N("granted") }), true); assert.deepEqual(made, ["T"]);
  assert.equal(noteFor([], []), null); assert.equal(noteFor([item("a")], ["a"]), null);
  assert.equal(pick(undefined, []).item, null);
});

test("page: the bar is wired, opens a new tab safely, has no approve control, and the panes make room for it", () => {
  const bar = /<div class="evie-bar".*<\/div>/.exec(read("index.html"))![0];
  assert.match(bar, /target="_blank" rel="noopener noreferrer"/); assert.match(bar, /aria-label="Dismiss"/);
  assert.equal(bar.match(/<button/g)!.length, 1, "dismiss is the only button");
  assert.match(read("app.js"), /initApprovals\(\{ json \}\)/);
  const js = read("approvals.js");
  assert.doesNotMatch(js, /innerHTML|requestPermission|method:/);
  assert.equal(read("style.css").match(/var\(--evie-h, 0px\)/g)!.length, 5);
});
