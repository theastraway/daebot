// MIND's web pages, as opposed to its API. The API host (mindapp.onrender.com) serves no pages, so a "manage plan" or "upgrade"
// link built from the API base was a dead end. Every hosted MIND maps to m-i-n-d.ai; only a local dev MIND keeps its own origin.
export const MIND_BILLING_URL = "https://m-i-n-d.ai/#/billing";

export function mindBillingUrl(base: string): string {
  try {
    const u = new URL(base);
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1") return `${u.origin}/#/billing`;
  } catch { /* fall through */ }
  return MIND_BILLING_URL;
}
