// MIND Free, in the app: the "Your free usage is up" screen (Upgrade or Continue with MIND Free) and the MIND Free explainer, which
// sets up Database Only (your own AI key, MIND keeps your memory) through MIND's own setup (gateway /billing/mode*, MINDapp
// pricing_mode_service: the key is verified live and stored encrypted by MIND).
// Free Forever ($0: your own key AND MIND running on your own Mac or server) is offered with a server URL, the path verified end to end
// on Dec 2 2026 (MIND for Mac's local engine behind a public https tunnel: MIND verified the key and the server, entitled the account,
// refused the server once the tunnel closed, and turned off cleanly). The own-Postgres bridge option is not offered here.
// Every price shown comes from MIND (GET /billing/mode storage_pricing); nothing here is a hard-coded claim. DOM is createElement only.

/** "Free up to 512 MB of storage, then $9/month with 1 GB included, then $0.95 per GB-month." from MIND's live numbers. */
export function storageLine(sp) {
  if (!sp || typeof sp.freeMb !== "number") return "";
  const parts = [`Free up to ${sp.freeMb} MB of storage`];
  if (typeof sp.basePriceUsd === "number" && sp.basePriceUsd > 0) parts.push(`then $${sp.basePriceUsd}/month with ${sp.baseIncludedGb ?? 1} GB included`);
  if (typeof sp.perGbMonthUsd === "number" && sp.perGbMonthUsd > 0) parts.push(`then $${sp.perGbMonthUsd} per GB-month`);
  return `${parts.join(", ")}.`;
}

/** When the weekly free usage comes back, in words: "on Tuesday, Dec 9". "" when unknown. */
export function refillLine(iso, now = new Date()) {
  const d = iso ? new Date(iso) : null;
  if (!d || isNaN(d.getTime())) return "";
  if (d.getTime() <= now.getTime()) return "Your free usage refills the next time you use a premium model.";
  const day = d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  return `Your free usage refills every week. Next refill: ${day}.`;
}

/** The free usage notice from the server (provider/mind.ts FREE_USAGE_UP_NOTICE). */
export function isFreeUsageUp(text) { return /^Your free usage is up\b/.test(String(text || "")); }

const MODE_NAME = { db_only: "Database Only", free_forever: "Free Forever", standard: "" };

export function initMindFree({ json, h, notify, upgrade, canUpgrade, onContinueFree, onChanged }) {
  let open = null;

  function modal(id, titleText) {
    if (open) open();
    const prev = document.activeElement;
    const back = h("div", "gate-token modal"); back.id = id;
    const card = h("div", "token-card bot-card mf-card"); card.setAttribute("role", "dialog"); card.setAttribute("aria-modal", "true"); card.setAttribute("aria-labelledby", `${id}-title`);
    const title = h("h2", "", titleText); title.id = `${id}-title`;
    card.append(title);
    back.append(card);
    const done = () => { document.removeEventListener("keydown", onKey, true); back.remove(); if (open === done) open = null; try { prev && prev.focus && prev.focus(); } catch { /* gone */ } };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(); } };
    back.addEventListener("click", (e) => { if (e.target === back) done(); });
    document.addEventListener("keydown", onKey, true);
    document.body.append(back);
    open = done;
    return { card, title, done };
  }

  /** "Your free usage is up." Upgrade (in-app checkout) or Continue with MIND Free (switches to the free model, said out loud). */
  function freeUsageUp() {
    if (open && document.getElementById("free-up")) return;
    const { card, done } = modal("free-up", "Your free usage is up.");
    card.append(h("p", "up-sub", "Premium models are paused until your weekly refill, or upgrade now. Free models stay unlimited on MIND Free, and your memory stays yours either way."));
    const when = h("p", "mf-line", "");
    card.append(when);
    json("/billing/mode").then((v) => { const t = refillLine(v && v.freeUsage && v.freeUsage.refillsAt); if (t) when.textContent = t; }).catch(() => { /* the date is a nicety */ });
    const row = h("div", "row mf-actions");
    if (canUpgrade()) {
      const up = h("button", "btn-primary", "Upgrade"); up.type = "button";
      up.addEventListener("click", () => { done(); upgrade.open(); });
      row.append(up);
    }
    const cont = h("button", canUpgrade() ? "btn-quiet" : "btn-primary", "Continue with MIND Free"); cont.type = "button";
    cont.addEventListener("click", async () => { cont.disabled = true; done(); await onContinueFree(); });
    row.append(cont);
    const how = h("button", "btn-quiet sm mf-how", "How MIND Free works"); how.type = "button";
    how.addEventListener("click", () => { done(); explainer(); });
    card.append(row, how);
    (row.querySelector("button") || cont).focus();
  }

  /** The MIND Free explainer: what MIND Free is, and the two ways to run any model with your own key, each set up right here. */
  function explainer() {
    const { card, done } = modal("mind-free", "MIND Free");
    const body = h("div", "mf-body", "Loading…");
    const close = h("button", "btn-quiet up-close", "Close"); close.type = "button";
    close.addEventListener("click", () => done());
    card.append(body, close);
    close.focus();
    let view = null;

    const option = (name, lines, btnText, onClick) => {
      const box = h("div", "mf-opt");
      box.append(h("div", "up-name", name));
      for (const l of lines) if (l) box.append(h("p", "mf-line", l));
      if (btnText) { const b = h("button", "btn-quiet", btnText); b.type = "button"; b.addEventListener("click", onClick); box.append(b); }
      return box;
    };

    function paint() {
      const v = view;
      const kids = [h("p", "up-sub", "On MIND Free, free AI models are unlimited. To run any model you like without a MIND plan, bring your own AI key:")];
      const on = MODE_NAME[v.mode] || "";
      if (on) {
        const cur = h("div", "mf-opt mf-on");
        cur.append(h("div", "up-name", `${on} is on`), h("p", "mf-line", v.llm.configured ? `Daebot runs on your ${v.llm.provider || ""} key${v.llm.keyLast4 ? ` ending ${v.llm.keyLast4}` : ""}${v.llm.model ? `, model ${v.llm.model}` : ""}.` : "Add your AI key to keep going."));
        const off = h("button", "btn-quiet sm", "Turn off"); off.type = "button";
        off.addEventListener("click", async () => { off.disabled = true; try { view = await json("/billing/mode", { method: "DELETE" }); notify("Back on the standard MIND plan."); await onChanged?.(); paint(); } catch (e) { off.disabled = false; notify(e.message); } });
        cur.append(off);
        kids.push(cur);
      }
      kids.push(option("Database Only", [
        "Your own AI key. MIND keeps your memory, so every app and agent on your MIND still shares it.",
        storageLine(v.storage) + (typeof v.storage.freeMb === "number" ? ` Database Only is not free past ${v.storage.freeMb} MB.` : ""),
      ], v.mode === "db_only" ? "" : "Set up Database Only", () => form("db-only")));
      kids.push(option("Free Forever", [
        "$0. Your own AI key, and MIND running on your own Mac (MIND for Mac in local mode) or your own server.",
        "Your MIND server needs a public https address. MIND checks that it answers as a MIND server before Free Forever turns on.",
      ], v.mode === "free_forever" ? "" : "Set up Free Forever", () => form("free-forever")));
      body.replaceChildren(...kids);
    }

    function form(which) {
      const f = h("div", "mf-form");
      const ff = which === "free-forever";
      const name = ff ? "Free Forever" : "Database Only";
      f.append(h("div", "up-name", name));
      const lab = (t, el) => { const l = h("label", "ss-lab", t); const id = `mf-${Math.random().toString(36).slice(2, 8)}`; el.id = id; l.htmlFor = id; f.append(l, el); return el; };
      const prov = lab("AI provider", h("select", "fld"));
      for (const p of view.providers) { const o = h("option", "", p.label); o.value = p.id; prov.append(o); }
      const key = lab("API key", h("input", "fld")); key.type = "password"; key.autocomplete = "off"; key.placeholder = view.llm.configured ? "Leave empty to use the key already saved" : "Paste your key";
      const model = lab("Model", h("input", "fld")); model.type = "text"; model.placeholder = "e.g. openai/gpt-5-mini";
      if (view.llm.model) model.value = view.llm.model;
      const baseUrl = lab("Base URL (custom provider only)", h("input", "fld")); baseUrl.type = "url"; baseUrl.placeholder = "https://…/v1";
      const server = ff ? lab("Your MIND server address", h("input", "fld")) : null;
      if (server) { server.type = "url"; server.placeholder = "https://your-server.example.com"; }
      const msg = h("p", "mf-line", "Your key is checked with the provider right now and stored encrypted in MIND. It is never shown again.");
      const row = h("div", "row");
      const go = h("button", "btn-primary", `Turn on ${name}`); go.type = "button";
      const backB = h("button", "btn-quiet", "Back"); backB.type = "button";
      backB.addEventListener("click", () => paint());
      go.addEventListener("click", async () => {
        go.disabled = true; msg.textContent = ff ? "Checking your key and your server…" : "Checking your key…"; msg.className = "mf-line";
        try {
          const payload = { provider: prov.value, apiKey: key.value, model: model.value.trim(), baseUrl: baseUrl.value.trim() };
          if (server) payload.serverUrl = server.value.trim();
          view = await json(`/billing/mode/${which}`, { method: "PUT", body: JSON.stringify(payload) });
          key.value = "";
          notify(`${name} is on. Daebot now runs on your own key.`);
          await onChanged?.();
          paint();
        } catch (e) { go.disabled = false; msg.textContent = e.message || "That did not work."; msg.className = "mf-line up-err"; }
      });
      row.append(go, backB);
      f.append(msg, row);
      body.replaceChildren(f);
      prov.focus();
    }

    json("/billing/mode").then((v) => {
      view = v;
      if (!v.available) { body.replaceChildren(h("p", "up-sub", "On MIND Free, free AI models are unlimited. Bringing your own AI key is not available on this account yet.")); return; }
      paint();
    }).catch((e) => body.replaceChildren(h("p", "up-err", e.message || "MIND Free options could not be loaded.")));
  }

  return { freeUsageUp, explainer };
}
