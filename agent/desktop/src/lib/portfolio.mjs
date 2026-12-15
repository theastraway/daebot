// The Portfolio: every MIND account saved on this computer, side by side (bots, working, needs you, done today), WITHOUT switching the
// active account. Hard rule: this module only READS accounts.json (load), never save/switchTo/add/remove, so the active account (the one
// the Daebot Engineer dispatches into) cannot change from here. Each account is asked with its own key, in the main process only, at
// daebot.live's X-MIND-Key route GET /api/sync/portfolio (counts only). Keys never reach the web UI or a log line.

export const PORTFOLIO_TIMEOUT_MS = 8000;
const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : 0);

/** One row per saved account: { id, name, active, ok, bots, working, needsYou, doneToday, proposed, error }. Never throws. */
export async function fetchPortfolio({ store, base = "https://daebot.m-i-n-d.ai", fetchImpl = fetch, timeoutMs = PORTFOLIO_TIMEOUT_MS }) {
  const d = store.load();
  const root = String(base).replace(/\/+$/, "");
  return Promise.all(d.accounts.map(async (a) => {
    const row = { id: a.id, name: a.name || "MIND account", active: a.id === d.active };
    try {
      const r = await fetchImpl(`${root}/api/sync/portfolio`, { headers: { "x-mind-key": a.key, accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
      if (r.status === 401 || r.status === 403) return { ...row, ok: false, error: "Sign in to this account again." };
      if (!r.ok) return { ...row, ok: false, error: `daebot.live answered ${r.status}.` };
      const j = await r.json();
      return { ...row, ok: true, bots: num(j.bots), working: num(j.working), needsYou: num(j.needsYou), doneToday: num(j.doneToday), proposed: num(j.proposed) };
    } catch {
      return { ...row, ok: false, error: "Could not reach daebot.live." };
    }
  }));
}

/** The URL a Portfolio window opens for an account: hosted Daebot itself on daebot.m-i-n-d.ai (each account signs in once in its own window). */
export const PORTFOLIO_URL = "https://daebot.m-i-n-d.ai/";
/** One cookie jar per account, so a second account's window never shares the first one's sign-in. */
export const partitionFor = (id) => `persist:portfolio-${String(id).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40)}`;
