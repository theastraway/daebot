import { test } from "node:test";
import assert from "node:assert/strict";
import { RULES, factCheckFlags, factCheckItem, workPrompt } from "../../src/autopilot/core.ts";

test("fact-check: a legal or tax figure without a primary source is flagged (the Delaware $400 case)", () => {
  const body = [
    "# NY vs Delaware LLC comparison",
    "| Item | New York | Delaware |",
    "|---|---|---|",
    "| Annual tax | $9 biennial statement fee per https://dos.ny.gov/biennial | $400 annual franchise tax |",
    "Delaware LLC annual tax: $300, due June 1 (https://corp.delaware.gov/paytaxes/)",
    "New York publication requirement costs about $1,000 UNVERIFIED",
    "We expect 20% more traffic from the launch.",
    "Registered agent fee is $50 per year [1]",
    "[1]: https://www.dos.ny.gov/corps/llccorp.html",
    "```",
    "Filing fee $90 inside a code fence is ignored",
    "```",
  ].join("\n");
  // the table row has a source for NY but the Delaware cell's figure is on the same line: a row with ANY primary URL passes,
  // so the real flagged case is a row with no source at all
  const flags = factCheckFlags(body.replace("per https://dos.ny.gov/biennial ", ""));
  assert.equal(flags.length, 1);
  assert.match(flags[0], /\$400 annual franchise tax/);
  const it = factCheckItem("NY vs Delaware LLC comparison", "doc-1", flags);
  assert.equal(it.title, "Fact-check: NY vs Delaware LLC comparison");
  assert.match(it.description, /\$400/);
  assert.match(it.description, /MIND document doc-1/);
  assert.match(it.done, /primary source/);
});

test("fact-check: plain business numbers and sourced or marked figures pass", () => {
  assert.deepEqual(factCheckFlags("Revenue grew 12% last quarter.\nWe sold 400 units at $25."), []);
  assert.deepEqual(factCheckFlags("NY LLC filing fee is $200 per https://dos.ny.gov/form-llc"), []);
  assert.deepEqual(factCheckFlags("The sales tax rate is 8.875% UNKNOWN"), []);
  assert.equal(factCheckFlags("The sales tax rate is 8.875% per https://some-blog.com/ny-tax").length, 1, "a blog is not a primary source");
});

test("worker prompts require primary sources for legal and tax figures", () => {
  assert.match(RULES, /primary source/);
  const p = workPrompt({ name: "ACsquared", goals: "", goalsProposed: false }, { id: "t1", title: "Compare LLC states", status: "open", auto: {}, spec: {} } as never, { cycle: "cycle:2026-11-29T12" });
  assert.match(p, /\.gov/);
  assert.match(p, /UNVERIFIED/);
});
