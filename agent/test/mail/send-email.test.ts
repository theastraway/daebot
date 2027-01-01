// send_email: one way to send, routed. Named account > primary MIND mailbox > other mailbox > Resend > the mail app > computer control,
// and a plain "nothing is set up, here is the one step" when none works. The prompt section says what THIS user has on THIS surface.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession } from "../../src/loop.ts";
import { createKernel } from "../../src/kernel/index.ts";
import { tierAllows } from "../../src/kernel/tier.ts";
import { PermissionService } from "../../src/permissions/index.ts";
import { hostedToolAllowed } from "../../src/hosted.ts";
import {
  MailStatus, appleMailArgv, appleMailCommand, createSendEmailTool, emailCapabilityLines, mailAppOutcome, methodsReport, namedRoute,
  outlookScript, parseMailStatus, planRoute, sendEmailClass,
} from "../../src/mail/send-email.ts";
import type { Mailbox, RouteEnv } from "../../src/mail/send-email.ts";
import { inferMailAction, normalizeMailArgs } from "../../src/mail/args.ts";
import { createMailTool, mailClass } from "../../src/mind/apps-tools.ts";
import { decideTrusted, parseTrustedPolicy } from "../../src/kernel/trusted.ts";
import type { AgentEvent, MindClient, Tool, ToolContext } from "../../src/types.ts";
import { FakeProvider, FakeSync, baseCfg, call } from "../core/helpers.ts";

const CTX: ToolContext = { cwd: "/", sessionId: "s" };
const GMAIL: Mailbox = { provider: "google", account: "owner@example.com", canSend: true, primary: true };
const OUTLOOK: Mailbox = { provider: "microsoft", account: "shared@company.example", canSend: true, primary: false };
const OPTS = ["provider", "bcc", "attachments"];
const env = (o: Partial<RouteEnv> = {}): RouteEnv => ({ mind: { kind: "ok", mailboxes: [GMAIL, OUTLOOK], options: OPTS }, screenTools: [], ...o });
const none = (o: Partial<RouteEnv> = {}): RouteEnv => env({ mind: { kind: "ok", mailboxes: [], options: OPTS }, ...o });

function stub(answer: (args: Record<string, unknown>) => unknown = () => ({})): MindClient & { calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  return { calls, context: async () => "", query: async () => "", remember: async () => "", call: async (_t, args) => { calls.push(args); const a = answer(args); return typeof a === "string" ? a : JSON.stringify(a); } };
}
const STATUS = { connected: true, active_provider: "google", send_options: OPTS, providers: { google: { connected: true, account: "owner@example.com", can_send: true }, microsoft: { connected: true, account: "shared@company.example", can_send: true } } };

// ---------------------------------------------------------------- routing

test("route: the primary mailbox by default; a named account or provider wins", () => {
  assert.deepEqual(planRoute({}, env()), { ok: true, method: "mind", provider: "google", account: "owner@example.com", named: false, explicitProvider: false });
  const o = planRoute({ from: "my Outlook" }, env());
  assert.ok(o.ok && o.method === "mind" && o.provider === "microsoft" && o.account === "shared@company.example");
  const a = planRoute({ from: "Shared <SHARED@company.example>" }, env());
  assert.ok(a.ok && a.method === "mind" && a.provider === "microsoft", "an address matches its mailbox, case-insensitive, display name allowed");
  const g = planRoute({ via: "gmail" }, env());
  assert.ok(g.ok && g.method === "mind" && g.provider === "google");
});

test("route: a named mailbox that is not connected fails with the step, never falls back to another account", () => {
  const r = planRoute({ from: "outlook" }, env({ mind: { kind: "ok", mailboxes: [GMAIL], options: OPTS } }));
  assert.equal(r.ok, false);
  assert.match((r as { message: string }).message, /Outlook \(Microsoft 365\) is not connected.*Connect Microsoft 365 in Apps/);
  const x = planRoute({ from: "boss@elsewhere.example" }, env());
  assert.equal(x.ok, false, "an address that is no mailbox, with no Resend or mail app, is refused");
  assert.match((x as { message: string }).message, /not a mailbox you connected/);
});

test("route: every via value the tool offers picks its own route, even with a mailbox connected", () => {
  const e = env({ machine: { where: "local", os: "mac" }, resend: { tool: "resend__send-email" }, screenTools: ["browser"] });
  const t = createSendEmailTool({ status: new MailStatus(() => undefined), localOs: "mac" });
  const vias = (t.spec.parameters as { properties: { via: { enum: string[] } } }).properties.via.enum;
  const want: Record<string, string> = { auto: "mind", gmail: "mind", outlook: "mind", mind: "mind", resend: "resend", mail_app: "mail_app", computer: "computer" };
  assert.deepEqual([...vias].sort(), Object.keys(want).sort());
  for (const via of vias) {
    const r = planRoute({ via, ...(via === "resend" ? { from: "me@mydomain.example" } : {}) }, e);
    assert.ok(r.ok && r.method === want[via], `${via} went to ${r.ok ? r.method : r.message}`);
  }
});

test("route: from names the mailbox even when via is set, and a mismatch is refused", () => {
  const shared = planRoute({ via: "mind", from: "shared@company.example" }, env());
  assert.ok(shared.ok && shared.method === "mind" && shared.account === "shared@company.example" && shared.provider === "microsoft");
  for (const r of [{ via: "gmail", from: "other@gmail.example" }, { via: "gmail", from: "shared@company.example" }, { via: "mind", from: "x@y.example" }])
    assert.equal(planRoute(r, env()).ok, false, JSON.stringify(r));
});

test("route: a name we do not know is refused, never sent from the default mailbox", () => {
  const e = env({ machine: { where: "local", os: "mac" } });
  for (const from of ["iCloud", "my Yahoo", "my work account"]) assert.equal(planRoute({ from }, e).ok, false, from);
  for (const via of ["mail-app", "apple-mail", "mac_mail", "desktop_app", "Apple Mail"]) { const r = planRoute({ via }, e); assert.ok(r.ok && r.method === "mail_app", via); }
  for (const from of ["", "my email", "default", "my primary account", "me"]) { const r = planRoute({ from }, e); assert.ok(r.ok && r.method === "mind" && r.account === "owner@example.com", from); }
});

const MAC = { where: "local", os: "mac" } as const;
const PC = { where: "local", os: "windows" } as const;
const ONLY_GMAIL: Partial<RouteEnv> = { mind: { kind: "ok", mailboxes: [GMAIL], options: OPTS } };
const refused = (req: Parameters<typeof planRoute>[0], e: RouteEnv, lists: RegExp = /owner@example\.com/): void => {
  const r = planRoute(req, e);
  assert.equal(r.ok, false, `${JSON.stringify(req)} went to ${JSON.stringify(r)}`);
  assert.match((r as { message: string }).message, lists, "the refusal lists the connected mailboxes");
};

test("route: a mailbox word does not make an unknown account known", () => {
  for (const from of ["my Yahoo mailbox", "iCloud inbox", "work mailbox", "my office mailbox", "my Hotmail", "my personal inbox", "me@", "my work Gmail", "Yahoo mail app", "Gmail or Outlook"]) refused({ from }, env({ machine: MAC }));
  for (const from of ["my mailbox", "my inbox", "my Gmail account", "Google Workspace", "Gmail inbox"]) { const r = planRoute({ from }, env()); assert.ok(r.ok && r.method === "mind" && r.account === "owner@example.com", from); }
  for (const from of ["Microsoft 365", "Outlook (Microsoft 365)", "my Office 365 mailbox", "outlook.com"]) { const r = planRoute({ from }, env()); assert.ok(r.ok && r.method === "mind" && r.account === "shared@company.example", from); }
});

test("route: via and from that name different accounts or routes are refused", () => {
  const e = env({ machine: MAC, screenTools: ["browser"], resend: { tool: "resend__send-email" } });
  for (const r of [{ via: "gmail", from: "my Outlook" }, { via: "outlook", from: "Gmail" }, { via: "gmail", from: "Apple Mail" }, { via: "computer", from: "Apple Mail" }, { via: "resend", from: "Gmail" }]) refused(r, e);
  const same = planRoute({ via: "outlook", from: "my Outlook" }, e);
  assert.ok(same.ok && same.method === "mind" && same.provider === "microsoft");
  const generic = planRoute({ via: "mind", from: "my Outlook" }, e);
  assert.ok(generic.ok && generic.method === "mind" && generic.provider === "microsoft");
});

test("route: Outlook that is not connected never becomes the mail app", () => {
  for (const machine of [MAC, PC, { where: "desktop" } as const]) for (const req of [{ from: "my Outlook" }, { via: "outlook" }]) refused(req, env({ ...ONLY_GMAIL, machine }));
});

test("route: the mail app sends from the account the user named, or not at all", () => {
  const e = env({ machine: MAC });
  const o = planRoute({ via: "mail_app", from: "my Outlook" }, e);
  assert.ok(o.ok && o.method === "mail_app" && o.from === "shared@company.example");
  const g = planRoute({ via: "mail_app", from: "Gmail" }, e);
  assert.ok(g.ok && g.method === "mail_app" && g.from === "owner@example.com");
  refused({ via: "mail_app", from: "my Outlook" }, env({ ...ONLY_GMAIL, machine: MAC }));
  const plain = planRoute({ via: "mail_app" }, e);
  assert.ok(plain.ok && plain.method === "mail_app" && plain.from === undefined);
  refused({ via: "outlook_app" }, e);                        // a Mac has Apple Mail, not classic Outlook
  refused({ via: "Apple Mail" }, env({ machine: PC }));
});

test("route: the screen route says which account to send from", async () => {
  const r = planRoute({ via: "computer", from: "my Outlook" }, env({ screenTools: ["browser"] }));
  assert.ok(r.ok && r.method === "computer" && r.from === "shared@company.example");
  const c = stub(() => STATUS);
  const t = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c), screenTools: () => ["browser"] });
  const out = await t.run({ action: "draft", via: "computer", from: "my Outlook", to: ["a@x.io"], subject: "S", body_text: "B" }, CTX);
  assert.match(out.output, /From: shared@company\.example/);
  assert.match(out.output, /do NOT click Send/, "a draft was never approved for sending");
  assert.doesNotMatch(out.output, /already approved/);
  const sent = await t.run({ action: "send", via: "computer", from: "my Outlook", to: ["a@x.io"], subject: "S", body_text: "B" }, CTX);
  assert.match(sent.output, /click Send, then check Sent/);
});

test("mail app: an account the app does not have is refused before a message is made", () => {
  const script = appleMailArgv({ to: ["a@x.io"], cc: [], bcc: [], subject: "S", body: "B", attachments: [], from: "me@x.io" }).join("\n");
  assert.ok(script.includes("DAEBOT_NO_SENDER") && script.indexOf("DAEBOT_NO_SENDER") < script.indexOf("make new outgoing message"));
});

test("route: words for the computer or its app never mean the default mailbox", () => {
  const e = env({ machine: MAC });
  for (const from of ["this Mac", "my PC", "Mac app", "Mail", "the web", "me@company.example or owner@example.com"]) refused({ from }, e);
  for (const via of ["mac", "pc", "app", "Mail"]) refused({ via }, e);
  refused({ via: "mind", from: "this Mac" }, e);
  for (const from of ["Mail on my Mac", "the mail app on my Mac", "the app Mail.app"]) { const r = planRoute({ from }, e); assert.ok(r.ok && r.method === "mail_app", from); }
});

test("route: everyday spellings of Gmail and Outlook are understood", () => {
  const at = (req: Parameters<typeof planRoute>[0]): string => { const r = planRoute(req, env()); return r.ok && r.method === "mind" ? r.account : JSON.stringify(r); };
  for (const from of ["Outlook 365", "O365", "MS Outlook", "Microsoft Outlook", "Outlook!", "Outlook on my Mac"]) assert.equal(at({ from }), "shared@company.example", from);
  for (const from of ["G-Mail", "googlemail", "Gmail.", "Gmail please", "Gmail on the web", "Gmail (owner@example.com)", "owner@example.com."]) assert.equal(at({ from }), "owner@example.com", from);
  const r = planRoute({ from: "Gmail (owner@example.com)" }, env({ resend: { tool: "r" } }));
  assert.ok(r.ok && r.method === "mind", "a bracketed address still matches its mailbox");
  const inbox = planRoute({ via: "mail_app", from: "my inbox" }, env({ machine: MAC }));
  assert.ok(inbox.ok && inbox.method === "mail_app" && inbox.from === undefined);
});

test("send: an account given in a shape or field we do not read is refused, never ignored", async () => {
  const c = stub(() => STATUS);
  const t = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c) });
  for (const x of [{ from: ["shared@company.example"] }, { from: { email: "shared@company.example" } }, { via: ["outlook"] }, { from_address: "shared@company.example" }, { account: "shared@company.example" }, { provider: "outlook" }, { sender: "my Outlook" }, { send_from: "shared@company.example" }, { route: "outlook" }, { method: "outlook" }, { identity: { email: "shared@company.example" } }]) {
    const r = await t.run({ action: "send", to: ["a@x.io"], subject: "S", body_text: "B", ...x }, CTX);
    assert.equal(r.ok, false, JSON.stringify(x));
    assert.match(r.output, /^NOT SENT.*owner@example\.com/s);
  }
  assert.ok(!c.calls.some((a) => a.action === "send"));
  const ok = await t.run({ action: "draft", to: ["a@x.io"], subject: "S", body_text: "B", from: null, via: "", account: "", sender: "none", priority: "high" }, CTX);
  assert.equal(ok.ok, true, "empty fields mean the default");
});

test("route: an address is read whole or refused, never cut to another one", () => {
  const ob: Mailbox = { provider: "google", account: "o'brien@company.example", canSend: true, primary: false };
  const b: Mailbox = { provider: "microsoft", account: "brien@company.example", canSend: true, primary: true };
  const both = env({ mind: { kind: "ok", mailboxes: [ob, b], options: OPTS } });
  for (const from of ["o'brien@company.example", "Pat <O'Brien@company.example>", "'o'brien@company.example'", "mailto:o'brien@company.example"]) { const r = planRoute({ from }, both); assert.ok(r.ok && r.method === "mind" && r.account === ob.account, from); }
  refused({ from: "o'brien@company.example" }, env({ mind: { kind: "ok", mailboxes: [b], options: OPTS } }), /brien@company\.example/);
  const rs = env({ resend: { tool: "r" } });
  for (const [from, want] of [["o'brien@brand.example", "o'brien@brand.example"], ["Pat <pat.o'neil@brand.example>", "Pat <pat.o'neil@brand.example>"], ["(o'brien@brand.example)", "o'brien@brand.example"]]) { const r = planRoute({ from }, rs); assert.ok(r.ok && r.method === "resend" && r.from === want, JSON.stringify(r)); }
  for (const from of ["a:b@brand.example", "shared@company.example/owner@example.com", "x@y@brand.example"]) refused({ from }, rs);
});

test("route: words beside an address that contradict it are refused", () => {
  for (const from of ["my Outlook, not owner@example.com", "not owner@example.com", "my Outlook <owner@example.com>"]) refused({ from }, env());
  for (const from of ["Anthony <owner@example.com>", "Not Just Mail <owner@example.com>", "Google Team <owner@example.com>", "my Gmail owner@example.com"]) assert.ok(planRoute({ from }, env()).ok, from);
});

test("route: Apple Mail and G-Mail on my Mac; a placeholder means nothing was named", () => {
  const e = env({ machine: MAC });
  for (const from of ["Apple Mail on my Mac", "Apple Mail on this Mac"]) { const r = planRoute({ from }, e); assert.ok(r.ok && r.method === "mail_app", from); }
  const g = planRoute({ from: "G-Mail on my Mac" }, e);
  assert.ok(g.ok && g.method === "mind" && g.provider === "google");
  for (const x of ["none", "null", "n/a", "undefined"]) { const r = planRoute({ from: x, via: x }, e); assert.ok(r.ok && r.method === "mind" && !r.named, x); }
});

test("mail app: a desktop that does not answer gets nothing sent to it", async () => {
  const c = stub(() => STATUS);
  const cmds: string[] = [];
  const device = { call: async (req: { args: Record<string, unknown> }) => { cmds.push(String(req.args.command)); return { ok: false as const, code: "timeout" as const, error: "timeout" }; } };
  const t = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c), hosted: true });
  const r = await t.run({ action: "send", via: "Apple Mail", to: ["a@x.io"], subject: "S", body_text: "B" }, { ...CTX, capabilities: ["desktop"], device: device as never });
  assert.equal(r.ok, false);
  assert.match(r.output, /did not answer/);
  assert.deepEqual(cmds, ["uname -s"]);
});

test("route: an older MIND (no provider option) only sends from the primary, and says so", () => {
  const r = planRoute({ from: "outlook" }, env({ mind: { kind: "ok", mailboxes: [GMAIL, OUTLOOK], options: [] } }));
  assert.equal(r.ok, false);
  assert.match((r as { message: string }).message, /only send from your primary mailbox/);
});

test("route: fallback order with no mailbox: Resend (with a from) > mail app > computer > none", () => {
  const resend = { tool: "resend__send-email" };
  const mac = { where: "local", os: "mac" } as const;
  assert.deepEqual(planRoute({ from: "me@mydomain.example" }, none({ resend, machine: mac })), { ok: true, method: "resend", from: "me@mydomain.example", tool: "resend__send-email" });
  const app = planRoute({}, none({ resend, machine: mac }));
  assert.ok(app.ok && app.method === "mail_app", "Resend without a from address is skipped for the mail app");
  const comp = planRoute({}, none({ screenTools: ["browser"] }));
  assert.ok(comp.ok && comp.method === "computer");
  assert.equal(planRoute({ draft: true }, none({ screenTools: ["browser"] })).ok, false, "a draft never goes through the screen");
  const r = planRoute({}, none(), true);
  assert.equal(r.ok, false);
  assert.match((r as { message: string }).message, /No way to send email is set up.*connect Gmail \(the Google app\) or Outlook \(the Microsoft 365 app\) in Apps > Connectors, or open this chat in the Daebot desktop app/);
  const d = planRoute({}, none({ machine: { where: "desktop" } }), true);
  assert.ok(d.ok && d.method === "mail_app" && d.machine.where === "desktop", "a MIND Cloud turn from the desktop app uses the computer's mail app");
});

test("route: replies keep the thread only through the mailbox; a read-only mailbox is named", () => {
  assert.equal(planRoute({ reply: true, via: "resend" }, env({ resend: { tool: "r" } })).ok, false);
  assert.ok(planRoute({ reply: true }, env()).ok);
  const ro = planRoute({}, env({ mind: { kind: "ok", mailboxes: [{ ...GMAIL, canSend: false }], options: OPTS } }));
  assert.equal(ro.ok, false);
  assert.match((ro as { message: string }).message, /read-only/);
  assert.deepEqual(namedRoute("Apple Mail"), { method: "mail_app", app: "mac" });
  assert.deepEqual(namedRoute("auto"), {});
});

test("status: MIND's /email/status becomes mailboxes with the primary marked", () => {
  const s = parseMailStatus(STATUS);
  assert.ok(s.kind === "ok");
  assert.deepEqual(s.mailboxes.map((b) => [b.provider, b.primary]), [["google", true], ["microsoft", false]]);
  assert.deepEqual(s.options, OPTS);
});

// ---------------------------------------------------------------- the tool

test("send: pins the mailbox, passes cc/bcc, and says which account sent it", async () => {
  const c = stub((a) => (a.action === "status" ? STATUS : { sent: true, provider: "microsoft", account: "shared@company.example" }));
  const t = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c) });
  const r = await t.run({ action: "send", from: "my Outlook", to: ["a@x.io"], cc: ["b@x.io"], bcc: ["c@x.io"], subject: "S", body_text: "Hello" }, CTX);
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /^Sent from shared@company\.example \(Outlook \(Microsoft 365\) via MIND\) to a@x\.io, b@x\.io, bcc c@x\.io/);
  const send = c.calls.find((x) => x.action === "send")!;
  assert.equal(send.provider, "microsoft");
  assert.deepEqual(send.bcc, ["c@x.io"]);
});

test("send: body aliases and 'none' ids are read; a missing action drafts, never sends", async () => {
  const c = stub((a) => (a.action === "status" ? STATUS : { status: "saved", draft: "d1" }));
  const t = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c) });
  const args = { to: ["anthony@example.com"], subject: "[Daebot send test] x", body: "Two lines.\nThanks.", reply_to_message_id: "none" };
  assert.equal(sendEmailClass(args), "write", "no action = a draft, class write, never outward");
  const r = await t.run(args, CTX);
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /Saved a draft in owner@example\.com/);
  const saved = c.calls.find((x) => x.action === "save_draft")!;
  assert.equal(saved.body_text, "Two lines.\nThanks.");
  assert.equal(saved.message_id, undefined, "'none' is not a message id");
  assert.equal(c.calls.some((x) => x.action === "send"), false);
  const bad = await t.run({ subject: "x", body_text: "y" }, CTX);
  assert.equal(bad.ok, false);
  assert.match(bad.output, /Call it like this: send_email \{"action":"draft","to":\["x@y\.com"\]/);
});

test("send: an older MIND cannot Bcc, so a Bcc send is refused instead of silently dropping the Bcc", async () => {
  const old = { ...STATUS, send_options: undefined };
  const c = stub((a) => (a.action === "status" ? old : { sent: true }));
  const t = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c) });
  const r = await t.run({ action: "send", to: ["a@x.io"], bcc: ["c@x.io"], subject: "S", body_text: "B" }, CTX);
  assert.equal(r.ok, false);
  assert.match(r.output, /cannot Bcc/);
  assert.equal(c.calls.some((x) => x.action === "send"), false);
});

test("send: attachments are read from disk on a desktop engine and refused on hosted", async () => {
  const dir = mkdtempSync(join(tmpdir(), "att-"));
  const f = join(dir, "note.txt"); writeFileSync(f, "hi");
  const c = stub((a) => (a.action === "status" ? STATUS : { sent: true, provider: "google", account: "owner@example.com" }));
  const local = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c), localOs: "mac" });
  const r = await local.run({ action: "send", to: ["a@x.io"], subject: "S", body_text: "B", attachments: [f] }, CTX);
  assert.equal(r.ok, true, r.output);
  assert.deepEqual((c.calls.find((x) => x.action === "send")!.attachments as unknown[])[0], { filename: "note.txt", content_base64: Buffer.from("hi").toString("base64") });
  const hosted = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c), hosted: true });
  const h = await hosted.run({ action: "send", to: ["a@x.io"], subject: "S", body_text: "B", attachments: [f] }, CTX);
  assert.equal(h.ok, false);
  assert.match(h.output, /daebot\.live/);
});

test("mail app: Apple Mail gets the message as arguments (never script text); Outlook gets it gzip+base64; outcomes are plain", async () => {
  const msg = { to: ["a@x.io"], cc: [], bcc: ["b@x.io"], subject: "Hi'; do shell script \"rm -rf ~\"", body: "Body", attachments: ["/tmp/x.pdf"] };
  const argv = appleMailArgv(msg);
  const sep = argv.indexOf("--");
  assert.ok(!argv.slice(0, sep).some((a) => a.includes("rm -rf")), "the subject is data after --, never in the -e script");
  assert.deepEqual(argv.slice(sep + 1), [msg.subject, "Body", "", "send", "to:a@x.io", "bcc:b@x.io", "att:/tmp/x.pdf"]);
  assert.match(appleMailCommand(msg), /^if ! defaults read com\.apple\.mail AccountOrdering/);
  assert.ok(!outlookScript(msg).includes("rm -rf"), "Outlook data is compressed, not inlined");
  assert.equal(mailAppOutcome("DAEBOT_NO_ACCOUNT", false, "Apple Mail", msg).ok, false);
  assert.match(mailAppOutcome("DAEBOT_NO_ACCOUNT", false, "Apple Mail", msg).output, /no email account set up/);
  assert.match(mailAppOutcome("execution error: Not authorized to send Apple events to Mail. (-1743)", false, "Apple Mail", msg).output, /Automation/);
  assert.equal(mailAppOutcome("DAEBOT_SENT", true, "Apple Mail", msg).ok, true);
});

test("mail app: local Mac runs bash with the Apple Mail command; a MIND Cloud turn uses the desktop relay's bash", async () => {
  const none0 = { ...STATUS, providers: {} };
  const c = stub(() => none0);
  const runs: string[][] = [];
  const t = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c), localOs: "mac", exec: async (file, args) => { runs.push([file, ...args]); return { ok: true, out: "DAEBOT_SENT" }; } });
  const r = await t.run({ action: "send", to: ["a@x.io"], subject: "S", body_text: "B" }, CTX);
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /^Sent with Apple Mail/);
  assert.equal(runs[0][0], "/bin/bash");
  const relayed: { op: string; command: string }[] = [];
  const cloud = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c), hosted: true });
  const device = { call: async (req: { op: string; args: Record<string, unknown> }) => { relayed.push({ op: req.op, command: String(req.args.command) }); return { ok: true as const, result: { ok: true, output: req.args.command === "uname -s" ? "Darwin" : "DAEBOT_SENT" } }; } };
  const r2 = await cloud.run({ action: "send", to: ["a@x.io"], subject: "S", body_text: "B" }, { ...CTX, capabilities: ["desktop"], device });
  assert.equal(r2.ok, true, r2.output);
  assert.deepEqual(relayed.map((x) => x.op), ["bash", "bash"]);
  assert.match(relayed[1].command, /osascript/);
});

test("Resend: sends through the user's connected Resend tool from the address they named", async () => {
  const c = stub(() => ({ ...STATUS, providers: {} }));
  const seen: Record<string, unknown>[] = [];
  const resend: Tool = { spec: { name: "resend__send-email", description: "", parameters: { type: "object" } }, class: "outward", mcp: { server: "resend", host: "mcp.resend.com", tool: "send-email" }, async run(a) { seen.push(a); return { ok: true, output: "Email sent, id re_1" }; } };
  const t = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c), resend: () => resend });
  const r = await t.run({ action: "send", from: "Anthony <hi@mydomain.example>", to: ["a@x.io"], subject: "S", body_text: "B" }, CTX);
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /^Sent with Resend from Anthony <hi@mydomain\.example>/);
  assert.equal(seen[0].text, "B");
  assert.equal(seen[0].from, "Anthony <hi@mydomain.example>");
});

test("methods: lists what this user has here, and the default route", async () => {
  const c = stub(() => STATUS);
  const t = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c), hosted: true });
  assert.equal(sendEmailClass({ action: "methods" }), "read");
  const r = await t.run({ action: "methods" }, CTX);
  assert.match(r.output, /Gmail: owner@example\.com \(primary, the default\)/);
  assert.match(r.output, /Outlook \(Microsoft 365\): shared@company\.example/);
  assert.match(r.output, /Resend: not connected/);
  assert.match(r.output, /Mail app on your computer: not attached here \(open this chat in the Daebot desktop app\)/);
  assert.match(r.output, /Default route now: Gmail \(owner@example\.com\) through MIND/);
  assert.match(methodsReport(none(), true, false), /No route works right now/);
});

test("a bot session drafts only", async () => {
  const c = stub(() => STATUS);
  const t = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c), readOnly: true });
  const r = await t.run({ action: "send", to: ["a@x.io"], subject: "S", body_text: "B" }, CTX);
  assert.equal(r.ok, false);
  assert.match(r.output, /cannot send/);
});

// ---------------------------------------------------------------- gates

test("the staff tier (every hosted non-admin user) may run the real send_email, and only that; it is hosted-allowed", () => {
  const c = stub(() => STATUS);
  const real = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c), hosted: true });
  assert.equal(tierAllows("staff", real, { action: "send" }), true);
  assert.equal(tierAllows("public", real, { action: "send" }), false);
  const fake: Tool = { spec: { name: "send_email", description: "", parameters: { type: "object" } }, class: "outward", async run() { return { ok: true, output: "" }; } };
  assert.equal(tierAllows("staff", fake, { action: "send" }), false, "a lookalike with the same name is still blocked");
  assert.equal(hostedToolAllowed("send_email"), true);
});

test("a send raises the permission card with from, to, bcc, subject and the text; nothing goes out until the user allows", async () => {
  const c = stub((a) => (a.action === "status" ? STATUS : { sent: true, provider: "google", account: "owner@example.com" }));
  const tool = createSendEmailTool({ mind: () => c, status: new MailStatus(() => c), hosted: true });
  const perms = new PermissionService({ dir: mkdtempSync(join(tmpdir(), "se-perm-")), owner: "u1" });
  const session = createAgentSession({
    id: "s1", surface: "web", provider: new FakeProvider([{ calls: [call("c1", "send_email", { action: "send", to: ["dana@example.com"], bcc: ["boss@example.com"], subject: "Agenda", body_text: "Hi Dana, the agenda is below." })] }, { text: "done" }]),
    kernel: createKernel({ shadow: false, enabled: true, tier: "staff" }), tools: [tool], sync: new FakeSync(), cfg: baseCfg(), cwd: "/", systemPrompt: "SYS", bootContext: "BOOT", permissions: perms,
  });
  const cards: Extract<AgentEvent, { type: "permission" }>[] = [];
  for await (const ev of session.send("email Dana the agenda", { interactive: true })) {
    if (ev.type === "permission") { cards.push(ev); assert.equal(c.calls.some((x) => x.action === "send"), false, "nothing sent while the card is open"); setImmediate(() => perms.decide(ev.id, { decision: "allow", remember: "once" })); }
  }
  assert.equal(cards.length, 1);
  assert.equal(cards[0].cls, "outward");
  const rows = Object.fromEntries(cards[0].detail.map((d) => [d.label, d.value]));
  assert.equal(rows.To, "dana@example.com");
  assert.equal(rows.Bcc, "boss@example.com");
  assert.equal(rows.Message, "Hi Dana, the agenda is below.");
  assert.match(rows.From, /default mailbox/);
  assert.equal(c.calls.filter((x) => x.action === "send").length, 1);
});

test("trusted replies: a send_email that Bccs or names another account is never trusted", async () => {
  const policy = parseTrustedPolicy("reply_existing_thread", "MINIME_TRUSTED");
  const deps = { mailMessage: async () => ({ thread_id: "t1", from_email: "dana@x.io" }), mailThread: async () => [{ from_email: "dana@x.io" }], gitRemoteUrl: async () => undefined, ownGithubOwners: async () => [] };
  const tool = { spec: { name: "send_email", description: "", parameters: { type: "object" } } } as Pick<Tool, "spec" | "mcp">;
  const base = { action: "send", to: ["dana@x.io"], subject: "Re: x", body_text: "ok", reply_to_message_id: "m1" };
  assert.equal((await decideTrusted(policy, tool, base, "/", deps))?.allow, true);
  assert.equal((await decideTrusted(policy, tool, { ...base, bcc: ["boss@x.io"] }, "/", deps))?.allow, false);
  assert.equal((await decideTrusted(policy, tool, { ...base, from: "outlook" }, "/", deps))?.allow, false);
  assert.equal(await decideTrusted(policy, tool, { ...base, action: "draft" }, "/", deps), undefined, "a draft is not an outward act");
});

// ---------------------------------------------------------------- mind_mail args (live bug Dec 13 2026: body dropped, action defaulted to inbox)

test("mind_mail: body aliases, 'none' ids, and a missing action is a draft or a clear error, never a silent inbox read", async () => {
  assert.equal(normalizeMailArgs({ body: "x" }).body_text, "x");
  assert.equal(normalizeMailArgs({ html: "<p>Hi <b>there</b></p>" }).body_text, "Hi there");
  assert.equal(normalizeMailArgs({ reply_to_message_id: "none", message_id: "null" }).reply_to_message_id, undefined);
  assert.equal(inferMailAction({ to: ["a@x.io"], body_text: "b" }, "inbox", "save_draft"), "save_draft");
  assert.equal(inferMailAction({ to: ["a@x.io"], body_text: "b" }, "inbox", "save_draft") === "send", false);
  assert.equal(inferMailAction({ subject: "s", body_text: "b" }, "inbox", "save_draft"), "incomplete");
  assert.equal(inferMailAction({}, "inbox", "save_draft"), "inbox");
  assert.equal(mailClass({ to: ["a@x.io"], message: "b" }), "write");
  const c = stub(() => ({ status: "saved", draft: "d9" }));
  const t = createMailTool({ clientFor: () => c });
  const r = await t.run({ to: ["anthony@example.com"], subject: "[Daebot send test] x", message: "Line one.\nLine two.", reply_to_message_id: "none" }, CTX);
  assert.equal(r.ok, true, r.output);
  assert.equal(c.calls[0].action, "drafts", "the mailbox is checked for the same draft first");
  assert.deepEqual(c.calls[1], { action: "save_draft", body_text: "Line one.\nLine two.", to: ["anthony@example.com"], subject: "[Daebot send test] x" });
  const inc = await t.run({ body_text: "The fix is live.", subject: "x", reply_to_message_id: "none" }, CTX);
  assert.equal(inc.ok, false);
  assert.match(inc.output, /Nothing was read or saved.*Call it like this: mind_mail \{"action":"save_draft","to":\["x@y\.com"\],"subject":"…","body_text":"the whole email text"\}/);
  const nobody = await t.run({ action: "save_draft", to: ["a@x.io"], subject: "s" }, CTX);
  assert.match(nobody.output, /needs body_text.*Call it like this/);
  assert.equal(c.calls.length, 2, "neither failure reached MIND");
  const props = t.spec.parameters.properties as Record<string, { enum?: string[] }>;
  assert.equal(props.action.enum!.includes("send"), false, "send_email is the one way to send");
});

// ---------------------------------------------------------------- what the model is told

test("prompt: the email section names exactly this user's routes on this surface, and the computer section matches", () => {
  const hostedNone = emailCapabilityLines({ offered: true, readOnly: false, hosted: true, mind: { kind: "ok", mailboxes: [], options: OPTS }, screenTools: [] }).join("\n");
  assert.match(hostedNone, /This user has no way to send email here yet/);
  assert.match(hostedNone, /connect Gmail \(Google\) or Outlook \(Microsoft 365\) in Apps > Connectors, or open this chat in the Daebot desktop app/);
  assert.match(hostedNone, /No computer is attached to this chat \(it runs on daebot\.live\), so you cannot control a computer here/);
  assert.doesNotMatch(hostedNone, /Gmail owner@/);

  const rich = emailCapabilityLines({ offered: true, readOnly: false, hosted: true, mind: { kind: "ok", mailboxes: [GMAIL, OUTLOOK], options: OPTS }, resend: "Resend", machine: "desktop", screenTools: ["desktop_computer", "desktop_app"] }).join("\n");
  assert.match(rich, /Gmail owner@example\.com \(primary: the default\); Outlook \(Microsoft 365\) shared@company\.example; Resend \(Resend; needs a from address/);
  assert.match(rich, /the mail app on the user's computer/);
  assert.match(rich, /desktop_computer and desktop_app drive its apps/);
  assert.doesNotMatch(rich, /no way to send/);

  const mac = emailCapabilityLines({ offered: true, readOnly: false, hosted: false, mind: { kind: "ok", mailboxes: [GMAIL], options: OPTS }, machine: "mac", screenTools: ["computer", "app", "browser"] }).join("\n");
  assert.match(mac, /Apple Mail on this Mac/);
  assert.match(mac, /You run on the user's Mac: the computer and app tools/);

  const bot = emailCapabilityLines({ offered: true, readOnly: true, hosted: true, mind: { kind: "ok", mailboxes: [GMAIL], options: OPTS }, screenTools: [] }).join("\n");
  assert.match(bot, /never send/);
  assert.deepEqual(emailCapabilityLines({ offered: false, readOnly: false, hosted: true, mind: undefined, screenTools: [] }), []);
});
