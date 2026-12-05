// Chromium launch flags for Daebot's own screenshot and verification scripts (Playwright).
//
// Found Dec 5 2026 on the sandbox: at deviceScaleFactor 2 (and 3 for phones) a Workspace canvas page showed in a small box at the
// top-left of the canvas panel, clipped (about 289x402 CSS px inside a 578x803 frame at 1440). The app was not at fault: the frame
// element filled the panel, and its page laid out at 1/DPR of that size only under Playwright's device-metrics emulation. Chromium
// runs a sandboxed iframe without allow-same-origin (the canvas frame, on purpose) in its own process (IsolateSandboxedIframes), and
// the emulated scale is applied to that process twice. Proof: the same run with this feature off, or at deviceScaleFactor 1, or in a
// real headful Chrome on a Retina display (devicePixelRatio 2, no emulation), all give the frame its full 578px.
// So every screenshot script that emulates a scale launches Chromium with this flag; it changes nothing the app or a user's browser does.
export const SCREENSHOT_CHROME_ARGS = ["--disable-features=IsolateSandboxedIframes"];

/** Launch options for a screenshot run: the flags above, plus CHROME_PATH when set. */
export function screenshotLaunchOptions(env = process.env) {
  return { args: [...SCREENSHOT_CHROME_ARGS], ...(env.CHROME_PATH ? { executablePath: env.CHROME_PATH } : {}) };
}
