// Riding out a gateway restart. daebot.live keeps its data on a Render disk, so every deploy stops the old server before the new one
// is up (no zero-downtime deploys with a disk): for 30-60 s Render's edge answers 502/503/504 with its own HTML page. The desktop app's
// local gateway is the same during an update restart (connection refused). Without this, an old session opened in that window shows
// "HTTP 502". The page now waits for the server to come back instead.
// Pure and DOM-free, so a test can drive it with a fake fetch.

/** Total time we keep trying before the error is shown (a deploy takes about a minute). */
export const RETRY_BUDGET_MS = 90_000;

/** A 502/503/504 from the edge (an HTML or empty body), not one of our own JSON errors ("MIND could not be reached"), which carry a message to show. */
export function isEdgeError(res) {
  if (!res || (res.status !== 502 && res.status !== 503 && res.status !== 504)) return false;
  const ct = (res.headers && typeof res.headers.get === "function" ? res.headers.get("content-type") : "") || "";
  return !/application\/json/i.test(ct);
}

/** May this request be sent again? Reads and edits are safe. A POST is safe only on an edge error (the request never reached a server),
 *  and never for the two that start a turn (a second copy would be a second message). */
export function canRetry(method, path, { edge }) {
  const m = String(method || "GET").toUpperCase();
  if (m === "GET" || m === "HEAD" || m === "PUT" || m === "PATCH" || m === "DELETE") return true;
  if (!edge) return false;
  const p = String(path || "").split("?")[0];
  return !/\/send$|\/api\/agent\/turn$/.test(p);
}

/** 0.5 s, 1 s, 2 s, then every 3 s. */
export function backoffMs(attempt) { return attempt <= 0 ? 500 : Math.min(500 * 2 ** attempt, 3000); }

/** fetch, retried while the server is restarting. onWait(true) when we start waiting, onWait(false, back) when we stop (back = it answered).
 *  A network failure (TypeError "Failed to fetch") counts as restarting only for requests that may be sent again. */
export async function fetchRetrying(doFetch, { method = "GET", path = "", signal, onWait, budgetMs = RETRY_BUDGET_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now() } = {}) {
  const start = now();
  let waiting = false;
  for (let attempt = 0; ; attempt++) {
    let res, err;
    try { res = await doFetch(); } catch (e) { err = e; }
    if (signal && signal.aborted) { if (err) throw err; return res; }
    const isAbort = err && err.name === "AbortError";
    const edge = !err && isEdgeError(res);
    const transient = (edge && canRetry(method, path, { edge: true })) || (err && !isAbort && canRetry(method, path, { edge: false }));
    if (!transient || now() - start + backoffMs(attempt) > budgetMs) {
      if (waiting && onWait) onWait(false, !err && !isEdgeError(res)); // false: stopped waiting; second arg: did the server come back
      if (err) throw err;
      return res;
    }
    if (!waiting) { waiting = true; if (onWait) onWait(true); }
    await sleep(backoffMs(attempt));
  }
}
