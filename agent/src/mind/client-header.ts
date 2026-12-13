// X-MIND-Client: tells MIND which Daebot surface made a call, so MIND's integration scoreboard can count Daebot's users and calls
// (MINDapp backend/services/client_attribution.py records it per key per day in api_key_usage.clients.<name> and on the key as
// last_client / last_client_version). Value: "<surface>@<version>", e.g. "daebot-web@0.3.98".
//
//   daebot-web       hosted Daebot (daebot.live, sandbox.daebot.live): HOSTED=1 / --hosted
//   daebot-desktop   the desktop app's engine (the launcher sets DAEBOT_DESKTOP_PID) and the desktop app's own calls
//   daebot-cli       the terminal (`daebot`, `daebot run`)
//   daebot-engineer  calls made inside withMindClient("daebot-engineer", ...) (the portal engineer's own work)
//
// ONE choke point: installMindClientHeader() wraps globalThis.fetch once at start, and adds the header to requests whose host is MIND
// (m-i-n-d.ai, any *.m-i-n-d.ai, or the configured MIND_BASE_URL origin) when the caller did not set one. Every MIND call site in
// Daebot (developer API, hosted MCP, LLM proxy, audio, usage, apps, OAuth) is covered without touching each one, and new call sites are
// covered automatically. Nothing else changes: other hosts get the request untouched, and the header carries no user data.
import { AsyncLocalStorage } from "node:async_hooks";

export type DaebotSurface = "daebot-web" | "daebot-desktop" | "daebot-cli" | "daebot-engineer";
export const HEADER = "X-MIND-Client";

const override = new AsyncLocalStorage<DaebotSurface>();
const INSTALLED = Symbol.for("daebot.mindClientHeader");

/** Which surface this process is. Hosted wins (a server never has a desktop parent), then the desktop app's engine, else the terminal. */
export function surfaceFor(o: { hosted: boolean; env?: NodeJS.ProcessEnv }): DaebotSurface {
  if (o.hosted) return "daebot-web";
  const env = o.env ?? process.env;
  if ((env.DAEBOT_DESKTOP_PID ?? "").trim()) return "daebot-desktop";
  return "daebot-cli";
}

/** "daebot-web@0.3.98". A version MIND would reject (it accepts [0-9][0-9A-Za-z.+_-]{0,31}) is left off rather than sent malformed. */
export function clientValue(surface: DaebotSurface, version: string | undefined): string {
  const v = (version ?? "").trim();
  return /^[0-9][0-9A-Za-z.+_-]{0,31}$/.test(v) ? `${surface}@${v}` : surface;
}

/** Is this URL a MIND endpoint? m-i-n-d.ai and its subdomains always; plus the configured MIND base URL's origin (a dev or self-hosted MIND). */
export function isMindUrl(url: string | URL, mindBaseUrl?: string): boolean {
  let u: URL;
  try { u = typeof url === "string" ? new URL(url) : url; } catch { return false; }
  const h = u.hostname.toLowerCase();
  if (h === "m-i-n-d.ai" || h.endsWith(".m-i-n-d.ai")) return true;
  if (!mindBaseUrl) return false;
  try { return new URL(mindBaseUrl).origin === u.origin; } catch { return false; }
}

/** Runs fn with every MIND call inside it (including awaited work) attributed to `surface` instead of the process surface. */
export function withMindClient<T>(surface: DaebotSurface, fn: () => T): T {
  return override.run(surface, fn);
}

function urlOf(input: Parameters<typeof fetch>[0]): string | undefined {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return (input as Request)?.url;
}

/**
 * Wraps a fetch so MIND requests carry X-MIND-Client. A header the caller set is never overwritten. Never throws on its own:
 * anything it cannot read goes to the original fetch untouched.
 */
export function withClientHeader(base: typeof fetch, o: { surface: DaebotSurface; version?: string; mindBaseUrl?: string }): typeof fetch {
  const wrapped = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    let next = init;
    try {
      const url = urlOf(input);
      if (url && isMindUrl(url, o.mindBaseUrl)) {
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
        if (!headers.has(HEADER)) {
          headers.set(HEADER, clientValue(override.getStore() ?? o.surface, o.version));
          next = { ...init, headers };
        }
      }
    } catch { next = init; }
    return base(input, next);
  }) as typeof fetch;
  return wrapped;
}

/** Installs the wrapper on globalThis.fetch once per process (a second call is a no-op). Returns the value it sends. */
export function installMindClientHeader(o: { hosted: boolean; version?: string; mindBaseUrl?: string; env?: NodeJS.ProcessEnv }): string {
  const surface = surfaceFor(o);
  const g = globalThis as typeof globalThis & { [INSTALLED]?: string };
  if (g[INSTALLED]) return g[INSTALLED]!;
  globalThis.fetch = withClientHeader(globalThis.fetch.bind(globalThis), { surface, version: o.version, mindBaseUrl: o.mindBaseUrl });
  g[INSTALLED] = clientValue(surface, o.version);
  return g[INSTALLED]!;
}
