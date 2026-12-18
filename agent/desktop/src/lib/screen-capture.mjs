// The capture loop: Electron desktopCapturer -> downscaled JPEG + change signature -> the local gateway's ring buffer. Everything Electron-specific is
// injected (desktopCapturer, screen, getAccess, post, report), so the loop is unit tested with fakes. Frames are never written to disk here.
// Low frame rate on purpose: the model reads one frame at a time, so 2 fps is plenty and costs about 15 ms of CPU per frame.
import { captureGeometry, cursorInFrame, signature, SIG_H, SIG_W } from "./screen-frame.mjs";

export const DEFAULT_FPS = 2;
export const MAX_FPS = 5;
export const MIN_FPS = 0.2;
const RECHECK_MS = 3000;   // while permission is missing: look again for the user's grant
const ERROR_AFTER = 3;     // consecutive failed frames before the problem is reported
// A failed frame is retried later and later (1 s, 2 s, 4 s ... 5 min). On macOS a capture that the OS has to re-approve shows a consent alert;
// retrying every half second stacked about 30 identical "Daebot is requesting to bypass the system private window picker" alerts while the
// lid was closed (AJC M5 MAX, Dec 17 2026). With the backoff a stuck feed asks at most a handful of times, then once every 5 minutes.
export const BACKOFF_BASE_MS = 1000;
export const BACKOFF_MAX_MS = 5 * 60 * 1000;
export const backoffMs = (fails) => Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, fails - 1));
const LOCKED_RECHECK_MS = 5000; // while the screen is locked or the Mac is asleep: no capture at all, just look again

export const clampFps = (n) => (typeof n === "number" && Number.isFinite(n) ? Math.min(MAX_FPS, Math.max(MIN_FPS, n)) : DEFAULT_FPS);

export class ScreenCapture {
  /**
   * @param {object} o
   * @param {{getSources: Function}} o.desktopCapturer
   * @param {{getPrimaryDisplay: Function, getCursorScreenPoint: Function}} o.screen
   * @param {() => {state: string, askable?: boolean, canOpenSettings?: boolean}} o.getAccess  current OS permission (screen-permission.mjs)
   * @param {(frame: object) => Promise<void>} o.post  upload one frame to the gateway
   * @param {(state: {watching: boolean, permission: string, fps: number, error?: string}) => void} o.report  tell the gateway and the UI
   * @param {(a: {display: object, geo: object}) => Promise<object>} [o.grab]  optional frame source returning a NativeImage already sized to
   *   geo.width x geo.height. macOS passes one: repeated desktopCapturer.getSources calls leaked WindowServer IOSurfaces until the system hit
   *   its 65535-surface limit and WindowServer aborted, logging the user out (AJC M5 MAX, Nov 22-28 2026).
   */
  constructor(o) {
    this.o = o;
    this.fps = clampFps(o.fps);
    this.quality = o.quality ?? 60;
    this.setTimer = o.setTimer ?? setTimeout;
    this.clearTimer = o.clearTimer ?? clearTimeout;
    this.now = o.now ?? Date.now;
    this.log = o.log ?? (() => {});
    this.mode = "off"; // off | waiting (no permission yet) | running
    this.timer = null;
    this.fails = 0;
    this.errored = false;
    this.permission = "unknown";
    this.probed = false;
    this.inflight = false;
    this.paused = false; // the Mac is asleep, the lid is shut or the screen is locked: never capture (it would only raise OS alerts)
  }

  /** The system went to sleep or the screen locked. Capture stops until resume(); the user's switch is untouched. */
  pause(reason = "paused") {
    if (this.paused) return;
    this.paused = true;
    this.clearTimer(this.timer);
    this.timer = null;
    this.log("screen feed paused:", reason);
  }

  /** The system woke or the screen unlocked. Start again from a clean slate (fresh permission read, no backoff carried over). */
  resume(reason = "resumed") {
    if (!this.paused) return;
    this.paused = false;
    this.fails = 0;
    this.log("screen feed resumed:", reason);
    if (this.mode !== "off") void this.#evaluate();
  }

  get running() { return this.mode === "running"; }
  get watching() { return this.mode !== "off"; }

  /** The user turned the switch on. Reads the OS permission; captures only when it is granted. */
  async start() {
    if (this.mode !== "off") return this.snapshot();
    this.mode = "waiting";
    this.fails = 0;
    this.errored = false;
    await this.#evaluate();
    return this.snapshot();
  }

  /**
   * Something outside the loop (the IOSurface guard) says capture must stop now. Like stop(), but the reason stays visible to the user
   * until they turn the switch on again.
   */
  halt(reason) {
    this.clearTimer(this.timer);
    this.timer = null;
    this.mode = "off";
    this.errored = true;
    this.lastError = String(reason ?? "screen capture stopped").slice(0, 200);
    this.log("screen feed halted:", this.lastError);
    this.#report();
    return this.snapshot();
  }

  /** The user turned it off (or the app is quitting). Reports watching:false so the gateway drops every buffered frame. */
  stop() {
    this.clearTimer(this.timer);
    this.timer = null;
    const was = this.mode !== "off";
    this.mode = "off";
    this.errored = false;
    if (was) this.#report();
    return this.snapshot();
  }

  setFps(n) {
    this.fps = clampFps(n);
    if (this.mode !== "off") this.#report();
  }

  snapshot() {
    return { watching: this.mode !== "off", permission: this.permission, fps: this.fps, ...(this.errored && this.lastError ? { error: this.lastError } : {}) };
  }

  #report() { try { this.o.report(this.snapshot()); } catch (e) { this.log("report failed:", String(e?.message ?? e)); } }

  async #evaluate() {
    if (this.paused) return;
    let access = this.o.getAccess();
    // macOS never asked yet: one capture attempt makes the OS show its own "record the screen" prompt, which the USER answers. We never grant it.
    if (access.askable && !this.probed) {
      this.probed = true;
      try { await this.o.desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 }, fetchWindowIcons: false }); } catch { /* the prompt is the point */ }
      access = this.o.getAccess();
    }
    this.permission = access.state;
    this.#report();
    this.clearTimer(this.timer);
    if (this.mode === "off") return;
    if (access.state === "granted") {
      this.mode = "running";
      this.#schedule(0);
    } else if (access.state === "needs-permission") {
      this.mode = "waiting";
      this.timer = this.setTimer(() => { if (this.mode === "waiting") void this.#evaluate(); }, RECHECK_MS);
      this.timer?.unref?.();
    } else {
      this.mode = "waiting"; // restricted / unsupported: nothing to poll for
    }
  }

  #schedule(ms) {
    this.clearTimer(this.timer);
    if (this.paused) { this.timer = null; return; }
    this.timer = this.setTimer(() => { void this.#tick(); }, ms);
    this.timer?.unref?.();
  }

  async #tick() {
    if (this.mode !== "running" || this.inflight || this.paused) return;
    // Screen locked (or the display is off with the lid shut): a capture here can only fail or raise an OS alert nobody can answer.
    if (this.o.isLocked?.()) { this.#schedule(LOCKED_RECHECK_MS); return; }
    this.inflight = true;
    const t0 = this.now();
    try {
      await this.#captureOnce();
      this.fails = 0;
      if (this.errored) { this.errored = false; this.lastError = undefined; this.#report(); }
    } catch (e) {
      this.fails++;
      this.lastError = String(e?.message ?? e).slice(0, 200);
      this.log("capture failed:", this.lastError);
      if (this.fails >= ERROR_AFTER && !this.errored) { this.errored = true; this.#report(); }
    } finally {
      this.inflight = false;
    }
    if (this.mode !== "running") return;
    if (this.fails > 0) {
      // The OS may have taken the permission back: read it again (this never prompts). Not granted -> the slow permission wait, no captures.
      const access = this.o.getAccess();
      if (access.state !== "granted") { void this.#evaluate(); return; }
      this.#schedule(backoffMs(this.fails));
    } else {
      this.#schedule(Math.max(0, 1000 / this.fps - (this.now() - t0)));
    }
  }

  async #captureOnce() {
    const { desktopCapturer, screen } = this.o;
    const display = screen.getPrimaryDisplay();
    const geo = captureGeometry({ width: display.size.width, height: display.size.height, scaleFactor: display.scaleFactor });
    let img;
    if (this.o.grab) {
      // macOS: a short-lived capture process (screen-grab-mac.mjs). Every capture buffer dies with it, so nothing can pile up in Daebot.
      img = await this.o.grab({ display, geo });
    } else {
      const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: geo.width, height: geo.height }, fetchWindowIcons: false });
      const src = sources.find((s) => String(s.display_id) === String(display.id)) ?? sources[0];
      img = src?.thumbnail;
    }
    if (!img || img.isEmpty()) throw new Error("the system returned no picture of the screen");
    const size = img.getSize();
    const jpeg = img.toJPEG(Math.round(this.quality));
    const small = img.resize({ width: SIG_W, height: SIG_H, quality: "good" });
    const sig = signature(small.toBitmap());
    if (!sig) throw new Error("could not compute the change signature");
    const cur = cursorInFrame(screen.getCursorScreenPoint(), display, { ...geo, width: size.width, height: size.height });
    if (this.mode !== "running") return; // switched off while capturing: drop this frame
    await this.o.post({ jpeg, width: size.width, height: size.height, screenWidth: geo.physW, screenHeight: geo.physH, cursorX: cur.x, cursorY: cur.y, sig });
  }
}
