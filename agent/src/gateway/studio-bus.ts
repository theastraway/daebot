// The Studio's live feed: GET /studio/events is a server-sent-event stream per signed-in owner. Whenever something the Studio shows changes for that
// owner (a board task moved, a permission card opened or was answered, bots talked, a turn ended, the people list or a teammate's presence changed)
// the gateway calls notify(owner, reason); the bus coalesces a burst into one `{type:"studio", reasons:[...]}` frame (DEBOUNCE_MS) and the page
// reloads GET /studio once. The page keeps a slow fallback poll in case the stream drops. A comment line every PING_MS keeps proxies from closing it.
import type { ServerResponse } from "node:http";

export const DEBOUNCE_MS = 350;
export const PING_MS = 25_000;
// "agents": an outside agent beat or left (outside.ts). "activity": a working bot's bubble line changed (activity.ts); the page refetches only GET /studio/live, not the whole floor.
export const STUDIO_REASONS = ["board", "permission", "exchange", "turn", "people", "presence", "sync", "activity", "agents"] as const;
export type StudioReason = (typeof STUDIO_REASONS)[number];

export class StudioBus {
  private streams = new Map<string, Set<ServerResponse>>();
  private pending = new Map<string, { reasons: Set<StudioReason>; timer: ReturnType<typeof setTimeout> }>();
  private pinger: ReturnType<typeof setInterval>;
  private debounceMs: number;
  constructor(debounceMs = DEBOUNCE_MS) {
    this.debounceMs = debounceMs;
    this.pinger = setInterval(() => { for (const set of this.streams.values()) for (const r of set) r.write(": ping\n\n"); }, PING_MS);
    this.pinger.unref?.();
  }
  /** Opens a stream for this owner on `res` (headers already written by the caller). Returns a close function. */
  attach(owner: string, res: ServerResponse): () => void {
    let set = this.streams.get(owner);
    if (!set) this.streams.set(owner, (set = new Set()));
    set.add(res);
    res.write(`: open\n\ndata: ${JSON.stringify({ type: "hello", at: Date.now() })}\n\n`);
    const close = () => { const s = this.streams.get(owner); if (!s) return; s.delete(res); if (!s.size) this.streams.delete(owner); };
    res.on("close", close);
    return close;
  }
  listeners(owner: string): number { return this.streams.get(owner)?.size ?? 0; }
  owners(): string[] { return [...this.streams.keys()]; }
  notify(owner: string | undefined, reason: StudioReason): void {
    if (!owner || !this.streams.has(owner)) return;
    const p = this.pending.get(owner);
    if (p) { p.reasons.add(reason); return; }
    const reasons = new Set<StudioReason>([reason]);
    const timer = setTimeout(() => {
      this.pending.delete(owner);
      const frame = `data: ${JSON.stringify({ type: "studio", reasons: [...reasons], at: Date.now() })}\n\n`;
      for (const r of this.streams.get(owner) ?? []) r.write(frame);
    }, this.debounceMs);
    timer.unref?.();
    this.pending.set(owner, { reasons, timer });
  }
  stop(): void { clearInterval(this.pinger); for (const p of this.pending.values()) clearTimeout(p.timer); for (const set of this.streams.values()) for (const r of set) r.end(); this.streams.clear(); }
}

/** Which run events change what the Studio shows. Text deltas and thinking never do. */
export function studioReasonFor(type: string, tool?: string): StudioReason | undefined {
  if (type === "permission" || type === "permissionResolved") return "permission";
  if (type === "exchange") return "exchange";
  if (type === "done" || type === "handoff") return "turn";
  if (type === "toolEnd" && tool && /task|board|plan|todo|studio|bot_talk|routine/.test(tool)) return "board";
  return undefined;
}
