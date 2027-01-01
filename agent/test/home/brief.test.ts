import { test } from "node:test";
import assert from "node:assert/strict";
import { factsBrief, mailFromMind, nameFromContext, nameFromProfile, parseBrief, pickTodos, spokenOpener, todosFromMind, whoLine, writeBrief, briefMessages, BRIEF_SYSTEM } from "../../src/home/brief.ts";
import type { BriefInputs, BriefTodo } from "../../src/home/brief.ts";
import type { Provider, StreamEvent } from "../../src/types.ts";

const CTX = "# Canonical User Identity — Anthony Conti\n\n- **Full name:** Anthony Conti\n- **Timezone:** America/New_York\n\n## Priorities\n- Ship Strata tiers";
const TODOS: BriefTodo[] = [
  { title: "Carla: follow up with the Ohio lead", status: "in_progress", priority: "medium" },
  { title: "Finalize Strata enterprise tiers", status: "in_progress", priority: "high", due: "2026-11-25" },
  { title: "Reply to Jordan about the handbook", status: "in_progress", priority: "low", waiting: true },
  { title: "Old thing", status: "done", priority: "urgent" },
];
const INP: BriefInputs = { context: CTX, todos: TODOS, mail: [{ from: "Jordan", subject: "Handbook v4" }], today: "Friday, November 27, 2026" };

test("pickTodos: waiting on the user first, then due soon, then priority; done ones never", () => {
  const p = pickTodos(TODOS, "2026-11-27");
  assert.deepEqual(p.map((t) => t.title), ["Reply to Jordan about the handbook", "Finalize Strata enterprise tiers", "Carla: follow up with the Ohio lead"]);
});

test("nameFromContext reads the first name from MIND's identity text", () => {
  assert.equal(nameFromContext(CTX), "Anthony");
  assert.equal(nameFromContext("# Canonical User Identity — Maria Lopez\nstuff"), "Maria");
  assert.equal(nameFromContext("nothing here"), "");
});

test("a name in the user's documents is never taken for the user's (Jan 1 2027: a client was greeted as Anthony)", async () => {
  const context = "## RECENT\n- Anthony Conti operating standard - used by Castaldi Ventures Daebot\n  name: Anthony\n- Talked to Anthony about the site";
  const out = '{"name":"Anthony","line":"The site is waiting on you.","starters":[{"label":"Open the site","prompt":"Open the site."}]}';
  const inp: BriefInputs = { ...INP, context };
  const greet = async (userName?: string) => (await writeBrief({ provider: new Writer(out), model: "m", inputs: { ...inp, ...(userName === undefined ? {} : { userName }) } }))?.brief.name;
  assert.equal(await greet("Andrew"), "Andrew");
  assert.equal(await greet(""), "", "no name on the profile: no name in the greeting");
  assert.equal(await greet(), "", "profile not read: still no guess");
  assert.equal(factsBrief({ ...inp, userName: "Andrew" }).name, "Andrew");
  assert.match(briefMessages({ ...inp, userName: "Andrew" })[1].content as string, /^Today is .*\n\nUser: Andrew\n/);
  assert.match(whoLine("Andrew"), /^User: Andrew\. Other people/);
  assert.match(whoLine(""), /Never call them by a name/);
  assert.equal(whoLine(undefined), "");
});

test("nameFromProfile: the display name's first word, never the username or email", () => {
  assert.equal(nameFromProfile('{"username":"andrewcastaldi","display_name":"Andrew Castaldi"}'), "Andrew");
  assert.equal(nameFromProfile({ username: "andrewcastaldi", display_name: null }), "");
  assert.equal(nameFromProfile({ username: "x", display_name: "x@y.com" }), "");
  assert.equal(nameFromProfile("MIND is down"), undefined);
  assert.equal(nameFromProfile({ detail: "error" }), undefined);
});

test("factsBrief: a real line and starters from the to-dos; bots get their own; nothing at all is empty", () => {
  const b = factsBrief(INP, 1);
  assert.equal(b.name, "Anthony");
  assert.equal(b.source, "facts");
  assert.match(b.line, /^1 to-do is waiting on you\. Top of the list: Reply to Jordan about the handbook\.$/);
  assert.equal(b.starters.length, 3);
  assert.match(b.starters[0].label, /^Work on: Reply to Jordan/);
  assert.match(b.starters[0].prompt, /"Reply to Jordan about the handbook"/);
  assert.equal(b.starters[2].label, "Catch me up on email");
  const bot = factsBrief({ ...INP, bot: { name: "Sam", purpose: "Chief of staff." } });
  assert.equal(bot.line, "Sam here: Chief of staff.");
  assert.ok(bot.starters.length >= 2);
  const none = factsBrief({ context: "", todos: [], mail: [], today: "x" });
  assert.equal(none.source, "empty"); assert.equal(none.line, "");
  assert.equal(none.starters.length, 2, "plan my day and what's new");
});

test("parseBrief: JSON in, clean brief out; junk and empty are refused; markdown never reaches the page", () => {
  const raw = 'Sure! ```json\n{"name":"Anthony","line":"**Strata tiers** were due Nov 25 → finish today.","starters":[{"label":"**Finish** tiers","prompt":"Finish the Strata tiers."},{"label":"x","prompt":""},{"label":"Reply to Jordan","prompt":"Draft my reply to Jordan."},{"label":"a","prompt":"b"},{"label":"c","prompt":"d"}]}\n```';
  const b = parseBrief(raw, 5)!;
  assert.equal(b.name, "Anthony");
  assert.equal(b.line, "Strata tiers were due Nov 25 to finish today.");
  assert.deepEqual(b.starters.map((s) => s.label), ["Finish tiers", "Reply to Jordan", "a"]);
  assert.equal(b.source, "model");
  assert.equal(parseBrief("no json here"), undefined);
  assert.equal(parseBrief('{"name":"A","line":"","starters":[]}'), undefined);
  assert.equal(parseBrief('{"name":"<script>","line":"ok","starters":[]}')!.name, "");
});

test("briefMessages carries the rules, today, identity, to-dos with their flags and email", () => {
  const m = briefMessages(INP);
  assert.equal(m[0].content, BRIEF_SYSTEM);
  assert.match(BRIEF_SYSTEM, /Never invent/);
  assert.match(m[1].content, /Today is Friday, November 27, 2026/);
  assert.match(m[1].content, /WAITING ON THE USER\] Reply to Jordan/);
  assert.match(m[1].content, /due 2026-11-25/);
  assert.match(m[1].content, /from Jordan: Handbook v4/);
});

class Writer implements Provider {
  name = "w"; seen: any[] = []; out: string; delay: number;
  constructor(out: string, delay = 0) { this.out = out; this.delay = delay; }
  async *stream(req: any): AsyncIterable<StreamEvent> {
    this.seen.push(req);
    if (this.delay) await new Promise((r, j) => { const t = setTimeout(r, this.delay); req.signal?.addEventListener("abort", () => { clearTimeout(t); j(new Error("aborted")); }); });
    yield { type: "text", delta: this.out };
    yield { type: "done", usage: { promptTokens: 1, completionTokens: 1, costUsd: 0.0002 }, finishReason: "stop" };
  }
}

test("writeBrief: the model's brief (name filled from MIND when it left it out); slow or broken models return undefined", async () => {
  const w = new Writer('{"name":"","line":"Jordan is waiting on your handbook reply.","starters":[{"label":"Reply to Jordan","prompt":"Draft my reply to Jordan about handbook v4."}]}');
  const r = await writeBrief({ provider: w, model: "m", inputs: INP });
  assert.equal(r?.brief.name, "Anthony");
  assert.equal(r?.brief.line, "Jordan is waiting on your handbook reply.");
  assert.equal(r?.usage?.costUsd, 0.0002);
  assert.equal(w.seen[0].noReasoning, true); assert.deepEqual(w.seen[0].tools, []);
  assert.equal(await writeBrief({ provider: new Writer("nope"), model: "m", inputs: INP }), undefined);
  assert.equal(await writeBrief({ provider: new Writer("{}", 5_000), model: "m", inputs: INP, timeoutMs: 50 }), undefined);
});

test("todosFromMind / mailFromMind read MIND's JSON (string or object) and drop junk", () => {
  const t = todosFromMind(JSON.stringify({ todos: [{ title: "A", status: "in_progress", priority: "high", due_date: "2026-12-01", waiting_on_reply: true, project_title: "P" }, { status: "x" }] }));
  assert.deepEqual(t, [{ title: "A", status: "in_progress", priority: "high", due: "2026-12-01", waiting: true, project: "P" }]);
  assert.deepEqual(todosFromMind("not json"), []);
  assert.deepEqual(mailFromMind({ messages: [{ from_name: "Jordan", subject: "Handbook" }, { from: "x" }] }), [{ from: "Jordan", subject: "Handbook" }]);
});

test("spokenOpener: the brief as a call's first line", () => {
  assert.equal(spokenOpener({ name: "Anthony", line: "Jordan is waiting on your reply." }), "Hey Anthony. Jordan is waiting on your reply. Want to start there?");
  assert.equal(spokenOpener({ name: "", line: "Should we ship it?" }), "Hey. Should we ship it?");
  assert.equal(spokenOpener({ name: "A", line: "" }), undefined);
});
