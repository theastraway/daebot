// gods_eye: live world intel from EarthMind's God's Eye API (EarthMind combines our Osiris fork and God's Eye View,
// both MIT). Layers: what is flying, sailing or orbiting near a place, earthquakes, fires, public cameras, news and
// space weather; plus OSINT lookups (whois, dns, ip, sanctions, cve) and a deep link that shows a place on the globe.
// Every request goes through the same SSRF guard as web_fetch, and every answer is quoted as untrusted third-party data.
import type { Tool } from "../types.ts";
import { createSafeFetch, SsrfError, type Resolver, type Transport } from "../mcpconnect/ssrf.ts";
import { cap, errMsg, fail, ok } from "./util.ts";
import { quoteUntrusted } from "./untrusted.ts";
import { screenUntrustedText, withScreenNotice } from "./text-screen.ts";

export const GODSEYE_DEFAULT_URL = "https://earthmind-demo.vercel.app";
export const GODSEYE_LAYERS = ["flights", "ships", "satellites", "quakes", "fires", "cameras", "news", "space-weather"] as const;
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

  async function getJson(url: string, signal?: AbortSignal): Promise<{ status: number; data: unknown; text: string }> {
    const t = AbortSignal.timeout(TIMEOUT_MS);
    const res = await net(url, { method: "GET", headers: { "User-Agent": UA, Accept: "application/json" }, redirects: "public", signal: signal ? AbortSignal.any([signal, t]) : t });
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
        "action osint: kind whois|dns|ip|sanctions|cve with q (a domain, IP, name or CVE id). " +
        "action view: a link that opens EarthMind's world at the place with the given layers on (globe:true for the whole-Earth globe); hand it to the user or open it with the browser tool when they ask to see it. " +
        "action health: which feeds are up. Report only what the tool returned, with its source and fetched_at time.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: [...ACTIONS] },
          layer: { type: "string", enum: [...GODSEYE_LAYERS] },
          layers: { type: "array", items: { type: "string", enum: [...GODSEYE_LAYERS] }, description: "view: layers to switch on" },
          place: { type: "string", description: "a place name, used when lat/lng are not given" },
          lat: { type: "number" },
          lng: { type: "number" },
          radius_km: { type: "number" },
          limit: { type: "number" },
          kind: { type: "string", enum: [...GODSEYE_OSINT] },
          group: { type: "string", enum: [...GODSEYE_SAT_GROUPS], description: "satellites: which set (default visual)" },
          globe: { type: "boolean", description: "view: open the whole-Earth globe" },
          q: { type: "string", description: "osint: the domain, IP, name or CVE id" },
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
            .map(String).filter((l) => (GODSEYE_LAYERS as readonly string[]).includes(l));
          const place = await placeFrom(args, ctx.signal);
          if (typeof place === "string") return fail(place);
          const url = godsEyeViewUrl(base, layers.length ? layers : ["flights", "quakes"], place, args.globe === true);
          return ok(`God's Eye view${place?.label ? ` of ${place.label}` : ""}: ${url}`, { url, place });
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
        const qs = new URLSearchParams();
        if (place) { qs.set("lat", String(place.lat)); qs.set("lng", String(place.lng)); }
        const radius = num(args.radius_km), limit = num(args.limit);
        qs.set("radius_km", String(Math.min(Math.max(radius ?? 100, 1), layer === "flights" ? FLIGHTS_MAX_KM : 20_000)));
        if (layer === "satellites" && typeof args.group === "string" && (GODSEYE_SAT_GROUPS as readonly string[]).includes(args.group)) qs.set("group", args.group);
        qs.set("limit", String(Math.min(Math.max(Math.round(limit ?? 50), 1), 500)));
        const r = await getJson(`${base}/api/godseye/${layer}?${qs.toString()}`, ctx.signal);
        const d = (r.data ?? {}) as { count?: unknown; items?: unknown; source?: unknown; fetched_at?: unknown; error?: unknown; summary?: { kp?: unknown; storm_level?: unknown } };
        const where = place ? ` near ${place.label ?? `${place.lat.toFixed(3)},${place.lng.toFixed(3)}`}` : " worldwide";
        const head = `layer ${layer}${where}: ${typeof d.count === "number" ? d.count : Array.isArray(d.items) ? d.items.length : "?"} items, source ${String(d.source ?? "unknown")}, fetched_at ${String(d.fetched_at ?? "unknown")}${d.error ? `, feed error: ${String(d.error).slice(0, 200)}` : ""}` +
          (layer === "ships" ? "\nNOTE: ships is a static reference list of ports and chokepoints, NOT live vessel positions. Do not call it live traffic." : "") +
          (layer === "space-weather" && d.summary ? `\nsummary: kp ${String(d.summary.kp ?? "?")}, storm level ${String(d.summary.storm_level ?? "?")}` : "") +
          "\nunits: alt_m metres (negative = depth), speed m/s, props.distance_km from the place.";
        const { shown, withheld } = quote(`God's Eye ${layer}${where}`, r.text);
        const meta = { status: r.status, layer, place, count: d.count, withheld, view: godsEyeViewUrl(base, [layer], place) };
        if (r.status >= 400) return { ok: false, output: `gods_eye: ${layer} HTTP ${r.status}\n${shown}`, meta };
        return ok(`${head}\nview: ${meta.view}\n${shown}`, meta);
      } catch (e) {
        return fail(`gods_eye: ${errMsg(e)}`, { retry: "safe", next: "try action health to see which feeds are up" });
      }
    },
  };
}
