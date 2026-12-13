// The model list for first-run setup: the MIND models this account can use (GET /profile/models, the same list MIND's own picker shows)
// plus the models a server on this computer serves right now (Ollama, LM Studio, llama.cpp), listed as "ollama/<name>" and shown as
// "<name> (this computer)", exactly like the chat's model picker (agent/src/models.ts). The key goes in a header only, never a URL or a log.

export const LOCAL_SERVERS = Object.freeze([
  { name: "Ollama", base: "http://127.0.0.1:11434" },
  { name: "LM Studio", base: "http://127.0.0.1:1234" },
  { name: "llama.cpp", base: "http://127.0.0.1:8080" },
]);
const NOT_CHAT = /(^|[\/:._-])(embed|embedding|rerank|reranker|whisper|bge|nomic-embed)/i;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,127}$/;

async function getJson(fetchImpl, url, init, ms) {
  const r = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`http ${r.status}`);
  return r.json();
}

/** Models one local server serves: Ollama's /api/tags, else the OpenAI-compatible /v1/models. [] when nothing answers. */
export async function localModelsAt(base, { fetchImpl = fetch, timeoutMs = 1500 } = {}) {
  try {
    const j = await getJson(fetchImpl, `${base}/api/tags`, {}, timeoutMs);
    if (Array.isArray(j?.models)) return j.models.map((m) => String(m?.name ?? "")).filter((n) => n && !NOT_CHAT.test(n));
  } catch { /* not Ollama: try the OpenAI-compatible listing */ }
  try {
    const j = await getJson(fetchImpl, `${base}/v1/models`, {}, timeoutMs);
    return (Array.isArray(j?.data) ? j.data : []).map((m) => String(m?.id ?? "")).filter((n) => n && !NOT_CHAT.test(n));
  } catch { return []; }
}

/** Every local model on this computer, one row per (server, model). OLLAMA_HOST, when set, is probed as Ollama's address. */
export async function localModels({ fetchImpl = fetch, env = process.env, servers = LOCAL_SERVERS } = {}) {
  const list = [...servers];
  const oh = String(env.OLLAMA_HOST ?? "").trim();
  if (oh) { const b = (/^https?:\/\//.test(oh) ? oh : `http://${oh}`).replace(/\/+$/, ""); if (!list.some((s) => s.base === b)) list.unshift({ name: "Ollama", base: b }); }
  const found = await Promise.all(list.map(async (s) => ({ s, names: await localModelsAt(s.base, { fetchImpl }) })));
  const rows = [];
  const seen = new Set();
  for (const { s, names } of found) {
    for (const n of names.slice(0, 50)) {
      const id = `ollama/${n}`;
      if (!MODEL_ID.test(id) || seen.has(id)) continue;
      seen.add(id);
      rows.push({ id, name: `${n} (this computer)`, local: true, server: s.name, base: s.base, free: true, allowed: true });
    }
  }
  return rows;
}

/** The MIND models for this key. [] when MIND cannot be reached (setup still offers local models and Daebot's default). */
/** `client` is the X-MIND-Client value (e.g. "daebot-desktop@0.3.98") so MIND can attribute the call to the desktop app. */
export async function cloudModels({ key, mindBaseUrl, fetchImpl = fetch, timeoutMs = 10_000, client } = {}) {
  if (!key || !mindBaseUrl) return [];
  try {
    const j = await getJson(fetchImpl, `${mindBaseUrl.replace(/\/+$/, "")}/profile/models`, { headers: { "X-API-Key": key, accept: "application/json", ...(client ? { "X-MIND-Client": client } : {}) } }, timeoutMs);
    const list = Array.isArray(j?.models) ? j.models : [];
    return list.filter((m) => m && typeof m.id === "string" && MODEL_ID.test(m.id)).slice(0, 300).map((m) => {
      const free = /:free$/.test(m.id) || m.id === "openrouter/free" || String(m.tier ?? "").toLowerCase() === "free";
      const locked = m.enabled === false || m.allowed === false || m.locked === true;
      const tier = String(m.tier ?? "").toLowerCase();
      const hint = free ? "free" : Array.isArray(m.best_for) && typeof m.best_for[0] === "string" ? m.best_for[0].slice(0, 40) : "";
      return { id: m.id, name: String(m.name ?? m.id).slice(0, 120), provider: String(m.provider ?? "").slice(0, 40), tier: tier.slice(0, 20), hint, free, allowed: !locked, local: false };
    });
  } catch { return []; }
}

/** Both lists for the setup page: local first (they cost nothing), then MIND's. */
export async function setupModels(o = {}) {
  const [local, cloud] = await Promise.all([localModels(o), cloudModels(o)]);
  return { local, cloud };
}
