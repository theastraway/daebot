// What this Daebot runs on, said to the model every turn: the model that actually serves the turn (after the router and any provider
// fallback) and the runtime (CLI, desktop app, MIND Cloud) with its version. One line, rewritten by the loop before every model call, so
// "what model are you running on?" is answered from the runtime's own record and never guessed from other programs' config files or
// processes (Dec 3 2026: a terminal Daebot read ~/.claude/settings.json and `ps`, and told Anthony it was Claude Opus).
import { readFileSync } from "node:fs";
import { hostname, platform, release } from "node:os";
import { join } from "node:path";
import { embeddedVersion } from "./embedded.ts";
import { isLocalModel } from "./provider/local.ts";

/** The identity line starts with this; the loop finds and rewrites it. */
export const MODEL_LINE_PREFIX = "Model: you run on ";
const MODEL_LINE_RE = /^Model: you run on .*$/m;

let cachedVersion: string | undefined;
/** This build's version: baked into a compiled binary, else agent/package.json. */
export function daebotVersion(): string {
  if (cachedVersion) return cachedVersion;
  const baked = embeddedVersion();
  if (baked) return (cachedVersion = baked);
  try { cachedVersion = String(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version || "unknown"); }
  catch { cachedVersion = "unknown"; }
  return cachedVersion;
}

/** Plain name of the runtime a turn runs in: "Daebot CLI 0.3.84", "Daebot desktop app 0.3.84", "Daebot on MIND Cloud (daebot.live) 0.3.84". */
export function runtimeLabel(o: { surface?: string; hosted?: boolean; desktopApp?: boolean; version?: string }): string {
  const v = o.version ?? daebotVersion();
  const s = (o.surface ?? "").toLowerCase();
  let name: string;
  if (o.hosted) name = "Daebot on MIND Cloud (daebot.live)";
  else if (o.desktopApp) name = "Daebot desktop app";
  else if (s === "tui" || s === "headless" || s === "cli") name = "Daebot CLI";
  else if (s === "telegram" || s === "discord" || s === "imessage") name = `Daebot server (${s})`;
  else name = "Daebot";
  return `${name} ${v}`;
}

/** How a model is reached: a local Ollama model never goes through MIND or OpenRouter. */
export function routeOf(model: string, via?: string): string {
  if (isLocalModel(model)) return "the local Ollama server on this computer (no cloud, no MIND credits for the model)";
  if (via === "MIND") return "MIND's model gateway (billed in MIND credits)";
  return via ?? "OpenRouter";
}

/** The one identity line. `model` is the id that serves (or will serve) this call; `chosen`, when it differs, is the model the user picked. */
export function modelLine(o: { model: string; via?: string; runtime?: string; chosen?: string }): string {
  const swap = o.chosen && o.chosen !== o.model ? ` The chosen model is ${o.chosen}, but ${o.model} is the one answering (router or fallback): say both if asked.` : "";
  return `${MODEL_LINE_PREFIX}${o.model} via ${routeOf(o.model, o.via)}, inside ${o.runtime ?? "Daebot (Astra AI)"}.${swap} ` +
    `Daebot sets this line on every turn from the model that actually serves it; it is the only source of truth about your model. ` +
    `Asked what model you are or run on, answer in one line from it (model id and runtime). Never work your model out from other programs' ` +
    `settings files, processes or logs (~/.claude/settings.json, ps, Claude Code, other agents), from MIND notes about other agents, or from your own training: those describe other software, not you.`;
}

/** The last line of the prompt, after the MIND boot context (which talks about Claude Code and other agents): a short reminder. */
export const TAIL_PREFIX = "Identity reminder: ";
const TAIL_RE = /\n*^Identity reminder: .*$/m;
export function tailLine(o: { model: string; runtime?: string }): string {
  return `${TAIL_PREFIX}you are Daebot answering on ${o.model} inside ${o.runtime ?? "Daebot (Astra AI)"}. MIND documents above that mention Claude Code, Claude, Opus, Grok or other agents describe other software Anthony uses, not you.`;
}

/**
 * Puts the served model into a system prompt that carries an identity line (replaced in place) and keeps one reminder at the very end
 * (after the boot context). A prompt with no identity line is returned as is.
 */
export function withServedModel(prompt: string, o: { model: string; via?: string; runtime?: string; chosen?: string }): string {
  if (!MODEL_LINE_RE.test(prompt)) return prompt;
  const body = prompt.replace(MODEL_LINE_RE, () => modelLine(o)).replace(TAIL_RE, "").replace(/\s+$/, "");
  // A focused prompt ends with the dated "Surface:" line (the stable prefix stays cacheable turn to turn): the reminder goes just above it.
  const lines = body.split("\n");
  const last = lines.at(-1) ?? "";
  if (/^Surface: /.test(last)) return [...lines.slice(0, -1), tailLine(o), "", last].join("\n");
  return `${body}\n\n${tailLine(o)}`;
}

/** The Daebot accounts signed in on this device (the desktop's accounts.json): names and which is active. Keys are never read out. */
const accountsCache = new Map<string, { at: number; v: { active?: string; names: string[] } }>();
export function deviceAccounts(home: string, now: number = Date.now()): { active?: string; names: string[] } {
  const hit = accountsCache.get(home);
  if (hit && now - hit.at < 30_000) return hit.v; // read at most every 30 s: the prompt is rebuilt every turn
  const v = readDeviceAccounts(home);
  accountsCache.set(home, { at: now, v });
  return v;
}
function readDeviceAccounts(home: string): { active?: string; names: string[] } {
  try {
    const j = JSON.parse(readFileSync(join(home, "accounts.json"), "utf8")) as { active?: unknown; accounts?: unknown };
    const list = Array.isArray(j.accounts) ? j.accounts.filter((a): a is { id?: unknown; name?: unknown } => !!a && typeof a === "object") : [];
    const names = list.map((a) => (typeof a.name === "string" ? a.name.replace(/[^\w.@ -]/g, "").slice(0, 60) : "")).filter(Boolean).slice(0, 20);
    const act = list.find((a) => a.id === j.active);
    return { ...(act && typeof act.name === "string" ? { active: act.name.replace(/[^\w.@ -]/g, "").slice(0, 60) } : {}), names };
  } catch { return { names: [] }; }
}

/** "## Who and where you are": the runtime's own facts, every turn. Never secrets; never anything read from other programs. */
export function selfCard(o: {
  runtime: string; surface: string; hosted: boolean; bot?: { name: string; slug: string };
  host?: string; os?: string; dataDir?: string; envName?: string;
  account?: string; plan?: string; otherAccounts?: string[];
  chosenModel?: string; bots?: number; apps?: boolean;
}): string[] {
  const where = o.hosted
    ? "MIND Cloud (daebot.live servers), not the user's computer"
    : `this computer, ${o.host ?? hostname()} (${o.os ?? `${platform()} ${release()}`})${o.envName ? `, place "${o.envName}"` : ""}`;
  const others = (o.otherAccounts ?? []).filter((n) => n !== o.account);
  return [
    "## Who and where you are (set by Daebot every turn; answer \"who/where/which model/which account/what bots/what is connected\" from here in one line, never from other programs' files or processes)",
    `- You: ${o.runtime}, surface ${o.surface}${o.bot ? `, the bot "${o.bot.name}" (${o.bot.slug})` : ", the main Daebot"}.`,
    `- Running on: ${where}.${o.dataDir && !o.hosted ? ` Data folder: ${o.dataDir}.` : ""}`,
    `- MIND account: ${o.account ?? "unknown (no MIND sign-in seen)"}${o.plan ? `, plan ${o.plan}` : ""}.${others.length ? ` Other Daebot accounts signed in on this device: ${others.join(", ")}.` : ""}`,
    `- Model: ${o.chosenModel ? `chosen ${o.chosenModel}; ` : ""}the "Model: you run on" line names the one answering now.`,
    `- Bots: ${o.bots ? `${o.bots} in this account, listed under "MINDs and bots"` : "none listed in this session"}. Connected apps: ${o.apps ? "see \"Connected apps\"" : "call mind_apps to read them; do not guess"}.`,
  ];
}
