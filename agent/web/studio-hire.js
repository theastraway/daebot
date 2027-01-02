// Daebot Studio: hiring. A bot that wants a new teammate on a turn you did not start files a proposal (bot_manage); it waits on you in the
// needs strip and shows on the Org chart as a dashed "proposed" card under its would-be manager. Approve makes the bot exactly as proposed,
// Decline sends an optional note back to the proposer. "Hire a team" (Org chart header) previews a ready-made team as a tree and installs it
// in one action. Everything is built with createElement and textContent; the pure helpers are exported for tests.

/** Pending proposals by the slug of their would-be manager ("main" when none). A proposal may sit under another proposal. */
export function proposalsBy(proposals) {
  const out = new Map();
  for (const p of proposals || []) {
    const up = p.reportsTo && p.reportsTo !== p.slug ? p.reportsTo : "main";
    if (!out.has(up)) out.set(up, []);
    out.get(up).push(p);
  }
  return out;
}

/** A team template as a tree: [{ bot, kids: [...] }] from the lead(s) down. */
export function teamTree(bots) {
  const list = bots || [];
  const slugs = new Set(list.map((b) => b.slug));
  const node = (b, seen) => ({ bot: b, kids: list.filter((c) => c.reportsTo === b.slug && !seen.has(c.slug)).map((c) => { seen.add(c.slug); return node(c, seen); }) });
  const seen = new Set();
  return list.filter((b) => !slugs.has(b.reportsTo)).map((b) => { seen.add(b.slug); return node(b, seen); });
}

/** The app's json() throws the REST error code; these say it in words. */
export const HIRE_ERRORS = {
  manager_pending: "Approve its manager first: it would report to a bot that is still a proposal.",
  bot_limit: "Your plan's bot limit is reached. Upgrade to add more bots.",
  duplicate: "A bot with that name already exists. Decline this one, or rename that bot first.",
  decided: "That proposal was already answered.",
  not_found: "That is gone: it was answered somewhere else.",
  approve_failed: "The bot could not be made. Open the proposer's thread to see why.",
  install_failed: "Nothing was installed.",
};
export const errText = (e) => { const m = String((e && e.message) || e || ""); return HIRE_ERRORS[m] || m.slice(0, 240) || "That did not work."; };

/** The one-line summary of what an install did, from the REST answer. */
export function installSummary(r) {
  const parts = [];
  if (r.created) parts.push(`${r.created} hired`);
  if (r.updated) parts.push(`${r.updated} already there, updated`);
  if (r.failed) parts.push(`${r.failed} not added`);
  return parts.join(" · ") || "Nothing changed.";
}

const reportsName = (view, slug) => {
  if (!slug || slug === "main") { const m = (view.bots || []).find((b) => b.id === "main"); return m ? m.name : "your main Daebot"; }
  const b = (view.bots || []).find((x) => x.slug === slug);
  if (b) return b.name;
  const p = (view.proposals || []).find((x) => x.slug === slug);
  return p ? `${p.name} (proposed)` : slug;
};

/** The needs-you card for a hiring proposal: who asks, why, the full spec, Approve / Decline with a note. avatarFor comes from studio-plus. */
export function hireCard(ctx, n, avatarFor) {
  const { h, ago, json, view } = ctx;
  const p = n.hire;
  const card = h("div", "sp-need hire");
  const top = h("div", "sp-need-top");
  const bot = (view.bots || []).find((b) => b.id === n.bot);
  top.append(avatarFor(h, bot || { name: n.botName, color: p.color }, 28));
  const who = h("div", "sp-need-who");
  who.append(h("strong", "", n.botName), h("span", "", `wants to hire · ${ago(n.at)}`));
  top.append(who);
  card.append(top);
  const hero = h("div", "hire-hero");
  const av = avatarFor(h, { name: p.name, face: p.face, color: p.color }, 36); av.classList.add("hire-av");
  const id = h("div", "hire-id");
  id.append(h("strong", "", p.name), h("span", "", p.purpose || "No purpose given."));
  hero.append(av, id);
  card.append(hero);
  if (p.reason) card.append(h("p", "sp-need-q", `Why: ${p.reason}`));
  const facts = h("dl", "hire-facts");
  const fact = (k, v) => { facts.append(h("dt", "", k), h("dd", "", v)); };
  fact("Team", p.department || "General");
  fact("Reports to", reportsName(view, p.reportsTo));
  fact("Routines", p.routines && p.routines.length ? p.routines.join(", ") : "None");
  if (p.model) fact("Model", p.model);
  fact("Slug", p.slug);
  card.append(facts);
  if (p.instructions) {
    const more = h("details", "hire-md");
    more.append(h("summary", "", "Its instructions (DAEBOT.md)"), h("pre", "", p.instructions));
    card.append(more);
  }
  const row = h("div", "sp-need-row");
  const state = h("span", "sp-state", ""); state.setAttribute("role", "status");
  const note = h("input", "sp-input hire-note"); note.type = "text"; note.maxLength = 500; note.placeholder = "Note back to the proposer (optional)"; note.setAttribute("aria-label", `Note back to ${n.botName}`); note.hidden = true;
  const buttons = () => row.querySelectorAll("button");
  const go = async (what) => {
    for (const b of buttons()) b.disabled = true;
    state.textContent = what === "approve" ? "Hiring…" : "Declining…"; state.className = "sp-state";
    try {
      const r = await json(`/bots/hiring/${encodeURIComponent(p.id)}/${what}`, { method: "POST", body: JSON.stringify(what === "decline" ? { note: note.value.trim() } : {}) });
      state.textContent = what === "approve" ? `${p.name} is hired.${r && r.warning ? ` ${r.warning}` : ""}` : `Declined. ${n.botName} will see ${note.value.trim() ? "your note" : "the answer"}.`;
      state.className = "sp-state ok"; card.classList.add("done"); note.hidden = true;
      ctx.refresh();
    } catch (e) {
      state.textContent = errText(e); state.className = "sp-state err";
      for (const b of buttons()) b.disabled = false;
    }
  };
  const approve = h("button", "sp-btn primary", `Approve ${p.name}`); approve.type = "button"; approve.addEventListener("click", () => go("approve"));
  const decline = h("button", "sp-btn", "Decline"); decline.type = "button";
  decline.addEventListener("click", () => {
    if (note.hidden) { note.hidden = false; decline.textContent = "Send decline"; note.focus(); return; }
    void go("decline");
  });
  note.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); void go("decline"); } });
  row.append(approve, decline, state);
  card.append(row, note);
  return card;
}

/** Dashed "proposed" cards under one manager on the Org chart (and under each other). onOpen(proposal) opens its card. */
export function proposedNodes(h, by, slug, onOpen, safeColor, seen = new Set()) {
  const out = [];
  for (const p of by.get(slug) || []) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    const li = h("li", "org-node"); li.setAttribute("role", "treeitem");
    const card = h("div", "org-card proposed");
    card.style.setProperty("--bot", safeColor(p.color));
    card.append(h("span", "org-toggle none"));
    const av = h("span", "org-face hire-face", (p.name || "?").slice(0, 1).toUpperCase()); av.style.color = safeColor(p.color);
    const main = h("div", "org-main");
    const nm = h("div", "org-name");
    nm.append(h("strong", "", p.name), h("span", "org-status proposed", "Proposed"));
    const sub = h("div", "org-line");
    sub.append(h("span", "org-dept", p.department || "General"), h("span", "org-purpose", `by ${p.byName}: ${p.reason || p.purpose}`));
    main.append(nm, sub);
    card.append(av, main);
    card.tabIndex = 0; card.setAttribute("role", "button"); card.setAttribute("aria-label", `${p.name}, proposed by ${p.byName}. Open to approve or decline.`);
    card.addEventListener("click", () => onOpen(p));
    card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(p); } });
    li.append(card);
    const kids = proposedNodes(h, by, p.slug, onOpen, safeColor, seen);
    if (kids.length) { const ul = h("ul", "org-kids"); ul.setAttribute("role", "group"); ul.append(...kids); li.append(ul); }
    out.push(li);
  }
  return out;
}

/** A same-origin icon path ("/logos/x.svg"), or null. A template's icon is never a remote URL. */
export function brandIconSrc(brand) {
  const icon = brand && typeof brand.icon === "string" ? brand.icon : "";
  return /^\/[a-z0-9/_-]+\.(svg|png|webp)$/i.test(icon) && !icon.includes("//") ? icon : null;
}

/** The small brand mark on a team pick: the partner's icon, or nothing. */
function brandMark(h, brand) {
  const src = brandIconSrc(brand);
  if (!src) return null;
  const img = h("img", "team-brand-ic"); img.src = src; img.alt = ""; img.width = 22; img.height = 22;
  return img;
}

/** The co-brand header above a branded team's preview: icon, name and the short intro. */
function brandBox(h, brand) {
  if (!brand || !brand.name) return null;
  const box = h("div", "team-brand");
  const src = brandIconSrc(brand);
  if (src) { const img = h("img", "team-brand-logo"); img.src = src; img.alt = `${brand.name} logo`; img.width = 40; img.height = 40; box.append(img); }
  const txt = h("div", "team-brand-txt");
  txt.append(h("strong", "team-brand-name", brand.name));
  if (brand.intro) txt.append(h("p", "team-brand-intro", brand.intro));
  box.append(txt);
  return box;
}

/** The "Hire a team" sheet's content. ctx: { h, json, refresh, faceSvg }. Loads GET /bots/teams, previews one team, installs it. */
export function teamSheet(ctx) {
  const { h, json } = ctx;
  const box = h("div", "team-sheet");
  const intro = h("p", "sp-hint", "A ready-made team: bots with their jobs, a lead, reporting lines and routines. Bots you already have with the same names are updated, never doubled. Your plan's bot limit applies.");
  const picks = h("div", "team-picks"); picks.setAttribute("role", "radiogroup"); picks.setAttribute("aria-label", "Teams");
  const preview = h("div", "team-preview"); preview.setAttribute("aria-live", "polite");
  const state = h("p", "sp-state", ""); state.setAttribute("role", "status");
  const install = h("button", "sp-btn primary team-go", "Hire this team"); install.type = "button"; install.disabled = true;
  const foot = h("div", "team-foot"); foot.append(install, state);
  box.append(intro, picks, preview, foot);
  let teams = [], cur = null;
  const draw = () => {
    picks.replaceChildren();
    for (const t of teams) {
      const b = h("button", `team-pick${cur && cur.id === t.id ? " on" : ""}`); b.type = "button";
      b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(!!cur && cur.id === t.id));
      const mark = brandMark(h, t.brand);
      if (mark) { b.classList.add("branded"); b.append(mark); }
      b.append(h("strong", "", t.name), h("span", "", `${t.bots.length} bots${t.existing && t.existing.length ? ` · ${t.existing.length} already here` : ""}`));
      b.addEventListener("click", () => { cur = t; state.textContent = ""; state.className = "sp-state"; draw(); });
      picks.append(b);
    }
    preview.replaceChildren();
    install.disabled = !cur;
    if (!cur) return;
    const brand = brandBox(h, cur.brand);
    if (brand) preview.append(brand);
    preview.append(h("p", "team-blurb", cur.blurb));
    const tree = h("ul", "org-tree team-tree"); tree.setAttribute("role", "tree"); tree.setAttribute("aria-label", `${cur.name}: who reports to whom`);
    const mainLi = h("li", "org-node"); mainLi.setAttribute("role", "treeitem");
    const mainCard = h("div", "org-card team-root"); mainCard.append(h("span", "org-toggle none"), h("div", "org-main", ""));
    mainCard.lastChild.append(h("div", "org-name", "Your main Daebot"), h("div", "org-line", "everyone reports up to it"));
    mainLi.append(mainCard);
    const ul0 = h("ul", "org-kids"); ul0.setAttribute("role", "group");
    const draw1 = (node) => {
      const b = node.bot;
      const li = h("li", "org-node"); li.setAttribute("role", "treeitem");
      const card = h("div", "org-card team-bot");
      const av = h("span", "org-face"); const f = ctx.faceSvg ? ctx.faceSvg(b.face) : null; if (f) av.append(f); else av.textContent = b.name.slice(0, 1);
      const main = h("div", "org-main");
      const nm = h("div", "org-name"); nm.append(h("strong", "", b.name));
      if (cur.existing && cur.existing.includes(b.slug)) nm.append(h("span", "org-status", "Already here"));
      const sub = h("div", "org-line"); sub.append(h("span", "org-purpose team-purpose", b.purpose));
      main.append(nm, sub);
      if (b.feature) main.append(h("div", "team-feature", `${cur.brand && cur.brand.name ? cur.brand.name : "Works in"}: ${b.feature}`));
      for (const r of b.routines || []) main.append(h("div", "team-routine", `${r.name} · ${r.when}`));
      card.append(h("span", "org-toggle none"), av, main);
      li.append(card);
      if (node.kids.length) { const ul = h("ul", "org-kids"); ul.setAttribute("role", "group"); for (const k of node.kids) ul.append(draw1(k)); li.append(ul); }
      return li;
    };
    for (const n of teamTree(cur.bots)) ul0.append(draw1(n));
    mainLi.append(ul0);
    tree.append(mainLi);
    preview.append(tree);
    install.textContent = cur.existing && cur.existing.length === cur.bots.length ? `Update the ${cur.name}` : `Hire the ${cur.name} (${cur.bots.length - (cur.existing ? cur.existing.length : 0)} new)`;
  };
  install.addEventListener("click", async () => {
    if (!cur) return;
    install.disabled = true; state.textContent = `Hiring the ${cur.name}…`; state.className = "sp-state";
    try {
      const r = await json(`/bots/teams/${encodeURIComponent(cur.id)}`, { method: "POST", body: "{}" });
      state.textContent = `${installSummary(r)}.${r.note ? ` ${r.note}` : ""}`; state.className = r.failed ? "sp-state err" : "sp-state ok";
      const fails = (r.rows || []).filter((x) => x.error);
      if (fails.length) { const ul = h("ul", "team-fails"); for (const x of fails.slice(0, 6)) ul.append(h("li", "", `${x.name || x.slug}: ${x.error}`)); foot.append(ul); }
      ctx.refresh();
      const fresh = await json("/bots/teams").catch(() => null);
      if (fresh && Array.isArray(fresh.teams)) { teams = fresh.teams; cur = teams.find((t) => t.id === cur.id) || cur; const keep = state.textContent, cls = state.className; draw(); state.textContent = keep; state.className = cls; }
    } catch (e) {
      state.textContent = errText(e); state.className = "sp-state err";
    } finally { install.disabled = !cur; }
  });
  json("/bots/teams").then((r) => { teams = (r && r.teams) || []; cur = teams[0] || null; draw(); }).catch((e) => { state.textContent = `Could not load the teams: ${String((e && e.message) || e).slice(0, 160)}`; state.className = "sp-state err"; });
  return box;
}
