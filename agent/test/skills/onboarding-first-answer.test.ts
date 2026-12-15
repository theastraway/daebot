// The first-run setup's first request (web/onboarding.js firstPrompt) must be answered in the chat.
// Live on daebot.live Dec 15 2026 the loop's canvas rule (skills/deliver.ts canvasDue) took the whole first answer out of the chat and
// put it on the canvas; the chat got one line. Two ways in: the words "this week's email" woke the newsletter skill (output: canvas), and
// the MIND lookup itself woke every deliverable skill (they all list mind_query). These tests run the real prompt through the real
// skill catalog, the real focus, the real canvas rule and the real loop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadSkillsFrom } from "../../src/skills/index.ts";
import { askedSkills, computeFocus } from "../../src/focus.ts";
import { createAgentSession } from "../../src/loop.ts";
import { FakeKernel, FakeProvider, FakeSync, baseCfg, call, collect, fakeTool } from "../core/helpers.ts";
import { canvasDue, looksLikeDocument } from "../../src/skills/deliver.ts";

const { firstPrompt } = await import(new URL("../../web/onboarding.js", import.meta.url).href);
const { skills } = loadSkillsFrom(join(import.meta.dirname, "..", "..", "skills"));
const tools: any[] = ["canvas_show", "mind_mail", "mind_calendar", "mind_query", "mind_todos", "mind_context", "mind_apps"].map((name) => ({ spec: { name, description: "" } }));

// The answer Daebot actually wrote for this request on Dec 15 (shape kept, names replaced): headings and a rule, long enough to look like a document.
const ANSWER = [
  "You're running three companies at once. Here's what I see:",
  "",
  "**Company One** — testing blocks back-to-back this morning, a reliability fix went out last night and the watch window has passed, and a parser fix is waiting on one decision from you.",
  "",
  "**Company Two** — the desktop release shipped, the download link is fixed, downloads are up and new subscribers are coming in.",
  "",
  "**Company Three** — the weekly working session is tomorrow at noon, an in-office visit on Tuesday clashes with another meeting at 1pm, and a scheduler emailed concrete times this morning.",
  "",
  "---",
  "",
  "Three things I can take off your plate today:",
  "",
  "**1. Draft the scheduling reply.**",
  "The Friday morning slots are open on your calendar and match the earlier-in-the-day ask. Why now: the times were sent this morning and calendars fill up.",
  "",
  "**2. Close out the reliability fix.**",
  "Pull the memory graph for the night, confirm it stayed under the limit with no crashes, and close the to-do. Why now: the watch window is over.",
  "",
  "**3. Flag the Tuesday 1pm double-booking.**",
  "Draft a short note proposing a new time. Why now: it is tomorrow and nobody has moved it.",
  "",
  "Each of these is a draft or a check: nothing is sent, posted or paid for until you say so, and every figure above comes from your own MIND, your calendar or the email thread it names.",
  "",
  "Want me to start all three?",
].join("\n");

test("the fixture is the document shape the canvas rule moves (so these tests can fail)", () => {
  assert.equal(looksLikeDocument(ANSWER), true);
});

const canvasSkills = () => skills.filter((s: any) => s.output === "canvas").map((s: any) => s.name);

for (const apps of [[], ["Google"], ["Google", "Microsoft 365", "Apple Calendar", "Dropbox", "GitHub"]]) {
  test(`first request (apps: ${apps.join(", ") || "none"}) wakes no deliverable skill, so its answer stays in the chat`, () => {
    const msg = firstPrompt({ apps });
    const f = computeFocus(tools, msg, [], skills);
    const woken = canvasSkills().filter((n: string) => f.skills.has(n));
    assert.deepEqual(woken, [], `deliverable skills woken by the first request: ${woken.join(", ")}`);
    const offered = new Set(tools.map((t) => t.spec.name));
    assert.equal(canvasDue({ skills, active: f.skills, offered, calledThisTurn: [], draft: ANSWER }), false, "the first answer must not be moved to the canvas");
  });
}

test("the Dec 15 wording would have moved the answer (the test can fail)", () => {
  const old = "This is our first day working together. Look through my MIND: my priorities, open to-dos, recent notes, and if you can, this week's email and calendar. Then tell me what my work looks like. Write this week's issue.";
  const f = computeFocus(tools, old, [], skills);
  const offered = new Set(tools.map((t) => t.spec.name));
  assert.equal(canvasDue({ skills, active: f.skills, offered, calledThisTurn: [], draft: ANSWER }), true, "a real newsletter ask still lands on the canvas");
});

test("asking about this week's email is not a newsletter", () => {
  for (const msg of ["check this week's email and calendar", "anything important in this week's email?", "summarise next week's update from the team"]) {
    const f = computeFocus(tools, msg, [], skills);
    assert.equal(f.skills.has("newsletter"), false, msg);
  }
});

test("askedSkills: a tool the model used never makes a deliverable 'asked for'; the user's words and a short follow-up do", () => {
  const names = new Set(tools.map((t) => t.spec.name));
  const msg = firstPrompt({ apps: ["Google"] });
  const deliverables = (set: Set<string>) => canvasSkills().filter((n: string) => set.has(n));
  assert.deepEqual(deliverables(askedSkills(skills, msg, "", names)), []);
  assert.ok(askedSkills(skills, "write this month's newsletter", "", names).has("newsletter"));
  assert.ok(askedSkills(skills, "yes, do it", "Want me to draft this month's newsletter for your customers?", names).has("newsletter"), "a follow-up keeps the ask");
});

// The real loop, the way it went live: the first round looks things up in MIND, the final draft is a long structured answer.
function session(provider: FakeProvider, canvas: ReturnType<typeof fakeTool>, id: string) {
  return createAgentSession({
    id, surface: "web", provider, kernel: new FakeKernel(), sync: new FakeSync(),
    tools: [canvas, fakeTool("mind_query", "read", "priorities: three companies", "mind"), fakeTool("mind_calendar", "read", "Tue 1pm double-booked", "mind")],
    cfg: baseCfg(), cwd: process.cwd(), systemPrompt: "SYS", bootContext: "BOOT", focus: true, skills,
  });
}

test("loop: after a MIND lookup, the first-run answer stays in the chat (no retract, no canvas)", async () => {
  const canvas = fakeTool("canvas_show", "read", "Shown on the canvas");
  const provider = new FakeProvider([
    { calls: [call("c1", "mind_query", { query: "priorities" }), call("c2", "mind_calendar", { action: "list" })] },
    { text: ANSWER },
  ]);
  const ev = await collect(session(provider, canvas, "ob1").send(firstPrompt({ apps: ["Google", "Microsoft 365", "Apple Calendar", "Dropbox", "GitHub"] })));
  assert.equal(ev.filter((e: any) => e.type === "retract").length, 0, "nothing taken back");
  assert.equal(canvas.calls.length, 0, "nothing put on the canvas");
  const done = ev.find((e: any) => e.type === "done") as { finalText: string };
  assert.equal(done.finalText.trim(), ANSWER.trim(), "the whole answer is the chat reply");
});

test("loop: a question answered after a MIND lookup stays in the chat; a deliverable the user asked for still goes on the canvas", async () => {
  const c1 = fakeTool("canvas_show", "read", "Shown on the canvas");
  const p1 = new FakeProvider([{ calls: [call("c1", "mind_query", { query: "week" })] }, { text: ANSWER }]);
  const e1 = await collect(session(p1, c1, "ob2").send("what does my week look like and what can you take off my plate?"));
  assert.equal(c1.calls.length, 0);
  assert.equal(e1.filter((e: any) => e.type === "retract").length, 0);

  const c2 = fakeTool("canvas_show", "read", "Shown on the canvas");
  const p2 = new FakeProvider([{ calls: [call("c1", "mind_query", { query: "wins" })] }, { text: ANSWER }, { text: "The newsletter is on the canvas." }]);
  await collect(session(p2, c2, "ob3").send("write this month's newsletter for our customers"));
  assert.equal(c2.calls.length, 1, "an asked-for newsletter is still placed on the canvas");
});
