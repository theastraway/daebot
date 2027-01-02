// loadConfig: environment first, then ~/.daebot/config.json (env wins). No secrets are ever
// printed or written by this module.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { focusedContextOn } from "./focus.ts";
import { daebotHome } from "./home.ts";
import type { Config } from "./types.ts";
import { envOf } from "./env-names.ts";

const DEFAULTS = {
  // MIND's API service directly. The public site (m-i-n-d.ai) sits behind Cloudflare "block AI bots", which answers non-browser
  // clients such as the bundled gateway binary with a 403 HTML challenge page; /developer/v1 is the same API on both hosts.
  mindBaseUrl: "https://mindapp.onrender.com/developer/v1",
  // The chat loop always sends tools and MIND/OpenRouter calls are ZDR-only (fail closed), so the default must have a ZDR endpoint
  // that supports tools (GET https://openrouter.ai/api/v1/endpoints/zdr). qwen/qwen3.8-flash has one ZDR endpoint (Featherless) and it
  // has no tools, so every turn 404'd and fell back. Dec 3 2026: deepseek-v4-flash has 9 ZDR+tools endpoints and the same MIND credit
  // cost (0.2); v4.1-flash (30 ZDR+tools endpoints) is the fallback.
  defaultModel: "deepseek/deepseek-v4-flash",
  cheapModel: "deepseek/deepseek-v4-flash",
  fallback: ["deepseek/deepseek-v4.1-flash"],
  contextWindow: 128_000,
  checkInMs: 300_000, // while a turn is still running, remind the model every 5 minutes to give a one-line update and push its tasks along
  compactAt: 0.6,
  // Explorer (free tier) model when DAEBOT_BILLING=mind. On MIND's free list (mindapp /llm-models, tier "free") and, per OpenRouter's
  // live model metadata (supported_parameters), one of the free models that supports tool calling, which the agent loop needs.
  // 262k context; the other free picks are smaller, vision/omni variants, or have no tool support.
  freeModel: "openrouter/free", // MIND's "Free Auto": MIND pins it server-side to a ZDR model it pays for
  // The speech writer (voice/speech.ts): turns a written answer into what to SAY on a call, with the user waiting in silence. Measured live through
  // MIND on 2026-11-27 (same status answer, reasoning off): gemini-2.5-flash-lite 0.56-0.75 s and the best phrasing (dropped the build hash, kept
  // the question); llama-4-scout 0.84 s; qwen3.8-flash 2.4-12 s and spelled out a commit hash. Dec 5 2026: gemini-2.5-flash-lite has no ZDR
  // endpoint and MIND no longer offers it ("model_not_available"). claude-haiku-5.5 (ZDR on Google and Bedrock, on MIND's list) measured
  // 0.9-1.1 s with SPEECH_SYSTEM, dropped the hash and kept the question; gpt-6-luna 2.1-2.6 s.
  // Jan 2 2027, through MIND prod, 10 written answers x 3: claude-haiku-5.5 first token ~1.25 s, first sentence ~1.45-1.6 s (it once said
  // "wait, it's Monday" out loud); deepseek-v4-flash first token ~0.6 s, first sentence ~0.75 s, 0/30 facts changed (times, days, the
  // closing question). deepseek-v4.1-flash was as fast but MIND sandbox does not offer it (model_not_available), so the writer there
  // silently fell back to the free model and said "ten twenty" for 12:30. v4-flash is on MIND's static list on prod and sandbox and is
  // already the chat default (ZDR). Prompt caching did not move Haiku's first token. Roll back with DAEBOT_SPEECH_MODEL.
  speechModel: "deepseek/deepseek-v4-flash",
  // view_photo (src/tools/photo.ts). The chat model is text-first and answers an image with nothing, so photos are read by a
  // dedicated vision model. Measured live through MIND on a 1024x700 estimate: gemini-2.5-flash-lite read every line item exactly
  // in 2.4s for $0.000087; claude-haiku-5.5 was exact too in 8.1s for $0.00018. Explorer (free) users get the free gemma.
  // Dec 5 2026: gemini-2.5-flash-lite has no ZDR endpoint and MIND refuses it, so the vision model is claude-haiku-5.5 (exact on an
  // estimate in 1.5 s via MIND) with gpt-6-luna as the fallback (exact in 3.1 s, ZDR on OpenAI and Azure: a different vendor).
  visionModel: "anthropic/claude-haiku-5.5",
  visionFallback: ["openai/gpt-6-luna"],
  visionFreeModel: "google/gemma-4-31b-it:free",
};

function posMs(v: string | undefined): number | undefined {
  const n = Number(v);
  return v !== undefined && v.trim() !== "" && Number.isFinite(n) && n >= 1 ? Math.floor(n) : undefined;
}

function posInt(v: string | undefined): number | undefined {
  const n = Number(v);
  return v !== undefined && v.trim() !== "" && Number.isFinite(n) && n >= 1000 ? Math.floor(n) : undefined;
}

function fraction(v: string | undefined): number | undefined {
  const n = Number(v);
  return v !== undefined && v.trim() !== "" && Number.isFinite(n) && n >= 0.1 && n <= 0.95 ? n : undefined;
}

export function configFilePath(env: NodeJS.ProcessEnv = process.env): string {
  return envOf(env, "CONFIG") || join(daebotHome(env), "config.json");
}

function readFileConfig(path: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

function strList(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim());
  return out.length ? out : undefined;
}

function truthy(v: string | undefined): boolean {
  return v !== undefined && /^(1|true|yes|on)$/i.test(v.trim());
}

function nameList(envVal: string | undefined, fileVal: unknown): string[] {
  if (envVal !== undefined && envVal.trim() !== "") return envVal.split(",").map((x) => x.trim()).filter(Boolean);
  return strList(fileVal) ?? [];
}

/** A saved config value that still points at the public site's API (the old default) moves to the direct API service. Env stays literal. */
export function migrateMindBaseUrl(v: string | undefined): string | undefined {
  if (!v) return v;
  try {
    const u = new URL(v);
    if (/^(www\.)?m-i-n-d\.ai$/i.test(u.hostname) && u.pathname.replace(/\/+$/, "") === "/developer/v1") return DEFAULTS.mindBaseUrl;
  } catch { /* not a URL: leave it for the caller to fail on */ }
  return v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const file = readFileConfig(configFilePath(env));
  const fileModels = (file.models && typeof file.models === "object" ? file.models : {}) as Record<string, unknown>;

  const shadowEnv = envOf(env, "SHADOW");
  const kernelEnv = envOf(env, "KERNEL");
  // Optional operator override. Unset (or not a positive number) = no round limit: a turn runs until the model answers or the user presses Stop.
  const roundsRaw = envOf(env, "MAX_TOOL_ROUNDS") ?? file.maxToolRoundsPerTurn;
  const rounds = roundsRaw === undefined || roundsRaw === null || String(roundsRaw).trim() === "" ? NaN : Number(roundsRaw);

  const mindApiKey = str(env.MIND_API_KEY) ?? str(file.mindApiKey) ?? "";
  const visionFallback = nameList(env.DAEBOT_VISION_FALLBACK, undefined);
  return {
    mindBaseUrl: (str(env.MIND_BASE_URL) ?? migrateMindBaseUrl(str(file.mindBaseUrl)) ?? DEFAULTS.mindBaseUrl).replace(/\/+$/, ""),
    mindApiKey,
    ...(str(env.MIND_BACKEND_URL) ?? str(file.mindBackendUrl) ? { mindBackendUrl: (str(env.MIND_BACKEND_URL) ?? str(file.mindBackendUrl))!.replace(/\/+$/, "") } : {}),
    mindSessionApiKey: str(env.MIND_SESSION_API_KEY) ?? str(file.mindSessionApiKey) ?? mindApiKey,
    clientNames: nameList(envOf(env, "CLIENT_NAMES"), file.clientNames),
    ...(str(env.ASTRA_PORTAL_URL) ? { astraPortalUrl: str(env.ASTRA_PORTAL_URL)!.replace(/\/+$/, "") } : {}),
    ...(str(env.PORTAL_DAEBOT_TOKEN) ? { portalDaebotToken: str(env.PORTAL_DAEBOT_TOKEN)! } : {}),
    openrouterKey: str(env.OPENROUTER_API_KEY) ?? str(file.openrouterKey) ?? "",
    billing: (str(env.DAEBOT_BILLING) ?? str(file.billing) ?? "").toLowerCase() === "mind" ? "mind" : "openrouter",
    freeModel: str(env.DAEBOT_FREE_MODEL) ?? str(file.freeModel) ?? DEFAULTS.freeModel,
    vision: {
      model: str(env.DAEBOT_VISION_MODEL) ?? DEFAULTS.visionModel,
      fallback: visionFallback.length ? visionFallback : [...DEFAULTS.visionFallback],
      freeModel: str(env.DAEBOT_VISION_FREE_MODEL) ?? DEFAULTS.visionFreeModel,
    },
    speechModel: str(env.DAEBOT_SPEECH_MODEL) ?? DEFAULTS.speechModel,
    models: {
      // The main model comes from the environment only (DAEBOT_MODEL); a stray config file never picks it.
      default: str(envOf(env, "MODEL")) ?? DEFAULTS.defaultModel,
      cheap: str(envOf(env, "CHEAP_MODEL")) ?? str(fileModels.cheap) ?? DEFAULTS.cheapModel,
      fallback: strList(fileModels.fallback) ?? [...DEFAULTS.fallback],
    },
    shadow: shadowEnv !== undefined ? truthy(shadowEnv) : file.shadow === true,
    kernel: kernelEnv !== undefined ? kernelEnv.trim() !== "0" : file.kernel !== false,
    ...(Number.isFinite(rounds) && rounds >= 1 ? { maxToolRoundsPerTurn: Math.floor(rounds) } : {}),
    checkInMs: posMs(env.DAEBOT_CHECKIN_MS) ?? DEFAULTS.checkInMs,
    contextWindow: posInt(envOf(env, "CONTEXT_WINDOW")) ?? DEFAULTS.contextWindow,
    // Focused context (DAEBOT_FOCUSED_CONTEXT, default on): compact at 40% of the window instead of 60%.
    compactAt: fraction(envOf(env, "COMPACT_AT")) ?? DEFAULTS.compactAt,
  };
}
