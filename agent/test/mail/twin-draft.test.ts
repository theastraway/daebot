import { test } from "node:test";
import assert from "node:assert/strict";
import { twinDraft } from "../../src/mail/twin-draft.ts";
const box = async () => JSON.stringify({ drafts: [{ draft_id: "r7", to: ["Sam <sam@example.com>"], subject: "January  invoice" }] });
test("a second draft to the same person with the same subject is refused and points at the one that exists", async () => {
  const m = await twinDraft(box, ["SAM@example.com"], "january invoice");
  assert.match(m!, /^NOT SAVED/); assert.match(m!, /r7/); assert.match(m!, /edit_draft/); assert.match(m!, /another: true/);
});
test("another person, another subject, or a failed check never stops a save", async () => {
  assert.equal(await twinDraft(box, ["kim@example.com"], "January invoice"), undefined);
  assert.equal(await twinDraft(box, ["sam@example.com"], "February invoice"), undefined);
  assert.equal(await twinDraft(async () => { throw new Error("offline"); }, ["sam@example.com"], "January invoice"), undefined);
  assert.equal(await twinDraft(async () => undefined, ["sam@example.com"], "January invoice"), undefined);
});
