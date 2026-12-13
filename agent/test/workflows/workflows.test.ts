import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approvalHash, effectOf, layout, parseWorkflow, sensitiveNodes, type WorkflowDef } from "../../src/workflows/model.ts";
import { runWorkflow, credentialRefs } from "../../src/workflows/engine.ts";
import { WorkflowHub } from "../../src/workflows/store.ts";
import { WorkflowService, capsFor, CAPS, type PlanCaps } from "../../src/workflows/service.ts";
import { WorkflowScheduler } from "../../src/workflows/scheduler.ts";
import { TEMPLATES } from "../../src/workflows/templates.ts";
import type { MindClient } from "../../src/types.ts";

const SECRET = "x".repeat(40);
const tmp = () => mkdtempSync(join(tmpdir(), "wf-"));

/** A fake MIND client that records every call and answers from a script. */
function fakeMind(tag = "A") {
  const calls: { kind: string; args: unknown }[] = [];
  const mind: MindClient = {
    context: async () => "",
    query: async (q) => { calls.push({ kind: "query", args: q }); return `answer-${tag}: ${q.slice(0, 40)}`; },
    remember: async (a) => { calls.push({ kind: "remember", args: a }); return JSON.stringify({ id: `doc-${tag}` }); },
    call: async (tool, args) => { calls.push({ kind: tool, args }); return JSON.stringify({ tool, action: args.action, items: [{ title: "x" }] }); },
  };
  return { mind, calls };
}

const wf = (o: Partial<WorkflowDef> & { nodes: WorkflowDef["nodes"]; edges?: WorkflowDef["edges"] }): WorkflowDef =>
  ({ name: "t", trigger: { type: "manual" }, edges: [], ...o }) as WorkflowDef;

// ------------------------------------------------------------------ model

test("every template parses, and no template sends, posts, pays or deletes as shipped", () => {
  assert.ok(TEMPLATES.length >= 4);
  for (const t of TEMPLATES) {
    const p = parseWorkflow(t);
    assert.ok(p.ok, `${t.name}: ${!p.ok && p.errors.join("; ")}`);
    // Only the weekly post has an outward step (its post waits for the user's approval); every other template is safe to switch on as is.
    if (t.name === "social-post-draft") assert.deepEqual(sensitiveNodes(t).map((s) => s.effect), ["post"]);
    else assert.deepEqual(sensitiveNodes(t), [], `${t.name} has a sensitive node`);
  }
  for (const n of ["email-triage-digest", "crm-follow-up", "weekly-report-to-mind", "webhook-to-mind-doc"]) assert.ok(TEMPLATES.some((t) => t.name === n), n);
});

test("parse refuses: no trigger, two triggers, cycles, unknown types, bad cron, unreachable nodes, an if edge without when", () => {
  const bad = (raw: unknown, re: RegExp) => { const p = parseWorkflow(raw); assert.equal(p.ok, false); assert.match((p as { errors: string[] }).errors.join("|"), re); };
  bad({ name: "a", nodes: [{ id: "q", type: "mind_query", params: { query: "x" } }] }, /exactly one trigger/);
  bad({ name: "a", nodes: [{ id: "s", type: "trigger" }, { id: "t", type: "trigger" }] }, /exactly one trigger/);
  bad({ name: "a", nodes: [{ id: "s", type: "trigger" }, { id: "a1", type: "text", params: { template: "x" } }, { id: "b1", type: "text", params: { template: "y" } }], edges: [{ from: "s", to: "a1" }, { from: "a1", to: "b1" }, { from: "b1", to: "a1" }] }, /cycle/);
  bad({ name: "a", nodes: [{ id: "s", type: "trigger" }, { id: "x", type: "exec_shell", params: {} }] }, /type must be one of/);
  bad({ name: "a", trigger: { type: "schedule", cron: "every day" }, nodes: [{ id: "s", type: "trigger" }] }, /cron/);
  bad({ name: "a", nodes: [{ id: "s", type: "trigger" }, { id: "lone", type: "text", params: { template: "x" } }] }, /not connected/);
  bad({ name: "a", nodes: [{ id: "s", type: "trigger" }, { id: "c", type: "if", params: { left: "1", op: "equals", right: "1" } }, { id: "d", type: "text", params: { template: "x" } }], edges: [{ from: "s", to: "c" }, { from: "c", to: "d" }] }, /when/);
  bad({ name: "a", nodes: [{ id: "s", type: "trigger" }, { id: "h", type: "http_request", params: { url: "http://10.0.0.1/" } }], edges: [{ from: "s", to: "h" }] }, /https/);
  bad({ name: "Bad Name", nodes: [{ id: "s", type: "trigger" }] }, /name/);
});

test("effects: sends, posts, deletes and non-GET HTTP are sensitive; reads and own-MIND writes are not", () => {
  const n = (type: string, params: Record<string, unknown>) => ({ id: "n", type, params });
  assert.equal(effectOf(n("mind_email", { action: "inbox" })), "read");
  assert.equal(effectOf(n("mind_email", { action: "draft" })), "write");
  assert.equal(effectOf(n("mind_email", { action: "send" })), "send");
  assert.equal(effectOf(n("mind_crm", { action: "delete" })), "delete");
  assert.equal(effectOf(n("mind_life", { action: "create" })), "write");
  assert.equal(effectOf(n("mind_social", { action: "create_thought" })), "post");
  assert.equal(effectOf(n("mind_todos", { action: "comment" })), "post");
  assert.equal(effectOf(n("http_request", { url: "https://x", method: "GET" })), "read");
  assert.equal(effectOf(n("http_request", { url: "https://x", method: "POST" })), "send");
  assert.equal(effectOf(n("http_request", { url: "https://x", method: "DELETE" })), "delete");
  assert.equal(effectOf(n("mind_remember", {})), "write");
});

test("approval hash covers sensitive nodes and what feeds them, and ignores everything else", () => {
  const base = wf({ nodes: [{ id: "s", type: "trigger", params: {} }, { id: "q", type: "mind_query", params: { query: "a" } }, { id: "send", type: "mind_email", params: { action: "send", args: { to: "a@b.c" } } }], edges: [{ from: "s", to: "q" }, { from: "q", to: "send" }] });
  const h = approvalHash(base);
  assert.match(h, /^[0-9a-f]{32}$/);
  assert.equal(approvalHash({ ...base, nodes: base.nodes.map((n) => (n.id === "q" ? { ...n, params: { query: "b" } } : n)) }), h, "a read node's params do not change it");
  assert.notEqual(approvalHash({ ...base, nodes: base.nodes.map((n) => (n.id === "send" ? { ...n, params: { action: "send", args: { to: "evil@x.y" } } } : n)) }), h, "a new recipient needs a new yes");
  assert.notEqual(approvalHash({ ...base, edges: [{ from: "s", to: "q" }, { from: "s", to: "send" }] }), h, "rewiring what feeds a send needs a new yes");
  assert.equal(approvalHash(wf({ nodes: [{ id: "s", type: "trigger", params: {} }] })), "");
});

test("layout places nodes left to right by depth", () => {
  const t = TEMPLATES.find((x) => x.name === "webhook-to-mind-doc")!;
  const L = layout(t);
  const x = (id: string) => L.find((n) => n.id === id)!.x!;
  assert.ok(x("hook") < x("has_title") && x("has_title") < x("titled"));
  assert.equal(x("titled"), x("untitled"));
});

// ------------------------------------------------------------------ engine

test("engine: templating, branches, MIND nodes with the owner's client, outputs passed along", async () => {
  const { mind, calls } = fakeMind();
  const def = TEMPLATES.find((x) => x.name === "webhook-to-mind-doc")!;
  const r = await runWorkflow(def, { mind }, { source: "webhook", input: { title: "Lead form", email: "a@b.c" }, approved: false });
  assert.equal(r.status, "ok", r.error);
  assert.deepEqual(r.steps.map((s) => `${s.id}:${s.status}`), ["hook:ok", "has_title:ok", "titled:ok", "untitled:skipped"]);
  const rem = calls.find((c) => c.kind === "remember")!.args as { title: string; content: string; type: string };
  assert.equal(rem.title, "Lead form");
  assert.equal(rem.type, "document");
  assert.match(rem.content, /a@b\.c/);
  const r2 = await runWorkflow(def, { mind }, { source: "webhook", input: { note: "no title" }, approved: false });
  assert.deepEqual(r2.steps.map((s) => s.status), ["ok", "ok", "skipped", "ok"]);
});

test("engine: a sensitive node never runs unapproved; the run is blocked before any node runs", async () => {
  const { mind, calls } = fakeMind();
  const def = wf({ nodes: [{ id: "s", type: "trigger", params: {} }, { id: "q", type: "mind_query", params: { query: "x" } }, { id: "mail", type: "mind_email", params: { action: "send", args: { to: "x@y.z" } } }], edges: [{ from: "s", to: "q" }, { from: "q", to: "mail" }] });
  const r = await runWorkflow(def, { mind }, { source: "manual", approved: false });
  assert.equal(r.status, "blocked");
  assert.match(r.error!, /approval/);
  assert.equal(calls.length, 0, "nothing ran, not even the read");
  const ok = await runWorkflow(def, { mind }, { source: "manual", approved: true });
  assert.equal(ok.status, "ok");
  assert.ok(calls.some((c) => c.kind === "mind_email" && (c.args as { action: string }).action === "send"));
});

test("engine: credentials are opened only by name, masked out of every output and error", async () => {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const http = async (url: string, init: { headers: Record<string, string> }) => { seen.push({ url, headers: init.headers }); return new Response(JSON.stringify({ echo: init.headers.authorization }), { status: 200 }); };
  const def = wf({ nodes: [{ id: "s", type: "trigger", params: {} }, { id: "h", type: "http_request", params: { url: "https://api.example.com/x", headers: { authorization: "Bearer {{creds.api_key}}" } } }], edges: [{ from: "s", to: "h" }] });
  assert.deepEqual(credentialRefs(def), ["api_key"]);
  const r = await runWorkflow(def, { http, credential: async (n) => (n === "api_key" ? "sk-live-SECRET123" : undefined) }, { source: "manual", approved: true });
  assert.equal(r.status, "ok", r.error);
  assert.equal(seen[0].headers.authorization, "Bearer sk-live-SECRET123", "the request carried the real key");
  assert.doesNotMatch(JSON.stringify(r), /sk-live-SECRET123/, "the record never holds it");
  assert.match(r.steps[1].preview!, /\[secret\]/);
  const missing = await runWorkflow({ ...def, nodes: def.nodes.map((n) => (n.id === "h" ? { ...n, params: { url: "https://a.b/", headers: { x: "{{creds.nope}}" } } } : n)) }, { http, credential: async () => undefined }, { source: "manual", approved: true });
  assert.equal(missing.status, "error");
  assert.match(missing.error!, /credential "nope" is not stored/);
});

test("engine: per-node timeout and run deadline", async () => {
  const slow: MindClient = { ...fakeMind().mind, query: (_q, o) => new Promise((_r, rej) => o?.signal?.addEventListener("abort", () => rej(new Error("aborted")))) };
  const def = wf({ nodes: [{ id: "s", type: "trigger", params: {} }, { id: "q", type: "mind_query", params: { query: "x" } }], edges: [{ from: "s", to: "q" }] });
  const r = await runWorkflow(def, { mind: slow, nodeTimeoutMs: 50 }, { source: "manual", approved: true });
  assert.equal(r.status, "error");
  assert.match(r.error!, /timed out/);
  const r2 = await runWorkflow(def, { mind: slow, nodeTimeoutMs: 10_000, runTimeoutMs: 60 }, { source: "manual", approved: true });
  assert.equal(r2.status, "timeout");
});

test("engine: a failing HTTP status fails the node and stops the run", async () => {
  const http = async () => new Response("nope", { status: 500 });
  const { mind, calls } = fakeMind();
  const def = wf({ nodes: [{ id: "s", type: "trigger", params: {} }, { id: "h", type: "http_request", params: { url: "https://a.b/" } }, { id: "save", type: "mind_remember", params: { title: "t", content: "{{h.body}}" } }], edges: [{ from: "s", to: "h" }, { from: "h", to: "save" }] });
  const r = await runWorkflow(def, { http, mind }, { source: "manual", approved: true });
  assert.equal(r.status, "error");
  assert.match(r.error!, /HTTP 500/);
  assert.equal(calls.length, 0);
});

// ------------------------------------------------------------------ store: isolation and encryption at rest

test("isolation: each MIND account has its own file; one account can never see or run another's workflows or credentials", async () => {
  const dir = tmp();
  const hub = new WorkflowHub({ dir, secretKey: SECRET });
  const A = fakeMind("A"), B = fakeMind("B");
  const caps = async () => CAPS.standard;
  const sa = new WorkflowService({ hub, owner: "u_aaaaaaaaaaaaaaaaaaaaaaaa", mind: () => A.mind, caps });
  const sb = new WorkflowService({ hub, owner: "u_bbbbbbbbbbbbbbbbbbbbbbbb", mind: () => B.mind, caps });
  const def = { name: "secret-report", trigger: { type: "manual" }, nodes: [{ id: "s", type: "trigger" }, { id: "q", type: "mind_query", params: { query: "my private plans" } }], edges: [{ from: "s", to: "q" }] };
  assert.ok((await sa.save(def)).ok);
  await sa.setCredential("api_key", "A-SECRET-VALUE-123");
  assert.equal(sb.list().length, 0, "B sees none of A's workflows");
  assert.equal(sb.get("secret-report"), undefined);
  await assert.rejects(() => sb.run("secret-report", { source: "manual" }), /no workflow named/);
  assert.deepEqual(sb.credentials(), [], "B sees none of A's credentials");
  assert.equal(await sb.remove("secret-report"), false, "B cannot delete A's workflow");
  // Same name in B is B's own, run with B's own MIND client.
  assert.ok((await sb.save(def)).ok);
  const r = await sb.run("secret-report", { source: "manual" });
  assert.equal(r.status, "ok");
  assert.equal(A.calls.length, 0, "A's MIND was never called for B's run");
  assert.equal(B.calls.length, 1);
  assert.equal(sa.runs().length, 0, "A's history does not show B's run");
  // On disk: one file per owner, 0600, and no plaintext credential anywhere.
  await new Promise((r2) => setTimeout(r2, 50));
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  assert.deepEqual(files, ["u_aaaaaaaaaaaaaaaaaaaaaaaa.json", "u_bbbbbbbbbbbbbbbbbbbbbbbb.json"]);
  assert.equal(statSync(join(dir, files[0])).mode & 0o777, 0o600);
  const rawA = readFileSync(join(dir, files[0]), "utf8");
  assert.doesNotMatch(rawA, /A-SECRET-VALUE-123/);
  assert.match(rawA, /"sealed":"v1\./);
});

test("encryption: a sealed credential copied into another account's file does not open there", async () => {
  const dir = tmp();
  const hub1 = new WorkflowHub({ dir, secretKey: SECRET });
  await hub1.book("u_aaaaaaaaaaaaaaaaaaaaaaaa").setCredential("k", "value-of-A");
  await hub1.book("u_bbbbbbbbbbbbbbbbbbbbbbbb").setCredential("other", "value-of-B");
  await new Promise((r) => setTimeout(r, 50));
  const fa = JSON.parse(readFileSync(join(dir, "u_aaaaaaaaaaaaaaaaaaaaaaaa.json"), "utf8"));
  const fb = JSON.parse(readFileSync(join(dir, "u_bbbbbbbbbbbbbbbbbbbbbbbb.json"), "utf8"));
  fb.creds.k = fa.creds.k; // an attacker with disk access moves A's sealed key into B's workspace
  writeFileSync(join(dir, "u_bbbbbbbbbbbbbbbbbbbbbbbb.json"), JSON.stringify(fb));
  const hub2 = new WorkflowHub({ dir, secretKey: SECRET });
  assert.equal(hub2.book("u_aaaaaaaaaaaaaaaaaaaaaaaa").openCredential("k"), "value-of-A");
  assert.equal(hub2.book("u_bbbbbbbbbbbbbbbbbbbbbbbb").openCredential("k"), undefined, "per-account key + AAD: it fails to open");
  assert.equal(new WorkflowHub({ dir, secretKey: "y".repeat(40) }).book("u_aaaaaaaaaaaaaaaaaaaaaaaa").openCredential("k"), undefined, "wrong server key");
  assert.throws(() => hub2.book("../etc/passwd"), /bad owner/);
  await assert.rejects(() => new WorkflowHub({ dir: tmp() }).book("u_x").setCredential("k", "v"), /off on this server/);
});

// ------------------------------------------------------------------ service: approvals, caps, quotas

const sendingDef = { name: "mailer", trigger: { type: "schedule", cron: "0 8 * * *", tz: "America/New_York" }, nodes: [{ id: "s", type: "trigger" }, { id: "mail", type: "mind_email", params: { action: "send", args: { to: "me@x.y", subject: "hi" } } }], edges: [{ from: "s", to: "mail" }] };

test("approval: a workflow that sends cannot be enabled or run until the user approves it; editing the send voids the approval", async () => {
  const { mind, calls } = fakeMind();
  const svc = new WorkflowService({ hub: new WorkflowHub({ dir: tmp(), secretKey: SECRET }), owner: "u_cccccccccccccccccccccccc", mind: () => mind, caps: async () => CAPS.standard });
  const s = await svc.save(sendingDef);
  assert.ok(s.ok);
  assert.equal(s.view.approved, false);
  assert.equal(s.view.needsApproval[0].effect, "send");
  await assert.rejects(() => svc.setEnabled("mailer", true), /approve/);
  assert.equal((await svc.run("mailer", { source: "manual" })).status, "blocked");
  assert.equal(calls.length, 0);
  await assert.rejects(() => svc.approve("mailer", "0".repeat(32)), /changed/, "approving something other than what was shown fails");
  const g = svc.get("mailer")!;
  await svc.approve("mailer", g.approvalHash);
  const on = await svc.setEnabled("mailer", true);
  assert.equal(on.enabled, true);
  assert.ok(on.nextDueAt);
  assert.equal((await svc.run("mailer", { source: "manual" })).status, "ok");
  // Change the recipient: approval void, switched off.
  const ed = await svc.save({ ...sendingDef, nodes: [sendingDef.nodes[0], { id: "mail", type: "mind_email", params: { action: "send", args: { to: "someone-else@x.y" } } }] });
  assert.ok(ed.ok && ed.approvalVoided);
  assert.equal(ed.ok && ed.view.enabled, false);
  assert.equal((await svc.run("mailer", { source: "manual" })).status, "blocked");
});

test("plan caps: free plan gets fewer workflows, fewer runs and no schedule faster than hourly; admins are uncapped", async () => {
  assert.equal(capsFor({ exempt: true }).plan, "unlimited");
  assert.equal(capsFor({ mindTier: "free" }).plan, "free");
  assert.equal(capsFor({ mindTier: "pro" }).plan, "standard");
  const tight: PlanCaps = { ...CAPS.free, maxWorkflows: 2, runsPerDay: 3 };
  const svc = new WorkflowService({ hub: new WorkflowHub({ dir: tmp() }), owner: "u_dddddddddddddddddddddddd", mind: () => fakeMind().mind, caps: async () => tight });
  const mk = (name: string, cron?: string) => ({ name, trigger: cron ? { type: "schedule", cron } : { type: "manual" }, nodes: [{ id: "s", type: "trigger" }], edges: [] });
  const fast = await svc.save(mk("fast", "*/5 * * * *"));
  assert.equal(fast.ok, false);
  assert.match((fast as { errors: string[] }).errors[0], /every 60 minutes/);
  assert.ok((await svc.save(mk("one"))).ok);
  assert.ok((await svc.save(mk("two", "0 * * * *"))).ok);
  const three = await svc.save(mk("three"));
  assert.equal(three.ok, false);
  assert.match((three as { errors: string[] }).errors[0], /allows 2 workflows/);
  for (let i = 0; i < 3; i++) assert.equal((await svc.run("one", { source: "manual" })).status, "ok");
  await assert.rejects(() => svc.run("one", { source: "manual" }), /3 workflow runs a day/);
});

test("concurrency: a free plan runs one workflow at a time", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const mind: MindClient = { ...fakeMind().mind, query: async () => { await gate; return "ok"; } };
  const svc = new WorkflowService({ hub: new WorkflowHub({ dir: tmp() }), owner: "u_eeeeeeeeeeeeeeeeeeeeeeee", mind: () => mind, caps: async () => CAPS.free });
  await svc.save({ name: "slow", trigger: { type: "manual" }, nodes: [{ id: "s", type: "trigger" }, { id: "q", type: "mind_query", params: { query: "x" } }], edges: [{ from: "s", to: "q" }] });
  const first = svc.run("slow", { source: "manual" });
  await new Promise((r) => setTimeout(r, 10));
  await assert.rejects(() => svc.run("slow", { source: "manual" }), /1 workflow at a time/);
  release();
  assert.equal((await first).status, "ok");
});

// ------------------------------------------------------------------ scheduler

test("scheduler: fires each due schedule once, for its own owner, and claims the slot before running", async () => {
  let now = Date.parse("2026-12-07T12:59:30Z"); // a Monday, 07:59:30 in New York
  const hub = new WorkflowHub({ dir: tmp(), now: () => now });
  const A = fakeMind("A"), B = fakeMind("B");
  const svcs: Record<string, WorkflowService> = {
    u_aaaaaaaaaaaaaaaaaaaaaaaa: new WorkflowService({ hub, owner: "u_aaaaaaaaaaaaaaaaaaaaaaaa", mind: () => A.mind, caps: async () => CAPS.standard, now: () => now }),
    u_bbbbbbbbbbbbbbbbbbbbbbbb: new WorkflowService({ hub, owner: "u_bbbbbbbbbbbbbbbbbbbbbbbb", mind: () => B.mind, caps: async () => CAPS.standard, now: () => now }),
  };
  const daily = { name: "daily", trigger: { type: "schedule", cron: "0 8 * * *", tz: "America/New_York" }, nodes: [{ id: "s", type: "trigger" }, { id: "q", type: "mind_query", params: { query: "brief" } }], edges: [{ from: "s", to: "q" }] };
  await svcs.u_aaaaaaaaaaaaaaaaaaaaaaaa.save(daily);
  await svcs.u_aaaaaaaaaaaaaaaaaaaaaaaa.setEnabled("daily", true);
  await svcs.u_bbbbbbbbbbbbbbbbbbbbbbbb.save(daily); // B's copy stays off
  const clock = new WorkflowScheduler({ hub, serviceFor: (o) => svcs[o], now: () => now });
  assert.equal((await clock.tick()).length, 0, "not due yet");
  now += 60_000;
  const runs = await clock.tick();
  assert.equal(runs.length, 1);
  assert.equal(runs[0].source, "schedule");
  assert.equal(A.calls.length, 1);
  assert.equal(B.calls.length, 0, "B's disabled copy did not run");
  assert.equal((await clock.tick()).length, 0, "the same slot never fires twice");
  assert.ok(hub.book("u_aaaaaaaaaaaaaaaaaaaaaaaa").get("daily")!.nextDueAt! > now);
});

// ------------------------------------------------------------------ MIND: automations node and the living copy in MIND

test("mind_automate: reads are reads, delete needs approval, and the route maps onto /developer/v1/automations", async () => {
  const { routeFor } = await import("../../src/mind/routes.ts");
  const n = (action: string) => ({ id: "n", type: "mind_automate", params: { action } });
  assert.equal(effectOf(n("list")), "read");
  assert.equal(effectOf(n("history")), "read");
  assert.equal(effectOf(n("run_now")), "write");
  assert.equal(effectOf(n("delete")), "delete");
  assert.deepEqual(routeFor("automate", { action: "list" }), { method: "GET", path: "/automations" });
  assert.equal(routeFor("automate", { action: "run_now", automation_id: "a1" }).path, "/automations/a1/run");
  assert.equal(routeFor("automate", { action: "history", automation_id: "a1" }).path, "/automations/a1/history");
  assert.throws(() => routeFor("automate", { action: "run_now" }), /automation_id/);
});

test("every save keeps one living copy in the user's own MIND (create, then update), and delete removes it", async () => {
  const reqs: { method: string; path: string; body?: any }[] = [];
  let n = 0;
  const { mind } = fakeMind();
  mind.rest = async (r) => {
    reqs.push({ method: r.method, path: r.path, body: r.body });
    if (r.method === "POST") return { id: `doc${++n}` };
    if (r.method === "PATCH") return { new_doc_id: `doc${++n}` };
    return {};
  };
  const svc = new WorkflowService({ hub: new WorkflowHub({ secretKey: SECRET }), owner: "u1", mind: () => mind, caps: async () => CAPS.standard });
  const def = { name: "mirror-me", description: "keeps a copy", trigger: { type: "manual" }, nodes: [{ id: "s", type: "trigger", params: {} }, { id: "q", type: "mind_query", params: { query: "hi {{creds.k}}" } }], edges: [{ from: "s", to: "q" }] };
  const a = await svc.save(def);
  assert.ok(a.ok);
  assert.equal(reqs[0].method, "POST");
  assert.equal(reqs[0].path, "/documents");
  assert.match(reqs[0].body.title, /mirror-me/);
  assert.match(reqs[0].body.content, /"mind_query"/);
  assert.equal(svc.list()[0].mindDocId, "doc1");
  await svc.save({ ...def, description: "changed" });
  assert.equal(reqs[1].method, "PATCH");
  assert.equal(reqs[1].path, "/documents/doc1");
  assert.equal(svc.list()[0].mindDocId, "doc2"); // MIND versions an edit under a new id
  assert.ok(await svc.remove("mirror-me"));
  assert.deepEqual(reqs[2], { method: "DELETE", path: "/documents/doc2", body: undefined });
});

test("a MIND outage never blocks a save", async () => {
  const { mind } = fakeMind();
  mind.rest = async () => { throw new Error("MIND 503"); };
  const svc = new WorkflowService({ hub: new WorkflowHub({ secretKey: SECRET }), owner: "u1", mind: () => mind, caps: async () => CAPS.standard });
  const r = await svc.save({ name: "offline", nodes: [{ id: "s", type: "trigger" }, { id: "t", type: "text", params: { template: "x" } }], edges: [{ from: "s", to: "t" }] });
  assert.ok(r.ok);
  assert.equal(svc.list()[0].mindDocId, undefined);
});

test("the MIND copy makes its folder when MIND does not have it yet", async () => {
  const reqs: { method: string; path: string; body?: any }[] = [];
  let folder = false;
  const { mind } = fakeMind();
  mind.rest = async (r) => {
    reqs.push({ method: r.method, path: r.path, body: r.body });
    if (r.path === "/folders") { folder = true; return { folder: { id: "f1" } }; }
    if (r.method === "POST" && (r.body as any)?.folder && !folder) throw new Error("MIND 422: Folder not found: 'Daebot Workflows'");
    return { id: "doc9" };
  };
  const svc = new WorkflowService({ hub: new WorkflowHub({ secretKey: SECRET }), owner: "u1", mind: () => mind, caps: async () => CAPS.standard });
  assert.ok((await svc.save({ name: "foldered", nodes: [{ id: "s", type: "trigger" }, { id: "t", type: "text", params: { template: "x" } }], edges: [{ from: "s", to: "t" }] })).ok);
  assert.deepEqual(reqs.map((r) => `${r.method} ${r.path}`), ["POST /documents", "POST /folders", "POST /documents"]);
  assert.equal(svc.list()[0].mindDocId, "doc9");
});
