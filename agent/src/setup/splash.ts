// The terminal splash: the M mascot's LED screen drawn in ANSI. The LEDs boot row by row, the face blinks, then the wordmark types in.
// Same palette as the web mascot (web/brand/mbot.js): warm-white lit LEDs, grey unlit LEDs, a near-black screen.
// Pure frame builders (testable) + one async player. A pipe, NO_COLOR, TERM=dumb or DAEBOT_NO_SPLASH=1 get a one-line header instead.

type Env = Record<string, string | undefined>;

const W = 15;
const FACE_OPEN = [
  "...............",
  "...oo.....oo...",
  "...oo.....oo...",
  "...............",
  "..o.........o..",
  "...ooooooooo...",
  "...............",
];
const FACE_BLINK = FACE_OPEN.map((r, i) => (i === 1 ? "..............." : i === 2 ? "..ooo.....ooo.." : r));
const FACE_WINK = FACE_OPEN.map((r, i) => (i === 1 ? "...oo.........." : i === 2 ? "...oo....ooo..." : r));
export const FACES = { open: FACE_OPEN, blink: FACE_BLINK, wink: FACE_WINK } as const;

export interface Palette { on: string; off: string; frame: string; screen: string; accent: string; dim: string; bold: string; reset: string }

/** Truecolor when the terminal says so, else the 256-colour cube (every terminal since ~2010). */
export function palette(env: Env = process.env): Palette {
  const tc = /truecolor|24bit/i.test(env.COLORTERM ?? "") || env.TERM_PROGRAM === "iTerm.app" || env.TERM_PROGRAM === "Apple_Terminal" || !!env.WT_SESSION;
  const fg = (r: number, g: number, b: number, c256: number) => (tc ? `\x1b[38;2;${r};${g};${b}m` : `\x1b[38;5;${c256}m`);
  const bg = (r: number, g: number, b: number, c256: number) => (tc ? `\x1b[48;2;${r};${g};${b}m` : `\x1b[48;5;${c256}m`);
  return {
    on: fg(255, 250, 240, 231), off: fg(64, 64, 67, 238), frame: fg(120, 116, 110, 244), screen: bg(12, 12, 13, 233),
    accent: fg(255, 122, 69, 209), dim: "\x1b[2m", bold: "\x1b[1m", reset: "\x1b[0m",
  };
}

/** One frame of the LED screen as lines. `lit` = how many rows are powered (the boot scan); rows below it are dark. */
export function screenLines(face: readonly string[], p: Palette, lit = face.length): string[] {
  const top = `${p.frame}╭${"─".repeat(W * 2 + 1)}╮${p.reset}`;
  const bottom = `${p.frame}╰${"─".repeat(W * 2 + 1)}╯${p.reset}`;
  const rows = face.map((row, i) => {
    let s = "";
    for (const c of row) s += c === "o" && i < lit ? `${p.on}● ` : `${p.off}${i < lit ? "•" : " "} `;
    return `${p.frame}│${p.screen} ${s}${p.reset}${p.frame}│${p.reset}`;
  });
  return [top, ...rows, bottom];
}

export function canAnimate(out: { isTTY?: boolean }, env: Env = process.env): boolean {
  if (!out.isTTY) return false;
  if ("NO_COLOR" in env || env.TERM === "dumb" || /^(1|true)$/i.test(env.DAEBOT_NO_SPLASH ?? "") || env.CI) return false;
  return true;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Plays the splash (about 1.6 s). `out` is a TTY stream; anything else gets the plain header. */
export async function playSplash(o: { out?: NodeJS.WriteStream; env?: Env; version?: string; subtitle?: string; quick?: boolean } = {}): Promise<void> {
  const out = o.out ?? process.stdout;
  const env = o.env ?? process.env;
  const sub = o.subtitle ?? "Bots forget. Daebot doesn't.";
  if (!canAnimate(out, env)) { out.write(`Daebot${o.version ? ` ${o.version}` : ""}. ${sub}\n\n`); return; }
  const p = palette(env);
  const pad = "  ";
  const h = FACE_OPEN.length + 2;
  const draw = (lines: string[], first = false) => {
    if (!first) out.write(`\x1b[${h}A`);
    out.write(lines.map((l) => `\r${pad}${l}\x1b[K`).join("\n") + "\n");
  };
  out.write("\x1b[?25l\n"); // hide the cursor while drawing
  try {
    draw(screenLines(FACE_OPEN, p, 0), true);
    const step = o.quick ? 30 : 55;
    for (let lit = 1; lit <= FACE_OPEN.length; lit++) { await sleep(step); draw(screenLines(FACE_OPEN, p, lit)); }
    if (o.quick) { await sleep(90); draw(screenLines(FACE_WINK, p)); await sleep(140); draw(screenLines(FACE_OPEN, p)); }
    else {
      await sleep(260);
      draw(screenLines(FACE_BLINK, p)); await sleep(110);
      draw(screenLines(FACE_OPEN, p)); await sleep(160);
      draw(screenLines(FACE_WINK, p)); await sleep(170);
      draw(screenLines(FACE_OPEN, p));
    }
    const word = "Daebot";
    out.write(`\n${pad}`);
    for (const ch of word) { out.write(`${p.bold}${p.on}${ch}${p.reset}`); await sleep(o.quick ? 20 : 45); }
    out.write(`${p.accent} ●${p.reset}${o.version ? `${p.dim}  ${o.version}${p.reset}` : ""}\n`);
    out.write(`${pad}${p.dim}${sub}${o.quick ? "" : "  Powered by MIND."}${p.reset}\n\n`);
  } finally {
    out.write("\x1b[?25h");
  }
}
