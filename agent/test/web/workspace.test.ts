import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain browser module
import { WS_TOOLS, visibleTools, pickTab, safetyStatus } from "../../web/workspace.js";

test("the Workspace hosts the canvas, board, My news, MIND apps, workflows, browser, simulator, terminal and Safety; Safety is a status in the head, never a tab", () => {
  assert.deepEqual(WS_TOOLS.map((t: { key: string }) => t.key), ["canvas", "board", "news", "maps", "docs", "code", "mindapps", "workflows", "browser", "simulator", "terminal", "safety"]);
  const none = visibleTools(WS_TOOLS, () => false).map((t: { key: string }) => t.key);
  assert.deepEqual(none, ["board"]);
  const browsing = visibleTools(WS_TOOLS, (t: { key: string }) => t.key === "browser").map((t: { key: string }) => t.key);
  assert.deepEqual(browsing, ["board", "browser"]);
  assert.deepEqual(safetyStatus(0), { text: "All clear", warn: false });
  assert.deepEqual(safetyStatus("2"), { text: "2 flagged", warn: true });
});

test("the tab it opens on: a tool that just opened, else the last one, else the board", () => {
  const tools = visibleTools(WS_TOOLS, () => true);
  assert.equal(pickTab(tools, { opened: "browser", last: "safety" }), "browser");
  assert.equal(pickTab(tools, { last: "safety" }), "canvas", "Safety is not a tab to reopen on");
  assert.equal(pickTab(tools, {}), "canvas", "the canvas leads when the chat has one");
  assert.equal(pickTab(visibleTools(WS_TOOLS, () => false), {}), "board");
  assert.equal(pickTab(visibleTools(WS_TOOLS, () => false), { last: "browser" }), "board", "a tool that is gone is not reopened");
});

test("the header has one Workspace button; the tool toggles are hidden, not removed (each tool still opens through its own)", () => {
  const html = readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
  assert.match(html, /id="btn-workspace"/);
  assert.match(html, /<aside class="ws" id="workspace"/);
  const toggles = html.slice(html.indexOf('<span class="ws-toggles" hidden>'), html.indexOf("</span>", html.indexOf('<span class="ws-toggles" hidden>') + 40) + 400);
  for (const id of ["btn-canvas", "btn-terminal", "btn-simulator", "btn-browser", "btn-board", "btn-violations"]) assert.ok(toggles.includes(`id="${id}"`), id);
  assert.doesNotMatch(readFileSync(new URL("../../web/workspace.js", import.meta.url), "utf8"), /innerHTML/);
});

test("the tab strip scrolls with a fade on the side that has more, and keeps the chosen tab in view", () => {
  const css = readFileSync(new URL("../../web/style.css", import.meta.url), "utf8");
  const js = readFileSync(new URL("../../web/workspace.js", import.meta.url), "utf8");
  assert.match(css, /\.ws-tabs\.fade-r \{[^}]*mask-image/);
  assert.match(css, /\.ws-tabs\.fade-l \{[^}]*mask-image/);
  assert.match(js, /classList\.toggle\("fade-r"/);
  assert.match(js, /scrollIntoView\(\{ block: "nearest", inline: "nearest" \}\)/);
});
