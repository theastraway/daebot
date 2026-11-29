// macOS frame source for the screen feed: one `screencapture` process per frame, writing a JPEG into a private 0700 temp folder that is
// read and deleted at once (nothing is kept on disk).
//
// Why not desktopCapturer: on macOS 26 the long-lived Electron process that called desktopCapturer.getSources twice a second slowly leaked
// WindowServer capture IOSurfaces. Once the system-wide count reached its 65535 limit WindowServer aborted (WSIOSurfaceDebugTallyAndAbort),
// which logs the user out and kills every app. A capture made by a child process is released when that process exits, so it cannot pile up.
// The computer tool already takes its screenshots the same way (agent/src/tools/computer-mac.ts).
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const GRAB_TIMEOUT_MS = 5000;

/**
 * @param {object} o
 * @param {{createFromBuffer: Function}} o.nativeImage  Electron nativeImage
 * @param {Function} [o.execFile]  injected for tests
 * @param {Function} [o.readFile]
 * @param {Function} [o.removeFile]
 * @param {string} [o.dir]  temp folder (default: a fresh private one)
 * @returns {({display, geo}: {display: object, geo: {width: number, height: number}}) => Promise<object>}
 */
export function createMacScreenGrab(o) {
  const run = o.execFile ?? execFile;
  const read = o.readFile ?? readFileSync;
  const remove = o.removeFile ?? ((p) => rmSync(p, { force: true }));
  let dir = o.dir;
  let seq = 0;
  return async ({ geo }) => {
    dir ??= mkdtempSync(join(tmpdir(), "daebot-screen-"));
    const file = join(dir, `f${seq++ % 4}.jpg`);
    try {
      // -x no sound, -m main (primary) display only, -t jpg; the cursor is sent separately so it is not drawn into the frame.
      await new Promise((resolve, reject) => {
        run("/usr/sbin/screencapture", ["-x", "-m", "-t", "jpg", file], { timeout: GRAB_TIMEOUT_MS }, (err, _out, stderr) => {
          if (err) reject(new Error(`screencapture failed: ${String(stderr || err.message).replace(/\s+/g, " ").trim().slice(0, 160)}`));
          else resolve();
        });
      });
      const buf = read(file);
      const full = o.nativeImage.createFromBuffer(buf);
      if (!full || full.isEmpty()) return full;
      const size = full.getSize();
      if (size.width === geo.width && size.height === geo.height) return full;
      return full.resize({ width: geo.width, height: geo.height, quality: "good" });
    } finally {
      try { remove(file); } catch { /* already gone */ }
    }
  };
}
