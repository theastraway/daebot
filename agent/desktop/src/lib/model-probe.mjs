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

// The lineup rules the chat picker's server side uses (agent/src/models.ts, agent/src/config.ts). Plain JS can't import that
// TypeScript, so the values are repeated here and test/setup.test.mjs fails the moment either side changes alone.
export const FREE_AUTO_ID = "openrouter/free";
export const FREE_AUTO_NAME = "Free Auto — best free model";
/** Daebot's default model when setup leaves the choice alone (DEFAULTS.defaultModel in agent/src/config.ts). */
export const DAEBOT_DEFAULT_MODEL = "deepseek/deepseek-v4-flash";
/**
 * The short "Recommended" group at the top of setup's model step, default first. Only ids that are in the live list are shown, so a
 * model MIND drops disappears from here too. No Opus: it is the most expensive model, and client tenants never run on it.
 */
export const RECOMMENDED = Object.freeze([
  { id: DAEBOT_DEFAULT_MODEL, why: "Daebot's default. Fast and very low cost, good for most work." },
  { id: "deepseek/deepseek-v4-pro", why: "Stronger reasoning for long documents and hard coding, still low cost." },
  { id: "anthropic/claude-sonnet-5.5", why: "Top quality for writing, coding and agent work. Costs more." },
  { id: FREE_AUTO_ID, why: "Free. MIND picks the best free model for each message." },
]);

const SPEED = { fast: "Fast", medium: "Balanced speed", slow: "Slow and thorough" };
const COST = { free: "Free", budget: "Low cost", standard: "Mid cost", premium: "Higher cost", ultra: "Highest cost" };
const money = (n) => `$${n >= 10 ? n.toFixed(0) : n.toFixed(2).replace(/\.?0+$/, "")}`;

/** One plain line for a MIND model: what it is good for, how fast, what it costs. "Long documents, fast responses · Fast · Low cost". */
export function describeModel(m) {
  const tier = String(m?.tier ?? "").toLowerCase();
  const free = tier === "free" || /:free$/.test(String(m?.id ?? "")) || m?.id === FREE_AUTO_ID;
  const good = (Array.isArray(m?.best_for) ? m.best_for : []).filter((x) => typeof x === "string" && x.trim()).slice(0, 2)
    .map((x, i) => (i === 0 ? x.trim() : x.trim().charAt(0).toLowerCase() + x.trim().slice(1))).join(", ");
  const parts = [good, SPEED[String(m?.speed ?? "").toLowerCase()] ?? "", free ? "Free" : COST[tier] ?? ""].filter(Boolean);
  return parts.join(" · ").slice(0, 120);
}

/** The MIND models for this key. [] when MIND cannot be reached (setup still offers local models and Daebot's default). */
/** `client` is the X-MIND-Client value (e.g. "daebot-desktop@0.3.98") so MIND can attribute the call to the desktop app. */
export async function cloudModels({ key, mindBaseUrl, fetchImpl = fetch, timeoutMs = 10_000, client } = {}) {
  if (!key || !mindBaseUrl) return [];
  try {
    const j = await getJson(fetchImpl, `${mindBaseUrl.replace(/\/+$/, "")}/profile/models`, { headers: { "X-API-Key": key, accept: "application/json", ...(client ? { "X-MIND-Client": client } : {}) } }, timeoutMs);
    const list = Array.isArray(j?.models) ? j.models : [];
    return list.filter((m) => m && typeof m.id === "string" && MODEL_ID.test(m.id)).slice(0, 300).map((m) => {
      const free = /:free$/.test(m.id) || m.id === FREE_AUTO_ID || String(m.tier ?? "").toLowerCase() === "free";
      const locked = m.enabled === false || m.allowed === false || m.locked === true;
      const tier = String(m.tier ?? "").toLowerCase();
      const hint = free ? "free" : Array.isArray(m.best_for) && typeof m.best_for[0] === "string" ? m.best_for[0].slice(0, 40) : "";
      const i = Number(m.input_cost_per_million), o = Number(m.output_cost_per_million);
      const price = !free && m.input_cost_per_million != null && Number.isFinite(i) && Number.isFinite(o) ? `${money(i)} / ${money(o)} per 1M tokens` : "";
      return { id: m.id, name: String(m.name ?? m.id).slice(0, 120), provider: String(m.provider ?? "").slice(0, 40), tier: tier.slice(0, 20), hint, desc: describeModel(m), ...(price ? { price_hint: price } : {}), free, allowed: !locked, local: false };
    });
  } catch { return []; }
}

/** The chat picker's lineup from the same MIND rows (agent/src/models.ts withFreeAuto): Free Auto always offered, always first. */
export function withFreeAuto(rows) {
  const auto = rows.find((r) => r.id === FREE_AUTO_ID);
  const base = auto ?? { id: FREE_AUTO_ID, provider: "Auto", tier: "free", hint: "free", desc: "Everyday chat, unlimited use · Free", allowed: true, local: false };
  return [{ ...base, name: FREE_AUTO_NAME, free: true }, ...rows.filter((r) => r.id !== FREE_AUTO_ID)];
}

/**
 * Everything setup's model step needs: local models (this computer), the MIND lineup exactly as the chat picker lists it, the default to
 * preselect, and the Recommended ids that are really in the list. MIND unreachable: cloud is [] and `fallback` offers Daebot's default.
 */
export async function setupModels(o = {}) {
  const [local, mind] = await Promise.all([localModels(o), cloudModels(o)]);
  const cloud = mind.length ? withFreeAuto(mind) : [];
  const has = (id) => cloud.some((r) => r.id === id && r.allowed !== false);
  const recommended = RECOMMENDED.filter((r) => has(r.id)).map((r) => ({ id: r.id, why: r.why }));
  return { local, cloud, default: DAEBOT_DEFAULT_MODEL, recommended, ...(cloud.length ? {} : { fallback: DAEBOT_DEFAULT_MODEL }) };
}
