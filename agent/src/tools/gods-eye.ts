// gods_eye: live world intel from EarthMind's God's Eye API (EarthMind combines our Osiris fork and God's Eye View,
// both MIT). Layers: what is flying, sailing or orbiting near a place, earthquakes, fires, public cameras, news and
// space weather; plus OSINT lookups (whois, dns, ip, sanctions, cve) and a deep link that shows a place on the globe.
// Every request goes through the same SSRF guard as web_fetch, and every answer is quoted as untrusted third-party data.
import type { Tool } from "../types.ts";
import { createSafeFetch, SsrfError, type Resolver, type Transport } from "../mcpconnect/ssrf.ts";
import { cap, errMsg, fail, ok } from "./util.ts";
import { quoteUntrusted } from "./untrusted.ts";
import { screenUntrustedText, withScreenNotice } from "./text-screen.ts";
import { GODS_EYE_SUMMARY, noteGodsEyeBalance, setGodsEyePrices } from "./gods-eye-cost.ts";

export const GODSEYE_DEFAULT_URL = "https://earth.m-i-n-d.ai";
/** Layers EarthMind's 3D world can switch on in a view link. */
export const GODSEYE_VIEW_LAYERS = ["flights", "ships", "satellites", "quakes", "fires", "cameras", "news", "space-weather"] as const;
/** The God's Eye console features as API layers (Dec 2 2026). The first four spend a vendor's free-tier quota, so EarthMind
 *  only serves them to a caller with a MIND key. */
export const GODSEYE_CONSOLE_LAYERS = ["air-quality", "traffic", "local-news", "street-level", "places", "passes"] as const;
export const GODSEYE_KEYED_LAYERS = ["air-quality", "traffic", "local-news", "street-level"] as const;
export const GODSEYE_LAYERS = [...GODSEYE_VIEW_LAYERS, ...GODSEYE_CONSOLE_LAYERS] as const;
export const GODSEYE_OSINT = ["whois", "dns", "ip", "sanctions", "cve"] as const;
const ACTIONS = ["layer", "osint", "health", "view"] as const;
const OUT_CAP = 30_000;
const TIMEOUT_MS = 30_000; // the first uncached satellites read takes 4-10 s upstream
const FLIGHTS_MAX_KM = 460;
export const GODSEYE_SAT_GROUPS = ["visual", "stations", "starlink"] as const;
const MAX_BYTES = 3_000_000;
const UA = "Daebot/0.3 (+https://daebot.live)";
const NOMINATIM = "https://nominatim.openstreetmap.org/search";

export interface GodsEyeOptions {
  /** EarthMind base URL. Default: DAEBOT_GODSEYE_URL, else the public EarthMind demo. */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** MIND metering: the signed-in user's MIND key and MIND's /developer/v1 base. Without a key nothing is metered
   *  (live layers are EarthMind's free public preview and a view link opens the free anonymous 3D preview). */
  meter?: { key: () => string | undefined; mindBase: () => string };
  /** Test seams, as in web_fetch. */
  resolve?: Resolver;
  transport?: Transport;
}

interface Place { lat: number; lng: number; label?: string }

function transportFromFetch(fetchImpl: typeof fetch): Transport {
  return async (req) => {
    const res = await fetchImpl(req.url, { method: req.method, headers: req.headers, body: req.body, redirect: "manual", signal: req.signal });
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > req.maxBytes) throw new SsrfError("the response was too large and was cut off");
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    return { status: res.status, headers, body: buf };
  };
}

export function godsEyeBase(o: GodsEyeOptions = {}): string {
  const raw = (o.baseUrl ?? process.env.DAEBOT_GODSEYE_URL ?? GODSEYE_DEFAULT_URL).trim();
  return raw.replace(/\/+$/, "") || GODSEYE_DEFAULT_URL;
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

/** Deep link into the EarthMind viewer with God's Eye on. */
export function godsEyeViewUrl(base: string, layers: readonly string[], place?: Place, globe = false): string {
  const q = new URLSearchParams({ godseye: globe ? "globe" : "1" });
  if (layers.length) q.set("layers", layers.join(","));
  const hash = place ? `#${place.lat.toFixed(5)},${place.lng.toFixed(5)}` : "";
  return `${base}/world.html?${q.toString()}${hash}`;
}

export function createGodsEyeTool(o: GodsEyeOptions = {}): Tool {
  const net = createSafeFetch({
    resolve: o.resolve,
    transport: o.transport ?? (o.fetchImpl ? transportFromFetch(o.fetchImpl) : undefined),
    allowHttp: true,
    maxRedirects: 3,
    maxBytes: MAX_BYTES,
  });

  async function getJson(url: string, signal?: AbortSignal, extra: Record<string, string> = {}): Promise<{ status: number; data: unknown; text: string }> {
    const t = AbortSignal.timeout(TIMEOUT_MS);
    const res = await net(url, { method: "GET", headers: { "User-Agent": UA, Accept: "application/json", ...extra }, redirects: "public", signal: signal ? AbortSignal.any([signal, t]) : t });
    const text = await res.text();
    let data: unknown;
    try { data = JSON.parse(text); } catch { data = undefined; }
    return { status: res.status, data, text };
  }

  async function geocode(place: string, signal?: AbortSignal): Promise<Place | undefined> {
    const q = new URLSearchParams({ q: place, format: "jsonv2", limit: "1", "accept-language": "en" });
    const r = await getJson(`${NOMINATIM}?${q.toString()}`, signal);
    const hit = Array.isArray(r.data) ? (r.data[0] as Record<string, unknown> | undefined) : undefined;
    const lat = num(hit?.lat), lng = num(hit?.lon);
    if (lat === undefined || lng === undefined) return undefined;
    return { lat, lng, label: typeof hit?.display_name === "string" ? hit.display_name.slice(0, 160) : place };
  }

  async function placeFrom(args: Record<string, unknown>, signal?: AbortSignal): Promise<Place | undefined | string> {
    const lat = num(args.lat), lng = num(args.lng);
    if (lat !== undefined || lng !== undefined) {
      if (lat === undefined || lng === undefined || Math.abs(lat) > 90 || Math.abs(lng) > 180) return "gods_eye: lat must be -90..90 and lng -180..180, both given";
      return { lat, lng };
    }
    if (typeof args.place === "string" && args.place.trim()) {
      const p = await geocode(args.place.trim().slice(0, 200), signal);
      return p ?? `gods_eye: could not find a place named "${args.place.trim().slice(0, 80)}". Give lat and lng instead.`;
    }
    return undefined;
  }

  // ---- MIND metering (God's Eye credits). MIND is called directly (it is our own API), never through the SSRF fetch.
  type Meter = { status: number; data: Record<string, unknown> };
  async function mind(path: string, body: Record<string, unknown> | undefined, signal?: AbortSignal): Promise<Meter | undefined> {
    const key = o.meter?.key()?.trim();
    if (!key || !o.meter) return undefined;
    const t = AbortSignal.timeout(8000);
    try {
      const res = await (o.fetchImpl ?? fetch)(`${o.meter.mindBase().replace(/\/+$/, "")}${path}`, {
        method: "POST", headers: { "X-API-Key": key, "Content-Type": "application/json", "User-Agent": UA },
        body: JSON.stringify(body ?? {}), signal: signal ? AbortSignal.any([signal, t]) : t,
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { status: res.status, data };
    } catch { return undefined; }
  }
  const short = (m: Meter, what: string): string => {
    const left = typeof m.data.credits_remaining === "number" ? `${m.data.credits_remaining} credits left` : "not enough credits";
    return `gods_eye: ${what} needs MIND credits and this account has ${left}. ${GODS_EYE_SUMMARY()} Top up at https://m-i-n-d.ai/#/billing.`;
  };
  function learnPrices(d: Record<string, unknown>): void {
    const pr = d.photoreal_session as { credits?: unknown } | undefined, ly = d.layer_call as { credits?: unknown } | undefined;
    if (pr || ly) setGodsEyePrices({ photoreal: pr?.credits as number, layer: ly?.credits as number });
  }

  function quote(label: string, body: string): { shown: string; withheld: number } {
    const screened = screenUntrustedText(body);
    const shown = withScreenNotice({ text: cap(screened.text, OUT_CAP), withheld: screened.withheld });
    return { shown: quoteUntrusted(label, shown, Math.max(shown.length, 1)), withheld: screened.withheld };
  }

  return {
    class: "read",
    receipt: "surface",
    spec: {
      name: "gods_eye",
      description:
        "God's Eye: live world intel from EarthMind (our 3D world; feeds from Osiris and God's Eye View). " +
        "action layer: what is near a place right now. layer is one of flights, ships, satellites, quakes, fires, cameras, news, space-weather; give lat+lng or a place name (geocoded), optional radius_km (default 100) and limit (default 50). Omit the place for a worldwide read, except flights, which always need a place (radius up to 460 km). " +
        "With a place, items come nearest first with props.distance_km. alt_m is metres (negative = depth below the surface), speed is m/s. satellites take group visual|stations|starlink. " +
        "ships is a STATIC list of major ports and chokepoints, not live vessel positions: never present it as live traffic. space-weather has a summary (kp, storm_level) and its alert items have no location. " +
        "More layers (the God's Eye console features): air-quality (nearest OpenAQ stations' latest readings), traffic (TomTom live road speed at the point plus incidents around it), " +
        "local-news (news geotagged near the point, World News API), street-level (nearest Mapillary street photos with image links), places (search places by name: q is what to look for, a place or lat/lng biases the results) " +
        "and passes (when a satellite passes over the point in the next 24 h; norad id, default 25544 = ISS). All but places need a place. air-quality, traffic, local-news and street-level need the user signed in to MIND. " +
        "action osint: kind whois|dns|ip|sanctions|cve with q (a domain, IP, name or CVE id). " +
        "action view: a link that opens EarthMind's world at the place with the given layers on (globe:true for the whole-Earth globe); hand it to the user or open it with the browser tool when they ask to see it. " +
        "action health: which feeds are up. Report only what the tool returned, with its source and fetched_at time. " +
        "Cost: layer reads and opening the photoreal 3D world from a view link use the user's MIND credits (about 0.02 per live layer read, at most once a minute per layer, and 0.5 per 3D session); osint and health are free. Say so when the user asks what it costs.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: [...ACTIONS] },
          layer: { type: "string", enum: [...GODSEYE_LAYERS] },
          layers: { type: "array", items: { type: "string", enum: [...GODSEYE_VIEW_LAYERS] }, description: "view: layers to switch on" },
          place: { type: "string", description: "a place name, used when lat/lng are not given" },
          lat: { type: "number" },
          lng: { type: "number" },
          radius_km: { type: "number" },
          limit: { type: "number" },
          kind: { type: "string", enum: [...GODSEYE_OSINT] },
          group: { type: "string", enum: [...GODSEYE_SAT_GROUPS], description: "satellites: which set (default visual)" },
          globe: { type: "boolean", description: "view: open the whole-Earth globe" },
          q: { type: "string", description: "osint: the domain, IP, name or CVE id; layer places: what to search for" },
          norad: { type: "string", description: "layer passes: the satellite's NORAD catalog id (default 25544, the ISS)" },
        },
        required: ["action"],
      },
    },
    async run(args, ctx) {
      const action = String(args.action ?? "");
      if (!(ACTIONS as readonly string[]).includes(action)) return fail(`gods_eye: action must be one of ${ACTIONS.join(", ")}`);
      const base = godsEyeBase(o);
      try {
        if (action === "view") {
          const layers = (Array.isArray(args.layers) ? args.layers : typeof args.layer === "string" ? [args.layer] : [])
            .map(String).filter((l) => (GODSEYE_VIEW_LAYERS as readonly string[]).includes(l));
          const place = await placeFrom(args, ctx.signal);
          if (typeof place === "string") return fail(place);
          let url = godsEyeViewUrl(base, layers.length ? layers : ["flights", "quakes"], place, args.globe === true);
          // A ticket makes the link open the photoreal 3D world billed to this user (charged per session actually opened).
          const tk = await mind("/godseye/ticket", {}, ctx.signal);
          let note = "";
          if (tk?.status === 200 && typeof tk.data.ticket === "string") {
            learnPrices(tk.data);
            const u = new URL(url); u.searchParams.set("t", tk.data.ticket); url = u.toString();
            note = `\n${GODS_EYE_SUMMARY()} Nothing is charged until the 3D world is opened. The link works for 12 hours.`;
          } else if (tk?.status === 402) {
            noteGodsEyeBalance(tk.data.credits_remaining);
            note = `\nThe photoreal 3D world needs MIND credits (${String(tk.data.credits_remaining ?? 0)} left), so this link opens EarthMind's free preview.`;
          }
          return ok(`God's Eye view${place?.label ? ` of ${place.label}` : ""}: ${url}${note}`, { url, place, metered: tk?.status === 200 });
        }
        if (action === "health") {
          const r = await getJson(`${base}/api/godseye/health`, ctx.signal);
          const { shown, withheld } = quote(`God's Eye health ${base}`, r.text);
          if (r.status >= 400) return { ok: false, output: `gods_eye: health HTTP ${r.status}\n${shown}`, meta: { status: r.status } };
          return ok(shown, { status: r.status, withheld });
        }
        if (action === "osint") {
          const kind = String(args.kind ?? "");
          if (!(GODSEYE_OSINT as readonly string[]).includes(kind)) return fail(`gods_eye: kind must be one of ${GODSEYE_OSINT.join(", ")}`);
          const q = typeof args.q === "string" ? args.q.trim() : "";
          if (!q || q.length > 200) return fail("gods_eye: q is required (a domain, IP, name or CVE id, under 200 chars)");
          const r = await getJson(`${base}/api/godseye/osint/${kind}?${new URLSearchParams({ q }).toString()}`, ctx.signal);
          const { shown, withheld } = quote(`God's Eye ${kind} lookup "${q.slice(0, 80)}"`, r.text);
          if (r.status >= 400) return { ok: false, output: `gods_eye: ${kind} HTTP ${r.status}\n${shown}`, meta: { status: r.status } };
          return ok(shown, { status: r.status, kind, withheld });
        }
        // layer
        const layer = String(args.layer ?? "");
        if (!(GODSEYE_LAYERS as readonly string[]).includes(layer)) return fail(`gods_eye: layer must be one of ${GODSEYE_LAYERS.join(", ")}`);
        const place = await placeFrom(args, ctx.signal);
        if (typeof place === "string") return fail(place);
        if (layer === "flights" && !place) return fail("gods_eye: flights need a place (lat+lng or a place name); radius up to 460 km");
        const consoleLayer = (GODSEYE_CONSOLE_LAYERS as readonly string[]).includes(layer);
        const q = typeof args.q === "string" ? args.q.trim().slice(0, 200) : "";
        if (layer === "places" && !q) return fail("gods_eye: places needs q (what to search for, e.g. \"coffee\" or \"Empire State Building\")");
        if (consoleLayer && layer !== "places" && !place) return fail(`gods_eye: ${layer} needs a place (lat+lng or a place name)`);
        const keyedLayer = (GODSEYE_KEYED_LAYERS as readonly string[]).includes(layer);
        const mindKey = o.meter?.key()?.trim();
        if (keyedLayer && !mindKey) return fail(`gods_eye: ${layer} needs the user signed in to MIND (it is billed as a live layer read)`);
        // Bill the live read before fetching it (MIND debounces: once per layer per minute). A meter that is down does not
        // block the read: the feeds are free public data, so nothing is lost; a short balance does block it.
        const m = await mind("/godseye/usage", { event: "layer_call", layer }, ctx.signal);
        if (m?.status === 402) { noteGodsEyeBalance(m.data.credits_remaining); return fail(short(m, `the ${layer} layer`)); }
        if (m?.status === 200) noteGodsEyeBalance(m.data.balance);
        const qs = new URLSearchParams();
        if (place) { qs.set("lat", String(place.lat)); qs.set("lng", String(place.lng)); }
        const radius = num(args.radius_km), limit = num(args.limit);
        if (radius !== undefined || !consoleLayer) qs.set("radius_km", String(Math.min(Math.max(radius ?? 100, 1), layer === "flights" ? FLIGHTS_MAX_KM : 20_000)));
        if (layer === "places") qs.set("q", q);
        if (layer === "passes" && typeof args.norad === "string" && /^\d{1,6}$/.test(args.norad.trim())) qs.set("norad", args.norad.trim());
        if (layer === "satellites" && typeof args.group === "string" && (GODSEYE_SAT_GROUPS as readonly string[]).includes(args.group)) qs.set("group", args.group);
        qs.set("limit", String(Math.min(Math.max(Math.round(limit ?? (consoleLayer ? 10 : 50)), 1), 500)));
        // The keyed console layers go to EarthMind with the user's MIND key (our own service; MIND debounces the read per
        // minute, so the charge above is not doubled).
        const r = await getJson(`${base}/api/godseye/${layer}?${qs.toString()}`, ctx.signal, keyedLayer && mindKey ? { "X-MIND-Key": mindKey } : {});
        const d = (r.data ?? {}) as { count?: unknown; items?: unknown; source?: unknown; fetched_at?: unknown; error?: unknown; summary?: { kp?: unknown; storm_level?: unknown } };
        const where = place ? ` near ${place.label ?? `${place.lat.toFixed(3)},${place.lng.toFixed(3)}`}` : " worldwide";
        const head = `layer ${layer}${where}: ${typeof d.count === "number" ? d.count : Array.isArray(d.items) ? d.items.length : "?"} items, source ${String(d.source ?? "unknown")}, fetched_at ${String(d.fetched_at ?? "unknown")}${d.error ? `, feed error: ${String(d.error).slice(0, 200)}` : ""}` +
          (layer === "ships" ? "\nNOTE: ships is a static reference list of ports and chokepoints, NOT live vessel positions. Do not call it live traffic." : "") +
          (layer === "space-weather" && d.summary ? `\nsummary: kp ${String(d.summary.kp ?? "?")}, storm level ${String(d.summary.storm_level ?? "?")}` : "") +
          "\nunits: alt_m metres (negative = depth), speed m/s, props.distance_km from the place.";
        const { shown, withheld } = quote(`God's Eye ${layer}${where}`, r.text);
        const meta = { status: r.status, layer, place, count: d.count, withheld, view: godsEyeViewUrl(base, consoleLayer ? [] : [layer], place),
          ...(m?.status === 200 ? { credits_charged: m.data.charged ?? 0, credits_balance: m.data.balance } : {}) };
        if (r.status >= 400) return { ok: false, output: `gods_eye: ${layer} HTTP ${r.status}\n${shown}`, meta };
        return ok(`${head}\nview: ${meta.view}\n${shown}`, meta);
      } catch (e) {
        return fail(`gods_eye: ${errMsg(e)}`, { retry: "safe", next: "try action health to see which feeds are up" });
      }
    },
  };
}
