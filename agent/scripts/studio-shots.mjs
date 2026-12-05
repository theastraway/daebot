// Dev only: screenshots of the Studio on the fake runtime (node src/gateway/dev-fake.ts), desktop and phone, dark and light.
//   PLAYWRIGHT_MJS=/path/to/playwright/index.mjs node scripts/studio-shots.mjs <url-with-token> <out-dir> [room ...]
// A room name can carry a click after a colon ("overview:.sd-bot" clicks the first bot); errors in the page are printed at the end.
import fs from "node:fs";
import { screenshotLaunchOptions } from "./pw-chrome.mjs";
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || "playwright");
const [url, out = "shots", ...rooms] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch(screenshotLaunchOptions()); // see pw-chrome.mjs: sandboxed frames at an emulated scale
const only = process.env.ONLY || "";
const sizes = [["desktop", 1440, 900, false], ["phone", 390, 844, true]].filter((s) => !only || only.includes(s[0]));
const schemes = (process.env.SCHEMES || "dark,light").split(",");
const errors = [];
for (const scheme of schemes) for (const [name, w, h, mobile] of sizes) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile, colorScheme: scheme });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${name}/${scheme}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`${name}/${scheme} console: ${m.text()}`); });
  await page.goto(url, { waitUntil: "load" });
  if (mobile) { const t = await page.$("#btn-menu"); if (t) await t.click().catch(() => {}); await page.waitForTimeout(300); }
  await page.click("#tab-studio").catch(() => {});
  await page.waitForTimeout(1800);
  for (const spec of rooms.length ? rooms : ["overview"]) {
    const [room, click] = spec.split(":");
    // A DOM click works whether the room is a top tab (desktop) or behind the phone's bottom tab bar / More sheet (the top tabs are hidden there).
    if (room !== "overview" && room !== "same") { await page.evaluate((k) => document.querySelector(`.oc-room[data-key="${k}"]`)?.click(), room); await page.waitForTimeout(800); }
    if (room === "overview" && mobile) { await page.evaluate(() => document.querySelector('.oc-room[data-key="overview"]')?.click()); await page.waitForTimeout(400); }
    if (click) { await page.click(click).catch((e) => errors.push(`${name}/${scheme} click ${click}: ${e.message.split("\n")[0]}`)); await page.waitForTimeout(700); }
    const tag = spec.replace(/[^a-z0-9]+/gi, "-").replace(/-+$/, "");
    await page.screenshot({ path: `${out}/${tag}-${name}-${scheme}.png` });
    if (click && process.env.CLOSE) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
  }
  await ctx.close();
}
await browser.close();
console.log(errors.length ? errors.join("\n") : "no page errors");
