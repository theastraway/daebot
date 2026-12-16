// One request at a time, from words to actions. Words arrive as partial transcripts; planning starts when they are clear, and each streamed
// command runs as soon as its line is complete. The helper enforces the hard stops by itself; this file decides what to try.
import { EventEmitter } from "node:events";
import type { Message, Provider } from "../types.ts";
import { CommandReader, clauseDone, compare, decide, describeCommand, describeScreen, isClear, isToggle, mentioned, direct, parts, wantsRepeat, isStopWord, matchInstant, prompts, runsEarly, settled, startsLikeRequest } from "./core.ts";
import type { Command, Control, Screen } from "./core.ts";
import { HandsFailure } from "./helper.ts";
import type { HandsHelper } from "./helper.ts";

export type HandsMode = "show" | "background" | "full" | "guide";
export interface Step { text: string; state: "doing" | "done" | "failed" | "unsure" | "shown" }
export interface Ask { id: string; text: string; kind: "confirm" | "question" }
export interface TaskView { id: string; say: string; state: "listening" | "working" | "paused" | "asking" | "finished" | "stopped" | "failed"; mode: HandsMode; app?: string; steps: Step[]; ask?: Ask; message?: string }

/** Durations and command kinds only: no words, labels or app names. */
export interface Timing { at: string; task: string; kind: string; how?: string; ok: boolean; ms: number; sinceClearMs?: number; first?: boolean; model?: string }

export interface EngineDeps {
  helper: HandsHelper;
  /** The user's chosen model and the small fast one, on the normal billing route. */
  models: () => { provider: Provider; main: string; fast: string; seesImages: boolean; guarded: boolean; readOnly: boolean };
  /** A live-feed frame is never used here; pictures come from the helper, one window at a time. */
  log?: (t: Timing) => void;
  isApp?: (name: string) => boolean;
  now?: () => number;
}

const STEADY_MS = 250;          // planned commands start once the words stood still this long
const INSTANT_STEADY_MS = 350;
const MAX_ROUNDS = 16;
const MAX_REPLANS = 3;          // per request, while the user is still talking

interface Task {
  id: string; say: string; final: boolean; mode: HandsMode; pid?: number; spoken: boolean;
  steps: Step[]; history: string[]; rounds: number; replans: number;
  heardAt: number; clearAt?: number; firstDone: boolean;
  plannedOn?: string; stream?: AbortController; loop?: Promise<void>;
  over?: "finished" | "stopped" | "failed"; paused: boolean; message?: string; ask?: Ask; answer?: (v: string | undefined) => void;
  checkedDone: boolean; meant?: Promise<boolean>; app?: string; begun: boolean;
  wake: Set<() => void>;
  /** Commands that must not run twice in this task, and how often the model tried to. */
  once: Set<string>; repeats: number; lastClick?: { key: string; screen: string };
  /** The pop-up button whose menu is open: left out of the list, so the next click is a choice. */
  opened?: string;
  /** Parts of the sentence carried out without the model, and whether the model has taken over. */
  partsDone: number; needsModel: boolean;
  /** The user allowed a menu to open over their work, for this request. */
  cover: boolean;
  /** The button or menu command that worked last. */
  lastDone?: string;
}

/** What went wrong in words a person can use. Network codes mean nothing to them. */
export function plainError(e: unknown): string {
  const all = [e, (e as { cause?: unknown } | undefined)?.cause].map((x) => `${(x as { code?: string } | undefined)?.code ?? ""} ${x instanceof Error ? x.message : String(x ?? "")}`).join(" ");
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ENETUNREACH|ENETDOWN|EHOSTUNREACH|ETIMEDOUT|fetch failed|socket hang up/i.test(all)) return "I could not reach the internet, so I stopped. Check the connection and try again.";
  return e instanceof Error ? e.message : String(e);
}

export class HandsEngine extends EventEmitter {
  private d: EngineDeps;
  private now: () => number;
  private task?: Task;
  private seq = 0;

  constructor(d: EngineDeps) {
    super();
    this.d = d;
    this.now = d.now ?? Date.now;
    d.helper.on("event", (e) => this.onHelper(e));
  }

  view(): TaskView | undefined {
    const t = this.task;
    if (!t) return undefined;
    const state = t.over ?? (t.ask ? "asking" : t.paused ? "paused" : t.loop ? "working" : "listening");
    return { id: t.id, say: t.say, state, mode: t.mode, ...(t.app ? { app: t.app } : {}), steps: t.steps.slice(-8), ...(t.ask ? { ask: t.ask } : {}), ...(t.message ? { message: t.message } : {}) };
  }

  /** Words so far. `final` ends the request. Returns the task id; pass it again with the longer transcript. */
  say(text: string, o: { final: boolean; mode: HandsMode; pid?: number; id?: string; spoken?: boolean }): string {
    const words = text.trim();
    let t = this.task;
    if (o.final && isStopWord(words)) { void this.stop(); return t?.id ?? ""; }
    if (t?.over && o.id === t.id) return t.id; // stopped or failed while still talking: the rest of that sentence must not start it again
    if (!t || t.over || (o.id !== undefined && o.id !== t.id) || o.id === undefined) {
      if (t && !t.over) this.finish(t, "stopped", "Stopped for the new request.");
      t = this.task = { id: `h${++this.seq}-${this.now().toString(36)}`, say: "", final: false, mode: o.mode, pid: o.pid, spoken: o.spoken === true, steps: [], history: [], rounds: 0, replans: 0, heardAt: this.now(), firstDone: false, paused: false, checkedDone: false, begun: false, wake: new Set(), once: new Set(), repeats: 0, partsDone: 0, needsModel: false, cover: false };
    }
    if (words !== t.say) { t.heardAt = this.now(); t.say = words; }
    t.final = o.final || t.final;
    if (t.clearAt === undefined && (o.final || isClear(words))) t.clearAt = this.now();
    if (t.plannedOn !== undefined && compare(t.plannedOn, words) === "changed") { t.plannedOn = undefined; t.stream?.abort(); t.history.push(`The user changed the request to: ${words}`); t.meant = undefined; t.needsModel = true; }
    if (!words && t.final) { this.finish(t, "finished", "I did not hear anything."); return t.id; }
    this.wakeAll(t);
    if (!t.loop && (t.final || isClear(words) || matchInstant(words, false, this.isApp))) {
      const task = t;
      t.loop = this.run(task).catch((e) => { if (!task.over) this.finish(task, "failed", plainError(e)); });
    }
    this.changed();
    return t.id;
  }

  async stop(): Promise<void> {
    const t = this.task;
    if (t && !t.over) this.finish(t, "stopped", "Stopped.");
    await this.d.helper.call("stop").catch(() => {});
  }
  async resume(): Promise<void> {
    const t = this.task;
    if (!t || t.over || !t.paused) return;
    await this.d.helper.call("run.resume", { run: t.id });
    t.paused = false; this.wakeAll(t); this.changed();
  }
  /** Yes, no, or the answer to a question. */
  answer(id: string, value: string): boolean {
    const t = this.task;
    if (!t?.ask || t.ask.id !== id) return false;
    t.answer?.(value);
    return true;
  }
  /** Resolves when the current request is over. */
  async idle(): Promise<TaskView | undefined> { await this.task?.loop; return this.view(); }

  /** What the model was told so far. For tests. */
  history(): string[] { return this.task?.history ?? []; }

  // ---- inside ----

  private isApp = (n: string): boolean => this.d.isApp?.(n) ?? false;
  private changed(): void { const v = this.view(); this.emit("view", v); }
  private wakeAll(t: Task): void { for (const f of [...t.wake]) f(); }

  private onHelper(e: Record<string, any>): void {
    const t = this.task;
    if (!t || t.over) return;
    if (e.ev === "stopped") this.finish(t, "stopped", e.reason === "esc" ? "Stopped with Esc." : "Stopped.");
    else if (e.ev === "gone") this.finish(t, "failed", "The Mac helper stopped. Try again.");
    else if (e.ev === "paused") { t.paused = true; this.bubble(t); this.changed(); }
    else if (e.ev === "user_step") this.wakeAll(t);
    else if (e.ev === "bubble") { if (e.action === "resume") void this.resume().catch(() => {}); else if (t.ask) this.answer(String(e.ask), e.action); }
  }

  private finish(t: Task, how: "finished" | "stopped" | "failed", message: string): void {
    if (t.over) return;
    t.over = how; t.message = message;
    t.stream?.abort();
    t.answer?.(undefined);
    for (const s of t.steps) if (s.state === "doing") s.state = how === "finished" ? "done" : "failed";
    this.wakeAll(t);
    void this.d.helper.call("run.end", { run: t.id }).catch(() => {});
    this.bubble(t);
    if (how !== "failed") setTimeout(() => { if (this.task === t) void this.d.helper.call("bubble.hide").catch(() => {}); }, 4000).unref?.();
    this.changed();
  }

  private bubble(t: Task): void {
    const note = t.message ? [{ text: t.message, state: t.over === "finished" ? "done" : t.over === "stopped" ? "stopped" : "failed" }] : [];
    void this.d.helper.call("bubble", {
      title: t.say || "Listening", steps: t.steps.length || note.length ? [...t.steps.slice(-5), ...note] : [{ text: "Working it out", state: "doing" }],
      state: t.over ? "finished" : t.paused ? "paused" : "working",
      ...(t.ask ? (t.ask.kind === "confirm" ? { ask: { id: t.ask.id, text: t.ask.text } } : { steps: [...t.steps.slice(-4), { text: t.ask.text, state: "unsure" }] }) : {}),
    }).catch(() => {});
  }

  /** Waits until `ready` is true, the task ends, or `ms` pass. Wakes on every change. */
  private async until(t: Task, ready: () => boolean, ms?: number): Promise<boolean> {
    const end = ms === undefined ? Infinity : this.now() + ms;
    while (!t.over && !ready()) {
      const left = end - this.now();
      if (left <= 0) return false;
      await new Promise<void>((r) => {
        let timer: NodeJS.Timeout | undefined;
        const go = () => { clearTimeout(timer); t.wake.delete(go); r(); };
        t.wake.add(go);
        timer = setTimeout(go, Math.min(left, 60));
      });
    }
    return !t.over;
  }
  /** There is more to carry out than `on`: the user finished, or finished another part. */
  private more = (t: Task, on: string): boolean => { if (t.final) return true; const s = settled(t.say); return s !== undefined && compare(on, s) !== "same" && s.length > on.length; };
  private steady = (t: Task, ms: number): boolean => t.final || this.now() - t.heardAt >= ms;

  private async run(t: Task): Promise<void> {
    const begun = await this.d.helper.call("run.begin", { run: t.id, mode: t.mode, ...(t.pid ? { pid: t.pid } : t.spoken ? {} : { behind: true }) }); // typed: our own window is in front, so the app behind it is meant
    t.begun = true;
    t.pid = t.pid ?? Number(begun.pid);
    this.bubble(t);
    this.d.log?.({ at: new Date(this.now()).toISOString(), task: t.id, kind: "shown", ok: true, ms: 0, sinceClearMs: Math.max(0, this.now() - (t.clearAt ?? this.now())) });

    const quick = t.mode === "guide" ? undefined : matchInstant(t.say, t.final, this.isApp);
    if (quick) {
      const was = t.say;
      await this.until(t, () => this.steady(t, INSTANT_STEADY_MS) || t.say !== was);
      if (t.over) return;
      const now = matchInstant(t.say, t.final, this.isApp);
      if (now && JSON.stringify(now) === JSON.stringify(quick)) {
        t.plannedOn = t.say;
        const r = await this.perform(t, now, undefined, "instant");
        if (t.over) return;
        // Nothing more was said: that was the whole request. If it failed, let the model try.
        await this.until(t, () => t.final || compare(was, t.say) !== "same", 1500);
        if (t.over) return;
        if (r.ok && compare(was, t.say) === "same") return this.finish(t, "finished", "Done.");
      }
    }
    if (t.mode !== "guide" && !t.firstDone) void this.head(t);
    if (t.spoken && !startsLikeRequest(t.say)) t.meant = this.judge("meant", t.say);
    while (!t.over) {
      if (!(await this.until(t, () => !t.paused))) return;
      if (!(await this.until(t, () => t.final || isClear(t.say) || settled(t.say) !== undefined))) return;
      if (++t.rounds > MAX_ROUNDS) return this.finish(t, "failed", "This took too many steps, so I stopped. Try a smaller request.");
      if (t.replans > MAX_REPLANS && !(await this.until(t, () => this.steady(t, 700) || settled(t.say) !== undefined))) return;
      await this.round(t);
    }
  }

  /** Runs the finished parts that need no model, in order. True when nothing is left for the model right now. */
  private async plainParts(t: Task, on: string, final: boolean): Promise<boolean> {
    if (t.needsModel) return false;
    const all = parts(on);
    while (t.partsDone < all.length) {
      const p = all[t.partsDone];
      let cmd = matchInstant(p, true, this.isApp), screen: Screen | undefined;
      if (!cmd) { screen = await this.look(t); if (t.over) return true; cmd = screen && direct(p, screen.elements); if (screen) t.app = screen.app; }
      if (!cmd || t.plannedOn !== on) break;
      const r = await this.perform(t, cmd, screen, "instant");
      if (t.over) return true;
      if (!r.ok) break;
      t.partsDone++;
    }
    if (t.plannedOn !== on) return true;
    if (t.partsDone < all.length) { t.needsModel = true; return false; } // from here on the model has the whole request and what was done
    if (final) {
      const last = t.steps.at(-1);
      this.finish(t, "finished", last?.state === "unsure" ? `I could not see a change after this step, please check it: ${last.text}.` : "Done.");
    } else await this.until(t, () => this.more(t, on));
    return true;
  }

  /** Moves the companion to a control the words already name, while the model is still thinking. */
  private async head(t: Task): Promise<void> {
    const s = await this.look(t).catch(() => undefined);
    const el = s && !t.over && !t.firstDone ? mentioned(t.say, s.elements) : undefined;
    if (!el) return;
    await this.d.helper.call("point", { ref: el.ref, text: "" }).catch(() => {});
    this.d.log?.({ at: new Date(this.now()).toISOString(), task: t.id, kind: "head", ok: true, ms: 0, sinceClearMs: Math.max(0, this.now() - (t.clearAt ?? this.now())) });
  }

  /** Did the window change after this? Looks twice, because some apps are slow to show it. */
  private async changedSince(t: Task, before: string): Promise<boolean> {
    for (const ms of [60, 350]) {
      await this.until(t, () => false, ms);
      const s = await this.look(t).catch(() => undefined);
      if (!s || describeScreen(s) !== before) return true;
    }
    return false;
  }

  /** One model call: look, stream, act. */
  private async round(t: Task): Promise<void> {
    const wasFinal = t.final, part = wasFinal ? undefined : settled(t.say), on = part ?? t.say;
    t.plannedOn = on;
    if ((wasFinal || part !== undefined) && t.mode !== "guide" && await this.plainParts(t, on, wasFinal)) return;
    if (t.over) return;
    const m = this.d.models();
    const screen = await this.look(t);
    if (t.over) return;
    if (screen) t.app = screen.app;
    if (screen && t.opened && screen.elements.some((e) => e.role === "MenuItem")) screen.elements = screen.elements.filter((e) => e.ref !== t.opened);
    t.opened = undefined;
    const seen = screen ? describeScreen(screen) : "";
    if (t.lastClick && t.lastClick.screen === seen) t.once.add(t.lastClick.key); // that click changed nothing
    t.lastClick = undefined;
    const system = t.mode === "guide" ? prompts.guide : prompts.planner;
    const user = [
      `Request: ${on}`, wasFinal ? "" : part !== undefined ? "The user is still talking and will add more. Carry out everything in the request above now, then end with look, not done." : prompts.stillTalking,
      t.history.length ? `So far:\n${t.history.slice(-14).join("\n")}` : "",
      screen ? seen : "The app in use could not be read. Open the app you need.",
      "Next commands? If every part of the request is done, reply done.",
    ].filter(Boolean).join("\n\n");
    const messages: Message[] = [{ role: "system", content: system }, { role: "user", content: user }];
    const ac = t.stream = new AbortController();
    const reader = new CommandReader();
    const started = this.now();
    let any = false, retry = false, regrown = false;
    const queue: Command[] = [];
    let streaming = true, failed: unknown;
    const pump = (async () => {
      try {
        for await (const ev of m.provider.stream({ model: m.main, messages, tools: [], signal: ac.signal, noReasoning: true })) {
          if (ac.signal.aborted) break;
          if (ev.type === "text") { const c = reader.push(ev.delta); if (c.length) { queue.push(...c); this.wakeAll(t); } if (reader.ended) break; }
        }
        queue.push(...reader.end());
      } catch (e) { if (!ac.signal.aborted) failed = e; }
      streaming = false; this.wakeAll(t);
    })();
    const changed = () => t.plannedOn !== on;
    // The words have since named the control outright: no need to wait for the model.
    const plain = () => {
      if (wasFinal || part !== undefined || t.needsModel || t.mode === "guide" || !screen) return false;
      const whole = t.final ? t.say : settled(t.say), p = whole === undefined ? undefined : parts(whole)[t.partsDone];
      return p !== undefined && (matchInstant(p, true, this.isApp) ?? direct(p, screen.elements)) !== undefined;
    };

    if (t.meant && !(await Promise.race([t.meant, this.until(t, changed).then(() => true)]))) { ac.abort(); return this.finish(t, "finished", "That did not sound like a request for me."); }
    t.meant = undefined;

    while (!t.over && !changed() && !retry) {
      await this.until(t, () => changed() || queue.length > 0 || !streaming || plain());
      if (t.over || changed()) break;
      if (plain()) { regrown = true; break; }
      const cmd = queue.shift();
      if (!cmd) { if (!streaming) break; continue; }
      if (!any) { this.d.log?.({ at: new Date(this.now()).toISOString(), task: t.id, kind: "plan", ok: true, ms: this.now() - started, model: m.main }); any = true; }
      if (!(await this.until(t, () => changed() || ((part !== undefined || this.more(t, on) || this.steady(t, STEADY_MS)) && !t.paused)))) break;
      if (changed()) break;
      if (!wasFinal && part === undefined && !runsEarly(cmd, screen?.elements.find((e) => e.ref === cmd.ref), on)) { // half a sentence must not be acted on
        if (!(await this.until(t, () => changed() || clauseDone(on, t.say) || this.more(t, on)))) break;
        if (changed()) break;
        if (compare(on, t.say) !== "same" && !clauseDone(on, t.say)) { regrown = true; break; }
      }
      const end = await this.take(t, cmd, screen, on);
      if (end === "stop") { ac.abort(); return; }
      if (end === "retry") retry = true;
    }
    if (!streaming) await pump;
    ac.abort(); // a reply still coming in is dropped, not waited for
    if (t.over) return;
    if (changed() || regrown) { t.replans++; return; }
    if (failed) throw failed;
    if (!any) t.history.push("Your last reply had no valid command. Reply with JSON lines only.");
  }

  /** Runs one command. "retry": the plan is out of date, look again. "stop": the reply is finished. */
  private async take(t: Task, cmd: Command, screen: Screen | undefined, on: string): Promise<"next" | "retry" | "stop"> {
    switch (cmd.do) {
      case "say": t.message = cmd.text; this.changed(); return "next";
      case "wait": await this.until(t, () => false, Math.min(5, Math.max(0.1, cmd.seconds ?? 1)) * 1000); return "next";
      case "look": {
        if (t.mode === "guide") { // the user does the step; carry on when they did
          const steps = t.steps.length;
          let moved = false;
          const seen = () => { moved = true; };
          t.wake.add(seen); await this.until(t, () => moved && t.steps.length === steps, 90_000); t.wake.delete(seen);
          for (const s of t.steps) if (s.state === "shown") s.state = "done";
        } else if (!t.final) await (settled(t.say) === undefined ? this.until(t, () => t.final || compare(on, t.say) !== "same", 4000) : this.until(t, () => this.more(t, on)));
        else await this.until(t, () => false, 120);
        return "stop";
      }
      case "point": {
        await this.d.helper.call("point", { ref: cmd.ref, text: cmd.text ?? "" }).catch(() => {});
        t.steps.push({ text: cmd.text ?? describeCommand(cmd), state: "shown" });
        t.history.push(`You told the user: ${cmd.text ?? ""}`);
        this.mark(t); this.bubble(t); this.changed();
        return "next";
      }
      case "ask": {
        if (!t.final && !(await this.until(t, () => this.more(t, on)))) return "stop"; // the answer may be in the words still to come
        if (compare(on, t.say) !== "same") return "stop";
        const a = await this.question(t, cmd.text ?? "What next?", "question");
        if (a === undefined) return "stop";
        t.history.push(`You asked: ${cmd.text}\nThe user answered: ${a}`);
        return "stop";
      }
      case "done": {
        if (!t.final) { await this.until(t, () => this.more(t, on)); if (t.over) return "stop"; }
        if (!t.final || compare(on, t.say) !== "same") return "stop";
        if (!t.checkedDone && t.mode !== "show" && t.mode !== "guide" && t.steps.length) {
          t.checkedDone = true;
          const now = await this.look(t);
          if (t.over) return "stop";
          if (now && !(await this.judge("done", `Request: ${t.say}\nDone so far:\n${t.history.slice(-10).join("\n")}\n\n${describeScreen({ ...now, elements: now.elements.slice(0, 90) })}`))) {
            t.history.push("A check says the request is not finished yet. Look at the list and finish it, or ask.");
            return "stop";
          }
        }
        const last = t.steps.at(-1);
        this.finish(t, "finished", last?.state === "unsure" ? `I could not see a change after this step, please check it: ${last.text}.` : cmd.text ?? "Done.");
        return "stop";
      }
    }
    const r = await this.perform(t, cmd, screen, "planned");
    return r.ok ? "next" : "retry";
  }

  private mark(t: Task): { sinceClearMs?: number; first?: boolean } {
    if (t.firstDone) return {};
    t.firstDone = true;
    return { first: true, sinceClearMs: Math.max(0, this.now() - (t.clearAt ?? this.now())) };
  }

  /** Decide, confirm if needed, act, and record the result for the next model call. */
  private async perform(t: Task, cmd: Command, screen: Screen | undefined, source: string): Promise<{ ok: boolean }> {
    const m = this.d.models();
    const el: Control | null | undefined = cmd.ref ? screen?.elements.find((e) => e.ref === cmd.ref) ?? null : undefined;
    const text = describeCommand(cmd, el);
    const key = `${cmd.do}:${cmd.ref ?? cmd.see ?? cmd.path?.join(">") ?? cmd.keys ?? ""}${cmd.do === "type" ? `:${cmd.text}` : ""}`;
    // Typing the same text again, or pressing the same button with nothing new in between, is a plan run twice. Unless the user asked for more than once.
    const again = t.lastDone === key && !wantsRepeat(t.say);
    if (source === "planned" && (t.once.has(key) || again)) {
      if (++t.repeats > 3) { this.finish(t, "failed", "I got stuck repeating a step, so I stopped. Please check what is done."); return { ok: false }; }
      if (t.repeats === 1 && t.final && screen && t.steps.some((s) => s.state === "done") && await this.judge("done", `Request: ${t.say}\nDone so far:\n${t.history.slice(-10).join("\n")}\n\n${describeScreen({ ...screen, elements: screen.elements.slice(0, 90) })}`, false)) {
        const last = t.steps.at(-1)!;
        this.finish(t, "finished", last.state === "unsure" ? `I could not see a change after this step, please check it: ${last.text}.` : "Done.");
        return { ok: false };
      }
      t.history.push(`NOT repeated, it was already done: ${text}. Reply done if nothing else is left.`);
      return { ok: true }; // the rest of the plan may still be right
    }
    const base = { cmd, app: screen?.app, el, guarded: m.guarded, readOnly: m.readOnly };
    let d = decide({ ...base, final: t.final });
    if (d.do === "wait") { await this.until(t, () => t.final || (t.plannedOn !== undefined && compare(t.plannedOn, t.say) === "changed")); if (t.over) return { ok: false }; d = decide({ ...base, final: true }); }
    const step: Step = { text, state: "doing" };
    const fail = (why: string): { ok: boolean } => { step.state = "failed"; if (!t.steps.includes(step)) t.steps.push(step); t.history.push(`FAILED: ${text}. ${why}`); this.bubble(t); this.changed(); return { ok: false }; };
    if (d.do === "refuse") return fail(d.why ?? "Not allowed.");

    let confirmed = false;
    const acting = t.mode === "background" || t.mode === "full";
    if (d.do === "confirm" && acting) {
      if (!(await this.confirm(t, d.why!))) return t.over ? { ok: false } : this.declined(t, text);
      confirmed = true;
    }
    t.steps.push(step); this.changed(); this.bubble(t);

    const began = this.now();
    const fields: Record<string, unknown> = { run: t.id, kind: cmd.do };
    for (const k of ["ref", "toRef", "text", "replace", "keys", "path", "dir", "amount", "app", "url"] as const) if (cmd[k] !== undefined) fields[k] = cmd[k];
    if (!acting) fields.text = text;
    if (cmd.see) {
      const p = await this.ground(t, cmd.see);
      if (t.over) return { ok: false };
      if (!p) return fail("It could not be found in the picture.");
      Object.assign(fields, p);
    }
    const fresh = acting && !["type", "scroll", "open"].includes(cmd.do) ? await this.look(t).catch(() => undefined) : undefined;
    const before = fresh && describeScreen(fresh);
    for (let tries = 0; ; tries++) {
      if (!(await this.until(t, () => !t.paused))) return { ok: false };
      try {
        const r = await this.d.helper.call("act", { ...fields, ...(confirmed ? { confirmed: true } : {}), ...(t.cover ? { cover: true } : {}) });
        if (!r.shown && r.verified === undefined && screen && ["click", "double_click", "press", "menu", "drag"].includes(cmd.do)) {
          if (before !== undefined && !(await this.changedSince(t, before))) r.verified = false;
        }
        if (source === "planned" && !r.shown && !(cmd.do === "click" && /^Text|^Search|^Combo/.test(el?.role ?? ""))) t.needsModel = true; // the model has begun this request: it finishes it
        step.state = r.shown ? "shown" : r.verified === false ? "unsure" : "done";
        if (cmd.do === "open" && r.pid) { t.pid = Number(r.pid); t.app = String(r.app ?? ""); }
        if (!r.shown && (confirmed || (cmd.do === "click" && (isToggle(el) || (r.verified === false && !wantsRepeat(t.say)))))) t.once.add(key); // a click that did nothing is not tried twice
        if (!r.shown && cmd.do === "type" && !wantsRepeat(t.say)) t.once.add(key);
        if (!r.shown && ["click", "menu"].includes(cmd.do) && step.state === "done" && (cmd.do === "menu" || el?.role === "Button")) t.lastDone = key;
        else if (!r.shown && step.state === "done") t.lastDone = undefined;
        if (!r.shown && cmd.do === "click" && screen) t.lastClick = { key, screen: describeScreen(screen) };
        t.history.push(r.shown ? `Shown to the user, not done: ${text}` : `${r.verified === false ? "UNSURE if it worked" : "Done"}: ${text}${r.atEnd ? " (reached the end)" : ""}`);
        this.d.log?.({ at: new Date(this.now()).toISOString(), task: t.id, kind: cmd.do, how: source === "instant" ? `instant:${r.how ?? ""}` : cmd.see ? `picture:${r.how ?? ""}` : String(r.how ?? "shown"), ok: r.verified !== false, ms: this.now() - began, ...this.mark(t) });
        this.bubble(t); this.changed();
        if (!r.shown && cmd.do === "click" && (el?.role === "PopUpButton" || el?.role === "MenuButton")) { // its choices are only in a fresh list
          t.opened = cmd.ref;
          t.history[t.history.length - 1] += ". Its menu is open now: click a MenuItem to choose, or press escape to close it.";
          return { ok: false };
        }
        return { ok: true };
      } catch (e) {
        if (t.over) return { ok: false };
        const code = e instanceof HandsFailure ? e.code : "failed", why = e instanceof Error ? e.message : String(e);
        if (code === "paused" && tries < 20) { t.paused = true; this.bubble(t); this.changed(); continue; }
        if (code === "covers" && !t.cover) {
          if (!(await this.confirm(t, `${text}? ${why}`))) { if (t.over) return { ok: false }; t.steps.splice(t.steps.indexOf(step), 1); return this.declined(t, text); }
          t.cover = true; continue;
        }
        if (code === "needs_confirm" && !confirmed) {
          if (!t.final && !(await this.until(t, () => t.final))) return { ok: false };
          if (!(await this.confirm(t, `${text}? ${why}`))) { if (t.over) return { ok: false }; step.state = "failed"; t.steps.splice(t.steps.indexOf(step), 1); return this.declined(t, text); }
          confirmed = true; continue;
        }
        this.d.log?.({ at: new Date(this.now()).toISOString(), task: t.id, kind: cmd.do, how: code, ok: false, ms: this.now() - began });
        if (code === "no_permission" || code === "gone" || code === "terminal") { this.finish(t, "failed", why); return { ok: false }; }
        return fail(why);
      }
    }
  }

  private declined(t: Task, text: string): { ok: boolean } {
    this.finish(t, "finished", `Not done: ${text}. You said no.`);
    return { ok: false };
  }

  private async confirm(t: Task, text: string): Promise<boolean> { return (await this.question(t, text, "confirm")) === "yes"; }
  private question(t: Task, text: string, kind: Ask["kind"]): Promise<string | undefined> {
    return new Promise((resolve) => {
      t.ask = { id: `${t.id}-q${++this.seq}`, text, kind };
      t.answer = (v) => { t.ask = undefined; t.answer = undefined; if (v !== undefined) this.bubble(t); this.changed(); resolve(v); };
      this.bubble(t); this.changed();
    });
  }

  private async look(t: Task): Promise<Screen | undefined> {
    try {
      const s = (await this.d.helper.call("snapshot", { ...(t.mode === "full" || !t.pid ? {} : { pid: t.pid }), max: 160 })) as unknown as Screen;
      if (t.mode === "full") t.pid = s.pid;
      return s;
    } catch (e) {
      if (e instanceof HandsFailure && (e.code === "no_permission" || e.code === "gone")) throw e;
      return undefined; // a terminal or an app with no window: the planner may still open another app
    }
  }

  private async ask(model: string, content: string, images?: string[]): Promise<string> {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), images ? 15_000 : 5_000);
    let out = "";
    try {
      for await (const ev of this.d.models().provider.stream({ model, messages: [{ role: "user", content, ...(images ? { images } : {}) }], tools: [], signal: ac.signal, noReasoning: true, ...(images ? { pinModel: true } : {}) })) if (ev.type === "text") out += ev.delta;
    } finally { clearTimeout(timer); }
    return out;
  }

  /** A yes or no from the small model. A slow or broken check never blocks the user: it counts as yes. */
  private async judge(which: "meant" | "done", about: string, ifBroken = true): Promise<boolean> {
    const began = this.now();
    try {
      const a = await this.ask(this.d.models().fast, `${prompts.judge[which]}\n\n${about}`);
      this.d.log?.({ at: new Date(this.now()).toISOString(), task: this.task?.id ?? "", kind: `check:${which}`, ok: true, ms: this.now() - began });
      return !/^\W*no\b/i.test(a);
    } catch { return ifBroken; }
  }

  private async ground(t: Task, see: string): Promise<{ x: number; y: number } | undefined> {
    const m = this.d.models();
    if (!m.seesImages || !t.pid) return undefined;
    const g = await this.d.helper.call("grab", { pid: t.pid });
    const a = await this.ask(m.main, prompts.grounding + see, [`data:image/jpeg;base64,${g.jpeg}`]);
    const r = /"x"\s*:\s*(\d+(?:\.\d+)?)\s*,\s*"y"\s*:\s*(\d+(?:\.\d+)?)/.exec(a);
    if (!r) return undefined;
    const x = Number(r[1]), y = Number(r[2]);
    if (x > 1000 || y > 1000) return undefined;
    return { x: g.x + (x / 1000) * (g.width / g.scale), y: g.y + (y / 1000) * (g.height / g.scale) };
  }
}
