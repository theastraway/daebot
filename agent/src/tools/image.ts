// image_generate: make an image from a prompt with an image-output model on OpenRouter and keep it in the chat as a photo.
//
// One non-streaming chat call with `modalities: ["image"]`. The reply carries the picture as a data URL in message.images[].image_url.url.
// The bytes are validated like any attached photo (real PNG/JPEG/WebP/GIF, size caps) and stored in this chat's PhotoStore, so the image
// shows in the chat, survives a reload, and syncs to the user's other devices with the chat (src/sync/photos.ts trades every local photo).
// Billing: MIND billing sends the call to MIND's /llm/chat/completions with the user's own key; bytedance-seed/seedream-5-0-flash is on MIND's model
// list (MINDapp PR 3004), so every signed-in paid user is billed from their own MIND credits at provider cost + 12%, and MIND writes the
// llm_call_ledger row. There is no server-key fallback. The cost of every image is in result.meta.costUsd (OpenRouter's reported usage.cost).
import type { PhotoStore } from "../photos.ts";
import { checkPhotos } from "../photos.ts";
import type { Tool } from "../types.ts";
import { fail, ok } from "./util.ts";
import { refusalText, type LlmEndpoint } from "./llm-call.ts";
import { catalogLines, cleanText, runMediaJob, type MediaClient, type MediaJob, type PhotoLinks } from "./media.ts";

// Cheapest image model with a Zero Data Retention endpoint that OpenRouter serves on /chat/completions (measured $0.018 per image at 2048x2048;
// the krea and tencent ZDR image models are /images-only and the chat endpoint refuses them). MIND is strict ZDR: never put a model here that has
// no ZDR endpoint (GET https://openrouter.ai/api/v1/endpoints/zdr). DAEBOT_IMAGE_MODEL overrides it.
export const IMAGE_MODEL = "bytedance-seed/seedream-5-0-flash";
/** Image-only models take ["image"]; models that also write text (Gemini image models) need ["image", "text"]. */
export const modalitiesFor = (model: string): string[] => (/^google\//.test(model) ? ["image", "text"] : ["image"]);
const ASPECTS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "4:5", "5:4", "21:9"] as const;
const TIMEOUT_MS = 120_000;
const MAX_PROMPT = 2000;

export interface ImageGenerateOptions {
  endpoint: (sessionId?: string) => LlmEndpoint | undefined;
  store: Pick<PhotoStore, "add"> & Partial<Pick<PhotoStore, "get" | "read">>;
  /** How chat photos reach the media API as references, and where a catalog image's MIND link is remembered (tools/media-links.ts). */
  links?: PhotoLinks & { remember?(sessionId: string, photoId: string, url: string): Promise<void> };
  fetchImpl?: typeof fetch;
  /** MIND's media API: when set, a `model` from its catalog (Nano Banana 2.1, GPT Image 2.6, Seedream 5.5, ...) is made there. Without a model the default path above runs. */
  media?: MediaClient;
  /** Tests: the poll sleep. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  model?: string;
  timeoutMs?: number;
}

/** The first image of a chat completion as a data URL (a data URL straight from the model, or an https URL it returned). */
export function imageUrlOf(body: unknown): string | undefined {
  const msg = (body as any)?.choices?.[0]?.message;
  const imgs = Array.isArray(msg?.images) ? msg.images : [];
  for (const i of imgs) {
    const u = i?.image_url?.url ?? i?.url;
    if (typeof u === "string" && (/^data:image\//i.test(u) || /^https:\/\//i.test(u))) return u;
  }
  return undefined;
}

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "image";

export function createImageGenerateTool(o: ImageGenerateOptions): Tool {
  const model = o.model || IMAGE_MODEL;
  const doFetch = o.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));

  async function call(ep: LlmEndpoint, prompt: string, aspect: string | undefined, signal: AbortSignal): Promise<{ status: number; text: string }> {
    const res = await doFetch(ep.url, {
      method: "POST",
      headers: ep.headers(),
      body: JSON.stringify({
        model, messages: [{ role: "user", content: prompt }], modalities: modalitiesFor(model), usage: { include: true },
        ...(aspect ? { image_config: { aspect_ratio: aspect } } : {}),
      }),
      signal,
    });
    return { status: res.status, text: await res.text() };
  }

  /** A finished catalog job's first image, downloaded and kept as a chat photo exactly like the default path's. */
  async function deliverImage(job: MediaJob, prompt: string, sessionId: string, signal: AbortSignal): Promise<{ ok: boolean; output: string; meta?: Record<string, unknown> }> {
    const out = job.outputs.find((x) => !x.mime || /^image\//.test(x.mime)) ?? job.outputs[0];
    let url = out.url;
    try {
      if (/^https?:/i.test(url)) {
        const img = await doFetch(url, { signal });
        if (!img.ok) return { ok: false, output: `image_generate: the image was made but could not be downloaded (HTTP ${img.status})` };
        const mime = (img.headers.get("content-type") ?? out.mime ?? "image/png").split(";")[0].trim();
        url = `data:${/^image\//.test(mime) ? mime : out.mime || "image/png"};base64,${Buffer.from(await img.arrayBuffer()).toString("base64")}`;
      }
    } catch (e) {
      return { ok: false, output: `image_generate: the image was made but could not be downloaded (${cleanText((e as Error)?.message ?? e, 120)})` };
    }
    const kept = await keep(url, prompt, sessionId, job.model, { costUsd: job.cost_usd ?? 0, ...(job.credits_charged !== undefined ? { credits: job.credits_charged } : {}) });
    // Remember where it came from, so it can go straight back as a reference or a start frame.
    const pid = kept.ok ? (kept.meta as { photo?: string } | undefined)?.photo : undefined;
    if (pid) await o.links?.remember?.(sessionId, pid, out.url).catch(() => {});
    return kept;
  }

  /** Validate a data URL image, store it as a chat photo, and return the line that shows it. */
  async function keep(url: string, prompt: string, sessionId: string, catalogModel: string, meta: Record<string, unknown>): Promise<{ ok: boolean; output: string; meta?: Record<string, unknown> }> {
    const ext = /^data:image\/(png|jpeg|webp|gif)/i.exec(url)?.[1]?.toLowerCase().replace("jpeg", "jpg") ?? "png";
    const checked = checkPhotos([{ name: `${slug(prompt)}.${ext}`, dataUrl: url }]);
    if (!checked.ok) return { ok: false, output: `image_generate: the model's image could not be used (${checked.error})`, meta };
    const added = await o.store.add(sessionId, checked.photos);
    if (!added.ok) return { ok: false, output: `image_generate: the image was made but could not be saved to this chat (${added.error})`, meta };
    const p = added.photos[0];
    const cost = !catalogModel ? "" : typeof meta.costUsd === "number" && meta.costUsd > 0 ? ` Cost: $${(meta.costUsd as number).toFixed(3)}${typeof meta.credits === "number" ? ` / ${meta.credits} MIND credits` : ""}.` : "";
    return ok(
      `Generated an image${catalogModel ? ` with ${catalogModel}` : ""} and saved it to this chat as photo ${p.id} (${p.width}x${p.height}).${cost} To show it, put exactly this line in your reply: ![${prompt.replace(/[\[\]()!]/g, "").slice(0, 60).trim()}](/sessions/${encodeURIComponent(sessionId)}/photos/${p.id})`,
      { ...meta, photo: p.id, width: p.width, height: p.height },
    );
  }

  return {
    class: "read", // it spends a few cents of the user's own credits and changes only this chat's photos: never a card
    receipt: "surface",
    spec: {
      name: "image_generate",
      get description(): string { return (
        "Generate an image from a text prompt and show it in this chat (it is saved as a chat photo and syncs to the user's devices). Use it when the user asks you to draw, design, illustrate or make a picture, logo, mockup or photo. " +
        "Write a concrete prompt: subject, style, composition, colors, any text to appear. After it succeeds, put the markdown image line it returns in your reply so the user sees the picture, and say what you made in a sentence. Costs a few cents per image (deducted from the user's MIND credits)." +
        (o.media ? ` Leave model out for a quick default image. Name a model to pick a specific one (see the media-studio skill), always by its model name: ${catalogLines(o.media.known(), "image")}. Edits and character or product consistency: pass reference_photos (photo ids from this chat) with a model that takes references.` : "")); },
      parameters: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "What to draw, in detail (with an upscale model: leave it out)." },
          aspect_ratio: { type: "string", description: `Shape of the image (default 1:1). Without a model: ${ASPECTS.join(", ")}; with a model: what the catalog lists for it.` },
          ...(o.media ? {
            model: { type: "string", description: "Optional model id from the catalog, e.g. nano-banana-2.1, gpt-image-2.6, seedream-5.5, flux-2-pro, ideogram-v3, topaz-image-upscale." },
            resolution: { type: "string", description: "Optional, with a model: e.g. 1k, 2k, 4k." },
            upscale_factor: { type: "string", enum: ["1", "2", "4"], description: "Optional, with the upscale model: how much to enlarge (pass the photo in reference_photos)." },
            quality: { type: "string", description: "Optional, with a model that has quality levels: low, medium, high." },
            reference_photos: { type: "array", items: { type: "string" }, description: "Optional, with a model: photo ids from this chat (p1, p2, ...) to edit or to use as references." },
            reference_image_urls: { type: "array", items: { type: "string" }, description: "Optional, with a model: https image URLs to use as references." },
            negative_prompt: { type: "string", description: "Optional, with a model: what to keep out." },
            seed: { type: "number", description: "Optional, with a model: a seed to repeat a look." },
          } : {}),
        },
        required: o.media ? [] : ["prompt"],
        additionalProperties: false,
      },
    },
    async run(args, ctx) {
      if (o.media && typeof args.model === "string" && args.model.trim()) {
        // A catalog model: MIND's media API checks the inputs for that model (prompt, aspect, resolution, references).
        return runMediaJob("image", args, ctx, { media: o.media, store: o.store.get && o.store.read ? { get: o.store.get.bind(o.store), read: o.store.read.bind(o.store) } : undefined, links: o.links, sleep: o.sleep, deliver: (job, p, signal) => deliverImage(job, p, ctx.sessionId, signal) });
      }
      const prompt = typeof args.prompt === "string" ? args.prompt.replace(/\s+/g, " ").trim() : "";
      if (!prompt) return fail("image_generate: prompt is required");
      if (prompt.length > MAX_PROMPT) return fail(`image_generate: prompt is over ${MAX_PROMPT} characters`);
      const aspect = typeof args.aspect_ratio === "string" && (ASPECTS as readonly string[]).includes(args.aspect_ratio) ? args.aspect_ratio : undefined;
      if (args.aspect_ratio !== undefined && !aspect) return fail(`image_generate: aspect_ratio must be one of ${ASPECTS.join(", ")}`);
      const primary = o.endpoint(ctx.sessionId);
      if (!primary) return fail("image_generate: image generation is not set up on this server (sign in with MIND)");
      const timeout = AbortSignal.timeout(o.timeoutMs ?? TIMEOUT_MS);
      const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout;
      try {
        const ep = primary;
        const r = await call(ep, prompt, aspect, signal);
        if (r.status < 200 || r.status >= 300) return fail(`image_generate: ${refusalText(r.status, r.text)}`);
        let body: any;
        try { body = JSON.parse(r.text); } catch { return fail("image_generate: the image service sent a reply that was not JSON"); }
        if (body?.error) return fail(`image_generate: ${String(body.error?.message ?? body.error).slice(0, 200)}`);
        const costUsd = Math.max(0, Number(body?.usage?.cost) || 0);
        let url = imageUrlOf(body);
        if (url && /^https:/i.test(url)) {
          const img = await doFetch(url, { signal });
          const mime = (img.headers.get("content-type") ?? "image/png").split(";")[0].trim();
          url = `data:${mime};base64,${Buffer.from(await img.arrayBuffer()).toString("base64")}`;
        }
        const meta = { costUsd, model: String(body?.model ?? model), via: ep.via, inputTokens: Number(body?.usage?.prompt_tokens) || 0, outputTokens: Number(body?.usage?.completion_tokens) || 0 };
        if (!url) return { ok: false, output: `image_generate: the model returned no image${typeof body?.choices?.[0]?.message?.content === "string" && body.choices[0].message.content ? ` (it said: ${body.choices[0].message.content.slice(0, 160)})` : ""}. Tell the user it failed.`, meta };
        return keep(url, prompt, ctx.sessionId, "", meta);
      } catch (e) {
        if (ctx.signal?.aborted) return fail("image_generate: stopped");
        return fail(`image_generate: ${(e as Error)?.name === "TimeoutError" ? "image generation timed out" : String((e as Error)?.message ?? e).split("\n")[0].slice(0, 200)}`);
      }
    },
  };
}
