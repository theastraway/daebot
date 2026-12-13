// The iOS Simulator for web users (daebot.live). Nothing runs on the hosted server: each simulator action becomes a
// remote-hub job for a Mac build host, the way a Windows desktop already hands simulator jobs to a paired Mac
// (simulator-remote.ts). The Mac runs it (tools/simulator.ts runSimulatorJob) and posts the result back; this file
// waits for it so the agent gets an answer (and the screenshot) in the same turn.
//
// Which Mac:
//   1. the user's own paired Mac (a Daebot Mac app signed in to the same MIND account), always;
//   2. otherwise, for admins and the owner only, the shared build host: DAEBOT_SIM_HOST_USER (a MIND username, e.g. the
//      owner, whose Mac app is signed in on this deployment). A non-admin user never sees, names, or reaches that Mac.
//   3. otherwise none: the honest state is "available on the Mac app".

import type { RemoteHub, RemoteJob } from "../remote/hub.ts";
import type { AgentEvent, Tool, ToolClass, ToolResult } from "../types.ts";
import { pairedMac, REMOTE_SIM_ACTIONS, TAB_SIM_ACTIONS } from "./simulator-remote.ts";
import { catalogFromList, sanitizeCatalog } from "./simulator-catalog.ts";
import type { SimCatalog } from "./simulator-catalog.ts";
import type { PairedMac } from "./simulator-remote.ts";
import { fail } from "../tools/util.ts";
import { quoteUntrusted } from "../tools/untrusted.ts";

export const MSG_WEB_NO_HOST = "The iOS Simulator runs on a Mac. It is available in the Daebot Mac app: open this chat there, or sign in to the Daebot Mac app with this MIND account so web chats can use that Mac.";
export const MSG_HOST_OFFLINE = (name: string) => `The Mac that runs the iOS Simulator (${name}) is offline. Open the Daebot app on it and try again.`;

export interface SimHost {
  /** The hub owner whose device runs the job (the user, or the shared build host's account). */
  owner: string;
  mac: PairedMac;
  /** true = the shared admin build host, not the user's own Mac. */
  shared: boolean;
}

export interface SimHostPolicy {
  /** The signed-in user's hub id. */
  userId: string;
  /** Admin or owner: may use the shared build host. */
  admin: boolean;
  /** Hub id of DAEBOT_SIM_HOST_USER, when that account exists on this deployment. */
  sharedOwner?: string;
}

/** The Mac this user's simulator jobs go to, or undefined. The user's own Mac wins; only admins fall back to the shared host. */
export function simHostFor(hub: Pick<RemoteHub, "devices">, p: SimHostPolicy): SimHost | undefined {
  const own = pairedMac(hub.devices(p.userId));
  if (own) return { owner: p.userId, mac: own, shared: false };
  if (!p.admin || !p.sharedOwner || p.sharedOwner === p.userId) return undefined;
  const mac = pairedMac(hub.devices(p.sharedOwner));
  return mac ? { owner: p.sharedOwner, mac, shared: true } : undefined;
}

// ---- waiting for a job's result: deviceJobEvents (gateway) feeds this.

interface Waiter { events: AgentEvent[]; resolve: (r: { error?: string; events: AgentEvent[] }) => void; timer: NodeJS.Timeout }
const waiters = new Map<string, Waiter>();

export function awaitSimJob(jobId: string, timeoutMs: number, signal?: AbortSignal): Promise<{ error?: string; events: AgentEvent[]; timedOut?: boolean }> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { const w = waiters.get(jobId); waiters.delete(jobId); resolve({ events: w?.events ?? [], timedOut: true }); }, timeoutMs);
    timer.unref?.();
    waiters.set(jobId, { events: [], resolve: (r) => { clearTimeout(timer); waiters.delete(jobId); resolve(r); }, timer });
    signal?.addEventListener("abort", () => { const w = waiters.get(jobId); if (w) w.resolve({ error: "stopped", events: w.events }); }, { once: true });
  });
}

/** true when the job is a simulator job someone is waiting on (its events are consumed here). */
export function feedSimJob(jobId: string, events: unknown[], done: boolean, error?: string): boolean {
  const w = waiters.get(jobId);
  if (!w) return false;
  for (const ev of events.slice(0, 100)) if (ev && typeof ev === "object" && typeof (ev as { type?: unknown }).type === "string") w.events.push(ev as AgentEvent);
  if (done) w.resolve({ error, events: w.events });
  return true;
}

const JPEG_DATA = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/;

/** The tool result from the Mac's events: its output text (untrusted: an app's UI text can say anything) and any picture. */
export function resultFromEvents(r: { error?: string; events: AgentEvent[]; timedOut?: boolean }, mac: PairedMac, shared: boolean): ToolResult {
  const where = shared ? "the shared Mac build host" : `your Mac "${mac.name}"`;
  if (r.timedOut) return fail(`The simulator job did not finish in time on ${where}. It may still be running there.`);
  const end = [...r.events].reverse().find((e) => e.type === "toolEnd") as (AgentEvent & { preview?: string; images?: unknown }) | undefined;
  const notice = [...r.events].reverse().find((e) => e.type === "notice") as (AgentEvent & { text?: string }) | undefined;
  const text = String(notice?.text ?? end?.preview ?? r.error ?? "").slice(0, 2000);
  const images = Array.isArray(end?.images) ? (end!.images as unknown[]).filter((x): x is string => typeof x === "string" && x.length < 3_000_000 && JPEG_DATA.test(x)).slice(0, 1) : [];
  if (r.error) return fail(`On ${where}: ${String(r.error).slice(0, 300)}`);
  const out = quoteUntrusted(`iOS Simulator on ${where}`, text || "done", 4000);
  return { ok: true, output: out, ...(images.length ? { images } : {}), meta: { host: shared ? "shared" : mac.name } };
}

export interface HostedSimRouter {
  /** Runs one action on this user's Mac host. */
  run(sessionId: string, action: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult>;
}

/** Enqueue one action for the host Mac and wait for it. */
export async function runOnHost(hub: Pick<RemoteHub, "enqueue">, host: SimHost, req: { sessionId: string; action: string; args: Record<string, unknown> }, o: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<ToolResult> {
  const action = req.action;
  if (action === "erase") return fail("Erasing a simulator is irreversible, so it is never sent from the web. Do it in the Daebot Mac app.");
  if (!TAB_SIM_ACTIONS.includes(action)) return fail(`unknown simulator action: ${String(action).slice(0, 40)}`);
  if (!host.mac.online) return fail(host.shared ? "The shared Mac build host is offline right now." : MSG_HOST_OFFLINE(host.mac.name));
  // install takes a .app on the host Mac's disk: only the user's own Mac. A shared host never installs a path someone names.
  if (action === "install" && host.shared) return fail("Installing an app is only possible on your own Mac. Sign in to the Daebot Mac app with this MIND account.");
  const job: RemoteJob = hub.enqueue(host.owner, {
    deviceId: host.mac.id, sessionId: req.sessionId, botSlug: "", surface: "web", title: "iOS Simulator", text: `simulator ${action}`,
    simulator: { action, args: req.args },
  });
  const r = await awaitSimJob(job.id, o.timeoutMs ?? 90_000, o.signal);
  return resultFromEvents(r, host.mac, host.shared);
}

/**
 * The Simulator tab's catalog from the user's Mac. A Mac app from before the tab (0.3.98 and older) does not know `catalog`:
 * then its `list` lines give the devices, and the tab says the lineup needs an update.
 */
export async function catalogOnHost(hub: Pick<RemoteHub, "enqueue">, host: SimHost, sessionId: string, o: { timeoutMs?: number } = {}): Promise<SimCatalog | { error: string }> {
  if (!host.mac.online) return { error: host.shared ? "The shared Mac build host is offline right now." : MSG_HOST_OFFLINE(host.mac.name) };
  const job = hub.enqueue(host.owner, {
    deviceId: host.mac.id, sessionId, botSlug: "", surface: "web", title: "iOS Simulator", text: "simulator catalog",
    simulator: { action: "catalog", args: {} },
  });
  const r = await awaitSimJob(job.id, o.timeoutMs ?? 45_000);
  if (r.timedOut) return { error: `The simulator list did not come back in time from ${host.shared ? "the shared Mac build host" : `your Mac "${host.mac.name}"`}.` };
  const notice = [...r.events].reverse().find((e) => e.type === "notice") as (AgentEvent & { text?: string }) | undefined;
  if (!r.error && notice?.text) {
    try { const c = sanitizeCatalog(JSON.parse(notice.text)); if (c) return c; } catch { /* not JSON: fall through */ }
  }
  if (r.error && !/action must be/i.test(r.error)) return { error: String(r.error).slice(0, 300) };
  const list = await runOnHost(hub, host, { sessionId, action: "list", args: {} }, { timeoutMs: o.timeoutMs ?? 45_000 });
  if (!list.ok) return { error: list.output.slice(0, 300) };
  return catalogFromList(devicesFromList(list.output));
}

/** Devices from the Mac's `list` output lines ("<udid>  <state>  <name>  <runtime>"). */
export function devicesFromList(text: string): { udid: string; state: string; name: string; runtime: string }[] {
  const out: { udid: string; state: string; name: string; runtime: string }[] = [];
  for (const line of String(text).split("\n")) {
    // The relayed output is quoted as untrusted text ("> " before each line).
    const m = /^\s*(?:>\s?)?\s*([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})\s+(\S+)\s+(.+?)\s{2,}(\S.*)$/.exec(line);
    if (m) out.push({ udid: m[1], state: m[2], name: m[3].trim().slice(0, 80), runtime: m[4].trim().slice(0, 80) });
    if (out.length >= 100) break;
  }
  return out;
}

// ---- late binding: the gateway owns the remote hub, the runtimes are built before it. ----

export type HostedSimImpl = (who: SimHostPolicy, sessionId: string, action: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<ToolResult>;
let impl: HostedSimImpl | undefined;

export function setHostedSimulator(fn: HostedSimImpl | undefined): void { impl = fn; }

/** The router a hosted user's `simulator` tool calls. With no gateway hub bound, the honest answer is the Mac app. */
export function hostedSimRouterFor(who: SimHostPolicy): HostedSimRouter {
  return {
    run: (sessionId, action, args, signal) => (impl ? impl(who, sessionId, action, args, signal) : Promise.resolve(fail(MSG_WEB_NO_HOST))),
  };
}

/** The `simulator` tool on hosted Daebot. Same actions as the Mac tool except erase. */
export function createHostedSimulatorTool(router: HostedSimRouter): Tool {
  return {
    class: "write",
    classFor: (a): ToolClass => {
      const action = String(a.action ?? "");
      if (action === "list" || action === "screenshot" || action === "describe") return "read";
      return "write";
    },
    receipt: "surface",
    spec: {
      name: "simulator",
      description: "Drive an iOS Simulator on a Mac build host (this chat runs on the web; the simulator runs on a Mac and the latest picture shows in the Workspace Simulator tab). Never a physical device. " +
        "Actions: list; boot {udid|name}; shutdown {udid|name}; install {udid|name, app} (only on the user's own Mac, a .app already on that Mac); launch {udid|name, bundle_id}; terminate {udid|name, bundle_id}; " +
        "openurl {udid|name, url}; screenshot {udid|name}; record {udid|name, op:start|stop}; tap {udid|name, x, y | label}; type {udid|name, text}; swipe {udid|name, x, y, to_x, to_y}; describe {udid|name}. " +
        "Erasing a simulator is not available from the web. If the result says no Mac is attached, tell the user the simulator is available in the Daebot Mac app.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: [...REMOTE_SIM_ACTIONS] },
          udid: { type: "string" }, name: { type: "string" }, app: { type: "string" }, bundle_id: { type: "string" }, url: { type: "string" },
          op: { type: "string", enum: ["start", "stop"] }, x: { type: "number" }, y: { type: "number" }, to_x: { type: "number" }, to_y: { type: "number" },
          label: { type: "string" }, text: { type: "string" },
        },
        required: ["action"],
      },
    },
    async run(args, ctx) {
      const { action, ...rest } = args;
      return router.run(ctx.sessionId, String(action ?? ""), rest, ctx.signal);
    },
  };
}
