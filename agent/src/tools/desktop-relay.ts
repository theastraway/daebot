// The user's own computer, from a MIND Cloud turn. A session that lives in MIND Cloud runs on daebot.live, but when its turn was sent from the
// Daebot desktop app, that app's own gateway is attached to the turn (it streams the run and answers device calls). These tools carry the
// desktop's machine tools (shell, files, processes, screen, computer control) across that relay: the cloud turn publishes a device_call
// { tool: "desktop", op: <local tool name>, args }, the desktop gateway runs its own local tool and posts the ToolResult back.
// Offered only on a turn whose client listed the "desktop" capability (the loop filters on `requires`).
import type { Tool, ToolResult } from "../types.ts";
import { fail } from "./util.ts";

export const DESKTOP_CAPABILITY = "desktop";
export const DESKTOP_DEVICE_TOOL = "desktop";
export const DESKTOP_PREFIX = "desktop_";
/** The local tools a desktop lends to a cloud turn. The same names are the only ones its gateway will run for a device call. */
export const DESKTOP_RELAY_NAMES: readonly string[] = ["bash", "read_file", "write_file", "edit_file", "glob", "grep", "process", "screen", "computer", "app"];
export const NOT_ON_DESKTOP = "This turn did not come from the Daebot desktop app, so the user's computer is not attached. Say so in one line: open this chat in the Daebot desktop app to use the computer.";

/** How long one relayed call may take: a shell or a process can run for minutes, the rest answer quickly. */
function timeoutFor(name: string, args: Record<string, unknown>): number {
  if (name === "bash" || name === "process") {
    const t = Number(args.timeout ?? args.timeout_ms ?? 0);
    const ms = Number.isFinite(t) && t > 0 ? (t < 10_000 ? t * 1000 : t) : 0;
    return Math.min(Math.max(ms + 15_000, 120_000), 15 * 60_000);
  }
  if (name === "screen" || name === "computer" || name === "app") return 180_000;
  return 60_000;
}

/** The device's answer as a ToolResult (the desktop sends the local tool's own result); anything malformed is a failure the model can read. */
export function relayResult(result: unknown): ToolResult {
  const r = result as Partial<ToolResult> | null;
  if (!r || typeof r !== "object" || typeof r.output !== "string") return fail("The desktop app answered with something that is not a tool result.");
  const images = Array.isArray(r.images) ? r.images.filter((x): x is string => typeof x === "string" && x.startsWith("data:image/")).slice(0, 8) : undefined;
  return { ok: r.ok === true, output: r.output, ...(r.meta && typeof r.meta === "object" ? { meta: r.meta as Record<string, unknown> } : {}), ...(images?.length ? { images } : {}) };
}

/** Desktop side: a local tool's result trimmed to fit the relay (the answer route takes 1 MB; the relay keeps results under 900 KB). */
export function fitForRelay(r: ToolResult, maxBytes = 850_000): ToolResult {
  const size = (x: ToolResult): number => JSON.stringify(x).length;
  let out: ToolResult = { ok: r.ok, output: String(r.output ?? ""), ...(r.meta ? { meta: r.meta } : {}), ...(r.images?.length ? { images: r.images } : {}) };
  if (size(out) <= maxBytes) return out;
  if (out.images?.length) {
    const imgs = [...out.images];
    while (imgs.length && size({ ...out, images: imgs }) > maxBytes) imgs.pop();
    const dropped = (r.images?.length ?? 0) - imgs.length;
    out = { ok: out.ok, output: out.output + (dropped ? `\n[${dropped} image(s) left out: too large to send back]` : ""), ...(out.meta ? { meta: out.meta } : {}), ...(imgs.length ? { images: imgs } : {}) };
  }
  if (size(out) > maxBytes) out = { ...out, output: out.output.slice(0, Math.max(1000, maxBytes - 50_000)) + "\n[output cut: too large to send back]" };
  return out;
}

/** desktop_<name> tools built from the local tools' own specs (so the model sees the real parameters). Never runs anything on this host. */
export function createDesktopRelayTools(local: readonly Tool[]): Tool[] {
  const out: Tool[] = [];
  for (const name of DESKTOP_RELAY_NAMES) {
    const t = local.find((x) => x.spec.name === name);
    if (!t) continue;
    out.push({
      class: t.class,
      ...(t.classFor ? { classFor: t.classFor } : {}),
      ...(t.receipt ? { receipt: t.receipt } : {}),
      requires: DESKTOP_CAPABILITY,
      unavailable: NOT_ON_DESKTOP,
      spec: {
        ...t.spec,
        name: DESKTOP_PREFIX + name,
        description: `Runs on the user's OWN computer, through the Daebot desktop app they are using right now (same as the local "${name}" tool). ${t.spec.description}`.slice(0, 4000),
      },
      async run(args, ctx) {
        if (!ctx.capabilities?.includes(DESKTOP_CAPABILITY) || !ctx.device) return fail(NOT_ON_DESKTOP);
        const reply = await ctx.device.call({ tool: DESKTOP_DEVICE_TOOL, op: name, args: args ?? {} }, { timeoutMs: timeoutFor(name, args ?? {}), signal: ctx.signal });
        if (!reply.ok) {
          if (reply.code === "timeout") return fail(`The desktop app did not answer ${name} in time. The computer may be asleep or the Daebot app closed.`);
          if (reply.code === "aborted") return fail("Stopped.");
          return fail(reply.error || `The desktop app could not run ${name}.`);
        }
        return relayResult(reply.result);
      },
    });
  }
  return out;
}
