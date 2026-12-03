// Zero Data Retention on every request Daebot sends straight to OpenRouter. Always on; there is no switch.
//
// Google's API Services User Data Policy (Limited Use) forbids sending Google user data (Gmail, Calendar, Drive context reaches
// Daebot through MIND) to AI providers that store it or train on it. MIND enforces this on its own side (MINDapp
// services/openrouter_zdr.py), so calls billed through MIND are covered there. This module is the same rule for the calls that
// go to openrouter.ai directly (self-host OPENROUTER_API_KEY, the owner's server key, an own OpenRouter key on the desktop).
//
// Every POST to openrouter.ai /chat/completions or /completions gets provider.data_collection = "deny" and provider.zdr = true
// (other provider keys are kept). A model with no ZDR endpoint (every ":free" model and the openrouter/free router today) would
// be refused with zdr on, so it is replaced by a ZDR-capable fallback. The ZDR list is OpenRouter's public
// GET /api/v1/endpoints/zdr, cached for an hour; when it cannot be read the model is left as is (zdr still applies, so a
// no-ZDR model fails loudly instead of leaking data).
//
// Fail closed: a body that cannot be rewritten (not a JSON object) is not sent.

export const ZDR_LIST_URL = "https://openrouter.ai/api/v1/endpoints/zdr";
export const DEFAULT_ZDR_FALLBACK = "deepseek/deepseek-v4-flash"; // must have a ZDR endpoint WITH tools: the chat loop always sends tools
const TTL_MS = 60 * 60 * 1000;
const PATHS = ["/api/v1/chat/completions", "/api/v1/completions"];

export class ZdrRewriteError extends Error {
  constructor(msg: string) { super(msg); this.name = "ZdrRewriteError"; }
}

/** The body with ZDR provider prefs and, when needed, a ZDR-capable model. Pure. */
export function rewriteBody(body: Record<string, unknown>, zdrModels: Set<string> | undefined, fallback: string): Record<string, unknown> {
  const out: Record<string, unknown> = { ...body };
  const provider = { ...((out.provider && typeof out.provider === "object" ? out.provider : {}) as Record<string, unknown>) };
  provider.data_collection = "deny";
  provider.zdr = true;
  out.provider = provider;
  if (zdrModels && zdrModels.size) {
    if (typeof out.model === "string" && out.model && !zdrModels.has(out.model)) out.model = fallback;
    if (Array.isArray(out.models) && out.models.length) {
      const kept = out.models.filter((m): m is string => typeof m === "string" && zdrModels.has(m));
      out.models = kept.length ? kept : [fallback];
    }
  }
  return out;
}

export function isOpenRouterCompletion(url: string, method: string): boolean {
  if (method.toUpperCase() !== "POST") return false;
  try {
    const u = new URL(url);
    return u.hostname === "openrouter.ai" && PATHS.some((p) => u.pathname.endsWith(p));
  } catch { return false; }
}

/** Wraps a fetch so OpenRouter completion calls always carry ZDR prefs. `base` is the real fetch. */
export function zdrFetch(base: typeof fetch, o: { fallback?: () => string; now?: () => number } = {}): typeof fetch {
  let cache: { at: number; ids?: Set<string> } | undefined;
  const now = o.now ?? Date.now;
  async function zdrIds(): Promise<Set<string> | undefined> {
    if (cache && now() - cache.at < TTL_MS) return cache.ids;
    try {
      const r = await base(ZDR_LIST_URL, { signal: AbortSignal.timeout(5000) });
      const j: any = r.ok ? await r.json() : undefined;
      const rows: any[] = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : [];
      const ids = new Set(rows.map((x) => String(x?.model_id ?? "")).filter(Boolean));
      cache = { at: now(), ids: ids.size ? ids : cache?.ids };
    } catch {
      cache = { at: now() - TTL_MS + 60_000, ids: cache?.ids }; // retry in a minute, keep the last good list
    }
    return cache.ids;
  }
  const wrapped = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (!isOpenRouterCompletion(url, method)) return base(input as any, init);
    if (input instanceof Request && init?.body === undefined) throw new ZdrRewriteError("OpenRouter request body could not be rewritten for ZDR; not sent");
    let body: unknown;
    try { body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined; } catch { body = undefined; }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ZdrRewriteError("OpenRouter request body is not a JSON object; not sent without ZDR");
    const next = rewriteBody(body as Record<string, unknown>, await zdrIds(), (o.fallback?.() || DEFAULT_ZDR_FALLBACK));
    return base(url, { ...init, body: JSON.stringify(next) });
  };
  return wrapped as typeof fetch;
}

let installed = false;
/** Replace globalThis.fetch once, so every direct OpenRouter call in this process carries ZDR. Idempotent. */
export function installZdrFetch(fallback?: () => string): void {
  if (installed) return;
  installed = true;
  globalThis.fetch = zdrFetch(globalThis.fetch.bind(globalThis), { fallback });
}

/** Model ids with at least one ZDR endpoint that supports tool calling, from the GET /endpoints/zdr rows. Pure. */
export function zdrToolModels(rows: unknown[]): Set<string> {
  const out = new Set<string>();
  for (const r of rows as any[]) {
    const id = String(r?.model_id ?? "");
    if (id && Array.isArray(r?.supported_parameters) && r.supported_parameters.includes("tools")) out.add(id);
  }
  return out;
}

/** Startup check: does `model` have a ZDR endpoint that takes tools? undefined when the list cannot be read or the model is not an
 *  OpenRouter id (local models are never sent there). A false here means every tool turn on that model will 404 and fall back. */
export async function checkZdrTools(model: string, f: typeof fetch = fetch): Promise<boolean | undefined> {
  if (!model || /^(ollama|local|lmstudio)\//.test(model) || model === "openrouter/free") return undefined;
  try {
    const r = await f(ZDR_LIST_URL, { signal: AbortSignal.timeout(5000) });
    const j: any = r.ok ? await r.json() : undefined;
    const rows: any[] = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : [];
    if (!rows.length) return undefined;
    return zdrToolModels(rows).has(model);
  } catch { return undefined; }
}
