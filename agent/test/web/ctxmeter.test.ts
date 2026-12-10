import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const m: any = await import(new URL("../../web/ctxmeter.js", import.meta.url).href);
const web = (f: string) => readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8");

test("compactPct: the share used before auto-compact, capped at 100, null with nothing to show", () => {
  assert.equal(m.compactPct(null), null);
  assert.equal(m.compactPct({ used: 0, window: 0, compactAt: 0.6 }), null);
  assert.equal(m.compactPct({ used: 38_400, window: 128_000, compactAt: 0.6 }), 50);
  assert.equal(m.compactPct({ used: 200_000, window: 128_000, compactAt: 0.6 }), 100);
  assert.equal(m.compactPct({ used: 19_200, window: 128_000, compactAt: 2 }), 25, "a bad compactAt falls back to 0.6");
});

test("compactTitle names the tokens left before older turns are summarised", () => {
  assert.match(m.compactTitle({ used: 38_400, window: 128_000, compactAt: 0.6 }), /50% toward auto-compact: 38\.4k of 76\.8k tokens, 38\.4k left/);
  assert.match(m.compactTitle({ used: 90_000, window: 128_000, compactAt: 0.6 }), /on the next reply/);
  assert.match(m.compactTitle(null), /nothing used yet/);
});

test("the meter sits right of Chat | Craft and reads the usage event's context", () => {
  const app = web("app.js");
  assert.match(app, /ctxMeter = initCtxMeter\(\{ mount: document\.getElementById\("mode-row"\) \}\)/);
  assert.ok(app.indexOf("craftSwitch = initCraftSwitch(") < app.indexOf("ctxMeter = initCtxMeter("), "mounted after the switch, so it sits to its right");
  assert.match(app, /if \(ev\.context\) tr\.usage\.ctx = ev\.context/);
  assert.match(app, /if \(ev\.context\) usage\.ctx = ev\.context/);
  assert.match(app, /ctxMeter\?\.set\(u\.ctx \|\| null\)/);
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(web("ctxmeter.js")), "no HTML strings");
  const r = spawnSync(process.execPath, ["--check", "--input-type=module"], { input: web("ctxmeter.js"), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("workspace tabs and the canvas bar have no pills", () => {
  const css = web("style.css");
  const rule = (sel: string) => { const i = css.indexOf(`${sel} {`); assert.ok(i >= 0, sel); return css.slice(i, css.indexOf("}", i)); };
  for (const sel of [".ws-tab", ".ws-tab-n", ".ws-status", ".cv-tbtn", ".cv-ibtn", ".cv-select"]) assert.ok(!/999px/.test(rule(sel)), `${sel} is not a pill`);
  assert.ok(!/\.cv-pick \{/.test(css), "no chip per canvas");
  const cv = web("canvas.js");
  assert.match(cv, /iconBtn\("Open full page", "i-external"\)/);
  assert.match(cv, /iconBtn\("Download", "i-download"\)/);
  const html = web("index.html");
  assert.match(html, /<symbol id="i-external"/);
  assert.match(html, /<symbol id="i-download"/);
});
