// First-run setup in the terminal: the splash, Sign in with MIND, the model, where chats live. Runs when plain `daebot` finds no sign-in on
// this computer, and again on `daebot setup`. It writes the desktop app's own files (store.ts), so the app and the command share one setup.
import { spawn } from "node:child_process";
import { hostname } from "node:os";
import { createInterface } from "node:readline";
import { playSplash, palette, canAnimate } from "./splash.ts";
import { startSignIn } from "./oauth.ts";
import { activeAccount, addAccount, dataDirFor, readSetup, saveLocalBase, saveSetup, KEY_RE } from "./store.ts";
import { desktopAppPresent, readTerminalState, saveTerminalState } from "./terminal-state.ts";

type Env = Record<string, string | undefined>;
type Fetch = typeof fetch;

export interface ModelRow { id: string; name: string; local: boolean; server?: string; base?: string; allowed: boolean; hint?: string }

const LOCAL_SERVERS = [
  { name: "Ollama", base: "http://127.0.0.1:11434" },
  { name: "LM Studio", base: "http://127.0.0.1:1234" },
  { name: "llama.cpp", base: "http://127.0.0.1:8080" },
];
const DEFAULT_OLLAMA = "http://127.0.0.1:11434";
const NOT_CHAT = /(^|[\/:._-])(embed|embedding|rerank|reranker|whisper|bge|nomic-embed)/i;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,127}$/;

async function getJson(fetchImpl: Fetch, url: string, init: RequestInit, ms: number): Promise<any> {
  const r = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`http ${r.status}`);
  return r.json();
}

/** Models served on this computer right now (Ollama's /api/tags, else an OpenAI-compatible /v1/models), as "ollama/<name>" rows. */
export async function localModels(o: { fetchImpl?: Fetch; env?: Env } = {}): Promise<ModelRow[]> {
  const fetchImpl = o.fetchImpl ?? fetch;
  const list = [...LOCAL_SERVERS];
  const oh = String(o.env?.OLLAMA_HOST ?? process.env.OLLAMA_HOST ?? "").trim();
  if (oh) { const b = (/^https?:\/\//.test(oh) ? oh : `http://${oh}`).replace(/\/+$/, ""); if (!list.some((s) => s.base === b)) list.unshift({ name: "Ollama", base: b }); }
  const found = await Promise.all(list.map(async (s) => {
    try { const j = await getJson(fetchImpl, `${s.base}/api/tags`, {}, 1500); if (Array.isArray(j?.models)) return { s, names: j.models.map((m: any) => String(m?.name ?? "")) }; } catch { /* not Ollama */ }
    try { const j = await getJson(fetchImpl, `${s.base}/v1/models`, {}, 1500); return { s, names: (Array.isArray(j?.data) ? j.data : []).map((m: any) => String(m?.id ?? "")) }; } catch { return { s, names: [] as string[] }; }
  }));
  const rows: ModelRow[] = [];
  const seen = new Set<string>();
  for (const { s, names } of found) {
    for (const n of names.filter((x: string) => x && !NOT_CHAT.test(x)).slice(0, 50)) {
      const id = `ollama/${n}`;
      if (!MODEL_ID.test(id) || seen.has(id)) continue;
      seen.add(id);
      rows.push({ id, name: `${n} (this computer)`, local: true, server: s.name, base: s.base, allowed: true, hint: `free · ${s.name}` });
    }
  }
  return rows;
}

/** The MIND models this account can use (GET /profile/models, the list MIND's own picker shows). [] when MIND cannot be reached. */
export async function cloudModels(o: { key: string; mindBaseUrl: string; fetchImpl?: Fetch }): Promise<ModelRow[]> {
  try {
    const j = await getJson(o.fetchImpl ?? fetch, `${o.mindBaseUrl.replace(/\/+$/, "")}/profile/models`, { headers: { "X-API-Key": o.key, accept: "application/json" } }, 10_000);
    return (Array.isArray(j?.models) ? j.models : []).filter((m: any) => m && typeof m.id === "string" && MODEL_ID.test(m.id)).slice(0, 300).map((m: any) => {
      const free = /:free$/.test(m.id) || String(m.tier ?? "").toLowerCase() === "free";
      const locked = m.enabled === false || m.allowed === false || m.locked === true;
      return { id: m.id, name: String(m.name ?? m.id).slice(0, 80), local: false, allowed: !locked, hint: locked ? "upgrade" : free ? "free" : String(m.tier ?? "").slice(0, 20) };
    });
  } catch { return []; }
}

/** GET /profile with the key: { ok, username } or a plain reason. */
export async function checkKey(key: string, mindBaseUrl: string, fetchImpl: Fetch = fetch): Promise<{ ok: boolean; username?: string; error?: string }> {
  if (!KEY_RE.test(key.trim())) return { ok: false, error: "That does not look like a MIND API key. It starts with mind_." };
  try {
    const r = await fetchImpl(`${mindBaseUrl.replace(/\/+$/, "")}/profile`, { headers: { "X-API-Key": key.trim(), accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    if (r.status === 401 || r.status === 403) return { ok: false, error: "MIND did not accept that key." };
    if (!r.ok) return { ok: false, error: "MIND could not check that key right now. Try again in a moment." };
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: true, username: typeof j?.username === "string" ? j.username.slice(0, 80) : "" };
  } catch { return { ok: false, error: "Could not reach MIND. Check your connection and try again." }; }
}

/** Whether a browser can open on this computer (not over SSH, and on Linux only with a display). */
export function hasBrowser(env: Env = process.env, platform = process.platform): boolean {
  if (env.SSH_CONNECTION || env.SSH_TTY) return false;
  if (platform === "linux") return !!(env.DISPLAY || env.WAYLAND_DISPLAY);
  return true;
}

export function openBrowser(url: string, platform = process.platform): void {
  try {
    const [cmd, args] = platform === "darwin" ? ["open", [url]] : platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
    const p = spawn(cmd as string, args as string[], { stdio: "ignore", detached: true });
    p.on("error", () => {});
    p.unref();
  } catch { /* the link is printed too */ }
}

// ---------- terminal prompts ----------

interface Io { input: NodeJS.ReadStream; output: NodeJS.WriteStream }

function ansi(env: Env, out: NodeJS.WriteStream) {
  const on = canAnimate(out, { ...env, CI: undefined, DAEBOT_NO_SPLASH: undefined });
  const p = palette(env);
  const w = (code: string) => (s: string) => (on ? `${code}${s}${p.reset}` : s);
  return { accent: w(p.accent), dim: w(p.dim), bold: w(p.bold), on };
}

/** One line of input. */
export function ask(io: Io, prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: io.input, output: io.output, terminal: !!io.input.isTTY });
    let answered = false;
    rl.question(prompt, (a) => { answered = true; rl.close(); resolve(a.trim()); });
    rl.on("close", () => { if (!answered) resolve(""); });
  });
}

/** A secret line (a pasted key): nothing it types is shown, one dot per character instead. Without a TTY, a plain line. */
export function askSecret(io: Io, prompt: string): Promise<string> {
  const input = io.input;
  if (!input.isTTY || typeof input.setRawMode !== "function") return ask(io, prompt);
  return new Promise((resolve, reject) => {
    io.output.write(prompt);
    const wasRaw = input.isRaw;
    input.setRawMode(true);
    input.resume();
    let v = "";
    const finish = (err?: Error) => { input.off("data", onData); input.setRawMode(wasRaw); input.pause(); io.output.write("\n"); if (err) reject(err); else resolve(v.trim()); };
    const onData = (buf: Buffer) => {
      for (const ch of buf.toString("utf8").replace(/\x1b\[20[01]~/g, "")) {
        if (ch === "\u0003") return finish(new Error("cancelled"));
        if (ch === "\r" || ch === "\n") return finish();
        if (ch === "\u007f" || ch === "\b") { if (v) { v = v.slice(0, -1); io.output.write("\b \b"); } continue; }
        if (ch >= " ") { v += ch; io.output.write("•"); }
      }
    };
    input.on("data", onData);
  });
}

export interface Choice<T> { label: string; hint?: string; value: T; disabled?: boolean }

/** Arrow keys (or a number) and Enter. Without a TTY: a numbered list and one typed line. Returns the chosen value. */
export async function select<T>(io: Io, title: string, items: Choice<T>[], initial = 0, env: Env = process.env): Promise<T> {
  const c = ansi(env, io.output);
  const enabled = items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i >= 0);
  let cur = enabled.includes(initial) ? initial : enabled[0] ?? 0;
  const input = io.input;
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    io.output.write(`${title}\n`);
    items.forEach((it, i) => io.output.write(`  ${i + 1}. ${it.label}${it.hint ? `  (${it.hint})` : ""}${it.disabled ? " [not on your plan]" : ""}\n`));
    for (;;) {
      const a = await ask(io, `Choose 1-${items.length} [${cur + 1}]: `);
      const n = a ? parseInt(a, 10) - 1 : cur;
      if (enabled.includes(n)) return items[n].value;
      if (a === "" && !enabled.length) return items[0].value;
    }
  }
  const max = Math.min(items.length, Math.max(5, (io.output.rows || 24) - 6));
  let top = 0;
  let drawn = 0;
  const render = () => {
    if (cur < top) top = cur;
    if (cur >= top + max) top = cur - max + 1;
    if (drawn) io.output.write(`\x1b[${drawn}A`);
    const lines = [`${c.bold(title)}  ${c.dim("↑↓ to move, Enter to choose")}`];
    for (let i = top; i < Math.min(items.length, top + max); i++) {
      const it = items[i];
      const mark = i === cur ? c.accent("❯ ") : "  ";
      const label = it.disabled ? c.dim(it.label) : i === cur ? c.bold(it.label) : it.label;
      lines.push(`${mark}${label}${it.hint ? `  ${c.dim(it.hint)}` : ""}`);
    }
    if (items.length > max) lines.push(c.dim(`  ${top + 1}-${Math.min(items.length, top + max)} of ${items.length}`));
    io.output.write(lines.map((l) => `\r${l}\x1b[K`).join("\n") + "\n");
    // A shorter list than last time: clear what is left below.
    if (drawn > lines.length) { for (let i = lines.length; i < drawn; i++) io.output.write("\x1b[K\n"); io.output.write(`\x1b[${drawn - lines.length}A`); }
    drawn = Math.max(drawn, lines.length);
  };
  return new Promise<T>((resolve, reject) => {
    const wasRaw = input.isRaw;
    input.setRawMode(true);
    input.resume();
    io.output.write("\x1b[?25l");
    render();
    let digits = "";
    const finish = (v: T | Error) => {
      input.off("data", onData);
      input.setRawMode(wasRaw);
      input.pause();
      io.output.write("\x1b[?25h");
      if (v instanceof Error) reject(v); else resolve(v);
    };
    const move = (d: number) => { const k = enabled.indexOf(cur); const n = enabled[Math.max(0, Math.min(enabled.length - 1, k + d))]; if (n !== undefined) cur = n; };
    const onData = (buf: Buffer) => {
      const s = buf.toString("utf8");
      if (s === "\u0003") { finish(new Error("cancelled")); return; }
      if (s === "\r" || s === "\n") { finish(items[cur].value); return; }
      if (s === "\x1b[A" || s === "k") move(-1);
      else if (s === "\x1b[B" || s === "j") move(1);
      else if (/^\d$/.test(s)) { digits = (digits + s).slice(-2); const n = parseInt(digits, 10) - 1; if (enabled.includes(n)) cur = n; else { const one = parseInt(s, 10) - 1; if (enabled.includes(one)) { cur = one; digits = s; } } }
      render();
    };
    input.on("data", onData);
  });
}

// ---------- the flow ----------

export interface SetupOptions {
  version: string;
  mindBaseUrl: string;
  env?: Env;
  io?: Io;
  fetchImpl?: Fetch;
  /** "first": plain `daebot` with nothing set up. "rerun": `daebot setup`. */
  mode?: "first" | "rerun";
  /** The model Daebot uses when none is chosen (shown in the list). */
  defaultModel?: string;
  open?: (url: string) => void;
}

export interface SetupResult { ok: boolean; account?: string; model?: string; home?: "cloud" | "computer"; error?: string }

export async function signIn(o: SetupOptions, io: Io, env: Env): Promise<{ key: string; name: string } | undefined> {
  const c = ansi(env, io.output);
  const browser = hasBrowser(env);
  for (;;) {
    const how = await select(io, "Sign in with MIND", [
      { label: browser ? "Open my browser to sign in" : "Sign in in a browser on any device", hint: "recommended", value: "browser" as const },
      ...(browser ? [{ label: "I'm on another device (show me a link)", value: "link" as const }] : []),
      { label: "Paste a MIND API key", hint: "starts with mind_", value: "key" as const },
    ], 0, env);
    if (how === "key") {
      io.output.write(c.dim("Get one at https://m-i-n-d.ai, Settings, Developer, API keys.\n"));
      const k = await askSecret(io, "MIND API key: ");
      if (!k) continue;
      const r = await checkKey(k, o.mindBaseUrl, o.fetchImpl);
      if (!r.ok) { io.output.write(`${r.error}\n\n`); continue; }
      return { key: k.trim(), name: r.username || "" };
    }
    let flow;
    try { flow = await startSignIn({ mindBaseUrl: o.mindBaseUrl, fetchImpl: o.fetchImpl }); } catch (e) { io.output.write(`${(e as Error).message}\n\n`); continue; }
    const here = how === "browser" && browser;
    if (here) (o.open ?? openBrowser)(flow.url);
    io.output.write(here
      ? `\nYour browser is open on MIND's sign-in page. If it did not open, use this link:\n${c.accent(flow.url)}\n\n`
      : `\nOpen this link on any device and approve Daebot:\n${c.accent(flow.url)}\n\nAfter you approve, the browser goes to a 127.0.0.1 address that will not load there.\nCopy that whole address from the address bar and paste it here.\n\n`);
    // Wait for the browser to come back here, or for an address pasted from another device, whichever is first.
    const rl = createInterface({ input: io.input, output: io.output, terminal: false });
    io.output.write(c.dim(here ? "Waiting for the browser... (or paste the address here, or press Enter to choose another way)\n" : "Address: "));
    const key = await new Promise<string | undefined>((resolve) => {
      let done = false;
      const end = (k?: string) => { if (done) return; done = true; rl.close(); resolve(k); };
      flow.key.then((k) => end(k), (e) => { io.output.write(`${(e as Error).message}\n`); end(undefined); });
      rl.on("line", async (line) => {
        const t = line.trim();
        if (!t) { flow.cancel(); end(undefined); return; }
        if (KEY_RE.test(t)) { flow.cancel(); const r = await checkKey(t, o.mindBaseUrl, o.fetchImpl); if (r.ok) end(t); else { io.output.write(`${r.error}\n`); end(undefined); } return; }
        const r = await flow.paste(t);
        if (!r.ok) io.output.write(`${r.error}\n${c.dim("Address: ")}`);
      });
      rl.on("close", () => end(undefined));
    });
    if (!key) { io.output.write("\n"); continue; }
    const r = await checkKey(key, o.mindBaseUrl, o.fetchImpl);
    if (!r.ok) { io.output.write(`${r.error}\n\n`); continue; }
    return { key, name: r.username || "" };
  }
}

export async function runTerminalSetup(o: SetupOptions): Promise<SetupResult> {
  const env = o.env ?? process.env;
  const io: Io = o.io ?? { input: process.stdin, output: process.stdout };
  const c = ansi(env, io.output);
  await playSplash({ out: io.output, env, version: o.version, subtitle: o.mode === "rerun" ? "Setup" : "Welcome. Three quick steps and you're chatting." });
  try {
    // 1. Account
    let acct = activeAccount(env);
    if (acct) {
      const keep = await select(io, "MIND account", [
        { label: `Keep ${acct.name || "this account"}`, value: true },
        { label: "Sign in to another account", hint: "it becomes the active account in the Daebot app too", value: false },
      ], 0, env);
      if (!keep) acct = undefined;
    }
    if (!acct) {
      const s = await signIn(o, io, env);
      if (!s) return { ok: false, error: "Not signed in." };
      acct = addAccount({ key: s.key, name: s.name }, env);
      io.output.write(`${c.accent("✓")} Signed in${acct.name ? ` as ${c.bold(acct.name)}` : ""}.\n\n`);
    }
    // 2. Model
    io.output.write(c.dim("Looking for models on this computer and in your MIND plan...\n"));
    const [local, cloud] = await Promise.all([localModels({ fetchImpl: o.fetchImpl, env }), cloudModels({ key: acct.key, mindBaseUrl: o.mindBaseUrl, fetchImpl: o.fetchImpl })]);
    // On a computer with the desktop app, the terminal keeps its own model and chat location (the app and its engineer jobs keep theirs).
    const appHere = desktopAppPresent(env);
    const term = readTerminalState(env);
    const desk = readSetup(env);
    const cur = { model: term.model ?? desk.model, home: term.home ?? desk.home };
    const rows: Choice<ModelRow | null>[] = [
      ...local.map((m) => ({ label: m.name, hint: m.hint, value: m })),
      ...cloud.filter((m) => m.allowed).slice(0, 40).map((m) => ({ label: m.name === m.id ? m.id : `${m.name}  ${m.id}`, hint: m.hint, value: m })),
      { label: `Daebot's default${o.defaultModel ? ` (${o.defaultModel})` : ""}`, hint: "MIND picks", value: null },
    ];
    const at = Math.max(0, rows.findIndex((r) => r.value?.id === cur.model));
    if (!local.length) io.output.write(c.dim("No local models found (install Ollama from ollama.com and pull a model to run free on this computer).\n"));
    const model = await select(io, "Pick your model", rows, cur.model ? at : 0, env);
    io.output.write(`${c.accent("✓")} Model: ${c.bold(model ? model.id : "Daebot's default")}${model?.local ? " (this computer, free)" : ""}\n`);
    io.output.write(appHere ? c.dim("For the terminal only. The Daebot app keeps its own model.\n\n") : "\n");
    // 3. Where chats live
    const pc = hostname().replace(/\.(local|lan|home)$/i, "").slice(0, 40) || "this computer";
    const home = await select(io, "Where should your chats live?", [
      { label: "MIND Cloud", hint: "synced to every device you use", value: "cloud" as const },
      { label: `This computer (${pc})`, hint: "stays here, private", value: "computer" as const },
    ], cur.home === "computer" ? 1 : 0, env);
    // Save, in the app's own format.
    if (model?.local && model.base && model.base !== DEFAULT_OLLAMA && model.base !== `http://${(env.OLLAMA_HOST ?? "").replace(/^https?:\/\//, "")}`) saveLocalBase(dataDirFor(acct, env), model.base);
    saveTerminalState({ onboarded: true, model: model ? model.id : null, home }, env);
    if (!appHere) saveSetup({ done: true, model: model ? model.id : null, home }, env);
    io.output.write(`${c.accent("✓")} Chats live: ${home === "cloud" ? "MIND Cloud" : `This computer (${pc})`}\n\n`);
    io.output.write(`${c.bold("You're set.")} From now on just type ${c.accent("daebot")}. ${c.dim("daebot setup changes this, daebot status shows it.")}\n\n`);
    return { ok: true, account: acct.name, model: model?.id, home };
  } catch (e) {
    if ((e as Error).message === "cancelled") { io.output.write("\nSetup cancelled. Run daebot again any time.\n"); return { ok: false, error: "cancelled" }; }
    throw e;
  }
}
