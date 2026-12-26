// Upgrade plan: a modal inside Daebot. Plan cards, then Stripe Embedded Checkout mounted in the same modal, so the buyer never leaves
// the app. The gateway proxies MIND's /billing/* with the signed-in user's own key (src/gateway/index.ts billingApi); MIND makes the
// same subscription checkout as its own Billing page and its Stripe webhook fulfils it. On completion the plan, the usage line and the
// model list are re-read, so paid models unlock without a reload.
// The iPhone app never shows this (App Store rules on in-app purchases): there the button is hidden. DOM is createElement + textContent.

const STRIPE_JS = "https://js.stripe.com/endive/stripe.js"; // current Stripe.js: createEmbeddedCheckoutPage for ui_mode embedded_page

/** True where buying a plan inside the page is allowed: web and the desktop app, never the iOS app shell. */
export function upgradeAllowed(doc = document) {
  return !doc.documentElement.classList.contains("ios-app");
}

/** "$29/mo" */
export function priceLabel(p) {
  if (!p || !p.price) return "Free";
  return `$${p.price}/${p.interval === "year" ? "yr" : "mo"}`;
}

/** The plan to suggest first: the cheapest purchasable plan above the current one. */
export function suggestedTier(plans) {
  const cur = (plans || []).find((p) => p.current);
  const up = (plans || []).filter((p) => p.purchasable && !p.current && (!cur || p.price > cur.price)).sort((a, b) => a.price - b.price);
  return up.length ? up[0].tier : "";
}

let stripeLoad = null;
export function loadStripe() {
  if (globalThis.Stripe) return Promise.resolve(globalThis.Stripe);
  if (stripeLoad) return stripeLoad;
  stripeLoad = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = STRIPE_JS; s.async = true;
    s.onload = () => (globalThis.Stripe ? resolve(globalThis.Stripe) : reject(new Error("Stripe did not load")));
    s.onerror = () => { stripeLoad = null; reject(new Error("Could not load the secure checkout. Check your connection and try again.")); };
    document.head.append(s);
  });
  return stripeLoad;
}

export function initUpgrade({ json, h, notify, onUpgraded, onMindFree }) {
  let openDone = null;

  function open(opts = {}) {
    if (!upgradeAllowed()) { notify("Plans can be changed on m-i-n-d.ai."); return; }
    if (openDone) return;
    const prev = document.activeElement;
    const back = h("div", "gate-token modal"); back.id = "upgrade-modal";
    const card = h("div", "token-card bot-card up-card"); card.setAttribute("role", "dialog"); card.setAttribute("aria-modal", "true"); card.setAttribute("aria-labelledby", "up-title");
    const title = h("h2", "", "Upgrade your plan"); title.id = "up-title";
    const sub = h("p", "up-sub", opts.reason || "MIND and Daebot share one plan. Pick one and pay here, without leaving Daebot.");
    const body = h("div", "up-body", "Loading plans…");
    const close = h("button", "btn-quiet up-close", "Close"); close.type = "button";
    card.append(title, sub, body, close);
    back.append(card);
    let checkout = null, poll = null, finished = false;
    const done = () => {
      if (poll) clearTimeout(poll);
      try { checkout && checkout.destroy && checkout.destroy(); } catch { /* already gone */ }
      document.removeEventListener("keydown", onKey, true);
      back.remove(); openDone = null;
      try { prev && prev.focus && prev.focus(); } catch { /* gone */ }
    };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(); } };
    close.addEventListener("click", done);
    back.addEventListener("click", (e) => { if (e.target === back) done(); });
    document.addEventListener("keydown", onKey, true);
    document.body.append(back);
    close.focus();
    openDone = done;

    const fail = (msg) => { body.replaceChildren(h("p", "up-err", msg)); };

    async function success(tierName) {
      if (finished) return;
      finished = true;
      body.replaceChildren(h("p", "up-ok", `You're on ${tierName || "your new plan"}. Paid models are unlocked.`));
      title.textContent = "Plan upgraded";
      sub.textContent = "Your MIND account and Daebot now share the new plan.";
      close.textContent = "Done";
      try { await onUpgraded?.(); } catch { /* the next refresh picks it up */ }
    }

    async function waitForComplete(sessionId, tierName, tries = 0) {
      try {
        const st = await json(`/billing/checkout/${encodeURIComponent(sessionId)}`);
        if (st.status === "complete") return success(tierName);
      } catch { /* keep trying for a short while */ }
      if (tries > 20) return success(tierName); // Stripe said complete; MIND's webhook can lag. The plan line catches up on its own.
      poll = setTimeout(() => waitForComplete(sessionId, tierName, tries + 1), 1500);
    }

    async function choose(p) {
      body.replaceChildren(h("p", "up-sub", `Starting secure checkout for ${p.name}…`));
      let r;
      try { r = await json("/billing/checkout", { method: "POST", body: JSON.stringify({ tier: p.tier }) }); }
      catch (e) { return fail(e.message || "Could not start the upgrade."); }
      if (r.status === "changed") return success(p.name);
      if (r.status === "checkout" && r.url) { window.open(r.url, "_blank", "noopener"); return fail("Your old plan needs one extra step. Finish it in the window that opened."); }
      if (r.status !== "embedded" || !r.clientSecret || !r.publishableKey) return fail("Could not start the upgrade.");
      let Stripe;
      try { Stripe = await loadStripe(); } catch (e) { return fail(e.message); }
      const host = h("div", "up-checkout"); host.id = "up-checkout";
      const backBtn = h("button", "btn-quiet sm up-back", "Back to plans"); backBtn.type = "button";
      backBtn.addEventListener("click", () => { try { checkout && checkout.destroy && checkout.destroy(); } catch { /* gone */ } checkout = null; showPlans(); });
      body.replaceChildren(h("p", "up-pick", `${p.name} · ${priceLabel(p)}`), host, backBtn);
      try {
        const stripe = Stripe(r.publishableKey);
        const init = stripe.createEmbeddedCheckoutPage ? stripe.createEmbeddedCheckoutPage.bind(stripe) : stripe.initEmbeddedCheckout.bind(stripe);
        checkout = await init({ fetchClientSecret: async () => r.clientSecret, onComplete: () => { backBtn.hidden = true; waitForComplete(r.sessionId, p.name); } });
        if (openDone !== done) { checkout.destroy?.(); return; }
        checkout.mount(host);
      } catch (e) { fail(e && e.message ? e.message : "The secure checkout could not open."); }
    }

    let plans = null;
    function showPlans() {
      if (!plans) return;
      const grid = h("div", "up-grid");
      const suggest = opts.tier || suggestedTier(plans.plans);
      for (const p of plans.plans) {
        if (p.tier === "free" && !p.current) continue;
        const c = h("div", `up-plan${p.current ? " current" : ""}${p.tier === suggest ? " suggested" : ""}`);
        c.append(h("div", "up-name", p.name), h("div", "up-price", priceLabel(p)));
        if (p.description) c.append(h("div", "up-desc", p.description));
        const ul = h("ul", "up-feats");
        for (const f of p.features.slice(0, 4)) ul.append(h("li", "", f));
        c.append(ul);
        const b = h("button", p.current ? "btn-quiet" : p.tier === suggest ? "btn-primary" : "btn-quiet", p.current ? "Current plan" : `Choose ${p.name}`);
        b.type = "button"; b.disabled = p.current || !p.purchasable;
        if (!p.current && p.purchasable) b.addEventListener("click", () => choose(p));
        c.append(b);
        grid.append(c);
      }
      const fine = h("p", "drawer-fine up-fine", "Billed monthly by MIND through Stripe. Cancel anytime from your MIND billing page.");
      const kids = [grid, fine];
      if (onMindFree && plans.currentTier === "free") {
        const mf = h("button", "btn-quiet sm up-free", "Stay on MIND Free: how it works"); mf.type = "button";
        mf.addEventListener("click", () => { done(); onMindFree(); });
        kids.push(mf);
      }
      body.replaceChildren(...kids);
      const first = grid.querySelector("button.btn-primary") || grid.querySelector("button:not([disabled])");
      if (first) first.focus();
    }

    json("/billing/plans").then((v) => { plans = v; if (opts.tier && v.plans.some((p) => p.tier === opts.tier && p.purchasable && !p.current) && opts.direct) return choose(v.plans.find((p) => p.tier === opts.tier)); showPlans(); })
      .catch((e) => fail(e.message || "Plans could not be loaded."));
  }

  return { open, allowed: () => upgradeAllowed() };
}
