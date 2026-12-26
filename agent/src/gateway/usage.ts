// The user menu's usage line and the one-click "Additional usage" switch.
// Both are MIND's: GET /developer/v1/usage reads the plan, the percent left, the reset date and the switch state;
// PUT /developer/v1/usage/additional flips it (MINDapp backend/routes/developer_routes.py dev_get_usage / dev_set_additional_usage;
// the switch is subscriptions.payg_overage_enabled, read at middleware/usage_tracker.py payg_extra_usage_active).
// Every call carries the signed-in user's own MIND key. Usage language only: the billing unit (credits) is never shown.
import { tierDisplayName } from "../provider/mind.ts";
import { mindBillingUrl, MIND_BILLING_URL } from "../mind-web.ts";
export { mindBillingUrl, MIND_BILLING_URL };

export interface AdditionalUsage {
  /** The switch can be offered and turned on right now (paid plan, live subscription, platform feature on). */
  available: boolean;
  enabled: boolean;
  /** Going past the limit is billed right now (enabled and eligible). */
  active: boolean;
  /** The platform feature is not switched on and this plan keeps going past its limit on its own; there is no switch. */
  automatic: boolean;
  /** MIND's own price line (cost basis), shown as given; null when MIND sends none. Never invented here. */
  rateNote: string | null;
  overflowUsd: number;
}

export type UsageState = "normal" | "low" | "empty" | "unlimited";

export type UsageView =
  | { source: "mind"; plan: string; planName: string; percentLeft: number | null; percentUsed: number | null; resetAt: string | null; state: UsageState; additional: AdditionalUsage; manageUrl: string }
  | { source: "own-key" }
  | { source: "owner" }
  | { source: "mind"; error: "unavailable" };

const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const clamp = (v: number): number => Math.max(0, Math.min(100, v));

/** What the menu shows from MIND's /usage body. Tolerates a missing or partial body (older MIND): the line just has less in it. */
export function usageFromMind(j: any, manageUrl = MIND_BILLING_URL): Extract<UsageView, { plan: string }> {
  const plan = typeof j?.plan === "string" && j.plan.trim() ? j.plan.trim() : "free";
  const unlimited = j?.unlimited === true;
  const used = n(j?.percent_used);
  const leftRaw = n(j?.percent_left) ?? (used === null ? null : 100 - used);
  const percentLeft = unlimited || leftRaw === null ? null : Math.round(clamp(leftRaw));
  const a = j?.additional_usage ?? {};
  const additional: AdditionalUsage = {
    available: a.available === true,
    enabled: a.enabled === true,
    active: a.active === true,
    automatic: a.automatic === true,
    rateNote: typeof a.rate_note === "string" && a.rate_note.trim() ? a.rate_note.trim().slice(0, 200) : null,
    overflowUsd: n(a.overflow_usd) ?? 0,
  };
  const state: UsageState = unlimited ? "unlimited" : percentLeft === null ? "normal" : percentLeft <= 0 ? "empty" : percentLeft <= 20 ? "low" : "normal";
  let resetAt: string | null = null;
  if (typeof j?.reset_at === "string" && !Number.isNaN(Date.parse(j.reset_at))) resetAt = new Date(j.reset_at).toISOString();
  return {
    source: "mind", plan, planName: tierDisplayName(plan, j?.tier_name), percentLeft,
    percentUsed: unlimited ? null : percentLeft === null ? null : 100 - percentLeft, resetAt, state, additional, manageUrl,
  };
}

export class UsageError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

const trim = (s: string): string => s.replace(/\/+$/, "");
const originOf = mindBillingUrl;

export async function fetchUsage(base: string, key: string, fetchImpl: typeof fetch = fetch): Promise<UsageView> {
  let res: Response;
  try { res = await fetchImpl(`${trim(base)}/usage`, { headers: { "X-API-Key": key, Accept: "application/json" }, signal: AbortSignal.timeout(10_000) }); }
  catch { return { source: "mind", error: "unavailable" }; }
  if (!res.ok) return { source: "mind", error: "unavailable" };
  return usageFromMind(await res.json().catch(() => ({})), originOf(base));
}

/** Flips Additional usage and returns the fresh view. MIND's refusals (not available yet, not a paid plan) become UsageError with a plain sentence. */
export async function setAdditional(base: string, key: string, enabled: boolean, fetchImpl: typeof fetch = fetch): Promise<UsageView> {
  let res: Response;
  try {
    res = await fetchImpl(`${trim(base)}/usage/additional`, {
      method: "PUT", headers: { "X-API-Key": key, Accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ enabled }), signal: AbortSignal.timeout(15_000),
    });
  } catch { throw new UsageError("Could not reach MIND. Try again in a moment.", 502); }
  if (res.status === 404) throw new UsageError("Additional usage is not available yet.", 409);
  if (res.status === 403) throw new UsageError("Additional usage needs a paid plan with an active subscription.", 409);
  if (res.status === 401) throw new UsageError("MIND did not accept your sign-in. Sign in again.", 401);
  if (!res.ok) throw new UsageError("MIND could not change Additional usage right now.", 502);
  return usageFromMind(await res.json().catch(() => ({})), originOf(base));
}


// ---------- in-app upgrade: the plan cards and Stripe Embedded Checkout in Daebot's Upgrade modal.
// MIND's GET /billing/plans, POST /billing/checkout and GET /billing/checkout/{id} (MINDapp routes/dev_billing_routes.py), with the
// signed-in user's own key. The checkout is MIND's normal subscription checkout rendered embedded, fulfilled by MIND's Stripe webhook.

export interface PlanCard { tier: string; name: string; price: number; interval: string; description: string; features: string[]; current: boolean; purchasable: boolean }
export interface PlansView { currentTier: string; currentName: string; paying: boolean; plans: PlanCard[]; publishableKey: string; manageUrl: string }

const str = (v: unknown, max = 200): string => (typeof v === "string" ? v.slice(0, max) : "");

async function mindCall(base: string, key: string, path: string, init: RequestInit, f: typeof fetch, notFound?: UsageError): Promise<any> {
  let res: Response;
  try {
    res = await f(`${trim(base)}${path}`, { ...init, headers: { "X-API-Key": key, Accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}) }, signal: AbortSignal.timeout(20_000) });
  } catch { throw new UsageError("Could not reach MIND. Try again in a moment.", 502); }
  const j: any = await res.json().catch(() => ({}));
  if (res.ok) return j;
  if (res.status === 401) throw new UsageError("MIND did not accept your sign-in. Sign in again.", 401);
  if (res.status === 404) throw notFound ?? new UsageError("Upgrading from Daebot is not available yet.", 409);
  const d = j?.detail;
  const msg = typeof d === "string" ? d : typeof d?.message === "string" ? d.message : "MIND could not start the upgrade right now.";
  throw new UsageError(msg.slice(0, 300), [400, 402, 409, 422].includes(res.status) ? res.status : 502);
}

export async function fetchPlans(base: string, key: string, f: typeof fetch = fetch): Promise<PlansView> {
  const j = await mindCall(base, key, "/billing/plans", { method: "GET" }, f);
  const plans: PlanCard[] = (Array.isArray(j?.plans) ? j.plans : []).slice(0, 12).map((p: any) => ({
    tier: str(p?.tier, 40), name: str(p?.name, 60), price: n(p?.price) ?? 0, interval: str(p?.interval, 20) || "month",
    description: str(p?.description), features: (Array.isArray(p?.features) ? p.features : []).slice(0, 10).map((x: unknown) => str(x)),
    current: !!p?.current, purchasable: !!p?.purchasable,
  })).filter((p: PlanCard) => p.tier);
  const pk = str(j?.publishable_key, 300);
  return {
    currentTier: str(j?.current_tier, 40) || "free", currentName: str(j?.current_name, 60) || "Free", paying: !!j?.paying, plans,
    publishableKey: /^pk_(live|test)_[A-Za-z0-9]+$/.test(pk) ? pk : "", manageUrl: MIND_BILLING_URL,
  };
}

export type CheckoutStart =
  | { status: "embedded"; clientSecret: string; sessionId: string; publishableKey: string }
  | { status: "changed"; tier: string }
  | { status: "checkout"; url: string };

export async function startCheckout(base: string, key: string, tier: string, f: typeof fetch = fetch): Promise<CheckoutStart> {
  if (!/^[a-z0-9_]{1,40}$/.test(tier)) throw new UsageError("Pick a plan.", 400);
  const j = await mindCall(base, key, "/billing/checkout", { method: "POST", body: JSON.stringify({ tier }) }, f);
  if (j?.status === "embedded" && typeof j.client_secret === "string" && typeof j.session_id === "string") {
    return { status: "embedded", clientSecret: j.client_secret, sessionId: j.session_id, publishableKey: str(j.publishable_key, 300) };
  }
  if (j?.status === "changed") return { status: "changed", tier: str(j.tier, 40) || tier };
  if (j?.status === "checkout" && typeof j.checkout_url === "string" && /^https:\/\/checkout\.stripe\.com\//.test(j.checkout_url)) return { status: "checkout", url: j.checkout_url };
  throw new UsageError("MIND could not start the upgrade right now.", 502);
}

export async function checkoutStatus(base: string, key: string, sessionId: string, f: typeof fetch = fetch): Promise<{ status: string; tier: string; currentTier: string }> {
  if (!/^cs_[A-Za-z0-9_]{1,190}$/.test(sessionId)) throw new UsageError("bad session id", 400);
  const j = await mindCall(base, key, `/billing/checkout/${encodeURIComponent(sessionId)}`, { method: "GET" }, f, new UsageError("No such checkout.", 404));
  return { status: str(j?.status, 20), tier: str(j?.tier, 40), currentTier: str(j?.current_tier, 40) || "free" };
}

// ---------- Connect iMessage: the user's own iMessage line for texting their Daebot, a separate monthly subscription.
// MIND (MINDapp dev_imessage_line_routes.py) sells it, buys the number and answers the texts; this only proxies.

export interface ImessageLine {
  available: boolean; priceUsd: number;
  line: { status: "setting_up" | "live" | "needs_attention"; number: string; phone: string; cancelsAtPeriodEnd: boolean; pastDue: boolean } | null;
}

function lineView(j: any): ImessageLine {
  const l = j?.line;
  return {
    available: !!j?.available, priceUsd: n(j?.price_usd) ?? 0,
    line: l && typeof l === "object" ? {
      status: l.status === "live" || l.status === "needs_attention" ? l.status : "setting_up",
      number: str(l.number, 20), phone: str(l.phone, 20), cancelsAtPeriodEnd: !!l.cancels_at_period_end, pastDue: !!l.past_due,
    } : null,
  };
}

const noLine = () => new UsageError("Connect iMessage is not available yet.", 404);

export async function fetchImessageLine(base: string, key: string, f: typeof fetch = fetch): Promise<ImessageLine> {
  return lineView(await mindCall(base, key, "/imessage-line", { method: "GET" }, f, noLine()));
}

export async function startImessageCheckout(base: string, key: string, phone: string, f: typeof fetch = fetch): Promise<{ status: "embedded"; clientSecret: string; sessionId: string; publishableKey: string } | { status: "simulated"; sessionId: string }> {
  const j = await mindCall(base, key, "/imessage-line/checkout", { method: "POST", body: JSON.stringify({ phone: phone.slice(0, 40) }) }, f, noLine());
  if (j?.status === "embedded" && typeof j.client_secret === "string" && typeof j.session_id === "string") {
    return { status: "embedded", clientSecret: j.client_secret, sessionId: j.session_id, publishableKey: str(j.publishable_key, 300) };
  }
  if (j?.status === "simulated" && typeof j.session_id === "string") return { status: "simulated", sessionId: j.session_id }; // the sandbox: no card, no real number
  throw new UsageError("The checkout could not start right now.", 502);
}

export async function imessageCheckoutStatus(base: string, key: string, sessionId: string, f: typeof fetch = fetch): Promise<ImessageLine & { status: string }> {
  if (!/^cs_[A-Za-z0-9_]{1,190}$/.test(sessionId)) throw new UsageError("bad session id", 400);
  const j = await mindCall(base, key, `/imessage-line/checkout/${encodeURIComponent(sessionId)}`, { method: "GET" }, f, new UsageError("No such checkout.", 404));
  return { status: str(j?.status, 20), ...lineView(j) };
}

export async function changeImessageLine(base: string, key: string, what: { phone: string } | { keep: boolean }, f: typeof fetch = fetch): Promise<ImessageLine> {
  const [path, method] = "phone" in what ? ["/imessage-line/phone", "PUT"] : ["/imessage-line/cancel", "POST"];
  return lineView(await mindCall(base, key, path, { method, body: JSON.stringify(what) }, f, new UsageError("You don't have an iMessage line.", 404)));
}

// ---------- MIND Free: Database Only and Free Forever (the MIND Free screen). MIND's /billing/mode* (MINDapp dev_billing_routes.py),
// thin wrappers over its pricing_mode_service. The key travels only in the PUT body, to MIND, which verifies and stores it encrypted.

export interface ModeView {
  available: boolean; mode: string; providers: { id: string; label: string }[];
  llm: { configured: boolean; provider?: string; model?: string; keyLast4?: string };
  storage: { freeMb: number | null; basePriceUsd: number | null; baseIncludedGb: number | null; perGbMonthUsd: number | null };
  ownDatabaseReady: boolean; freeUsage: { left: number; granted: number; refillsAt: string | null } | null;
}

export async function fetchMode(base: string, key: string, f: typeof fetch = fetch): Promise<ModeView> {
  const j = await mindCall(base, key, "/billing/mode", { method: "GET" }, f);
  const sp = j?.storage_pricing ?? {};
  const fu = j?.free_usage;
  return {
    available: !!j?.feature_available, mode: str(j?.mode, 30) || "standard",
    providers: (Array.isArray(j?.providers) ? j.providers : []).slice(0, 20).map((p: any) => ({ id: str(p?.id, 40), label: str(p?.label, 80) })).filter((p: any) => p.id),
    llm: { configured: !!j?.llm?.configured, ...(j?.llm?.provider ? { provider: str(j.llm.provider, 40) } : {}), ...(j?.llm?.model ? { model: str(j.llm.model, 120) } : {}), ...(j?.llm?.key_last4 ? { keyLast4: str(j.llm.key_last4, 8) } : {}) },
    storage: { freeMb: n(sp.free_mb), basePriceUsd: n(sp.base_price_usd), baseIncludedGb: n(sp.base_included_gb), perGbMonthUsd: n(sp.per_gb_month_usd) },
    ownDatabaseReady: !!j?.routing_enabled,
    freeUsage: fu && fu.tier === "free" ? { left: n(fu.credits_left) ?? 0, granted: n(fu.credits_granted) ?? 0, refillsAt: str(fu.refills_at, 40) || null } : null,
  };
}

export async function setMode(base: string, key: string, which: "db-only" | "free-forever" | "off", body: Record<string, unknown>, f: typeof fetch = fetch): Promise<ModeView> {
  if (which === "off") await mindCall(base, key, "/billing/mode", { method: "DELETE" }, f);
  else {
    const payload = {
      provider: str(body.provider, 40), api_key: str(body.apiKey, 400), model: str(body.model, 160),
      ...(typeof body.baseUrl === "string" && body.baseUrl ? { base_url: str(body.baseUrl, 300) } : {}),
      ...(which === "free-forever" ? { use_db_bridge: body.useDbBridge === true, server_url: str(body.serverUrl, 300) } : {}),
    };
    if (!payload.provider || !payload.model) throw new UsageError("Pick a provider and the model your key should use.", 400);
    await mindCall(base, key, `/billing/mode/${which}`, { method: "PUT", body: JSON.stringify(payload) }, f);
  }
  return fetchMode(base, key, f);
}
