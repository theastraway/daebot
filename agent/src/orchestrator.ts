// The chat's orchestrator layer: a fast model with no tools that keeps the conversation going while the main turn works.
// Two moments: an acknowledgement when a turn starts real work (its first tool call, before any words), and an instant
// answer to a message the user sends while the turn is still running (the message also steers the turn: loop.ts steer).
// It only ever speaks from what it can see (the conversation and the work so far); it never claims a result it has not seen.
import type { HistoryEvent, Message, Provider, StreamEvent, Usage } from "./types.ts";

export interface AsideInput {
  provider: Provider;
  model: string;
  botName: string;
  /** The saved transcript so far (this turn's events included). */
  events: HistoryEvent[];
  kind: "ack" | "reply";
  /** kind "reply": the message the user just sent while the turn runs. */
  message?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const SYSTEM = (bot: string) => `You are ${bot}, talking with the user in a chat. Your hands (the tools) are busy on the user's request right now; this message is your voice while they work.
Rules:
- One or two short sentences, plain natural conversational language, like a person talking. No markdown, no lists, no headings, no emoji, no receipt ids, no tool names, no code.
- Speak only from what you can see below: the conversation and the work in progress. Never claim a result, a number or a finished step you do not see. Never invent.
- Do not say "as an AI" and do not apologise for being busy.`;

const ASK = {
  ack: "The user just sent the message above and you have started working on it. Say, in one short natural sentence, what you are doing first for them (for example: \"On it, pulling up your calendar now.\"). If no work is listed yet, just say naturally that you are on it, in a way that fits what they asked. Do not answer the question itself yet.",
  reply: "The user just sent the newest message above WHILE you are still working on the earlier request. Answer it right now in one or two natural sentences. If you can answer it from the conversation, do. If it changes or adds to the work, say you have it and will fold it in. If they ask how it is going, say plainly what is done and what is happening now, from the work in progress below.",
};

/** What the turn in progress has done so far, in words (tool names humanised, failures said plainly). */
export function progressOf(events: HistoryEvent[]): string {
  let start = -1;
  for (let i = events.length - 1; i >= 0; i--) if (events[i].type === "user" && (events[i] as { steer?: boolean }).steer !== true) { start = i; break; }
  const lines: string[] = [];
  const open = new Map<string, string>();
  for (const e of events.slice(start + 1)) {
    if (e.type === "toolStart") open.set(e.receiptId, human(e.tool));
    else if (e.type === "toolEnd") { const t = open.get(e.receiptId) ?? human(e.tool); open.delete(e.receiptId); lines.push(`${e.ok ? "done" : "failed"}: ${t}${e.ok ? "" : ` (${e.preview.slice(0, 80)})`}`); }
  }
  for (const t of open.values()) lines.push(`running now: ${t}`);
  return lines.slice(-12).join("\n") || "just started";
}
const human = (tool: string) => tool.replace(/^mind_/, "MIND ").replace(/_/g, " ");

export function asideMessages(o: Pick<AsideInput, "botName" | "events" | "kind" | "message">): Message[] {
  const convo: string[] = [];
  let asst = "";
  const flush = () => { if (asst.trim()) convo.push(`${o.botName}: ${asst.trim().slice(0, 600)}`); asst = ""; };
  for (const e of o.events) {
    if (e.type === "user") { flush(); convo.push(`User: ${e.text.slice(0, 600)}`); }
    else if (e.type === "text") asst += e.delta;
    else if (e.type === "aside") { flush(); convo.push(`${o.botName}: ${e.text}`); }
    else if (e.type === "retract") asst = "";
    else if (e.type === "toolStart") flush();
  }
  flush();
  const tail = convo.slice(-10).join("\n");
  const body = `Conversation:\n${tail || "(none)"}${o.kind === "reply" && o.message ? `\nUser (just now): ${o.message.slice(0, 1200)}` : ""}\n\nWork in progress:\n${progressOf(o.events)}\n\n${ASK[o.kind]}`;
  const now = new Date().toLocaleString("en-US", { timeZone: "America/New_York", weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
  return [{ role: "system", content: `${SYSTEM(o.botName)}\nNow: ${now} (America/New_York).` }, { role: "user", content: body }];
}

/** Strips what a person should never hear: markdown marks, receipts, a wrapping quote. */
export function cleanAside(t: string): string {
  return t.replace(/(?:MIND|SURFACE)✓\S*/g, "").replace(/#c\d+\b/g, "").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim().replace(/^"(.*)"$/, "$1").slice(0, 400);
}

export async function writeAside(o: AsideInput): Promise<{ text: string; usage?: Usage } | undefined> {
  const ac = new AbortController();
  const onAbort = () => ac.abort();
  if (o.signal) { if (o.signal.aborted) return undefined; o.signal.addEventListener("abort", onAbort, { once: true }); }
  const timer = setTimeout(() => ac.abort(), o.timeoutMs ?? 9_000);
  timer.unref?.();
  try {
    let text = "";
    let usage: Usage | undefined;
    for await (const ev of o.provider.stream({ model: o.model, messages: asideMessages(o), tools: [], signal: ac.signal }) as AsyncIterable<StreamEvent>) {
      if (ev.type === "text") text += ev.delta;
      else if (ev.type === "done") usage = ev.usage;
    }
    const clean = cleanAside(text);
    return clean ? { text: clean, ...(usage ? { usage } : {}) } : undefined;
  } catch {
    return undefined; // the orchestrator is a nicety: a failed call is simply no aside; the main turn still answers
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", onAbort);
  }
}

/** An outbox a running turn drains between (and during) its own events, so an aside reaches every client in order. */
export interface SideBox { q: import("./types.ts").AgentEvent[]; wake?: () => void; closed: boolean }

/** Merges a turn's own event stream with its side box: side events go out as soon as they arrive, even while a tool runs. */
export async function* mergeSide<T>(src: AsyncIterable<T>, box: { q: T[]; wake?: () => void; closed: boolean }): AsyncGenerator<T> {
  const it = src[Symbol.asyncIterator]();
  let next: Promise<IteratorResult<T>> | undefined;
  try {
    for (;;) {
      while (box.q.length) yield box.q.shift()!;
      next ??= it.next();
      const side = new Promise<"side">((r) => { box.wake = () => r("side"); if (box.q.length) r("side"); });
      const r = await Promise.race([next, side]);
      box.wake = undefined;
      if (r === "side") continue;
      next = undefined;
      if (r.done) return;
      yield r.value;
    }
  } finally {
    box.closed = true;
    box.wake = undefined;
    if (next === undefined) await it.return?.(undefined as never);
    else void next.then(() => it.return?.(undefined as never), () => undefined);
  }
}
