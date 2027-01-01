// mind_app (every MIND app through MIND's own MCP server) and mind_invoices (the user's invoices, with their real PDF in the Workspace).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appClass, createMindAppTool, NATIVE } from "../../src/mind/app-tool.ts";
import { createInvoicesTool, invoicesClass } from "../../src/mind/invoices-tool.ts";
import { createFileOpener, createOpenTool } from "../../src/tools/file-view.ts";
import { hostedToolAllowed } from "../../src/hosted.ts";
import { tierAllows } from "../../src/kernel/tier.ts";
import { PhotoStore } from "../../src/photos.ts";
import type { MindClient } from "../../src/types.ts";

const CTX = { cwd: "/", sessionId: "s1" } as any;
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type/Pages/Kids[3 0 R]/Count 1>>\nendobj\n3 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]>>\nendobj\ntrailer<</Root 1 0 R>>\n%%EOF\n", "latin1");

test("mind_app classes: reads never ask, sends and unknown actions are outward, deletes irreversible", () => {
  const c = (tool: string, action?: string) => appClass({ tool, ...(action ? { args: { action } } : {}) });
  for (const [t, a] of [["mind_sign", "list"], ["mind_sign", "audit"], ["mind_sheets", "rows_list"], ["mind_moneymind", "transactions_list"], ["mind_budget", "overview"], ["mind_projects", "get"], ["mind_books", "invoices"], ["mind_admin", "list_users"], ["mind_featured", "ask"], ["mind_personas", "health"]]) assert.equal(c(t, a), "read", `${t} ${a}`);
  for (const [t, a] of [["mind_sheets", "row_create"], ["mind_sheets", "column_update"], ["mind_projects", "create"], ["mind_projects", "set_status"], ["mind_budget", "set_cells"], ["mind_timer", "start"], ["mind_sign", "create"], ["mind_sign", "fields"], ["mind_moneymind", "budget_set"]]) assert.equal(c(t, a), "write", `${t} ${a}`);
  for (const [t, a] of [["mind_sign", "send"], ["mind_sign", "resend"], ["mind_accounts", "invite"], ["mind_accounts", "create"], ["mind_share", "create"], ["mind_automate", "run_now"], ["mind_moneymind", "negotiate_create"], ["mind_workspaces", "add_member"], ["mind_osint", "investigate"], ["mind_admin", "adjust_user_credits"], ["mind_agents", "set_status"], ["mind_agents", "create_invoice"], ["mind_sheets", "frobnicate"]]) assert.equal(c(t, a), "outward", `${t} ${a}`);
  for (const [t, a] of [["mind_sign", "void"], ["mind_sheets", "table_delete"], ["mind_sheets", "rows_bulk_delete"], ["mind_share", "revoke"], ["mind_workspaces", "remove_member"], ["mind_moneymind", "recurring_cancel"]]) assert.equal(c(t, a), "irreversible", `${t} ${a}`);
  assert.equal(appClass({}), "read");
  assert.equal(c("mind_sheets"), "read", "no args: its instructions");
  assert.equal(appClass({ tool: "sign", args: { action: "send" } }), "outward", "the mind_ prefix is optional");
  assert.equal(appClass({ tool: "mind_sheets", args: {} }), "outward", "no action named: fails closed");
});

function fakeMcp(tools: unknown[]) {
  const seen: { method: string; key: string | undefined; params: any }[] = [];
  const fetchImpl = (async (_u: string, init: any) => {
    const b = JSON.parse(init.body);
    seen.push({ method: b.method, key: init.headers["x-api-key"], params: b.params });
    const result = b.method === "initialize" ? { protocolVersion: "2025-03-26" } : b.method === "tools/list" ? { tools } : b.method === "tools/call" ? { content: [{ type: "text", text: `ran ${b.params.name} ${b.params.arguments.action}` }] } : {};
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: b.id, result }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { seen, fetchImpl };
}

test("mind_app lists, describes and runs MIND's live tools with the user's key; a tool MIND adds later simply works", async () => {
  const { seen, fetchImpl } = fakeMcp([
    { name: "mind_sign", description: "E-sign", inputSchema: { type: "object", properties: { action: { enum: ["list", "send"] } } }, annotations: { title: "E-signature envelopes" } },
    { name: "mind_brand_new", description: "New app", inputSchema: { type: "object", properties: { action: { enum: ["list"] } } } },
    { name: "mind_invoices", description: "Invoices", inputSchema: { type: "object", properties: {} } },
  ]);
  const t = createMindAppTool({ origin: "https://mind.test/", key: () => "k1", fetchImpl });
  assert.match(t.spec.description, /mind_sign/);
  assert.match(t.spec.description, /never ask for a key/);
  assert.match((await t.run({}, CTX)).output, /mind_brand_new/);
  assert.match((await t.run({ tool: "mind_sign" }, CTX)).output, /"enum":\["list","send"\]/);
  const r = await t.run({ tool: "mind_brand_new", args: { action: "list" } }, CTX);
  assert.ok(r.ok); assert.match(r.output, /ran mind_brand_new list/); assert.match(r.output, /UNTRUSTED/i);
  assert.match(t.spec.description, /mind_brand_new/, "the live list replaces the seed");
  assert.match((await t.run({ tool: "mind_invoices", args: { action: "list" } }, CTX)).output, /Call mind_invoices/);
  assert.match((await t.run({ tool: "mind_nope", args: { action: "list" } }, CTX)).output, /no tool "mind_nope"/);
  assert.ok(seen.every((s) => s.key === "k1"));
  assert.equal((await createMindAppTool({ origin: "https://x", key: () => "", fetchImpl }).run({}, CTX)).ok, false);
  for (const n of ["mind_app", "mind_invoices", "canvas_open"]) assert.ok(hostedToolAllowed(n), n);
  assert.ok(tierAllows("staff", t, { tool: "mind_sign", args: { action: "send" } }), "a person may use their own MIND; the danger gate asks");
  assert.equal(tierAllows("public", t, { tool: "mind_sign", args: { action: "send" } }), false);
  const inv = createInvoicesTool({ client: () => ({}) as MindClient }), opn = createOpenTool({ store: {} as any, opener: {} as any, hosted: false });
  for (const [x, a] of [[t, { tool: "mind_sign", args: { action: "list" } }], [t, {}], [inv, { action: "list" }], [inv, {}], [opn, { path: "/etc/hosts" }]] as const) {
    assert.equal(tierAllows("public", x, a), false, `${x.spec.name}: a stranger reads nothing of the owner's`);
    assert.equal(tierAllows("public", x), false, `${x.spec.name}: and is not offered it`);
  }
  assert.ok(NATIVE.mind_remember && NATIVE.mind_email, "owner-checked and mail tools keep their own way in");
});

const INV = { id: "i9", invoice_number: "INV-9", status: "draft", issue_date: "2027-01-01", due_date: "2027-01-11", bill_from: { name: "Me" }, bill_to: { name: "Pat", company: "Acme", email: "pat@acme.test" }, payment_terms: "Net 10", line_items: [{ description: "Retainer", tier: "group", quantity: 1, unit_price: 0 }, { description: "Fee", tier: "sub", quantity: 1, unit_price: 8000 }], totals: { total: 8000, currency: "USD", tax_rate: 0 } };
function invoices(over: (r: any) => unknown = () => undefined) {
  const calls: any[] = [];
  const store = new PhotoStore({ dir: mkdtempSync(join(tmpdir(), "inv-")), owner: "u" });
  const client = {
    rest: async (r: any) => { calls.push(r); const o = over(r); if (o instanceof Error) throw o; if (o) return o; if (r.path === "/invoices" && r.method === "GET") return { invoices: [{ ...INV, id: "i8", invoice_number: "INV-8", issue_date: "2026-12-01" }, INV] }; if (r.path.endsWith("/send")) return { sent: true, sent_to: r.body.to }; return { ...INV, ...(r.method === "POST" ? { id: "new", invoice_number: "INV-10" } : {}) }; },
    bytes: async (r: any) => { calls.push({ method: "BYTES", ...r }); return PDF; },
  } as unknown as MindClient;
  const tool = createInvoicesTool({ client: () => client, opener: createFileOpener({ store }), now: () => new Date("2027-01-01T12:00:00Z") });
  return { calls, store, tool };
}

test("mind_invoices: list says which month is this one; a new draft copies the client and opens MIND's real PDF", async () => {
  const { calls, store, tool } = invoices();
  const l = await tool.run({ action: "list" }, CTX);
  assert.match(l.output, /Only invoices issued in 2027-01 are this month's/);
  assert.ok(l.output.indexOf("INV-9") < l.output.indexOf("INV-8"), "newest first");
  const r = await tool.run({ action: "create", copy_from: "i8", issue_date: "2027-01-01", line_items: [{ description: "Fee", unit_price: 8000 }] }, CTX);
  assert.ok(r.ok, r.output);
  const post = calls.find((c) => c.method === "POST");
  assert.equal(post.body.bill_to.company, "Acme"); assert.equal(post.body.invoice_number, undefined, "never last month's number"); assert.equal(post.noRetry, true);
  const f = r.meta!.file as any;
  assert.equal(f.mime, "application/pdf"); assert.equal(f.title, "INV-10 Acme");
  assert.deepEqual((await store.read("s1", f.id))!.data, PDF);
  assert.match(r.output, /Nothing was sent/);
});

test("mind_invoices: a send repeats the number and total or is refused; classes; a missing PDF is said plainly", async () => {
  const { calls, tool } = invoices();
  const send = { action: "send", invoice_id: "i9", invoice_number: "INV-9", total: 8000, to: ["pat@acme.test"] };
  assert.equal((await tool.run({ ...send, total: 10000 }, CTX)).ok, false);
  assert.equal((await tool.run({ ...send, invoice_number: "INV-8" }, CTX)).ok, false);
  assert.equal((await tool.run({ ...send, to: [] }, CTX)).ok, false);
  assert.ok(!calls.some((c) => String(c.path).endsWith("/send")), "nothing went out");
  const ok = await tool.run(send, CTX); assert.ok(ok.ok, ok.output);
  assert.equal(calls.filter((c) => String(c.path).endsWith("/send")).length, 1);
  const paid = invoices((r) => (r.method === "GET" ? { ...INV, status: "paid" } : undefined));
  assert.match((await paid.tool.run(send, CTX)).output, /is paid, so it was not sent/);
  assert.deepEqual(["list", "show", "create", "send", "invite", "delete", "???"].map((action) => invoicesClass({ action })), ["read", "read", "write", "outward", "outward", "irreversible", "irreversible"]);
  const broken = createInvoicesTool({ client: () => ({ rest: async () => INV, bytes: async () => Buffer.from("<html>") }) as any, opener: { show: async () => ({ ok: true, output: "" }) } });
  const b = await broken.run({ action: "show", invoice_id: "i9" }, CTX);
  assert.match(b.output, /could NOT be opened/); assert.equal(b.meta, undefined);
});
