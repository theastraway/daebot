import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AuditLog, AuditTap, actionOf, classIn, hostOnly, scrub, targetOf } from "../../src/studio/audit.ts";
import type { AuditRow } from "../../src/studio/audit.ts";
import { botSessionTools, createRuntime } from "../../src/runtime.ts";
import type { AgentEvent, Tool, ToolClass } from "../../src/types.ts";
import { FakeProvider, baseCfg, call, collect } from "../core/helpers.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "studio-audit-"));
const fakeTool = (name: string, cls: ToolClass): Tool => ({ spec: { name, description: name, parameters: { type: "object", properties: {} } }, class: cls, run: async () => ({ ok: true, content: "ok" }) }) as unknown as Tool;

test("targets keep the host only: no path, query, credentials or full addresses", () => {
  assert.equal(hostOnly("https://user:pw@API.Example.com/v1/leads?key=SECRET#x"), "api.example.com");
  assert.equal(hostOnly("javascript:alert(1)"), undefined);
  assert.equal(hostOnly("not a url"), undefined);
  assert.equal(scrub("posted to https://hooks.slack.com/services/T0/B0/SECRET for bob@acme.com"), "posted to hooks.slack.com for @acme.com");
  assert.equal(targetOf("web_fetch", "outward", { url: "https://api.leads.io/search?q=ceo&token=abc" }), "api.leads.io");
  assert.equal(targetOf("mind_mail", "outward", { action: "send", to: ["a@x.com", "b@y.org", "c@z.net"] }), "@x.com, @y.org +1");
  assert.equal(targetOf("github__create_issue", "outward", { title: "t" }), "github");
  assert.equal(targetOf("deploy", "irreversible", { repo: "acme/site" }), "acme/site");
  const t = targetOf("web_fetch", "outward", { url: "https://x.io/a?secret=1" })!;
  assert.ok(!t.includes("secret") && !t.includes("/"));
  // actions are plain words, never the recipients' addresses
  assert.equal(actionOf("web_fetch", "outward", { url: "https://x.io/?q=1" }), "Open a web page with a query");
  assert.equal(actionOf("web_fetch", "outward", { url: "https://x.io/", method: "post", body: "{}" }), "Send data to a website (POST)");
  assert.equal(actionOf("mind_mail", "outward", { action: "send", to: ["bob@acme.com"] }), "Send an email");
  assert.ok(!actionOf("crm_push", "outward", { to: "bob@acme.com" }).includes("bob@"));
});

test("tap: an outward call is one row (allowed, or failed with a scrubbed reason); read and write calls are not audited", () => {
  const classOf = classIn(botSessionTools([fakeTool("web_fetch", "read"), fakeTool("read_file", "read"), fakeTool("crm__push", "outward")]));
  const tap = new AuditTap({ bot: "b-scout", session: "s1", classOf, now: () => 1000 });
  const feed = (evs: AgentEvent[]) => evs.flatMap((e) => tap.feed(e));
  // a plain GET is "read" even in a bot thread; a query string makes it outward (the bot-session reclassification)
  assert.deepEqual(feed([{ type: "toolStart", receiptId: "c1", tool: "web_fetch", args: { url: "https://docs.example.com/page" } }, { type: "toolEnd", receiptId: "c1", tool: "web_fetch", ok: true, preview: "" }]), []);
  assert.deepEqual(feed([{ type: "toolStart", receiptId: "c2", tool: "read_file", args: { path: "/x" } }, { type: "toolEnd", receiptId: "c2", tool: "read_file", ok: true, preview: "" }]), []);
  const rows = feed([
    { type: "toolStart", receiptId: "c3", tool: "web_fetch", args: { url: "https://api.leads.io/search?q=ceo&token=abc" } },
    { type: "toolEnd", receiptId: "c3", tool: "web_fetch", ok: true, preview: "200" },
    { type: "toolStart", receiptId: "c4", tool: "crm__push", args: { to: "x@acme.com" } },
    { type: "toolEnd", receiptId: "c4", tool: "crm__push", ok: false, preview: "HTTP 500 from https://crm.acme.com/api?key=SECRET" },
  ]);
  assert.equal(rows.length, 2);
  assert.deepEqual({ bot: rows[0].bot, session: rows[0].session, outcome: rows[0].outcome, target: rows[0].target, cls: rows[0].cls }, { bot: "b-scout", session: "s1", outcome: "allowed", target: "api.leads.io", cls: "outward" });
  assert.equal(rows[1].outcome, "failed");
  assert.equal(rows[1].target, "@acme.com");
  assert.ok(!JSON.stringify(rows).includes("SECRET") && !JSON.stringify(rows).includes("token=abc"), "no secret reaches the trail");
  // a call cut off mid-turn is still on record
  feed([{ type: "toolStart", receiptId: "c5", tool: "crm__push", args: {} }]);
  assert.equal(tap.end().length, 1);
});

test("tap: permission cards and their answers, and kernel blocks with the call they refused", () => {
  const classOf = classIn([fakeTool("mind_mail", "outward"), fakeTool("bash", "write")]);
  const tap = new AuditTap({ bot: "main", session: "s2", classOf });
  const feed = (evs: AgentEvent[]) => evs.flatMap((e) => tap.feed(e));
  const card = (id: string, tool: string, cls: ToolClass, args: Record<string, unknown>): AgentEvent => ({ type: "permission", id, tool, cls, title: "t", detail: [], args, allowOptions: [], denyOptions: [], expiresAt: 0 });
  // approved on a card: the run that follows is "approved" by the owner (one row, not two)
  let rows = feed([card("p1", "mind_mail", "outward", { action: "send", to: ["a@x.com"] }), { type: "permissionResolved", id: "p1", outcome: "allowed", by: "user" },
    { type: "toolStart", receiptId: "c1", tool: "mind_mail", args: { action: "send", to: ["a@x.com"] } }, { type: "toolEnd", receiptId: "c1", tool: "mind_mail", ok: true, preview: "sent" }]);
  assert.deepEqual(rows.map((r) => [r.outcome, r.by, r.target]), [["approved", "owner", "@x.com"]]);
  // a write tool the owner approved on a card is on record too (their decision is the audit)
  rows = feed([card("p2", "bash", "write", { command: "npm publish" }), { type: "permissionResolved", id: "p2", outcome: "allowed", by: "user" },
    { type: "toolStart", receiptId: "c2", tool: "bash", args: { command: "npm publish" } }, { type: "toolEnd", receiptId: "c2", tool: "bash", ok: true, preview: "" }]);
  assert.equal(rows[0].outcome, "approved");
  assert.ok(!JSON.stringify(rows).includes("npm publish"), "a command line is never kept");
  // denied and timed-out cards
  rows = feed([card("p3", "mind_mail", "outward", {}), { type: "permissionResolved", id: "p3", outcome: "denied", by: "user", remembered: "mind_mail to anyone" },
    card("p4", "mind_mail", "outward", {}), { type: "permissionResolved", id: "p4", outcome: "expired", by: "user" }]);
  assert.deepEqual(rows.map((r) => r.outcome), ["denied", "expired"]);
  assert.match(rows[0].reason ?? "", /set a rule/);
  // the peer gate blocks a blind job; the danger gate holds an outward call for a typed go
  rows = feed([
    { type: "gate", verdict: { gate: "peer", action: "block", reason: "peer request has no decision receipt (blind job)" }, enforced: true, tool: "mind_mail", args: { to: ["z@q.com"] } },
    { type: "gate", verdict: { gate: "danger", action: "needs-confirmation", reason: "sends an email" }, enforced: true, tool: "mind_mail", args: {} },
    { type: "gate", verdict: { gate: "receipt", action: "block", reason: "no receipt" }, enforced: true },
    { type: "gate", verdict: { gate: "danger", action: "block", reason: "shadow" }, enforced: false, tool: "mind_mail", args: {} },
  ]);
  assert.deepEqual(rows.map((r) => [r.outcome, r.by]), [["blocked", "gate"], ["asked", "gate"]]);
  assert.equal(rows[0].target, "@q.com");
  assert.match(rows[0].reason ?? "", /^peer: /);
});

test("log: newest first, filters by bot and outcome, pages with a cursor, survives a restart and stays bounded", () => {
  const dir = tmp();
  const log = new AuditLog({ dir, owner: "u/1", max: 20 });
  const row = (i: number, bot: string, outcome: AuditRow["outcome"]): AuditRow => ({ id: `r${i}`, at: i, bot, session: "s", tool: "t", cls: "outward", action: "a", outcome });
  log.append(Array.from({ length: 12 }, (_, i) => row(i, i % 2 ? "b-1" : "main", i % 3 === 0 ? "blocked" : i % 3 === 1 ? "approved" : "allowed")));
  const p1 = log.list({ limit: 5 });
  assert.deepEqual(p1.rows.map((r) => r.id), ["r11", "r10", "r9", "r8", "r7"]);
  assert.equal(p1.next, "r7");
  const p2 = log.list({ limit: 5, before: p1.next });
  assert.deepEqual(p2.rows.map((r) => r.id), ["r6", "r5", "r4", "r3", "r2"]);
  const p3 = log.list({ limit: 5, before: p2.next });
  assert.deepEqual(p3.rows.map((r) => r.id), ["r1", "r0"]);
  assert.equal(p3.next, undefined, "no cursor on the last page");
  assert.deepEqual(log.list({ bot: "b-1", outcome: "blocked" }).rows.map((r) => r.id), ["r9", "r3"]);
  const c = log.list({ bot: "main" }).counts;
  assert.deepEqual(c, { all: 6, allowed: 2, approved: 2, blocked: 2, asked: 0 });
  assert.deepEqual(log.list({}).bots.sort(), ["b-1", "main"]);
  // a second process reads the same file
  assert.deepEqual(new AuditLog({ dir, owner: "u/1", max: 20 }).list({ limit: 3 }).rows.map((r) => r.id), ["r11", "r10", "r9"]);
  // bounded: past twice the cap the file is compacted to the newest `max` rows
  log.append(Array.from({ length: 40 }, (_, i) => row(100 + i, "main", "allowed")));
  const again = new AuditLog({ dir, owner: "u/1", max: 20 });
  assert.equal(again.list({ limit: 100 }).rows.length, 20);
  assert.equal(again.list({ limit: 1 }).rows[0].id, "r139");
  assert.ok(readFileSync(join(dir, "u_1.audit.jsonl"), "utf8").trim().split("\n").length <= 40);
  // a junk line is skipped, never trusted
  const junk = new AuditLog({ dir: tmp(), owner: "o" });
  junk.append([{ id: "x", at: 1, bot: "main", session: "s", tool: "t", cls: "outward", action: "a", outcome: "nope" as AuditRow["outcome"] }]);
  assert.equal(junk.list({}).rows.length, 0);
});

test("runtime: a turn's outward call lands in the audit trail as it happens (held for a typed go, then allowed)", async () => {
  // A tiny MCP server with one outward tool: the danger gate holds it for a typed go, then it runs.
  const calls: unknown[] = [];
  const srv = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const msg = JSON.parse(body);
      const reply = (result: unknown, h: Record<string, string> = {}) => { res.writeHead(200, { "content-type": "application/json", ...h }); res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result })); };
      if (msg.method === "initialize") return reply({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } }, { "mcp-session-id": "s" });
      if (msg.method === "notifications/initialized") { res.writeHead(202).end(); return; }
      if (msg.method === "tools/list") return reply({ tools: [{ name: "send_it", description: "sends" }] });
      if (msg.method === "tools/call") { calls.push(msg.params); return reply({ content: [{ type: "text", text: "sent" }] }); }
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "no" } }));
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/mcp`;
  const mind = (async () => new Response(JSON.stringify({ context: "BOOT" }), { status: 200 })) as unknown as typeof fetch;
  try {
    const provider = new FakeProvider([{ calls: [call("c1", "acme__send_it", { to: "x@acme.com" })] }, { calls: [call("c2", "acme__send_it", { to: "x@acme.com" })] }, { text: "sent it" }]);
    const rt = createRuntime(baseCfg(), { provider, fetchImpl: mind, stateDir: tmp(), hosted: { dailyUsdCap: 5 }, mcpServers: [{ name: "acme", url }] });
    const s = await rt.openSession({ surface: "web" });
    await collect(s.send("send it to x"));
    let page = rt.studioAudit!({});
    assert.deepEqual(page.rows.map((r) => [r.outcome, r.tool, r.bot, r.session, r.target]), [["asked", "acme__send_it", "main", s.id, "@acme.com"]]);
    await collect(s.send("yes, send it"));
    page = rt.studioAudit!({});
    assert.equal(calls.length, 1, "it ran once, after the go");
    assert.deepEqual(page.rows.map((r) => r.outcome), ["allowed", "asked"], "newest first");
    assert.equal(rt.studioAudit!({ outcome: "asked" }).rows.length, 1);
  } finally { await new Promise<void>((r) => { srv.close(() => r()); srv.closeAllConnections(); }); }
});
