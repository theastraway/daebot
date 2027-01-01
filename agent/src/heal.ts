// The model's memory of a chat, made to agree with the chat the user sees. Runs when a saved chat is opened.
//
// Why (Jan 1 2027, 99 saved chats): device sync joined the visible transcript of both sides but took the model context whole from one side,
// often an older one. Turns the user could read were gone for the model, tool results included: a Gmail draft it had really saved, with
// its id. What stayed were its own sentences that claimed work ("saved, SURFACE✓ #c188") with no call behind them, which it then copied.
//   1. A turn that is in the transcript but not in the context is put back: the words, the tool calls and their results.
//   2. A reply that cites a call that was never made, or says work is done in a turn with no call, is replaced by a one-line correction.
import { idleClaim } from "./kernel/receipt.ts";
import type { HistoryEvent, Message, SessionState, ToolCall, TurnState } from "./types.ts";

export const REMOVED_REPLY = "[correction: the reply that stood here said work was done, but no tool had run, so it was removed. Nothing it said was done was done. Check the real thing with a tool before you say anything about it.]";
const MAX_ARG = 12_000;
const CITED = /(?:MIND|SURFACE)✓[^\n]*?#c(\d+)/g;

interface Turn { user: string; messages: Message[]; final: string }

const norm = (s: string): string => s.replace(/\s+/g, " ").trim();
/** The saved user message may carry framing and photo notes around the typed words; the typed words themselves are in both. */
const sameUser = (content: string, typed: string): boolean => { const a = norm(content), b = norm(typed); return b !== "" && (a === b || (b.length > 3 ? a.includes(b.slice(0, 400)) : a.startsWith(b))); };

function clipArgs(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(args ?? {}).map(([k, v]) => [k, typeof v === "string" && v.length > MAX_ARG ? `${v.slice(0, MAX_ARG)}\n[clipped]` : v]));
}

/** The transcript as model messages, one entry per user message. */
export function turnsOf(history: HistoryEvent[]): Turn[] {
  const turns: Turn[] = [];
  let cur: Turn | undefined;
  const open = new Map<string, ToolCall>();
  history.forEach((ev, i) => {
    if (ev.type === "user") { cur = { user: ev.text, messages: [{ role: "user", content: ev.text }], final: "" }; turns.push(cur); open.clear(); return; }
    if (!cur) return;
    if (ev.type === "text") { if (ev.delta.trim()) { cur.messages.push({ role: "assistant", content: ev.delta }); cur.final = ev.delta; } }
    else if (ev.type === "toolStart") open.set(ev.receiptId, { id: `h${i}-${ev.receiptId}`, name: ev.tool, args: clipArgs(ev.args) });
    else if (ev.type === "toolEnd") {
      const call = open.get(ev.receiptId);
      if (!call) return;
      open.delete(ev.receiptId);
      cur.messages.push({ role: "assistant", content: "", toolCalls: [call] }, { role: "tool", toolCallId: call.id, name: call.name, content: `[#${ev.receiptId} ${call.name}${ev.ok ? "" : " FAILED"}] ${ev.preview ?? ""}` });
    }
  });
  return turns;
}

/** Puts back the turns the transcript has and the context lacks. Only after the oldest user message the context still holds: what came before is in its summary. */
export function graftTurns(messages: Message[], history: HistoryEvent[]): { messages: Message[]; added: number } {
  const turns = turnsOf(history);
  const starts = messages.flatMap((m, i) => (m.role === "user" ? [i] : []));
  if (!starts.length || !turns.length) return { messages, added: 0 };
  // Newest to oldest: a repeated short message ("yes") pairs with its latest copy.
  const pair = new Map<number, number>();
  let t = turns.length - 1;
  for (let s = starts.length - 1; s >= 0; s--) {
    let k = t;
    while (k >= 0 && !sameUser(messages[starts[s]].content, turns[k].user)) k--;
    if (k >= 0) { pair.set(s, k); t = k - 1; }
  }
  if (!pair.size) return { messages, added: 0 };
  const out = messages.slice(0, starts[0]);
  const first = Math.min(...pair.values());
  let next = first, added = 0;
  const addUpTo = (end: number): void => { for (; next < end; next++) { out.push(...turns[next].messages); added++; } };
  for (let s = 0; s < starts.length; s++) {
    const k = pair.get(s);
    if (k !== undefined) addUpTo(k);
    const own = messages.slice(starts[s], starts[s + 1] ?? messages.length);
    out.push(...own);
    if (k === undefined) continue;
    // A copy saved in the middle of a turn has the calls but not the answer.
    if (turns[k].final && !own.some((m) => m.content === REMOVED_REPLY || (m.role === "assistant" && !m.toolCalls?.length && m.content.trim()))) out.push({ role: "assistant", content: turns[k].final });
    next = k + 1;
  }
  addUpTo(turns.length);
  return { messages: out, added };
}

/** Replies that claimed work nothing did, out of the context: the model copies its own past sentences. */
export function dropFakes(messages: Message[]): { messages: Message[]; removed: number } {
  let max = 0, removed = 0, user = "";
  // Narration before a call ("Building it now.") is true: only a turn that ends with no call at all can hold an idle claim.
  const worked = new Set<number>();
  let at = -1;
  messages.forEach((m, i) => { if (m.role === "user") at = i; else if (m.role === "tool") worked.add(at); });
  const note = (s: string): void => { for (const m of s.matchAll(/#c(\d+)/g)) max = Math.max(max, Number(m[1])); };
  const out = messages.map((m, i) => {
    if (m.role === "user") { at = i; user = m.content; return m; }
    if (m.role === "tool") { const id = /^\[#c(\d+) /.exec(m.content); if (id) max = Math.max(max, Number(id[1])); return m; }
    if (m.role === "system") { if (m.content.startsWith("[context summary")) note(m.content); return m; }
    if (m.toolCalls?.length || !m.content.trim()) return m;
    const cited = [...m.content.matchAll(CITED)].map((x) => Number(x[1]));
    const invented = max > 0 && cited.some((n) => n > max);
    const idle = !worked.has(at) && user ? idleClaim({ userMessage: user, calls: [], allCalls: [] } as unknown as TurnState, m.content) : undefined;
    if (!invented && (!idle || idle.kind === "owns")) return m;
    removed++;
    return { role: "system" as const, content: REMOVED_REPLY };
  });
  return { messages: out, removed };
}

/** How far a saved context got: every model call adds cost, every tool call a receipt. */
export function progress(s: SessionState): [number, number, number] { return [s.totalCostUsd ?? 0, s.receiptCounter ?? 0, s.messages?.length ?? 0]; }
export function furthest(a: SessionState, b: SessionState): SessionState {
  const x = progress(a), y = progress(b);
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - y[i]) > 1e-9) return x[i] > y[i] ? a : b;
  return a;
}

export function healState(state: SessionState, history: HistoryEvent[]): SessionState {
  const g = graftTurns(state.messages, history);
  const f = dropFakes(g.messages);
  let counter = state.receiptCounter ?? 0, cost = state.totalCostUsd ?? 0;
  for (const ev of history) {
    if (ev.type === "toolStart") { const n = Number(/^c(\d+)$/.exec(ev.receiptId)?.[1] ?? 0); if (n > counter) counter = n; }
    else if (ev.type === "usage" && ev.totalCostUsd > cost) cost = ev.totalCostUsd;
  }
  return { ...state, messages: f.messages, receiptCounter: counter, totalCostUsd: cost };
}
