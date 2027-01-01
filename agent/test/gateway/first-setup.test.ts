import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FirstSetup } from "../../src/gateway/first-setup.ts";

const alice = { id: "u_alice", username: "alice", tier: "staff" as const, owner: false };

function rig(answers: Record<string, [number, unknown]>, key: string | undefined = "mind_k", file = join(mkdtempSync(join(tmpdir(), "daebot-setup-")), "r.json")) {
  const calls: { url: string; method: string; key: string; body: any }[] = [], wiped: string[] = [];
  const fetchImpl = (async (url: string, init: any) => {
    const u = new URL(url);
    calls.push({ url: u.pathname + u.search, method: init.method, key: init.headers["X-API-Key"], body: init.body ? JSON.parse(init.body) : undefined });
    const [status, body] = answers[`${init.method} ${u.pathname}`] ?? [404, { detail: "no" }];
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  const s = new FirstSetup({ baseUrl: "https://mind.test/developer/v1", keyFor: () => key, wipe: async (o) => { wiped.push(o); }, file, fetchImpl });
  return { s, calls, wiped, file };
}

test("setup: asks MIND with the person's own key, for Daebot", async () => {
  const r = rig({ "GET /onboarding/setup": [200, { needed: true, interests: [] }], "POST /onboarding/setup": [200, { ok: true }] });
  assert.equal((await r.s.handle(alice, "GET", "/apps/setup", {})).body.needed, true);
  await r.s.handle(alice, "POST", "/apps/setup", { action: "complete", interests: ["Golf"], app: "mind" });
  assert.equal(r.calls[0].url, "/onboarding/setup?app=daebot");
  assert.equal(r.calls[0].key, "mind_k");
  assert.deepEqual(r.calls[1].body, { action: "complete", interests: ["Golf"], app: "daebot" });
});

test("no key: reads say no, writes ask to sign in; an unknown path is not found", async () => {
  const r = rig({}, "");
  assert.deepEqual((await r.s.handle(alice, "GET", "/apps/setup", {})).body, { needed: false, tester: false, items: [] });
  assert.equal((await r.s.handle(alice, "POST", "/apps/tester/reset", { confirm: "RESET" })).status, 403);
  assert.equal(r.calls.length, 0);
  assert.equal((await rig({}).s.handle(alice, "GET", "/apps/tester/other", {})).status, 404);
});

test("an ordinary account is never a tester and never wiped", async () => {
  const r = rig({ "GET /tester-account/me": [200, { tester: false, reset_at: "2027-01-01T00:00:00" }], "POST /tester-account/reset": [403, { detail: "This is only for official test accounts." }] });
  assert.deepEqual((await r.s.handle(alice, "GET", "/apps/tester", {})).body, { tester: false });
  const reset = await r.s.handle(alice, "POST", "/apps/tester/reset", { confirm: "RESET" });
  assert.deepEqual([reset.status, reset.body.error], [403, "This is only for official test accounts."]);
  assert.deepEqual(r.wiped, []);
});

test("a reset made in MIND empties Daebot once, also after a restart and with several tabs", async () => {
  const a: Record<string, [number, unknown]> = { "GET /tester-account/me": [200, { tester: true, username: "alice", hello: "Hi", reset_at: "2027-01-01T10:00:00" }] };
  const r = rig(a);
  const both = await Promise.all([r.s.handle(alice, "GET", "/apps/tester", {}), r.s.handle(alice, "GET", "/apps/tester", {})]);
  assert.deepEqual(both.map((x) => x.body.cleared), [true, true]);
  assert.deepEqual(r.wiped, ["u_alice"]);
  const again = rig(a, "mind_k", r.file);
  assert.equal((await again.s.handle(alice, "GET", "/apps/tester", {})).body.cleared, false);
  assert.deepEqual(again.wiped, []);
});

test("a reset made here wipes only after MIND said yes", async () => {
  const ok = rig({ "POST /tester-account/reset": [200, { ok: true, reset_at: "2027-01-02T00:00:00" }] });
  assert.equal((await ok.s.handle(alice, "POST", "/apps/tester/reset", { confirm: "RESET" })).status, 200);
  assert.deepEqual(ok.wiped, ["u_alice"]);
  const no = rig({ "POST /tester-account/reset": [500, {}] });
  assert.equal((await no.s.handle(alice, "POST", "/apps/tester/reset", { confirm: "RESET" })).status, 502);
  assert.deepEqual(no.wiped, []);
});

test("a new key after a reset replaces the dead sign-in, then empties Daebot once", async () => {
  const at = Date.parse("2027-01-01T10:00:00+00:00");
  const r = rig({ "GET /tester-account/me": [200, { tester: true, reset_at: "2027-01-01T10:00:00+00:00" }] });
  const order: string[] = [];
  assert.equal(await r.s.catchUp("u_alice", "mind_new", at - 5000, () => { order.push(`adopt, wiped ${r.wiped.length}`); }), true);
  assert.deepEqual([order, r.wiped, r.calls[0].key], [["adopt, wiped 0"], ["u_alice"], "mind_new"]);
  // Already emptied here (a reset made in Daebot), but the kept sign-in is still the dead one: replaced, not emptied again.
  assert.equal(await r.s.catchUp("u_alice", "mind_new2", at - 5000, () => { order.push("adopt again"); }), false);
  assert.deepEqual([order.length, r.wiped.length], [2, 1]);
  // Signed in after the reset: that sign-in is good and stays.
  assert.equal(await r.s.catchUp("u_alice", "mind_new3", at + 5000, () => { throw new Error("kept"); }), false);
  const plain = rig({ "GET /tester-account/me": [200, { tester: false }] });
  assert.equal(await plain.s.catchUp("u_bob", "k", 0, () => { throw new Error("never"); }), false);
});
