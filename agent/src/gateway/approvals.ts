// Evie shorts that wait for the signed-in user's yes, read from the user's own MIND notifications (type "evie_approval").
// READ ONLY, a hard security rule: Daebot only says that something waits. A person approves in Evie, or by replying to the
// email or text. Never add a route, a button or an agent tool that approves.

export interface Approval { id: string; title: string; message: string; url: string; at: string }

const EVIE = "https://evie.m-i-n-d.ai/";
const FALLBACK_URL = `${EVIE}pipeline`;
const CACHE_MS = 30_000;

const line = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** MIND's notification list, reduced to the unread Evie approvals. A link that does not point at Evie (or is missing) becomes Evie's pipeline page. */
export function approvalsFromMind(j: any): Approval[] {
  const rows: any[] = Array.isArray(j?.notifications) ? j.notifications : [];
  return rows
    .filter((n) => n && n.type === "evie_approval" && n.read !== true && typeof n.notification_id === "string" && n.notification_id)
    .map((n) => ({
      id: n.notification_id, title: line(n.title, 200) || "An Evie short is waiting for your approval", message: line(n.message, 600),
      url: typeof n.url === "string" && n.url.startsWith(EVIE) ? n.url : FALLBACK_URL, at: line(n.created_at, 40),
    }));
}

async function fetchApprovals(base: string, key: string, fetchImpl: typeof fetch): Promise<Approval[]> {
  try {
    const res = await fetchImpl(`${base.replace(/\/+$/, "")}/notifications?unread_only=true&limit=50&type=evie_approval`, { headers: { "X-API-Key": key, Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    return res.ok ? approvalsFromMind(await res.json()) : [];
  } catch { return []; } // MIND down, or a key without notifications:read: nothing to show, never an error
}

/** One MIND read per user per 30 seconds, however many tabs ask. Keyed by the user's MIND key, so switching accounts never shows the last one's list. */
export class ApprovalsCache {
  private hits = new Map<string, { until: number; list: Promise<Approval[]> }>();
  private now: () => number;
  constructor(now: () => number = Date.now) { this.now = now; }
  get(base: string, key: string, fetchImpl: typeof fetch = fetch): Promise<Approval[]> {
    const t = this.now();
    const hit = this.hits.get(key);
    if (hit && hit.until > t) return hit.list;
    for (const [k, v] of this.hits) if (v.until <= t) this.hits.delete(k);
    const list = fetchApprovals(base, key, fetchImpl);
    this.hits.set(key, { until: t + CACHE_MS, list });
    return list;
  }
}
