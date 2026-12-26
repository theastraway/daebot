// Connect iMessage (Account menu): the user's own iMessage number for texting their Daebot, a separate monthly subscription.
//   GET  /imessage-line                 { available, priceUsd, line: null | { status, number, phone, cancelsAtPeriodEnd, pastDue } }
//   POST /imessage-line/checkout        { phone } -> Stripe Embedded Checkout in this modal (web/upgrade.js loads Stripe)
//   GET  /imessage-line/checkout/:id    after paying: the line, while its number is being set up
//   PUT  /imessage-line/phone, POST /imessage-line/cancel
// MIND sells the line, buys the number after payment and answers the texts with this user's Daebot. Only the phone entered here is answered.
// The iPhone app never shows this (App Store rules on in-app purchases). DOM is createElement + textContent.

import { loadStripe, upgradeAllowed } from "./upgrade.js";
import { writeClipboard } from "./msgmenu.js";

/** "+19145550123" -> "+1 (914) 555-0123"; other countries as they are. */
export function phoneLabel(p) {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(p || "");
  return m ? `+1 (${m[1]}) ${m[2]}-${m[3]}` : p || "";
}

/** What the modal shows: "offer", "setup", "live", "attention" or "off". */
export function lineState(v) {
  if (v && v.line) return v.line.status === "live" ? "live" : v.line.status === "needs_attention" ? "attention" : "setup";
  return v && v.available ? "offer" : "off";
}

/** The number typed, checked before anything is sent: an error to show, or "". */
export function phoneError(raw) {
  const s = String(raw || "").trim();
  const d = s.replace(/\D/g, "").length;
  const ok = s.startsWith("+") ? d >= 8 && d <= 15 : d === 10 || (d === 11 && s.replace(/\D/g, "")[0] === "1");
  return ok ? "" : "Enter your mobile number with its area code.";
}

export function initImessage({ json, h, notify, item, closeMenu }) {
  let closeOpen = null;

  // The menu item shows once there is something behind it.
  async function refresh() {
    if (!item || !upgradeAllowed()) return;
    try {
      const v = await json("/imessage-line");
      item.hidden = lineState(v) === "off";
      item.querySelector("span").textContent = v.line ? "iMessage" : "Connect iMessage";
    } catch { item.hidden = true; }
  }

  function open() {
    if (closeOpen || !upgradeAllowed()) return;
    const prev = document.activeElement;
    const back = h("div", "gate-token modal"); back.id = "imessage-modal";
    const card = h("div", "token-card bot-card im-card"); card.setAttribute("role", "dialog"); card.setAttribute("aria-modal", "true"); card.setAttribute("aria-labelledby", "im-title");
    const title = h("h2", "", "Connect iMessage"); title.id = "im-title";
    const body = h("div", "up-body im-body", "Loading…"); body.setAttribute("aria-live", "polite");
    const close = h("button", "btn-quiet up-close", "Close"); close.type = "button";
    card.append(title, body, close); back.append(card);
    let checkout = null, poll = null;
    const dropCheckout = () => { try { checkout && checkout.destroy && checkout.destroy(); } catch { /* gone */ } checkout = null; };
    const done = () => {
      clearTimeout(poll); dropCheckout();
      document.removeEventListener("keydown", onKey, true);
      back.remove(); closeOpen = null; void refresh();
      try { prev && prev.focus && prev.focus(); } catch { /* gone */ }
    };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(); } };
    close.addEventListener("click", done);
    back.addEventListener("mousedown", (e) => { if (e.target === back) done(); });
    document.addEventListener("keydown", onKey, true);
    document.body.append(back); close.focus(); closeOpen = done;

    const alive = () => closeOpen === done;
    const text = (t, cls = "up-sub") => h("p", cls, t);
    const button = (label, cls, on) => { const b = h("button", cls, label); b.type = "button"; b.addEventListener("click", () => on(b)); return b; };
    const status = () => { const s = h("p", "up-err"); s.setAttribute("role", "status"); s.hidden = true; return s; };
    const say = (el, t) => { el.textContent = t; el.hidden = !t; };
    const phoneField = (value) => {
      const l = h("label", "cap-f"), i = h("input", "fld");
      i.type = "tel"; i.autocomplete = "tel"; i.placeholder = "(555) 555-0123"; i.value = value || "";
      l.append(h("span", "fld-label", "Your mobile number"), i);
      return [l, i];
    };

    function paint(v) {
      if (!alive()) return;
      clearTimeout(poll); dropCheckout();
      ({ offer: paintOffer, setup: paintSetup, live: paintLive, attention: paintAttention, off: paintOff })[lineState(v)](v);
    }
    const paintOff = () => body.replaceChildren(text("Connect iMessage is not available yet."));

    function paintOffer(v) {
      const [row, input] = phoneField(""), err = status();
      const add = button(`Add line for $${v.priceUsd} a month`, "btn-primary", async (b) => {
        const bad = phoneError(input.value);
        say(err, bad);
        if (bad) { input.focus(); return; }
        b.disabled = true;
        try { await pay(await json("/imessage-line/checkout", { method: "POST", body: JSON.stringify({ phone: input.value.trim() }) }), v); }
        catch (e) { say(err, (e && e.message) || "The checkout could not start."); b.disabled = false; }
      });
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") add.click(); });
      body.replaceChildren(
        text("Get a phone number that belongs to your Daebot, and text it from Messages like anyone else."),
        row, err, add,
        text("Your Daebot answers only the mobile number you enter here. Billed monthly on top of your plan. Cancel anytime.", "drawer-fine up-fine"),
      );
      input.focus();
    }

    async function pay(r, v) {
      if (!alive()) return;
      if (r.status === "simulated") return waitForLine(r.sessionId);
      if (r.status !== "embedded" || !r.clientSecret || !r.publishableKey) throw new Error("The checkout could not start.");
      const Stripe = await loadStripe();
      const stripe = Stripe(r.publishableKey);
      const init = stripe.createEmbeddedCheckoutPage ? stripe.createEmbeddedCheckoutPage.bind(stripe) : stripe.initEmbeddedCheckout.bind(stripe);
      const c = await init({ fetchClientSecret: async () => r.clientSecret, onComplete: () => { waitForLine(r.sessionId); } });
      if (!alive()) { c.destroy?.(); return; }
      checkout = c;
      const host = h("div", "up-checkout");
      body.replaceChildren(host, button("Back", "btn-quiet sm up-back", () => paint(v)));
      c.mount(host);
    }

    // Paid: the number is bought now, which takes a few seconds.
    async function waitForLine(sessionId, tries = 0) {
      if (!alive()) return;
      if (!tries) { dropCheckout(); body.replaceChildren(text("Payment received. Setting up your number…")); }
      let v = null;
      try { v = await json(`/imessage-line/checkout/${encodeURIComponent(sessionId)}`); } catch { /* try again */ }
      if (!alive()) return;
      if (v && v.line && v.line.status !== "setting_up") return paint(v);
      if (tries < 20) { poll = setTimeout(() => waitForLine(sessionId, tries + 1), 2000); return; }
      paintSetup();
    }

    const paintSetup = () => {
      body.replaceChildren(text("Payment received. Your number is still being set up."), text("You can close this. The number appears here when it is ready, and you won't be charged again.", "drawer-fine up-fine"));
      poll = setTimeout(() => load(true), 15000);
    };
    const paintAttention = () => body.replaceChildren(
      text("Your payment went through, but your number could not be finished automatically."),
      text("Our team has been alerted and will finish it. You won't be charged again.", "drawer-fine up-fine"));

    function paintLive(v) {
      const l = v.line, err = status();
      title.textContent = "iMessage";
      const acts = h("div", "cap-acts");
      const msg = h("a", "btn-primary", "Text your Daebot"); msg.href = `sms:${l.number}`;
      acts.append(msg, button("Copy number", "btn-quiet", async () => { await writeClipboard(l.number); notify("Number copied."); }));
      const [row, input] = phoneField(phoneLabel(l.phone));
      const save = button("Save", "btn-quiet sm", async (b) => {
        const bad = phoneError(input.value); say(err, bad); if (bad) return;
        b.disabled = true;
        try { paint(await json("/imessage-line/phone", { method: "PUT", body: JSON.stringify({ phone: input.value.trim() }) })); notify("Saved. Your Daebot now answers that number."); }
        catch (e) { say(err, e.message); b.disabled = false; }
      });
      const phoneRow = h("div", "im-phone"); phoneRow.append(row, save);
      const end = async (b, keep) => {
        b.disabled = true;
        try { paint(await json("/imessage-line/cancel", { method: "POST", body: JSON.stringify({ keep }) })); }
        catch (e) { say(err, e.message); b.disabled = false; }
      };
      const cancel = l.cancelsAtPeriodEnd
        ? button("Keep my line", "btn-quiet sm up-back", (b) => end(b, true))
        : button("Cancel line", "btn-quiet sm up-back", (b) => {
          b.replaceWith(text("Your number stops working when the paid month ends, and you can't get the same one back."),
            button("Yes, cancel my line", "btn-quiet sm up-back", (y) => end(y, false)));
        });
      body.replaceChildren(
        h("p", "im-number", phoneLabel(l.number)),
        text("This is your Daebot's number. Save it to your contacts and send it a text to start."),
        acts,
        ...(l.pastDue ? [text("Your last payment didn't go through. Update your card from Stripe's email to keep your number.", "up-err")] : []),
        phoneRow, text("Your Daebot answers only this number.", "drawer-fine up-fine"), err,
        ...(l.cancelsAtPeriodEnd ? [text("Your line is cancelled and ends when the paid month does.")] : []),
        cancel,
      );
    }

    async function load(quiet) {
      try { paint(await json("/imessage-line")); }
      catch (e) { if (alive() && !quiet) body.replaceChildren(text((e && e.message) || "Could not load.", "up-err")); }
    }
    void load();
  }

  if (item) item.addEventListener("click", () => { closeMenu?.(); open(); });
  void refresh();
  return { open, refresh };
}
