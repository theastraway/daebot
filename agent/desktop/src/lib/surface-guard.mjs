// Watches the macOS system-wide IOSurface count while the screen feed is on. WindowServer aborts (and the user is logged out, losing every
// open app) when the count reaches 65535. If anything pushes the count near that limit, the guard stops Daebot's screen feed before the
// crash and says why. Reads `ioclasscount IOSurface`, which needs no privileges.
import { execFile } from "node:child_process";

export const IOSURFACE_LIMIT = 65535;
export const HALT_AT = 40000;           // well below the limit: leaves room for the user's own apps
export const CHECK_EVERY_MS = 15000;

/** "IOSurface = 12345" -> 12345, anything else -> null. */
export function parseIoclasscount(out) {
  const m = /IOSurface\s*=\s*(\d+)/.exec(String(out ?? ""));
  return m ? Number(m[1]) : null;
}

/**
 * @param {object} o
 * @param {() => boolean} o.active  is the screen feed on?
 * @param {(count: number) => void} o.onHigh  called once per crossing of HALT_AT
 * @param {Function} [o.execFile] @param {Function} [o.setInterval] @param {Function} [o.clearInterval] @param {Function} [o.log]
 */
export function createSurfaceGuard(o) {
  const run = o.execFile ?? execFile;
  const every = o.setInterval ?? setInterval;
  const stopEvery = o.clearInterval ?? clearInterval;
  const log = o.log ?? (() => {});
  const haltAt = o.haltAt ?? HALT_AT;
  let timer = null;
  let tripped = false;
  const read = () => new Promise((resolve) => {
    run("/usr/sbin/ioclasscount", ["IOSurface"], { timeout: 5000 }, (err, out) => resolve(err ? null : parseIoclasscount(out)));
  });
  const check = async () => {
    if (!o.active()) { tripped = false; return null; }
    const n = await read();
    if (n == null) return null;
    if (n >= haltAt && !tripped) {
      tripped = true;
      log(`IOSurface count ${n} >= ${haltAt} (macOS limit ${IOSURFACE_LIMIT})`);
      o.onHigh(n);
    } else if (n < haltAt) tripped = false;
    return n;
  };
  return {
    check,
    start() { if (!timer) { timer = every(() => { void check(); }, o.everyMs ?? CHECK_EVERY_MS); timer?.unref?.(); } },
    stop() { if (timer) stopEvery(timer); timer = null; tripped = false; },
  };
}
