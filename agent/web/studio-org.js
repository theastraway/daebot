// Daebot Studio: the Org chart room. Who reports to whom (a bot's reportsTo, the main Daebot when unset), what each bot is doing now,
// and who needs you, as a collapsible tree that stays readable at 40+ bots. Also the short-name helper the floor and cards use, so a
// company that prefixes every bot with its own name ("Umbrella Edge CEO", "Umbrella Edge CFO", ...) reads as "CEO", "CFO".
// Hiring proposals hang under their would-be manager as dashed cards (studio-hire.js); "Hire a team" sits in the header.
import { proposalsBy, proposedNodes } from "./studio-hire.js";

/** The word prefix most bot names share (at least 3 bots and 60% of them), e.g. "Umbrella Edge"; "" when there is none. */
export function commonPrefix(names) {
  const words = (names || []).filter((n) => typeof n === "string" && n.trim()).map((n) => n.trim().split(/\s+/));
  if (words.length < 3) return "";
  const need = Math.max(3, Math.ceil(words.length * 0.6));
  const counts = new Map();
  for (const w of words) for (let k = 1; k <= Math.min(4, w.length - 1); k++) { const p = w.slice(0, k).join(" "); counts.set(p, (counts.get(p) || 0) + 1); }
  let best = "";
  for (const [p, c] of counts) if (c >= need && p.length >= 3 && p.length > best.length) best = p;
  return best;
}

/** A bot's name without the shared company prefix (the full name when it would leave nothing). */
export function shortName(name, prefix) {
  const n = String(name || "").trim();
  if (!prefix || !n.startsWith(prefix + " ")) return n;
  const rest = n.slice(prefix.length + 1).replace(/^[-–—:·|]\s*/, "").trim();
  return rest || n;
}

/** Children by manager id, the main Daebot the root. Bots whose manager is missing hang off the root. */
export function orgTree(bots) {
  const ids = new Set((bots || []).map((b) => b.id));
  const kids = new Map();
  for (const b of bots || []) {
    if (b.id === "main") continue;
    const up = b.reportsTo && ids.has(b.reportsTo) && b.reportsTo !== b.id ? b.reportsTo : "main";
    if (!kids.has(up)) kids.set(up, []);
    kids.get(up).push(b);
  }
  return kids;
}

/** Everyone under a bot, any depth. */
export function teamSize(kids, id, seen = new Set()) {
  let n = 0;
  for (const c of kids.get(id) || []) { if (seen.has(c.id)) continue; seen.add(c.id); n += 1 + teamSize(kids, c.id, seen); }
  return n;
}

/** How deep the tree goes (the root alone is 1). */
export function orgDepth(kids, id = "main", seen = new Set()) {
  if (seen.has(id)) return 0;
  seen.add(id);
  let d = 0;
  for (const c of kids.get(id) || []) d = Math.max(d, orgDepth(kids, c.id, seen));
  return 1 + d;
}

const STATUS_WORD = { idle: "Idle", working: "Working", blocked: "Needs you" };

/** The Org chart room. ctx: { h, view, openBot, openSession, safeColor, faceSvg, collapsed:Set, filter:string, onFilter(text), onToggle(id), onProposal?(p), onHireTeam?(), outside?: desks (studio-outside.js outsideBots), openOutside?(desk) }. */
export function roomOrg(ctx) {
  const { h, view, faceSvg, safeColor } = ctx;
  const bots = view.bots || [];
  const prefix = commonPrefix(bots.filter((b) => b.id !== "main").map((b) => b.name));
  const kids = orgTree(bots);
  const deptName = new Map();
  for (const d of view.departments || []) for (const id of d.bots || []) deptName.set(id, d.name);
  const byName = (a, b) => (teamSize(kids, b.id) - teamSize(kids, a.id)) || shortName(a.name, prefix).localeCompare(shortName(b.name, prefix));
  const q = String(ctx.filter || "").trim().toLowerCase();
  const hit = (b) => !q || [b.name, b.purpose, deptName.get(b.id), b.task && b.task.title].some((s) => String(s || "").toLowerCase().includes(q));
  // A branch shows when the bot or anyone under it matches the filter.
  const shows = new Map();
  const walk = (id, seen = new Set()) => { if (seen.has(id)) return false; seen.add(id); let any = false; for (const c of kids.get(id) || []) if (walk(c.id, seen)) any = true; const b = bots.find((x) => x.id === id); const v = any || (b ? hit(b) : false); shows.set(id, v); return v; };
  walk("main");
  // Proposals: under a bot or another proposal by slug; an unknown manager means the main Daebot. Hidden while filtering.
  const known = new Set([...bots.map((b) => b.slug), ...(view.proposals || []).map((p) => p.slug)]);
  const props = q || !ctx.onProposal ? new Map() : proposalsBy((view.proposals || []).map((p) => (known.has(p.reportsTo) ? p : { ...p, reportsTo: "main" })));
  const nProps = (view.proposals || []).length;

  const wrap = h("div", "org-room");
  const working = bots.filter((b) => b.status === "working").length, blocked = bots.filter((b) => b.status === "blocked").length;
  const head = h("div", "org-head");
  const title = h("div", "org-title");
  title.append(h("h2", "org-h", "Org chart"), h("p", "org-sub", `${bots.length} ${bots.length === 1 ? "bot" : "bots"} · ${orgDepth(kids) } levels · ${working} working${blocked ? ` · ${blocked} need${blocked === 1 ? "s" : ""} you` : ""}${nProps ? ` · ${nProps} proposed` : ""}`));
  const find = h("input", "org-find"); find.type = "search"; find.placeholder = "Find a bot or task"; find.value = ctx.filter || ""; find.setAttribute("aria-label", "Find a bot");
  find.addEventListener("input", () => ctx.onFilter(find.value));
  const tools = h("div", "org-tools");
  if (ctx.onHireTeam) { const hire = h("button", "sp-btn org-hire", "Hire a team"); hire.type = "button"; hire.addEventListener("click", () => ctx.onHireTeam()); tools.append(hire); }
  tools.append(find);
  head.append(title, tools);
  wrap.append(head);
  if (!(kids.get("main") || []).some((b) => b.reportsTo)) {
    wrap.append(h("p", "org-hint", "Everyone reports to your main Daebot until you set a manager. Open a bot and pick who it reports to, or ask Daebot: \"set up reporting lines for my team\"."));
  }

  // Outside agents (a Claude Code or Grok session, a script) hang under the main Daebot, marked external, grey when quiet.
  const outside = (ctx.outside || []).filter((a) => !q || [a.name, a.kind, a.task && a.task.title].some((s) => String(s || "").toLowerCase().includes(q)));
  if (outside.length) shows.set("main", true);
  const extRow = (a) => {
    const li = h("li", "org-node"); li.setAttribute("role", "treeitem");
    const card = h("div", `org-card external ${a.stale ? "stale" : a.status || "idle"}`);
    card.append(h("span", "org-toggle none"), h("span", "org-face org-ext", (a.name || "?").slice(0, 1).toUpperCase()));
    const main = h("div", "org-main");
    const nm = h("div", "org-name");
    nm.append(h("strong", "", a.name), h("span", "org-ext-tag", "External"), h("span", `org-status ${a.stale ? "stale" : a.status || "idle"}`, a.stale ? "Quiet" : STATUS_WORD[a.status] || "Idle"));
    main.append(nm);
    const sub = h("div", "org-line"); sub.append(h("span", "org-dept", a.kind || "agent"));
    if (a.task) sub.append(h("span", "org-task", a.task.title));
    main.append(sub);
    card.append(main);
    card.tabIndex = 0; card.setAttribute("role", "button"); card.setAttribute("aria-label", `${a.name}, outside agent, ${a.stale ? "quiet" : STATUS_WORD[a.status] || "Idle"}`); card.title = a.name;
    const open = () => ctx.openOutside && ctx.openOutside(a);
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    li.append(card);
    return li;
  };

  const tree = h("ul", "org-tree"); tree.setAttribute("role", "tree"); tree.setAttribute("aria-label", "Who reports to whom");
  const row = (b, depth, seen) => {
    const li = h("li", "org-node"); li.setAttribute("role", "treeitem");
    const mine = (kids.get(b.id) || []).filter((c) => shows.get(c.id)).sort(byName);
    const proposed = proposedNodes(h, props, b.slug, ctx.onProposal || (() => {}), safeColor);
    const ext = b.id === "main" ? outside : [];
    // Big offices (over 20 bots) open two levels deep; deeper teams start folded. A click flips the default either way.
    const foldByDefault = bots.length > 20 && depth >= 2;
    const open = !!q || (foldByDefault ? ctx.collapsed.has(b.id) : !ctx.collapsed.has(b.id));
    if (mine.length || proposed.length || ext.length) li.setAttribute("aria-expanded", String(open));
    const card = h("div", `org-card ${b.status || "idle"}${hit(b) && q ? " match" : ""}`);
    card.style.setProperty("--bot", safeColor(b.color));
    if (mine.length || proposed.length || ext.length) {
      const tog = h("button", "org-toggle", open ? "−" : "+"); tog.type = "button";
      tog.setAttribute("aria-label", `${open ? "Collapse" : "Expand"} ${b.name}'s team`);
      tog.addEventListener("click", (e) => { e.stopPropagation(); ctx.onToggle(b.id); });
      card.append(tog);
    } else card.append(h("span", "org-toggle none"));
    const av = h("span", "org-face"); av.style.color = safeColor(b.color);
    const f = faceSvg(b.face); if (f) av.append(f); else av.textContent = (b.name || "?").slice(0, 1).toUpperCase();
    const main = h("div", "org-main");
    const nm = h("div", "org-name");
    const label = b.id === "main" ? b.name : shortName(b.name, prefix);
    nm.append(h("strong", "", label), h("span", `org-status ${b.status || "idle"}`, STATUS_WORD[b.status] || "Idle"));
    if (b.needs > 1) nm.append(h("span", "org-needs", `${b.needs} for you`));
    main.append(nm);
    const sub = h("div", "org-line");
    const dn = b.id === "main" ? "Manager office" : deptName.get(b.id) || "General";
    sub.append(h("span", "org-dept", dn));
    const team = teamSize(kids, b.id);
    if (team) sub.append(h("span", "org-team", `${team} ${team === 1 ? "report" : "reports"}`));
    if (b.task) sub.append(h("span", "org-task", b.task.title));
    else if (b.purpose) sub.append(h("span", "org-purpose", b.purpose));
    main.append(sub);
    card.append(av, main);
    card.tabIndex = 0; card.setAttribute("role", "button"); card.setAttribute("aria-label", `${b.name}, ${STATUS_WORD[b.status] || "Idle"}`); card.title = b.name;
    card.addEventListener("click", () => ctx.openBot(b));
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ctx.openBot(b); }
      else if ((mine.length || proposed.length || ext.length) && ((e.key === "ArrowLeft" && open) || (e.key === "ArrowRight" && !open))) { e.preventDefault(); ctx.onToggle(b.id); }
    });
    li.append(card);
    if ((mine.length || proposed.length || ext.length) && open) {
      const ul = h("ul", "org-kids"); ul.setAttribute("role", "group");
      for (const c of mine) if (!seen.has(c.id)) { seen.add(c.id); ul.append(row(c, depth + 1, seen)); }
      ul.append(...proposed);
      for (const a of ext) ul.append(extRow(a));
      li.append(ul);
    }
    return li;
  };
  const root = bots.find((b) => b.id === "main");
  if (root) tree.append(row(root, 0, new Set(["main"])));
  wrap.append(tree);
  if (q && !shows.get("main")) wrap.append(h("p", "org-hint", `No bot matches "${ctx.filter}".`));
  return wrap;
}

/** The "Reports to" picker for a bot's sheet: every other bot except its own reports (no loops). onPick(slug|null) saves it. */
export function reportsToPicker(h, view, bot, onPick) {
  const box = h("label", "org-pick");
  box.append(h("span", "sp-h", "Reports to"));
  const sel = h("select", "sp-select"); sel.setAttribute("aria-label", "Reports to");
  const kids = orgTree(view.bots || []);
  const below = new Set();
  const down = (id) => { for (const c of kids.get(id) || []) if (!below.has(c.id)) { below.add(c.id); down(c.id); } };
  down(bot.id);
  const prefix = commonPrefix((view.bots || []).filter((b) => b.id !== "main").map((b) => b.name));
  const opt = (value, text, on) => { const o = h("option", "", text); o.value = value; if (on) o.selected = true; sel.append(o); };
  const cur = bot.reportsTo && bot.reportsTo !== "main" ? bot.reportsTo : "main";
  const main = (view.bots || []).find((b) => b.id === "main");
  opt("main", `${main ? main.name : "Daebot"} (main)`, cur === "main");
  for (const b of (view.bots || []).filter((x) => x.id !== "main" && x.id !== bot.id && !below.has(x.id)).sort((a, z) => shortName(a.name, prefix).localeCompare(shortName(z.name, prefix)))) opt(b.slug, shortName(b.name, prefix), cur === b.id);
  const err = h("p", "org-err"); err.hidden = true; err.setAttribute("role", "alert");
  sel.addEventListener("change", () => {
    sel.disabled = true; err.hidden = true;
    Promise.resolve().then(() => onPick(sel.value === "main" ? null : sel.value)).catch((e) => { err.textContent = `Not saved: ${String((e && e.message) || e)}`; err.hidden = false; }).finally(() => { sel.disabled = false; });
  });
  box.append(sel, err);
  return box;
}
