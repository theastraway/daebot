// Media studio: image and video generation through MIND's media API (MINDapp PR 3134), with the signed-in user's own MIND key.
//
//   GET  {MIND}/media/models         -> { models: [{ id, name, maker, kind, modes, best_for, inputs, price: { unit, from_usd, from_credits, billing, note? } }] }
//   POST {MIND}/media/generate       -> 202 { job_id: "mj_<hex>", status: "queued", model, kind, estimate_usd, estimate_credits }
//                                       errors { error, message }: 400 invalid_request, 402 model_not_in_plan | insufficient_credits | payg_required
//                                       (+ checkout_url), 429 rate_limited, 502/503 generation_unavailable, 503 media_disabled
//   GET  {MIND}/media/jobs/{job_id}  -> { job_id, status, model, kind, outputs: [{ url, mime }], cost_usd, credits_charged, estimate_usd, ..., error? }
//   outputs[].url is a signed MIND URL (valid 30 days) that needs no auth header.
//
// {MIND} is cfg.mindBaseUrl (it already ends in /developer/v1), the same base and key the chat proxy uses. Billing is MIND's: the user's credits.
// White label: Daebot names models only (Veo 3.1, Seedance 2.5, ...). Every server text shown to the user passes cleanText() (no URLs, no hosting
// vendor names) and output URLs are never shown (the chat plays videos through its own route). Unknown response fields are ignored.
import type { Tool, ToolContext } from "../types.ts";
import type { PhotoStore } from "../photos.ts";
import { fail, ok } from "./util.ts";
import { FALLBACK_MODELS } from "./media-catalog.ts";

export { FALLBACK_MODELS };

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
  best_for: string[];
  inputs: Record<string, any>;
  price: { unit: string; from_usd: number; from_credits?: number; note?: string };
}

export interface MediaJob {
  job_id: string;
  status: "queued" | "running" | "succeeded" | "failed";
  model: string;
  kind?: MediaKind;
  outputs: { url: string; mime: string; expires_at?: string }[];
  cost_usd?: number;
  credits_charged?: number;
  estimate_usd?: number;
  estimate_credits?: number;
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

// ---------------------------------------------------------------- parsing (tolerant)

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => cleanText(x, 80)).filter(Boolean) : []);

/** One model of the server's list, or undefined when it is unusable. Accepts from_usd (MIND) and usd_from (older drafts). */
export function parseModel(raw: unknown): MediaModel | undefined {
  const m = raw as Record<string, any>;
  const id = typeof m?.id === "string" ? m.id.trim().toLowerCase() : "";
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id)) return undefined;
  const kind: MediaKind | undefined = m.kind === "image" || m.kind === "video" ? m.kind : undefined;
  if (!kind) return undefined;
  const p = (m.price ?? {}) as Record<string, unknown>;
  const fromUsd = num(p.from_usd) ?? num(p.usd_from) ?? 0;
  const fromCredits = num(p.from_credits) ?? num(p.credits_from);
  return {
    id, kind,
    name: cleanText(m.name, 60) || id,
    maker: cleanText(m.maker, 60),
    modes: strs(m.modes),
    best_for: strs(m.best_for),
    inputs: m.inputs && typeof m.inputs === "object" && !Array.isArray(m.inputs) ? m.inputs : {},
    price: { unit: cleanText(p.unit, 20) || (kind === "video" ? "second" : "image"), from_usd: Math.max(0, fromUsd), ...(fromCredits !== undefined ? { from_credits: fromCredits } : {}), ...(p.note ? { note: cleanText(p.note, 160) } : {}) },
  };
}

export function parseJob(raw: unknown): MediaJob | undefined {
  const j = raw as Record<string, any>;
  const id = typeof j?.job_id === "string" ? j.job_id : typeof j?.id === "string" ? j.id : "";
  if (!id) return undefined;
  const st = String(j.status ?? "").toLowerCase();
  const status: MediaJob["status"] = st === "succeeded" || st === "success" || st === "completed" ? "succeeded" : st === "failed" || st === "error" || st === "canceled" || st === "cancelled" ? "failed" : st === "running" || st === "processing" || st === "in_progress" ? "running" : "queued";
  const outputs = (Array.isArray(j.outputs) ? j.outputs : []).map((o: any) => ({ url: typeof o?.url === "string" ? o.url : "", mime: typeof o?.mime === "string" ? o.mime.split(";")[0].trim().toLowerCase() : "", ...(typeof o?.expires_at === "string" ? { expires_at: o.expires_at } : {}) })).filter((o: { url: string }) => /^https?:\/\//i.test(o.url));
  const n = (k: string) => (num(j[k]) !== undefined ? { [k]: num(j[k]) } : {});
  return {
    job_id: id, status, outputs,
    model: typeof j.model === "string" ? j.model : "",
    ...(j.kind === "image" || j.kind === "video" ? { kind: j.kind } : {}),
    ...n("cost_usd"), ...n("credits_charged"), ...n("estimate_usd"), ...n("estimate_credits"),
    ...(j.error ? { error: cleanText(typeof j.error === "object" ? j.error.message ?? JSON.stringify(j.error) : j.message && typeof j.error === "string" && /^[a-z_]+$/.test(j.error) ? j.message : j.error) } : {}),
  } as MediaJob;
}

/** MIND's words for a refusal. A checkout link is kept only when it is on MIND's own site. */
export function refusal(status: number, j: any, text: string, mindOrigin?: string): string {
  const code = typeof j?.error === "string" ? j.error : typeof j?.error?.code === "string" ? j.error.code : "";
  const msg = cleanText(typeof j?.message === "string" ? j.message : typeof j?.error?.message === "string" ? j.error.message : typeof j?.detail === "string" ? j.detail : "");
  const checkout = typeof j?.checkout_url === "string" && isMindUrl(j.checkout_url, mindOrigin) ? ` Upgrade here: ${j.checkout_url}` : "";
  if (status === 402) {
    if (code === "model_not_in_plan") return (msg || "this model needs a paid MIND plan") + checkout;
    if (code === "payg_required") return (msg || "pay-as-you-go needs to be switched on in MIND for this") + checkout;
    return (msg || "your MIND credits do not cover this job. Top up at m-i-n-d.ai and try again") + checkout;
  }
  if (status === 429) return msg || "too many media jobs at once. Wait a minute and try again";
  if (status === 410 || code === "file_expired") return "This file has expired.";
  if (code === "input_upload_failed") return msg || "MIND could not take in the attached file. Try again, or use a smaller photo";
  if (code === "media_disabled") return "media generation is switched off on MIND right now";
  if (status === 502 || status === 503) return msg || "the model is not available right now. Try again in a few minutes or pick another model";
  if (status === 401 || status === 403) return "MIND did not accept this account for media generation (sign in again)";
  if (status === 404) return msg || "MIND does not know that model or job";
  if (/<html|<!doctype/i.test(text)) return `the studio could not be reached (HTTP ${status})`;
  return msg || `HTTP ${status}`;
}

function isMindUrl(u: string, mindOrigin?: string): boolean {
  try {
    const h = new URL(u);
    if (h.protocol !== "https:") return false;
    if (mindOrigin && h.origin === new URL(mindOrigin).origin) return true;
    return /(^|\.)m-i-n-d\.ai$/i.test(h.hostname) || /^mindapp\.onrender\.com$/i.test(h.hostname);
  } catch { return false; }
}

// ---------------------------------------------------------------- inputs of a model

export interface Range { min: number; max: number }
const range = (v: any): Range | undefined => (v && typeof v === "object" && num(v.max) !== undefined ? { min: num(v.min) ?? 0, max: num(v.max)! } : undefined);
export const inputsOf = (m: MediaModel) => {
  const i = m.inputs ?? {};
  const d = i.durations;
  return {
    // MIND lists `prompt` only for models that take one (an upscaler has none).
    promptTaken: !!i.prompt,
    promptRequired: !!i.prompt && i.prompt.required !== false,
    promptMax: num(i.prompt?.max_length),
    images: range(i.image_urls) ?? (num(i.max_reference_images) !== undefined ? { min: 0, max: num(i.max_reference_images)! } : undefined),
    videos: range(i.video_urls),
    audios: range(i.audio_urls),
    aspects: strs(i.aspect_ratios),
    resolutions: strs(i.resolutions),
    durationValues: Array.isArray(d?.values) ? d.values.map(Number).filter((x: number) => x > 0) : Array.isArray(d) ? d.map(Number).filter((x: number) => x > 0) : [],
    durationRange: d && !Array.isArray(d) && num(d.max) !== undefined ? { min: num(d.min) ?? 1, max: num(d.max)! } : undefined,
    defaultDuration: num(i.default_duration),
    audioToggle: i.audio === true,
    nativeAudio: i.native_audio === true,
    qualities: strs(i.qualities),
    negativePrompt: i.negative_prompt === true,
    seed: i.seed === true,
    imageModes: strs(i.image_modes),
    upscaleFactors: strs(i.upscale_factors),
  };
};

export function defaultDuration(m: MediaModel): number {
  const i = inputsOf(m);
  if (i.defaultDuration) return i.defaultDuration;
  if (i.durationValues.length) return i.durationValues.includes(8) ? 8 : i.durationValues.includes(5) ? 5 : Math.min(...i.durationValues);
  if (i.durationRange) return Math.max(i.durationRange.min, Math.min(5, i.durationRange.max));
  return 5;
}

/** A rough USD estimate before submitting, from the catalog's "from" price (the cheapest setting, so a floor). */
export function estimateUsd(m: MediaModel, durationS?: number): number | undefined {
  const p = m.price.from_usd;
  if (!p) return undefined;
  return /sec/i.test(m.price.unit) ? p * (durationS && durationS > 0 ? durationS : defaultDuration(m)) : p;
}

export const usd = (n: number): string => (n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);

export function catalogLines(models: MediaModel[], kind: MediaKind): string {
  return models.filter((m) => m.kind === kind).map((m) => `${m.id} (${m.name}${m.best_for.length ? `: ${m.best_for.slice(0, 2).join(", ")}` : ""}; from ${usd(m.price.from_usd)}/${m.price.unit})`).join("; ");
}

// ---------------------------------------------------------------- the client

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
  fetch(...a: Parameters<typeof fetch>): Promise<Response> { return this.doFetch(...a); }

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
    return { ok: false, status: res.status, message: refusal(res.status, j, text, ep.base) };
  }

  async job(ep: MediaEndpoint, jobId: string, signal?: AbortSignal): Promise<MediaJob | { error: string; status: number }> {
    const res = await this.doFetch(`${ep.base}/media/jobs/${encodeURIComponent(jobId)}`, { headers: ep.headers(), ...(signal ? { signal } : {}) });
    const text = await res.text();
    let j: any;
    try { j = JSON.parse(text); } catch { j = undefined; }
    if (!res.ok) return { status: res.status, error: refusal(res.status, j, text, ep.base) };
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
        // A blip (network, 429, 5xx) is retried a few times; any other refusal ends the wait.
        if (r.status >= 400 && r.status < 500 && r.status !== 429) return { error: r.error, polls };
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

  /** A finished job's output, read with this runtime's key (so only the owner's jobs resolve). The URL is a signed MIND link: no auth header. */
  async output(jobId: string, index = 0): Promise<{ url: string; mime: string; headers: Record<string, string>; expired?: boolean } | undefined> {
    const ep = this.endpoint();
    if (!ep || !isJobId(jobId)) return undefined;
    const r = await this.job(ep, jobId, AbortSignal.timeout(10_000)).catch(() => undefined);
    if (!r || !("job_id" in r) || r.status !== "succeeded") return undefined;
    const o = r.outputs[index];
    if (!o) return undefined;
    const exp = o.expires_at ? Date.parse(o.expires_at) : NaN;
    return { url: o.url, mime: o.mime || (r.kind === "image" ? "image/png" : "video/mp4"), headers: {}, ...(Number.isFinite(exp) && exp <= this.now() ? { expired: true } : {}) };
  }
}

export const isJobId = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(s);
const normId = (s: string): string => s.toLowerCase().trim().replace(/\s+/g, "-").replace(/[()]/g, "");

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((res) => {
    if (signal?.aborted) return res();
    const t = setTimeout(done, ms);
    function done(): void { clearTimeout(t); signal?.removeEventListener("abort", done); res(); }
    signal?.addEventListener("abort", done, { once: true });
  });
}

// ---------------------------------------------------------------- chat media as inputs

/**
 * How a chat photo reaches the studio (MINDapp PR 3135: image_urls also take data: URLs, uploaded by MIND, 20 MB decoded cap):
 *  1. the signed MIND link it came from, when a catalog model made it in this chat (no re-upload), else
 *  2. the photo itself as a data: URL. Works on every surface, desktop included.
 */
export interface PhotoLinks {
  /** The MIND output URL an image of this chat was made from (recorded when it was stored). */
  sourceOf?(sessionId: string, photoId: string): string | undefined;
}

export type ChatPhotos = Pick<PhotoStore, "get" | "read">;

export async function photoUrls(o: { store?: ChatPhotos; links?: PhotoLinks }, sessionId: string, photoIds: unknown, urls: unknown): Promise<{ ok: true; urls: string[] } | { ok: false; error: string }> {
  const out: string[] = [];
  for (const raw of Array.isArray(photoIds) ? photoIds : typeof photoIds === "string" && photoIds ? [photoIds] : []) {
    if (typeof raw !== "string") return { ok: false, error: "photo ids must be strings like p1" };
    const id = raw.trim();
    const meta = o.store?.get(sessionId, id);
    if (!meta || meta.kind === "document") return { ok: false, error: `there is no photo ${id} in this chat` };
    const linked = o.links?.sourceOf?.(sessionId, id);
    if (linked) { out.push(linked); continue; }
    const hit = await o.store!.read(sessionId, id);
    if (!hit) return { ok: false, error: `photo ${id} is no longer stored in this chat` };
    out.push(`data:${hit.meta.mime};base64,${hit.data.toString("base64")}`);
  }
  for (const u of Array.isArray(urls) ? urls : typeof urls === "string" && urls ? [urls] : []) {
    if (typeof u !== "string" || !/^https:\/\/\S+$/i.test(u)) return { ok: false, error: "media URLs must be https links" };
    out.push(u);
  }
  return { ok: true, urls: out };
}

/** Earlier clips of this chat (job ids from video_generate) as their signed MIND links, plus any https URLs given. */
async function videoUrls(media: MediaClient, jobs: unknown, urls: unknown): Promise<{ ok: true; urls: string[] } | { ok: false; error: string }> {
  const out: string[] = [];
  for (const j of Array.isArray(jobs) ? jobs : typeof jobs === "string" && jobs ? [jobs] : []) {
    if (!isJobId(j)) return { ok: false, error: "a source video is the job id video_generate returned" };
    const o = await media.output(j);
    if (!o) return { ok: false, error: `video ${cleanText(j, 60)} is not a finished clip of this account` };
    if (o.expired) return { ok: false, error: `video ${cleanText(j, 60)} has expired (clips are kept 30 days)` };
    out.push(o.url);
  }
  for (const u of Array.isArray(urls) ? urls : typeof urls === "string" && urls ? [urls] : []) {
    if (typeof u !== "string" || !/^https:\/\/\S+$/i.test(u)) return { ok: false, error: "media URLs must be https links" };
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
const MAX_PROMPT = 20_000;
/** Over this estimate, the tool asks first: the call must come back with confirmed: true after the user said yes. */
export const CONFIRM_OVER_USD = 1;

export interface VideoGenerateOptions {
  media: MediaClient;
  /** The chat's photo store: a start frame or reference may be a photo from this chat. */
  store?: ChatPhotos;
  links?: PhotoLinks;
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
        "Make a short video clip from a prompt (and optionally a start image, first and last frames, reference images, a source clip or an audio track) and show it in this chat. " +
        "Use it when the user asks for a video, clip, animation, ad, b-roll, a talking avatar, to animate a photo, or to upscale or edit a clip. " +
        "Pick the model by job (see the media-studio skill): " + catalogLines(o.media.known(), "video") + ". " +
        `Video costs real money: the tool states the estimate, and it refuses a job estimated over $${CONFIRM_OVER_USD} until you have asked the user and call again with confirmed: true. ` +
        "Takes 1 to 10 minutes. After it succeeds, put the line it returns in your reply so the user sees the player, and say which model made it and what it cost. Always name models by their model name."); },
      parameters: {
        type: "object",
        properties: {
          model: { type: "string", description: "Model id from the catalog, e.g. veo-3.1, veo-3.1-fast, seedance-2.5, kling-3.0, wan-3.0, minimax-h3." },
          prompt: { type: "string", description: "Shot, subject, action, camera, lighting, style, and audio or dialogue (in quotes) when the model makes sound. Optional only for models that do not take one (upscale)." },
          start_photo: { type: "string", description: "A photo id from this chat (p1, p2, ...) to use as the first frame." },
          end_photo: { type: "string", description: "A photo id from this chat to use as the last frame (models with first and last frame control)." },
          start_image_url: { type: "string", description: "An https image URL to use as the first frame." },
          reference_photos: { type: "array", items: { type: "string" }, description: "Photo ids from this chat to use as references (character, product, style)." },
          reference_image_urls: { type: "array", items: { type: "string" }, description: "https image URLs to use as references." },
          source_videos: { type: "array", items: { type: "string" }, description: "Job ids of earlier clips from video_generate (to upscale, edit or reference)." },
          video_urls: { type: "array", items: { type: "string" }, description: "https video URLs (to upscale, edit or reference)." },
          audio_urls: { type: "array", items: { type: "string" }, description: "https audio URLs (a voice track for a talking avatar, or an audio reference)." },
          duration: { type: "number", description: "Seconds, a whole number the model allows (default the model's usual length)." },
          aspect_ratio: { type: "string", description: "Frame shape, e.g. 16:9, 9:16 (phone and social), 1:1." },
          resolution: { type: "string", description: "e.g. 480p, 720p, 1080p, 4k (default the model's standard)." },
          audio: { type: "boolean", description: "Sound on or off, for models with an audio switch." },
          quality: { type: "string", description: "Quality level, for models that have them." },
          upscale_factor: { type: "string", enum: ["1", "2", "4"], description: "For the upscale model only." },
          negative_prompt: { type: "string", description: "What to keep out (models that take it)." },
          seed: { type: "number", description: "A seed to repeat a look (models that take it)." },
          confirmed: { type: "boolean", description: "Set true only after the user agreed to the stated estimate." },
        },
        required: ["model"],
        additionalProperties: false,
      },
    },
    async run(args, ctx) {
      return runMediaJob("video", args, ctx, o);
    },
  };
}

type Out = { ok: boolean; output: string; meta?: Record<string, unknown> };

/** Shared body of video_generate and image_generate's catalog path. Images land in the photo store; videos in the chat's media route. */
export async function runMediaJob(
  kind: MediaKind,
  args: Record<string, unknown>,
  ctx: ToolContext,
  o: { media: MediaClient; store?: ChatPhotos; links?: PhotoLinks; deadlineMs?: number; sleep?: (ms: number, signal?: AbortSignal) => Promise<void>; deliver?: (job: MediaJob, prompt: string, signal: AbortSignal) => Promise<Out> },
): Promise<Out> {
  const tool = kind === "video" ? "video_generate" : "image_generate";
  const prompt = typeof args.prompt === "string" ? args.prompt.replace(/[ \t]+/g, " ").trim() : "";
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
  const inp = inputsOf(model);
  if (!prompt && inp.promptRequired) return fail(`${tool}: prompt is required for ${model.name}`);
  if (inp.promptMax && prompt.length > inp.promptMax) return fail(`${tool}: ${model.name} takes a prompt of at most ${inp.promptMax} characters`);

  let duration: number | undefined;
  if (args.duration !== undefined) {
    const d = num(args.duration);
    if (d === undefined || d <= 0) return fail(`${tool}: duration must be a whole number of seconds`);
    duration = Math.round(d);
  }

  // Images: a start (and end) frame, or references. MIND's image_mode says which ("frames" or "reference").
  const start = await photoUrls(o, ctx.sessionId, args.start_photo, args.start_image_url);
  if (!start.ok) return fail(`${tool}: ${start.error}`);
  const end = await photoUrls(o, ctx.sessionId, args.end_photo, args.end_image_url);
  if (!end.ok) return fail(`${tool}: ${end.error}`);
  const refs = await photoUrls(o, ctx.sessionId, args.reference_photos, args.reference_image_urls);
  if (!refs.ok) return fail(`${tool}: ${refs.error}`);
  if (start.urls.length > 1 || end.urls.length > 1) return fail(`${tool}: give one start image and at most one end image`);
  if ((start.urls.length || end.urls.length) && refs.urls.length) return fail(`${tool}: use either start/end frames or reference images in one job, not both`);
  if (end.urls.length && !start.urls.length) return fail(`${tool}: an end frame needs a start frame`);
  const frames = [...start.urls, ...end.urls];
  const imageUrls = frames.length ? frames : refs.urls;
  let imageMode: string | undefined;
  if (imageUrls.length && inp.imageModes.length) {
    imageMode = frames.length ? "frames" : "reference";
    if (!inp.imageModes.includes(imageMode)) {
      return fail(`${tool}: ${model.name} takes images only as ${inp.imageModes.join(" or ")}${inp.imageModes.includes("frames") ? " (use start_photo / end_photo)" : " (use reference_photos)"}`);
    }
  }
  if (imageUrls.length && !inp.images) return fail(`${tool}: ${model.name} does not take images`);
  if (inp.images && imageUrls.length > inp.images.max) return fail(`${tool}: ${model.name} takes at most ${inp.images.max} images`);
  if (inp.images && imageUrls.length < inp.images.min) return fail(`${tool}: ${model.name} needs ${inp.images.min} image${inp.images.min === 1 ? "" : "s"} (a start_photo or reference_photos)`);

  const vids = await videoUrls(o.media, args.source_videos, args.video_urls);
  if (!vids.ok) return fail(`${tool}: ${vids.error}`);
  if (vids.urls.length && !inp.videos) return fail(`${tool}: ${model.name} does not take videos`);
  if (inp.videos && vids.urls.length < inp.videos.min) return fail(`${tool}: ${model.name} needs ${inp.videos.min} source video${inp.videos.min === 1 ? "" : "s"} (source_videos or video_urls)`);
  const auds = Array.isArray(args.audio_urls) ? args.audio_urls : typeof args.audio_urls === "string" ? [args.audio_urls] : [];
  if (auds.some((u) => typeof u !== "string" || !/^https:\/\/\S+$/i.test(u))) return fail(`${tool}: audio_urls must be https links`);
  if (auds.length && !inp.audios) return fail(`${tool}: ${model.name} does not take audio`);
  if (inp.audios && auds.length < inp.audios.min) return fail(`${tool}: ${model.name} needs an audio track (audio_urls)`);

  const estDuration = duration ?? defaultDuration(model);
  const estimate = estimateUsd(model, estDuration);
  if (kind === "video" && estimate !== undefined && estimate > CONFIRM_OVER_USD && args.confirmed !== true) {
    const cheaper = o.media.known().filter((m) => m.kind === "video" && m.id !== model.id && (estimateUsd(m, estDuration) ?? 99) <= CONFIRM_OVER_USD && m.modes.some((x) => model.modes.includes(x))).slice(0, 3).map((m) => `${m.name} (about ${usd(estimateUsd(m, estDuration)!)})`);
    return {
      ok: false,
      output: `${tool}: not started. ${model.name} for ${estDuration}s is estimated at about ${usd(estimate)} or more, over the $${CONFIRM_OVER_USD} line. Ask the user whether to spend that${cheaper.length ? ` (cheaper options: ${cheaper.join(", ")})` : ""}, then call again with confirmed: true if they agree.`,
      meta: { contract: { status: "needs_confirmation" }, model: model.id, estimateUsd: estimate },
    };
  }

  // Only the fields MIND takes for this model: anything a model does not take is left out (MIND answers an unknown field with a 400).
  const body: Record<string, unknown> = { model: model.id };
  const dropped: string[] = [];
  if (prompt) { if (inp.promptTaken) body.prompt = prompt; else dropped.push("a prompt"); }
  if (imageUrls.length) body.image_urls = imageUrls;
  if (imageMode) body.image_mode = imageMode;
  if (vids.urls.length) body.video_urls = vids.urls;
  if (auds.length) body.audio_urls = auds;
  const pick = (k: string, v: unknown, allowed: string[]) => {
    if (typeof v !== "string" || !v.trim()) return;
    if (allowed.length) body[k] = v.trim(); else dropped.push(k);
  };
  pick("aspect_ratio", args.aspect_ratio, inp.aspects);
  pick("resolution", args.resolution, inp.resolutions);
  pick("quality", args.quality, inp.qualities);
  pick("upscale_factor", args.upscale_factor === undefined ? undefined : String(args.upscale_factor), inp.upscaleFactors);
  if (duration !== undefined) { if (inp.durationValues.length || inp.durationRange) body.duration = duration; else dropped.push("duration"); }
  if (typeof args.audio === "boolean") { if (inp.audioToggle) body.audio = args.audio; else dropped.push("audio"); }
  if (typeof args.negative_prompt === "string" && args.negative_prompt.trim()) { if (inp.negativePrompt) body.negative_prompt = args.negative_prompt.trim().slice(0, 5000); else dropped.push("negative_prompt"); }
  const seed = num(args.seed);
  if (seed !== undefined) { if (inp.seed) body.seed = Math.trunc(seed); else dropped.push("seed"); }

  let sub: Awaited<ReturnType<MediaClient["submit"]>>;
  try { sub = await o.media.submit(ep, body, ctx.signal); }
  catch (e) {
    if (ctx.signal?.aborted) return fail(`${tool}: stopped before the job was sent`);
    return fail(`${tool}: could not reach MIND (${cleanText((e as Error)?.message ?? e, 120)})`, { retry: "safe" });
  }
  if (!sub.ok) {
    const m = `${tool}: ${sub.message}`;
    if (sub.status === 402) return fail(m, { retry: "pointless", next: "tell the user exactly this message; offer a cheaper model or a shorter clip" });
    if (sub.status === 400) return fail(m, { retry: "safe", next: "fix the inputs as the message says and call again" });
    if (sub.status === 429) return fail(m, { retry: "safe", next: "wait a minute before trying again" });
    return fail(m);
  }
  const est = sub.estimate_usd ?? estimate;
  const waited = await o.media.wait(ep, sub.job_id, { signal: ctx.signal, deadlineMs: o.deadlineMs ?? (kind === "video" ? VIDEO_DEADLINE_MS : 3 * 60_000), sleep: o.sleep });
  const baseMeta = { model: model.id, modelName: model.name, job: sub.job_id, ...(est !== undefined ? { estimateUsd: est } : {}), ...(sub.estimate_credits !== undefined ? { estimateCredits: sub.estimate_credits } : {}), polls: waited.polls, ...(dropped.length ? { ignored: dropped } : {}) };
  const estLine = est !== undefined ? ` (estimate ${usd(est)}${sub.estimate_credits !== undefined ? `, ${sub.estimate_credits} credits` : ""})` : "";
  const note = dropped.length ? ` ${model.name} does not take ${dropped.join(", ")}, so ${dropped.length === 1 ? "it was" : "they were"} left out.` : "";
  if (waited.stopped) return { ok: false, output: `${tool}: stopped waiting for ${model.name} job ${sub.job_id}${estLine}. The job may still finish on MIND and be charged.`, meta: baseMeta };
  if (waited.timedOut) return { ok: false, output: `${tool}: ${model.name} is still working on job ${sub.job_id} after ${Math.round((o.deadlineMs ?? VIDEO_DEADLINE_MS) / 60_000)} minutes${estLine}. Tell the user it is still rendering.`, meta: baseMeta };
  if (waited.error || !waited.job) return { ok: false, output: `${tool}: lost track of job ${sub.job_id}: ${waited.error ?? "no status"}`, meta: baseMeta };
  const job = waited.job;
  const meta = { ...baseMeta, ...(job.cost_usd !== undefined ? { costUsd: job.cost_usd } : {}), ...(job.credits_charged !== undefined ? { credits: job.credits_charged } : {}) };
  if (job.status === "failed") return { ok: false, output: `${tool}: ${model.name} could not make it${job.error ? `: ${job.error}` : ""}. Failed jobs are not charged.`, meta };
  if (!job.outputs.length) return { ok: false, output: `${tool}: ${model.name} finished but returned nothing. ${costLine(job)}`.trim(), meta };
  const timeout = AbortSignal.timeout(120_000);
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout;
  if (o.deliver) {
    const d = await o.deliver({ ...job, model: model.name }, prompt || model.name, signal);
    return { ...d, output: d.output + note, meta: { ...meta, ...(d.meta ?? {}) } };
  }
  // Video: the clip stays on MIND; this chat plays it through its own route (gateway: GET /sessions/:id/videos/:job), so no outside URL is shown.
  const alt = (prompt || `${model.name} video`).replace(/[\[\]()!\n]/g, " ").replace(/\s+/g, " ").slice(0, 60).trim();
  const lines = job.outputs.map((_, i) => `![${alt}](/sessions/${encodeURIComponent(ctx.sessionId)}/videos/${encodeURIComponent(job.job_id)}${i ? `/${i}` : ""})`);
  return ok(
    `${model.name} made the video (job ${job.job_id}; pass it as source_videos to upscale or edit it). ${costLine(job, est)}${note} To show the player, put exactly ${lines.length === 1 ? "this line" : "these lines"} in your reply:\n${lines.join("\n")}`,
    meta,
  );
}
