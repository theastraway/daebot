import { test } from "node:test";
import assert from "node:assert/strict";
import { shapeMyMind, MYMIND_MAX } from "../../src/studio/mymind.ts";
import { tenantStats, type OwnedTenant } from "../../src/auth/tenants.ts";

const NOW = 1_800_000_000_000;

test("tenantStats passes through only what MIND reports", () => {
  assert.deepEqual(tenantStats({}), {});
  assert.deepEqual(tenantStats({ stats: { documents: 1234.7 } }), { documents: 1234 });
  assert.deepEqual(tenantStats({ stats: { documents: -1 } }), {});
  assert.deepEqual(tenantStats({ stats: { documents: "12" } }), { documents: 12 }, "a count sent as a string (a SQL bigint)");
  assert.deepEqual(tenantStats({ stats: { documents: "" } }), {});
  assert.deepEqual(tenantStats({ stats: { documents: null } }), {});
  assert.deepEqual(tenantStats({ stats: { last_document_at: 1_700_000_000 } }), { lastAt: 1_700_000_000_000 }, "seconds become ms");
  assert.deepEqual(tenantStats({ stats: { last_document_at: 1_700_000_000_123 } }), { lastAt: 1_700_000_000_123 });
  assert.deepEqual(tenantStats({ stats: { last_document_at: "2026-12-01T00:00:00Z" } }), { lastAt: Date.parse("2026-12-01T00:00:00Z") });
  assert.deepEqual(tenantStats({ stats: { last_document_at: "nope" } }), {});
  assert.deepEqual(tenantStats({ avatar_url: "https://x.test/a.png" }), { avatar: "https://x.test/a.png" });
  assert.deepEqual(tenantStats({ avatar_url: "javascript:alert(1)" }), {});
  assert.deepEqual(tenantStats({ avatar_url: "http://x.test/a.png" }), {});
});

const owned: OwnedTenant[] = [
  { username: "anthony", label: "Anthony Conti", self: true, documents: 100, lastAt: NOW - 1000 },
  { username: "old", label: "Old Co", self: false, documents: 5, lastAt: NOW - 9_000_000 },
  { username: "fresh", label: "Fresh Co", self: false, lastAt: NOW - 1000 },
  { username: "nostat", label: "nostat", self: false },
  { username: "FRESH", label: "Dup", self: false },
];

test("shapeMyMind: me from the self row, tenants de-duplicated and sorted, stats optional", () => {
  const v = shapeMyMind({ self: { username: "anthony" }, owned, hosted: true, now: NOW });
  assert.deepEqual(v.me, { username: "anthony", label: "Anthony Conti", documents: 100, lastAt: NOW - 1000, active: true });
  assert.deepEqual(v.tenants.map((t) => t.username), ["fresh", "old", "nostat"]);
  assert.ok(!("documents" in v.tenants[0]), "no count is no count, never 0");
  assert.ok(!("documents" in v.tenants[2]) && !("lastAt" in v.tenants[2]));
  assert.ok(v.tenants.every((t) => !t.active));
  assert.equal(v.hosted, true);
  assert.equal(v.at, NOW);
});

test("shapeMyMind: a switched-in tenant is active and listed first", () => {
  const v = shapeMyMind({ self: { username: "anthony" }, owned, current: "Nostat", hosted: true, now: NOW });
  assert.equal(v.tenants[0].username, "nostat");
  assert.equal(v.tenants[0].active, true);
  assert.equal(v.me.active, false);
});

test("shapeMyMind: local or desktop (no directory) gives just me", () => {
  const v = shapeMyMind({ self: { username: "you", label: "Your MIND" }, owned: [], hosted: false, now: NOW });
  assert.deepEqual(v, { me: { username: "you", label: "Your MIND", active: true }, tenants: [], hosted: false, at: NOW });
});

test("shapeMyMind: finds the self row by username when MIND does not flag it, and caps the list", () => {
  const many: OwnedTenant[] = [{ username: "me", label: "me", self: false }, ...Array.from({ length: MYMIND_MAX + 20 }, (_, i) => ({ username: `t${i}`, label: `T ${i}`, self: false }))];
  const v = shapeMyMind({ self: { username: "me", label: "Me Myself" }, owned: many, hosted: true, now: NOW });
  assert.equal(v.me.label, "Me Myself");
  assert.equal(v.tenants.length, MYMIND_MAX);
  assert.ok(!v.tenants.some((t) => t.username === "me"));
});
