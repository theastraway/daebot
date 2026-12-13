// The model catalog behind GET /models. MIND already serves the user's available LLM list (GET /developer/v1/profile/models,
// the same list its own picker uses), so Daebot proxies that. When MIND cannot be reached the catalog falls back to the
// models this deployment is configured with, plus the free model. Free plan: only free models are allowed.
import { createHash } from "node:crypto";
import type { Config } from "./types.ts";

export interface ModelRow { id: string; name: string; free: boolean; allowed: boolean; price_hint?: string }
export interface Catalog { models: ModelRow[]; source: "mind" | "config" }

const TTL_MS = 5 * 60_000;
const MAX_ROWS = 300;

export const FREE_AUTO_ID = "openrouter/free";
export const FREE_AUTO_NAME = "Free Auto — best free model";
export const isFreeModelId = (id: string): boolean => id.endsWith(":free") || id === FREE_AUTO_ID;

/** Free Auto (MIND's free chooser) is always offered, and always first: it is the free choice MIND itself puts at the top of its picker. */
export function withFreeAuto<T extends { id: string; name: string; free: boolean }>(rows: T[]): T[] {
  const auto = rows.find((r) => r.id === FREE_AUTO_ID) ?? ({ id: FREE_AUTO_ID, name: FREE_AUTO_NAME, free: true } as T);
  return [{ ...auto, name: FREE_AUTO_NAME, free: true }, ...rows.filter((r) => r.id !== FREE_AUTO_ID)];
}

export const LOCAL_ROW_PREFIX = "ollama/";
const LOCAL_TTL_MS = 30_000;
const FALLBACK_TTL_MS = 15_000;

/**
 * `local`: desktop and self-host only. Returns the model names a local server (Ollama, LM Studio, llama.cpp) serves right now. They are listed
 * as "ollama/<name>", always allowed (they cost nothing and use no plan), so a bot or the default can be pinned to one. Never set when hosted.
 */
export function createModelCatalog(o: { cfg: Config; fetchImpl?: typeof fetch; now?: () => number; local?: () => Promise<string[]> }) {
  let localHit: { at: number; names: string[] } | undefined;
  async function localRows(): Promise<ModelRow[]> {
    if (!o.local) return [];
    if (!localHit || (o.now ?? Date.now)() - localHit.at > LOCAL_TTL_MS) {
      const names = await o.local().catch(() => [] as string[]);
      localHit = { at: (o.now ?? Date.now)(), names: names.slice(0, 50) };
    }
    return localHit.names.map((n) => ({ id: `${LOCAL_ROW_PREFIX}${n}`, name: `${n} (this computer)`.slice(0, 120), free: true, allowed: true, price_hint: "free, runs on this computer" }));
  }

  const cache = new Map<string, { at: number; rows: { id: string; name: string; free: boolean; price_hint?: string }[]; source: "mind" | "config" }>();
  const now = o.now ?? Date.now;
  const f = o.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));

  function configRows(): { id: string; name: string; free: boolean; price_hint?: string }[] {
    const ids = [...new Set([o.cfg.models.default, o.cfg.models.cheap, ...o.cfg.models.fallback, ...(o.cfg.freeModel ? [o.cfg.freeModel] : [])].filter(Boolean))];
    return ids.map((id) => ({ id, name: id, free: isFreeModelId(id) || id === o.cfg.freeModel }));
  }

  async function fromMind(key: string): Promise<{ id: string; name: string; free: boolean; price_hint?: string }[] | undefined> {
    try {
      const res = await f(`${o.cfg.mindBaseUrl.replace(/\/+$/, "")}/profile/models`, { headers: { "X-API-Key": key, Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) return undefined;
      const j: any = await res.json();
      const list: any[] = Array.isArray(j?.models) ? j.models : [];
      const rows = list
        .filter((m) => m && typeof m.id === "string" && m.id)
        .slice(0, MAX_ROWS)
        .map((m) => {
          const free = isFreeModelId(String(m.id)) || String(m.tier ?? "").toLowerCase() === "free";
          const i = Number(m.input_cost_per_million), o = Number(m.output_cost_per_million);
          const money = (n: number) => `$${n >= 10 ? n.toFixed(0) : n.toFixed(2).replace(/\.?0+$/, "")}`;
          const hint = !free && Number.isFinite(i) && Number.isFinite(o) && m.input_cost_per_million != null ? `${money(i)} / ${money(o)} per 1M` : undefined;
          return { id: String(m.id), name: String(m.name ?? m.id).slice(0, 120), free, ...(hint ? { price_hint: hint } : {}) };
        });
      return rows.length ? rows : undefined;
    } catch {
      return undefined;
    }
  }

  return {
    /** The Connections panel changed the local server: forget the cached local rows so the next list probes again. */
    invalidateLocal() { localHit = undefined; },
    /** key: the MIND key the user is billed through (never returned to a client). freePlan: only free models are allowed. */
    async list(key: string | undefined, freePlan: boolean): Promise<Catalog> {
      const k = createHash("sha256").update(key ?? "").digest("hex").slice(0, 24);
      let hit = cache.get(k);
      // A backup (config) list is cached only briefly, so a MIND outage or deploy never pins it for the full TTL.
      if (!hit || now() - hit.at > (hit.source === "mind" ? TTL_MS : FALLBACK_TTL_MS)) {
        const mind = key ? await fromMind(key) : undefined;
        // MIND's curated list can carry no free model at all; MIND Free still needs one to switch to, and MIND's proxy serves the
        // deployment's free model (unmetered), so it is listed whenever the list has no free model of its own.
        const fm = o.cfg.freeModel;
        const extra = mind && fm && fm !== FREE_AUTO_ID && !mind.some((r) => r.id === fm) && !mind.some((r) => r.free && r.id !== FREE_AUTO_ID)
          ? [{ id: fm, name: `${fm.split("/").pop()!.replace(/:free$/, "")} (free)`.slice(0, 120), free: true }] : [];
        const rows = mind ? withFreeAuto([...mind, ...extra]) : undefined;
        hit = { at: now(), rows: rows ?? withFreeAuto(configRows()), source: mind ? "mind" : "config" };
        if (cache.size > 500) cache.clear();
        cache.set(k, hit);
      }
      return { source: hit.source, models: [...hit.rows.map((r) => ({ ...r, allowed: !freePlan || r.free })), ...(await localRows())] };
    },
  };
}
