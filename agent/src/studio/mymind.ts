// My MIND: the Studio room that draws the signed-in person's MIND as the centre graph, wired to every MIND tenant they own.
// GET /studio/mymind answers with the shape below. The tenant list is MIND's own (auth/tenants.ts, GET /developer/v1/accounts?stats=1,
// owner grants only); document counts and last-update times are passed through only when MIND reports them, never estimated.
import type { OwnedTenant } from "../auth/tenants.ts";

export interface MyMindAccount { username: string; label: string; avatar?: string; documents?: number; lastAt?: number }
export interface MyMindTenant extends MyMindAccount { active: boolean }
export interface MyMindView { me: MyMindAccount & { active: boolean }; tenants: MyMindTenant[]; hosted: boolean; at: number }

/** Most tenants the room is sent (MIND's list is capped at 500 too); the room clusters past ~40 on its own. */
export const MYMIND_MAX = 500;

const pick = (t: Partial<OwnedTenant>): Omit<MyMindAccount, "username" | "label"> => ({
  ...(typeof t.avatar === "string" ? { avatar: t.avatar } : {}),
  ...(typeof t.documents === "number" && Number.isFinite(t.documents) && t.documents >= 0 ? { documents: Math.floor(t.documents) } : {}),
  ...(typeof t.lastAt === "number" && Number.isFinite(t.lastAt) && t.lastAt > 0 ? { lastAt: t.lastAt } : {}),
});

/**
 * The room's data. `self` is who the person is (their own MIND); `owned` is MIND's owned list (self row included or not);
 * `current` is the username the session runs as right now (a switched-in tenant, or the person). Tenants are sorted: the active one,
 * then the most recently updated, then by label. Without a tenant directory (a local or desktop gateway) pass owned = [] and hosted = false.
 */
export function shapeMyMind(input: { self: { username: string; label?: string }; owned: OwnedTenant[]; current?: string; hosted: boolean; now?: number }): MyMindView {
  const selfName = input.self.username;
  const lc = (s: string) => s.toLowerCase();
  const cur = lc(input.current || selfName);
  const selfRow = input.owned.find((t) => t.self) ?? input.owned.find((t) => lc(t.username) === lc(selfName));
  const me = {
    username: selfRow?.username ?? selfName,
    label: (selfRow && selfRow.label !== selfRow.username ? selfRow.label : input.self.label) || selfRow?.username || selfName,
    ...pick(selfRow ?? {}),
    active: cur === lc(selfRow?.username ?? selfName),
  };
  const seen = new Set([lc(me.username)]);
  const tenants: MyMindTenant[] = [];
  for (const t of input.owned) {
    if (!t || t.self || typeof t.username !== "string" || seen.has(lc(t.username))) continue;
    seen.add(lc(t.username));
    tenants.push({ username: t.username, label: t.label || t.username, ...pick(t), active: lc(t.username) === cur });
    if (tenants.length >= MYMIND_MAX) break;
  }
  tenants.sort((a, b) => (a.active !== b.active ? (a.active ? -1 : 1) : (b.lastAt ?? 0) - (a.lastAt ?? 0) || a.label.localeCompare(b.label)));
  return { me, tenants, hosted: input.hosted, at: input.now ?? Date.now() };
}
