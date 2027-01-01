// send_email: Daebot's ONE way to send an email, for every user on every surface. It picks the route itself and says which one it used.
//
// Routes, in the order it tries them when the user named none:
//   1. mind      the user's connected mailbox in MIND (Gmail through the Google app, Outlook through the Microsoft 365 app), with THEIR key:
//                the primary mailbox first, then any other connected one that can send. Replies keep the thread (reply_to_message_id).
//   2. resend    the user's own Resend connection (the Resend MCP server from Apps), from an address on a domain they verified there.
//   3. mail_app  the mail app on the user's own computer: Apple Mail on a Mac, classic Outlook on Windows. Locally on the desktop engine, or
//                through the Daebot desktop app attached to a MIND Cloud turn (the desktop_bash relay; nothing new on the desktop side).
//   4. computer  no direct route: the tool says so and hands the model the exact fields to compose in a signed-in webmail tab with the
//                computer or browser tool. Nothing is sent by this tool on that route.
// A named account or route ("from my Outlook", from:"me@x.com", via:"resend") wins and never falls back to another account: sending from a
// different account than the one the user named is worse than not sending.
//
// Classes: action methods reads, draft writes (a draft in the user's own mailbox or a compose window on their screen), send is OUTWARD, so
// the kernel's danger gate and the permission card ask the user every time with the exact recipients and body. A bot session may only
// draft. Every route runs as the signed-in user (their MIND key, their Resend connection, their own computer), never anyone else's.
import { execFile } from "node:child_process";
import { twinDraft } from "./twin-draft.ts";
import { readFile, stat } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import { gzipSync } from "node:zlib";
import type { MindClient, Tool, ToolClass, ToolContext, ToolResult } from "../types.ts";
import { oneLineUntrusted } from "../tools/untrusted.ts";
import { blockedAddress, blockedMailDomains } from "../mind/apps-tools.ts";
import { BODY_ALIASES, draftExample, ID_KEYS, NONE, inferMailAction, normalizeMailArgs } from "./args.ts";
import { SENT_NOTE } from "./repeat-send.ts";

export const SEND_EMAIL = "send_email";
export type Provider = "google" | "microsoft";
export type Method = "mind" | "resend" | "mail_app" | "computer";
export const PROVIDER_NAME: Record<Provider, string> = { google: "Gmail", microsoft: "Outlook (Microsoft 365)" };

export interface Mailbox { provider: Provider; account: string; canSend: boolean; primary: boolean }
/** What MIND said about the user's mailboxes (GET /email/status). */
export type MindMail =
  | { kind: "none" } // this runtime has no MIND key
  | { kind: "ok"; mailboxes: Mailbox[]; options: string[] }
  | { kind: "failed"; reason: string };
/** Where the computer is, for the mail app and computer routes. */
export type Machine = { where: "local"; os: "mac" | "windows" | "other" } | { where: "desktop" };

export interface RouteEnv {
  mind: MindMail;
  /** The user's connected Resend send tool, when there is one. */
  resend?: { tool: string };
  machine?: Machine;
  /** Screen or browser tools this turn has (computer, app, desktop_computer, browser). */
  screenTools: string[];
}

export interface RouteRequest { via?: string; from?: string; reply?: boolean; attachments?: number; draft?: boolean }
export type Route =
  | { ok: true; method: "mind"; provider: Provider; account: string; named: boolean; explicitProvider: boolean }
  | { ok: true; method: "resend"; from: string; tool: string }
  | { ok: true; method: "mail_app"; machine: Machine; from?: string; app?: "mac" | "windows" }
  | { ok: true; method: "computer"; tools: string[]; from?: string }
  | { ok: false; message: string };

// ---------------------------------------------------------------- naming

const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const ONE_ADDRESS = /^[\p{L}\p{N}.!#$%&'*+=?^_`{|}~-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u;
/** The different addresses in a text ("Me <me@x.com>", "Gmail (me@x.com)"), each read whole. `unclear` = something with an @ that is not one
 *  plain address: never cut to the part that looks like one. `words` = the rest of the text. */
function addressesIn(v: string): { list: string[]; unclear: boolean; words: string } {
  const list = new Set<string>(), words: string[] = [];
  let unclear = false;
  for (const raw of v.split(/[\s<>(),;"[\]]+/)) {
    if (!raw.includes("@")) { if (raw) words.push(raw); continue; }
    const a = raw.replace(/^mailto:/i, "").replace(/^'+|['.!?:]+$/g, "").toLowerCase();
    if (ONE_ADDRESS.test(a)) list.add(a); else unclear = true;
  }
  return { list: [...list], unclear, words: words.join(" ") };
}
const bare = (v: string): string => { const m = /<?([^\s<>@,;"]+@[^\s<>@,;"]+\.[^\s<>@,;"]+)>?\s*$/.exec(v.trim()); return m ? m[1].toLowerCase() : ""; };

export interface Named { method?: Method; provider?: Provider; /** Apple Mail or Outlook by name, not just "the mail app". */ app?: "mac" | "windows"; /** Words we cannot place: the name is not one we know. */ unknown?: boolean }
const NAMES: [RegExp, Named][] = [
  [/\bresend\b/g, { method: "resend" }],
  [/\b(?:apple ?mail|mac ?mail|mail\.app)\b/g, { method: "mail_app", app: "mac" }],
  [/\boutlook (?:desktop(?: app)?|app)\b/g, { method: "mail_app", app: "windows" }],
  [/\b(?:g ?mail(?:\.com)?|google ?mail|google(?: workspace)?|g ?suite|workspace)\b/g, { provider: "google" }],
  [/\b(?:mail|mail ?app) on (?:my|this|the) (?:mac|pc|computer)\b/g, { method: "mail_app" }],
  [/\b(?:mail ?app|desktop app|local)\b/g, { method: "mail_app" }],
  [/\b(?:computer|screen|browser|webmail|web mail|web app)\b/g, { method: "computer" }],
  [/\b(?:(?:ms )?outlook(?:\.com| 365)?|microsoft(?: ?365)?|o365|m365|ms ?365|office ?365|exchange)\b/g, { provider: "microsoft" }],
];
/** Words that say nothing about WHICH account. Anything else left over ("Yahoo", "iCloud", "work") names an account we do not know. */
const FILLER = /^(?:my|the|a|an|our|me|auto|default|any|primary|main|connected|email|emails|e|mail|mailbox|inbox|account|address|mind|in|on|via|with|through|from|using|please)$/;
/** Fine next to a name we know ("Gmail on my Mac"), but alone they mean the computer, not the default mailbox. */
const FILLER_WITH_NAME = /^(?:app|this|mac|pc|web)$/;

/** The route or provider a word names: "my Outlook", "gmail", "via resend", "Apple Mail", "the browser". Every word must be understood. */
export function namedRoute(s: string | undefined): Named {
  let t = String(s ?? "").toLowerCase().replace(/[_-]+/g, " ").replace(/[()"',;:]+/g, " ").replace(/[.!?]+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
  if (t === "mail") return { unknown: true }; // Apple Mail's own name, or just "mail": ask
  const generic = /\b(?:mind|mailbox|inbox)\b/.test(t);
  const out: Named = {};
  for (const [re, n] of NAMES) {
    const rest = t.replace(re, " ");
    if (rest === t) continue;
    t = rest;
    // Two different routes or two different providers in one name: not ours to choose.
    if ((n.method && out.method && n.method !== out.method) || (n.provider && out.provider && n.provider !== out.provider) || (n.app && out.app && n.app !== out.app)) return { unknown: true };
    Object.assign(out, n);
  }
  const known = !!(out.method || out.provider);
  if (t.split(" ").some((w) => w && !FILLER.test(w) && !(known && FILLER_WITH_NAME.test(w)))) return { unknown: true };
  if (!out.method && (out.provider || generic)) out.method = "mind";
  return out;
}

const machineName = (m: Machine): string => (m.where === "desktop" ? "the mail app on your computer (through the Daebot desktop app)" : m.os === "mac" ? "Apple Mail on this Mac" : m.os === "windows" ? "Outlook on this PC" : "a mail app");
const mailAppUsable = (m: Machine | undefined): m is Machine => !!m && (m.where === "desktop" || m.os === "mac" || m.os === "windows");

const wrongApp = (app: "mac" | "windows", connected = ""): string => `${app === "mac" ? "Apple Mail is only on a Mac, and this computer is a PC" : "Daebot can drive the Outlook app only on Windows, and this computer is a Mac"}. ${connected ? `${connected} ` : ""}Ask the user which account or app to send from; do not pick another for them.`;

/** The one step that would give the user a way to send, for the "nothing is available" answer. */
export function enableStep(env: Pick<RouteEnv, "machine">, hosted: boolean): string {
  const apps = "connect Gmail (the Google app) or Outlook (the Microsoft 365 app) in Apps > Connectors";
  return hosted && !env.machine ? `${apps}, or open this chat in the Daebot desktop app to use your computer's mail app` : apps;
}

/** Picks the route. Pure: everything it knows is in `env`. */
export function planRoute(asked: RouteRequest, env: RouteEnv, hosted = false): Route {
  const set = (v: string | undefined): string | undefined => (v && !NONE.test(v.trim()) ? v : undefined); // "none", "null": nothing was named
  const req: RouteRequest = { ...asked, via: set(asked.via), from: set(asked.from) };
  const want = namedRoute(req.via);
  const read = addressesIn(req.from ?? "");
  const addrs = read.list;
  const fromAddr = addrs[0] ?? "";
  // Resend takes "Name <me@x.com>" as it is; any other wording is cut to the address.
  const resendFrom = req.from && /^[^<>@]*<[^\s<>]+>$|^[^\s<>]+$/.test(req.from.trim()) && ONE_ADDRESS.test(bare(req.from)) && bare(req.from) === fromAddr ? req.from.trim() : fromAddr;
  const fromWord = req.from && !fromAddr ? namedRoute(req.from) : {};
  const method = want.method ?? fromWord.method;
  const provider = want.provider ?? fromWord.provider;
  const app = want.app ?? fromWord.app;
  const boxes = env.mind.kind === "ok" ? env.mind.mailboxes : [];
  const connected = `Connected: ${boxes.map((b) => `${b.account} (${PROVIDER_NAME[b.provider]})`).join(", ") || (env.mind.kind === "failed" ? "unknown" : "none")}.`;
  const askWhich = "Ask the user which one to send from; do not pick another account for them.";
  const senders = boxes.filter((b) => b.canSend);
  const order = [...senders.filter((b) => b.primary), ...senders.filter((b) => !b.primary)];
  const mindDown = env.mind.kind === "failed" ? ` (MIND could not be read: ${oneLineUntrusted(env.mind.reason, 80)})` : "";
  const multi = env.mind.kind === "ok" && env.mind.options.includes("provider");
  const toMind = (b: Mailbox, named: boolean): Route => {
    if (!b.primary && !multi) return { ok: false, message: `MIND can only send from your primary mailbox right now, and ${b.account} is not it. Make it primary in MIND Mail (Email settings), or send from ${order.find((x) => x.primary)?.account ?? "the primary mailbox"}.` };
    return { ok: true, method: "mind", provider: b.provider, account: b.account, named, explicitProvider: !b.primary };
  };
  const noReplyHere = (what: string): Route => ({ ok: false, message: `Replying on an existing thread works only through your connected mailbox in MIND (Gmail or Outlook), not ${what}. Send it as a new email, or ${enableStep(env, hosted)}.` });

  // 0. A name we do not know ("my Yahoo", "work account") is never quietly sent from the default mailbox.
  const unknown = want.unknown ? req.via : fromWord.unknown ? req.from : undefined;
  if (unknown) return { ok: false, message: `I do not know the account or route "${oneLineUntrusted(unknown, 60)}"${mindDown}. ${connected} ${askWhich} Leave from and via out only if they want the default.` };
  if (read.unclear) return { ok: false, message: `from "${oneLineUntrusted(req.from!, 80)}" is not one plain email address. ${connected} ${askWhich}` };
  const beside = fromAddr ? namedRoute(read.words).provider : undefined;
  const boxOfAddr = boxes.find((b) => b.account.toLowerCase() === fromAddr);
  if (fromAddr && ((beside && boxOfAddr && beside !== boxOfAddr.provider) || (/\bnot\b/i.test(read.words) && !/<[^<>]+>\s*$/.test(req.from!)))) return { ok: false, message: `from "${oneLineUntrusted(req.from!, 80)}" does not clearly name ${fromAddr}. ${connected} ${askWhich}` };
  if (addrs.length > 1) return { ok: false, message: `from names more than one address (${addrs.map((a) => oneLineUntrusted(a, 60)).join(", ")}). ${connected} ${askWhich}` };
  // via and from must agree. A mailbox name next to the mail app or the screen says which account to use there; anything else is a contradiction.
  const accountForApp = (want.method === "mail_app" || want.method === "computer") && fromWord.method === "mind" && (!!fromWord.provider || !/\bmind\b/i.test(req.from!));
  if ((want.provider && fromWord.provider && want.provider !== fromWord.provider) || (want.app && fromWord.app && want.app !== fromWord.app) || (want.method && fromWord.method && want.method !== fromWord.method && !accountForApp))
    return { ok: false, message: `via says "${oneLineUntrusted(req.via!, 40)}" but from says "${oneLineUntrusted(req.from!, 60)}": those are different. ${connected} ${askWhich}` };
  // The address to use in the mail app or on the screen when the user named a provider ("my Outlook") instead of an address.
  const providerAddr = provider ? bare(boxes.find((b) => b.provider === provider)?.account ?? "") : "";
  const appFrom = fromAddr || providerAddr;
  const noAddr = (): Route => ({ ok: false, message: `${PROVIDER_NAME[provider!]} is not connected, so I do not know its address${mindDown}. ${connected} Ask the user for the exact address to send from; do not pick another account for them.` });

  // 1. An address the user named.
  if (fromAddr && !method) {
    const box = boxes.find((b) => b.account.toLowerCase() === fromAddr);
    if (box) return box.canSend ? toMind(box, true) : { ok: false, message: `${box.account} is connected read-only. Reconnect ${box.provider === "google" ? "Google" : "Microsoft 365"} in Apps and allow sending.` };
    if (req.reply) return noReplyHere(`another address (${fromAddr})`);
    if (env.resend) return { ok: true, method: "resend", from: resendFrom, tool: env.resend.tool };
    if (mailAppUsable(env.machine)) return { ok: true, method: "mail_app", machine: env.machine, from: fromAddr };
    return { ok: false, message: `${fromAddr} is not a mailbox you connected${mindDown}. ${connected} To send as ${fromAddr}, ${enableStep(env, hosted)} with that account, or connect Resend in Apps for an address on your own domain.` };
  }
  // 2. A route or provider the user named.
  if (method === "mind") {
    const named = fromAddr ? boxes.find((b) => b.account.toLowerCase() === fromAddr) : undefined;
    if (fromAddr && (!named || (provider && named.provider !== provider))) return { ok: false, message: `${fromAddr} is not ${provider ? `your ${PROVIDER_NAME[provider]} mailbox` : "a mailbox you connected"}${mindDown}. ${connected}` };
    const box = named ?? (provider ? boxes.find((b) => b.provider === provider) : order[0]);
    if (!box) {
      const name = provider ? PROVIDER_NAME[provider] : "a mailbox";
      return { ok: false, message: `${name} is not connected${mindDown}. ${connected} Connect ${provider === "microsoft" ? "Microsoft 365" : provider === "google" ? "Google" : "Gmail or Microsoft 365"} in Apps > Connectors and it will send from there. ${askWhich}` };
    }
    if (!box.canSend) return { ok: false, message: `${box.account} is connected read-only. Reconnect ${box.provider === "google" ? "Google" : "Microsoft 365"} in Apps and allow sending.` };
    return toMind(box, true);
  }
  if (method === "resend") {
    if (req.reply) return noReplyHere("Resend");
    if (!env.resend) return { ok: false, message: "Resend is not connected. Connect it in Apps > Connectors (Resend, with your Resend sign-in or API key) and send from an address on a domain you verified there." };
    if (!fromAddr) return { ok: false, message: "Resend needs a from address on a domain you verified in Resend. Ask the user which address to send from, then call again with from." };
    return { ok: true, method: "resend", from: resendFrom, tool: env.resend.tool };
  }
  if (method === "mail_app") {
    if (req.reply) return noReplyHere("the mail app");
    if (!mailAppUsable(env.machine)) return { ok: false, message: hosted ? "Your computer is not attached to this chat. Open it in the Daebot desktop app (Mac or Windows) to send with your mail app." : "This computer has no mail app Daebot can drive (Apple Mail on a Mac, classic Outlook on Windows)." };
    if (app && env.machine.where === "local" && env.machine.os !== app) return { ok: false, message: wrongApp(app, connected) };
    if (provider && !appFrom) return noAddr();
    return { ok: true, method: "mail_app", machine: env.machine, ...(appFrom ? { from: appFrom } : {}), ...(app ? { app } : {}) };
  }
  if (method === "computer") {
    if (!env.screenTools.length) return { ok: false, message: hosted ? "There is no computer or browser to control in this chat. Open it in the Daebot desktop app to use your computer." : "Computer control is not available here." };
    if (provider && !appFrom) return noAddr();
    return { ok: true, method: "computer", tools: env.screenTools, ...(appFrom ? { from: appFrom } : {}) };
  }
  // 3. Automatic: the connected mailbox, then Resend, then the mail app, then the screen.
  if (order.length) return toMind(order[0], false);
  const readOnly = boxes.find((b) => !b.canSend);
  if (req.reply) return { ok: false, message: readOnly ? `${readOnly.account} is connected read-only, so I cannot reply on that thread. Reconnect it in Apps and allow sending.` : `Replying on a thread needs your mailbox: ${enableStep(env, hosted)}.${mindDown}` };
  if (env.resend && fromAddr) return { ok: true, method: "resend", from: resendFrom, tool: env.resend.tool };
  if (mailAppUsable(env.machine)) return { ok: true, method: "mail_app", machine: env.machine };
  if (env.screenTools.length && !req.draft) return { ok: true, method: "computer", tools: env.screenTools };
  if (env.resend) return { ok: false, message: "Your Resend connection can send this, but it needs a from address on a domain you verified there. Ask which address, then call again with from." };
  return { ok: false, message: `No way to send email is set up for you here${mindDown}.${readOnly ? ` ${readOnly.account} is connected read-only: reconnect it in Apps and allow sending.` : ` To fix it: ${enableStep(env, hosted)}.`}` };
}

// ---------------------------------------------------------------- MIND mail status (cached)

export function parseMailStatus(j: any): MindMail {
  if (!j || typeof j !== "object") return { kind: "failed", reason: "MIND sent back something unreadable for the mail status" };
  const active = typeof j.active_provider === "string" ? j.active_provider : "";
  const boxes: Mailbox[] = [];
  for (const p of ["google", "microsoft"] as Provider[]) {
    const v = j.providers?.[p];
    if (!v?.connected) continue;
    boxes.push({ provider: p, account: oneLineUntrusted(v.account ?? "", 120) || PROVIDER_NAME[p], canSend: v.can_send !== false, primary: p === active });
  }
  if (boxes.length && !boxes.some((b) => b.primary)) boxes[0].primary = true;
  const options = Array.isArray(j.send_options) ? j.send_options.map(String) : [];
  return { kind: "ok", mailboxes: boxes, options };
}

/** The user's MIND mailboxes, read with THEIR key and kept a few minutes (the prompt section and the tool share it). Never throws. */
export class MailStatus {
  private last?: { at: number; v: MindMail };
  private flight?: Promise<MindMail>;
  private client: () => MindClient | undefined;
  private ttlMs: number;
  private now: () => number;
  constructor(client: () => MindClient | undefined, ttlMs = 5 * 60_000, now: () => number = Date.now) { this.client = client; this.ttlMs = ttlMs; this.now = now; }
  peek(): MindMail | undefined { return this.client() ? this.last?.v : { kind: "none" }; }
  async get(force = false, signal?: AbortSignal): Promise<MindMail> {
    const c = this.client();
    if (!c) return { kind: "none" };
    if (!force && this.last && this.now() - this.last.at < (this.last.v.kind === "ok" ? this.ttlMs : 30_000)) return this.last.v;
    if (this.flight) return this.flight;
    this.flight = (async () => {
      let v: MindMail;
      try {
        const raw = await c.call("email", { action: "status" }, signal);
        let j: unknown; try { j = JSON.parse(raw); } catch { j = undefined; }
        v = parseMailStatus(j);
      } catch (e) {
        const st = (e as { status?: number })?.status;
        v = { kind: "failed", reason: st === 401 || st === 403 ? "MIND did not accept the key" : String((e as Error)?.message ?? e).split("\n")[0].slice(0, 120) };
      }
      // A failed read keeps the last good answer (it is more useful than nothing) but is remembered for a short while.
      if (v.kind === "failed" && this.last?.v.kind === "ok") { this.last = { at: this.now() - this.ttlMs + 30_000, v: this.last.v }; return this.last.v; }
      this.last = { at: this.now(), v };
      return v;
    })().finally(() => { this.flight = undefined; });
    return this.flight;
  }
}

// ---------------------------------------------------------------- the mail app

/** Shell-quotes one word for bash. */
export const shq = (s: string): string => `'${String(s).replace(/'/g, `'\\''`)}'`;

const APPLE_SCRIPT = [
  "on run argv",
  "set theSubject to item 1 of argv",
  "set theBody to item 2 of argv",
  "set theSender to item 3 of argv",
  "set theMode to item 4 of argv",
  "tell application \"Mail\"",
  "with timeout of 40 seconds",
  "if (count of accounts) is 0 then error \"DAEBOT_NO_ACCOUNT\"",
  // Mail quietly uses its default account for a sender it does not have, so check first.
  "if theSender is not \"\" then",
  "set knownSender to false",
  "repeat with ac in (get accounts)",
  "try",
  "if (enabled of ac) and ((get email addresses of ac) contains theSender) then set knownSender to true",
  "end try",
  "end repeat",
  "if not knownSender then error \"DAEBOT_NO_SENDER\"",
  "end if",
  "set m to make new outgoing message with properties {subject:theSubject, content:theBody, visible:(theMode is \"draft\")}",
  "if theSender is not \"\" then set sender of m to theSender",
  "repeat with i from 5 to count of argv",
  "set a to item i of argv",
  "if a starts with \"to:\" then",
  "tell m to make new to recipient at end of to recipients with properties {address:(text 4 thru -1 of a)}",
  "else if a starts with \"cc:\" then",
  "tell m to make new cc recipient at end of cc recipients with properties {address:(text 4 thru -1 of a)}",
  "else if a starts with \"bcc:\" then",
  "tell m to make new bcc recipient at end of bcc recipients with properties {address:(text 5 thru -1 of a)}",
  "else if a starts with \"att:\" then",
  "set f to (POSIX file (text 5 thru -1 of a)) as alias",
  "tell content of m to make new attachment with properties {file name:f} at after last paragraph",
  "end if",
  "end repeat",
  "if theMode is \"draft\" then",
  "activate",
  "return \"DAEBOT_DRAFT\"",
  "end if",
  "send m",
  "end timeout",
  "end tell",
  "return \"DAEBOT_SENT\"",
  "end run",
];

export interface MailMsg { to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; attachments: string[]; from?: string; draft?: boolean }

/** The argv for osascript (Apple Mail). Data travels as arguments, never as script text. */
export function appleMailArgv(m: MailMsg): string[] {
  const args = APPLE_SCRIPT.flatMap((l) => ["-e", l]);
  return [...args, "--", m.subject, m.body, m.from ?? "", m.draft ? "draft" : "send",
    ...m.to.map((a) => `to:${a}`), ...m.cc.map((a) => `cc:${a}`), ...m.bcc.map((a) => `bcc:${a}`), ...m.attachments.map((p) => `att:${p}`)];
}

/** One bash line for a Mac: refuses before touching Mail when Mail has no account (Mail then shows its setup sheet and AppleScript hangs). */
export function appleMailCommand(m: MailMsg): string {
  const check = "if ! defaults read com.apple.mail AccountOrdering 2>/dev/null | grep -v 'local://' | grep -q '://'; then echo DAEBOT_NO_ACCOUNT; exit 3; fi";
  return `${check}; osascript ${appleMailArgv(m).map(shq).join(" ")}`;
}

/** The PowerShell for classic Outlook on Windows (COM). The message travels gzip+base64 inside the script, never as code. */
export function outlookScript(m: MailMsg): string {
  const data = gzipSync(Buffer.from(JSON.stringify({ to: m.to, cc: m.cc, bcc: m.bcc, subject: m.subject, body: m.body, attachments: m.attachments, from: m.from ?? "", draft: !!m.draft }), "utf8")).toString("base64");
  return [
    "$ErrorActionPreference = 'Stop'",
    `$z = [Convert]::FromBase64String('${data}')`,
    "$ms = New-Object IO.MemoryStream(,$z); $gz = New-Object IO.Compression.GZipStream($ms, [IO.Compression.CompressionMode]::Decompress)",
    "$d = (New-Object IO.StreamReader($gz, [Text.Encoding]::UTF8)).ReadToEnd() | ConvertFrom-Json",
    "try { $o = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch { try { $o = New-Object -ComObject Outlook.Application } catch { 'DAEBOT_NO_OUTLOOK'; exit 3 } }",
    "if ($o.Session.Accounts.Count -lt 1) { 'DAEBOT_NO_ACCOUNT'; exit 3 }",
    "$m = $o.CreateItem(0)",
    "$m.To = ($d.to -join ';'); if ($d.cc) { $m.CC = ($d.cc -join ';') }; if ($d.bcc) { $m.BCC = ($d.bcc -join ';') }",
    "$m.Subject = $d.subject; $m.Body = $d.body",
    "foreach ($a in $d.attachments) { [void]$m.Attachments.Add([string]$a) }",
    "if ($d.from) { $acct = $null; foreach ($x in $o.Session.Accounts) { if ($x.SmtpAddress -ieq $d.from) { $acct = $x } }; if (-not $acct) { 'DAEBOT_NO_SENDER'; exit 3 }; $m.SendUsingAccount = $acct }",
    "if ($d.draft) { $m.Save(); $m.Display(); 'DAEBOT_DRAFT' } else { $m.Send(); 'DAEBOT_SENT' }",
  ].join("\n");
}

/** powershell.exe -EncodedCommand (UTF-16LE base64): one command line that works from cmd, PowerShell or Git Bash. */
export function outlookCommand(m: MailMsg): string {
  return `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${Buffer.from(outlookScript(m), "utf16le").toString("base64")}`;
}
const WINDOWS_CMD_MAX = 30_000;

/** What the mail app said, in words the user can act on. */
export function mailAppOutcome(out: string, ok: boolean, app: string, m: MailMsg): ToolResult {
  const who = [...m.to, ...m.cc].join(", ") + (m.bcc.length ? ` (bcc ${m.bcc.join(", ")})` : "");
  if (/DAEBOT_SENT/.test(out)) return { ok: true, output: `Sent with ${app}${m.from ? ` from ${m.from}` : " (its default account)"} to ${who}. It goes out from that app's Outbox; Sent shows it once delivered. ${SENT_NOTE}` };
  if (/DAEBOT_DRAFT/.test(out)) return { ok: true, output: `Opened a compose window in ${app} to ${who}, filled in and NOT sent: the user reviews it and clicks Send.` };
  if (/DAEBOT_NO_ACCOUNT/.test(out)) return { ok: false, output: `NOT SENT: ${app} has no email account set up on this computer. Add one in the app, or connect Gmail or Outlook in Apps > Connectors.` };
  if (/DAEBOT_NO_OUTLOOK/.test(out)) return { ok: false, output: "NOT SENT: classic Outlook is not installed on this PC (the new Outlook cannot be driven). Connect Gmail or Outlook in Apps > Connectors instead." };
  if (/DAEBOT_NO_SENDER/.test(out)) return { ok: false, output: `NOT SENT: ${app} has no account for ${m.from}.` };
  if (/-1743|not authori[sz]ed|Not allowed to send Apple events/i.test(out)) return { ok: false, output: `NOT SENT: macOS has not allowed Daebot to control Mail. System Settings > Privacy & Security > Automation > Daebot: turn on Mail, then ask again.` };
  if (/-1712|timed out|timeout/i.test(out)) return { ok: false, output: `NOT SENT: ${app} did not answer in time (it may be showing a dialog or waiting for a permission prompt). Nothing was sent.` };
  return { ok: false, output: `NOT SENT: ${app} failed: ${oneLineUntrusted(out, 240) || (ok ? "no answer" : "unknown error")}` };
}

type Exec = (file: string, args: string[], timeoutMs: number) => Promise<{ ok: boolean; out: string }>;
const execLocal: Exec = (file, args, timeoutMs) => new Promise((res) => {
  execFile(file, args, { timeout: timeoutMs, maxBuffer: 1 << 20, windowsHide: true }, (err, stdout, stderr) => {
    const killed = !!(err as { killed?: boolean } | null)?.killed;
    res({ ok: !err, out: `${stdout ?? ""}${stderr ?? ""}${killed ? " timed out" : ""}`.trim() });
  });
});

// ---------------------------------------------------------------- the tool

export interface SendEmailDeps {
  /** The signed-in user's main MIND client (their key), or undefined when this runtime has none. */
  mind?(): MindClient | undefined;
  status: MailStatus;
  /** The user's connected Resend send tool (an MCP tool), when there is one. */
  resend?(): Tool | undefined;
  /** "mac" / "windows" / "other" for a local engine; undefined on hosted (no machine of its own). */
  localOs?: "mac" | "windows" | "other";
  /** Screen and browser tools this session offers (computer, app, browser; the desktop_* ones are added per turn). */
  screenTools?(): string[];
  hosted?: boolean;
  /** A bot session: draft only. */
  readOnly?: boolean;
  exec?: Exec;
  blockedDomains?: readonly string[];
}

const ACTIONS = ["send", "draft", "methods"] as const;
// No action: a draft when the call has a recipient and a body, "incomplete" when it has some mail fields, else methods. Never a send.
const actionOf = (a: Record<string, unknown> | undefined): string => inferMailAction(a, "methods", "draft");
export function sendEmailClass(args: Record<string, unknown> | undefined): ToolClass {
  const a = actionOf(args);
  return a === "methods" || a === "incomplete" ? "read" : a === "draft" ? "write" : "outward";
}
const list = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" && v.trim() ? v.split(/[,;]/) : []).map((x) => String(x).trim()).filter(Boolean);
const KNOWN_FIELDS = new Set<string>(["action", "to", "cc", "bcc", "subject", "body_text", "from", "via", "attachments", "html", ...BODY_ALIASES, ...ID_KEYS]);
/** Other names models use for the sending account. */
const ACCOUNT_FIELD = /from|sender|account|mailbox|provider|route|method|identity/i;
const MAX_ATTACH_BYTES = 3 * 1024 * 1024;
const RESEND_INLINE_MAX = 600 * 1024;

/** The machine this turn can reach: the desktop engine's own, or the user's computer through the desktop app relay. */
function machineFor(d: SendEmailDeps, ctx: ToolContext): Machine | undefined {
  if (d.localOs) return { where: "local", os: d.localOs };
  if (ctx.capabilities?.includes("desktop") && ctx.device) return { where: "desktop" };
  return undefined;
}
function screenFor(d: SendEmailDeps, ctx: ToolContext): string[] {
  const local = d.screenTools?.() ?? [];
  const relay = ctx.capabilities?.includes("desktop") && ctx.device ? ["desktop_computer", "desktop_app"] : [];
  return [...new Set([...local, ...relay])];
}

export async function routeEnv(d: SendEmailDeps, ctx: ToolContext, force = false): Promise<RouteEnv> {
  const r = d.resend?.();
  return { mind: await d.status.get(force, ctx.signal), ...(r ? { resend: { tool: r.spec.name } } : {}), machine: machineFor(d, ctx), screenTools: screenFor(d, ctx) };
}

/** methods: what this user can send with right now, here. */
export function methodsReport(env: RouteEnv, hosted: boolean, readOnly: boolean): string {
  const lines: string[] = [];
  if (env.mind.kind === "ok") {
    for (const b of env.mind.mailboxes) lines.push(`- ${PROVIDER_NAME[b.provider]}: ${b.account}${b.primary ? " (primary, the default)" : ""}${b.canSend ? "" : ", connected read-only (reconnect in Apps to send)"}. Through MIND; replies keep the thread; cc, bcc and attachments.`);
    if (!env.mind.mailboxes.length) lines.push("- No mailbox is connected in MIND (Apps > Connectors > Google or Microsoft 365).");
  } else if (env.mind.kind === "failed") lines.push(`- Your MIND mailboxes could not be read right now (${oneLineUntrusted(env.mind.reason, 100)}).`);
  lines.push(env.resend ? `- Resend: connected (${env.resend.tool}); sends from an address on a domain verified in your Resend account.` : "- Resend: not connected (Apps > Connectors > Resend).");
  const m = env.machine;
  lines.push(m ? `- Mail app: ${machineName(m)}${m.where === "local" && m.os === "other" ? " is not available on this computer" : ""}.` : `- Mail app on your computer: not attached here${hosted ? " (open this chat in the Daebot desktop app)" : ""}.`);
  lines.push(env.screenTools.length ? `- Computer control: ${env.screenTools.join(", ")} can compose in a signed-in webmail tab (Gmail, Outlook on the web) as a last resort.` : "- Computer control: not available in this chat.");
  const pick = planRoute({}, env, hosted);
  const head = readOnly ? "This bot can only save drafts; the user sends them." : pick.ok ? `Default route now: ${pick.method === "mind" ? `${PROVIDER_NAME[pick.provider]} (${pick.account}) through MIND` : pick.method === "mail_app" ? machineName(pick.machine) : pick.method === "computer" ? "computer control of a webmail tab" : "Resend"}.` : `No route works right now: ${pick.message}`;
  return `Ways to send email for this user here:\n${lines.join("\n")}\n${head}`;
}

/** The real send_email tools (made here). The staff tier lets exactly these through, never another tool that happens to share the name. */
const OWN_MAIL = new WeakSet<object>();
export const isOwnMailTool = (t: object): boolean => OWN_MAIL.has(t);

export function createSendEmailTool(d: SendEmailDeps): Tool {
  const t = buildSendEmailTool(d);
  OWN_MAIL.add(t);
  return t;
}

function buildSendEmailTool(d: SendEmailDeps): Tool {
  const exec = d.exec ?? execLocal;
  const blocked = d.blockedDomains ?? blockedMailDomains();
  const actions = d.readOnly ? ["draft", "methods"] : [...ACTIONS];
  return {
    class: "outward",
    classFor: sendEmailClass,
    spec: {
      name: SEND_EMAIL,
      description:
        "Send an email for the user: the ONE way to send. It picks the route itself and the result says which account or app it used: the account the user named (from / via), else their primary connected mailbox in MIND (Gmail or Outlook), " +
        "then any other connected mailbox, then their Resend connection, then the mail app on their computer (Apple Mail / Outlook), then computer control of a signed-in webmail tab. " +
        (d.readOnly ? "This bot session can only draft (action draft); the user sends. " : "action send SENDS a real email: the user is shown the exact recipients and text and must say go, every time. Use it when the user said send (\"send it\" after a draft you wrote means send that draft); never send unasked. ") +
        "action draft saves a NEW email in their mailbox's Drafts (or opens a filled compose window in the mail app) and sends nothing. action methods lists every way this user can send right now. " +
        "Reply on a thread with reply_to_message_id (an id from mind_mail inbox/search/thread): only the MIND mailbox route keeps the thread. attachments are file paths on the computer that runs the route. " +
        "If it says no route is available, tell the user that and the one step it names; do not try a browser, osascript or the screen yourself instead.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: actions, description: "send (only when the user said send), draft, or methods" },
          to: { type: "array", items: { type: "string" }, description: "recipient addresses (a reply may leave it empty: it goes to the thread)" },
          another: { type: "boolean", description: "draft: true only when the user wants a second draft beside one that exists" },
          cc: { type: "array", items: { type: "string" } },
          bcc: { type: "array", items: { type: "string" } },
          subject: { type: "string" },
          body_text: { type: "string", description: "the plain-text body, exactly as it should go out" },
          reply_to_message_id: { type: "string", description: "the message this answers; keeps the thread (MIND mailbox route only)" },
          from: { type: "string", description: "only when the user named the sending account: an address (me@x.com) or a word (\"my Outlook\", \"Gmail\")" },
          via: { type: "string", enum: ["auto", "gmail", "outlook", "mind", "resend", "mail_app", "computer"], description: "only when the user named a route; default auto" },
          attachments: { type: "array", items: { type: "string" }, description: "absolute file paths on the computer that runs the route (3 MB in all for the mailbox route)" },
        },
        required: ["action"],
      },
    },
    async run(rawArgs, ctx) {
      const args = normalizeMailArgs(rawArgs);
      const action = actionOf(rawArgs);
      if (action === "incomplete") return { ok: false, output: `send_email: no action given and this is not a complete draft (it needs to and body_text). Nothing was sent or saved. ${draftExample("send_email", "draft")} (use "send" only when the user said send).` };
      if (!(ACTIONS as readonly string[]).includes(action)) return { ok: false, output: `send_email: action must be one of ${actions.join(", ")}` };
      if (!actions.includes(action)) return { ok: false, output: "send_email: this session cannot send email. Save it as a draft (action draft) for the user to review and send." };
      const env = await routeEnv(d, ctx, action === "methods");
      if (action === "methods") return { ok: true, output: methodsReport(env, !!d.hosted, !!d.readOnly) };

      const str = (k: string): string => (typeof args[k] === "string" ? (args[k] as string).trim() : "");
      const to = list(args.to), cc = list(args.cc), bcc = list(args.bcc), files = list(args.attachments);
      const replyTo = str("reply_to_message_id");
      const body = typeof args.body_text === "string" ? args.body_text : "";
      const all = [...to, ...cc, ...bcc];
      const bad = all.find((a) => !EMAIL.test(bare(a) ? bare(a) : a) || !bare(a));
      if (bad) return { ok: false, output: `send_email: "${oneLineUntrusted(bad, 60)}" is not a plain email address` };
      if (!to.length && !replyTo) return { ok: false, output: `send_email needs to (recipient addresses), or reply_to_message_id for a reply. ${draftExample("send_email", action)}` };
      if (all.length > 20) return { ok: false, output: "send_email: at most 20 recipients" };
      const hit = all.find((a) => blockedAddress(a, blocked));
      if (hit) return { ok: false, output: `send_email: refused, ${oneLineUntrusted(hit, 80)} is in a domain the user blocked. Do not retry with another address at that domain.` };
      if (!replyTo && !str("subject")) return { ok: false, output: `send_email needs a subject. ${draftExample("send_email", action)}` };
      if (!body.trim()) return { ok: false, output: `send_email needs body_text (the whole email text). ${draftExample("send_email", action)}` };
      if (body.length > 20_000 || str("subject").length > 300) return { ok: false, output: "send_email: the subject or body is too long" };
      if (files.length > 10 || files.some((p) => !isAbsolute(p) && !/^[A-Za-z]:[\\/]/.test(p))) return { ok: false, output: "send_email: attachments must be absolute file paths (10 at most)" };

      // An account in a shape or field this tool does not read must never turn into "the default account".
      const named = (v: unknown): boolean => v !== undefined && v !== null && !(typeof v === "string" && NONE.test(v.trim()));
      const account = (k: string, v: unknown): boolean => ACCOUNT_FIELD.test(k) || /@/.test(typeof v === "string" ? v : JSON.stringify(v) ?? "") || (typeof v === "string" && (!!namedRoute(v).provider || !!namedRoute(v).method));
      const stray = Object.keys(args).filter((k) => named(args[k]) && (k === "from" || k === "via" ? typeof args[k] !== "string" : !KNOWN_FIELDS.has(k) && account(k, args[k])));
      if (stray.length) {
        const boxes = env.mind.kind === "ok" ? env.mind.mailboxes.map((b) => `${b.account} (${PROVIDER_NAME[b.provider]})`).join(", ") : "";
        return { ok: false, output: `NOT SENT. Name the sending account in from, as plain text (one address or a word like "my Outlook"); ${stray.map((k) => oneLineUntrusted(k, 40)).join(", ")} was not read. Connected: ${boxes || "none"}.` };
      }

      const route = planRoute({ via: str("via"), from: str("from"), reply: !!replyTo, attachments: files.length, draft: action === "draft" }, env, !!d.hosted);
      if (!route.ok) return { ok: false, output: `NOT SENT. ${route.message}` };
      const msg: MailMsg = { to, cc, bcc, subject: str("subject"), body, attachments: files, draft: action === "draft" };

      if (route.method === "mind") {
        const c = d.mind?.();
        if (!c) return { ok: false, output: "NOT SENT: this session has no MIND connection." };
        let atts: { filename: string; content_base64: string }[] = [];
        if (files.length) {
          if (action === "draft") return { ok: false, output: "send_email draft: attachments are not saved on mailbox drafts. Draft without them, or send." };
          if (d.hosted) return { ok: false, output: "NOT SENT: attachments for the mailbox route must be files on the computer running Daebot, and this chat runs on daebot.live. Use via mail_app from the Daebot desktop app, or send without the attachment." };
          const r = await readAttachments(files, MAX_ATTACH_BYTES);
          if (typeof r === "string") return { ok: false, output: `NOT SENT: ${r}` };
          atts = r;
        }
        // Pin the mailbox whenever MIND takes it (the primary may have changed since the status was read); an older MIND only sends from the primary.
        const opts = env.mind.kind === "ok" ? env.mind.options : [];
        const provider = opts.includes("provider") ? route.provider : undefined;
        if (bcc.length && !opts.includes("bcc")) return { ok: false, output: "NOT SENT: MIND's mail server cannot Bcc yet. Put the address in to or cc, or leave it out." };
        const base: Record<string, unknown> = { ...(provider ? { provider } : {}) };
        try {
          if (action === "draft") {
            const twin = replyTo || rawArgs.another === true ? undefined : await twinDraft((q) => c.call("email", { action: "drafts", q }, ctx.signal), to, msg.subject);
            if (twin) return { ok: false, output: twin };
            const j = parseJ(await c.call("email", { action: "save_draft", ...base, ...(replyTo ? { message_id: replyTo } : {}), ...(to.length ? { to } : {}), ...(cc.length ? { cc } : {}), ...(bcc.length ? { bcc } : {}), ...(msg.subject ? { subject: msg.subject } : {}), body_text: body }, ctx.signal));
            const id = oneLineUntrusted(j?.draft ?? j?.draft_id ?? "", 120);
            return { ok: true, output: `Saved a draft in ${route.account} (${PROVIDER_NAME[route.provider]})${id ? `, draft id ${id}` : ""}. Nothing was sent: the user reviews and sends it.` };
          }
          const j = parseJ(await c.call("email", { action: "send", ...base, to, ...(cc.length ? { cc } : {}), ...(bcc.length ? { bcc } : {}), subject: msg.subject, body_text: body, ...(replyTo ? { reply_to_message_id: replyTo } : {}), ...(atts.length ? { attachments: atts } : {}) }, ctx.signal));
          const sentFrom = j?.account ? oneLineUntrusted(j.account, 120) : route.account;
          const sentVia = j?.provider === "google" || j?.provider === "microsoft" ? (j.provider as Provider) : route.provider;
          // The sent message's ids, when MIND returns them: proof it went, and what a later thread read can use (search may not cover Sent).
          const ids = sentIds(j);
          if (provider && j && typeof j === "object" && j.provider && j.provider !== provider) return { ok: true, output: `Sent, but MIND reports it went from ${sentFrom} (${PROVIDER_NAME[sentVia]}), not ${route.account}. Tell the user.${ids} ${SENT_NOTE}` };
          return { ok: true, output: `Sent from ${sentFrom} (${PROVIDER_NAME[sentVia]} via MIND) to ${[...to, ...cc].join(", ") || "the thread"}${bcc.length ? `, bcc ${bcc.join(", ")}` : ""}${replyTo ? ", as a reply on the thread" : ""}${atts.length ? `, with ${atts.length} attachment${atts.length === 1 ? "" : "s"}` : ""}.${ids} ${SENT_NOTE}` };
        } catch (e) {
          const st = (e as { status?: number })?.status;
          const m = String((e as Error)?.message ?? e);
          if (st === 409 || /mailbox_not_connected/.test(m)) { d.status.get(true).catch(() => {}); return { ok: false, output: `NOT SENT: ${route.account} is not connected any more. Reconnect it in Apps > Connectors.` }; }
          if (st === 403 && /send_not_permitted/.test(m)) return { ok: false, output: `NOT SENT: ${route.account} is connected without send permission. Reconnect it in Apps and allow sending.` };
          if (st === 401 || st === 403) return { ok: false, output: "NOT SENT: MIND did not accept your key. Sign in again." };
          return { ok: false, output: `NOT SENT (or not confirmed): MIND answered ${oneLineUntrusted(m.split("\n")[0], 200)}. Check Sent in ${route.account} before trying again.` };
        }
      }

      if (route.method === "resend") {
        if (action === "draft") return { ok: false, output: "Resend sends right away and keeps no drafts. Use the mailbox route for a draft, or send." };
        const t = d.resend?.();
        if (!t) return { ok: false, output: "NOT SENT: the Resend connection is gone. Reconnect it in Apps." };
        const resArgs: Record<string, unknown> = { to, subject: msg.subject, text: body, from: route.from, context: "an agent sending a message the user approved" };
        if (cc.length) resArgs.cc = cc;
        if (bcc.length) resArgs.bcc = bcc;
        if (files.length) {
          if (d.hosted) return { ok: false, output: "NOT SENT: attachments from your computer cannot go through Resend from daebot.live. Send without them, or use the mail app from the desktop app." };
          const r = await readAttachments(files, RESEND_INLINE_MAX);
          if (typeof r === "string") return { ok: false, output: `NOT SENT: ${r} (Resend takes about 600 KB inline)` };
          resArgs.attachments = r.map((a) => ({ filename: a.filename, content: a.content_base64 }));
        }
        const r = await t.run(resArgs, ctx);
        return r.ok
          ? { ok: true, output: `Sent with Resend from ${oneLineUntrusted(route.from, 120)} to ${[...to, ...cc].join(", ")}${bcc.length ? `, bcc ${bcc.join(", ")}` : ""}. Resend said: ${oneLineUntrusted(r.output, 300)} ${SENT_NOTE}` }
          : { ok: false, output: `NOT SENT: Resend refused: ${oneLineUntrusted(r.output, 300)}` };
      }

      if (route.method === "mail_app") {
        if (route.from) msg.from = route.from;
        const mc = route.machine;
        if (mc.where === "local") {
          if (mc.os === "mac") { const r = await exec("/bin/bash", ["-c", appleMailCommand(msg)], 60_000); return mailAppOutcome(r.out, r.ok, "Apple Mail", msg); }
          if (mc.os === "windows") {
            const cmd = outlookScript(msg);
            const r = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(cmd, "utf16le").toString("base64")], 60_000);
            return mailAppOutcome(r.out, r.ok, "Outlook", msg);
          }
          return { ok: false, output: "NOT SENT: this computer has no mail app Daebot can drive." };
        }
        // The user's computer through the desktop app (MIND Cloud turn): its own bash runs the same command there.
        const call = async (command: string, timeout = 30): Promise<{ ok: boolean; out: string }> => {
          const rep = await ctx.device!.call({ tool: "desktop", op: "bash", args: { command, timeout } }, { timeoutMs: (timeout + 20) * 1000, signal: ctx.signal });
          if (!rep.ok) return { ok: false, out: rep.code === "timeout" ? "timed out" : rep.error };
          const res = rep.result as { ok?: boolean; output?: string } | null;
          return { ok: !!res?.ok, out: String(res?.output ?? "") };
        };
        const os = await call("uname -s", 15);
        if (!os.ok && /^timed out$/.test(os.out)) return { ok: false, output: "NOT SENT: your computer did not answer. Check that the Daebot desktop app is open there, then ask again." };
        const mac = /darwin/i.test(os.out);
        if (route.app && route.app !== (mac ? "mac" : "windows")) return { ok: false, output: `NOT SENT. ${wrongApp(route.app)}` };
        if (mac) { const r = await call(appleMailCommand(msg), 60); return mailAppOutcome(r.out, r.ok, "Apple Mail", msg); }
        const cmd = outlookCommand(msg);
        if (cmd.length > WINDOWS_CMD_MAX) return { ok: false, output: "NOT SENT: this message is too long for the Outlook app route. Shorten it, or connect Gmail or Outlook in Apps > Connectors." };
        const r = await call(cmd, 60);
        return mailAppOutcome(r.out, r.ok, "Outlook", msg);
      }

      // computer: nothing is sent by this tool; the model composes it on screen with exactly these fields. A draft was never approved for sending.
      const draft = action === "draft";
      return {
        ok: false,
        output: [
          draft
            ? "NOT SAVED YET: this draft goes through the screen. The user has NOT approved sending it: compose it and leave it unsent."
            : "NOT SENT YET: this one goes through the screen. The user already approved exactly this email; send exactly it and nothing else.",
          `Use ${route.tools.join(" or ")}: open the user's signed-in webmail (mail.google.com or outlook.office.com) in a browser tab, compose a new message, fill ${route.from ? `From: ${route.from}; ` : ""}To: ${to.join(", ")}${cc.length ? `; Cc: ${cc.join(", ")}` : ""}${bcc.length ? `; Bcc: ${bcc.join(", ")}` : ""}; Subject: ${msg.subject}; the body exactly as ${draft ? "written in this call" : "approved"}${files.length ? `; attach ${files.join(", ")}` : ""}; ${draft ? "do NOT click Send: leave it in Drafts for the user" : "click Send, then check Sent"}.`,
          ...(route.from ? [`It must go from ${route.from}. If that account is not the one signed in, stop and tell the user; never use another account.`] : []),
          "If no webmail is signed in, stop and tell the user: connect Gmail or Outlook in Apps > Connectors (the reliable route).",
        ].join("\n"),
      };
    },
  };
}

function parseJ(raw: string): any { try { return JSON.parse(raw); } catch { return undefined; } }
/** " Message id X, thread id Y." from a MIND send answer (either may be missing), or "". */
export function sentIds(j: any): string {
  if (!j || typeof j !== "object") return "";
  const pick = (...v: unknown[]): string => { const x = v.find((y) => typeof y === "string" && y.trim() || typeof y === "number"); return x === undefined ? "" : oneLineUntrusted(String(x), 120); };
  const msg = pick(j.message_id, j.messageId, j.id, j.sent?.id), thread = pick(j.thread_id, j.threadId, j.sent?.threadId, j.sent?.thread_id);
  return msg || thread ? ` ${[msg ? `Message id ${msg}` : "", thread ? `thread id ${thread}` : ""].filter(Boolean).join(", ")}.` : "";
}

async function readAttachments(paths: string[], maxTotal: number): Promise<{ filename: string; content_base64: string }[] | string> {
  const out: { filename: string; content_base64: string }[] = [];
  let total = 0;
  for (const p of paths) {
    try {
      const s = await stat(p);
      if (!s.isFile()) return `${p} is not a file`;
      total += s.size;
      if (total > maxTotal) return `the attachments are too large (${Math.round(maxTotal / 1024)} KB in all)`;
      out.push({ filename: basename(p), content_base64: (await readFile(p)).toString("base64") });
    } catch { return `cannot read ${p}`; }
  }
  return out;
}

// ---------------------------------------------------------------- what the model is told

export interface EmailFacts {
  /** send_email is offered this turn. */
  offered: boolean;
  readOnly: boolean;
  hosted: boolean;
  mind: MindMail | undefined;
  /** Name of the connected Resend server, if any. */
  resend?: string;
  /** "mac" / "windows" / "other" on a local engine; "desktop" when this turn has the user's computer attached; undefined = none. */
  machine?: "mac" | "windows" | "other" | "desktop";
  screenTools: string[];
}

/** "## Sending email" and "## Controlling the computer": built from what THIS user has connected on THIS surface, never a static list. */
export function emailCapabilityLines(f: EmailFacts): string[] {
  if (!f.offered) return [];
  const out = ["## Sending email"];
  if (f.readOnly) out.push("You can draft emails (send_email action draft saves one in the user's mailbox), never send: the user sends.");
  else out.push("Send every email with send_email. It picks the route and says which account it used: say that in your reply. When the user says send (\"send it\" after a draft you wrote), call send_email with that exact draft; the approval card shows them the recipients and text. Never try osascript, a browser or the screen first when send_email has a route.");
  const routes: string[] = [];
  const m = f.mind;
  if (m?.kind === "ok") {
    for (const b of m.mailboxes) routes.push(`${PROVIDER_NAME[b.provider]} ${b.account}${b.primary ? " (primary: the default)" : ""}${b.canSend ? "" : " (read-only: needs a reconnect in Apps to send)"}`);
  } else if (m?.kind === "failed") routes.push("your MIND mailboxes (could not be read just now; send_email reads them again)");
  if (f.resend) routes.push(`Resend (${oneLineUntrusted(f.resend, 40)}; needs a from address on a domain verified in Resend)`);
  if (f.machine === "mac") routes.push("Apple Mail on this Mac (when it has an account)");
  else if (f.machine === "windows") routes.push("classic Outlook on this PC");
  else if (f.machine === "desktop") routes.push("the mail app on the user's computer (Apple Mail or Outlook, through the desktop app)");
  if (f.screenTools.length) routes.push(`computer control of a signed-in webmail tab (${f.screenTools.join(", ")}), last resort`);
  out.push(routes.length ? `Routes this user has here, in the order send_email tries them: ${routes.join("; ")}.` : "This user has no way to send email here yet.");
  const hasMailbox = m?.kind === "ok" && m.mailboxes.some((b) => b.canSend);
  if (!hasMailbox && !f.readOnly) out.push(`If they ask to send: say plainly it cannot go out yet and the one step: connect Gmail (Google) or Outlook (Microsoft 365) in Apps > Connectors${f.hosted && !f.machine ? ", or open this chat in the Daebot desktop app to use their computer's mail app" : ""}.`);
  out.push("A named account wins (\"from my Outlook\": from \"outlook\"); it never falls back to another account. Replies keep the thread only through the mailbox route (reply_to_message_id from mind_mail). A NEW draft: send_email action draft. A draft that already exists: mind_mail action drafts finds it and action edit_draft changes it in place (one call when the user names it: action edit_draft, draft \"invoice to Sam\", edits with find and replace); never make a second draft and never ask the user to paste a line. cc, bcc and attachments (file paths) are supported. send_email action methods lists all of this live: use it when the user asks how you can send email.");
  out.push("", "## Controlling the computer");
  if (f.machine === "desktop") out.push("This turn has the user's own computer attached through the Daebot desktop app: desktop_computer and desktop_app drive its apps and screen (they need the app's Accessibility and Screen Recording permissions). Prefer a connector or send_email first.");
  else if (f.machine === "mac" || f.machine === "windows") out.push(f.screenTools.some((t) => t === "computer" || t === "app") ? `You run on the user's ${f.machine === "mac" ? "Mac" : "PC"}: the computer and app tools drive its screen and apps (the app needs Accessibility and Screen Recording permissions). Use them last, after connectors and send_email.` : "Computer control is switched off on this computer.");
  else if (f.screenTools.includes("browser")) out.push("No computer is attached to this chat (it runs on daebot.live). You have a cloud browser (browser) for web pages, with its own sign-ins, not the user's. To control their own computer they open this chat in the Daebot desktop app (Mac or Windows).");
  else out.push("No computer is attached to this chat (it runs on daebot.live), so you cannot control a computer here. Say so plainly if asked: open this chat in the Daebot desktop app (Mac or Windows) to use their computer.");
  return out;
}
