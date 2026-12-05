// Verification: does the Workspace canvas show its page at the frame's full size? Desktop 1440 and phone 390, at the scale a real
// screen has (2 and 3). Signs in with a MIND key, opens a chat by title (or sends a message), opens the canvas, and checks that the
// page inside the frame is laid out at the frame's own width and height and scrolls to its full height. Exits 1 when it is not.
//   PLAYWRIGHT_MJS=/path/to/playwright/index.mjs CHROME_PATH=... node scripts/canvas-check.mjs <keyfile> <base-url> <out-dir> --title "Plan a 5-look"
//   ... node scripts/canvas-check.mjs <keyfile> <base-url> <out-dir> --send "Put a one-page plan on the canvas"
// On the dev gateway (no key): node scripts/canvas-check.mjs - "http://127.0.0.1:7788/?token=..." <out-dir> --send "show me a canvas"
import fs from "node:fs";
import { screenshotLaunchOptions } from "./pw-chrome.mjs";
import { frameFits } from "./canvas-fit.mjs";
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || "playwright");
const [keyfile, base, out = "canvas-check", mode = "--title", text = ""] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const key = keyfile && keyfile !== "-" ? fs.readFileSync(keyfile, "utf8").trim() : "";
const browser = await chromium.launch(screenshotLaunchOptions());
let bad = 0;
for (const [name, width, height, dpr, mobile] of [["desktop", 1440, 1000, 2, false], ["phone", 390, 844, 3, true]]) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: "domcontentloaded" });
  if (key) {
    await page.evaluate(async (k) => { await fetch("/auth/key", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: k }) }); }, key);
    await page.goto(base, { waitUntil: "networkidle" }).catch(() => {});
  }
  await page.waitForTimeout(3000);
  if (mode === "--send") { await page.locator("#input, textarea").first().fill(text); await page.locator("#input, textarea").first().press("Enter"); await page.waitForTimeout(Number(process.env.WAIT_MS || 8000)); }
  else {
    if (mobile) { await page.locator("#btn-menu").click().catch(() => {}); await page.waitForTimeout(800); }
    await page.getByText(text, { exact: false }).first().click();
    await page.waitForTimeout(5000);
  }
  if (!(await page.locator("iframe.cv-frame").count())) {
    await page.locator("#btn-workspace").click().catch(() => {});
    await page.waitForTimeout(1000);
    await page.locator(".ws-tab", { hasText: "Canvas" }).first().click().catch(() => {});
    await page.waitForTimeout(4000);
  }
  const box = await page.locator("iframe.cv-frame").first().boundingBox();
  const fr = page.frames().find((f) => f.url().includes("/canvas/view/"));
  const inner = fr ? await fr.evaluate(() => ({ width: innerWidth, height: innerHeight, scrollHeight: document.documentElement.scrollHeight })) : undefined;
  const v = frameFits(box, inner);
  await page.screenshot({ path: `${out}/canvas-${name}.png` });
  console.log(`${name} ${width}@${dpr}: ${v.ok ? "ok" : "NOT OK"} ${v.why}`);
  if (!v.ok) bad++;
  await ctx.close();
}
await browser.close();
process.exit(bad ? 1 : 0);
