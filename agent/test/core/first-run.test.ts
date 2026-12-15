// The first request after setup (src/first-run.ts, to-do dfcf877b). Live on daebot.live Dec 15 2026 it took 113-167 s, three
// receipt-gate retracts ("claim 'shipped' has no valid receipt", "#c2 is not a call from this chat") and an owner-gate card, and the
// answer called Tuesday "tomorrow" on a Tuesday. These tests pin the fast, quiet path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAgentSession } from "../../src/loop.ts";
import { FIRST_RUN_NOTICE, FIRST_RUN_READ_ONLY, FIRST_RUN_TOOL_ROUNDS, firstRunNote, firstRunReads, isFirstRun, isoDateIn } from "../../src/first-run.ts";
import { receiptGate } from "../../src/kernel/receipt.ts";
import { parseCapabilities } from "../../src/gateway/device-relay.ts";
import { baseCfg, call, FakeKernel, FakeProvider, FakeSync, fakeTool } from "./helpers.ts";
import type { CallRecord, Tool, TurnState } from "../../src/types.ts";

const TUESDAY = Date.parse("2026-12-15T14:30:00Z"); // 09:30 ET, Tuesday Dec 15 2026

function slowTool(name: string, cls: Tool["class"], out: string, ms: number) {
  const t = fakeTool(name, cls, out, "mind");
  const run = t.run.bind(t);
  t.run = async (args, ctx) => { await new Promise((r) => setTimeout(r, ms)); return run(args, ctx); };
  return t;
}

function setup(caps: string[], extra: Record<string, unknown> = {}) {
  const todos = slowTool("mind_todos", "read", "In progress: Orchard photo grid fix (the to-do says it shipped Dec 14). Gusto payroll due Wed.", 150);
  const calendar = slowTool("mind_calendar", "read", "2026-12-15 13:00 DMC call; 2026-12-16 12:00 Brightline weekly", 150);
  const mail = slowTool("mind_mail", "read", "From linda@rivera.example: Zoom invite for the Rivera call", 150);
  const query = fakeTool("mind_query", "read", "nothing new", "mind");
  const write = fakeTool("mind_todos_write", "write", "updated", "mind");
  const kernel = new FakeKernel();
  // The owner gate: every write needs owner_check. On a first-run request no write may even reach it (no red card).
  kernel.hooks.preTool = (_s, _c, t) => (t.class === "write" ? [{ gate: "owner", action: "block", reason: "owner_check missing" }] : []);
  const provider = new FakeProvider([
    { calls: [call("w1", "mind_todos_write", { action: "update", todo_id: "x" }), call("q1", "mind_query", { query: "priorities" })] },
    { text: "Three companies at once: Acme testing today, the DMC call at 1 PM, and Gusto payroll due tomorrow.\n\n1. Draft the Rivera reply.\n2. Prep the DMC call.\n3. Check Gusto." },
  ]);
  const s = createAgentSession({
    id: "s1", surface: "web", provider, kernel: kernel as any, tools: [todos, calendar, mail, query, write], sync: new FakeSync(), cfg: baseCfg(),
    cwd: "/", systemPrompt: "SYS", bootContext: "booted", model: "deepseek/deepseek-v4-pro", now: () => TUESDAY, firstRunModel: () => "deepseek/deepseek-v4-flash", ...extra,
  } as any);
  return { s, provider, todos, calendar, mail, query, write, kernel };
}

async function turn(s: any, text: string, caps: string[]) {
  const evs: any[] = [];
  for await (const ev of s.send(text, { capabilities: caps })) { evs.push(ev); if (ev.type === "done") break; }
  return evs;
}

test("first_run is a client capability the gateway keeps", () => {
  assert.deepEqual(parseCapabilities(["first_run", "root"]), ["first_run"]);
});

test("isFirstRun: only a human's first message with the capability", () => {
  assert.equal(isFirstRun(["first_run"], "user", 0), true);
  assert.equal(isFirstRun(["first_run"], "user", 1), false);
  assert.equal(isFirstRun(["first_run"], "bot", 0), false);
  assert.equal(isFirstRun([], "user", 0), false);
});

test("the first-run note says today and tomorrow by weekday in the user's zone (Tuesday was once called tomorrow)", () => {
  assert.equal(isoDateIn(TUESDAY), "2026-12-15");
  assert.equal(isoDateIn(Date.parse("2026-12-16T03:00:00Z")), "2026-12-15", "10 PM ET is still the 15th");
  const n = firstRunNote(TUESDAY);
  assert.match(n, /Today is Tuesday, December 15, 2026 \(2026-12-15, America\/New_York\)/);
  assert.match(n, /Tomorrow is Wednesday, December 16, 2026/);
  assert.match(n, /No receipt lines, no MIND✓/);
  const m = firstRunNote(TUESDAY, { read: ["mind_todos", "mind_calendar"], notConnected: ["mind_mail"] });
  assert.match(m, /already read their open to-dos and their calendar for the next 7 days/);
  assert.match(m, /No email is connected in MIND: say so in one short clause and do not look it up/);
  assert.doesNotMatch(m, /unread email/);
});

test("firstRunReads: to-dos, the week's calendar and unread mail, only for tools the session has", () => {
  const all = firstRunReads(() => true, TUESDAY);
  assert.deepEqual(all.map((c) => c.name), ["mind_todos", "mind_calendar", "mind_mail"]);
  assert.deepEqual(all[1].args, { action: "list", start: "2026-12-15", end: "2026-12-21" });
  assert.deepEqual(firstRunReads((n) => n === "mind_todos", TUESDAY).map((c) => c.name), ["mind_todos"]);
});

test("a first-run request: notice first, the three reads before the model, fast model, read tools only, one more round, no gate card", async () => {
  const { s, provider, todos, calendar, mail, query, write } = setup(["first_run"]);
  const t0 = Date.now();
  const evs = await turn(s, "This is our first day working together. Tell me, here in the chat, what my work looks like.", ["first_run"]);
  const notices = evs.filter((e) => e.type === "notice").map((e) => e.text);
  assert.ok(notices.includes(FIRST_RUN_NOTICE), "the plain progress line with 'the answer will be waiting'");
  assert.match(FIRST_RUN_NOTICE, /answer will be waiting in this chat/);
  // The reads ran once each, in parallel (3 x 150 ms would be 450 ms+ in a row).
  assert.equal(todos.calls.length, 1); assert.equal(calendar.calls.length, 1); assert.equal(mail.calls.length, 1);
  assert.ok(Date.now() - t0 < 420, `reads ran at once (${Date.now() - t0} ms)`);
  const starts = evs.filter((e) => e.type === "toolStart").map((e) => e.tool);
  assert.deepEqual(starts.slice(0, 3), ["mind_todos", "mind_calendar", "mind_mail"], "shown as real progress rows");
  // The first model call already holds the reads and runs on the fast model with read tools only.
  const r0 = provider.requests[0];
  assert.equal(r0.model, "deepseek/deepseek-v4-flash");
  assert.ok(r0.messages.some((m: any) => m.role === "tool" && /Orchard photo grid/.test(String(m.content))), "to-dos read before the model");
  assert.ok(r0.messages.some((m: any) => m.role === "system" && /Today is Tuesday/.test(String(m.content))));
  const offered = r0.tools.map((t: any) => t.name);
  assert.ok(!offered.includes("mind_todos_write"), "no write tool offered");
  // The model tried a write anyway: refused in words to the model, never run, no gate event (no red owner card).
  assert.equal(write.calls.length, 0);
  assert.equal(evs.filter((e) => e.type === "gate").length, 0, "no gate card of any kind");
  const refused = provider.requests[1].messages.find((m: any) => m.role === "tool" && m.toolCallId === "w1");
  assert.equal(refused?.content, FIRST_RUN_READ_ONLY);
  assert.equal(query.calls.length, 1, "one extra lookup is allowed");
  // After FIRST_RUN_TOOL_ROUNDS rounds the model must answer: no tools offered.
  assert.equal(FIRST_RUN_TOOL_ROUNDS, 1);
  assert.deepEqual(provider.requests[1].tools, []);
  assert.equal(provider.requests.length, 2);
  const done = evs.find((e) => e.type === "done");
  assert.match(done.finalText, /Three companies at once/);
});

test("without the capability (or on a later message) the turn is the normal one", async () => {
  const a = setup([]);
  const evs = await turn(a.s, "What does my week look like?", []);
  assert.equal(a.todos.calls.length, 0, "no runtime reads");
  assert.equal(a.provider.requests[0].model, "deepseek/deepseek-v4-pro", "the account's model");
  assert.ok(!evs.some((e) => e.type === "notice" && e.text === FIRST_RUN_NOTICE));
  assert.ok(a.provider.requests[0].tools.some((t: any) => t.name === "mind_todos_write"));
  // A second message with the capability is not a first run.
  const b = setup(["first_run"]);
  await turn(b.s, "first", ["first_run"]);
  const before = b.todos.calls.length;
  await turn(b.s, "second", ["first_run"]);
  assert.equal(b.todos.calls.length, before, "no reads on the second message");
});

// ---- the receipt gate on a read-only briefing
function rec(id: string, tool: string, cls: Tool["class"], output: string): CallRecord {
  return { receiptId: id, call: { id, name: tool, args: {} }, tool, class: cls, receipt: "mind", result: { ok: true, output }, at: 0 };
}
function st(calls: CallRecord[], briefing: boolean): TurnState {
  return { sessionId: "s", booted: true, turnIndex: 1, userMessage: "first day", userMessageIndex: 1, calls, allCalls: calls, confirmations: [], shadow: false, briefing };
}
const READS = [rec("c1", "mind_todos", "read", "Orchard fix shipped Dec 14; Gusto due Wed; contact linda@rivera.example"), rec("c2", "mind_calendar", "read", "nothing tomorrow")];
const DRAFT = "The Orchard photo fix is live and the Gusto setup is done. You have no meetings tomorrow. Linda (linda@rivera.example) sent the Zoom invite.";

test("receipt gate: a read-only briefing reports status words without receipts (these drafts were retracted live)", () => {
  assert.equal(receiptGate.preAnswer!(st(READS, true), DRAFT), undefined);
  assert.equal(receiptGate.preAnswer!(st(READS, true), "Your Daebot fix shipped and is live now."), undefined);
});

test("receipt gate: the same draft outside a briefing still needs receipts", () => {
  const v = receiptGate.preAnswer!(st(READS, false), DRAFT);
  assert.equal(v?.action, "block");
});

test("receipt gate: a briefing with a write, or with no reads, gets the full gate", () => {
  assert.equal(receiptGate.preAnswer!(st([...READS, rec("c3", "mind_todos_write", "write", "updated")], true), DRAFT)?.action, "block");
  assert.equal(receiptGate.preAnswer!(st([], true), DRAFT)?.action, "block");
});

test("receipt gate: a briefing still checks facts against the reads and still refuses made-up receipts", () => {
  const invented = "Bob (bob@made-up.example) is waiting on you.";
  assert.equal(receiptGate.preAnswer!(st(READS, true), invented)?.action, "block");
  const phantom = "The Orchard fix is live (MIND✓ #c9).";
  assert.match(receiptGate.preAnswer!(st(READS, true), phantom)?.reason ?? "", /#c9 is not a call from this chat/);
});

test("no mailbox connected: the first request does not read mail (no red 'failed' row in the first answer, sandbox walk Dec 15)", async () => {
  const { s, todos, mail, calendar } = setup(["first_run"], { firstRunSkip: () => ["mind_mail"] });
  const evs = await turn(s, "first day", ["first_run"]);
  assert.equal(mail.calls.length, 0);
  assert.equal(todos.calls.length, 1); assert.equal(calendar.calls.length, 1);
  assert.deepEqual(evs.filter((e) => e.type === "toolStart").slice(0, 2).map((e) => e.tool), ["mind_todos", "mind_calendar"]);
});

test("a refused write turns the briefing rule off: the answer cannot claim it did the write (review finding 1)", async () => {
  const { s, kernel } = setup(["first_run"]);
  const seen: boolean[] = [];
  kernel.hooks.preAnswer = (st) => { seen.push(st.briefing === true); return []; };
  await turn(s, "Mark the Gusto to-do done.", ["first_run"]);
  assert.deepEqual(seen, [false], "the final draft is checked with the full receipt gate");
  const b = setup(["first_run"]);
  b.provider.stream = (async function* (this: any, req: any) { this.requests.push(req); yield { type: "text", delta: "Your week: three things." }; yield { type: "done", usage: { promptTokens: 1, completionTokens: 1, costUsd: 0 }, finishReason: "stop" }; }).bind(b.provider) as any;
  const seen2: boolean[] = [];
  b.kernel.hooks.preAnswer = (st) => { seen2.push(st.briefing === true); return []; };
  await turn(b.s, "first day", ["first_run"]);
  assert.deepEqual(seen2, [true], "a pure read briefing keeps it");
});

test("Stop during the first-run reads: every call in the message gets a result, so the next request is valid (review finding 2)", async () => {
  const { s, provider, todos } = setup(["first_run"]);
  const ac = new AbortController();
  const run = todos.run.bind(todos);
  todos.run = async (a, c) => { ac.abort(); return run(a, c); };
  for await (const ev of s.send("first day", { capabilities: ["first_run"], signal: ac.signal } as any)) { if ((ev as any).type === "done") break; }
  provider.stream = (async function* (this: any, req: any) { this.requests.push({ ...req, messages: req.messages.map((m: any) => ({ ...m })) }); yield { type: "text", delta: "ok" }; yield { type: "done", usage: { promptTokens: 1, completionTokens: 1, costUsd: 0 }, finishReason: "stop" }; }).bind(provider) as any;
  await turn(s, "again", []);
  const msgs = provider.requests.at(-1)!.messages as any[];
  const asked = msgs.filter((m) => m.role === "assistant" && m.toolCalls?.length).flatMap((m) => m.toolCalls.map((c: any) => c.id));
  assert.ok(asked.length >= 3, "the first-run calls are in the history");
  const answered = new Set(msgs.filter((m) => m.role === "tool").map((m) => m.toolCallId));
  for (const id of asked) assert.ok(answered.has(id), `tool call ${id} has a result`);
});

test("a deny rule of the user's: that source is never read early (review finding 3)", async () => {
  const perms = {
    evaluate: (f: any) => (f.tool === "mind_mail" ? { effect: "deny", rule: { scope: "read my mail" } } : { effect: "none" }),
    noteUse() {}, effectiveMode() { return undefined; }, needsPrompt() { return false; }, preferencesText() { return ""; },
  };
  const { s, mail, todos } = setup(["first_run"], { permissions: perms });
  await turn(s, "first day", ["first_run"]);
  await new Promise((r) => setTimeout(r, 400)); // an early read still in flight would land by now
  assert.equal(mail.calls.length, 0, "mail was not fetched");
  assert.equal(todos.calls.length, 1);
});
