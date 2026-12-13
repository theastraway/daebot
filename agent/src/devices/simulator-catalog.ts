// The Simulator tab's device browser: every simulator this Mac has, its OS runtime and platform, and the current Apple lineup
// for each installed runtime (the newest model of each product line). Pure: it parses `xcrun simctl list -j devices runtimes
// devicetypes` and never spawns anything. The tab is global to the user's Mac, never tied to a chat.

export type SimPlatform = "iphone" | "ipad" | "watch" | "tv" | "vision" | "other";

export const PLATFORM_ORDER: SimPlatform[] = ["iphone", "ipad", "watch", "tv", "vision", "other"];
export const PLATFORM_LABEL: Record<SimPlatform, string> = {
  iphone: "iPhone", ipad: "iPad", watch: "Apple Watch", tv: "Apple TV", vision: "Apple Vision Pro", other: "Other",
};

export interface CatRuntime { id: string; name: string; version: string; build: string; os: string; available: boolean }
export interface CatDevice {
  udid: string; name: string; state: string; platform: SimPlatform;
  runtime: string; os: string; typeId: string; available: boolean;
}
export interface CatLineup {
  platform: SimPlatform; typeId: string; typeName: string; runtime: string; os: string;
  /** The existing simulator of this model on this runtime (a booted one first). Absent = not added yet. */
  udid?: string; state?: string;
}
export interface SimCatalog {
  available: boolean;
  note: string;
  /** Install step when no iOS runtime is installed. Never acted on without the user's click. */
  hint?: string;
  runtimes: CatRuntime[];
  devices: CatDevice[];
  lineup: CatLineup[];
  iosRuntime: boolean;
  idb: boolean;
  /** "catalog" = full JSON from this engine; "list" = an older Mac app answered with plain lines (no lineup, no Add). */
  source: "catalog" | "list";
}

export const MSG_NO_IOS_RUNTIME = "No iOS Simulator runtime is installed. Install one in Xcode > Settings > Components (about 8 GB), or run `xcodebuild -downloadPlatform iOS` in Terminal.";

const UDID_RE = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
export const TYPE_ID_RE = /^com\.apple\.CoreSimulator\.SimDeviceType\.[A-Za-z0-9._-]{1,120}$/;
export const RUNTIME_ID_RE = /^com\.apple\.CoreSimulator\.SimRuntime\.[A-Za-z0-9._-]{1,120}$/;

const s = (v: unknown, max = 120): string => (typeof v === "string" ? v.slice(0, max) : "");

/** iPhone / iPad / Watch / TV / Vision from a device type's productFamily, else from its name or runtime. */
export function platformOf(family: string, name = "", runtime = ""): SimPlatform {
  const f = family.toLowerCase();
  if (f === "iphone") return /ipod/i.test(name) ? "other" : "iphone";
  if (f === "ipad") return "ipad";
  if (f.includes("watch")) return "watch";
  if (f.includes("tv")) return "tv";
  if (f.includes("vision")) return "vision";
  if (/^iPhone\b/.test(name)) return "iphone";
  if (/^iPad\b/.test(name)) return "ipad";
  if (/Watch/.test(name) || /watchOS/i.test(runtime)) return "watch";
  if (/Apple TV/.test(name) || /tvOS/i.test(runtime)) return "tv";
  if (/Vision/.test(name) || /xrOS|visionOS/i.test(runtime)) return "vision";
  if (/iOS/.test(runtime)) return "iphone";
  return "other";
}

/** "com.apple.CoreSimulator.SimRuntime.iOS-26-5" → "iOS 26.5". */
export function osFromRuntimeId(id: string): string {
  const m = /SimRuntime\.([A-Za-z]+)-(\d+(?:-\d+)*)$/.exec(id);
  if (!m) return id.replace(/^com\.apple\.CoreSimulator\.SimRuntime\./, "");
  const os = m[1] === "xrOS" ? "visionOS" : m[1];
  return `${os} ${m[2].replace(/-/g, ".")}`;
}

function verNum(v: string): number {
  const p = v.split(".").map((x) => Number.parseInt(x, 10) || 0);
  return (p[0] ?? 0) * 1e6 + (p[1] ?? 0) * 1e3 + (p[2] ?? 0);
}

/** A model's product line: its name without the model number and the chip or generation, so "iPhone 17 Pro" and "iPhone 16 Pro" share a line. */
export function productLine(name: string): string {
  const noParens = name.replace(/\s*\((?:M\d+[^)]*|A\d+[^)]*|\d+(?:st|nd|rd|th) generation)\)/gi, "");
  return noParens.split(/\s+/).map((t) => (/^\d+[a-z]?$/.test(t) ? `#${t.replace(/^\d+/, "")}` : t)).join(" ").trim();
}

/** Memory or resolution variants of a model (e.g. "(16GB)", "(at 1080p)") are never part of the lineup. */
function isVariant(name: string): boolean {
  return /\(\d+GB\)|\(at [^)]*\)/i.test(name);
}

interface DevType { id: string; name: string; family: string; min: number }

/**
 * The current Apple lineup a runtime supports: per product line its newest model, keeping only lines whose newest model came
 * with one of the two newest OS generations that runtime's models were introduced with. On iOS 26 that is the iPhone 17 family
 * and Air, the iPad Pro (M5), iPad Air (M4), iPad mini (A17 Pro) and iPad (A16): the set Xcode creates by default.
 */
export function lineupTypes(supported: DevType[]): DevType[] {
  const byFamily = new Map<string, DevType[]>();
  for (const t of supported) {
    if (isVariant(t.name) || /ipod/i.test(t.name)) continue;
    const list = byFamily.get(t.family) ?? [];
    list.push(t);
    byFamily.set(t.family, list);
  }
  const out: DevType[] = [];
  for (const list of byFamily.values()) {
    const newest = new Map<string, DevType>();
    for (const t of list) {
      const k = productLine(t.name);
      const cur = newest.get(k);
      if (!cur || t.min > cur.min || (t.min === cur.min && t.name.localeCompare(cur.name, "en", { numeric: true }) > 0)) newest.set(k, t);
    }
    const majors = [...new Set(list.map((t) => Math.floor(t.min / 1e6)))].sort((a, b) => b - a).slice(0, 2);
    const keep = [...newest.values()].filter((t) => majors.includes(Math.floor(t.min / 1e6)));
    keep.sort((a, b) => Math.floor(b.min / 1e6) - Math.floor(a.min / 1e6) || list.indexOf(a) - list.indexOf(b));
    out.push(...keep);
  }
  return out;
}

/** The OS platform of a runtime ("iOS", "watchOS", "tvOS", "xrOS"), from its fields or identifier. */
function runtimeOs(o: Record<string, unknown>): string {
  const p = s(o.platform, 20);
  if (p) return p;
  const m = /SimRuntime\.([A-Za-z]+)-/.exec(s(o.identifier, 200));
  return m ? m[1] : "";
}

/** `simctl list -j devices runtimes devicetypes` → the catalog. Throws on invalid JSON. */
export function buildCatalog(raw: string, o: { idb?: boolean } = {}): SimCatalog {
  const j = JSON.parse(raw) as { devices?: unknown; runtimes?: unknown; devicetypes?: unknown };
  const types = new Map<string, DevType>();
  if (Array.isArray(j.devicetypes)) {
    for (const t of j.devicetypes) {
      if (!t || typeof t !== "object") continue;
      const r = t as Record<string, unknown>;
      const id = s(r.identifier, 200);
      if (!TYPE_ID_RE.test(id)) continue;
      types.set(id, { id, name: s(r.name) || id, family: s(r.productFamily, 40), min: verNum(s(r.minRuntimeVersionString, 30) || "0") });
    }
  }
  const runtimes: CatRuntime[] = [];
  const supportedBy = new Map<string, DevType[]>();
  const osOf = new Map<string, string>();
  if (Array.isArray(j.runtimes)) {
    for (const r of j.runtimes) {
      if (!r || typeof r !== "object") continue;
      const x = r as Record<string, unknown>;
      const id = s(x.identifier, 200);
      if (!RUNTIME_ID_RE.test(id)) continue;
      const name = s(x.name) || osFromRuntimeId(id);
      const available = x.isAvailable !== false && x.available !== false;
      runtimes.push({ id, name, version: s(x.version, 30), build: s(x.buildversion, 30), os: runtimeOs(x), available });
      osOf.set(id, name);
      const sup: DevType[] = [];
      if (Array.isArray(x.supportedDeviceTypes)) {
        for (const st of x.supportedDeviceTypes) {
          const tid = st && typeof st === "object" ? s((st as Record<string, unknown>).identifier, 200) : "";
          const t = types.get(tid) ?? (TYPE_ID_RE.test(tid) ? { id: tid, name: s((st as Record<string, unknown>).name) || tid, family: s((st as Record<string, unknown>).productFamily, 40), min: 0 } : undefined);
          if (t) sup.push(t);
        }
      }
      supportedBy.set(id, sup);
    }
  }
  const devices: CatDevice[] = [];
  const groups = j.devices && typeof j.devices === "object" ? j.devices as Record<string, unknown> : {};
  for (const [runtime, list] of Object.entries(groups)) {
    if (!Array.isArray(list) || !RUNTIME_ID_RE.test(runtime)) continue;
    for (const d of list) {
      if (!d || typeof d !== "object") continue;
      const x = d as Record<string, unknown>;
      if (typeof x.udid !== "string" || !UDID_RE.test(x.udid)) continue;
      const typeId = s(x.deviceTypeIdentifier, 200);
      const name = s(x.name, 80) || x.udid;
      devices.push({
        udid: x.udid.toUpperCase(), name, state: s(x.state, 20) || "Shutdown",
        platform: platformOf(types.get(typeId)?.family ?? "", name, runtime),
        runtime, os: osOf.get(runtime) ?? osFromRuntimeId(runtime), typeId, available: x.isAvailable !== false,
      });
      if (devices.length >= 400) break;
    }
  }
  // The lineup: the newest available runtime of each OS (iOS, watchOS, tvOS, visionOS).
  const newestRt = new Map<string, CatRuntime>();
  for (const r of runtimes) {
    if (!r.available) continue;
    const cur = newestRt.get(r.os);
    if (!cur || verNum(r.version) > verNum(cur.version)) newestRt.set(r.os, r);
  }
  const lineup: CatLineup[] = [];
  for (const r of newestRt.values()) {
    for (const t of lineupTypes(supportedBy.get(r.id) ?? [])) {
      const mine = devices.filter((d) => d.runtime === r.id && d.typeId === t.id && d.available);
      // The stock device (named after its model) stands for the model; a custom-named copy (e.g. "My Test Phone") stays in All simulators.
      const stock = mine.filter((d) => d.name === t.name);
      const hit = stock.find((d) => d.state === "Booted") ?? stock[0] ?? mine.find((d) => d.state === "Booted") ?? mine[0];
      lineup.push({
        platform: platformOf(t.family, t.name, r.id), typeId: t.id, typeName: t.name, runtime: r.id, os: r.name,
        ...(hit ? { udid: hit.udid, state: hit.state } : {}),
      });
    }
  }
  lineup.sort((a, b) => PLATFORM_ORDER.indexOf(a.platform) - PLATFORM_ORDER.indexOf(b.platform));
  const iosRuntime = runtimes.some((r) => r.available && (r.os === "iOS" || /^iOS\b/.test(r.name)));
  return {
    available: true,
    note: iosRuntime ? "Simulators on this Mac." : MSG_NO_IOS_RUNTIME,
    ...(iosRuntime ? {} : { hint: MSG_NO_IOS_RUNTIME }),
    runtimes, devices, lineup, iosRuntime, idb: !!o.idb, source: "catalog",
  };
}

/** An older Mac app answers the relay's `list` with lines ("<udid>  <state>  <name>  <runtime>"): devices only, no lineup. */
export function catalogFromList(rows: { udid: string; state: string; name: string; runtime: string }[]): SimCatalog {
  const devices: CatDevice[] = rows.filter((r) => UDID_RE.test(r.udid)).slice(0, 400).map((r) => ({
    udid: r.udid.toUpperCase(), name: r.name.slice(0, 80), state: r.state.slice(0, 20),
    platform: platformOf("", r.name, r.runtime), runtime: r.runtime.slice(0, 200),
    os: RUNTIME_ID_RE.test(r.runtime) ? osFromRuntimeId(r.runtime) : r.runtime.slice(0, 40), typeId: "", available: true,
  }));
  return {
    available: true, note: "Update the Daebot Mac app to add Apple devices and see the current lineup here.",
    runtimes: [], devices, lineup: [], iosRuntime: true, idb: false, source: "list",
  };
}

/** A catalog that came back from a Mac over the relay: re-validated field by field before the web tab sees it. */
export function sanitizeCatalog(v: unknown): SimCatalog | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const plat = (p: unknown): SimPlatform => (PLATFORM_ORDER.includes(p as SimPlatform) ? p as SimPlatform : "other");
  const devices: CatDevice[] = (Array.isArray(o.devices) ? o.devices : []).slice(0, 400).flatMap((d): CatDevice[] => {
    if (!d || typeof d !== "object") return [];
    const x = d as Record<string, unknown>;
    if (typeof x.udid !== "string" || !UDID_RE.test(x.udid)) return [];
    return [{
      udid: x.udid.toUpperCase(), name: s(x.name, 80) || x.udid, state: s(x.state, 20) || "Shutdown", platform: plat(x.platform),
      runtime: s(x.runtime, 200), os: s(x.os, 40), typeId: TYPE_ID_RE.test(s(x.typeId, 200)) ? s(x.typeId, 200) : "", available: x.available !== false,
    }];
  });
  const runtimes: CatRuntime[] = (Array.isArray(o.runtimes) ? o.runtimes : []).slice(0, 60).flatMap((r): CatRuntime[] => {
    if (!r || typeof r !== "object") return [];
    const x = r as Record<string, unknown>;
    if (!RUNTIME_ID_RE.test(s(x.id, 200))) return [];
    return [{ id: s(x.id, 200), name: s(x.name, 40), version: s(x.version, 30), build: s(x.build, 30), os: s(x.os, 20), available: x.available !== false }];
  });
  const lineup: CatLineup[] = (Array.isArray(o.lineup) ? o.lineup : []).slice(0, 80).flatMap((l): CatLineup[] => {
    if (!l || typeof l !== "object") return [];
    const x = l as Record<string, unknown>;
    if (!TYPE_ID_RE.test(s(x.typeId, 200)) || !RUNTIME_ID_RE.test(s(x.runtime, 200))) return [];
    const udid = typeof x.udid === "string" && UDID_RE.test(x.udid) ? x.udid.toUpperCase() : undefined;
    return [{ platform: plat(x.platform), typeId: s(x.typeId, 200), typeName: s(x.typeName, 80), runtime: s(x.runtime, 200), os: s(x.os, 40), ...(udid ? { udid, state: s(x.state, 20) || "Shutdown" } : {}) }];
  });
  const iosRuntime = o.iosRuntime !== false;
  return {
    available: o.available !== false, note: s(o.note, 300), ...(typeof o.hint === "string" ? { hint: s(o.hint, 300) } : {}),
    runtimes, devices, lineup, iosRuntime, idb: o.idb === true, source: "catalog",
  };
}
