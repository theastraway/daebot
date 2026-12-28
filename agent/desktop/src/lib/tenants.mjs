// The MINDs a signed-in person owns, for the desktop account menu (the hosted side has src/auth/tenants.ts). MIND decides with the person's
// own key: only grants with the role "owner" are listed, and MIND checks the grant again before it hands out a key for that MIND.
const okName = (u) => typeof u === "string" && u.length > 0 && u.length <= 120 && !/[\u0000-\u001f]/.test(u);
export const TENANT_PREFIX = "mind:";

export async function ownedMinds({ key, base, fetchImpl = fetch }) {
  const r = await fetchImpl(`${base.replace(/\/+$/, "")}/accounts`, { headers: { "X-API-Key": key, Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return [];
  const body = await r.json().catch(() => ({}));
  const out = [];
  for (const a of Array.isArray(body?.accounts) ? body.accounts : []) {
    if (!a || !okName(a.username) || a.role !== "owner" || a.is_self === true || out.some((x) => x.username.toLowerCase() === a.username.toLowerCase())) continue;
    out.push({ username: a.username, label: typeof a.label === "string" && a.label.trim() ? a.label.trim().slice(0, 80) : a.username });
  }
  return out;
}

/** The remembered accounts first, then every owned MIND that is not remembered yet. */
export function menuAccounts(remembered, owned) {
  const have = new Map(remembered.map((a) => [a.name.toLowerCase(), a]));
  const rows = remembered.map((a) => { const o = owned.find((x) => x.username.toLowerCase() === a.name.toLowerCase()); return o && o.label !== o.username ? { ...a, title: o.label } : a; });
  for (const o of owned) if (!have.has(o.username.toLowerCase())) rows.push({ id: TENANT_PREFIX + o.username, name: o.username, title: o.label, active: false, tenant: true });
  return rows;
}

/** A key for a MIND this person owns. Throws with words for the person when MIND says no. */
export async function mintOwnedKey({ key, base, username, fetchImpl = fetch }) {
  const b = base.replace(/\/+$/, "");
  const post = (url, headers, body) => fetchImpl(url, { method: "POST", headers: { ...headers, "content-type": "application/json", Accept: "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const sw = await post(`${b}/accounts/switch`, { "X-API-Key": key }, { username });
  if (sw.status === 403 || sw.status === 404) throw new Error("You do not own that MIND.");
  const s = sw.ok ? await sw.json().catch(() => ({})) : {};
  if (!s.access_token || s.account?.username !== username) throw new Error("MIND could not switch to that account right now.");
  const kr = await post(`${new URL(b).origin}/developer/keys`, { authorization: `Bearer ${s.access_token}` }, { name: "Daebot desktop account switch" });
  const k = kr.ok ? await kr.json().catch(() => ({})) : {};
  if (typeof k.key !== "string" || !k.key.startsWith("mind_")) throw new Error("MIND could not issue a key for that account.");
  return k.key;
}
