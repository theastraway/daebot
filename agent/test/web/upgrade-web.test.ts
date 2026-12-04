import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
// @ts-expect-error plain browser module
import { planLinks } from "../../web/usage.js";
// @ts-expect-error plain browser module
import { priceLabel, suggestedTier, upgradeAllowed } from "../../web/upgrade.js";
import { mindBillingUrl, MIND_BILLING_URL } from "../../src/mind-web.ts";
import { STATIC_CSP } from "../../src/gateway/static.ts";
import { MindCredits } from "../../src/provider/mind.ts";
// @ts-expect-error plain browser module
import { storageLine, isFreeUsageUp, refillLine } from "../../web/mindfree.js";
// @ts-expect-error plain browser module
import { freeUsageLine, normalizeModels, pickFreeModel } from "../../web/models.js";
import { FREE_USAGE_UP_NOTICE } from "../../src/provider/mind.ts";

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../web/${p}`, import.meta.url)), "utf8");
const mind = (over: Record<string, unknown> = {}) => ({ source: "mind", plan: "free", planName: "Explorer", state: "normal", manageUrl: "https://m-i-n-d.ai/#/billing", ...over });

test("plan buttons: free plan gets the in-app Upgrade plan button and no outside link; paid gets Change plan plus Manage plan", () => {
  assert.deepEqual(planLinks(mind(), true), { upgrade: true, upgradeLabel: "Upgrade plan", manage: "" });
  assert.deepEqual(planLinks(mind({ plan: "plus" }), true), { upgrade: true, upgradeLabel: "Change plan", manage: "https://m-i-n-d.ai/#/billing" });
  assert.deepEqual(planLinks(mind({ plan: "scale", state: "unlimited" }), true).upgrade, false, "nothing to upgrade on unlimited");
  // iPhone app: never an in-app purchase, only the link to MIND
  assert.deepEqual(planLinks(mind(), false), { upgrade: false, upgradeLabel: "Upgrade plan", manage: "https://m-i-n-d.ai/#/billing" });
  // the old API-host link is never shown, even from an older gateway
  assert.equal(planLinks(mind({ plan: "plus", manageUrl: "https://mindapp.onrender.com" }), true).manage, "https://m-i-n-d.ai/#/billing");
  assert.deepEqual(planLinks({ source: "own-key" }, true), { upgrade: false, upgradeLabel: "Upgrade plan", manage: "" });
});

test("upgrade modal helpers: prices, the plan suggested first, and no in-app purchase in the iOS app", () => {
  assert.equal(priceLabel({ price: 29, interval: "month" }), "$29/mo");
  assert.equal(priceLabel({ price: 0 }), "Free");
  const plans = [
    { tier: "free", price: 0, purchasable: false, current: true },
    { tier: "plus", price: 29, purchasable: true, current: false },
    { tier: "pro", price: 149, purchasable: true, current: false },
  ];
  assert.equal(suggestedTier(plans), "plus");
  assert.equal(suggestedTier(plans.map((p) => ({ ...p, current: p.tier === "plus" }))), "pro");
  const doc = (cls: string) => ({ documentElement: { classList: { contains: (c: string) => c === cls } } });
  assert.equal(upgradeAllowed(doc("ios-app")), false);
  assert.equal(upgradeAllowed(doc("mac-inset")), true);
});

test("upgrade links point at MIND's web billing page, never the API host", () => {
  assert.equal(mindBillingUrl("https://mindapp.onrender.com/developer/v1"), MIND_BILLING_URL);
  assert.equal(mindBillingUrl("https://m-i-n-d.ai/developer/v1"), MIND_BILLING_URL);
  assert.equal(mindBillingUrl("http://127.0.0.1:9000/developer/v1"), "http://127.0.0.1:9000/#/billing");
  assert.equal(new MindCredits({ mindBaseUrl: "https://mindapp.onrender.com/developer/v1" }).defaultUpgradeUrl, MIND_BILLING_URL);
});

test("the page may load Stripe.js and frame Stripe Embedded Checkout, and nothing else new", () => {
  assert.match(STATIC_CSP, /script-src 'self' https:\/\/js\.stripe\.com;/);
  // 'self': the Workspace canvas frame (/canvas/view/<ticket>, served with its own strict policy, gateway/canvas.ts).
  assert.match(STATIC_CSP, /frame-src 'self' https:\/\/js\.stripe\.com https:\/\/checkout\.stripe\.com https:\/\/hooks\.stripe\.com;/);
  assert.match(STATIC_CSP, /frame-ancestors 'none'/);
});

test("wiring: locked models, billing notices and the usage panel all open the in-app modal", () => {
  const app = read("app.js");
  assert.match(app, /initUpgrade\(\{/);
  assert.match(app, /onUpgrade: upgradeAllowed\(\) \?/);
  assert.match(app, /isPlanNotice\(it\.text\) && upgradeAllowed\(\)/);
  assert.match(read("index.html"), /id="plan-upgrade"[^>]*>Upgrade plan</);
  assert.match(read("models.js"), /else if \(onUpgrade\) \{ setOpen\(false\); onUpgrade\(r\); \}/);
  assert.match(read("upgrade.js"), /createEmbeddedCheckoutPage/);
});


test("MIND Free: the storage price line is MIND's live numbers, and says Database Only is not free past the free amount", () => {
  assert.equal(storageLine({ freeMb: 512, basePriceUsd: 5, baseIncludedGb: 1, perGbMonthUsd: 0.85 }), "Free up to 512 MB of storage, then $5/month with 1 GB included, then $0.85 per GB-month.");
  assert.equal(storageLine({ freeMb: null }), "");
  assert.equal(storageLine({ freeMb: 512, basePriceUsd: 9, baseIncludedGb: 1, perGbMonthUsd: 0.95 }), "Free up to 512 MB of storage, then $9/month with 1 GB included, then $0.95 per GB-month.");
  const now = new Date("2026-12-02T12:00:00Z");
  assert.match(refillLine("2026-12-09T12:00:00Z", now), /^Your free usage refills every week\. Next refill: .+\.$/);
  assert.equal(refillLine("2026-12-01T12:00:00Z", now), "Your free usage refills the next time you use a premium model.");
  assert.equal(refillLine(null, now), "");
  const src = read("mindfree.js");
  assert.match(src, /Database Only is not free past \$\{v\.storage\.freeMb\} MB\./);
  // Free Forever with a MIND server address was verified end to end on Dec 2 2026; the own-Postgres bridge was not.
  assert.match(src, /option\("Free Forever", \[/);
  assert.match(src, /form\("free-forever"\)/);
  assert.match(src, /payload\.serverUrl = server\.value\.trim\(\)/, "the server address goes to MIND, which verifies it");
  assert.match(src, /"\$0\. Your own AI key, and MIND running on your own Mac \(MIND for Mac in local mode\) or your own server\."/);
  assert.doesNotMatch(src, /useDbBridge|option\("[^"\n]*(bridge|own database)/i, "the database bridge is not offered: it was not verified end to end");
});

test("free usage: the server's notice opens the screen; the picker shows what is left", () => {
  assert.equal(isFreeUsageUp(FREE_USAGE_UP_NOTICE), true);
  assert.equal(isFreeUsageUp("Answered on the free model"), false);
  assert.equal(freeUsageLine({ left: 12.5, granted: 25 }), "Free usage: 50% left for premium models · free models unlimited");
  assert.equal(freeUsageLine({ left: 0, granted: 25 }), "Free usage is up until the weekly refill · free models stay unlimited");
  assert.equal(freeUsageLine(null), "");
  const n = normalizeModels({ models: [{ id: "a/b", allowed: true }], freeUsage: { left: 3, granted: 25 }, freeModel: "nvidia/x:free" });
  assert.deepEqual(n.freeUsage, { left: 3, granted: 25 });
  assert.equal(n.freeModel, "nvidia/x:free");
  const app = read("app.js");
  assert.match(app, /isFreeUsageUp\(ev\.text\) && id === state\.currentId\) mindFree\.freeUsageUp\(\)/);
  assert.match(app, /notify\(`Switched to \$\{models\.labelOf\(id\)\}\. You're on MIND Free: free models are unlimited\.`\)/, "the switch is said out loud");
  const mf = read("mindfree.js");
  assert.match(mf, /"Your free usage is up\."/);
  assert.match(mf, /"Continue with MIND Free"/);
});

test("Continue with MIND Free picks a free model the list really offers, even when the configured one dropped out", () => {
  const rows = [{ id: "a/paid", allowed: true, free: false }, { id: "q/one:free", allowed: true, free: true }, { id: "z/locked", allowed: false, free: false }];
  assert.equal(pickFreeModel(rows, "q/one:free"), "q/one:free");
  assert.equal(pickFreeModel(rows, "nvidia/gone:free"), "q/one:free");
  assert.equal(pickFreeModel([{ id: "a/paid", allowed: true, free: false }], "nvidia/gone:free"), "");
});
