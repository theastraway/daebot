import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { EventEmitter } from "node:events";
import { StudioStore } from "../../src/studio/store.ts";
import { PresenceBook, presenceOf, ONLINE_MS, AWAY_MS } from "../../src/gateway/presence.ts";
import { StudioBus, studioReasonFor } from "../../src/gateway/studio-bus.ts";
import { exchangePeople } from "../../src/sync/people.ts";
import { RunRegistry } from "../../src/gateway/runs.ts";

const store = (now: () => number) => new StudioStore({ dir: mkdtempSync(join(tmpdir(), "studio-sync-")), owner: "o", now });

test("people sync: later change wins per person, a removal is a tombstone that reaches the other side, lastAt is the latest seen", () => {
  let t = 100;
  const mac = store(() => t), web = store(() => t);
  mac.addPerson({ username: "maya", label: "Maya", role: "Design" });
  t = 110; web.addPerson({ username: "sam", label: "Sam" });
  // trade both ways
  assert.equal(web.mergePeople(mac.wirePeople()), true);
  assert.equal(mac.mergePeople(web.wirePeople()), true);
  assert.deepEqual(mac.people().map((p) => p.username).sort(), ["maya", "sam"]);
  assert.deepEqual(web.people().map((p) => p.username).sort(), ["maya", "sam"]);
  // an edit on the web is newer than the Mac's row
  t = 200; web.addPerson({ username: "maya", role: "Design lead" });
  mac.mergePeople(web.wirePeople());
  assert.equal(mac.people().find((p) => p.username === "maya")?.role, "Design lead");
  // removed on the Mac: the tombstone travels, the web drops her, re-merging the old row does not bring her back
  const before = web.wirePeople();
  t = 300; mac.removePerson("maya");
  web.mergePeople(mac.wirePeople());
  assert.deepEqual(web.people().map((p) => p.username), ["sam"]);
  web.mergePeople(before);
  assert.deepEqual(web.people().map((p) => p.username), ["sam"], "an older copy never resurrects a removed person");
  // added again later on the web: newer than the tombstone, so she is back everywhere
  t = 400; web.addPerson({ username: "maya", label: "Maya Ortiz" });
  mac.mergePeople(web.wirePeople());
  assert.equal(mac.people().find((p) => p.username === "maya")?.label, "Maya Ortiz");
  // a hand-off on either side: the latest lastAt wins without counting as an edit
  t = 500; mac.touchPerson("sam");
  web.mergePeople(mac.wirePeople());
  assert.equal(web.people().find((p) => p.username === "sam")?.lastAt, 500);
  // merging the same rows again changes nothing (idempotent), and junk rows are ignored
  assert.equal(web.mergePeople(web.wirePeople()), false);
  assert.equal(web.mergePeople([{ username: "a b", updatedAt: 9 }, null, { username: "x" }]), false);
  // the hosted exchange answers with every row it has
  const out = exchangePeople({ wire: () => web.wirePeople(), merge: (r) => web.mergePeople(r) }, { people: mac.wirePeople() });
  assert.equal(out.people.length, web.wirePeople().length);
});

test("presence: online after an active beat, away while a page is open but idle, offline with last seen after that; saved to disk", () => {
  let now = 1_000_000;
  const file = join(mkdtempSync(join(tmpdir(), "presence-")), "p.json");
  const book = new PresenceBook({ file, now: () => now });
  const changes: string[] = [];
  book.onChange = (id) => changes.push(id);
  assert.deepEqual(book.get("u1"), { state: "offline" });
  assert.equal(book.beat("u1", true).state, "online");
  now += ONLINE_MS + 1;
  assert.equal(book.get("u1").state, "away");
  book.sweep();
  assert.equal(book.beat("u1", false).state, "away", "an idle open page keeps them away, not online");
  now += AWAY_MS + 1;
  const off = book.get("u1");
  assert.equal(off.state, "offline");
  book.sweep();
  assert.ok(off.lastSeen && off.lastSeen < now);
  assert.deepEqual(changes, ["u1", "u1", "u1"], "offline→online, online→away (by the sweep) and away→offline (by the sweep) were announced");
  book.stop();
  const again = new PresenceBook({ file, now: () => now });
  assert.equal(again.get("u1").lastSeen, off.lastSeen, "last seen survives a restart");
  again.stop();
  assert.equal(presenceOf(undefined, 1).state, "offline");
});

test("studio bus: one coalesced frame per burst, only to that owner's streams; run events map to reasons", async () => {
  const bus = new StudioBus(20);
  const fakeRes = () => { const e = new EventEmitter() as EventEmitter & { chunks: string[]; write(s: string): boolean; end(): void }; e.chunks = []; e.write = (s: string) => { e.chunks.push(s); return true; }; e.end = () => {}; return e; };
  const a = fakeRes(), b = fakeRes();
  bus.attach("alice", a as never); bus.attach("bob", b as never);
  bus.notify("alice", "board"); bus.notify("alice", "permission"); bus.notify("nobody", "board");
  await new Promise((r) => setTimeout(r, 60));
  const frames = a.chunks.filter((c) => c.includes('"studio"'));
  assert.equal(frames.length, 1);
  assert.deepEqual(JSON.parse(frames[0].replace(/^data: /, "")).reasons.sort(), ["board", "permission"]);
  assert.equal(b.chunks.filter((c) => c.includes('"studio"')).length, 0, "bob saw nothing of alice's office");
  b.emit("close");
  assert.equal(bus.listeners("bob"), 0);
  bus.stop();
  assert.equal(studioReasonFor("permission"), "permission");
  assert.equal(studioReasonFor("toolEnd", "task_update"), "board");
  assert.equal(studioReasonFor("toolEnd", "read_file"), undefined);
  assert.equal(studioReasonFor("text"), undefined);
  // the run registry taps every event and the end of a run
  const runs = new RunRegistry();
  const seen: string[] = [];
  runs.onEvent = (sid, ev) => seen.push(`${sid}:${ev.type}`);
  const run = runs.start("s1", "hi");
  run.publish({ type: "permission" } as never);
  run.finish();
  assert.deepEqual(seen, ["s1:permission", "s1:done"]);
});
