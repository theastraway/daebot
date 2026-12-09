// Deliverable skills land on the Workspace canvas, not in the chat (Dec 2026: hosted proposal-writer pasted the proposal into chat because
// the hosted allowlist refused canvas_show). Also: the compact Skills index and skill_load, which keep the per-turn prompt small.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostedToolAllowed, hostedCallAllowed } from "../../src/hosted.ts";
import { CANVAS_PLACED_NUDGE, CANVAS_TRIM_NUDGE, canvasDue, canvasTrimDue, deliveryLine, looksLikeDocument } from "../../src/skills/deliver.ts";
import { INDEX_LINE_MAX, indexLine, loadSkills, skillsPrompt } from "../../src/skills/index.ts";
import { createSkillLoadTool } from "../../src/tools/skill-load.ts";
import { createAgentSession } from "../../src/loop.ts";
import { FakeKernel, FakeProvider, FakeSync, baseCfg, call, collect, fakeTool } from "../core/helpers.ts";
import { CORE_TOOLS } from "../../src/focus.ts";

const DELIVERABLES = ["proposal-writer", "report-writer", "slide-deck", "dashboard", "landing-page", "web-app", "build-and-show"];

const PROPOSAL = ["# Proposal for Lakeview Dental", "", "## The situation", "Lakeview needs a new site that books patients. ".repeat(20), "", "## What we will do", "- Three pages", "", "## Price", "| Item | Total |", "|---|---|", "| Website | $4,500 |", "", "## Next step", "Reply to accept. ".repeat(20)].join("\n");

test("hosted Daebot offers canvas_show and skill_load (the gate used to refuse canvas_show, so the proposal went into chat)", () => {
  assert.equal(hostedToolAllowed("canvas_show"), true);
  assert.equal(hostedCallAllowed("canvas_show", { title: "x", content: "<p>x</p>" }), true);
  assert.equal(hostedToolAllowed("skill_load"), true);
  assert.equal(hostedToolAllowed("bash"), false);
  assert.ok(CORE_TOOLS.has("skill_load"), "skill_load is offered every round");
});

test("deliverable skills are marked output: canvas, and their text in play ends with the delivery line", () => {
  const all = loadSkills({}, true).skills;
  for (const n of DELIVERABLES) assert.equal(all.find((s) => s.name === n)?.output, "canvas", n);
  const p = skillsPrompt(all, { active: new Set(["proposal-writer"]), toolNames: new Set(["canvas_show", "mind_query"]) });
  const on = p.on.find((s) => s.name === "proposal-writer")!;
  assert.ok(on.body.endsWith(deliveryLine(true)));
  assert.match(on.body, /Never paste the document into the chat/);
  // A session with no canvas (a channel, an old client) gets the markdown fallback instead of a tool it cannot call.
  const noCanvas = skillsPrompt(all, { active: new Set(["report-writer"]), toolNames: new Set(["mind_remember", "mind_query", "web_search"]) });
  assert.ok(noCanvas.on.find((s) => s.name === "report-writer")!.body.endsWith(deliveryLine(false)));
});

test("canvasDue: only a document-shaped final draft, with a deliverable skill in play, canvas offered and not yet called", () => {
  const skills = [{ name: "proposal-writer", output: "canvas" as const }, { name: "tutor" }];
  const base = { skills, active: new Set(["proposal-writer"]), offered: new Set(["canvas_show"]), calledThisTurn: ["mind_query"], draft: PROPOSAL };
  assert.equal(looksLikeDocument(PROPOSAL), true);
  assert.equal(looksLikeDocument("Proposal on the canvas: $4,500 total. Check the start date."), false);
  assert.equal(canvasDue(base), true);
  assert.equal(canvasDue({ ...base, calledThisTurn: ["canvas_show"] }), false, "already on the canvas");
  assert.equal(canvasDue({ ...base, offered: new Set(["mind_query"]) }), false, "no canvas in this session");
  assert.equal(canvasDue({ ...base, active: new Set(["tutor"]) }), false, "not a deliverable skill");
  assert.equal(canvasDue({ ...base, draft: "Short answer." }), false, "a short reply stays in chat");
});

test("loop: a deliverable pasted into chat is retracted once and the runtime puts it on the canvas itself", async () => {
  const canvas = fakeTool("canvas_show", "read", "Shown on the canvas");
  const provider = new FakeProvider([
    { text: PROPOSAL },
    { text: "The proposal is on the canvas: $4,500 flat, two weeks. Check the start date." },
  ]);
  const session = createAgentSession({
    id: "s1", surface: "web", provider, kernel: new FakeKernel(), tools: [canvas, fakeTool("mind_query", "read", "nothing", "mind")], sync: new FakeSync(),
    cfg: baseCfg(), cwd: process.cwd(), systemPrompt: "SYS", bootContext: "BOOT", focus: true,
    skills: [{ name: "proposal-writer", group: "proposal-writer", triggers: /\bproposal\b/i, tools: ["canvas_show"], needs: [], output: "canvas" }],
  });
  const ev = await collect(session.send("write a one-page proposal for Lakeview Dental"));
  assert.ok(ev.some((e) => e.type === "retract"), "the pasted draft is taken back");
  assert.equal(canvas.calls.length, 1, "canvas_show ran");
  const placed = canvas.calls[0] as { content?: string; kind?: string; title?: string };
  assert.equal(placed.content, PROPOSAL.trim(), "the draft itself went on the canvas, nothing re-typed by the model");
  assert.equal(placed.kind, "markdown");
  assert.ok(placed.title && placed.title.length <= 60);
  const done = ev.find((e) => e.type === "done") as { finalText: string };
  assert.match(done.finalText, /on the canvas/);
  assert.equal(provider.requests.length, 2, "one model round after the draft: the short chat line");
  assert.ok(provider.requests[1].messages.some((m) => m.role === "system" && m.content === CANVAS_PLACED_NUDGE));
  // Once per turn: a second document-shaped draft after the nudge ships as is.
  const p2 = new FakeProvider([{ text: PROPOSAL }, { text: PROPOSAL }]);
  const s2 = createAgentSession({
    id: "s2", surface: "web", provider: p2, kernel: new FakeKernel(), tools: [fakeTool("canvas_show", "read")], sync: new FakeSync(),
    cfg: baseCfg(), cwd: process.cwd(), systemPrompt: "SYS", bootContext: "BOOT", focus: true,
    skills: [{ name: "proposal-writer", group: "proposal-writer", triggers: /\bproposal\b/i, tools: [], needs: [], output: "canvas" }],
  });
  const ev2 = await collect(s2.send("write a proposal"));
  assert.equal(ev2.filter((e) => e.type === "retract").length, 1);
  assert.equal(p2.requests.length, 2);
});

test("canvasTrimDue: canvas_show already ran this turn but the draft pastes the document into the chat too", () => {
  const skills = [{ name: "proposal-writer", output: "canvas" as const }, { name: "tutor" }];
  const base = { skills, active: new Set(["proposal-writer"]), offered: new Set(["canvas_show"]), calledThisTurn: ["canvas_show"], draft: PROPOSAL };
  assert.equal(canvasTrimDue(base), true);
  assert.equal(canvasTrimDue({ ...base, calledThisTurn: ["mind_query"] }), false, "not on the canvas yet (canvasDue's case)");
  assert.equal(canvasTrimDue({ ...base, draft: "The proposal is on the canvas. Check the price." }), false, "a short reply is right");
  assert.equal(canvasTrimDue({ ...base, active: new Set(["tutor"]) }), false, "not a deliverable skill");
  assert.equal(canvasTrimDue({ ...base, offered: new Set(["mind_query"]) }), false, "no canvas in this session");
});

test("loop: a deliverable shown on the canvas AND pasted into chat is retracted once; the chat gets the short reply", async () => {
  const canvas = fakeTool("canvas_show", "read", "Shown on the canvas");
  const provider = new FakeProvider([
    { calls: [call("k1", "canvas_show", { title: "Lakeview Dental proposal", kind: "html", content: "<h1>Proposal</h1>" })] },
    { text: PROPOSAL + "\n\nOn the canvas: the same proposal as a page." },
    { text: "The proposal is on the canvas: $4,500 flat. Check the start date." },
  ]);
  const session = createAgentSession({
    id: "s3", surface: "web", provider, kernel: new FakeKernel(), tools: [canvas], sync: new FakeSync(),
    cfg: baseCfg(), cwd: process.cwd(), systemPrompt: "SYS", bootContext: "BOOT", focus: true,
    skills: [{ name: "proposal-writer", group: "proposal-writer", triggers: /\bproposal\b/i, tools: ["canvas_show"], needs: [], output: "canvas" }],
  });
  const ev = await collect(session.send("write a one-page proposal for Lakeview Dental"));
  assert.equal(ev.filter((e) => e.type === "retract").length, 1, "the pasted copy is taken back once");
  assert.equal(canvas.calls.length, 1, "canvas_show is not called again");
  const done = ev.find((e) => e.type === "done") as { finalText: string };
  assert.ok(done.finalText.length < 200, done.finalText);
  assert.ok(provider.requests[2].messages.some((m) => m.role === "system" && m.content === CANVAS_TRIM_NUDGE));
});

test("compact index: one short line per skill, the media model cards share one line, and the whole index stays small", () => {
  assert.equal(indexLine("Write a proposal, quote or SOW. Shown on the canvas."), "Write a proposal, quote or SOW");
  const long = indexLine("A".repeat(10) + " word".repeat(40));
  assert.ok(long.length <= INDEX_LINE_MAX && long.endsWith("…"), long);
  const all = loadSkills({}, true).skills;
  const p = skillsPrompt(all, { active: new Set() });
  for (const l of p.index) if (!l.startsWith("media-<model>")) assert.ok(l.length <= 48 + 2 + INDEX_LINE_MAX, l);
  assert.equal(p.index.filter((l) => l.startsWith("media-<model>")).length, 1);
  assert.equal(p.index.filter((l) => /^media-(?!studio|workflows|<)/.test(l)).length, 0);
  const chars = p.index.join("\n").length;
  console.log(`[skills index] ${all.length} skills, ${p.index.length} index lines, ${chars} chars`);
  assert.ok(chars <= 10_000, `index is ${chars} chars for ${all.length} skills`);
});

test("skill_load returns a skill's full text (with the delivery line for a deliverable) and refuses unknown names", async () => {
  const t = createSkillLoadTool({ skills: () => loadSkills().skills, hasCanvas: () => true });
  const r = await t.run({ name: "proposal-writer" }, {} as never);
  assert.equal(r.ok, true);
  assert.match(r.output, /# Proposal writer/);
  assert.ok(r.output.includes(deliveryLine(true)));
  const bad = await t.run({ name: "proposal" }, {} as never);
  assert.equal(bad.ok, false);
  assert.match(bad.output, /proposal-writer/);
  assert.equal(t.class, "read");
});
