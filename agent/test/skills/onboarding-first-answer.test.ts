// The first-run setup's first request (web/onboarding.js firstPrompt) must be answered in the chat.
// Live on daebot.live Dec 15 2026: its words "this week's email" woke the newsletter skill (output: canvas), so the loop's
// canvas rule (skills/deliver.ts canvasDue) took the whole first answer out of the chat and put it on the canvas; the chat got
// one line. These tests run the real prompt through the real skill catalog, the real focus and the real canvas rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadSkillsFrom } from "../../src/skills/index.ts";
import { computeFocus } from "../../src/focus.ts";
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
