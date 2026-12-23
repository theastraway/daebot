import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain browser module
import { createDrivers, modelRefused } from "../../web/sync.js";

const src = readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
const between = (a: string, b: string) => { const i = src.indexOf(a); assert.ok(i >= 0, a); return src.slice(i, src.indexOf(b, i)); };

test("one reader per chat: the newest claim draws, the older one goes quiet and cannot clear busy", () => {
  const d = createDrivers(), a = {}, b = {};
  d.claim("s1", a);
  assert.equal(d.owns("s1", a), true);
  d.claim("s1", b);
  assert.equal(d.owns("s1", a), false, "two readers never draw the same turn");
  assert.equal(d.release("s1", a), false, "the older reader's cleanup leaves the newer turn alone");
  assert.equal(d.owns("s1", b), true);
  assert.equal(d.release("s1", b), true);
  assert.equal(d.owns("s1", b), false);
});

test("both readers check ownership before they draw", () => {
  assert.match(between("async function attachRun", "// A message the person typed"), /if \(!drivers\.owns\(id, ctx\)\) return;/);
  assert.match(between("async function sendMessage", "function markInflight"), /if \(!drivers\.owns\(id, ctx\)\) return;/);
});

test("a chat opened in place of a dropped empty one is marked busy and keeps the chosen model (Dec 23 2026: every answer twice, Grok became V4 Flash)", () => {
  const swap = between('.error === "no such session") {', "id = fresh.sessionId;");
  assert.match(swap, /openNewChat\(\)/);
  assert.match(swap, /state\.busy\.delete\(old\); state\.busy\.add\(fresh\.sessionId\)/);
  assert.match(swap, /drivers\.claim\(fresh\.sessionId, ctx\)/);
  assert.match(between("async function openNewChat", "let opening"), /\{ \.\.\.body, model: dm \}/);
  assert.equal(src.match(/title: "New session"/g)?.length, 1, "new chats are opened in one place only");
});

test("only the server refusing the model starts a chat on the default; a network or server fault does not", () => {
  for (const s of [400, 402, 403]) assert.equal(modelRefused(s), true);
  for (const s of [0, 404, 409, 429, 500, 502, 503]) assert.equal(modelRefused(s), false);
});
