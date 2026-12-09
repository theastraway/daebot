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
  constructor(initial: HistoryEvent[] = [], cap = 1500) {
    this.items = withMessageIds(initial);
    this.cap = cap;
  }
  /** The run (request) the next items belong to; stamped on user and text items as `rid`. */
  setRun(id: string | undefined): void { this.runId = id; }
  user(text: string, photos?: PhotoRef[], quote?: MessageQuote, extra?: { steer?: boolean }): void {
    this.items.push({ type: "user", text, id: newMessageId(), ...(this.runId ? { rid: this.runId } : {}), ...(photos?.length ? { photos } : {}), ...(quote ? { quote } : {}), ...(extra?.steer ? { steer: true } : {}) });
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
      this.items.push({ type: "user", text: ev.text, id: ev.id, steer: true, ...(this.runId ? { rid: this.runId } : {}) });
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
    if (this.items.length > this.cap) this.items.splice(0, this.items.length - this.cap);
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
