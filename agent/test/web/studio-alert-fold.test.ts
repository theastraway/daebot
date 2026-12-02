// The Studio's island cards fold: the floor's "waiting on you" card (the Manager office's included) and the phone office's island cards.
// A folded floor card opens again by itself when a new item arrives on that island; every fold is per viewer and per account.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// @ts-ignore the browser module is plain JS with no declaration file
import { needId, isFolded, setFolded, isleFolded, setIsleFolded } from "../../web/studio-alert-fold.js";

const WEB = join(import.meta.dirname, "../../web");
function memStore() { const m = new Map<string, string>(); return { getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => void m.set(k, v) }; }
const need = (o: Record<string, unknown>) => ({ kind: "question", sessionId: "s1", bot: "main", botName: "Dae", department: "manager-office", title: "t", at: 1, ...o });

test("the Manager office's waiting card folds, stays folded, and opens again when a new item arrives", () => {
  const s = memStore();
  const a = need({ taskId: "t1" }), b = need({ kind: "permission", sessionId: "s2", pendingId: "p9" });
  assert.equal(isFolded(s, "Dae's office", "manager-office", [a, b]), false, "open by default");
  setFolded(s, "Dae's office", "manager-office", [a, b], true);
  assert.equal(isFolded(s, "Dae's office", "manager-office", [a, b]), true);
  assert.equal(isFolded(s, "Dae's office", "manager-office", [a]), true, "an item answered: still folded");
  assert.equal(isFolded(s, "Dae's office", "manager-office", [a, b, need({ taskId: "t2" })]), false, "a new item opens it again");
  assert.equal(isFolded(s, "Other office", "manager-office", [a, b]), false, "per account");
  assert.equal(isFolded(s, "Dae's office", "engineering", [a, b]), false, "per island");
  setFolded(s, "Dae's office", "manager-office", [a, b], false);
  assert.equal(isFolded(s, "Dae's office", "manager-office", [a, b]), false);
  assert.notEqual(needId(a), needId(b));
});

test("no storage or broken storage never throws and leaves cards open", () => {
  assert.equal(isFolded(null, "o", "manager-office", [need({})]), false);
  const bad = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  setFolded(bad, "o", "manager-office", [need({})], true);
  assert.equal(isFolded(bad, "o", "manager-office", [need({})]), false);
  setIsleFolded(bad, "o", "manager-office", true);
  assert.equal(isleFolded(bad, "o", "manager-office"), false);
});

test("phone island cards fold per viewer, the Manager office too", () => {
  const s = memStore();
  setIsleFolded(s, "o", "manager-office", true);
  assert.equal(isleFolded(s, "o", "manager-office"), true);
  assert.equal(isleFolded(s, "o", "research"), false);
  setIsleFolded(s, "o", "manager-office", false);
  assert.equal(isleFolded(s, "o", "manager-office"), false);
});

test("the floor card and the phone card are wired to the fold", () => {
  const studio = readFileSync(join(WEB, "studio.js"), "utf8");
  assert.match(studio, /oc-alert-fold/);
  assert.match(studio, /fold\(isFolded\(safeStore\(\), v\.name, d\.slug, needs\), false\)/);
  const plus = readFileSync(join(WEB, "studio-plus.js"), "utf8");
  assert.match(plus, /sp-isle-fold/);
  assert.match(plus, /fold\(isleFolded\(store, owner, d\.slug\)\)/);
});
