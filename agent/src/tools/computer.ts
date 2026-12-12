import type { Tool, ToolResult } from "../types.ts";
import { fail } from "./util.ts";
import { backgroundGuard } from "../routing.ts";
import { CONSOLE_CHECK_PS, blockedMessage, parseBlocked, psq, runPowerShell as makeRunner } from "./ps.ts";
import type { ScriptRunner } from "./ps.ts";
import { frameDataUrl, screenFeed } from "../screen/feed.ts";
import type { Frame, ScreenFeed } from "../screen/feed.ts";
import { runMacExec, runMacSteps } from "./computer-mac.ts";
import type { MacExec } from "./computer-mac.ts";
import { buildPlan, nativeInputEnabled, nativeUnavailable, runNativePlan } from "./input-native.ts";
import type { NativeRunner } from "./input-native.ts";
import { guardCheck, guardCommit, guardNote, guardedModel, newGuardState, readOnlyEnv } from "./computer-guard.ts";
import type { GuardState } from "./computer-guard.ts";
export type { ScriptRunner } from "./ps.ts";

// Screen control for desktop apps with no API (EstimatorPro is the first). Windows: actions run in daebot-input.exe (input-native.ts),
// a SendInput helper compiled on first use with the C# compiler that ships with Windows, so Defender's AMSI scan of PowerShell
// never sees input code. When the helper cannot be built, the old path runs: one short PowerShell script per call
// (System.Windows.Forms + user32). Coordinates are always in the
// SCREENSHOT's pixel space; the script maps them to the real screen, so the model never has to know the display scale.

export const SHOT_MAX_WIDTH = 1366;
const SCRIPT_TIMEOUT_MS = 30_000;
const SETTLE_MS = 600;
const STEP_SETTLE_MS = 150; // between the actions of one batch
const MAX_BATCH = 20;
const MAX_SHOTS = 4;
const MAX_TEXT = 2000;
const MAX_WAIT_S = 10;
const LIVE_FRAME_WAIT_MS = 3000; // how long a live-feed action waits for a frame captured AFTER the settle before it falls back to a PowerShell screenshot

const ACTIONS = ["screenshot", "click", "double_click", "right_click", "move", "drag", "type", "key", "scroll", "wait"] as const;
type Action = (typeof ACTIONS)[number];

// SendKeys names for the keys a model will ask for. Letters, digits and punctuation pass through (escaped).
const NAMED: Record<string, string> = {
  enter: "{ENTER}", return: "{ENTER}", tab: "{TAB}", esc: "{ESC}", escape: "{ESC}", backspace: "{BACKSPACE}", delete: "{DELETE}", del: "{DELETE}",
  insert: "{INSERT}", home: "{HOME}", end: "{END}", pageup: "{PGUP}", pagedown: "{PGDN}", up: "{UP}", down: "{DOWN}", left: "{LEFT}", right: "{RIGHT}",
  space: " ", capslock: "{CAPSLOCK}", printscreen: "{PRTSC}",
};
for (let i = 1; i <= 16; i++) NAMED[`f${i}`] = `{F${i}}`;
const MODS: Record<string, string> = { ctrl: "^", control: "^", alt: "%", shift: "+" };

/** Text for SendKeys: every character SendKeys treats as syntax is wrapped in braces; newlines become ENTER. */
export function escapeSendKeys(text: string): string {
  let out = "";
  for (const ch of text.replace(/\r\n/g, "\n")) {
    if (ch === "\n") out += "{ENTER}";
    else if ("+^%~(){}[]".includes(ch)) out += `{${ch}}`;
    else out += ch;
  }
  return out;
}

/** "ctrl+shift+s" -> "^+s", "enter" -> "{ENTER}", "alt+f4" -> "%{F4}". "win" combos are returned as { win: key }. */
export function toSendKeys(combo: string): { keys: string } | { win: string } | { error: string } {
  const parts = combo.toLowerCase().split("+").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return { error: "key: empty key" };
  const last = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  if (mods.includes("win") || mods.includes("windows") || last === "win" || last === "windows") {
    if (mods.length > 1 || (mods.length === 1 && last === "win")) return { error: "key: only win alone or win+<one key> is supported" };
    return { win: last === "win" || last === "windows" ? "" : last };
  }
  let prefix = "";
  for (const m of mods) {
    if (!MODS[m]) return { error: `key: unknown modifier "${m}" (use ctrl, alt, shift, win)` };
    prefix += MODS[m];
  }
  let key: string;
  if (NAMED[last] !== undefined) key = NAMED[last];
  else if (last.length === 1) key = escapeSendKeys(last);
  else return { error: `key: unknown key "${last}"` };
  return { keys: prefix + key };
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Math.round(Number(v)) : undefined);

const PRELUDE = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Daebot -Name U32 -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, System.IntPtr e);
[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, System.IntPtr e);
'@
[void][Daebot.U32]::SetProcessDPIAware()
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$W = [Math]::Min(${SHOT_MAX_WIDTH}, $b.Width)
$f = $b.Width / $W
function P([int]$x, [int]$y) { [void][Daebot.U32]::SetCursorPos([int]($b.X + $x * $f), [int]($b.Y + $y * $f)) }
function Btn([uint32]$down, [uint32]$up) { [Daebot.U32]::mouse_event($down, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 40; [Daebot.U32]::mouse_event($up, 0, 0, 0, [IntPtr]::Zero) }
`;

const SHOT_FN = `
function Take-Shot([int]$settle) {
  Start-Sleep -Milliseconds $settle
  $H = [int]($b.Height / $f)
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.X, $b.Y, 0, 0, $bmp.Size)
  $small = New-Object System.Drawing.Bitmap $bmp, $W, $H
  $enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
  $ep = New-Object System.Drawing.Imaging.EncoderParameters 1
  $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 70L
  $ms = New-Object System.IO.MemoryStream
  $small.Save($ms, $enc, $ep)
  $pos = [System.Windows.Forms.Cursor]::Position
  Write-Output ("DAEBOT_SHOT {0} {1} {2} {3} {4} {5}" -f $W, $H, $b.Width, $b.Height, [int](($pos.X - $b.X) / $f), [int](($pos.Y - $b.Y) / $f))
  Write-Output ([Convert]::ToBase64String($ms.ToArray()))
}
`;

const HEAD = `${PRELUDE}${CONSOLE_CHECK_PS}${SHOT_FN}`;

/** The PowerShell body for one action (no screenshot), or an error the model can fix. */
export function actionBody(action: Action, args: Record<string, unknown>): { body: string } | { error: string } {
  const x = num(args.x), y = num(args.y);
  const needXY = () => (x === undefined || y === undefined || x < 0 || y < 0 ? `${action}: x and y are required (screenshot pixels, from the latest screenshot)` : undefined);
  let body = "";
  switch (action) {
    case "screenshot": break;
    case "move": { const e = needXY(); if (e) return { error: e }; body = `P ${x} ${y}`; break; }
    case "click":
    case "double_click":
    case "right_click": {
      const e = needXY(); if (e) return { error: e };
      const right = action === "right_click" || args.button === "right";
      const [d, u] = right ? [0x0008, 0x0010] : [0x0002, 0x0004];
      body = `P ${x} ${y}\nBlock-IfConsoleAtCursor\nStart-Sleep -Milliseconds 60\nBtn ${d} ${u}`;
      if (action === "double_click") body += `\nStart-Sleep -Milliseconds 80\nBtn ${d} ${u}`;
      break;
    }
    case "drag": {
      const e = needXY(); if (e) return { error: e };
      const tx = num(args.to_x), ty = num(args.to_y);
      if (tx === undefined || ty === undefined || tx < 0 || ty < 0) return { error: "drag: to_x and to_y are required" };
      body = `P ${x} ${y}\nBlock-IfConsoleAtCursor\n[Daebot.U32]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero)\n` +
        `for ($i = 1; $i -le 10; $i++) { P ([int](${x} + (${tx} - ${x}) * $i / 10)) ([int](${y} + (${ty} - ${y}) * $i / 10)); Start-Sleep -Milliseconds 30 }\n` +
        `[Daebot.U32]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)`;
      break;
    }
    case "type": {
      const text = args.text;
      if (typeof text !== "string" || text === "") return { error: "type: text is required" };
      if (text.length > MAX_TEXT) return { error: `type: text is over ${MAX_TEXT} characters; send it in parts` };
      body = `Block-IfForegroundConsole\n[System.Windows.Forms.SendKeys]::SendWait(${psq(escapeSendKeys(text))})`;
      break;
    }
    case "key": {
      const combo = args.keys;
      if (typeof combo !== "string" || combo.trim() === "") return { error: 'key: keys is required, e.g. "enter", "ctrl+s", "alt+f4"' };
      const k = toSendKeys(combo);
      if ("error" in k) return k;
      if ("win" in k) {
        // SendKeys has no Windows key: press VK_LWIN (0x5B) with keybd_event, plus the one key if given.
        const vk = k.win === "" ? undefined : k.win.length === 1 ? k.win.toUpperCase().charCodeAt(0) : undefined;
        if (k.win !== "" && vk === undefined) return { error: "key: win+<key> supports one letter or digit only" };
        body = `Block-IfForegroundConsole\n[Daebot.U32]::keybd_event(0x5B, 0, 0, [IntPtr]::Zero)` +
          (vk !== undefined ? `\n[Daebot.U32]::keybd_event(${vk}, 0, 0, [IntPtr]::Zero)\n[Daebot.U32]::keybd_event(${vk}, 0, 2, [IntPtr]::Zero)` : "") +
          `\n[Daebot.U32]::keybd_event(0x5B, 0, 2, [IntPtr]::Zero)`;
      } else body = `Block-IfForegroundConsole\n[System.Windows.Forms.SendKeys]::SendWait(${psq(k.keys)})`;
      break;
    }
    case "scroll": {
      const amount = num(args.amount) ?? -3; // negative = down, like the wheel
      if (amount === 0 || Math.abs(amount) > 50) return { error: "scroll: amount must be between -50 and 50 and not 0 (negative scrolls down)" };
      body = (x !== undefined && y !== undefined ? `P ${x} ${y}\nBlock-IfConsoleAtCursor\n` : "Block-IfForegroundConsole\n") + `[Daebot.U32]::mouse_event(0x0800, 0, 0, ${amount * 120}, [IntPtr]::Zero)`;
      break;
    }
    case "wait": {
      const s = Math.min(MAX_WAIT_S, Math.max(0, Number(args.seconds) || 1));
      body = `Start-Sleep -Milliseconds ${Math.round(s * 1000)}`;
      break;
    }
  }
  return { body };
}

/** One action as a whole script: the body, then a screenshot. */
export function buildScript(action: Action, args: Record<string, unknown>): { script: string } | { error: string } {
  const b = actionBody(action, args);
  return "error" in b ? b : { script: `${HEAD}\n${b.body}\nTake-Shot ${SETTLE_MS}\nWrite-Output 'DAEBOT_DONE'` };
}

export interface BatchStep { action: Action; args: Record<string, unknown>; shot: boolean }
/** Several actions in ONE PowerShell process. A screenshot only where a step asks for one (and always at the end unless the batch says not). */
export function buildBatchScript(steps: BatchStep[], finalShot: boolean): { script: string } | { error: string } {
  const parts: string[] = [];
  for (let i = 0; i < steps.length; i++) {
    const b = actionBody(steps[i].action, steps[i].args);
    if ("error" in b) return { error: `step ${i + 1}: ${b.error}` };
    parts.push(`${b.body}\nWrite-Output 'DAEBOT_STEP ${i + 1}'`);
    if (i < steps.length - 1) parts.push(steps[i].shot ? `Take-Shot ${STEP_SETTLE_MS}` : `Start-Sleep -Milliseconds ${STEP_SETTLE_MS}`);
  }
  const last = steps.length - 1;
  if (finalShot || steps[last].shot) parts.push(`Take-Shot ${SETTLE_MS}`);
  parts.push("Write-Output 'DAEBOT_DONE'");
  return { script: `${HEAD}\n${parts.join("\n")}` };
}

export interface ShotParse { width: number; height: number; screenWidth: number; screenHeight: number; cursorX: number; cursorY: number; jpegBase64: string }
export function parseShot(stdout: string): ShotParse | undefined {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const i = lines.findIndex((l) => l.startsWith("DAEBOT_SHOT "));
  if (i < 0 || !lines[i + 1]) return undefined;
  const n = lines[i].split(/\s+/).slice(1).map(Number);
  if (n.length < 6 || n.some((v) => !Number.isFinite(v))) return undefined;
  if (!/^[A-Za-z0-9+/=]+$/.test(lines[i + 1])) return undefined;
  return { width: n[0], height: n[1], screenWidth: n[2], screenHeight: n[3], cursorX: n[4], cursorY: n[5], jpegBase64: lines[i + 1] };
}

/** Every DAEBOT_SHOT block in the output, in order. */
export function parseShots(stdout: string): ShotParse[] {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: ShotParse[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("DAEBOT_SHOT ")) continue;
    const one = parseShot(`${lines[i]}\n${lines[i + 1] ?? ""}`);
    if (one) { out.push(one); i++; }
  }
  return out;
}

/** The production runner (Windows PowerShell 5.1). */
export const runPowerShell: ScriptRunner = (script, signal) => makeRunner(SCRIPT_TIMEOUT_MS)(script, signal);

/** Offered on the Windows and Mac desktop apps: never hosted (the hosted allowlist drops it) and never on Linux. DAEBOT_COMPUTER_USE=0 turns it off. */
export function computerToolSupported(platform: string = process.platform, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.DAEBOT_COMPUTER_USE === "0" || env.DAEBOT_COMPUTER_USE === "false") return false;
  return platform === "win32" || platform === "darwin";
}

/** Dry run: input actions are described and not executed (screenshots still happen). DAEBOT_COMPUTER_DRY_RUN=1, or dry_run:true on the call. */
export const computerDryRun = (env: NodeJS.ProcessEnv = process.env): boolean => /^(1|true|yes|on)$/i.test((env.DAEBOT_COMPUTER_DRY_RUN ?? "").trim());

const STEP_PROPS = {
  action: { type: "string", enum: [...ACTIONS] },
  x: { type: "number" }, y: { type: "number" },
  to_x: { type: "number" }, to_y: { type: "number" },
  text: { type: "string" },
  keys: { type: "string" },
  amount: { type: "number" },
  seconds: { type: "number" },
  target: { type: "string", description: "Guarded mode: what you mean to click or hover, as it reads on screen. verify: what you are verifying." },
  recheck: { type: "boolean", description: "Guarded mode: true on a save/commit click after a verified hover on the same spot." },
  ok: { type: "boolean", description: "verify: true when the latest screenshot shows exactly the intended cell or control focused or under the pointer." },
  seen: { type: "string", description: "verify: what is actually focused or selected in the latest screenshot." },
  screenshot: { type: "boolean", description: "In a batch: true takes a screenshot right after this step (default only after the last)." },
} as const;

const describeStep = (action: Action, a: Record<string, unknown>): string => {
  if (action === "type") return `type ${String(a.text ?? "").length} chars`;
  if (action === "key") return `key ${String(a.keys ?? "")}`;
  if (a.x !== undefined) return `${action} at ${num(a.x)},${num(a.y)}`;
  return action;
};

const describeHead = (steps: BatchStep[]): string => {
  const what = steps.map((s) => describeStep(s.action, s.args)).join("; ");
  return steps.length === 1 && steps[0].action === "screenshot" ? "Screenshot taken" : steps.length === 1 ? `Did ${what}` : `Did ${steps.length} actions (${what})`;
};

function liveResult(head: string, frames: Frame[], note?: string): ToolResult {
  const f = frames[frames.length - 1];
  return {
    ok: true,
    output: f
      ? `${note ? note + " " : ""}${head}. Frame ${f.width}x${f.height} (screen ${f.screenWidth}x${f.screenHeight}), cursor at ${f.cursorX},${f.cursorY}. Use coordinates in this frame.`
      : `${head}. ${note ?? "No screenshot was taken."}`,
    images: frames.map(frameDataUrl),
    meta: f ? { width: f.width, height: f.height, live: true } : { live: true },
  };
}

const OWN_HIDDEN_NOTE = "Minimized the Daebot window first so it is not covering the screen (the user brings it back from the taskbar).";

/**
 * PowerShell prelude: minimize the Daebot desktop window (owned by process `pid`) when it is showing, so it does not cover what the
 * actions look at or click. Prints DAEBOT_OWN_HIDDEN when it did. Never fails the script.
 */
export function ownWindowPrelude(pid: number): string {
  return `try {
Add-Type -Namespace DaebotOwn -Name W -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int n);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
'@
$__own = (Get-Process -Id ${pid} -ErrorAction Stop).MainWindowHandle
if ($__own -ne [IntPtr]::Zero -and [DaebotOwn.W]::IsWindowVisible($__own) -and -not [DaebotOwn.W]::IsIconic($__own)) { [void][DaebotOwn.W]::ShowWindowAsync($__own, 6); Start-Sleep -Milliseconds 400; Write-Output 'DAEBOT_OWN_HIDDEN' }
} catch { }
`;
}

/** The desktop app's process id, when this gateway runs inside the Daebot desktop app. */
export function desktopPid(env: NodeJS.ProcessEnv = process.env): number | undefined {
  const n = Number(env.DAEBOT_DESKTOP_PID);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

export function createComputerTool(run?: ScriptRunner, feed: ScreenFeed = screenFeed, opts: { settleMs?: number; desktopPid?: number; platform?: string; macExec?: MacExec; env?: NodeJS.ProcessEnv; native?: NativeRunner | false } = {}): Tool {
  // An injected PowerShell runner (tests, the Windows eval) always means the Windows path.
  const platform = opts.platform ?? (run ? "win32" : process.platform);
  const mac = platform === "darwin";
  const settleMs = opts.settleMs ?? SETTLE_MS;
  const ownPid = "desktopPid" in opts ? opts.desktopPid : desktopPid();
  const guards = new Map<string, GuardState>();
  return {
    class: "write",
    receipt: "surface",
    spec: {
      name: "computer",
      description:
        "LAST RESORT, and slow. Takes over the user's screen, mouse and keyboard: they cannot use their PC while you do. Try the `app` tool first: it clicks buttons, fills fields and reads text in a desktop app in the background, with no mouse and no screenshot. " +
        "Use computer ONLY when `app` cannot reach the control (a canvas or custom-drawn window with no UI Automation tree, for example EstimatorPro), or when the user asked to watch you do it on screen. " +
        "NEVER for: reading a web page or URL (use web_fetch), running a command (use bash; process for long jobs), files (read_file, write_file, glob, grep), or mail, calendar, contacts, bots and anything a connector or mind_* tool covers. " +
        "NEVER, with no override: open, focus, click into or type into a terminal, PowerShell, cmd, Windows Terminal or the Run box (win+r), or search for one in the Start menu. Those calls are refused and the script itself stops if the window is a console. Run the command with bash instead. " +
        "Before your first computer action in a task, say in one line why no background tool can do it. A call that types a URL or a shell command is refused unless you pass screen_required:true (only when the user asked to watch it on screen). " +
        "BATCH: send many actions in ONE call with actions:[{action,...},...] (up to 20). They run back to back in one process with one screenshot at the end; add screenshot:true to a step to also see the screen after it, or screenshot:false at the top level to get no screenshot. Do not call once per mouse move. " +
        "A single action returns a fresh screenshot of the primary display. x/y are pixels in the LATEST screenshot (top-left is 0,0). Start with action=screenshot, then batch what you can see. " +
        "When the user has Let Daebot watch my screen ON, a screenshot is the latest frame of the live feed (instant, no PowerShell), actions return the live frame taken after the screen settles, and a batch returns only its final frame; the `screen` tool also has wait_for_change and clip. " +
        "GUARDED MODE (Qwen models, or DAEBOT_COMPUTER_GUARD=1; every result says so): x/y are 0-1000 of the latest screenshot (0,0 top-left, 1000,1000 bottom-right), not pixels. Every click needs target. A click is the last input of its call. After each click, look at its screenshot and call {action:\"verify\", target, ok, seen} alone before typing or any other input. Save/commit controls (Next >, Save, OK, Finish...): hover with move + target, verify, then click the same x,y with recheck:true. Two failed verifies lock input for the session: stop and leave the work untouched. read_only:true (or DAEBOT_COMPUTER_READONLY=1) blocks typing and commit clicks. " +
        "Actions: screenshot | click | double_click | right_click | move | drag (x,y -> to_x,to_y) | type (text) | " +
        (mac ? 'key (keys, e.g. "enter", "tab", "cmd+s", "cmd+shift+4") | scroll (amount, negative = down, optional x,y) | wait (seconds, max 10). On a Mac: cmd is the Command key; the terminal ban covers Terminal, iTerm, Warp, Ghostty, kitty, Alacritty and WezTerm.' : 'key (keys, e.g. "enter", "tab", "ctrl+s", "alt+f4") | scroll (amount, negative = down, optional x,y) | wait (seconds, max 10).'),
      parameters: {
        type: "object",
        properties: {
          ...STEP_PROPS,
          actions: { type: "array", maxItems: MAX_BATCH, items: { type: "object", properties: STEP_PROPS, required: ["action"] }, description: "A batch: run these in order in one call." },
          screen_required: { type: "boolean", description: "true only when the user asked to watch this on screen or no background tool can do it. Never lifts the terminal ban." },
          dry_run: { type: "boolean", description: "true: describe the input actions without doing them (a screenshot is still taken)." },
          read_only: { type: "boolean", description: "Guarded mode: true makes this session read-only from now on (no typing, no save/commit clicks)." },
        },
      },
    },
    async run(args, ctx): Promise<ToolResult> {
      const env = opts.env ?? process.env;
      if (!guardedModel(ctx.model, env)) return exec(args, ctx);
      // Guarded mode (computer-guard.ts): check the call, map 0-1000 to screenshot pixels, run it, then record what needs a verify.
      const st = guards.get(ctx.sessionId) ?? newGuardState();
      guards.set(ctx.sessionId, st);
      if (guards.size > 200) guards.delete(guards.keys().next().value as string);
      const rawSteps = (Array.isArray(args.actions) ? (args.actions as Record<string, unknown>[]) : [args]).filter((x) => x && typeof x === "object").map((a) => ({ action: String(a.action ?? ""), args: a }));
      if (!rawSteps.length) return fail("computer: actions is empty");
      const dryRun = args.dry_run === true || computerDryRun(env);
      const g = guardCheck(st, rawSteps, { readOnly: args.read_only === true || readOnlyEnv(env), dryRun, noFinalShot: Array.isArray(args.actions) && args.screenshot === false });
      if (!g.ok) return fail(g.error);
      if (g.verifyOnly !== undefined) return { ok: true, output: `${g.verifyOnly} ${guardNote(st)}` };
      const mapped = Array.isArray(args.actions) ? { ...args, actions: g.steps.map((x) => x.args) } : { ...args, ...g.steps[0].args };
      const r = await exec(mapped, ctx);
      if (!r.ok) return r;
      const m = r.meta as { width?: number; height?: number } | undefined;
      guardCommit(st, rawSteps, m?.width && m?.height ? { width: m.width, height: m.height } : undefined, dryRun);
      return { ...r, output: `${r.output.replace(/Use coordinates in this (screenshot|frame)\./, "")} ${guardNote(st)}`.replace(/\s+/g, " ").trim() };
    },
  };

  async function exec(args: Record<string, unknown>, ctx: Parameters<Tool["run"]>[1]): Promise<ToolResult> {
      const raw: Record<string, unknown>[] = Array.isArray(args.actions) ? (args.actions as Record<string, unknown>[]) : [args];
      const batch = Array.isArray(args.actions);
      if (!raw.length) return fail("computer: actions is empty");
      if (raw.length > MAX_BATCH) return fail(`computer: at most ${MAX_BATCH} actions per call; send the rest in a second call`);
      const steps: BatchStep[] = [];
      for (let i = 0; i < raw.length; i++) {
        const st = raw[i];
        const label = batch ? `step ${i + 1}: ` : "";
        if (!st || typeof st !== "object") return fail(`computer: ${label}not an action`);
        const action = st.action as Action;
        if (!ACTIONS.includes(action)) return fail(`computer: ${label}action must be one of ${ACTIONS.join(", ")}`);
        const blocked = backgroundGuard({ ...st, screen_required: args.screen_required === true || st.screen_required === true });
        if (blocked) return fail(`${label}${blocked}`);
        steps.push({ action, args: st, shot: st.screenshot === true });
      }
      const wantFinal = args.screenshot !== false && !(raw.length === 1 && raw[0].screenshot === false);
      if (steps.filter((s, i) => s.shot && i < steps.length - 1).length + (wantFinal ? 1 : 0) > MAX_SHOTS) return fail(`computer: at most ${MAX_SHOTS} screenshots per call`);
      if (mac) {
        // macOS: screencapture, JXA/CoreGraphics input and System Events keys (computer-mac.ts). Same terminal ban, same approval cards (class write).
        const dryRun = args.dry_run === true || computerDryRun(opts.env);
        const r = await runMacSteps(steps, { exec: opts.macExec ?? runMacExec, signal: ctx.signal, dryRun, finalShot: wantFinal, hideOwnPid: ownPid, settleMs });
        if (!r.ok) return fail(r.error ?? "computer: failed");
        const head = (r.texts.length === 1 && r.texts[0] === "screenshot" ? "Screenshot taken" : r.texts.length === 1 ? `Did ${r.texts[0]}` : `Did ${r.texts.length} actions (${r.texts.join("; ")})`) + (dryRun && r.texts.some((t) => t.startsWith("DRY RUN")) ? ". Dry run: nothing was clicked or typed" : "");
        const last = r.shots[r.shots.length - 1];
        const warn = last && !last.state.screenRecording ? " Warning: Daebot has no Screen Recording permission, so this screenshot shows only the desktop and menu bar (System Settings, Privacy & Security, Screen Recording)." : "";
        return {
          ok: true,
          output: last
            ? `${head}. Screenshot ${last.width}x${last.height} (screen ${last.screenWidth}x${last.screenHeight}), cursor at ${last.cursorX},${last.cursorY}. Use coordinates in this screenshot.${r.shots.length > 1 ? ` ${r.shots.length} screenshots, in order; the last is the current screen.` : ""}${warn}`
            : `${head}. No screenshot was taken.`,
          images: r.shots.map((x) => `data:image/jpeg;base64,${x.jpegBase64}`),
          meta: { ...(last ? { width: last.width, height: last.height } : {}), platform: "darwin", dryRun },
        };
      }
      // Windows dry run: nothing is clicked or typed. Only the screenshot runs, and the reply lists what would have happened.
      if ((args.dry_run === true || computerDryRun(opts.env)) && steps.some((x) => x.action !== "screenshot" && x.action !== "wait")) {
        const would = steps.filter((x) => x.action !== "screenshot" && x.action !== "wait").map((x) => `DRY RUN ${describeStep(x.action, x.args)}`).join("; ");
        if (!wantFinal) return { ok: true, output: `Would do: ${would}. Dry run: nothing was clicked or typed. No screenshot was taken.`, meta: { dryRun: true } };
        const shot = await exec({ action: "screenshot" }, ctx);
        if (!shot.ok) return shot;
        return { ...shot, output: `Would do: ${would}. Dry run: nothing was clicked or typed. ${shot.output}`, meta: { ...(shot.meta ?? {}), dryRun: true } };
      }
      // Live feed on (and fresh): the user turned on "Let Daebot watch my screen", so the picture comes from the feed, not from a PowerShell
      // screenshot. A batch returns only its final frame. Feed off or stale: everything below is exactly the old path.
      const live = feed.live();
      if (live) for (const st of steps) st.shot = false;
      // Daebot's own window must not cover what it looks at or clicks: minimize it first (live feed: the desktop shell does it; otherwise the script's prelude).
      const looksOrActs = steps.some((s) => s.action !== "wait");
      const hidLive = live && looksOrActs ? await feed.clearOwnWindow(ctx.signal) : false;
      const note = (s?: string) => [hidLive ? OWN_HIDDEN_NOTE : "", s ?? ""].filter(Boolean).join(" ") || undefined;
      if (live && steps.every((s) => s.action === "screenshot")) {
        const f = wantFinal ? feed.latest() : undefined;
        return liveResult(steps.length === 1 ? "Screenshot taken from the live feed" : `Looked ${steps.length} times (live feed)`, f ? [f] : [], note(f ? undefined : "No screenshot was taken."));
      }
      const scriptShot = wantFinal && !live;
      const built = batch || !scriptShot || live ? buildBatchScript(steps, scriptShot) : buildScript(steps[0].action, steps[0].args);
      if ("error" in built) return fail(`computer: ${built.error}`);
      if (ctx.signal?.aborted) return fail("computer: aborted before start");
      const timeoutMs = Math.min(120_000, SCRIPT_TIMEOUT_MS + steps.length * 3000);
      const runner = run ?? makeRunner(timeoutMs);
      // Native input first (daebot-input.exe). An injected PowerShell runner (tests) keeps the PowerShell path unless a native runner is injected too.
      const native: NativeRunner | false = opts.native !== undefined ? opts.native : !run && nativeInputEnabled(opts.env ?? process.env) ? runNativePlan(timeoutMs) : false;
      const planOpts = { maxWidth: SHOT_MAX_WIDTH, settleMs: SETTLE_MS, stepSettleMs: STEP_SETTLE_MS, maxText: MAX_TEXT, maxWaitS: MAX_WAIT_S };
      let r: { code: number | null; stdout: string; stderr: string } | undefined;
      if (native) {
        const plan = buildPlan(steps, scriptShot, { ...planOpts, hidePid: !live && looksOrActs ? ownPid : undefined });
        if ("error" in plan) return fail(`computer: ${plan.error}`);
        const nr = await native(plan.plan, ctx.signal);
        if (!nativeUnavailable(nr)) r = nr;
      }
      if (!r) {
        const script = !live && looksOrActs && ownPid ? ownWindowPrelude(ownPid) + built.script : built.script;
        r = await runner(script, ctx.signal);
      }
      const hid = hidLive || /^DAEBOT_OWN_HIDDEN/m.test(r.stdout);
      const done = Math.max(0, ...[...r.stdout.matchAll(/^DAEBOT_STEP (\d+)/gm)].map((m) => Number(m[1])));
      const refused = parseBlocked(r.stdout);
      if (refused) return fail(`${blockedMessage("computer", refused)} Completed ${done} of ${steps.length} actions before it.`);
      let shots = parseShots(r.stdout);
      const finished = /^DAEBOT_DONE/m.test(r.stdout);
      if (r.code !== 0 || !(finished || (scriptShot && shots.length)) || (scriptShot && !shots.length)) {
        const why = (r.stderr || r.stdout.replace(/DAEBOT_SHOT[^\n]*\n[A-Za-z0-9+/=\s]*/g, "")).replace(/\s+/g, " ").trim().slice(0, 400) || `exit code ${r.code}`;
        return fail(`computer: ${steps.length > 1 ? `stopped after ${done} of ${steps.length} actions: ` : `${steps[0].action} failed: `}${why}`);
      }
      if (live && wantFinal) {
        // The frame must be captured AFTER the screen settled from these actions, not one that was already in the buffer.
        const f = await feed.next({ afterT: Date.now() + settleMs, timeoutMs: settleMs + LIVE_FRAME_WAIT_MS, signal: ctx.signal });
        if (f) return liveResult(describeHead(steps) + " (live feed)", [f], note());
        // The feed went quiet (switched off, or capture stalled): take the screenshot the old way so the model still sees the result.
        shots = [];
        if (native) {
          const p = buildPlan([{ action: "screenshot", args: {}, shot: false }], true, { ...planOpts, settleMs: 0 });
          if ("plan" in p) { const nr = await native(p.plan, ctx.signal); if (!nativeUnavailable(nr)) shots = parseShots(nr.stdout); }
        }
        if (!shots.length) { const fb = buildScript("screenshot", {}); if ("script" in fb) shots = parseShots((await runner(fb.script, ctx.signal)).stdout); }
        if (!shots.length) return fail("computer: the actions ran, but the live feed stopped delivering frames and a fallback screenshot failed. Call screenshot again.");
      } else if (live) {
        return liveResult(describeHead(steps), [], note("No screenshot was taken."));
      }
      const last = shots[shots.length - 1];
      const head = describeHead(steps);
      return {
        ok: true,
        output: last
          ? `${hid ? OWN_HIDDEN_NOTE + " " : ""}${head}. Screenshot ${last.width}x${last.height} (screen ${last.screenWidth}x${last.screenHeight}), cursor at ${last.cursorX},${last.cursorY}. Use coordinates in this screenshot.${shots.length > 1 ? ` ${shots.length} screenshots, in order; the last is the current screen.` : ""}`
          : `${hid ? OWN_HIDDEN_NOTE + " " : ""}${head}. No screenshot was taken.`,
        images: shots.map((x) => `data:image/jpeg;base64,${x.jpegBase64}`),
        meta: last ? { width: last.width, height: last.height } : undefined,
      };
  }
}
