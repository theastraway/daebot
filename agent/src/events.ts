// Helpers over the AgentEvent stream that need to understand `retract`. Pure, no I/O.
import { randomBytes } from "node:crypto";
import type { AgentEvent, HistoryEvent, MessageQuote, PhotoRef } from "./types.ts";

/**
 * The assistant text a user actually ended up seeing: text deltas minus every block a later `retract` withdrew.
 * A block is the run of text since the last tool/gate/confirm/done boundary (usage and notices do not end it).
 * The eval harness uses this so a draft the receipt gate withheld counts as NOT shown.
 */
export function visibleText(events: Iterable<AgentEvent>): string {
  const blocks: string[] = [];
  let cur = "";
  const flush = () => { if (cur) blocks.push(cur); cur = ""; };
  for (const ev of events) {
    switch (ev.type) {
      case "text": cur += ev.delta; break;
      case "retract": cur = ""; break;
      case "toolStart": case "toolEnd": case "gate": case "confirm": case "permission": case "permissionResolved": case "done": flush(); break;
      default: break;
    }
  }
  flush();
  return blocks.join("\n");
}

/** Records the visible transcript of a session with text deltas coalesced into one event per block. */
export class HistoryRecorder {
  private items: HistoryEvent[];
  private cap: number;
  private runId?: string;
  private spill?: (evs: HistoryEvent[]) => void;
  /**
   * `spill` receives the events the hard cap pushes out (the session's archive), instead of them being lost. Without one they are
   * dropped, as before (sessions that are never saved).
   */
  constructor(initial: HistoryEvent[] = [], cap = 1500, spill?: (evs: HistoryEvent[]) => void) {
    this.items = withMessageIds(initial);
    this.cap = cap;
    this.spill = spill;
  }
  /** Sets the archive sink for events the hard cap pushes out (see the constructor). */
  setSpill(fn: ((evs: HistoryEvent[]) => void) | undefined): void { this.spill = fn; }
  /** Puts spilled events back at the front when the archive could not take them, so nothing is lost. */
  restoreFront(evs: HistoryEvent[]): void { if (evs.length) this.items.unshift(...evs); }
  get length(): number { return this.items.length; }
  /**
   * The oldest events to move out of the hot transcript so what stays is at most `target.events` events and about `target.bytes`
   * of JSON. Nothing happens below `limit` (events or bytes), so archive segments come in useful chunks rather than one event at a
   * time. The cut moves forward to the start of a turn (a user message) when one is near, so a turn is not split. [] = nothing to do.
   */
  overflow(limit: { events: number; bytes: number }, target: { events: number; bytes: number }): HistoryEvent[] {
    const n = this.items.length;
    if (n <= 1) return [];
    const sizes = this.items.map((e) => JSON.stringify(e, (k, v) => (k === "images" ? undefined : v)).length + 1);
    let bytes = sizes.reduce((a, b) => a + b, 0);
    if (n <= limit.events && bytes <= limit.bytes) return [];
    let cut = 0;
    while (cut < n - 1 && (n - cut > target.events || bytes > target.bytes)) { bytes -= sizes[cut]; cut++; }
    // Prefer to start the hot part on a turn boundary: look ahead a little for the next (non-steer) user message.
    for (let i = cut, stop = Math.min(n - 1, cut + 40); i <= stop; i++) {
      const e = this.items[i] as { type: string; steer?: boolean };
      if (e.type === "user" && !e.steer) { cut = i; break; }
    }
    return cut > 0 ? this.items.slice(0, cut) : [];
  }
  /** Drops `evs` from the front of the transcript once they are archived (only while they are still the front, by identity). */
  dropArchived(evs: HistoryEvent[]): number {
    // By identity, front to back. A loop card replaced in place by a newer snapshot meanwhile is kept hot (its newer state is
    // only here); everything else in the archived range goes. Stops at the first event that is neither.
    const keep: HistoryEvent[] = [];
    let k = 0, dropped = 0;
    for (; k < evs.length && k < this.items.length; k++) {
      const cur = this.items[k], was = evs[k];
      if (cur === was) { dropped++; continue; }
      if (cur.type === "loop" && was.type === "loop" && (cur as { loop: { id: string } }).loop.id === (was as { loop: { id: string } }).loop.id) { keep.push(cur); continue; }
      break;
    }
    if (dropped) this.items.splice(0, k, ...keep);
    return dropped;
  }
  /** The run (request) the next items belong to; stamped on user and text items as `rid`. */
  setRun(id: string | undefined): void { this.runId = id; }
  user(text: string, photos?: PhotoRef[], quote?: MessageQuote, extra?: { steer?: boolean; typed?: boolean }): void {
    this.items.push({ type: "user", text, id: newMessageId(), ...(this.runId ? { rid: this.runId } : {}), ...(photos?.length ? { photos } : {}), ...(quote ? { quote } : {}), ...(extra?.steer ? { steer: true } : {}), ...(typeof extra?.typed === "boolean" ? { typed: extra.typed } : {}), at: Date.now() });
    this.trim();
  }
  push(ev: AgentEvent): void {
    if (ev.type === "thinking") {
      const last = this.items[this.items.length - 1];
      if (last && last.type === "thinking") last.delta += ev.delta;
      else this.items.push({ type: "thinking", delta: ev.delta, ...(this.runId ? { rid: this.runId } : {}) });
      return;
    }
    if (ev.type === "text") {
      const last = this.items[this.items.length - 1];
      if (last && last.type === "text") last.delta += ev.delta;
      else this.items.push({ type: "text", delta: ev.delta, id: newMessageId(), ...(this.runId ? { rid: this.runId } : {}) });
      return;
    }
    if (ev.type === "steer") {
      this.items.push({ type: "user", text: ev.text, id: ev.id, steer: true, ...(this.runId ? { rid: this.runId } : {}), typed: true, at: Date.now() }); // only the chat's owner can steer a turn
      this.trim();
      return;
    }
    if (ev.type === "loop") {
      // A loop reports a full snapshot many times: the transcript keeps only the newest one per loop, where the first one stood.
      for (let i = this.items.length - 1; i >= 0 && i >= this.items.length - 400; i--) {
        const it = this.items[i];
        if (it.type === "loop" && it.loop.id === ev.loop.id) { this.items[i] = { ...ev, ...(it.rid ? { rid: it.rid } : {}) }; return; }
      }
      this.items.push({ ...ev, ...(this.runId ? { rid: this.runId } : {}) });
      this.trim();
      return;
    }
    this.items.push(ev);
    this.trim();
  }
  events(): HistoryEvent[] { return this.items.slice(); }
  private trim(): void {
    if (this.items.length > this.cap) {
      const out = this.items.splice(0, this.items.length - this.cap);
      if (this.spill) { try { this.spill(out); } catch { /* the archive is best effort here; the hot cap still holds */ } }
    }
  }
}

export const newMessageId = (): string => "m" + randomBytes(5).toString("hex");

/** Saved transcripts from before message ids existed get a stable positional id (l<index>) the first time they are read; new items already carry one. */
export function withMessageIds(items: HistoryEvent[]): HistoryEvent[] {
  return items.map((it, i) => ((it.type === "text" || it.type === "user") && !it.id ? { ...it, id: `l${i}` } : it));
}

/** The model-facing form of a reply: the quoted message first, then what the user wrote. */
export function messageWithQuote(text: string, quote: MessageQuote | undefined): string {
  const q = quote?.text?.trim();
  if (!q) return text;
  return `Replying to: "${q.length > 600 ? q.slice(0, 600) + "..." : q}"\n\n${text}`;
}

/** The model-facing form of a turn that carries private framing (agent API `context`): the framing first, then the user's message.
 *  The transcript records only the message. */
export function messageWithContext(text: string, context: string | undefined): string {
  const c = context?.trim();
  if (!c) return text;
  return text.trim() ? `${c}\n\n${text}` : c;
}
