// Daebot Studio: the Portfolio room (desktop app only). Every MIND account saved on this computer, side by side: bots, working, needs you,
// done today. The desktop's main process asks each account with its own key (window.mindclawDesktop.accounts.portfolio); the active
// account's row uses this Studio's own live view. "Open" shows an account in a window of its own: it NEVER switches the active account.

/** The desktop bridge when the Portfolio can work here, else null (the browser, or an older desktop app). */
export const portfolioBridge = (w = typeof window === "undefined" ? undefined : window) => {
  const a = w && w.mindclawDesktop && w.mindclawDesktop.accounts;
  return a && typeof a.portfolio === "function" && typeof a.open === "function" ? a : null;
};

/** Rows to draw: the active account takes the live view's counts; the totals line sums every account that answered. */
export function portfolioRows(rows, view) {
  const out = (rows || []).map((r) => (r.active && view ? { ...r, ok: true, live: true, bots: view.bots.filter((b) => b.id !== "main").length, working: view.bots.filter((b) => b.status === "working").length, needsYou: view.needsYou.length, doneToday: view.today.completed, proposed: (view.proposals || []).length } : r));
  const ok = out.filter((r) => r.ok);
  const sum = (k) => ok.reduce((n, r) => n + (r[k] || 0), 0);
  return { rows: out, totals: { accounts: out.length, bots: sum("bots"), working: sum("working"), needsYou: sum("needsYou"), doneToday: sum("doneToday") } };
}

/** The room. ctx: { h, view, bridge, state: { rows, at, loading, error }, reload() }. */
export function roomPortfolio(ctx) {
  const { h, bridge } = ctx;
  const wrap = h("div", "pf-room");
  const head = h("div", "org-head");
  const t = h("div", "org-title");
  const { rows, totals } = portfolioRows(ctx.state.rows, ctx.view);
  t.append(h("h2", "org-h", "Portfolio"), h("p", "org-sub", rows.length ? `${totals.accounts} ${totals.accounts === 1 ? "account" : "accounts"} · ${totals.bots} bots · ${totals.working} working · ${totals.needsYou} waiting on you · ${totals.doneToday} done today` : "Your saved accounts"));
  const again = h("button", "sp-btn", ctx.state.loading ? "Checking…" : "Check again"); again.type = "button"; again.disabled = !!ctx.state.loading;
  again.addEventListener("click", () => ctx.reload());
  head.append(t, again);
  wrap.append(head);
  wrap.append(h("p", "org-hint", "Each account is asked with its own sign-in. Open shows it in a window of its own; the account this app runs as does not change."));
  if (ctx.state.error) wrap.append(h("p", "sp-state err", ctx.state.error));
  const list = h("ul", "pf-list"); list.setAttribute("aria-label", "Accounts");
  for (const r of rows) {
    const li = h("li", `pf-row${r.active ? " active" : ""}`);
    const id = h("div", "pf-id");
    const nm = h("div", "org-name"); nm.append(h("strong", "", r.name));
    if (r.active) nm.append(h("span", "org-status working", "This app"));
    id.append(nm, h("span", "pf-where", r.active ? "Live, from this Studio" : r.ok ? "From daebot.live" : r.error || "Not checked yet"));
    const stats = h("dl", "pf-stats");
    const stat = (k, v, cls) => { const s = h("div", `pf-stat${cls ? ` ${cls}` : ""}`); s.append(h("dd", "", r.ok ? String(v) : "–"), h("dt", "", k)); stats.append(s); };
    stat("bots", r.bots); stat("working", r.working); stat("need you", r.needsYou, r.ok && r.needsYou ? "warn" : ""); stat("done today", r.doneToday);
    const act = h("div", "pf-act");
    if (!r.active) {
      const open = h("button", "sp-btn", "Open"); open.type = "button"; open.setAttribute("aria-label", `Open ${r.name} in its own window`);
      open.addEventListener("click", async () => { open.disabled = true; try { const x = await bridge.open(r.id); if (x && x.ok === false && x.error) open.title = x.error; } finally { open.disabled = false; } });
      act.append(open);
    }
    li.append(id, stats, act);
    list.append(li);
  }
  if (!rows.length && !ctx.state.loading) wrap.append(h("p", "org-hint", "No saved accounts yet. Add one from Account in the sidebar."));
  wrap.append(list);
  return wrap;
}
