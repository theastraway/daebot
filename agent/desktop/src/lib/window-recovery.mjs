// A Daebot window must never stay blank. If its renderer dies, hangs, fails to load or comes up empty, load it again.
// Why: Dec 28 2026, after 4 days running the renderer was gone, nothing listened for it, and the app opened as a white window.

const CHECK_TIMEOUT_MS = 4_000;
const HANG_MS = 30_000;
const CALM_MS = 5 * 60_000; // this long without a failure and the retry delays start over
const DELAYS_MS = [0, 1_000, 3_000, 10_000, 30_000]; // then every 30 s, for as long as the window is there
const ABORTED = -3; // a load replaced by a newer one: normal
const PAINTED = "!!document.body && document.body.childElementCount > 0";

/**
 * @param {{ wc: any, reload: () => any, log?: (...a: any[]) => void, now?: () => number,
 *   setTimer?: typeof setTimeout, clearTimer?: typeof clearTimeout, canCheck?: () => boolean }} deps
 *   reload: loads the window's own page again. canCheck: false while the page is still expected to be empty.
 */
export function keepWindowAlive({ wc, reload, log = () => {}, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, canCheck = () => true }) {
  let failures = 0;
  let lastFailure = 0;
  let retry = null;
  let hang = null;
  let checking = false;
  let stopped = false;
  const gone = () => stopped || wc.isDestroyed();

  function recover(why) {
    if (gone() || retry) return;
    if (now() - lastFailure > CALM_MS) failures = 0;
    lastFailure = now();
    const wait = DELAYS_MS[Math.min(failures, DELAYS_MS.length - 1)];
    failures += 1;
    log(`window recovery: ${why}; loading it again${wait ? ` in ${wait / 1000}s` : ""}`);
    retry = setTimer(() => {
      retry = null;
      if (gone()) return;
      Promise.resolve().then(reload).catch((e) => recover(`reload failed (${String(e?.message ?? e).slice(0, 120)})`));
    }, wait);
  }

  /** Asks the page whether anything is on it. Call when the window is shown or focused. */
  async function check() {
    if (gone() || retry || checking) return;
    if (wc.isCrashed()) return recover("the renderer was gone");
    if (wc.isLoading() || !canCheck()) return;
    checking = true;
    let timer = null;
    const answer = await Promise.race([
      Promise.resolve(wc.executeJavaScript(PAINTED, true)).catch(() => false),
      new Promise((r) => { timer = setTimer(() => r("silent"), CHECK_TIMEOUT_MS); }),
    ]);
    clearTimer(timer);
    checking = false;
    if (gone() || wc.isLoading() || !canCheck()) return;
    if (answer === "silent") return hung();
    if (answer !== true) recover("the page was empty");
  }

  // A long task can freeze a healthy page for a moment, so a hang gets time to clear before the renderer is replaced.
  function hung() {
    if (gone() || hang || wc.isDevToolsOpened()) return;
    hang = setTimer(() => {
      hang = null;
      if (gone()) return;
      log("window recovery: no answer for 30s; replacing the renderer");
      wc.forcefullyCrashRenderer(); // render-process-gone follows and reloads
    }, HANG_MS);
    Promise.resolve(wc.executeJavaScript("1", true)).then(awake, () => {});
  }
  function awake() { clearTimer(hang); hang = null; }

  wc.on("render-process-gone", (_e, d) => { awake(); recover(`renderer gone (${d?.reason ?? "unknown"}, code ${d?.exitCode ?? "?"})`); });
  wc.on("unresponsive", hung);
  wc.on("responsive", awake);
  wc.on("did-fail-load", (_e, code, _desc, _url, isMainFrame) => { if (isMainFrame && code !== ABORTED) recover(`load failed (${code})`); });
  wc.once("destroyed", () => { stopped = true; clearTimer(retry); clearTimer(hang); });
  return { check };
}
