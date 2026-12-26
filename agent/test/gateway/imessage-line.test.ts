import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { changeImessageLine, fetchImessageLine, imessageCheckoutStatus, startImessageCheckout } from "../../src/gateway/usage.ts";
// @ts-expect-error plain browser module
import { lineState, phoneError, phoneLabel } from "../../web/imessage.js";

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../web/${p}`, import.meta.url)), "utf8");

test("a MIND without this feature reads as not available, and odd answers never become a checkout", async () => {
  const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  await assert.rejects(fetchImessageLine("http://x", "k", reply(404, {})), /not available yet/);
  await assert.rejects(startImessageCheckout("http://x", "k", "+1", reply(200, { status: "weird" })), /could not start/);
  await assert.rejects(startImessageCheckout("http://x", "k", "+1", reply(503, { detail: { message: "We're out of new numbers right now." } })), /out of new numbers/);
  await assert.rejects(imessageCheckoutStatus("http://x", "k", "../etc", reply(200, {})), /bad session id/);
  await assert.rejects(changeImessageLine("http://x", "k", { keep: false }, reply(404, {})), /don't have an iMessage line/);
});

test("web helpers: number label, state and the phone check", () => {
  assert.equal(phoneLabel("+19145550123"), "+1 (914) 555-0123");
  assert.equal(phoneLabel("+447700900123"), "+447700900123");
  assert.equal(lineState(null), "off");
  assert.equal(lineState({ available: false, line: null }), "off");
  assert.equal(lineState({ available: true, line: null }), "offer");
  assert.equal(lineState({ available: false, line: { status: "live" } }), "live", "a paying customer keeps the page even when sales are off");
  assert.equal(lineState({ available: true, line: { status: "setting_up" } }), "setup");
  assert.equal(lineState({ available: true, line: { status: "needs_attention" } }), "attention");
  for (const ok of ["(914) 555-0123", "19145550123", "+44 7700 900123"]) assert.equal(phoneError(ok), "");
  for (const bad of ["", "555-0123", "29145550123", "+123"]) assert.notEqual(phoneError(bad), "");
});

test("wiring: the menu item starts hidden and is never shown in the iOS app", () => {
  assert.match(read("index.html"), /id="am-imessage"[^>]* hidden>/);
  assert.match(read("app.js"), /initImessage\(\{/);
  assert.match(read("imessage.js"), /if \(!item \|\| !upgradeAllowed\(\)\) return;/);
});
