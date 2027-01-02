import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain browser module
import { proposalsBy, teamTree, installSummary, errText, brandIconSrc } from "../../web/studio-hire.js";
// @ts-expect-error plain browser module
import { portfolioRows, portfolioBridge } from "../../web/studio-portfolio.js";
// @ts-expect-error plain browser module
import { ROOMS, ALWAYS_ROOMS } from "../../web/studio.js";

test("hiring helpers: proposals by manager, a team as a tree, install summary, readable errors", () => {
  const by = proposalsBy([{ id: "h1", slug: "seo", reportsTo: "quill" }, { id: "h2", slug: "seo-2", reportsTo: "seo" }, { id: "h3", slug: "x", reportsTo: "main" }, { id: "h4", slug: "self", reportsTo: "self" }]);
  assert.deepEqual(by.get("quill").map((p: { id: string }) => p.id), ["h1"]);
  assert.deepEqual(by.get("seo").map((p: { id: string }) => p.id), ["h2"], "a proposal can sit under another proposal");
  assert.deepEqual(by.get("main").map((p: { id: string }) => p.id), ["h3", "h4"], "pointing at itself falls back to main");
  const tree = teamTree([{ slug: "lead", reportsTo: "main" }, { slug: "a", reportsTo: "lead" }, { slug: "b", reportsTo: "lead" }, { slug: "c", reportsTo: "a" }]);
  assert.equal(tree.length, 1);
  assert.deepEqual(tree[0].kids.map((k: { bot: { slug: string } }) => k.bot.slug), ["a", "b"]);
  assert.equal(tree[0].kids[0].kids[0].bot.slug, "c");
  assert.equal(installSummary({ created: 3, updated: 1, failed: 0 }), "3 hired · 1 already there, updated");
  assert.equal(installSummary({}), "Nothing changed.");
  assert.match(errText(new Error("manager_pending")), /Approve its manager first/);
  assert.match(errText(new Error("bot_limit")), /bot limit/);
  assert.equal(errText(new Error("something else")), "something else");
});

test("portfolio: the active account uses the live view, totals skip accounts that did not answer, and the room needs the desktop bridge", () => {
  const view = { bots: [{ id: "main", status: "idle" }, { id: "b1", status: "working" }, { id: "b2", status: "idle" }], needsYou: [{}, {}], today: { completed: 5 }, proposals: [{}] };
  const { rows, totals } = portfolioRows([
    { id: "a1", name: "me", active: true },
    { id: "a2", name: "co", active: false, ok: true, bots: 4, working: 1, needsYou: 1, doneToday: 2 },
    { id: "a3", name: "lost", active: false, ok: false, error: "Sign in to this account again." },
  ], view);
  assert.deepEqual([rows[0].bots, rows[0].working, rows[0].needsYou, rows[0].doneToday, rows[0].live], [2, 1, 2, 5, true]);
  assert.deepEqual(totals, { accounts: 3, bots: 6, working: 2, needsYou: 3, doneToday: 7 });
  assert.equal(portfolioBridge({}), null);
  assert.equal(portfolioBridge({ daebotDesktop: { accounts: { list() {}, switch() {} } } }), null, "an older desktop app without portfolio/open gets no room");
  assert.ok(portfolioBridge({ daebotDesktop: { accounts: { portfolio() {}, open() {} } } }));
  assert.ok(ROOMS.some((r: string[]) => r[0] === "portfolio") && ALWAYS_ROOMS.includes("portfolio"));
  // The room never switches the active account: it has no switch call at all.
  const src = readFileSync(new URL("../../web/studio-portfolio.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\.switch\(/);
});

test("hiring and portfolio CSS use theme variables only (no hard-coded colours)", () => {
  const css = readFileSync(new URL("../../web/style.css", import.meta.url), "utf8");
  const start = css.indexOf("/* Hiring (web/studio-hire.js)");
  assert.ok(start > 0);
  const block = css.slice(start, css.indexOf("@media (max-width: 640px)", css.indexOf("/* Portfolio room")) + 400);
  assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
});

test("a team's brand icon is a same-origin path only", () => {
  assert.equal(brandIconSrc({ icon: "/brand/ilyven.svg" }), "/brand/ilyven.svg");
  assert.equal(brandIconSrc({ icon: "https://evil.example/x.svg" }), null);
  assert.equal(brandIconSrc({ icon: "//evil.example/x.svg" }), null);
  assert.equal(brandIconSrc({ icon: "/logos/../x.svg" }), null);
  assert.equal(brandIconSrc({ icon: "javascript:alert(1)" }), null);
  assert.equal(brandIconSrc(undefined), null);
  assert.equal(brandIconSrc({}), null);
});
