// GFM pipe tables in the app's markdown renderer (web/mdtable.js, used by renderMarkdown in web/app.js: chat replies, markdown canvases,
// MIND docs). Dec 5 2026: a costed lookbook plan as a markdown canvas showed its table as raw pipes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain browser module
import { splitRow, parseAlign, tableAt, buildTable } from "../../web/mdtable.js";

const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

/** A tiny DOM: enough for buildTable, with text kept as text (never parsed as markup). */
interface FakeEl { tag: string; className: string; children: (FakeEl | string)[]; append(...c: (FakeEl | string)[]): void }
const doc = { createElement: (tag: string): FakeEl => ({ tag, className: "", children: [], append(...c) { this.children.push(...c); } }) };
const inline = (el: FakeEl, text: string) => el.append(text);
const text = (n: FakeEl | string): string => (typeof n === "string" ? n : n.children.map(text).join(""));
const find = (n: FakeEl, tag: string): FakeEl[] => [...(n.tag === tag ? [n] : []), ...n.children.flatMap((c) => (typeof c === "string" ? [] : find(c, tag)))];

const LOOKBOOK = "# Linen Lookbook\n5 looks · one consistent model\n\n## Plan & cost breakdown\n| # | Step | Model | Cost |\n|---|---|---|---|\n| 1 | Packshots | Nano Banana Pro | $0.50 |\n\n- Photos of each shirt\n- Model description";

test("the lookbook plan's table is found where it starts, with its header, rows and the line after it", () => {
  const lines = LOOKBOOK.split("\n");
  const at = lines.findIndex((l) => l.startsWith("| # |"));
  const t = tableAt(lines, at);
  assert.ok(t);
  assert.deepEqual(t.header, ["#", "Step", "Model", "Cost"]);
  assert.deepEqual(t.rows, [["1", "Packshots", "Nano Banana Pro", "$0.50"]]);
  assert.equal(lines[t.next], "", "the blank line ends it; the list after it is not part of the table");
  assert.equal(tableAt(lines, 0), null, "a heading is not a table");
  assert.equal(tableAt(lines, at + 1), null, "the separator row does not start one");
});

test("alignment colons, outer pipes optional, escaped pipes and pipes in code stay in their cell", () => {
  assert.deepEqual(parseAlign("|:---|:---:|---:|---|"), ["left", "center", "right", ""]);
  assert.deepEqual(parseAlign(":-- | --:"), ["left", "right"]);
  assert.equal(parseAlign("---"), null, "a lone rule is a horizontal rule, not a table");
  assert.equal(parseAlign("| a | b |"), null);
  assert.deepEqual(splitRow("a | b \\| c | `x | y`"), ["a", "b | c", "`x | y`"]);
  const t = tableAt(["Item | Cost", ":-- | --:", "Looks | $0.50", "Upscale"], 0);
  assert.ok(t);
  assert.deepEqual(t.align, ["left", "right"]);
  assert.equal(t.rows.length, 1, "a line with no pipe ends the table");
  assert.deepEqual(tableAt(["| a | b |", "|---|---|", "| 1 |", "| 1 | 2 | 3 |"], 0).rows, [["1", ""], ["1", "2"]], "short rows padded, extra cells dropped");
  assert.equal(tableAt(["| a | b |", "|---|---|---|"], 0), null, "header and separator must have the same number of cells");
});

test("the table is built as DOM: a scroll box, th for the header, td for the rows, alignment as classes, cell text as text", () => {
  const t = tableAt(["| Item | Cost |", "|:--|--:|", "| <img src=x onerror=alert(1)> | $0.50 |"], 0);
  const box = buildTable(doc, t, inline) as FakeEl;
  assert.equal(box.tag, "div"); assert.equal(box.className, "md-table");
  const [table] = find(box, "table");
  assert.ok(table);
  assert.deepEqual(find(table, "th").map(text), ["Item", "Cost"]);
  const tds = find(table, "td");
  assert.deepEqual(tds.map(text), ["<img src=x onerror=alert(1)> ", "$0.50"].map((s) => s.trim()));
  assert.equal(typeof tds[0].children[0], "string", "cell content goes through inline() as text, never as markup");
  assert.equal(tds[1].className, "al-right");
  assert.equal(find(table, "th")[0].className, "al-left");
});

test("wiring: renderMarkdown (chat, markdown canvases, MIND docs) draws tables with mdtable.js; the table's CSS uses theme tokens only", () => {
  const app = read("web/app.js");
  assert.match(app, /import \{ tableAt, buildTable \} from "\/mdtable\.js";/);
  const md = app.slice(app.indexOf("function renderMarkdown(src)"), app.indexOf("// ---------- small DOM helpers"));
  assert.match(md, /tableAt\(lines, i\)/);
  assert.match(md, /frag\.append\(buildTable\(document, table, inline\)\); i = table\.next; continue;/);
  assert.match(read("web/canvas.js"), /renderMarkdown\(c\.content\)/, "a markdown canvas uses the same renderer");
  const css = read("web/style.css");
  const rules = css.split("\n").filter((l) => l.includes(".md-table"));
  assert.ok(rules.length >= 4);
  for (const r of rules) assert.doesNotMatch(r, /#[0-9a-f]{3,8}\b|rgba?\(/i, r);
  assert.match(css, /\.md-table \{ max-width: 100%; overflow-x: auto;/, "a wide table scrolls in its box on a phone");
  assert.doesNotMatch(read("web/mdtable.js"), /innerHTML|insertAdjacentHTML/);
});
