// OpenRouter chat-completions streaming provider (SSE). Retries once on 429/5xx with backoff,
// then falls through cfg.models.fallback. fetch is injectable so tests never touch the network.
import { ThinkFilter } from "./think-filter.ts";
import type { Config, Effort, Message, Provider, StreamEvent, ToolCall, ToolSpec, Usage } from "../types.ts";
import { abortError, readSse } from "./sse.ts";
import { acceptsImages, carriesImages, stripImages } from "./vision.ts";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
export const REFERER = "https://daebot.live";
export const TITLE = "Daebot";

export interface ProviderOptions {
  backoffMs?: number;   // base delay before the single retry (default 800ms); tests pass 0
  url?: string;
  name?: string;        // Provider.name (default "openrouter")
  /** Request headers per call (default: OpenRouter bearer key + attribution). The MIND-billed provider sends X-API-Key here. */
  headers?: (bot?: string) => Record<string, string>;
  /** Sees every response (ok or not) before it is read, e.g. for billing headers. */
  onResponse?: (res: Response) => void;
  /** Maps a non-ok response to a typed error. Return undefined to keep the generic ProviderHttpError. */
  errorFor?: (status: number, body: string, model: string) => ProviderHttpError | undefined;
  /** Vision-capable chat models (must support tools) used when a request carries images and the selected model cannot see them. Default: cfg.models.default, then cfg.vision.model. */
  imageModels?: string[];
}

export class ProviderHttpError extends Error {
  status: number;
  /** A fatal error ends the whole stream: falling through to the next model cannot help (bad key, billing refusal). */
  fatal = false;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ProviderHttpError";
    this.status = status;
  }
}

/** An HTML body means a web edge (CDN or proxy challenge page) answered instead of the API: say that, never dump the markup. */
export function httpErrorMessage(provider: string | undefined, model: string, status: number, body: string, contentType?: string | null): string {
  if (/html/i.test(contentType ?? "") || /^\s*(<!doctype\s+html|<html[\s>])/i.test(body)) {
    return `${provider === "mind" ? "MIND" : "The model service"} could not be reached (HTTP ${status} from the web edge)`;
  }
  return `${model}: HTTP ${status} ${body.slice(0, 300)}`;
}

const retryable = (status: number) => status === 429 || status >= 500;

/**
 * True for models that only cache when the request asks (Anthropic Claude, also on Bedrock and Vertex behind OpenRouter).
 * Daebot's turns resend a 30k-125k token prompt every tool round; without the marker each round paid full input price
 * (Dec 11 2026: 0% cache hits on Claude vs 80-90% on DeepSeek, which caches implicitly).
 */
export const wantsCacheControl = (model: string): boolean => /^~?anthropic\/claude/i.test(model);

// Only the newest image-bearing tool results are sent as images: older screenshots are stale and cost tokens every call.
export const MAX_IMAGE_MESSAGES = 2;

export function toWireMessages(messages: Message[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let seenNonSystem = false;
  const withImages = messages.filter((m) => m.role === "tool" && m.images?.length);
  const sendImages = new Set(withImages.slice(-MAX_IMAGE_MESSAGES));
  // Tool messages must stay contiguous after their assistant turn, so images are held until the tool run ends.
  let pendingImages: Record<string, unknown>[] = [];
  const flushImages = () => { if (pendingImages.length) { out.push(...pendingImages); pendingImages = []; } };
  for (const m of messages) {
    if (m.role !== "tool") flushImages();
    if (m.role === "system") {
      // Mid-conversation system nudges are folded into a user turn: not every model behind
      // OpenRouter accepts system messages after the first assistant/user message.
      if (seenNonSystem) out.push({ role: "user", content: `[system] ${m.content}` });
      else out.push({ role: "system", content: m.content });
      continue;
    }
    seenNonSystem = true;
    if (m.role === "assistant") {
      const wire: Record<string, unknown> = { role: "assistant", content: m.content || (m.toolCalls?.length ? null : "") };
      if (m.toolCalls?.length) {
        wire.tool_calls = m.toolCalls.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
        }));
      }
      out.push(wire);
    } else if (m.role === "tool") {
      out.push({ role: "tool", tool_call_id: m.toolCallId, content: m.content });
      // Most providers only accept images in user content, so the screenshot follows the tool results as a user turn.
      if (m.images?.length && sendImages.has(m)) {
        pendingImages.push({ role: "user", content: [
          { type: "text", text: `[screenshot from ${m.name ?? "tool"} ${m.toolCallId ?? ""}]`.replace(/\s+]/, "]") },
          ...m.images.map((url) => ({ type: "image_url", image_url: { url } })),
        ] });
      }
    } else if (m.images?.length) {
      // A user turn that carries images (the one-off view_photo vision call): text first, then each image.
      out.push({ role: "user", content: [{ type: "text", text: m.content }, ...m.images.map((url) => ({ type: "image_url", image_url: { url } }))] });
    } else {
      out.push({ role: "user", content: m.content });
    }
  }
  flushImages();
  return out;
}

function toWireTools(tools: ToolSpec[]): Record<string, unknown>[] {
  return tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
}

interface PartialCall { id: string; name: string; args: string }

function parseArgs(raw: string): Record<string, unknown> {
  if (raw.trim() === "") return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : { _invalidJson: raw };
  } catch {
    return { _invalidJson: raw };
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(abortError()); }, { once: true });
  });

export function createOpenRouterProvider(cfg: Config, fetchImpl: typeof fetch = fetch, opts: ProviderOptions = {}): Provider {
  const backoffMs = opts.backoffMs ?? 800;
  const url = opts.url ?? OPENROUTER_URL;
  const cacheMarker = (opts.name ?? "openrouter") === "openrouter" || opts.name === "mind";

  async function open(model: string, req: { messages: Message[]; tools: ToolSpec[]; signal?: AbortSignal; bot?: string; effort?: Effort; noReasoning?: boolean; background?: boolean; mustCallTool?: boolean; maxTokens?: number }): Promise<Response> {
    const body: Record<string, unknown> = {
      model,
      // Never put an image in front of a text-only model: OpenRouter answers 404 "No endpoints found that support image input".
      messages: toWireMessages(acceptsImages(model) ? req.messages : stripImages(req.messages)),
      stream: true,
      usage: { include: true },
    };
    // Chat is live: of the endpoints allowed (ZDR keeps its own provider keys beside this one), take the fastest to first token.
    // Live on the sandbox Dec 9 2026 the first model round waited 3-20 s before its first token on a 30k-token prompt.
    // Background work (autopilot: nobody is watching the tokens arrive) sends no sort, so the router's own price order applies.
    // Through MIND's proxy that means its provider policy (DeepSeek v4 flash -> Cohere/DeepInfra, cache reads 2-3x cheaper than
    // the fastest endpoint, Relace). The proxy only applies that policy when the caller sent no `provider` object at all.
    // Dec 13 2026: the latency sort kept 88% of autopilot calls on Relace ($15 of the key's $21 day). ZDR still adds its keys.
    if (!req.background) body.provider = { sort: "latency" };
    // Claude needs an explicit cache marker (DeepSeek, OpenAI and Gemini cache on their own). One top-level marker is
    // OpenRouter's automatic caching: the breakpoint sits on the last block and moves forward, so every later round of a
    // turn reads the whole earlier prompt at 0.1x input price instead of paying for it again (Bedrock included).
    // OpenRouter and MIND's proxy (which forwards to OpenRouter) only: a local server would not know the field.
    if (cacheMarker && wantsCacheControl(model)) body.cache_control = { type: "ephemeral" };
    if (req.tools.length) { body.tools = toWireTools(req.tools); body.tool_choice = req.mustCallTool ? "required" : "auto"; }
    // The router's reasoning effort (OpenRouter's unified `reasoning` parameter; a model without reasoning ignores it).
    if (req.noReasoning) body.reasoning = { enabled: false };
    else if (req.effort) body.reasoning = { effort: req.effort };
    // An answer limit on latency-bound calls (the speech writer): OpenRouter starts the first token sooner when one is set.
    if (req.maxTokens && req.maxTokens > 0) body.max_tokens = Math.floor(req.maxTokens);
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (req.signal?.aborted) throw abortError();
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: opts.headers ? opts.headers(req.bot) : {
            "Content-Type": "application/json",
            Authorization: `Bearer ${cfg.openrouterKey}`,
            "HTTP-Referer": REFERER,
            "X-Title": TITLE,
          },
          body: JSON.stringify(body),
          signal: req.signal,
        });
        opts.onResponse?.(res);
        if (res.ok && res.body) return res;
        const text = await res.text().catch(() => "");
        const err = opts.errorFor?.(res.status, text, model) ?? new ProviderHttpError(res.status, httpErrorMessage(opts.name, model, res.status, text, res.headers.get("content-type")));
        // Some models refuse a forced tool call: ask again the ordinary way instead of failing the turn.
        if (body.tool_choice === "required" && (res.status === 400 || res.status === 404 || res.status === 422)) { body.tool_choice = "auto"; lastErr = err; continue; }
        if (!retryable(res.status)) throw err;
        lastErr = err;
      } catch (e) {
        if ((e as Error)?.name === "AbortError" || req.signal?.aborted) throw e;
        if (e instanceof ProviderHttpError && !retryable(e.status)) throw e;
        lastErr = e;
      }
      if (attempt === 0) await sleep(backoffMs, req.signal);
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  async function* consume(res: Response, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
    const calls = new Map<number, PartialCall>();
    let usage: Usage = { promptTokens: 0, completionTokens: 0, costUsd: 0 };
    let finishReason = "stop";
    // The model's inner voice: <think> blocks in the content, or the provider's own reasoning delta (OpenRouter `reasoning`, DeepSeek `reasoning_content`).
    const thoughts: string[] = [];
    const think = new ThinkFilter((d) => thoughts.push(d));
    for await (const data of readSse(res.body!, signal)) {
      if (data.trim() === "[DONE]") break;
      let chunk: any;
      try { chunk = JSON.parse(data); } catch { continue; }
      if (chunk.error) throw new Error(`provider stream error: ${chunk.error.message ?? JSON.stringify(chunk.error)}`);
      const choice = chunk.choices?.[0];
      const delta = choice?.delta;
      if (delta) {
        const reasoning = typeof delta.reasoning === "string" ? delta.reasoning : typeof delta.reasoning_content === "string" ? delta.reasoning_content : "";
        if (reasoning) yield { type: "thinking", delta: reasoning };
        if (typeof delta.content === "string" && delta.content) {
          const text = think.push(delta.content);
          while (thoughts.length) yield { type: "thinking", delta: thoughts.shift()! };
          if (text) yield { type: "text", delta: text };
        }
        for (const tc of delta.tool_calls ?? []) {
          const idx = typeof tc.index === "number" ? tc.index : 0;
          let p = calls.get(idx);
          if (!p) { p = { id: "", name: "", args: "" }; calls.set(idx, p); }
          if (tc.id) p.id = tc.id;
          if (tc.function?.name) p.name += tc.function.name;
          if (typeof tc.function?.arguments === "string") p.args += tc.function.arguments;
        }
      }
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      if (chunk.usage) {
        const cached = Number(chunk.usage.prompt_tokens_details?.cached_tokens ?? 0);
        usage = {
          promptTokens: Number(chunk.usage.prompt_tokens ?? 0),
          completionTokens: Number(chunk.usage.completion_tokens ?? 0),
          costUsd: Number(chunk.usage.cost ?? 0),
          ...(cached > 0 ? { cachedTokens: cached } : {}),
        };
      }
    }
    const tail = think.flush();
    while (thoughts.length) yield { type: "thinking", delta: thoughts.shift()! };
    if (tail) yield { type: "text", delta: tail };
    const ordered = [...calls.entries()].sort((a, b) => a[0] - b[0]);
    for (const [idx, p] of ordered) {
      if (!p.name) continue;
      const call: ToolCall = { id: p.id || `call_${idx}_${Date.now().toString(36)}`, name: p.name, args: parseArgs(p.args) };
      yield { type: "toolCall", call };
    }
    yield { type: "done", usage, finishReason };
  }

  return {
    name: opts.name ?? "openrouter",
    async *stream(req) {
      // pinModel: exactly this model. The chat fallbacks are text models; a vision call must not slide onto one of them.
      let models = req.pinModel ? [req.model] : [req.model, ...cfg.models.fallback.filter((m) => m !== req.model)];
      if (!req.pinModel && carriesImages(req.messages)) {
        // Screenshots in tool results: vision-capable models first, in the caller's order. If none is selected, route the call to a
        // vision chat model. Text-only models stay last and get the conversation with images stripped (open() does that).
        const seen = new Set<string>();
        const capable = models.filter((m) => acceptsImages(m));
        if (!capable.length) {
          for (const m of opts.imageModels ?? [cfg.models.default, cfg.vision?.model ?? ""]) if (m && acceptsImages(m)) capable.push(m);
        }
        models = [...capable, ...models.filter((m) => !acceptsImages(m))].filter((m) => !seen.has(m) && !!seen.add(m));
      }
      let lastErr: unknown;
      for (const model of models) {
        let res: Response;
        try {
          res = await open(model, req);
        } catch (e) {
          if ((e as Error)?.name === "AbortError") throw e;
          if (e instanceof ProviderHttpError && (e.status === 401 || e.status === 403 || e.fatal)) throw e; // bad key or billing refusal: fallback models will not help
          lastErr = e;
          continue; // fall through to the next model
        }
        // OpenRouter can answer 200 and then report an upstream failure (e.g. a provider's shared-pool 429) as the
        // first SSE chunk. Until an event has been yielded nothing reached the user, so fall through to the next
        // model. Once an event is out we are committed to this model and mid-stream errors propagate.
        let emitted = false;
        try {
          for await (const ev of consume(res, req.signal)) {
            emitted = true;
            // The usage and the transcript name the model that really answered. Another model standing in is never silent:
            // the chosen one failed (often a request it rejects, like a tool schema), and the user must see that.
            if (ev.type === "done") {
              const why = model !== req.model && lastErr ? String((lastErr as Error)?.message ?? lastErr).replace(/\s+/g, " ").slice(0, 240) : "";
              yield { ...ev, model, ...(model !== req.model ? { notice: `${req.model} could not answer${why ? ` (${why})` : ""}; this answer came from ${model}.` } : {}) };
            } else yield ev;
          }
          return;
        } catch (e) {
          if (emitted || (e as Error)?.name === "AbortError") throw e;
          lastErr = e;
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error("all models failed");
    },
  };
}
