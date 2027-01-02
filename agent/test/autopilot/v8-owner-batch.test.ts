import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BatchStore, answerOf, decisionNote, reasonOf, batchConfig, batchTick, buildBatch, companyLabel, localClock } from "../../src/autopilot/batch.ts";
import type { BatchDeps, CompanyDecisions } from "../../src/autopilot/batch.ts";
import type { DigestEntry } from "../../src/autopilot/decisions.ts";

const PID = "ab079b89-2567-4ab6-96e7-85c9d716a0a0";
const entry = (id: string, title: string, score: number, theme: DigestEntry["theme"] = "kpi"): DigestEntry =>
  ({ id, title, theme, items: 1, recommend: { pick: "decide", why: "today's KPI priority" }, ageHours: 5, score });
// Every entry carries a real recipient and draft unless a test gives its own (the Dec 12 quality gate holds back asks without them).
const GOOD = { to: "Dana Rivera", draft: "Approve the new homepage headline: Calculate your edge in ten seconds, free, no sign-up needed." };
const co = (owner: string, company: string, entries: DigestEntry[], extra: Partial<CompanyDecisions> = {}): CompanyDecisions =>
  ({ owner, company, entries, children: {}, setup: [], ...extra, drafts: { ...Object.fromEntries(entries.map((e) => [e.id, GOOD])), ...(extra.drafts ?? {}) } });

test("batchConfig: parses inboxes, drops malformed ones, never throws", () => {
  assert.deepEqual(batchConfig(undefined), {});
  assert.deepEqual(batchConfig("not json"), {});
  assert.deepEqual(batchConfig("[1]"), {});
  const c = batchConfig(JSON.stringify({
    anthonyjconti: { groups: ["anthony-conti", "dana-rivera", "BAD GROUP"], projectId: PID, hour: 9, max: 30 },
    nogroups: { groups: [], projectId: PID },
    noproject: { groups: ["x"] },
    "bad name!": { groups: ["x"], projectId: PID },
  }));
  assert.deepEqual(Object.keys(c), ["anthonyjconti"]);
  assert.deepEqual(c.anthonyjconti, { groups: ["anthony-conti", "dana-rivera"], projectId: PID, hour: 9, max: 30 });
  assert.equal(batchConfig(JSON.stringify({ a: { groups: ["g"], projectId: PID, hour: 99, max: 0 } })).a!.hour, 9);
});

test("companyLabel reads MIND usernames", () => {
  assert.equal(companyLabel("ZetaAI"), "Zeta AI");
  assert.equal(companyLabel("PineAndOak"), "Pine & Oak");
  assert.equal(companyLabel("ElmAndAsh"), "Elm & Ash");
  assert.equal(companyLabel("QRS"), "QRS");
});

test("localClock: the New York day and hour", () => {
  const t = Date.UTC(2026, 11, 12, 14, 30); // 09:30 EST
  assert.deepEqual({ ...localClock(t, "America/New_York"), label: undefined }, { day: "2026-12-12", hour: 9, label: undefined });
  assert.equal(localClock(Date.UTC(2026, 11, 12, 3, 0), "America/New_York").day, "2026-12-11");
});

test("buildBatch: grouped by company, deduplicated across companies, capped, drafts shown", () => {
  const b = buildBatch([
    co("u_kobe", "ZetaAI", [entry("k1aaaaaa-0000", "KPI priority: Approve early access CTA text", 11), entry("k2aaaaaa-0000", "Connect analytics for the site", 3, "single")],
      { drafts: { "k1aaaaaa-0000": { to: "gokobe.ai homepage", draft: "Get your first 2-week viral plan free. Join the early access list today." } } }),
    co("u_wick", "ElmAndAsh", [entry("w1aaaaaa-0000", "Connect analytics for the site", 4, "single"), entry("w2aaaaaa-0000", "KPI priority: Review homepage subheading", 10.5)]),
    co("u_ysf", "QRS", [entry("y1aaaaaa-0000", "Confirm the Zeffy evergreen URL", 2, "single")]),
  ], { max: 3, label: "Sat, Dec 12" });
  assert.equal(b.decisions.length, 3);
  assert.equal(b.dropped, 1); // QRS's lowest-ranked one waits
  // The shared "Connect analytics" ask is ONE decision covering both companies.
  const shared = b.decisions.find((x) => /Connect analytics/.test(x.title))!;
  assert.deepEqual(shared.members.map((m) => m.todoId).sort(), ["k2aaaaaa-0000", "w1aaaaaa-0000"]);
  assert.match(shared.body, /\+ (Zeta AI|Elm & Ash)\]/);
  // Grouped: Zeta AI's decisions are adjacent (Zeta AI leads with the top score).
  assert.deepEqual(b.decisions.map((x) => x.company), ["ZetaAI", "ElmAndAsh", "ElmAndAsh"]);
  const kobe = b.decisions.find((x) => x.members[0]!.todoId === "k1aaaaaa-0000")!;
  assert.match(kobe.body, /^\*\*\[Zeta AI\] KPI priority: Approve early access CTA text\*\*/);
  assert.match(kobe.body, /To: gokobe\.ai homepage/);
  assert.match(kobe.body, /Draft: Get your first 2-week viral plan free\./);
  assert.match(kobe.body, /nothing is sent, posted, bought or signed/);
  assert.match(b.title, /^Autopilot approvals - Sat, Dec 12 - 3 decisions across 2 companies$/);
  assert.match(b.description, /lower-ranked decision/);
});

test("buildBatch: packets list their steps; a packet only merges with a packet of the same size", () => {
  const kids = (n: number) => Array.from({ length: n }, (_, i) => ({ action: `Post ${i + 1} to X`, to: "X @gokobeai" }));
  const b = buildBatch([
    co("u_a", "ZetaAI", [entry("p1aaaaaa-0000", "Outward actions - 8 items", 6, "outward")], { children: { "p1aaaaaa-0000": kids(8) } }),
    co("u_b", "PineAndOak", [entry("p2aaaaaa-0000", "Outward actions - 8 items", 6, "outward")], { children: { "p2aaaaaa-0000": kids(3) } }),
  ], { max: 10, label: "x" });
  assert.equal(b.decisions.length, 2);
  assert.match(b.decisions[0]!.body, /8 steps:\n1\. Post 1 to X \(to: X @gokobeai\)/);
  // Dec 12 2026: a one-action packet (at most PACKET_MAX steps) lists every step, so the owner sees all of what one tap approves
  assert.match(b.decisions[0]!.body, /\n8\. Post 8 to X \(to: X @gokobeai\)/);
  assert.doesNotMatch(b.decisions[0]!.body, /more/);
});

test("answerOf: resolution, choice or a reply; unanswered stays undefined", () => {
  const c = { id: "c1", kind: "decision", resolved: false };
  assert.equal(answerOf(c, []), undefined);
  assert.equal(answerOf({ ...c, resolved: true, resolution: "Approve" }, []), "approved");
  assert.equal(answerOf({ ...c, resolved: true, choice: "Reject" }, []), "rejected");
  assert.equal(answerOf(c, [{ id: "r", reply_to: "c1", body: "approve - go" }]), "approved");
  assert.equal(answerOf({ ...c, resolved: true, resolution: "maybe later" }, []), undefined);
});

/** A fake MIND per owner: to-dos, comments and thread, enough for the batch. */
function fakeMind(decideFails = false) {
  const todos = new Map<string, Record<string, unknown>>();
  const comments: Record<string, unknown>[] = [];
  const calls: { owner: string; tool: string; args: Record<string, unknown> }[] = [];
  let n = 0;
  const mind = (owner: string) => async (tool: string, args: Record<string, unknown>) => {
    calls.push({ owner, tool, args });
    if (tool !== "todos") throw new Error("unexpected tool " + tool);
    if (args.action === "create") { const id = `t${++n}-0000-0000`; todos.set(id, { ...args, todo_id: id, status: "open", owner }); return { todo_id: id }; }
    if (args.action === "decide") { const id = `c${++n}-0000-0000`; comments.push({ id, comment_id: id, todo_id: args.todo_id, kind: "decision", body: args.body, options: args.options, resolved: false }); if (decideFails) return undefined; return { id, comment_id: id, task_id: args.todo_id, todo_id: args.todo_id, kind: "decision", needs_reply: true }; } // the real MIND shape
    if (args.action === "thread") return { comments: comments.filter((c) => c.todo_id === args.todo_id) };
    if (args.action === "complete") { const t = todos.get(String(args.todo_id)); if (t) t.status = "done"; return { ok: true }; }
    throw new Error("unexpected action " + String(args.action));
  };
  return { todos, comments, calls, mind };
}

test("batchTick: writes one batch a day at the hour, applies answers once, supersedes yesterday's", async () => {
  const dir = mkdtempSync(join(tmpdir(), "batch-"));
  const f = fakeMind();
  let t = Date.UTC(2026, 11, 12, 13, 0); // 08:00 ET: before the hour
  const recorded: string[] = [];
  const notes: string[] = [];
  const open = new Map([["k1aaaaaa-0000", true], ["w1aaaaaa-0000", true], ["w2aaaaaa-0000", true]]);
  const deps: BatchDeps = {
    config: batchConfig(JSON.stringify({ anthonyjconti: { groups: ["dana-rivera"], projectId: PID, hour: 9 } })),
    store: new BatchStore(dir), tz: "America/New_York", now: () => t,
    ownerOf: (u) => `u_${u}`, canCall: (o) => o === "u_anthonyjconti",
    companies: () => [
      { owner: "u_kobe", company: "ZetaAI", group: "dana-rivera" },
      { owner: "u_wick", company: "ElmAndAsh", group: "dana-rivera" },
      { owner: "u_astra", company: "AstraHQ", group: "anthony-conti" }, // not in the inbox's groups: never read
    ],
    decisions: async (owner, company) => {
      assert.notEqual(company, "AstraHQ");
      const es = owner === "u_kobe" ? [entry("k1aaaaaa-0000", "Connect analytics for the site", 4, "single")]
        : [entry("w1aaaaaa-0000", "Connect analytics for the site", 4, "single"), entry("w2aaaaaa-0000", "KPI priority: Review homepage subheading", 10)];
      return co(owner, company, es.filter((e) => open.get(e.id)));
    },
    mind: f.mind,
    record: async (owner, todoId, decision, note) => { recorded.push(`${owner}:${todoId}:${decision}`); notes.push(note); const was = open.get(todoId); open.set(todoId, false); return !!was; },
  };

  assert.deepEqual((await batchTick(deps)).map((r) => r.created), [undefined]); // 08:00: too early
  assert.equal(f.todos.size, 0);

  t = Date.UTC(2026, 11, 12, 14, 5); // 09:05 ET
  const r1 = await batchTick(deps);
  assert.ok(r1[0]!.created);
  assert.equal(f.todos.size, 1);
  const batch = f.todos.get(r1[0]!.created!)!;
  assert.equal(batch.owner, "u_anthonyjconti"); // written with the inbox's own key
  assert.equal(batch.project_id, PID);
  assert.match(String(batch.title), /2 decisions across 2 companies/); // the shared ask is one decision
  assert.equal((batch.spec as Record<string, unknown>).owner, "Daebot autopilot owner batch - do not dispatch");
  assert.equal(f.comments.length, 2);
  assert.deepEqual(f.comments.map((c) => c.options), [["Approve", "Reject"], ["Approve", "Reject"]]);

  // Same day again: no second batch.
  await batchTick(deps);
  assert.equal(f.todos.size, 1);

  // Anthony approves the shared analytics decision: recorded on BOTH company approvals, once.
  const shared = f.comments.find((c) => /Connect analytics/.test(String(c.body)))!;
  shared.resolved = true; shared.resolution = "Approve";
  t += 5 * 60_000;
  const r2 = await batchTick(deps);
  assert.equal(r2[0]!.applied, 1);
  assert.deepEqual(recorded.sort(), ["u_kobe:k1aaaaaa-0000:approved", "u_wick:w1aaaaaa-0000:approved"]);
  await batchTick(deps);
  assert.equal(recorded.length, 2); // applied once
  assert.equal(batch.status, "open"); // one decision still waits

  // Next day 09:00: yesterday's batch is completed (superseded), today's carries only what is still open.
  t = Date.UTC(2026, 11, 13, 14, 1);
  const r3 = await batchTick(deps);
  assert.equal(batch.status, "done");
  const today = f.todos.get(r3[0]!.created!)!;
  assert.match(String(today.title), /1 decision across 1 company/);

  // Rejecting the last one completes today's batch.
  const last = f.comments.at(-1)!;
  last.resolved = true; last.choice = "Reject"; last.resolution = "Reject: the subheading test needs launch first.";
  await batchTick(deps);
  assert.ok(recorded.includes("u_wick:w2aaaaaa-0000:rejected"));
  assert.match(notes.at(-1)!, /Owner's reason: the subheading test needs launch first\. Do not ask for this again/);
  assert.equal(notes[0], "From the owner batch of 2026-12-12 (anthonyjconti)."); // a bare "Approve" carries no reason
  assert.equal(today.status, "done");
});

test("batchTick: an inbox that never signed in here is reported, nothing is written", async () => {
  const f = fakeMind();
  const r = await batchTick({
    config: batchConfig(JSON.stringify({ someone: { groups: ["g"], projectId: PID } })),
    store: new BatchStore(mkdtempSync(join(tmpdir(), "batch-"))), tz: "UTC", now: () => Date.UTC(2026, 11, 12, 12),
    ownerOf: (u) => `u_${u}`, canCall: () => false, companies: () => [], decisions: async () => { throw new Error("not read"); },
    mind: f.mind, record: async () => false,
  });
  assert.match(r[0]!.error ?? "", /not signed in/);
  assert.equal(f.calls.length, 0);
});

test("batchTick: no open decisions writes nothing and marks the day done", async () => {
  const f = fakeMind();
  const store = new BatchStore(mkdtempSync(join(tmpdir(), "batch-")));
  const r = await batchTick({
    config: batchConfig(JSON.stringify({ a: { groups: ["g"], projectId: PID, hour: 0 } })),
    store, tz: "UTC", now: () => Date.UTC(2026, 11, 12, 12),
    ownerOf: (u) => `u_${u}`, canCall: () => true, companies: () => [{ owner: "u_c", company: "C", group: "g" }],
    decisions: async (o, c) => co(o, c, []), mind: f.mind, record: async () => false,
  });
  assert.equal(r[0]!.created, undefined);
  assert.equal(f.todos.size, 0);
  assert.equal(store.get("a")!.completed, true);
});

test("batchTick: a batch that lost its decision links is replaced once; a batch that cannot link any decision is closed, never rewritten", async () => {
  const store = new BatchStore(mkdtempSync(join(tmpdir(), "batch-")));
  // The v8.0 prod state: today's to-do written, 25 comments posted, no links recorded.
  store.set("a", { day: "2026-12-12", todoId: "old-todo-0000", decisions: {} });
  const f = fakeMind();
  const base = {
    config: batchConfig(JSON.stringify({ a: { groups: ["g"], projectId: PID, hour: 0 } })),
    store, tz: "UTC", now: () => Date.UTC(2026, 11, 12, 12),
    ownerOf: (u: string) => `u_${u}`, canCall: () => true, companies: () => [{ owner: "u_c", company: "C", group: "g" }],
    decisions: async (o: string, c: string) => co(o, c, [entry("c1aaaaaa-0000", "KPI priority: Approve CTA", 10)]), record: async () => true,
  };
  const r = await batchTick({ ...base, mind: f.mind });
  assert.ok(r[0]!.created);
  assert.ok(f.calls.some((c) => c.args.action === "complete" && c.args.todo_id === "old-todo-0000" && /lost its links/.test(String(c.args.notes))));
  assert.equal(Object.keys(store.get("a")!.decisions).length, 1);
  // Linked now: the next tick writes nothing new.
  await batchTick({ ...base, mind: f.mind });
  assert.equal(f.todos.size, 1);

  // Every decide fails: the batch is closed with an error, and later ticks do not write another one.
  const store2 = new BatchStore(mkdtempSync(join(tmpdir(), "batch-")));
  const g = fakeMind(true);
  const r2 = await batchTick({ ...base, store: store2, mind: g.mind });
  assert.match(r2[0]!.error ?? "", /no decision comment/);
  assert.equal(store2.get("a")!.completed, true);
  await batchTick({ ...base, store: store2, mind: g.mind });
  assert.equal(g.todos.size, 1);
});

test("MIND client: todos decide posts a decision comment with options (never retried)", async () => {
  const { routeFor } = await import("../../src/mind/routes.ts");
  const r = routeFor("todos", { action: "decide", todo_id: "b7ed3123-e5e7-4fd1-9deb-05f812ea1a5d", body: "[Zeta AI] Approve CTA", options: ["Approve", "Reject", 3, ""] });
  assert.equal(r.method, "POST");
  assert.match(r.path, /\/todos\/b7ed3123-e5e7-4fd1-9deb-05f812ea1a5d\/comments$/);
  assert.deepEqual(r.body, { kind: "decision", body: "[Zeta AI] Approve CTA", options: ["Approve", "Reject"] });
  assert.equal(r.noRetry, true);
  assert.throws(() => routeFor("todos", { action: "decide", todo_id: "b7ed3123-e5e7-4fd1-9deb-05f812ea1a5d" }));
});

test("reasonOf/decisionNote: the owner's why reaches the company board; a reject says not to re-ask (Jan 2 2027)", () => {
  const c = { id: "c1", kind: "decision", resolved: true, choice: "Reject", resolution: "Reject: Already done: no noindex on the site." };
  const reply = { id: "r1", reply_to: "c1", body: "Reject. Already done: no noindex on the site. (Decided as Anthony.)" };
  assert.equal(reasonOf(c, [reply]), "Already done: no noindex on the site. (Decided as Anthony.)");
  assert.equal(reasonOf(c, []), "Already done: no noindex on the site.");
  assert.equal(reasonOf({ id: "c2", resolved: true, choice: "Approve" }, []), "");
  assert.equal(reasonOf({ id: "c3", resolved: true, resolution: "Approve" }, []), "");
  assert.ok(reasonOf({ id: "c4", resolution: "Reject: " + "x".repeat(900) }, []).length <= 600);
  assert.equal(decisionNote("2027-01-02", "anthonyjconti", "approved", ""), "From the owner batch of 2027-01-02 (anthonyjconti).");
  assert.equal(decisionNote("2027-01-02", "anthonyjconti", "approved", "Stage it on a PR."), "From the owner batch of 2027-01-02 (anthonyjconti). Owner's reason: Stage it on a PR.");
  assert.match(decisionNote("2027-01-02", "anthonyjconti", "rejected", "Repeat of Jan 1."), /Owner's reason: Repeat of Jan 1\. Do not ask for this again unless the facts in this reason change\.$/);
});
