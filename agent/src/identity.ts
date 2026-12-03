// What this Daebot runs on, said to the model every turn: the model that actually serves the turn (after the router and any provider
// fallback) and the runtime (CLI, desktop app, MIND Cloud) with its version. One line, rewritten by the loop before every model call, so
// "what model are you running on?" is answered from the runtime's own record and never guessed from other programs' config files or
// processes (Dec 3 2026: a terminal Daebot read ~/.claude/settings.json and `ps`, and told Anthony it was Claude Opus).
import { readFileSync } from "node:fs";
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

/** The one identity line. `model` is the id that serves (or will serve) this call. */
export function modelLine(o: { model: string; via?: string; runtime?: string }): string {
  return `${MODEL_LINE_PREFIX}${o.model} via ${routeOf(o.model, o.via)}, inside ${o.runtime ?? "Daebot (Astra AI)"}. ` +
    `Daebot sets this line on every turn from the model that actually serves it; it is the only source of truth about your model. ` +
    `Asked what model you are or run on, answer in one line from it (model id and runtime). Never work your model out from other programs' ` +
    `settings files, processes or logs (~/.claude/settings.json, ps, Claude Code, other agents), from MIND notes about other agents, or from your own training: those describe other software, not you.`;
}

/** Puts the served model into a system prompt that carries an identity line (replaces it in place). No line: the prompt is returned as is. */
export function withServedModel(prompt: string, o: { model: string; via?: string; runtime?: string }): string {
  return MODEL_LINE_RE.test(prompt) ? prompt.replace(MODEL_LINE_RE, () => modelLine(o)) : prompt;
}
