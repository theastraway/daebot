import { test } from "node:test";
import assert from "node:assert/strict";
import { BOT_TEMPLATES, listTemplates, templateOf } from "../../src/bots/templates.ts";
import { promptInjectionProblem } from "../../src/learn/guard.ts";
import { parseCard } from "../../src/bots/talk-tool.ts";
import { renderHandoffCard } from "../../src/bots/bus.ts";

test("the reviewer template: short, clean, on the reasoner tier, in the house shape", () => {
  const t = templateOf("Reviewer")!;
  assert.equal(t.slug, "reviewer");
  assert.equal(t.tier, "reasoner");
  for (const h of ["# Role", "# How you work", "# Never"]) assert.ok(t.instructions.includes(h), h);
  assert.ok(t.instructions.includes("review skill"));
  assert.ok(Buffer.byteLength(t.instructions, "utf8") < 8 * 1024);
  assert.equal(promptInjectionProblem(t.instructions), null);
  assert.deepEqual(listTemplates().map((x) => x.id), Object.keys(BOT_TEMPLATES));
  assert.equal(templateOf("nope"), undefined);
});

test("holdback and actuary are stock bots that fire an Olympus engine and do not send", () => {
  for (const id of ["holdback", "actuary"]) {
    const t = templateOf(id)!;
    assert.equal(t.slug, id);
    assert.equal(t.tier, "reasoner");
    for (const h of ["# Role", "# How you work", "# Never"]) assert.ok(t.instructions.includes(h), h);
    assert.ok(Buffer.byteLength(t.instructions, "utf8") < 8 * 1024);
    assert.equal(promptInjectionProblem(t.instructions), null);
  }
  assert.match(templateOf("holdback")!.instructions, /holdback-chase skill/);
  assert.match(templateOf("holdback")!.instructions, /READY TO SEND/);
  assert.match(templateOf("actuary")!.instructions, /\/olympus\/actuary/);
  assert.match(templateOf("actuary")!.instructions, /never invents|Never/);
});

test("handoff card: parsed from the model's object, rendered as five labelled lines with the tier, bad shapes refused", () => {
  const c = parseCard({ objective: "add the /routing endpoint", evidence: ["gateway/index.ts has /board", 7], left: ["route", "test"], next: "write the handler", verify: "node --test test/gateway", tier: "coder" })!;
  assert.equal(c.tier, "coder");
  assert.deepEqual(c.evidence, ["gateway/index.ts has /board"]);
  const text = renderHandoffCard(c);
  assert.match(text, /^\[Handoff card \(run this on the coder tier\)\]/);
  for (const h of ["Objective:", "Evidence so far:", "What is left:", "Next action:", "How to verify:"]) assert.ok(text.includes(h), h);
  assert.ok(text.includes("  - route"));
  assert.equal(parseCard({ objective: "x" }), undefined, "next is required");
  assert.equal(parseCard("nope"), undefined);
  assert.equal(parseCard({ objective: "x", next: "y", tier: "god" })!.tier, undefined, "an unknown tier is dropped, not guessed");
});

import { STUDIO_DEPARTMENT } from "../../src/bots/templates.ts";
import { reconcileLayout, emptyLayout, islandFor } from "../../src/studio/layout.ts";

const STUDIO_IDS = ["studio-field-survey", "studio-field-media", "studio-house-model", "studio-walkthrough", "studio-estimate", "studio-review", "studio-reports"];

test("registry loads every Studio engine bot, grouped under Olympus Studio", () => {
  for (const id of STUDIO_IDS) {
    const t = templateOf(id)!;
    assert.ok(t, id);
    assert.equal(t.department, STUDIO_DEPARTMENT);
    assert.equal(STUDIO_DEPARTMENT, "Olympus Studio");
    assert.equal(promptInjectionProblem(t.instructions), null);
    for (const h of ["# Role", "# How you work", "# Never"]) assert.ok(t.instructions.includes(h), h);
    assert.ok(Buffer.byteLength(t.instructions, "utf8") < 8 * 1024);
  }
  assert.equal(listTemplates().filter((x) => x.department === "Olympus Studio").length, STUDIO_IDS.length);
  assert.equal(templateOf("reviewer")!.department, undefined);
});

test("each Studio bot's tools are an allowlist: listed in the prompt, reads by default, every write names a human approval, no sends or sign-offs", () => {
  for (const id of STUDIO_IDS) {
    const t = templateOf(id)!;
    assert.ok(t.tools && t.tools.length > 0, id);
    for (const tool of t.tools!) {
      assert.match(tool.path, /^\/atlas\/(claims\/\{contact_id\}\/studio|studio)/, tool.path);
      assert.ok(t.instructions.includes(`${tool.method} ${tool.path}`), `${id} prompt lists ${tool.path}`);
      if (tool.method !== "GET") assert.ok(tool.approval, `${id} write ${tool.path} needs approval`);
      assert.doesNotMatch(tool.path, /signoff|finalize|send|email|delete/i, tool.path);
    }
    assert.ok(t.tools!.some((x) => x.method === "GET"));
    assert.ok(t.instructions.includes("allowlist"));
  }
});

test("Studio bots render as one Olympus Studio island", () => {
  const bots = STUDIO_IDS.map((id) => ({ id, name: templateOf(id)!.name, department: templateOf(id)!.department }));
  const { layout } = reconcileLayout(emptyLayout(1), bots, 1);
  const names = layout.islands.filter((i) => i.name === "Olympus Studio");
  assert.equal(names.length, 1);
  assert.deepEqual([...new Set(bots.map((b) => islandFor(layout, b)))], [names[0].slug]);
});
