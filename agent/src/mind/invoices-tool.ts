// mind_invoices: the user's own invoices in MIND (m-i-n-d.ai, Invoice Agent), through their own key. Jan 1 2027: without this tool Daebot
// showed a client's old invoices as the new ones, then drew look-alike PDFs of its own. Every draft made or changed here comes back as MIND's
// real PDF, open in the Workspace. Sending is outward and deleting irreversible, so both ask first; a send must also repeat the invoice's
// number and total, and is refused when they are not what MIND holds.
import type { MindClient, Tool, ToolClass, ToolContext, ToolResult } from "../types.ts";
import type { FileOpener } from "../tools/file-view.ts";
import { oneLineUntrusted, quoteUntrusted } from "../tools/untrusted.ts";
import { fail } from "../tools/util.ts";

const READS = ["list", "received", "get", "show", "ask"];
const WRITES = ["create", "update"];
const OUTWARD = ["send", "invite"];
export const INVOICE_ACTIONS = [...READS, ...WRITES, ...OUTWARD, "delete"];
const FIELDS = ["invoice_number", "issue_date", "due_date", "bill_from", "bill_to", "line_items", "tax_rate", "discount_amount", "currency", "notes", "payment_terms", "status"];
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

const actionOf = (a: Record<string, unknown> | undefined): string => String(a?.action ?? "list").trim().toLowerCase();
export function invoicesClass(a: Record<string, unknown> | undefined): ToolClass {
  const x = actionOf(a);
  return READS.includes(x) ? "read" : WRITES.includes(x) ? "write" : OUTWARD.includes(x) ? "outward" : "irreversible";
}

type Inv = Record<string, any>;
const money = (n: unknown, cur = "USD"): string => `${Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
const who = (p: any): string => [p?.company, p?.name].filter(Boolean).join(", ") || "?";
const row = (i: Inv): string => oneLineUntrusted(`${i.invoice_number} | ${i.status} | issued ${i.issue_date}${i.due_date ? `, due ${i.due_date}` : ""} | ${money(i.totals?.total, i.totals?.currency)} | to ${who(i.bill_to)}${i.last_sent_at ? ` | sent ${String(i.last_sent_at).slice(0, 10)}` : ""} | id=${i.id}`, 400);
function detail(i: Inv): string {
  const lines = (i.line_items ?? []).map((l: any) => (l.tier === "group" ? `- ${l.description}:` : `${l.tier === "sub" ? "    " : ""}- ${l.description} | ${l.quantity} x ${money(l.unit_price, "")}`));
  return [row(i), `Bill from: ${who(i.bill_from)}`, `Bill to: ${who(i.bill_to)} <${i.bill_to?.email ?? "no email"}>`, `Terms: ${i.payment_terms ?? ""}`, "Lines:", ...lines, `Total: ${money(i.totals?.total, i.totals?.currency)}`, ...(i.notes ? [`Notes: ${i.notes}`] : [])].join("\n");
}
const pick = (a: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(FIELDS.filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));

export function createInvoicesTool(o: { client(): MindClient; opener?: FileOpener; now?: () => Date }): Tool {
  async function show(ctx: ToolContext, c: MindClient, i: Inv, head: string): Promise<ToolResult> {
    const text = `${head}\n${quoteUntrusted("The invoice in MIND", detail(i))}`;
    if (!o.opener || !c.bytes) return { ok: true, output: `${text}\nThis chat cannot show its PDF.` };
    try {
      const data = await c.bytes({ path: `/invoices/${encodeURIComponent(i.id)}/pdf`, root: "backend", timeoutMs: 90_000 }, ctx.signal);
      if (data.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("MIND did not return a PDF");
      const r = await o.opener.show(ctx, { name: `${i.invoice_number}.pdf`, title: `${i.invoice_number} ${i.bill_to?.company || i.bill_to?.name || ""}`.trim(), data });
      if (!r.ok) throw new Error(r.output);
      return { ok: true, output: `${text}\nIts real PDF, on MIND's letterhead, is open in the user's Workspace beside this chat.`, meta: r.meta };
    } catch (e) { return { ok: true, output: `${text}\nIts PDF could NOT be opened (${String((e as Error)?.message ?? e).slice(0, 160)}). Say so; do not say it is on screen. Call show again.` }; }
  }
  return {
    class: "read",
    classFor: invoicesClass,
    receipt: "mind",
    spec: {
      name: "mind_invoices",
      description:
        "The user's invoices in MIND, on their own letterhead. The ONLY way to make, change, show or send an invoice: never draw one with a script, and never ask the user for a link, an id or a key. " +
        "Actions: list (newest first; start here, it gives the ids); received (billed to the user); get {invoice_id}; show {invoice_id} opens the real PDF in the Workspace; " +
        "create {copy_from?, issue_date, due_date, line_items, ...} makes a NEW draft and shows it (copy_from = the id of that client's last invoice: reuses who it is from and to, terms and, when line_items is left out, its lines); " +
        "update {invoice_id, ...changed fields} changes a draft and shows it (line_items replaces all lines); ask {invoice_id, question}; " +
        "send {invoice_id, invoice_number, total, to[], cc[], subject?, message?} emails it with its PDF and asks the user first; invite {invoice_id} emails the bill-to a link to view it; delete {invoice_id}. " +
        "A line item is {description, quantity, unit_price, tier}: tier \"group\" is a heading (unit_price 0) and the \"sub\" lines after it are its charges. " +
        "An invoice for a new month is always a new one, never last month's shown again. Several changes or several invoices: do them all in this turn.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: INVOICE_ACTIONS, default: "list" },
          invoice_id: { type: "string" }, copy_from: { type: "string", description: "create: id of the invoice to start from" },
          invoice_number: { type: "string", description: "create: left out, MIND numbers it. send: the number being sent" },
          issue_date: { type: "string", description: "YYYY-MM-DD" }, due_date: { type: "string", description: "YYYY-MM-DD" },
          bill_from: { type: "object" }, bill_to: { type: "object", description: "{name, company, email, address_line_1, city, region, postal_code, country}" },
          line_items: { type: "array", items: { type: "object", properties: { description: { type: "string" }, quantity: { type: "number" }, unit_price: { type: "number" }, tier: { type: "string", enum: ["group", "item", "sub"] } }, required: ["description"] } },
          tax_rate: { type: "number", description: "0.0825 = 8.25%" }, discount_amount: { type: "number" }, currency: { type: "string" }, notes: { type: "string" }, payment_terms: { type: "string", description: "e.g. Net 10" },
          status: { type: "string", enum: ["draft", "sent", "paid", "overdue", "void"], description: "update only" },
          total: { type: "number", description: "send: the invoice's total, checked against MIND" },
          to: { type: "array", items: { type: "string" } }, cc: { type: "array", items: { type: "string" } }, subject: { type: "string" }, message: { type: "string" },
          question: { type: "string" }, limit: { type: "integer" },
        },
        required: ["action"],
      },
    },
    async run(args, ctx) {
      const action = actionOf(args);
      if (!INVOICE_ACTIONS.includes(action)) return fail(`mind_invoices: action must be one of ${INVOICE_ACTIONS.join(", ")}`);
      const c = o.client();
      const rest = c.rest?.bind(c);
      if (!rest) return fail("mind_invoices: this session has no MIND connection.");
      const id = typeof args.invoice_id === "string" ? args.invoice_id.trim() : "";
      const at = (x: string, tail = ""): string => `/invoices/${encodeURIComponent(x)}${tail}`;
      const read = async (x: string): Promise<Inv> => (await rest({ method: "GET", path: at(x), root: "backend" }, ctx.signal)) as Inv;
      if (!["list", "received", "create"].includes(action) && !id) return fail(`mind_invoices ${action} needs invoice_id (mind_invoices list gives the ids)`);
      try {
        if (action === "list" || action === "received") {
          const limit = String(Math.min(200, Math.max(1, Math.floor(Number(args.limit) || 60))));
          const j = (await rest({ method: "GET", path: action === "list" ? "/invoices" : "/invoices/received", root: "backend", query: { limit } }, ctx.signal)) as { invoices?: Inv[]; confirm_message?: string };
          const list = (j.invoices ?? []).slice().sort((a, b) => String(b.issue_date).localeCompare(String(a.issue_date)) || String(b.created_at).localeCompare(String(a.created_at)));
          const today = (o.now?.() ?? new Date()).toISOString().slice(0, 10);
          if (!list.length) return { ok: true, output: j.confirm_message ? oneLineUntrusted(j.confirm_message, 300) : "There are no invoices yet." };
          return { ok: true, output: `Today is ${today}. Only invoices issued in ${today.slice(0, 7)} are this month's.\n${quoteUntrusted(action === "list" ? "The user's invoices in MIND, newest first" : "Invoices billed to the user", list.map(row).join("\n"))}` };
        }
        if (action === "get") return { ok: true, output: quoteUntrusted("The invoice in MIND", detail(await read(id))) };
        if (action === "show") return await show(ctx, c, await read(id), "Opened from MIND.");
        if (action === "ask") {
          if (typeof args.question !== "string" || !args.question.trim()) return fail("mind_invoices ask needs question");
          const j = (await rest({ method: "POST", path: at(id, "/ask"), root: "backend", body: { question: args.question }, timeoutMs: 120_000 }, ctx.signal)) as Inv;
          return { ok: true, output: quoteUntrusted("MIND's answer about the invoice", String(j.answer ?? j.response ?? JSON.stringify(j))) };
        }
        if (action === "create") {
          const body = pick(args); delete body.status;
          if (typeof args.copy_from === "string" && args.copy_from.trim()) {
            const src = await read(args.copy_from.trim());
            for (const k of ["bill_from", "bill_to", "payment_terms", "notes", "line_items", "logo_data_url"]) if (body[k] === undefined && src[k] != null) body[k] = src[k];
            if (body.currency === undefined) body.currency = src.totals?.currency;
            if (body.tax_rate === undefined) body.tax_rate = src.totals?.tax_rate;
          }
          if (!body.bill_from || !body.bill_to) return fail("mind_invoices create needs bill_from and bill_to, or copy_from (the id of an earlier invoice to the same client)");
          if (!Array.isArray(body.line_items) || !body.line_items.length) return fail("mind_invoices create needs line_items");
          const made = (await rest({ method: "POST", path: "/invoices", root: "backend", body, noRetry: true }, ctx.signal)) as Inv;
          return await show(ctx, c, made, "Made a new DRAFT in MIND. Nothing was sent.");
        }
        if (action === "update") {
          const body = pick(args);
          if (!Object.keys(body).length) return fail("mind_invoices update: nothing to change was given");
          return await show(ctx, c, (await rest({ method: "PATCH", path: at(id), root: "backend", body }, ctx.signal)) as Inv, "Changed in MIND. Nothing was sent.");
        }
        if (action === "delete") {
          const was = await read(id);
          await rest({ method: "DELETE", path: at(id), root: "backend", noRetry: true }, ctx.signal);
          return { ok: true, output: `Deleted ${oneLineUntrusted(was.invoice_number, 60)} from MIND.` };
        }
        const inv = await read(id);
        if (inv.status === "void" || inv.status === "paid") return fail(`mind_invoices ${action}: ${inv.invoice_number} is ${inv.status}, so it was not sent.`);
        if (action === "invite") {
          await rest({ method: "POST", path: at(id, "/invite"), root: "backend", body: {}, noRetry: true, timeoutMs: 90_000 }, ctx.signal);
          return { ok: true, output: `Emailed a link to ${inv.invoice_number} to ${oneLineUntrusted(inv.bill_to?.email, 300)}.` };
        }
        const list = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;]/) : []).map((x) => String(x).trim()).filter(Boolean);
        const to = list(args.to), cc = list(args.cc);
        const bad = [...to, ...cc].find((x) => !EMAIL.test(x));
        if (!to.length || bad) return fail(bad ? `mind_invoices send: "${bad.slice(0, 80)}" is not an email address` : "mind_invoices send needs to: the addresses it goes to");
        if (String(args.invoice_number ?? "").trim() !== String(inv.invoice_number).trim() || Math.abs(Number(args.total) - Number(inv.totals?.total)) > 0.004)
          return fail(`mind_invoices send: not sent. That id is ${inv.invoice_number} for ${money(inv.totals?.total, inv.totals?.currency)} to ${who(inv.bill_to)}. Repeat its exact invoice_number and total to send it.`);
        const r = (await rest({ method: "POST", path: at(id, "/send"), root: "backend", noRetry: true, timeoutMs: 120_000, body: { to, ...(cc.length ? { cc } : {}), ...(args.subject ? { subject: String(args.subject) } : {}), ...(args.message ? { message: String(args.message) } : {}) } }, ctx.signal)) as Inv;
        if (r.sent !== true) return fail("mind_invoices send: MIND did not confirm it was sent. Check with get before sending again.", { retry: "unsafe" });
        return { ok: true, output: `Sent ${inv.invoice_number} (${money(inv.totals?.total, inv.totals?.currency)}) to ${(r.sent_to ?? to).join(", ")}${cc.length ? `, cc ${cc.join(", ")}` : ""}, with its PDF attached.` };
      } catch (e) {
        const st = (e as { status?: number })?.status;
        const msg = String((e as Error)?.message ?? e).split("\n")[0].slice(0, 260);
        if (st === 404) return fail(`mind_invoices: no invoice with that id. Call list and use the id from there.`);
        return fail(`mind_invoices ${action}: ${msg}`, OUTWARD.includes(action) || action === "create" ? { retry: "unsafe", next: "check with list or get whether it went through" } : undefined);
      }
    },
  };
}
