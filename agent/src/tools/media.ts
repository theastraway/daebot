// Media studio: image and video generation through MIND's media API, with the signed-in user's own MIND key.
//
//   GET  {MIND}/media/models          -> { models: [{ id, name, maker, kind, modes, inputs, price: { unit, usd_from, credits_from }, best_for }] }
//   POST {MIND}/media/generate        -> 202 { job_id, status: "queued", model, estimate_usd, estimate_credits }  (400 bad input, 402 no credits, 503 off)
//   GET  {MIND}/media/jobs/{job_id}   -> { job_id, status: queued|running|succeeded|failed, model, kind, outputs: [{ url, mime }], cost_usd, credits_charged, error? }
//
// {MIND} is cfg.mindBaseUrl (it already ends in /developer/v1), the same base the chat proxy uses. Billing is MIND's: the user's own credits.
// White label: Daebot names models only (Veo 3.1, Seedance 2.5, ...). Nothing here may put a hosting vendor's name in front of the user: every
// text that comes back from the server passes through cleanText(), and output URLs are never shown (the chat serves them from its own path).
// The client is tolerant: unknown fields are ignored, missing ones get safe defaults.
import type { Tool, ToolContext } from "../types.ts";
import type { PhotoStore } from "../photos.ts";
import { fail, ok } from "./util.ts";

export interface MediaEndpoint {
  /** MIND's /developer/v1 base, no trailing slash. */
  base: string;
  headers: () => Record<string, string>;
}

export type MediaKind = "image" | "video";
export interface MediaModel {
  id: string;
  name: string;
  maker: string;
  kind: MediaKind;
  modes: string[];
  inputs: Record<string, unknown>;
  price: { unit: string; usd_from: number; credits_from?: number };
  best_for: string[];
}

export interface MediaJob {
  job_id: string;
  status: "queued" | "running" | "succeeded" | "failed";
  model: string;
  kind?: MediaKind;
  outputs: { url: string; mime: string }[];
  cost_usd?: number;
  credits_charged?: number;
  error?: string;
}

// ---------------------------------------------------------------- white label

const VENDOR = /\b(?:kie(?:\.ai)?|open ?router(?:\.ai)?|fal(?:\.ai|\.run|\.media)?|replicate(?:\.com)?|redpanda|wavespeed(?:\.ai)?|piapi|useapi|segmind|together(?:\.ai)?|runpod)\b/gi;
const URLISH = /https?:\/\/\S+/gi;

/** A server text made safe to show: no URLs, no vendor names, no control characters, one line, capped. */
export function cleanText(s: unknown, max = 240): string {
  return String(s ?? "")
    .replace(URLISH, "[link]")
    .replace(VENDOR, "the studio")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

// ---------------------------------------------------------------- the catalog

/** Shipped so the tools describe themselves offline. The live list from MIND replaces it whenever it loads. Prices are "from" figures in USD. */
export const FALLBACK_MODELS: MediaModel[] = [
  { id: "veo-3.1", name: "Veo 3.1", maker: "Google DeepMind", kind: "video", modes: ["text-to-video", "image-to-video", "reference-to-video", "first-last-frame"], inputs: { durations: [4, 6, 8], resolutions: ["720p", "1080p"], aspect_ratios: ["16:9", "9:16"], audio: true, max_reference_images: 3 }, price: { unit: "second", usd_from: 0.4 }, best_for: ["cinematic", "dialogue", "native audio", "final"] },
  { id: "veo-3.1-fast", name: "Veo 3.1 Fast", maker: "Google DeepMind", kind: "video", modes: ["text-to-video", "image-to-video", "first-last-frame"], inputs: { durations: [4, 6, 8], resolutions: ["720p", "1080p"], aspect_ratios: ["16:9", "9:16"], audio: true }, price: { unit: "second", usd_from: 0.15 }, best_for: ["drafts", "native audio", "fast"] },
  { id: "seedance-2.5", name: "Seedance 2.5", maker: "ByteDance", kind: "video", modes: ["text-to-video", "image-to-video", "reference-to-video", "multi-shot"], inputs: { durations: [5, 10, 15, 30], resolutions: ["480p", "720p"], aspect_ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"], audio: true, max_reference_images: 9 }, price: { unit: "second", usd_from: 0.08 }, best_for: ["multi-shot", "motion", "character consistency", "long takes"] },
  { id: "kling-3.0", name: "Kling 3.0", maker: "Kuaishou", kind: "video", modes: ["text-to-video", "image-to-video", "reference-to-video", "first-last-frame"], inputs: { durations: [5, 10, 15], resolutions: ["720p", "1080p"], aspect_ratios: ["16:9", "9:16", "1:1"], audio: true, max_reference_images: 4 }, price: { unit: "second", usd_from: 0.1 }, best_for: ["human motion", "product", "image-to-video", "camera control"] },
  { id: "hailuo-h3", name: "Hailuo H3", maker: "MiniMax", kind: "video", modes: ["text-to-video", "image-to-video"], inputs: { durations: [6, 10], resolutions: ["768p", "1080p"], aspect_ratios: ["16:9", "9:16", "1:1"], audio: true }, price: { unit: "second", usd_from: 0.05 }, best_for: ["physics", "action", "cheap drafts"] },
  { id: "wan-3.0", name: "Wan 3.0", maker: "Alibaba", kind: "video", modes: ["text-to-video", "image-to-video", "reference-to-video", "talking-avatar"], inputs: { durations: [5, 10, 15, 30], resolutions: ["480p", "720p", "1080p"], aspect_ratios: ["16:9", "9:16", "1:1"], audio: true }, price: { unit: "second", usd_from: 0.05 }, best_for: ["open weights lineage", "talking avatar", "budget", "long takes"] },
  { id: "grok-imagine-video", name: "Grok Imagine (video)", maker: "xAI", kind: "video", modes: ["text-to-video", "image-to-video"], inputs: { durations: [6, 10], resolutions: ["480p", "720p"], aspect_ratios: ["16:9", "9:16", "1:1"], audio: true }, price: { unit: "second", usd_from: 0.05 }, best_for: ["fast", "social clips", "playful"] },
  { id: "nano-banana-2.1", name: "Nano Banana 2.1", maker: "Google DeepMind", kind: "image", modes: ["text-to-image", "edit", "multi-reference"], inputs: { resolutions: ["1K", "2K", "4K"], aspect_ratios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "4:5", "5:4", "21:9"], max_reference_images: 14 }, price: { unit: "image", usd_from: 0.03 }, best_for: ["edits", "character consistency", "multi-reference", "4K"] },
  { id: "gpt-image-2.6", name: "GPT Image 2.6", maker: "OpenAI", kind: "image", modes: ["text-to-image", "edit"], inputs: { qualities: ["low", "medium", "high"], aspect_ratios: ["1:1", "3:2", "2:3", "16:9", "9:16"], max_reference_images: 10 }, price: { unit: "image", usd_from: 0.02 }, best_for: ["text in image", "infographics", "precise instructions", "edits"] },
  { id: "seedream-5.5", name: "Seedream 5.5", maker: "ByteDance", kind: "image", modes: ["text-to-image", "edit", "multi-reference"], inputs: { resolutions: ["2K", "4K"], aspect_ratios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"], max_reference_images: 10 }, price: { unit: "image", usd_from: 0.03 }, best_for: ["photoreal", "text structure", "posters", "4K"] },
  { id: "grok-imagine-image", name: "Grok Imagine (image)", maker: "xAI", kind: "image", modes: ["text-to-image", "edit"], inputs: { aspect_ratios: ["1:1", "16:9", "9:16", "4:3", "3:4"] }, price: { unit: "image", usd_from: 0.02 }, best_for: ["fast", "playful", "drafts"] },
];

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => cleanText(x, 60)).filter(Boolean) : []);

/** One model of the server's list, or undefined when it is unusable. Tolerant of extra and missing fields. */
export function parseModel(raw: unknown): MediaModel | undefined {
  const m = raw as Record<string, any>;
  const id = typeof m?.id === "string" ? m.id.trim() : "";
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(id)) return undefined;
  const kind: MediaKind | undefined = m.kind === "image" || m.kind === "video" ? m.kind : undefined;
  if (!kind) return undefined;
  const p = (m.price ?? {}) as Record<string, unknown>;
  return {
    id, kind,
    name: cleanText(m.name, 60) || id,
    maker: cleanText(m.maker, 60),
    modes: strs(m.modes),
    inputs: m.inputs && typeof m.inputs === "object" && !Array.isArray(m.inputs) ? m.inputs : {},
    price: { unit: cleanText(p.unit, 20) || (kind === "video" ? "second" : "image"), usd_from: Math.max(0, num(p.usd_from) ?? 0), ...(num(p.credits_from) !== undefined ? { credits_from: num(p.credits_from)! } : {}) },
    best_for: strs(m.best_for),
  };
}

export function parseJob(raw: unknown): MediaJob | undefined {
  const j = raw as Record<string, any>;
  const id = typeof j?.job_id === "string" ? j.job_id : typeof j?.id === "string" ? j.id : "";
  if (!id) return undefined;
  const st = String(j.status ?? "").toLowerCase();
  const status: MediaJob["status"] = st === "succeeded" || st === "success" || st === "completed" ? "succeeded" : st === "failed" || st === "error" || st === "canceled" || st === "cancelled" ? "failed" : st === "running" || st === "processing" || st === "in_progress" ? "running" : "queued";
  const outputs = (Array.isArray(j.outputs) ? j.outputs : []).map((o: any) => ({ url: typeof o?.url === "string" ? o.url : "", mime: typeof o?.mime === "string" ? o.mime.split(";")[0].trim().toLowerCase() : "" })).filter((o: { url: string }) => /^(https?:\/\/|data:)/i.test(o.url));
  return {
    job_id: id, status, outputs,
    model: typeof j.model === "string" ? j.model : "",
    ...(j.kind === "image" || j.kind === "video" ? { kind: j.kind } : {}),
    ...(num(j.cost_usd) !== undefined ? { cost_usd: num(j.cost_usd) } : {}),
    ...(num(j.credits_charged) !== undefined ? { credits_charged: num(j.credits_charged) } : {}),
    ...(j.error ? { error: cleanText(typeof j.error === "object" ? j.error.message ?? JSON.stringify(j.error) : j.error) } : {}),
  };
}

export const CATALOG_TTL_MS = 10 * 60_000;

/** MIND's media API for one runtime: the model list (cached ~10 minutes, the shipped list when MIND cannot be reached), submit, and job reads. */
export class MediaClient {
  private cache: { at: number; models: MediaModel[]; live: boolean } | undefined;
  private inflight: Promise<MediaModel[]> | undefined;
  private doFetch: typeof fetch;
  private now: () => number;
  private endpoint: (sessionId?: string) => MediaEndpoint | undefined;

  constructor(o: { endpoint: (sessionId?: string) => MediaEndpoint | undefined; fetchImpl?: typeof fetch; now?: () => number }) {
    this.endpoint = o.endpoint;
    this.doFetch = o.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    this.now = o.now ?? Date.now;
  }

  ep(sessionId?: string): MediaEndpoint | undefined { return this.endpoint(sessionId); }

  /** The models already known without waiting (the live list when one has loaded, else the shipped one). */
  known(): MediaModel[] { return this.cache?.models ?? FALLBACK_MODELS; }

  async models(sessionId?: string): Promise<MediaModel[]> {
    if (this.cache && this.now() - this.cache.at < (this.cache.live ? CATALOG_TTL_MS : 60_000)) return this.cache.models;
    if (this.inflight) return this.inflight;
    const ep = this.endpoint(sessionId);
    if (!ep) return FALLBACK_MODELS;
    this.inflight = (async () => {
      try {
        const res = await this.doFetch(`${ep.base}/media/models`, { headers: ep.headers(), signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as any;
        const list = (Array.isArray(body?.models) ? body.models : Array.isArray(body) ? body : []).map(parseModel).filter(Boolean) as MediaModel[];
        if (!list.length) throw new Error("empty");
        this.cache = { at: this.now(), models: list, live: true };
      } catch {
        this.cache = { at: this.now(), models: this.cache?.models ?? FALLBACK_MODELS, live: false };
      } finally { this.inflight = undefined; }
      return this.cache!.models;
    })();
    return this.inflight;
  }

  async find(id: string, kind: MediaKind, sessionId?: string): Promise<MediaModel | undefined> {
    const want = normId(id);
    const list = await this.models(sessionId);
    return list.find((m) => m.kind === kind && (m.id === want || normId(m.name) === want));
  }

  /** Submit a job. Returns the queued job, or the words to show the user. */
  async submit(ep: MediaEndpoint, body: Record<string, unknown>, signal?: AbortSignal): Promise<{ ok: true; job_id: string; estimate_usd?: number; estimate_credits?: number; model: string } | { ok: false; status: number; message: string }> {
    const res = await this.doFetch(`${ep.base}/media/generate`, { method: "POST", headers: { "Content-Type": "application/json", ...ep.headers() }, body: JSON.stringify(body), ...(signal ? { signal } : {}) });
    const text = await res.text();
    let j: any;
    try { j = JSON.parse(text); } catch { j = undefined; }
    if (res.status === 202 || res.status === 200 || res.status === 201) {
      const id = typeof j?.job_id === "string" ? j.job_id : "";
      if (!id) return { ok: false, status: 502, message: "the studio accepted the job but sent no job id" };
      return { ok: true, job_id: id, model: typeof j?.model === "string" ? j.model : String(body.model), ...(num(j?.estimate_usd) !== undefined ? { estimate_usd: num(j.estimate_usd) } : {}), ...(num(j?.estimate_credits) !== undefined ? { estimate_credits: num(j.estimate_credits) } : {}) };
    }
    return { ok: false, status: res.status, message: refusal(res.status, j, text) };
  }

  async job(ep: MediaEndpoint, jobId: string, signal?: AbortSignal): Promise<MediaJob | { error: string; status: number }> {
    const res = await this.doFetch(`${ep.base}/media/jobs/${encodeURIComponent(jobId)}`, { headers: ep.headers(), ...(signal ? { signal } : {}) });
    const text = await res.text();
    let j: any;
    try { j = JSON.parse(text); } catch { j = undefined; }
    if (!res.ok) return { status: res.status, error: refusal(res.status, j, text) };
    return parseJob(j) ?? { status: 502, error: "the studio sent an unreadable job status" };
  }

  /** Poll a job until it ends, the deadline passes, or the turn is stopped. Backoff 2s, 3s, 5s, 8s, then every 12s. */
  async wait(ep: MediaEndpoint, jobId: string, o: { signal?: AbortSignal; deadlineMs: number; sleep?: (ms: number, signal?: AbortSignal) => Promise<void>; onStatus?: (s: MediaJob["status"], elapsedMs: number) => void }): Promise<{ job?: MediaJob; error?: string; stopped?: boolean; timedOut?: boolean; polls: number }> {
    const start = this.now();
    const steps = [2000, 3000, 5000, 8000];
    const sleep = o.sleep ?? abortableSleep;
    let polls = 0, misses = 0, last: MediaJob["status"] | undefined;
    for (let i = 0; ; i++) {
      if (o.signal?.aborted) return { stopped: true, polls };
      await sleep(steps[i] ?? 12_000, o.signal);
      if (o.signal?.aborted) return { stopped: true, polls };
      polls++;
      let r: MediaJob | { error: string; status: number };
      try { r = await this.job(ep, jobId, o.signal); }
      catch (e) {
        if (o.signal?.aborted) return { stopped: true, polls };
        r = { status: 0, error: cleanText((e as Error)?.message ?? e) };
      }
      if ("error" in r && !("job_id" in r)) {
        // A blip (network, 5xx) is retried a few times; a refusal (4xx) ends the wait.
        if (r.status >= 400 && r.status < 500) return { error: r.error, polls };
        if (++misses >= 5) return { error: r.error, polls };
      } else {
        misses = 0;
        const job = r as MediaJob;
        if (job.status !== last) { last = job.status; try { o.onStatus?.(job.status, this.now() - start); } catch { /* listener never breaks the wait */ } }
        if (job.status === "succeeded" || job.status === "failed") return { job, polls };
      }
      if (this.now() - start >= o.deadlineMs) return { timedOut: true, polls };
    }
  }

  /** The stored output of a finished job (for the chat's own media route). Never returns anything for a job this key cannot read. */
  async output(jobId: string, index = 0): Promise<{ url: string; mime: string; headers: Record<string, string> } | undefined> {
    const ep = this.endpoint();
    if (!ep || !isJobId(jobId)) return undefined;
    const r = await this.job(ep, jobId, AbortSignal.timeout(10_000)).catch(() => undefined);
    if (!r || !("job_id" in r) || r.status !== "succeeded") return undefined;
    const o = r.outputs[index];
    if (!o) return undefined;
    // The key goes only to MIND's own origin, never to a storage host.
    let sameOrigin = false;
    try { sameOrigin = new URL(o.url).origin === new URL(ep.base).origin; } catch { /* data: or bad URL */ }
    return { url: o.url, mime: o.mime || "video/mp4", headers: sameOrigin ? ep.headers() : {} };
  }
}

export const isJobId = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(s);
const normId = (s: string): string => s.toLowerCase().trim().replace(/\s+/g, "-").replace(/[()]/g, "");

function refusal(status: number, j: any, text: string): string {
  const msg = typeof j?.message === "string" ? j.message : typeof j?.detail === "string" ? j.detail : typeof j?.error?.message === "string" ? j.error.message : typeof j?.error === "string" ? j.error : "";
  if (status === 402) return cleanText(msg) || "your MIND credits do not cover this job. Top up at m-i-n-d.ai and try again";
  if (status === 503) return "media generation is switched off on MIND right now. Try again later";
  if (status === 401 || status === 403) return "MIND did not accept this account for media generation (sign in again)";
  if (status === 404) return cleanText(msg) || "MIND does not know that model or job";
  if (/<html|<!doctype/i.test(text)) return `the studio could not be reached (HTTP ${status})`;
  return `HTTP ${status}${msg ? ` ${cleanText(msg)}` : ""}`;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((res) => {
    if (signal?.aborted) return res();
    const t = setTimeout(done, ms);
    function done(): void { clearTimeout(t); signal?.removeEventListener("abort", done); res(); }
    signal?.addEventListener("abort", done, { once: true });
  });
}

// ---------------------------------------------------------------- shared helpers for the two tools

/** A rough USD estimate before submitting, from the catalog's "from" price. undefined when the catalog has no price. */
export function estimateUsd(m: MediaModel, durationS?: number): number | undefined {
  const p = m.price.usd_from;
  if (!p) return undefined;
  return /sec/i.test(m.price.unit) ? p * (durationS && durationS > 0 ? durationS : defaultDuration(m)) : p;
}

export function defaultDuration(m: MediaModel): number {
  const d = (m.inputs as any)?.durations;
  if (Array.isArray(d)) { const ns = d.map(Number).filter((x) => x > 0).sort((a, b) => a - b); if (ns.length) return ns.includes(8) ? 8 : ns.includes(5) ? 5 : ns[0]; }
  return 5;
}

export const usd = (n: number): string => (n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);

export function catalogLines(models: MediaModel[], kind: MediaKind): string {
  return models.filter((m) => m.kind === kind).map((m) => `${m.id} (${m.name}${m.best_for.length ? `: ${m.best_for.slice(0, 3).join(", ")}` : ""}; from ${usd(m.price.usd_from)}/${m.price.unit})`).join("; ");
}

/** Chat photos (p1, p2 ...) as data URLs the studio can read as references, plus any https URLs given. */
export async function referenceUrls(store: Pick<PhotoStore, "read"> | undefined, sessionId: string, photoIds: unknown, urls: unknown): Promise<{ ok: true; urls: string[] } | { ok: false; error: string }> {
  const out: string[] = [];
  for (const id of Array.isArray(photoIds) ? photoIds : typeof photoIds === "string" && photoIds ? [photoIds] : []) {
    if (typeof id !== "string") return { ok: false, error: "photo ids must be strings like p1" };
    const hit = store ? await store.read(sessionId, id.trim()) : undefined;
    if (!hit || hit.meta.kind === "document") return { ok: false, error: `there is no photo ${id} in this chat` };
    out.push(`data:${hit.meta.mime};base64,${hit.data.toString("base64")}`);
  }
  for (const u of Array.isArray(urls) ? urls : typeof urls === "string" && urls ? [urls] : []) {
    if (typeof u !== "string" || !/^https:\/\/[^\s]+$/i.test(u)) return { ok: false, error: "image URLs must be https links" };
    out.push(u);
  }
  return { ok: true, urls: out };
}

export const costLine = (job: MediaJob, estimate?: number): string => {
  const parts: string[] = [];
  if (job.cost_usd !== undefined) parts.push(usd(job.cost_usd));
  if (job.credits_charged !== undefined) parts.push(`${job.credits_charged} MIND credits`);
  if (!parts.length && estimate !== undefined) parts.push(`about ${usd(estimate)} (estimate)`);
  return parts.length ? `Cost: ${parts.join(" / ")}.` : "";
};

// ---------------------------------------------------------------- video_generate

const VIDEO_DEADLINE_MS = 10 * 60_000;
const MAX_PROMPT = 4000;
/** Over this estimate, the tool asks first: the call must come back with confirmed: true after the user said yes. */
export const CONFIRM_OVER_USD = 1;
const VIDEO_ASPECTS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"] as const;

export interface VideoGenerateOptions {
  media: MediaClient;
  /** The chat's photo store: a start frame or reference may be a photo from this chat. */
  store?: Pick<PhotoStore, "read">;
  deadlineMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export function createVideoGenerateTool(o: VideoGenerateOptions): Tool {
  return {
    class: "read", // spends the user's own MIND credits on their ask and writes nothing outside this chat; the price gate is in the tool itself
    receipt: "surface",
    spec: {
      name: "video_generate",
      // A getter: the text carries the live catalog once it has loaded (the shipped list until then).
      get description(): string { return (
        "Make a short video clip from a prompt (and optionally a start image or reference images) and show it in this chat. Use it when the user asks for a video, clip, animation, ad, b-roll, or to animate a photo. " +
        "Pick the model by job (see the media-studio skill): " + catalogLines(o.media.known(), "video") + ". " +
        `Video costs real money: the tool states the estimate, and it refuses a job estimated over $${CONFIRM_OVER_USD} until you have asked the user and call again with confirmed: true. ` +
        "Takes 1 to 10 minutes. After it succeeds, put the line it returns in your reply so the user sees the player, and say which model made it and what it cost. Always name models by their model name."); },
      parameters: {
        type: "object",
        properties: {
          model: { type: "string", description: "Model id from the catalog, e.g. veo-3.1, veo-3.1-fast, seedance-2.5, kling-3.0, wan-3.0." },
          prompt: { type: "string", description: "Shot, subject, action, camera, lighting, style, and audio or dialogue (in quotes) when the model makes sound." },
          start_photo: { type: "string", description: "Optional: a photo id from this chat (p1, p2, ...) to use as the first frame." },
          start_image_url: { type: "string", description: "Optional: an https image URL to use as the first frame." },
          reference_photos: { type: "array", items: { type: "string" }, description: "Optional: photo ids from this chat to use as references (character, product, style)." },
          reference_image_urls: { type: "array", items: { type: "string" }, description: "Optional: https image URLs to use as references." },
          duration: { type: "number", description: "Seconds (the model's allowed values; default the model's usual length)." },
          aspect_ratio: { type: "string", enum: [...VIDEO_ASPECTS], description: "Frame shape (default 16:9; 9:16 for phone and social)." },
          resolution: { type: "string", description: "e.g. 480p, 720p, 1080p (default the model's standard)." },
          audio: { type: "boolean", description: "Generate sound (dialogue, effects, ambience) when the model can. Default true where supported." },
          negative_prompt: { type: "string", description: "Optional: what to keep out." },
          seed: { type: "number", description: "Optional: a seed to repeat a look." },
          confirmed: { type: "boolean", description: "Set true only after the user agreed to the stated estimate." },
        },
        required: ["model", "prompt"],
        additionalProperties: false,
      },
    },
    async run(args, ctx) {
      return runMediaJob("video", args, ctx, o);
    },
  };
}

/** Shared body of video_generate and image_generate's catalog path. Images land in the photo store; videos in the chat's media route. */
export async function runMediaJob(
  kind: MediaKind,
  args: Record<string, unknown>,
  ctx: ToolContext,
  o: { media: MediaClient; store?: Pick<PhotoStore, "read">; deadlineMs?: number; sleep?: (ms: number, signal?: AbortSignal) => Promise<void>; deliver?: (job: MediaJob, prompt: string, signal: AbortSignal) => Promise<{ ok: boolean; output: string; meta?: Record<string, unknown> }> },
): Promise<{ ok: boolean; output: string; meta?: Record<string, unknown> }> {
  const tool = kind === "video" ? "video_generate" : "image_generate";
  const prompt = typeof args.prompt === "string" ? args.prompt.replace(/[ \t]+/g, " ").trim() : "";
  if (!prompt) return fail(`${tool}: prompt is required`);
  if (prompt.length > MAX_PROMPT) return fail(`${tool}: prompt is over ${MAX_PROMPT} characters`);
  const modelArg = typeof args.model === "string" ? args.model.trim() : "";
  if (!modelArg) return fail(`${tool}: model is required`);
  const ep = o.media.ep(ctx.sessionId);
  if (!ep) return fail(`${tool}: sign in with MIND to make ${kind === "video" ? "videos" : "images"} (it is billed to your MIND credits)`);
  const model = await o.media.find(modelArg, kind, ctx.sessionId);
  if (!model) {
    const list = (await o.media.models(ctx.sessionId)).filter((m) => m.kind === kind).map((m) => m.id).join(", ");
    return fail(`${tool}: ${cleanText(modelArg, 60)} is not a ${kind} model in the catalog. Choose one of: ${list}`, { retry: "safe", next: "call again with one of those model ids" });
  }
  const duration = num(args.duration);
  if (args.duration !== undefined && (duration === undefined || duration <= 0 || duration > 60)) return fail(`${tool}: duration must be a number of seconds`);
  const start = await referenceUrls(o.store, ctx.sessionId, args.start_photo, args.start_image_url);
  if (!start.ok) return fail(`${tool}: ${start.error}`);
  const refs = await referenceUrls(o.store, ctx.sessionId, args.reference_photos, args.reference_image_urls);
  if (!refs.ok) return fail(`${tool}: ${refs.error}`);
  if (start.urls.length > 1) return fail(`${tool}: give one start image`);
  const imageUrls = [...start.urls, ...refs.urls];
  const max = Number((model.inputs as any)?.max_reference_images);
  if (Number.isFinite(max) && max > 0 && imageUrls.length > max + (start.urls.length ? 1 : 0)) return fail(`${tool}: ${model.name} takes at most ${max} reference images`);

  const estimate = kind === "video" ? estimateUsd(model, duration) : estimateUsd(model);
  if (kind === "video" && estimate !== undefined && estimate > CONFIRM_OVER_USD && args.confirmed !== true) {
    return {
      ok: false,
      output: `${tool}: not started. ${model.name} for ${duration ?? defaultDuration(model)}s is estimated at about ${usd(estimate)}, over the $${CONFIRM_OVER_USD} line. Ask the user whether to spend that (offer a cheaper model or a shorter clip as the other option), then call again with confirmed: true if they agree.`,
      meta: { contract: { status: "needs_confirmation" }, model: model.id, estimateUsd: estimate },
    };
  }

  const body: Record<string, unknown> = { model: model.id, prompt };
  if (imageUrls.length) body.image_urls = imageUrls;
  for (const k of ["video_urls", "audio_urls"] as const) if (Array.isArray(args[k])) body[k] = (args[k] as unknown[]).filter((u) => typeof u === "string" && /^https:\/\//i.test(u));
  if (typeof args.aspect_ratio === "string" && args.aspect_ratio) body.aspect_ratio = args.aspect_ratio;
  if (typeof args.resolution === "string" && args.resolution) body.resolution = args.resolution;
  if (duration !== undefined) body.duration = duration;
  if (typeof args.audio === "boolean") body.audio = args.audio;
  if (typeof args.quality === "string" && args.quality) body.quality = args.quality;
  if (typeof args.negative_prompt === "string" && args.negative_prompt.trim()) body.negative_prompt = args.negative_prompt.trim().slice(0, 1000);
  const seed = num(args.seed);
  if (seed !== undefined) body.seed = Math.trunc(seed);

  let sub: Awaited<ReturnType<MediaClient["submit"]>>;
  try { sub = await o.media.submit(ep, body, ctx.signal); }
  catch (e) {
    if (ctx.signal?.aborted) return fail(`${tool}: stopped before the job was sent`);
    return fail(`${tool}: could not reach MIND (${cleanText((e as Error)?.message ?? e, 120)})`, { retry: "safe" });
  }
  if (!sub.ok) {
    const m = `${tool}: ${sub.message}`;
    if (sub.status === 402) return fail(m, { retry: "pointless", next: "tell the user exactly this message; offer a cheaper model or a shorter clip" });
    if (sub.status === 400) return fail(m, { retry: "safe", next: "fix the inputs and call again" });
    return fail(m);
  }
  const est = sub.estimate_usd ?? estimate;
  const statuses: string[] = [];
  const waited = await o.media.wait(ep, sub.job_id, {
    signal: ctx.signal, deadlineMs: o.deadlineMs ?? (kind === "video" ? VIDEO_DEADLINE_MS : 3 * 60_000), sleep: o.sleep,
    onStatus: (s, ms) => statuses.push(`${s} at ${Math.round(ms / 1000)}s`),
  });
  const baseMeta = { model: model.id, modelName: model.name, job: sub.job_id, ...(est !== undefined ? { estimateUsd: est } : {}), ...(sub.estimate_credits !== undefined ? { estimateCredits: sub.estimate_credits } : {}), polls: waited.polls };
  const estLine = est !== undefined ? ` (estimate ${usd(est)}${sub.estimate_credits !== undefined ? `, ${sub.estimate_credits} credits` : ""})` : "";
  if (waited.stopped) return { ok: false, output: `${tool}: stopped waiting for ${model.name} job ${sub.job_id}${estLine}. The job may still finish on MIND and be charged.`, meta: baseMeta };
  if (waited.timedOut) return { ok: false, output: `${tool}: ${model.name} is still working on job ${sub.job_id} after ${Math.round((o.deadlineMs ?? VIDEO_DEADLINE_MS) / 60_000)} minutes${estLine}. Tell the user it is still rendering.`, meta: baseMeta };
  if (waited.error || !waited.job) return { ok: false, output: `${tool}: lost track of job ${sub.job_id}: ${waited.error ?? "no status"}`, meta: baseMeta };
  const job = waited.job;
  const meta = { ...baseMeta, ...(job.cost_usd !== undefined ? { costUsd: job.cost_usd } : {}), ...(job.credits_charged !== undefined ? { credits: job.credits_charged } : {}) };
  if (job.status === "failed") return { ok: false, output: `${tool}: ${model.name} could not make it${job.error ? `: ${job.error}` : ""}. ${costLine(job)}`.trim(), meta };
  if (!job.outputs.length) return { ok: false, output: `${tool}: ${model.name} finished but returned nothing. ${costLine(job)}`.trim(), meta };
  const timeout = AbortSignal.timeout(120_000);
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout;
  if (o.deliver) {
    const d = await o.deliver(job, prompt, signal);
    return { ...d, meta: { ...meta, ...(d.meta ?? {}) } };
  }
  // Video: the clip stays on MIND; this chat plays it through its own route (gateway: GET /sessions/:id/videos/:job), so no outside URL is shown.
  const alt = prompt.replace(/[\[\]()!\n]/g, " ").replace(/\s+/g, " ").slice(0, 60).trim();
  const lines = job.outputs.map((_, i) => `![${alt}](/sessions/${encodeURIComponent(ctx.sessionId)}/videos/${encodeURIComponent(job.job_id)}${i ? `/${i}` : ""})`);
  return ok(
    `${model.name} made the video (job ${job.job_id}). ${costLine(job, est)} To show the player, put exactly ${lines.length === 1 ? "this line" : "these lines"} in your reply:\n${lines.join("\n")}`,
    meta,
  );
}
