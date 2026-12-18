// The repeat-send guard (mail/repeat-send.ts) and the sent-result wording. Replays the live incident of Dec 18 2026: "Send it for me", a steer
// "Can you make sure its formatted properly" while the card was up, then a second send_email to the same landlord that the user never asked for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession } from "../../src/loop.ts";
import { createKernel } from "../../src/kernel/index.ts";
import { PermissionService, factsOf } from "../../src/permissions/index.ts";
import { SENT_NOTE, asksForAnotherEmail, priorSends, repeatSendWarning, sendRecipients } from "../../src/mail/repeat-send.ts";
import { MailStatus, createSendEmailTool } from "../../src/mail/send-email.ts";
import { createMailTool } from "../../src/mind/apps-tools.ts";
import type { AgentEvent, AgentSession, CallRecord, MindClient } from "../../src/types.ts";
import { FakeProvider, FakeSync, baseCfg, call, fakeTool } from "../core/helpers.ts";

const TO = "zack@rakowgroup.com";
const first = (id = "s1") => call(id, "send_email", { action: "send", to: [TO], subject: "27 St Charles Plaze — counter-offer", body_text: "Hi Zack, our counter-offer is attached below." });
const second = (id = "s2") => call(id, "send_email", { action: "send", to: [TO], subject: "27 St Charles Plaze — counter-offer (resend)", body_text: "Hi Zack,\n\n1. Rent: ...\n2. Term: ..." });

function make(rounds: ConstructorParameters<typeof FakeProvider>[0]) {
  const perms = new PermissionService({ dir: mkdtempSync(join(tmpdir(), "repeat-send-")), owner: "u1" });
  const provider = new FakeProvider(rounds);
  const tool = fakeTool("send_email", "outward", "Sent from me@example.com (Gmail via MIND) to zack@rakowgroup.com.");
  const session = createAgentSession({
    id: "s1", surface: "web", provider, kernel: createKernel({ shadow: false, enabled: true }), tools: [tool], sync: new FakeSync(),
    cfg: baseCfg(), cwd: "/proj", systemPrompt: "SYS", bootContext: "BOOT", permissions: perms,
  });
  return { perms, provider, tool, session };
}

/** Runs a turn; each card is answered by `answer` (the user's click), which may also type a steer first. */
async function drive(session: AgentSession, perms: PermissionService, msg: string, answer: (ev: Extract<AgentEvent, { type: "permission" }>) => Parameters<PermissionService["decide"]>[1]) {
  const out: AgentEvent[] = [];
  for await (const ev of session.send(msg, { interactive: true })) {
    out.push(ev);
    if (ev.type === "permission") { const a = answer(ev); setImmediate(() => perms.decide(ev.id, a)); }
  }
  return out;
}
const cards = (ev: AgentEvent[]) => ev.filter((e): e is Extract<AgentEvent, { type: "permission" }> => e.type === "permission");

test("the incident: send, a formatting steer while the card is up, then a second send to the same person is refused with no second card", async () => {
  const { perms, provider, tool, session } = make([{ calls: [first()] }, { calls: [second()] }, { text: "That email already went to Zack. Want a second one?" }]);
  const ev = await drive(session, perms, "Send it for me", () => {
    session.steer!("Can you make sure its formatted properly");
    return { decision: "allow", remember: "once" };
  });
  assert.equal(tool.calls.length, 1, "only the approved first email went out");
  assert.equal(cards(ev).length, 1, "no second card for the refused resend");
  assert.ok(!cards(ev)[0].detail.some((d) => d.label === "Warning"), "the first send carries no warning");
  const gate = ev.find((e) => e.type === "gate" && e.verdict.gate === "repeat-send") as any;
  assert.ok(gate, "the repeat-send gate refused it");
  const toolMsg = provider.requests.at(-1)!.messages.filter((m) => m.role === "tool").at(-1)!.content;
  assert.match(toolMsg, /Already sent to zack@rakowgroup\.com at \d\d:\d\d UTC .*subject "27 St Charles Plaze — counter-offer"/);
  assert.match(toolMsg, /This sends a SECOND email/);
  assert.match(toolMsg, /do NOT send it again/);
  assert.match(toolMsg, /Tell the user what was sent/);
  assert.doesNotMatch(toolMsg, /Fix it and retry/, "never told to fix and retry a duplicate send");
  assert.match((ev.at(-1) as any).finalText, /Want a second one\?/);
});

test("the card for that second send (had it been allowed) opens with the plain-words warning", () => {
  const rec: CallRecord = { receiptId: "c1", call: first(), tool: "send_email", class: "outward", result: { ok: true, output: "Sent" }, at: Date.now() - 60_000 };
  const hits = priorSends([rec], sendRecipients("send_email", second().args)!);
  const w = repeatSendWarning(hits);
  assert.match(w, /^Already sent to zack@rakowgroup\.com at \d\d:\d\d UTC \(1 minute ago\) \(subject "27 St Charles Plaze — counter-offer"\)\. This sends a SECOND email\.$/);
  const perms = new PermissionService({ dir: mkdtempSync(join(tmpdir(), "repeat-card-")), owner: "u1" });
  const o = perms.open({ sessionId: "s1", facts: factsOf("send_email", "outward", second().args, "/"), args: second().args, warning: w });
  assert.deepEqual(o.event.detail[0], { label: "Warning", value: w }, "the warning is the top row");
  o.cancel();
});

test("\"resend it\" is a real ask: the second email gets a card that says it is the SECOND one, and goes out once approved", async () => {
  const { perms, tool, session } = make([{ calls: [first()] }, { text: "sent" }, { calls: [second()] }, { text: "sent again" }]);
  await drive(session, perms, "Send it for me", () => ({ decision: "allow", remember: "once" }));
  const ev = await drive(session, perms, "resend it", () => ({ decision: "allow", remember: "once" }));
  assert.equal(tool.calls.length, 2);
  const card = cards(ev)[0];
  assert.ok(card, "the resend still asks");
  assert.equal(card.detail[0].label, "Warning");
  assert.match(card.detail[0].value, /^Already sent to zack@rakowgroup\.com at .*This sends a SECOND email\.$/);
});

test("a steer that asks for another email counts; a later turn of \"did you send it?\" does not", async () => {
  const a = make([{ calls: [first()] }, { calls: [second()] }, { text: "done" }]);
  await drive(a.session, a.perms, "Send it for me", () => { a.session.steer!("please send it again with numbered points"); return { decision: "allow", remember: "once" }; });
  assert.equal(a.tool.calls.length, 2, "the steer asked for another one");
  const b = make([{ calls: [first()] }, { text: "sent" }, { calls: [second()] }, { text: "yes" }]);
  await drive(b.session, b.perms, "Send it for me", () => ({ decision: "allow", remember: "once" }));
  const ev = await drive(b.session, b.perms, "did you send it?", () => ({ decision: "allow", remember: "once" }));
  assert.equal(b.tool.calls.length, 1);
  assert.equal(cards(ev).length, 0);
});

test("asks for another email: explicit requests only", () => {
  for (const yes of ["resend it", "Re-send that please", "send it again", "send again", "send another one", "send a second email", "send a follow-up", "send him a follow up email", "one more email to Zack", "email him again"]) assert.ok(asksForAnotherEmail(yes), yes);
  for (const no of ["Can you make sure its formatted properly", "did you send it?", "Did it send again?", "make sure it's formatted", "Send it for me", "send it", "don't resend it", "no need to send it again", "is it formatted right?", "fix the formatting", ""]) assert.ok(!asksForAnotherEmail(no), no);
});

test("prior sends: only successful sends, only the last 24 hours, to/cc/bcc, any case; drafts and other people do not count", () => {
  const now = Date.now();
  const rec = (args: Record<string, unknown>, ok = true, ago = 60_000, tool = "send_email"): CallRecord => ({ receiptId: "c", call: call("x", tool, args), tool, class: "outward", result: { ok, output: "" }, at: now - ago });
  const calls = [
    rec({ action: "send", to: ["Zack <ZACK@rakowgroup.com>"], subject: "A" }),
    rec({ action: "send", to: ["fail@x.io"], subject: "B" }, false),
    rec({ action: "send", to: ["old@x.io"], subject: "C" }, true, 25 * 3600_000),
    rec({ action: "draft", to: ["draft@x.io"], subject: "D" }),
    rec({ action: "send", to: ["a@x.io"], bcc: ["b@x.io"], subject: "E" }, true, 60_000, "mind_mail"),
  ];
  assert.deepEqual(priorSends(calls, ["zack@rakowgroup.com"], now).map((h) => h.subject), ["A"]);
  assert.equal(priorSends(calls, ["fail@x.io", "old@x.io", "draft@x.io", "new@x.io"], now).length, 0);
  assert.deepEqual(priorSends(calls, ["b@x.io"], now).map((h) => h.addr), ["b@x.io"], "mind_mail sends and bcc count too");
  assert.deepEqual(sendRecipients("send_email", { action: "send", to: "a@x.io; B@x.io", cc: ["c@x.io"] }), ["a@x.io", "b@x.io", "c@x.io"]);
  assert.equal(sendRecipients("send_email", { action: "draft", to: ["a@x.io"] }), undefined);
  assert.equal(sendRecipients("mind_mail", { action: "search", q: "zack" }), undefined);
});

// ---------------------------------------------------------------- B: what a successful send tells the model

function stub(answer: (args: Record<string, unknown>) => unknown): MindClient {
  return { context: async () => "", query: async () => "", remember: async () => "", call: async (_t, args) => JSON.stringify(answer(args)) };
}
const STATUS = { connected: true, active_provider: "google", send_options: ["provider", "bcc"], providers: { google: { connected: true, account: "owner@example.com", can_send: true } } };

test("send_email result: the sent ids when MIND returns them, and never call it unsent because search is empty", async () => {
  const c = stub((a) => (a.action === "status" ? STATUS : { sent: true, provider: "google", account: "owner@example.com", message_id: "m-123", thread_id: "t-9" }));
  const t = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c) });
  const r = await t.run({ action: "send", to: [TO], subject: "S", body_text: "Hello" }, { cwd: "/", sessionId: "s" });
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /Message id m-123, thread id t-9\./);
  assert.ok(r.output.endsWith(SENT_NOTE));
  assert.match(SENT_NOTE, /never tell the user it was not sent, and never offer to send it again/);
  const plain = stub((a) => (a.action === "status" ? STATUS : { sent: true, provider: "google", account: "owner@example.com" }));
  const r2 = await createSendEmailTool({ mind: () => plain, status: new MailStatus(() => plain) }).run({ action: "send", to: [TO], subject: "S", body_text: "Hello" }, { cwd: "/", sessionId: "s" });
  assert.doesNotMatch(r2.output, /Message id/, "no ids invented when MIND returns none");
  assert.ok(r2.output.endsWith(SENT_NOTE));
});

test("mind_mail send result carries the id, thread and the same note", async () => {
  const c = stub(() => ({ id: "m-1", thread_id: "t-1" }));
  const t = createMailTool({ clientFor: () => c });
  const r = await t.run({ action: "send", to: [TO], subject: "S", body_text: "Hello" }, { cwd: "/", sessionId: "s" });
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /\(id m-1, thread t-1\)/);
  assert.ok(r.output.endsWith(SENT_NOTE));
});
