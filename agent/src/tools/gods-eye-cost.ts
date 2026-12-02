// What a gods_eye call costs in MIND credits, for the permission card (Allow once / Always allow / Deny) and the tool.
// The prices live in MIND (GET /developer/v1/godseye/pricing); these are the defaults shown until MIND has answered once.
// Only two actions cost anything: a live layer read and opening the photoreal 3D world from a view link. osint and health are free.

export interface GodsEyePrices { photoreal: number; layer: number }

const state: { prices: GodsEyePrices; balance?: number; balanceAt?: number } = { prices: { photoreal: 0.5, layer: 0.02 } };

export function godsEyePrices(): GodsEyePrices { return state.prices; }

export function setGodsEyePrices(p: Partial<GodsEyePrices>): void {
  const ok = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
  state.prices = { photoreal: ok(p.photoreal) ? p.photoreal : state.prices.photoreal, layer: ok(p.layer) ? p.layer : state.prices.layer };
}

/** The last MIND balance a God's Eye charge reported (shown on the card; never older than 10 minutes). */
export function noteGodsEyeBalance(b: unknown, now = Date.now()): void {
  if (typeof b === "number" && Number.isFinite(b)) { state.balance = b; state.balanceAt = now; }
}

export function godsEyeBalance(now = Date.now()): number | undefined {
  return state.balanceAt !== undefined && now - state.balanceAt < 10 * 60_000 ? state.balance : undefined;
}

const fmt = (n: number): string => (Math.round(n * 1000) / 1000).toString();

/** The card's cost line for this call, or undefined when the call is free. */
export function godsEyeCost(args: Record<string, unknown>): string | undefined {
  const p = state.prices;
  if (args.action === "layer") return `${fmt(p.layer)} MIND credits for this live read (at most once a minute per layer). Opening the 3D world costs ${fmt(p.photoreal)} credits per session.`;
  if (args.action === "view") return `${fmt(p.photoreal)} MIND credits each time the photoreal 3D world is opened from this link. Live layers ${fmt(p.layer)} credits per read.`;
  return undefined;
}

export const GODS_EYE_SUMMARY = (): string =>
  `God's Eye uses MIND credits: about ${fmt(state.prices.photoreal)} per 3D session and ${fmt(state.prices.layer)} per live layer read.`;
