// Guarded screen control for models that miss clicks (Qwen first: 4/12 on the click-grounding test on a client estimating app in raw pixels, 9/12 in 0-1000
// coordinates, Opus 12/12; to-do 96f66ac4, Dec 11 2026). A wrong click there can write to a client estimate, so in guarded mode:
//   1. x/y are 0-1000 of the latest screenshot's width and height (the mode that scored 9/12), mapped here to screenshot pixels.
//   2. Every click names its `target`. After a click the model must look at the screenshot and call verify before it types or presses a key.
//   3. A click on a save/commit control ("Next >", Save, OK, Finish...) needs a hover (move) to the same spot, a verify ok on that hover's
//      screenshot, and recheck:true on the click.
//   4. Two failed verifies in a session lock all input for that session: the model must stop, touch nothing and raise an alert.
//   5. Read-only (DAEBOT_COMPUTER_READONLY=1, or read_only:true once in a session): no typing and no commit clicks at all.
// The state is per chat session and lives in memory; a new session starts clean.

export type Step = { action: string; args: Record<string, unknown> };

export const NORM = 1000;
/** Commit and destructive controls. Matched on the click's `target` label. */
export const COMMIT_RE = /\b(next|save|commit|finish|submit|apply|ok|okay|done|close|yes|accept|post|upload|send|delete|remove|replace|overwrite|import|export|sync|create|confirm|continue|print)\b|>\s*$/i;
/** Keys that only cancel or move focus never need a verify first. */
const SAFE_KEYS = /^(esc|escape)$/i;
const HOVER_TOLERANCE = 8; // 0-1000 units (~1% of the screen) between the hover and the commit click
export const MAX_VERIFY_FAILS = 2;

const truthy = (v: string | undefined) => /^(1|true|yes|on)$/i.test((v ?? "").trim());
const falsy = (v: string | undefined) => /^(0|false|no|off)$/i.test((v ?? "").trim());

/** Guarded mode: DAEBOT_COMPUTER_GUARD=1 forces it on, =0 off; otherwise on for Qwen models (qwen/... on OpenRouter or MIND). */
export function guardedModel(model: string | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (truthy(env.DAEBOT_COMPUTER_GUARD)) return true;
  if (falsy(env.DAEBOT_COMPUTER_GUARD)) return false;
  return /(^|[\/:])qwen/i.test(model ?? "");
}

export const readOnlyEnv = (env: NodeJS.ProcessEnv = process.env): boolean => truthy(env.DAEBOT_COMPUTER_READONLY);

export interface GuardState {
  frame?: { width: number; height: number };
  /** A click happened and its screenshot has not been verified yet. */
  pending?: { target: string; x: number; y: number };
  /** The last call was a hover on this spot (0-1000), not verified yet. */
  hover?: { target: string; x: number; y: number };
  /** A verified hover: the next commit click must land here. */
  armed?: { target: string; x: number; y: number };
  fails: number;
  locked: boolean;
  readOnly: boolean;
}

export const newGuardState = (): GuardState => ({ fails: 0, locked: false, readOnly: false });

const n = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);
const label = (v: unknown): string => (typeof v === "string" ? v.trim().slice(0, 120) : "");
const isClick = (a: string) => a === "click" || a === "double_click" || a === "right_click";
const isInput = (a: string) => a !== "screenshot" && a !== "wait" && a !== "verify";

export const LOCKED_MSG =
  "computer (guarded): STOPPED. Two verifications failed in this session, so all mouse and keyboard input is locked. Do not click, type or save anything else. " +
  "Leave the estimate exactly as it is (do not press Next, Save or OK). Post an alert on the client to-do for this job with mind_todos (comment) saying which field you were trying to reach, what you saw instead, and that the estimate was left untouched, then end the run.";

/** Map one step's 0-1000 coordinates to screenshot pixels (in place on a copy). */
function toPixels(a: Record<string, unknown>, frame: { width: number; height: number }): Record<string, unknown> | string {
  const out = { ...a };
  for (const [k, dim] of [["x", frame.width], ["y", frame.height], ["to_x", frame.width], ["to_y", frame.height]] as const) {
    if (a[k] === undefined) continue;
    const v = n(a[k]);
    if (v === undefined || v < 0 || v > NORM) return `${k} must be 0-${NORM} (a fraction of the screenshot, in thousandths), got ${String(a[k])}`;
    out[k] = Math.min(dim - 1, Math.round((v / NORM) * dim));
  }
  return out;
}

export type GuardCheck = { ok: true; steps: Step[]; verifyOnly?: string } | { ok: false; error: string };

/**
 * Check one computer call against the guard and turn its 0-1000 coordinates into screenshot pixels. Does not change `st` except for
 * a verify-only call (which is the whole point of that call) and the sticky read_only flag; commit() records the rest after the call ran.
 */
export function guardCheck(st: GuardState, steps: Step[], opts: { readOnly?: boolean; dryRun?: boolean; noFinalShot?: boolean } = {}): GuardCheck {
  if (opts.readOnly) st.readOnly = true;
  const verifies = steps.filter((s) => s.action === "verify");
  if (verifies.length) {
    if (steps.length !== 1) return { ok: false, error: "computer (guarded): send verify alone, as its own call, after you have looked at the screenshot." };
    return { ok: true, steps: [], verifyOnly: applyVerify(st, verifies[0].args) };
  }
  const acts = steps.some((s) => isInput(s.action));
  if (st.locked && acts) return { ok: false, error: LOCKED_MSG };
  if (acts && !st.frame) return { ok: false, error: "computer (guarded): take a screenshot first. Coordinates are 0-1000 of the latest screenshot, so there must be one." };
  if (st.pending && acts && !opts.dryRun) {
    return { ok: false, error: `computer (guarded): your last click (on "${st.pending.target}") is not verified. Look at its screenshot and call {action:"verify", target, ok:true|false, seen:"what is focused or selected now"} before any other input.` };
  }
  const out: Step[] = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const tag = steps.length > 1 ? `step ${i + 1}: ` : "";
    if (isClick(s.action)) {
      const target = label(s.args.target);
      if (!target) return { ok: false, error: `computer (guarded): ${tag}every click needs target: the exact control or cell you mean to click, as it reads on screen (e.g. "Quantity cell, row 3", "Next >").` };
      if (s.args.screenshot === false || opts.noFinalShot) return { ok: false, error: `computer (guarded): ${tag}a click must return a screenshot so you can verify where it landed. Do not pass screenshot:false.` };
      if (i !== steps.length - 1 || steps.slice(i + 1).some((x) => isInput(x.action))) {
        return { ok: false, error: `computer (guarded): ${tag}a click must be the last input of its call, so you can verify where it landed before doing anything else. Split the batch.` };
      }
      if (COMMIT_RE.test(target) && s.action !== "right_click") {
        if (st.readOnly) return { ok: false, error: `computer (guarded, read-only): ${tag}"${target}" is a save/commit control and this run is read-only. Do not click it. Navigate and read only.` };
        const a = st.armed;
        const x = n(s.args.x), y = n(s.args.y);
        if (s.args.recheck !== true || !a || x === undefined || y === undefined || Math.abs(a.x - x) > HOVER_TOLERANCE || Math.abs(a.y - y) > HOVER_TOLERANCE) {
          return { ok: false, error: `computer (guarded): ${tag}"${target}" saves or commits. First hover it ({action:"move", x, y, target}), look at that screenshot, call verify ok:true if the pointer is on exactly that control, then click the same x,y with recheck:true.` };
        }
      }
    }
    if (s.action === "move" && s.args.x !== undefined && i !== steps.length - 1 && label(s.args.target) && COMMIT_RE.test(label(s.args.target))) {
      return { ok: false, error: `computer (guarded): ${tag}hover a save/commit control as the last step of its call, then verify it.` };
    }
    if (s.action === "type" || (s.action === "key" && !SAFE_KEYS.test(String(s.args.keys ?? "").trim()))) {
      if (st.readOnly) return { ok: false, error: `computer (guarded, read-only): ${tag}no typing or key presses in a read-only run (Escape is allowed). Navigate and read only.` };
    }
    if (s.action === "drag" && st.readOnly) return { ok: false, error: `computer (guarded, read-only): ${tag}no dragging in a read-only run.` };
    const px = s.args.x !== undefined || s.args.to_x !== undefined ? toPixels(s.args, st.frame!) : s.args;
    if (typeof px === "string") return { ok: false, error: `computer (guarded): ${tag}${px}` };
    out.push({ action: s.action, args: px });
  }
  return { ok: true, steps: out };
}

function applyVerify(st: GuardState, a: Record<string, unknown>): string {
  const target = label(a.target);
  const seen = label(a.seen);
  const subject = st.pending ?? st.hover;
  if (!subject) return "Nothing to verify: no click or hover is waiting. Carry on.";
  if (target && subject.target && target.toLowerCase() !== subject.target.toLowerCase()) {
    // A verify for something else is a failed verify: the model has lost track of where it is.
    a = { ...a, ok: false };
  }
  if (a.ok === true) {
    const was = st.pending ? "click" : "hover";
    if (!st.pending && st.hover) st.armed = { ...st.hover };
    st.pending = undefined; st.hover = undefined;
    return `Verified the ${was} on "${subject.target}"${seen ? ` (${seen})` : ""}.${st.armed && was === "hover" ? ` To commit, click the same x,y (${st.armed.x},${st.armed.y}) with target "${st.armed.target}" and recheck:true.` : " You may type into it now."}`;
  }
  st.fails++;
  st.pending = undefined; st.hover = undefined; st.armed = undefined;
  if (st.fails >= MAX_VERIFY_FAILS) { st.locked = true; return LOCKED_MSG; }
  return `Verification failed (${st.fails} of ${MAX_VERIFY_FAILS}) for "${subject.target}"${seen ? `: you saw ${seen}` : ""}. Do not type. Press Escape if a wrong cell is in edit mode, take a fresh screenshot, and try the click once more. One more failure stops the run.`;
}

/** After the call ran: remember the frame size, and what now needs a verify. */
export function guardCommit(st: GuardState, rawSteps: Step[], frame?: { width: number; height: number }, dryRun = false): void {
  if (frame) st.frame = { width: frame.width, height: frame.height };
  if (dryRun) return;
  const last = [...rawSteps].reverse().find((s) => isInput(s.action));
  if (!last) return;
  const x = n(last.args.x) ?? -1, y = n(last.args.y) ?? -1, target = label(last.args.target);
  if (isClick(last.action)) {
    st.pending = { target, x, y };
    st.hover = undefined;
    // A commit click consumes the armed hover.
    st.armed = undefined;
  } else if (last.action === "move" && target && COMMIT_RE.test(target)) {
    st.hover = { target, x, y };
    st.armed = undefined;
  } else {
    st.armed = undefined;
  }
}

/** Text appended to every guarded result so the model keeps the rules in view. */
export function guardNote(st: GuardState): string {
  const bits = ["Guarded mode: x/y are 0-1000 of this screenshot (0,0 top-left, 1000,1000 bottom-right)."];
  if (st.readOnly) bits.push("Read-only run: no typing, no save/commit clicks.");
  if (st.pending) bits.push(`Next: verify the click on "${st.pending.target}" (action verify, ok true|false, seen).`);
  else if (st.hover) bits.push(`Next: verify the hover on "${st.hover.target}" before clicking it with recheck:true.`);
  if (st.fails) bits.push(`Failed verifications: ${st.fails} of ${MAX_VERIFY_FAILS}.`);
  return bits.join(" ");
}
