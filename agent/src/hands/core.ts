// The planner's rules, read from shared/hands-v1.json (MIND reads the same file). Pure: no model, no helper, no clock.
// Every function here is covered by shared/cases.json.
import spec from "./shared/hands-v1.json" with { type: "json" };

export interface Command {
  do: string;
  ref?: string; see?: string; toRef?: string;
  text?: string; replace?: boolean;
  keys?: string; path?: string[];
  dir?: string; amount?: number; seconds?: number;
  app?: string; url?: string;
  note?: string;
}

export interface Control { ref: string; role: string; label: string; value?: string | number; x: number; y: number; w: number; h: number; enabled?: boolean; focused?: boolean; secure?: boolean }
export interface Screen { pid: number; app: string; bundle?: string; window: string; url?: string; menus?: string[]; elements: Control[]; truncated?: boolean }

export const prompts = {
  planner: spec.plannerPrompt.join("\n"),
  guide: spec.guidePrompt.join("\n"),
  stillTalking: spec.stillTalking,
  grounding: spec.groundingPrompt,
  judge: spec.judgePrompts,
};

const COMMANDS = spec.commands as Record<string, string[]>;
const DIRS = ["up", "down", "left", "right", "top", "bottom"];
const re = (p: string): RegExp => new RegExp(p, "i");

const FIELD: Record<string, (v: unknown) => boolean> = {
  path: (v) => Array.isArray(v) && v.length >= 2 && v.every((x) => typeof x === "string" && x !== ""),
  seconds: (v) => typeof v === "number" && Number.isFinite(v),
  amount: (v) => typeof v === "number" && Number.isFinite(v) && v > 0,
  replace: (v) => typeof v === "boolean",
  dir: (v) => typeof v === "string" && DIRS.includes(v),
  url: (v) => typeof v === "string" && /^https?:\/\/[^\s/]+/i.test(v),
};
const valid = (k: string, v: unknown): boolean => (FIELD[k] ?? ((x: unknown) => typeof x === "string" && x !== ""))(v);

/** One line of model output as a command, or undefined when it is not one. */
export function parseCommand(line: string): Command | undefined {
  const s = line.trim();
  if (!s.startsWith("{")) return undefined;
  let o: Record<string, unknown>;
  try { o = JSON.parse(s); } catch { return undefined; }
  const need = typeof o.do === "string" && Object.hasOwn(COMMANDS, o.do) ? COMMANDS[o.do] : undefined;
  if (!need) return undefined;
  const out: Record<string, unknown> = { do: o.do };
  for (const group of need) {
    const k = group.split("|").find((x) => o[x] !== undefined);
    if (!k || !valid(k, o[k])) return undefined;
    out[k] = o[k];
  }
  for (const k of spec.optional) if (o[k] !== undefined && out[k] === undefined && valid(k, o[k])) out[k] = o[k];
  return out as unknown as Command;
}

/** Turns streamed text into commands, each as soon as its line is complete. */
export class CommandReader {
  private buf = "";
  ended = false;
  push(chunk: string): Command[] {
    this.buf += chunk;
    const lines = this.buf.split("\n");
    this.buf = lines.pop() ?? "";
    return this.take(lines);
  }
  end(): Command[] { const l = this.buf; this.buf = ""; return this.take([l]); }
  private take(lines: string[]): Command[] {
    const out: Command[] = [];
    for (const l of lines) {
      if (this.ended) break;
      const c = parseCommand(l);
      if (!c) continue;
      out.push(c);
      if (spec.ends.includes(c.do)) this.ended = true;
    }
    return out;
  }
}

// ---- the request ----

const bare = (s: string): string => s.trim().replace(/[.!?,;\s]+$/, "");
const words = (s: string): string[] => s.toLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, " ").split(/\s+/).filter(Boolean);

/** A command that needs no model, or undefined. `isApp` answers whether such an app is installed. */
export function matchInstant(say: string, final: boolean, isApp: (name: string) => boolean): Command | undefined {
  const s = bare(say);
  for (const r of spec.instant as unknown as { match: string; run: Record<string, string>; keepCase?: boolean; finalOnly?: boolean; onlyIfApp?: boolean; not?: string }[]) {
    if (r.finalOnly && !final) continue;
    const m = re(r.match).exec(s);
    if (!m || (r.not && re(r.not).test(s))) continue;
    const run = Object.fromEntries(Object.entries(r.run).map(([k, v]) => [k, v.replace(/\$(\d)/g, (_, n) => { const g = m[Number(n)] ?? ""; return r.keepCase ? g : g.toLowerCase(); })]));
    if (r.onlyIfApp && !isApp(run.app)) continue;
    return run as unknown as Command;
  }
  return undefined;
}

export const isStopWord = (say: string): boolean => re(spec.stopWords).test(bare(say));
/** A half-spoken request that is already clear enough to plan on. */
export const isClear = (say: string): boolean => { const s = bare(say); return re(spec.clear.start).test(s) && !re(spec.clear.dangling).test(s); };

/** It begins like a command, so there is no need to ask whether it was meant for us. */
export const startsLikeRequest = (say: string): boolean => re(spec.clear.start).test(bare(say));

/** The words added since `was` begin a new clause, so the one planned on is complete. */
export function clauseDone(was: string, now: string): boolean {
  const a = words(was), b = words(now);
  return b.length > a.length && a.every((w, i) => w === b[i]) && re(spec.clear.nextClause).test(b.slice(a.length).join(" "));
}

/** The part of a sentence that is complete while the user is still talking: what came before the last "then ..." or "and open ...". */
export function settled(say: string): string | undefined {
  const raw = say.trim().split(/\s+/);
  for (let i = raw.length - 1; i > 1; i--) if (settledAt(raw, i)) return raw.slice(0, i).join(" ").replace(/[,;.]+$/, "");
  return undefined;
}
function settledAt(raw: string[], i: number): boolean {
  const rest = words(raw.slice(i).join(" ")).join(" "), done = raw.slice(0, i).join(" ").replace(/[,;.]+$/, "");
  if (!re(spec.clear.nextClause).test(rest) || re(spec.clear.noSplit).test(done) || !isClear(done)) return false;
  return !re(spec.clear.thenOnly).test(done) || /^(then|and then|after that)\b/i.test(rest);
}

/** The separate parts of what was said, without the joining words. While the user talks, pass only what `settled` returned. */
export function parts(say: string): string[] {
  const raw = say.trim().split(/\s+/), out: string[] = [];
  let from = 0;
  const strip = (s: string): string => bare(s.replace(/^((and )?then|after that|and( also| please)?)[ ,]+/i, ""));
  for (let i = 2; i <= raw.length; i++) {
    if (i === raw.length || settledAt(raw, i)) { const p = strip(raw.slice(from, i).join(" ")); if (p) out.push(p); from = i; }
  }
  return out;
}

const plainLabel = (s: string): string => words(s).filter((w) => !["your", "my", "the", "a"].includes(w)).join(" ");
/** A part that names its control outright, as a command. Undefined when it is not certain: the model decides then. */
export function direct(part: string, els: Control[]): Command | undefined {
  const s = bare(part);
  for (const r of spec.direct.rules as unknown as { match: string; roles: string[]; on?: string; only?: boolean; run: Record<string, unknown>; not?: string }[]) {
    const m = re(r.match).exec(s);
    if (!m || (r.not && re(r.not).test(s))) continue;
    const fill = (v: string): string => v.replace(/\$(\d)/g, (_, n) => m[Number(n)] ?? "");
    const all = els.filter((e) => r.roles.includes(e.role) && e.enabled !== false && !e.secure && (r.only || plainLabel(e.label) === plainLabel(fill(r.on!))));
    const same = all.length > 1 ? all.filter((e) => e.role !== "StaticText") : all; // a check box and the words beside it are one thing
    if (same.length !== 1 || !same[0].ref) continue;
    if (r.run.do === "click" && TOGGLES.includes(same[0].role) && (String(same[0].value) === "1" || String(same[0].value) === "true")) continue; // already on: a click would turn it off
    return { ...Object.fromEntries(Object.entries(r.run).map(([k, v]) => [k, typeof v === "string" ? fill(v) : v])), ref: same[0].ref } as unknown as Command;
  }
  return undefined;
}

/** May this run while the user is still in the middle of the clause? */
export function runsEarly(cmd: Command, el: Control | null | undefined, say: string): boolean {
  if (spec.early.commands.includes(cmd.do)) return true;
  if (cmd.do !== "click" || !el) return false;
  if (spec.early.clickRoles.includes(el.role)) return true;
  const label = words(el.label).join(" ");
  return label !== "" && ` ${words(say).join(" ")} `.includes(` ${label} `);
}

/** "Press next three times", "keep clicking": the same step may run again. */
export const wantsRepeat = (say: string): boolean => re(spec.repeat).test(say);

/** The control the words name outright, so the companion can head there before the model answers. The longest label wins. Never used to act. */
export function mentioned(say: string, els: Control[]): Control | undefined {
  const said = ` ${words(say).join(" ")} `;
  let best: Control | undefined, size = 0;
  for (const e of els) {
    const label = words(e.label).filter((w) => !["your", "my", "the", "a"].includes(w)).join(" ");
    if (label.length > 2 && label.length > size && said.includes(` ${label} `)) { best = e; size = label.length; }
  }
  return best;
}

/** How a longer transcript relates to the one that was planned on. */
export function compare(was: string, now: string): "same" | "extends" | "changed" {
  const a = words(was), b = words(now);
  if (a.length > b.length || a.some((w, i) => w !== b[i])) return "changed";
  if (a.length === b.length) return "same";
  return re(spec.clear.changed).test(b.slice(a.length).join(" ")) ? "changed" : "extends";
}

// ---- may it run? ----

export interface DecideInput { cmd: Command; app?: string; el?: Control | null; guarded?: boolean; readOnly?: boolean; final?: boolean }
export interface Decision { do: "allow" | "confirm" | "wait" | "refuse"; why?: string }

const c = spec.confirm;
const PASSIVE = ["scroll", "point", "say", "look", "wait", "ask", "done"];
export const isTerminalName = (n: string): boolean => c.terminalApps.includes(n.toLowerCase().replace(/\.app$/, "").trim());

export function decide(i: DecideInput): Decision {
  const { cmd } = i;
  const no = (why: string): Decision => ({ do: "refuse", why });
  if ((i.app && isTerminalName(i.app) && cmd.do !== "open") || (cmd.app && isTerminalName(cmd.app))) return no("Terminals are off limits.");
  if (i.readOnly && !PASSIVE.includes(cmd.do)) return no("This is a read-only run.");
  if (cmd.see && i.guarded) return no("This model only uses controls from the list.");
  if (cmd.ref && !i.el) return no(`There is no control ${cmd.ref} in the list.`);
  if (cmd.do === "type" && i.el?.secure) return no("That is a password field. The user types it.");
  if (cmd.do === "type" && re(c.secretText).test(cmd.text ?? "")) return no("That looks like a card number. The user types it.");

  const risky = (s: string): boolean => s.length <= 80 && (re(c.risky).test(s) || (i.guarded === true && re(c.guardedRisky).test(s)));
  let why: string | undefined;
  if (/click$/.test(cmd.do) || cmd.do === "drag") {
    if (cmd.see && risky(cmd.see)) why = `Click "${cmd.see}"?`;
    else if (i.el && c.controlRoles.includes(i.el.role)) {
      if (!i.el.label) why = "Click a button that has no name?";
      else if (risky(i.el.label)) why = `Click "${i.el.label}"?`;
    }
  } else if (cmd.do === "choose" && risky(cmd.text ?? "")) why = `Choose ${cmd.text}?`;
  else if (cmd.do === "menu" && cmd.path?.some(risky)) why = `Choose ${cmd.path.join(" > ")}?`;
  else if (cmd.do === "press" && c.riskyKeys.includes((cmd.keys ?? "").toLowerCase().replace(/\s/g, ""))) why = `Press ${cmd.keys}?`;
  if (!why) return { do: "allow" };
  return i.final === false ? { do: "wait", why } : { do: "confirm", why };
}

// ---- what the model sees ----

const TOGGLES = ["CheckBox", "RadioButton", "Switch"];
export const isToggle = (el?: Control | null): boolean => !!el && TOGGLES.includes(el.role);

export function describeScreen(s: Screen): string {
  const head = `App: ${s.app}. Window: ${s.window || "none"}.${s.url ? ` Page: ${s.url}.` : ""}${s.menus?.length ? ` Menus: ${s.menus.join(", ")}.` : ""}`;
  const lines = s.elements.map((e) => {
    const toggle = TOGGLES.includes(e.role), on = String(e.value) === "1" || String(e.value) === "true";
    const flags = [toggle && (on ? "on" : "off"), e.secure && "password", e.focused && "focused", e.enabled === false && "disabled"].filter(Boolean);
    return `${e.ref} ${e.role} ${JSON.stringify(e.label)}${e.value !== undefined && !e.secure && !toggle ? ` = ${JSON.stringify(e.value)}` : ""}${flags.length ? ` (${flags.join(", ")})` : ""}`;
  });
  return `${head}\n${lines.join("\n") || "(no controls are listed for this window)"}${s.truncated ? "\n(the list is cut short)" : ""}`;
}

export function describeCommand(cmd: Command, el?: Control | null): string {
  if (cmd.note) return cmd.note;
  const on = el?.label || cmd.see || "";
  switch (cmd.do) {
    case "click": return on ? `Click ${on}` : "Click";
    case "double_click": return `Double-click ${on}`.trim();
    case "right_click": return `Right-click ${on}`.trim();
    case "type": return `Type "${(cmd.text ?? "").length > 40 ? `${cmd.text!.slice(0, 37)}...` : cmd.text}"${on ? ` in ${on}` : ""}`;
    case "choose": return `Choose ${cmd.text}${on ? ` in ${on}` : ""}`;
    case "press": return `Press ${cmd.keys}`;
    case "menu": return (cmd.path ?? []).join(" > ");
    case "scroll": return cmd.dir === "top" || cmd.dir === "bottom" ? `Go to the ${cmd.dir}` : `Scroll ${cmd.dir}`;
    case "drag": return `Drag ${on}`.trim();
    case "open": return `Open ${cmd.app ?? cmd.url}`;
    case "wait": return "Wait a moment";
    default: return cmd.text ?? cmd.do;
  }
}
