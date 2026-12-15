// Where a local Daebot (desktop app, terminal) reaches hosted Daebot for sync, shared threads, presence and key-scope upgrades.
// Primary is daebot.m-i-n-d.ai: the same Render service as daebot.live, on MIND's own domain, which network filters that block
// daebot.live (eero Advanced Security, Dec 2026) let through. daebot.live stays a fallback, used only when the primary cannot be reached.
// DAEBOT_SYNC_URL pins one URL and turns the fallback off (sandbox, tests, self-hosted).
export const CLOUD_URL = "https://daebot.m-i-n-d.ai";
export const CLOUD_FALLBACK_URL = "https://daebot.live";

export function cloudUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.DAEBOT_SYNC_URL ?? "").trim().replace(/\/+$/, "") || CLOUD_URL;
}

/** Other origins to try, in order, when cloudUrl() cannot be reached at all (DNS, TLS or connection failure). Empty when pinned. */
export function cloudFallbacks(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.DAEBOT_SYNC_URL ?? "").trim() ? [] : [CLOUD_FALLBACK_URL];
}
