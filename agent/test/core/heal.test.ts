import { test } from "node:test";
import assert from "node:assert/strict";
import { dropFakes, graftTurns, healState, REMOVED_REPLY } from "../../src/heal.ts";
import { mergeRecords } from "../../src/sync/merge.ts";
import { repairMessages } from "../../src/persist.ts";
import type { HistoryEvent, Message, SessionState } from "../../src/types.ts";
import type { StoredSession } from "../../src/persist.ts";

const ev = (x: unknown): HistoryEvent => x as HistoryEvent;
const user = (text: string) => ev({ type: "user", text });
const text = (delta: string) => ev({ type: "text", delta });
const call = (id: string, tool: string, preview: string, ok = true) => [ev({ type: "toolStart", receiptId: id, tool, args: { a: 1 } }), ev({ type: "toolEnd", receiptId: id, tool, ok, preview })];
const H: HistoryEvent[] = [
  user("find the contact"), ...call("c1", "mind_contacts", "Sam, no email"), text("No email on file."),
  user("save the email as a draft"), text("Saving it now."), ...call("c2", "send_email", "Saved a draft, draft id r-77"), text("It is a draft.\nSURFACE✓ #c2 saved"),
  user("add one line to it"), text("The draft is updated.\nSURFACE✓ #c9 saved"),
  user("nothing changed"),
];
const U = (content: string): Message => ({ role: "user", content }), A = (content: string): Message => ({ role: "assistant", content });
const st = (messages: Message[], receiptCounter: number, totalCostUsd: number): SessionState => ({ messages, receiptCounter, totalCostUsd, userMessageIndex: 1 });

test("heal: a turn the context lost comes back with its tool result, in order, and a cut answer is completed", () => {
  const stale = [U("find the contact"), { role: "assistant", content: "", toolCalls: [{ id: "x", name: "mind_contacts", args: {} }] }, { role: "tool", toolCallId: "x", name: "mind_contacts", content: "[#c1 mind_contacts] Sam" }, U("add one line to it"), A("The draft is updated.\nSURFACE✓ #c9 saved"), U("nothing changed")] as Message[];
  const h = healState(st(stale, 1, 0.1), H);
  assert.deepEqual(h.messages.filter((m) => m.role === "user").map((m) => m.content), ["find the contact", "save the email as a draft", "add one line to it", "nothing changed"]);
  assert.ok(h.messages.some((m) => m.role === "tool" && m.content.includes("draft id r-77")), "the real draft id is back");
  assert.ok(h.messages.some((m) => m.content === "No email on file."), "the answer cut off mid-turn is back");
  assert.ok(h.messages.some((m) => m.content === "Saving it now."), "narration followed by the work stays");
  assert.ok(!h.messages.some((m) => m.content.includes("#c9")) && h.messages.some((m) => m.content === REMOVED_REPLY), "the invented receipt is gone");
  assert.equal(h.receiptCounter, 2);
  assert.deepEqual(repairMessages(h.messages), h.messages, "every call has its result");
});
test("heal: a whole context is left alone, and healing twice changes nothing", () => {
  const good = [U("hi"), A("Hello."), U("what is 2+2"), A("4")];
  const hist = [user("hi"), text("Hello."), user("what is 2+2"), text("4")];
  assert.deepEqual(graftTurns(good, hist), { messages: good, added: 0 });
  assert.deepEqual(dropFakes(good), { messages: good, removed: 0 });
  const once = healState(st([U("find the contact")], 0, 0), H);
  assert.deepEqual(healState(once, H).messages, once.messages);
});
test("heal: a compacted context keeps its summary and never pulls old turns back in", () => {
  const sum: Message = { role: "system", content: "[context summary: earlier turns were compacted to save context]\n SURFACE✓ #c2 saved" };
  const g = graftTurns([sum, U("add one line to it"), A("ok"), U("nothing changed")], H);
  assert.equal(g.added, 0);
  assert.equal(g.messages[0], sum);
});
test("sync: a later save with an older context never replaces the context that got further", () => {
  const rec = (updatedAt: number, state: SessionState): StoredSession => ({ v: 1, id: "s", surface: "web", title: "t", tier: "admin", owner: "o", createdAt: 1, updatedAt, state, violations: [], history: H }) as unknown as StoredSession;
  const ahead = st([U("a"), A("b")], 2, 0.5), stale = st([U("a")], 1, 0.2);
  assert.equal(mergeRecords(rec(10, ahead), rec(20, stale)).state.receiptCounter, 2);
  assert.equal(mergeRecords(rec(20, stale), rec(10, ahead)).state.receiptCounter, 2);
});
