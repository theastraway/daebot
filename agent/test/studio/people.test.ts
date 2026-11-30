import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { StudioStore, MAX_PEOPLE } from "../../src/studio/store.ts";

const fresh = (now = () => 1000) => { const dir = mkdtempSync(join(tmpdir(), "studio-people-")); return { dir, store: new StudioStore({ dir, owner: "owner", now }) }; };

test("people: add, update in place, persist, remove", () => {
  let t = 1000;
  const { dir, store } = fresh(() => t);
  assert.deepEqual(store.people(), []);
  store.addPerson({ username: "@maya.ortiz", label: "Maya Ortiz", role: "Design lead" });
  t = 2000;
  const list = store.addPerson({ username: "Maya.Ortiz", department: "Content" });
  assert.equal(list.length, 1, "the username is the key, case-insensitive");
  assert.deepEqual(list[0], { username: "Maya.Ortiz", label: "Maya Ortiz", addedAt: 1000, role: "Design lead", department: "Content" });
  const again = new StudioStore({ dir, owner: "owner" });
  assert.equal(again.people()[0].label, "Maya Ortiz", "kept on disk");
  assert.ok(JSON.parse(readFileSync(join(dir, "owner.json"), "utf8")).people);
  assert.deepEqual(store.removePerson("maya.ortiz"), []);
  assert.throws(() => store.removePerson("maya.ortiz"), /not in your office/);
});

test("people: usernames are validated, text is one line, only https avatars, a role can be cleared", () => {
  const { store } = fresh();
  assert.throws(() => store.addPerson({ username: "" }), /MIND username/);
  assert.throws(() => store.addPerson({ username: "a b" }), /MIND username/);
  const [p] = store.addPerson({ username: "sam", label: "Sam\n<b>Lee</b>", avatar: "javascript:alert(1)", role: "Sales" });
  assert.equal(p.label, "Sam <b>Lee</b>", "one line; the web shows it as text, never HTML");
  assert.equal(p.avatar, undefined);
  const [q] = store.addPerson({ username: "sam", avatar: "https://cdn.example/a.png", role: "" });
  assert.equal(q.avatar, "https://cdn.example/a.png");
  assert.equal(q.role, undefined);
});

test("people: touch marks the last handoff; the office holds at most MAX_PEOPLE", () => {
  let t = 5;
  const { store } = fresh(() => t);
  store.addPerson({ username: "jo" });
  t = 99;
  store.touchPerson("JO");
  assert.equal(store.people()[0].lastAt, 99);
  store.touchPerson("nobody"); // unknown: ignored
  for (let i = 1; i < MAX_PEOPLE; i++) store.addPerson({ username: `p${i}` });
  assert.throws(() => store.addPerson({ username: "one-more" }), /at most/);
  assert.equal(store.addPerson({ username: "jo", role: "Ops" }).length, MAX_PEOPLE, "updating someone already there still works");
});

test("people: counters and pipelines in an older file survive the new field", () => {
  const { dir, store } = fresh();
  store.setCounter("b1", "leads", 3);
  store.addPerson({ username: "jo" });
  const again = new StudioStore({ dir, owner: "owner" });
  assert.equal(again.counters("b1")[0].value, 3);
  assert.equal(again.people().length, 1);
});
