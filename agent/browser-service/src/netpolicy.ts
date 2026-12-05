// What a hosted browser may connect to. Every request Chromium makes goes through the egress proxy (egress.ts),
// which resolves the name itself and refuses any address below: loopback, the Render private network (10/8 and the
// other RFC 1918 ranges), link-local (169.254.169.254 is the cloud metadata address), CGNAT, multicast, reserved,
// and the IPv6 equivalents, including IPv4 addresses hidden inside IPv6 (::ffff:10.0.0.1, 64:ff9b::a00:1).
// Pure functions only, so the security tests run without a browser or a network.

import { isIP } from "node:net";

const V4_BLOCKED: readonly [string, number][] = [
  ["0.0.0.0", 8],        // "this network"
  ["10.0.0.0", 8],       // private (Render private network)
  ["100.64.0.0", 10],    // carrier-grade NAT
  ["127.0.0.0", 8],      // loopback
  ["169.254.0.0", 16],   // link-local, cloud metadata
  ["172.16.0.0", 12],    // private
  ["192.0.0.0", 24],     // IETF protocol assignments
  ["192.0.2.0", 24],     // TEST-NET-1
  ["192.88.99.0", 24],   // 6to4 relay
  ["192.168.0.0", 16],   // private
  ["198.18.0.0", 15],    // benchmarking
  ["198.51.100.0", 24],  // TEST-NET-2
  ["203.0.113.0", 24],   // TEST-NET-3
  ["224.0.0.0", 4],      // multicast
  ["240.0.0.0", 4],      // reserved, broadcast
];

function v4ToInt(ip: string): number | undefined {
  const parts = ip.split(".");
  if (parts.length !== 4) return undefined;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return undefined;
    const v = Number(p);
    if (v > 255) return undefined;
    n = n * 256 + v;
  }
  return n >>> 0;
}

const V4_RANGES = V4_BLOCKED.map(([base, bits]) => {
  const b = v4ToInt(base)!;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return { net: (b & mask) >>> 0, mask };
});

export function isBlockedIPv4(ip: string): boolean {
  const n = v4ToInt(ip);
  if (n === undefined) return true; // not a clean dotted quad: refuse
  return V4_RANGES.some((r) => ((n & r.mask) >>> 0) === r.net);
}

/** Eight 16-bit groups, or undefined when the text is not an IPv6 address. Handles :: and a dotted IPv4 tail. */
export function expandIPv6(ip: string): number[] | undefined {
  let s = ip.trim().toLowerCase();
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  if (isIP(s) !== 6) return undefined;
  const lastColon = s.lastIndexOf(":");
  const maybeV4 = s.slice(lastColon + 1);
  if (maybeV4.includes(".")) {
    const n = v4ToInt(maybeV4);
    if (n === undefined) return undefined;
    s = `${s.slice(0, lastColon + 1)}${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const need = 8;
  const halves = s.split("::");
  if (halves.length > 2) return undefined;
  const head = halves[0] ? halves[0].split(":").filter((x) => x !== "") : [];
  const back = halves.length === 2 && halves[1] ? halves[1].split(":").filter((x) => x !== "") : [];
  const fill = halves.length === 2 ? need - head.length - back.length : 0;
  if (fill < 0) return undefined;
  const groups = [...head, ...Array(fill).fill("0"), ...back].map((g) => parseInt(g, 16));
  if (groups.length !== need || groups.some((g) => !Number.isFinite(g) || g < 0 || g > 0xffff)) return undefined;
  return groups;
}

function v4FromGroups(hi: number, lo: number): string {
  return `${hi >>> 8}.${hi & 0xff}.${lo >>> 8}.${lo & 0xff}`;
}

export function isBlockedIPv6(ip: string): boolean {
  const g = expandIPv6(ip);
  if (!g) return true;
  const allZero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  if (allZero(0, 8)) return true;                                   // ::
  if (allZero(0, 7) && g[7] === 1) return true;                     // ::1
  if (allZero(0, 5) && g[5] === 0xffff) return isBlockedIPv4(v4FromGroups(g[6], g[7])); // ::ffff:a.b.c.d (mapped)
  if (allZero(0, 6)) return isBlockedIPv4(v4FromGroups(g[6], g[7])); // ::a.b.c.d (compatible, deprecated)
  if (g[0] === 0x64 && g[1] === 0xff9b && allZero(2, 6)) return isBlockedIPv4(v4FromGroups(g[6], g[7])); // NAT64
  if (g[0] === 0x2002) return isBlockedIPv4(v4FromGroups(g[1], g[2])); // 6to4 wraps an IPv4 address
  if ((g[0] & 0xfe00) === 0xfc00) return true;                      // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true;                      // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true;                      // fec0::/10 site-local (deprecated)
  if ((g[0] & 0xff00) === 0xff00) return true;                      // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;              // documentation
  if (g[0] === 0x0100 && allZero(1, 4)) return true;                // 100::/64 discard
  if (g[0] === 0x2001 && g[1] < 0x0200) return true;                // 2001::/23 IETF special (Teredo, ORCHID, benchmarking)
  return false;
}

/** true when a connection to this literal address must be refused. Anything that is not an IP literal is refused too. */
export function isBlockedAddress(ip: string): boolean {
  const s = ip.trim().replace(/^\[|\]$/g, "");
  const kind = isIP(s.split("%")[0]);
  if (kind === 4) return isBlockedIPv4(s);
  if (kind === 6) return isBlockedIPv6(s);
  return true;
}

const BAD_SUFFIX = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|private|onion|test|invalid|example|arpa)$/i;

/** Names refused before any DNS lookup: single-label names (Render private hostnames such as "mindapp"), .local, .internal and friends. */
export function hostnameRefused(host: string): string | undefined {
  const h = host.trim().toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (!h) return "empty host";
  if (isIP(h.split("%")[0])) return isBlockedAddress(h) ? "a private or reserved address" : undefined;
  if (h.length > 253 || !/^[a-z0-9.-]+$/.test(h)) return "not a valid public host name";
  if (!h.includes(".")) return "a single-label (internal) host name";
  if (BAD_SUFFIX.test(h)) return "an internal or reserved host name";
  if (/^metadata\./.test(h)) return "a cloud metadata host name";
  return undefined;
}

/** Ports a hosted browser never connects to: mail (spam relay) and a few internal admin ports. */
const REFUSED_PORTS = new Set([0, 25, 465, 587, 2525, 6379, 11211, 2375, 2376, 5432, 3306, 27017, 9200]);

export function portRefused(port: number): boolean {
  return !Number.isInteger(port) || port < 1 || port > 65535 || REFUSED_PORTS.has(port);
}

export type Lookup = (host: string) => Promise<{ address: string; family: number }[]>;

export type Vetted = { ok: true; address: string; family: number } | { ok: false; reason: string };

/**
 * Decide whether host:port may be reached, resolving the name once. EVERY resolved address must be public, and the
 * caller connects to the returned address (never re-resolves), so a rebinding answer cannot slip a private address in.
 */
export async function vetTarget(host: string, port: number, lookup: Lookup): Promise<Vetted> {
  if (portRefused(port)) return { ok: false, reason: `port ${port} is not allowed` };
  const why = hostnameRefused(host);
  if (why) return { ok: false, reason: `${host.slice(0, 80)} is ${why}` };
  const bare = host.trim().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const lit = isIP(bare);
  if (lit) return { ok: true, address: bare, family: lit };
  let addrs: { address: string; family: number }[];
  try { addrs = await lookup(bare); } catch { return { ok: false, reason: `could not resolve ${bare.slice(0, 80)}` }; }
  if (!addrs.length) return { ok: false, reason: `could not resolve ${bare.slice(0, 80)}` };
  const bad = addrs.find((a) => isBlockedAddress(a.address));
  if (bad) return { ok: false, reason: `${bare.slice(0, 80)} resolves to a private or reserved address` };
  const pick = addrs.find((a) => a.family === 4) ?? addrs[0];
  return { ok: true, address: pick.address, family: pick.family };
}
