import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { daebotHome } from "../home.ts";
import { CONSOLE_PROCESSES, CONSOLE_WINDOW_CLASSES, RUN_DIALOG_TITLE } from "../routing.ts";
import { INPUT_CS, INPUT_CS_VERSION } from "./input-native-src.ts";

// Native Windows input for the `computer` tool: daebot-input.exe (SendInput, per-monitor DPI aware, Unicode typing),
// compiled once from input-native-src.ts with the C# compiler that ships with Windows and cached under ~/.daebot/bin.
// It replaces the inline PowerShell input path that Defender's AMSI scan blocks as "malicious content". When the
// helper cannot be built or started, the computer tool falls back to the PowerShell path. DAEBOT_NATIVE_INPUT=0 turns it off.

export type NativeRunner = (plan: NativePlan, signal?: AbortSignal) => Promise<{ code: number | null; stdout: string; stderr: string }>;

export type NativeOp =
  | { op: "mark"; n: number }
  | { op: "sleep"; ms: number }
  | { op: "shot"; settle: number }
  | { op: "move"; x: number; y: number }
  | { op: "click"; x: number; y: number; button: "left" | "right" | "middle"; count: number }
  | { op: "drag"; x: number; y: number; tx: number; ty: number }
  | { op: "scroll"; x?: number; y?: number; amount: number; horizontal?: boolean }
  | { op: "type"; text: string }
  | { op: "key"; mods: number[]; vk?: number; ch?: string };

export interface NativePlan { maxWidth: number; consoleProcs: string[]; consoleClasses: string[]; runTitle: string; hidePid?: number; ops: NativeOp[] }

export const nativeInputEnabled = (env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): boolean =>
  platform === "win32" && !/^(0|false|no|off)$/i.test((env.DAEBOT_NATIVE_INPUT ?? "").trim());

export function newPlan(maxWidth: number, hidePid?: number): NativePlan {
  return { maxWidth, consoleProcs: [...CONSOLE_PROCESSES], consoleClasses: [...CONSOLE_WINDOW_CLASSES], runTitle: RUN_DIALOG_TITLE, ...(hidePid ? { hidePid } : {}), ops: [] };
}

// ── keys ─────────────────────────────────────────────────────────────────────
const VK: Record<string, number> = {
  enter: 0x0d, return: 0x0d, tab: 0x09, esc: 0x1b, escape: 0x1b, backspace: 0x08, delete: 0x2e, del: 0x2e, insert: 0x2d, ins: 0x2d,
  home: 0x24, end: 0x23, pageup: 0x21, pgup: 0x21, pagedown: 0x22, pgdn: 0x22, up: 0x26, down: 0x28, left: 0x25, right: 0x27,
  space: 0x20, capslock: 0x14, printscreen: 0x2c, prtsc: 0x2c, menu: 0x5d, apps: 0x5d, pause: 0x13, numlock: 0x90, scrolllock: 0x91,
};
for (let i = 1; i <= 24; i++) VK[`f${i}`] = 0x6f + i;
const MOD_VK: Record<string, number> = { ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5b, windows: 0x5b, meta: 0x5b };

/** "ctrl+shift+s" -> mods [ctrl, shift] + ch "s"; "enter" -> vk 0x0d; "win" -> the Windows key alone; "ctrl+alt+delete" is refused. */
export function toKeyOp(combo: string): { mods: number[]; vk?: number; ch?: string } | { error: string } {
  const parts = combo.toLowerCase().split("+").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return { error: "key: empty key" };
  // "ctrl++" means ctrl and the plus key
  if (combo.trim().endsWith("++")) parts.push("+");
  const last = parts[parts.length - 1];
  const modNames = parts.slice(0, -1);
  const mods: number[] = [];
  for (const m of modNames) {
    const v = MOD_VK[m];
    if (v === undefined) return { error: `key: unknown modifier "${m}" (use ctrl, alt, shift, win)` };
    if (!mods.includes(v)) mods.push(v);
  }
  if (mods.includes(0x11) && mods.includes(0x12) && (last === "delete" || last === "del")) return { error: "key: ctrl+alt+delete cannot be sent" };
  if (MOD_VK[last] !== undefined) {
    if (mods.length) return { error: "key: a combo must end with a key that is not a modifier" };
    return { mods: [], vk: MOD_VK[last] };
  }
  if (VK[last] !== undefined) return { mods, vk: VK[last] };
  if ([...last].length === 1) return { mods, ch: last };
  return { error: `key: unknown key "${last}"` };
}

// ── plan building (same validation and messages as the PowerShell path) ─────
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Math.round(Number(v)) : undefined);

export function stepOps(action: string, args: Record<string, unknown>, limits: { maxText: number; maxWaitS: number }): { ops: NativeOp[] } | { error: string } {
  const x = num(args.x), y = num(args.y);
  const needXY = () => (x === undefined || y === undefined || x < 0 || y < 0 ? `${action}: x and y are required (screenshot pixels, from the latest screenshot)` : undefined);
  switch (action) {
    case "screenshot": return { ops: [] };
    case "move": { const e = needXY(); return e ? { error: e } : { ops: [{ op: "move", x: x!, y: y! }] }; }
    case "click": case "double_click": case "right_click": {
      const e = needXY(); if (e) return { error: e };
      const button = action === "right_click" || args.button === "right" ? "right" : args.button === "middle" ? "middle" : "left";
      return { ops: [{ op: "click", x: x!, y: y!, button, count: action === "double_click" ? 2 : 1 }] };
    }
    case "drag": {
      const e = needXY(); if (e) return { error: e };
      const tx = num(args.to_x), ty = num(args.to_y);
      if (tx === undefined || ty === undefined || tx < 0 || ty < 0) return { error: "drag: to_x and to_y are required" };
      return { ops: [{ op: "drag", x: x!, y: y!, tx, ty }] };
    }
    case "type": {
      const text = args.text;
      if (typeof text !== "string" || text === "") return { error: "type: text is required" };
      if (text.length > limits.maxText) return { error: `type: text is over ${limits.maxText} characters; send it in parts` };
      return { ops: [{ op: "type", text }] };
    }
    case "key": {
      const combo = args.keys;
      if (typeof combo !== "string" || combo.trim() === "") return { error: 'key: keys is required, e.g. "enter", "ctrl+s", "alt+f4"' };
      const k = toKeyOp(combo);
      if ("error" in k) return k;
      return { ops: [{ op: "key", ...k }] };
    }
    case "scroll": {
      const amount = num(args.amount) ?? -3;
      if (amount === 0 || Math.abs(amount) > 50) return { error: "scroll: amount must be between -50 and 50 and not 0 (negative scrolls down)" };
      const horizontal = args.horizontal === true ? { horizontal: true } : {};
      return { ops: [x !== undefined && y !== undefined ? { op: "scroll", x, y, amount, ...horizontal } : { op: "scroll", amount, ...horizontal }] };
    }
    case "wait": {
      const s = Math.min(limits.maxWaitS, Math.max(0, Number(args.seconds) || 1));
      return { ops: [{ op: "sleep", ms: Math.round(s * 1000) }] };
    }
  }
  return { error: `unknown action ${action}` };
}

/** The whole call as one plan: the same step markers, settles and screenshots the PowerShell batch script produced. */
export function buildPlan(steps: { action: string; args: Record<string, unknown>; shot: boolean }[], finalShot: boolean,
  o: { maxWidth: number; settleMs: number; stepSettleMs: number; maxText: number; maxWaitS: number; hidePid?: number }): { plan: NativePlan } | { error: string } {
  const plan = newPlan(o.maxWidth, o.hidePid);
  for (let i = 0; i < steps.length; i++) {
    const r = stepOps(steps[i].action, steps[i].args, o);
    if ("error" in r) return { error: steps.length > 1 ? `step ${i + 1}: ${r.error}` : r.error };
    plan.ops.push(...r.ops, { op: "mark", n: i + 1 });
    if (i < steps.length - 1) plan.ops.push(steps[i].shot ? { op: "shot", settle: o.stepSettleMs } : { op: "sleep", ms: o.stepSettleMs });
  }
  if (finalShot || steps[steps.length - 1]?.shot) plan.ops.push({ op: "shot", settle: o.settleMs });
  return { plan };
}

// ── helper build and run ─────────────────────────────────────────────────────
const FRAMEWORK_DIRS = ["C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319", "C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319"];
const SOURCE_HASH = createHash("sha256").update(INPUT_CS_VERSION + "\n" + INPUT_CS).digest("hex").slice(0, 12);

export function helperPath(home: string = daebotHome()): string {
  return join(home, "bin", `daebot-input-${SOURCE_HASH}.exe`);
}

let building: Promise<{ path?: string; error?: string }> | undefined;

/** Path of a working daebot-input.exe (compiled now if needed), or why there is none. Cached for the process. */
export function ensureInputHelper(home: string = daebotHome()): Promise<{ path?: string; error?: string }> {
  if (!building) building = buildHelper(home).then((r) => { if (r.error) building = undefined; return r; });
  return building;
}

async function buildHelper(home: string): Promise<{ path?: string; error?: string }> {
  const out = helperPath(home);
  if (existsSync(out) && probe(out)) return { path: out };
  const fw = FRAMEWORK_DIRS.find((d) => existsSync(join(d, "csc.exe")));
  if (!fw) return { error: "no .NET Framework 4 C# compiler (csc.exe) on this PC" };
  const work = join(tmpdir(), `daebot-input-${randomBytes(4).toString("hex")}`);
  try {
    mkdirSync(work, { recursive: true });
    mkdirSync(join(home, "bin"), { recursive: true });
    const src = join(work, "daebot-input.cs");
    const tmpExe = join(work, "daebot-input.exe");
    writeFileSync(src, INPUT_CS, "utf8");
    const r = spawnSync(join(fw, "csc.exe"), ["/nologo", "/target:exe", "/optimize+", "/platform:anycpu", `/out:${tmpExe}`,
      `/r:${join(fw, "System.Drawing.dll")}`, `/r:${join(fw, "System.Windows.Forms.dll")}`, `/r:${join(fw, "System.Web.Extensions.dll")}`, src],
      { encoding: "utf8", windowsHide: true, timeout: 60_000 });
    if (r.status !== 0 || !existsSync(tmpExe)) return { error: `csc failed: ${(r.stdout || r.stderr || String(r.error ?? "")).replace(/\s+/g, " ").slice(0, 300)}` };
    renameSync(tmpExe, out);
    if (!probe(out)) return { error: "the input helper was built but does not start (antivirus may have quarantined it)" };
    return { path: out };
  } catch (e) {
    return { error: `could not build the input helper: ${(e as Error).message}` };
  } finally {
    try { rmSync(work, { recursive: true, force: true }); } catch { /* temp */ }
  }
}

function probe(exe: string): boolean {
  const r = spawnSync(exe, [], { input: '{"probe":true}', encoding: "utf8", windowsHide: true, timeout: 15_000 });
  return r.status === 0 && /DAEBOT_INPUT_OK/.test(r.stdout ?? "");
}

/** Production runner: ensures the helper, sends the plan on stdin. code null + stderr "NATIVE_UNAVAILABLE ..." means fall back. */
export const runNativePlan = (timeoutMs: number): NativeRunner => async (plan, signal) => {
  const h = await ensureInputHelper();
  if (!h.path) return { code: null, stdout: "", stderr: `NATIVE_UNAVAILABLE ${h.error ?? ""}` };
  return new Promise((resolve) => {
    const child = spawn(h.path!, [], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let stdout = "", stderr = "";
    child.stdout.on("data", (d: Buffer) => { stdout += d.toString("utf8"); });
    child.stderr.on("data", (d: Buffer) => { if (stderr.length < 8000) stderr += d.toString("utf8"); });
    const kill = () => { try { child.kill(); } catch { /* gone */ } };
    const timer = setTimeout(kill, timeoutMs);
    signal?.addEventListener("abort", kill, { once: true });
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: null, stdout, stderr: `NATIVE_UNAVAILABLE ${e.message}` }); });
    child.on("close", (code) => { clearTimeout(timer); signal?.removeEventListener("abort", kill); resolve({ code, stdout, stderr }); });
    child.stdin.end(JSON.stringify(plan));
  });
};

export const nativeUnavailable = (r: { code: number | null; stderr: string }): boolean => r.code === null && r.stderr.startsWith("NATIVE_UNAVAILABLE");
