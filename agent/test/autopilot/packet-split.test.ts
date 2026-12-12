// Dec 12 2026 (to-do 6ab1b430): one-tap packets only. The Dec 12 owner batch (24c92f1e) carried 8 theme packets out of 17 decisions,
// e.g. "Other decisions - 81 items + 94 from 3 other companies": 175 different steps behind one Approve. A packet now reaches the owner
// only when every step is ONE action on at most PACKET_MAX listed items; any other packet is split by the company's cycle:
//   (a) in-policy steps are decided by the CEO itself, with the reason; (b) repeats merge into one; (c) the rest are single decisions
//   that go through the owner batch gate and count against the 5-per-company cap; (d) the overflow stays on the board with the reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PACKET_MAX, actionKinds, actionSig, isMetaAsk, packetOk, packetText, splitPacket, triage } from "../../src/autopilot/decisions.ts";
import type { DigestEntry, PacketChild } from "../../src/autopilot/decisions.ts";
import { checkDecision, gate, PER_COMPANY_MAX } from "../../src/autopilot/gate.ts";
import { BOUNCE_MAX, BatchStore, REWORK_PER_COMPANY, batchConfig, batchTick, buildBatch } from "../../src/autopilot/batch.ts";
import type { Bounced, CompanyDecisions } from "../../src/autopilot/batch.ts";
import { SPLIT_MAX, runCycle } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";

const TODAY = "2026-12-12";
const kid = (id: string, action: string, to = "Dana Rivera", draft?: string): PacketChild => ({ id, action, to, ...(draft ? { draft } : {}), bot: "co-cmo" });
const tri = (k: PacketChild) => triage({ action: k.action, to: k.to, why: k.why, draft: k.draft }, { today: TODAY });

// ------------------------------------------------------------------------------------------------ the action signature
test("actionSig: the verb and its object; numbers, dates and wrappers do not make a different action", () => {
  assert.equal(actionSig("Post to LinkedIn - Dec 11, post 1 of 2"), "post linkedin");
  assert.equal(actionSig("Post to LinkedIn: tip 7"), "post linkedin");
  assert.equal(actionSig("approve + post P9 (Instagram carousel, 3 slides)"), "post instagram");
  assert.equal(actionSig("** Archive stale draft: Q3 plan"), "archive stale");
  assert.equal(actionSig("Approve: archive the stale draft for the Nov 2 webinar"), "archive stale");
  assert.notEqual(actionSig("Post to X"), actionSig("Post to LinkedIn"));
  assert.notEqual(actionSig("Send outreach to Bogleheads"), actionSig("Sign the Stripe merchant agreement"));
});

test("actionSig: owner-input asks have no shared action, so they never bundle (EarthMind Dec 12 'owner decides - 4 items')", () => {
  const ask = (s: string) => kid("x", s);
  // The four EarthMind steps that rode in one packet on Dec 12 after the split: four different answers.
  const inputs = [
    "Owner decides: provide the missing input for Review and approve Dec 9 morning brief: Confirmed contact for county officials",
    "Owner decides: provide the missing input for Domain Registration Verification: CEO confirmation on domain registration status",
    "Owner decides: provide the missing input for Domain Registration Verification: registrar selection",
    "Owner decides: provide the missing input for Apply narrowed prompts to 8 broken routines",
  ];
  for (const s of inputs) assert.equal(actionSig(s), "", s);
  assert.equal(packetOk(inputs.map(ask)), false);
  assert.equal(actionSig("Set deploy date for EarthMind v0.3"), "");
  assert.equal(packetOk([ask("Set deploy date for EarthMind v0.3"), ask("Set a deploy date and resolve blockers")]), false);
  assert.equal(actionSig("Confirm eye.m-i-n-d.ai as the canonical Day 0 launch URL"), "");
  assert.equal(actionSig("Which bank should hold the operating account?"), "");
  assert.equal(actionSig("Use Mercury for the operating account?"), "");
  // A wrapper that was the whole verb: the action is approving that thing, not "the".
  assert.equal(actionSig("Review and approve the weekly growth blockages summary for the owner"), "approve weekly");
  // Real one-tap actions are unchanged.
  assert.equal(actionSig("Owner decides: archive the stale draft for the Nov 2 webinar"), "archive stale");
  assert.equal(packetOk([ask("Post to LinkedIn: tip 7"), ask("Post to LinkedIn - Dec 11, post 1 of 2")]), true);
});

test("packetOk: one identical action on 2 to PACKET_MAX items, all listed; anything else is not one tap", () => {
  const archive = (n: number) => Array.from({ length: n }, (_, i) => kid(`a${i}`, `Archive stale draft ${i + 1}`));
  assert.equal(packetOk(archive(6)), true);
  assert.equal(packetOk(archive(PACKET_MAX)), true);
  assert.equal(packetOk(archive(PACKET_MAX + 1)), false, "too many to read in one tap");
  assert.equal(packetOk([kid("x", "Archive stale draft 1"), kid("y", "Sign the Stripe merchant agreement")]), false);
  assert.equal(actionKinds([kid("x", "Archive stale draft 1"), kid("y", "Sign the Stripe merchant agreement"), kid("z", "Archive stale draft 2")]), 2);
  assert.equal(packetOk([kid("x", "Archive stale draft 1")]), true, "one step is a single decision");
  // its title names the one action
  assert.match(packetText("Co", "other", archive(6)).title, /^Approval needed: Other decisions: archive stale - 6 items$/);
  assert.match(packetText("Co", "other", [kid("x", "Archive stale draft 1"), kid("y", "Sign the Stripe merchant agreement")]).title, /Other decisions - 2 items/);
});

// ------------------------------------------------------------------------------------------------ splitPacket (pure)
test("splitPacket (a): in-policy steps leave the packet for the CEO to decide; (c) a mixed packet reopens every owner step", () => {
  const kids = [
    kid("cal", "Approve the Dec 14-20 content calendar", "Owner"),                  // internal document: the CEO decides it
    kid("llc", "File Articles of Organization with NY DOS ($200 fee)", "NY DOS"),   // legal + money: owner
    kid("out", "Send outreach to Bogleheads via their contact form", "Bogleheads"), // outward: owner
  ];
  const sp = splitPacket(kids, tri);
  assert.equal(sp.split, true);
  assert.deepEqual(sp.keep, []);
  assert.deepEqual(sp.reopen.map((r) => [r.child.id, r.triage.kind]), [["cal", "ceo"], ["llc", "owner"], ["out", "owner"]]);
});

test("splitPacket (b): repeats inside a packet merge into the first of them", () => {
  const kids = [kid("p1", "Post tip 1 to LinkedIn"), kid("p1b", "Post tip 1 to LinkedIn"), kid("p2", "Post tip 2 to LinkedIn")];
  const sp = splitPacket(kids, tri);
  assert.deepEqual(sp.dupes.map((d) => [d.child.id, d.into.id]), [["p1b", "p1"]]);
  // what is left is one action on 2 items: a one-tap packet, kept as it is
  assert.equal(sp.split, false);
  assert.deepEqual(sp.keep.map((k) => k.id), ["p1", "p2"]);
  assert.deepEqual(sp.reopen, []);
});

test("splitPacket: a one-tap packet keeps its owner steps; a KPI step and an expired post still leave it", () => {
  const kids = [kid("p1", "Post tip 1 to LinkedIn"), kid("p2", "Post tip 2 to LinkedIn"), kid("p3", "Post tip 3 to LinkedIn"), kid("old", "Post to LinkedIn - Nov 29 recap")];
  const sp = splitPacket(kids, tri, (k) => k.id === "p3");
  assert.equal(sp.split, false);
  assert.deepEqual(sp.keep.map((k) => k.id), ["p1", "p2"]);
  assert.deepEqual(sp.reopen.map((r) => [r.child.id, r.triage.kind]), [["p3", "owner"], ["old", "expired"]]);
});

// ------------------------------------------------------------------------------------------------ the owner batch gate
const entry = (id: string, title: string, theme: DigestEntry["theme"], score: number, items = 1): DigestEntry =>
  ({ id, title, theme, items, recommend: { pick: "decide", why: "listed below as asked." }, ageHours: 5, score });
const GOOD = { to: "Dana Rivera", draft: "Approve the new homepage headline: Calculate your edge in ten seconds, free, no sign-up needed." };

test("gate rule 7: a mixed packet is held (never posted, never closed); a one-action packet passes and counts as one", () => {
  const mixed = checkDecision({ entry: entry("m", "Other decisions - 81 items + 94 from 3 other companies", "other", 6, 175), steps: [
    { action: "Archive stale draft 1" }, { action: "Sign the Stripe merchant agreement" }, { action: "Send outreach to Bogleheads" }] });
  assert.equal(!mixed.ok && mixed.rule, "packet");
  assert.match(!mixed.ok ? mixed.reason : "", /3 steps of 3 different actions/);
  const one = checkDecision({ entry: entry("o", "Other decisions: archive stale - 3 items", "other", 4, 3), steps: [1, 2, 3].map((n) => ({ action: `Archive stale draft ${n}`, to: "Notion" })) });
  assert.equal(one.ok, true);
  const g = gate([
    { company: "Co", ref: "m", input: { entry: entry("m", "Other decisions - 81 items", "other", 9, 81), steps: [{ action: "Archive stale draft 1" }, { action: "Sign the Stripe merchant agreement" }] } },
    { company: "Co", ref: "o", input: { entry: entry("o", "Other decisions: archive stale - 3 items", "other", 4, 3), steps: [1, 2, 3].map((n) => ({ action: `Archive stale draft ${n}` })) } },
  ]);
  assert.deepEqual(g.held.map((h) => h.item.ref), ["m"]);
  assert.deepEqual(g.rejected, [], "a held packet is not rejected: bouncing it would close all its steps");
  assert.deepEqual(g.kept.map((k) => k.ref), ["o"]);
});

test("gate rule 8: an ask about the approval queue itself goes back to the team", () => {
  for (const t of ["Clear the owner decision queue 6 theme decisions at daebot.live autopilot digest and approve reject the open board items",
    "Unblock the 48-item \"Other decisions\" bundle prioritize the 5 that clear downstream workers", "Approve or batch-reject the stalled items"]) {
    assert.equal(isMetaAsk(t), true, t);
    const v = checkDecision({ entry: entry("q", t, "single", 3), ...GOOD });
    assert.equal(!v.ok && v.rule, "meta", t);
  }
  assert.equal(isMetaAsk("Send the Q1 pricing questions to Dana"), false);
  assert.equal(triage({ action: "Clear the owner decision queue at daebot.live", to: "Owner" }, { today: TODAY }).kind, "meta");
});

const co = (owner: string, company: string, entries: DigestEntry[], extra: Partial<CompanyDecisions> = {}): CompanyDecisions =>
  ({ owner, company, entries, children: {}, setup: [], ...extra, drafts: { ...Object.fromEntries(entries.map((e) => [e.id, GOOD])), ...(extra.drafts ?? {}) } });

test("buildBatch: no packet with more than one action reaches the owner; split singles count against the 5 cap; the overflow is deferred with the reason", () => {
  // the Dec 12 shape: one owner-wide mixed packet plus 8 single decisions that came out of split packets
  const singles = Array.from({ length: 8 }, (_, i) => entry(`s${i}aaaaaa-0000`, `Send outreach email ${i + 1} to partner ${i + 1}`, "outward", 3 - i * 0.1));
  const b = buildBatch([
    co("u_astra", "AstraHQ", [entry("pkaaaaaa-0000", "Other decisions - 81 items + 94 from 3 other companies", "other", 9, 175), ...singles],
      { children: { "pkaaaaaa-0000": [{ action: "Archive stale draft 1" }, { action: "Sign the Stripe merchant agreement", to: "Stripe" }, { action: "Re-run the backtest" }] } }),
    co("u_hook", "HookAndHalf", [entry("haaaaaaa-0000", "Other decisions: archive stale - 2 items", "other", 4, 2)],
      { children: { "haaaaaaa-0000": [{ action: "Archive stale draft 1", to: "Notion" }, { action: "Archive stale draft 2", to: "Notion" }] } }),
  ], { max: 25, label: "Sun, Dec 13" });
  // 0 packets with more than one action type
  for (const d of b.decisions) {
    const steps = [...d.body.matchAll(/^\d+\. (.+?)(?: \(to: .*\))?$/gm)].map((m) => ({ action: m[1]! }));
    assert.ok(steps.length <= 1 || actionKinds(steps) === 1, d.title);
  }
  assert.ok(!b.decisions.some((d) => /81 items/.test(d.title)));
  assert.deepEqual(b.held.map((h) => h.todoId), ["pkaaaaaa-0000"]);
  assert.equal(b.held[0]!.rule, "packet");
  // at most 5 per company; AstraHQ's other 3 singles wait on the board with the reason
  const astra = b.decisions.filter((d) => d.company === "AstraHQ");
  assert.equal(astra.length, PER_COMPANY_MAX);
  assert.equal(b.deferred.length, 3);
  assert.ok(b.deferred.every((x) => x.rule === "cap" && /max 5 per company/.test(x.reason) && /stays open on this board/.test(x.reason)));
  // the one-action packet goes out and lists every item
  const hook = b.decisions.find((d) => d.company === "HookAndHalf")!;
  assert.match(hook.body, /1\. Archive stale draft 1 \(to: Notion\)\n2\. Archive stale draft 2 \(to: Notion\)/);
  assert.match(b.description, /1 bundled decision with several different actions was held back/);
});

test("batchTick: held packets and over-cap decisions are noted on their boards (defer), never bounced or closed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "batch-split-"));
  const PID = "ab079b89-2567-4ab6-96e7-85c9d716a0a0";
  const todos = new Map<string, Record<string, unknown>>();
  let n = 0;
  const mind = () => async (_tool: string, args: Record<string, unknown>) => {
    if (args.action === "create") { const id = `t${++n}-0000-0000`; todos.set(id, { ...args, todo_id: id }); return { todo_id: id }; }
    if (args.action === "decide") { const id = `c${++n}-0000-0000`; return { id, comment_id: id }; }
    return { ok: true };
  };
  const deferred: Bounced[] = [], bounced: Bounced[] = [];
  const singles = Array.from({ length: 7 }, (_, i) => entry(`s${i}aaaaaa-0000`, `Send outreach email ${i + 1} to partner ${i + 1}`, "outward", 3 - i * 0.1));
  const res = await batchTick({
    config: batchConfig(JSON.stringify({ anthonyjconti: { groups: ["g"], projectId: PID, hour: 9 } })),
    store: new BatchStore(dir), tz: "America/New_York", now: () => Date.UTC(2026, 11, 13, 14, 5),
    ownerOf: (u) => `u_${u}`, canCall: () => true,
    companies: () => [{ owner: "u_astra", company: "AstraHQ", group: "g" }],
    decisions: async (owner, company) => co(owner, company, [entry("pkaaaaaa-0000", "Other decisions - 81 items", "other", 9, 81), ...singles],
      { children: { "pkaaaaaa-0000": [{ action: "Archive stale draft 1" }, { action: "Sign the Stripe merchant agreement" }] } }),
    mind, record: async () => true,
    bounce: async (b) => { bounced.push(b); return true; },
    defer: async (b) => { deferred.push(b); return true; },
  });
  assert.ok(res[0]!.created);
  assert.deepEqual(bounced, []);
  assert.deepEqual(deferred.map((d) => d.rule).sort(), ["cap", "cap", "packet"]);
  assert.ok(deferred.find((d) => d.rule === "packet")!.reason.includes("splits it into one decision per step"));
});

test("batchTick: a flood of rejects is bounded: at most BOUNCE_MAX per batch, and only REWORK_PER_COMPANY per company get a rework item", async () => {
  const PID = "ab079b89-2567-4ab6-96e7-85c9d716a0a0";
  const mind = () => async (_tool: string, args: Record<string, unknown>) => (args.action === "create" ? { todo_id: "t1-0000-0000" } : args.action === "decide" ? { id: "c1-0000-0000", comment_id: "c1-0000-0000" } : { ok: true });
  const bounced: Bounced[] = [];
  // 150 split-out steps with no recipient (the gate's rule 2) at one company, plus one good decision
  const bad = Array.from({ length: 150 }, (_, i) => entry(`b${String(i).padStart(3, "0")}aaaa-0000`, `Rename Discord role ${i + 1}`, "other", 2));
  await batchTick({
    config: batchConfig(JSON.stringify({ anthonyjconti: { groups: ["g"], projectId: PID, hour: 9 } })),
    store: new BatchStore(mkdtempSync(join(tmpdir(), "batch-flood-"))), tz: "America/New_York", now: () => Date.UTC(2026, 11, 13, 14, 5),
    ownerOf: (u) => `u_${u}`, canCall: () => true,
    companies: () => [{ owner: "u_astra", company: "AstraHQ", group: "g" }],
    decisions: async (owner, company) => co(owner, company, [entry("okaaaaaa-0000", "Approve the new homepage headline", "single", 5), ...bad],
      { drafts: Object.fromEntries(bad.map((e) => [e.id, { to: "", draft: GOOD.draft }])) }),
    mind, record: async () => true,
    bounce: async (b) => { bounced.push(b); return true; },
  });
  assert.equal(bounced.length, BOUNCE_MAX);
  assert.equal(bounced.filter((b) => b.rework).length, REWORK_PER_COMPANY);
  assert.ok(bounced.slice(REWORK_PER_COMPANY).every((b) => b.rework === false));
});

// ------------------------------------------------------------------------------------------------ the cycle splits mixed packets
const BOTS: BotLite[] = [{ id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs it" }, { id: "b_2", slug: "co-cmo", name: "CMO", purpose: "Marketing" }];
function fake() {
  const todos = new Map<string, Record<string, any>>();
  const comments = new Map<string, string[]>();
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return { projects: [{ project_id: "board", title: "Company Autopilot" }] };
    if (tool === "documents" && args.action === "list") return { documents: [{ id: "g", title: "Company goals" }] };
    if (tool === "documents") return { id: "g", content: "# Company goals\nconfirmed\n" + "x ".repeat(200) };
    if (tool === "remember") return { id: id() };
    if (tool === "todos") {
      switch (args.action) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, status: "open", spec: args.spec ?? {}, created_at: new Date(1e12 + n * 1000).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "title", "description"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "complete": t!.status = "done"; return t;
        case "start": t!.status = "in_progress"; return t;
        case "comment": comments.set(String(args.todo_id), [...(comments.get(String(args.todo_id)) ?? []), String(args.body)]); return { ok: true };
        case "thread": return { comments: (comments.get(String(args.todo_id)) ?? []).map((body) => ({ body })) };
      }
    }
    throw new Error(`no route ${tool} ${args.action}`);
  }
  return { mind, todos, comments };
}
const NOW = Date.parse("2026-12-12T21:00:30Z");
async function legacyPacket(f: ReturnType<typeof fake>, actions: string[], o: { missing?: number } = {}): Promise<{ packet: string; kids: string[] }> {
  const kids: string[] = [];
  const children = [];
  for (const [i, action] of actions.entries()) {
    if (i < (o.missing ?? 0)) { children.push({ id: `gone-${i}`, action, to: "Dana Rivera", bot: "co-cmo" }); continue; }   // older than the board read
    const r = await f.mind("todos", { action: "create", project_id: "board", title: `Approval needed: ${action}`, spec: { autopilot: { kind: "approval", action, to: "Dana Rivera", bot: "co-cmo", dismissed: "merged", handled: true } } }) as { todo_id: string };
    f.todos.get(r.todo_id)!.status = "done";
    kids.push(r.todo_id);
    children.push({ id: r.todo_id, action, to: "Dana Rivera", bot: "co-cmo" });
  }
  const p = await f.mind("todos", { action: "create", project_id: "board", title: `Approval needed: Other decisions - ${actions.length} items`, spec: { autopilot: { kind: "approval", packet: true, theme: "other", key: "packet:other", children } } }) as { todo_id: string };
  f.todos.get(p.todo_id)!.status = "blocked";
  return { packet: p.todo_id, kids };
}
const cycle = (f: ReturnType<typeof fake>, store: AutopilotStore, now = NOW) => runCycle({
  company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => now,
  turn: async () => ({ ok: true, finalText: "nothing", threadId: "t" }), perCycle: 1,
}, "cycle", new AbortController().signal);

test("cycle: a mixed packet is split; the CEO decides the in-policy step with its reason; a repeat merges; a missing step is recreated", async () => {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-split-")), "u_co");
  store.set({ projectId: "board" });
  const { packet, kids } = await legacyPacket(f, [
    "Sign the Stripe merchant agreement for Co",               // missing from the board: recreated as its own approval
    "Approve the Dec 14-20 content calendar",                  // (a) in policy: the CEO decides it
    "Send outreach to Bogleheads via their contact form",
    "Send outreach to Bogleheads via their contact form",      // (b) a repeat
    "Choose the mascot colour",
  ], { missing: 1 });
  // the mascot step once held a v4 owner-wide decision (Dec 12 board: Hook's "Supply the internal engineer day-rate" carried 29 steps)
  f.todos.get(kids[3]!)!.spec.autopilot.ownerWide = { companies: ["Other"], steps: 29 };
  const rep = await cycle(f, store);
  const st = (k: string) => f.todos.get(k)!;
  assert.equal(st(packet).status, "done");
  assert.equal(st(packet).spec.autopilot.dismissed, "merged");
  assert.equal(rep.split, 1);
  const [cal, out1, out2, mascot] = kids;
  assert.equal(st(cal!).spec.autopilot.decidedBy, "ceo");
  assert.match((f.comments.get(cal!) ?? []).join("\n"), /Decided by the CEO: APPROVED\. Why: approved by the CEO as the working direction/);
  assert.equal(st(out2!).spec.autopilot.mergedInto, out1, "the repeat points at the step it repeats");
  assert.equal(st(out2!).status, "done");
  for (const k of [out1!, mascot!]) { assert.equal(st(k).status, "blocked"); assert.equal(st(k).spec.autopilot.splitFrom, packet); assert.equal(st(k).spec.autopilot.dismissed, undefined); }
  assert.equal(st(mascot!).spec.autopilot.ownerWide, undefined, "a stale v4 owner-wide count does not come back with the step");
  const stripe = [...f.todos.values()].find((t) => t.spec.autopilot?.action === "Sign the Stripe merchant agreement for Co" && t.status !== "done")!;
  assert.equal(stripe.status, "blocked");
  assert.equal(stripe.spec.autopilot.splitFrom, packet);
  assert.equal(stripe.spec.autopilot.theme, "legal");
  assert.ok(![...f.todos.values()].some((t) => t.spec.autopilot?.packet && t.status !== "done"), "no packet is left open");
});

test("cycle: at most SPLIT_MAX steps are reopened per pass; the rest wait in the packet (held from the owner) and follow next pass", async () => {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-split2-")), "u_co");
  store.set({ projectId: "board" });
  const verbs = ["Sign", "Register", "Choose", "Rename", "Review", "Publish", "Order", "Book", "Close", "Open"];
  const actions = Array.from({ length: SPLIT_MAX + 15 }, (_, i) => `${verbs[i % verbs.length]} the item number ${i + 1} for ${["Ada", "Bea", "Cy", "Dee", "Eve", "Flo", "Gus"][i % 7]}`);
  const { packet } = await legacyPacket(f, actions);
  // every write to the packet: how many steps it still carried after each pass
  const sizes: number[] = [];
  const base = f.mind;
  const counted = async (tool: string, args: Record<string, any>) => {
    if (tool === "todos" && args.action === "update" && args.todo_id === packet && args.spec?.autopilot?.children) sizes.push(args.spec.autopilot.children.length);
    return base(tool, args);
  };
  await runCycle({ company: "Co", tz: "America/New_York", store, mind: counted, bots: () => BOTS, now: () => NOW,
    turn: async () => ({ ok: true, finalText: "nothing", threadId: "t" }), perCycle: 1 }, "cycle", new AbortController().signal);
  assert.equal(sizes[0], actions.length - SPLIT_MAX, "the first pass reopened exactly SPLIT_MAX steps and kept the rest in the packet");
  await cycle(f, store, NOW + 4 * 3_600_000);
  assert.equal(f.todos.get(packet)!.status, "done", "the next pass finishes the split");
});

test("cycle: loose steps of ONE action form a one-tap packet; more than PACKET_MAX of them stay single decisions", async () => {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-split3-")), "u_co");
  store.set({ projectId: "board" });
  const add = async (action: string) => {
    const r = await f.mind("todos", { action: "create", project_id: "board", title: `Approval needed: ${action}`, spec: { autopilot: { kind: "approval", action, to: "@co (LinkedIn)", bot: "co-cmo", draft: `${action}: ${"a fresh post body ".repeat(3)}` } } }) as { todo_id: string };
    f.todos.get(r.todo_id)!.status = "blocked";
    return r.todo_id;
  };
  for (let i = 1; i <= 3; i++) await add(`Post tip ${i} to LinkedIn`);
  for (let i = 1; i <= PACKET_MAX + 1; i++) await add(`Send outreach email ${i} to partner ${i}`);
  await cycle(f, store);
  const packets = [...f.todos.values()].filter((t) => t.spec.autopilot?.packet && t.status !== "done");
  assert.equal(packets.length, 1);
  assert.equal(packets[0]!.spec.autopilot.children.length, 3);
  assert.equal(packets[0]!.spec.autopilot.key, "packet:outward:post tip");
  assert.match(packets[0]!.title, /Posts and outreach drafts: post tip - 3 items/);
  const outreach = [...f.todos.values()].filter((t) => /^Send outreach email/.test(t.spec.autopilot?.action ?? "") && t.status === "blocked");
  assert.equal(outreach.length, PACKET_MAX + 1, "11 of one action is too many for one tap: they stay single");
});
