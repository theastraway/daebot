// The interests pages of the first-run setup (onboarding.js): 100 interests with icons, search, add your own, then one narrower
// question for broad picks. The list (interests.json) and the icons (interest-icons/) are the same files the MIND app uses, and the
// picks are saved to the person's MIND, so both apps know them. DOM is built with createElement + textContent only.

export const MIN_PICKS = 3;
export const MAX_CUSTOM = 20;

const words = (t) => String(t).toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Every typed word must start a word of the label; then the same over hidden words and the group. */
export function findInterests(all, text) {
  const typed = words(text).split(" ").filter(Boolean);
  if (!typed.length) return [];
  const hits = (hay) => typed.every((t) => ` ${hay}`.includes(` ${t}`));
  const byLabel = all.filter((i) => hits(words(i.label)));
  return [...byLabel, ...all.filter((i) => !byLabel.includes(i) && hits(`${words(i.label)} ${i.also || ""} ${words(i.group)}`))];
}

/** The text as a new interest, or "" when it is too short, on the list, or already added. */
export function customInterest(all, text, taken) {
  const label = String(text).replace(/\s+/g, " ").trim().slice(0, 40);
  const key = words(label);
  if (key.length < 2 || all.some((i) => words(i.label) === key) || taken.some((t) => words(t) === key)) return "";
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** What POST /apps/setup takes. */
export function setupBody(all, picks) {
  const chosen = all.filter((i) => picks.ids.includes(i.id));
  const details = Object.fromEntries(chosen.filter((i) => (picks.details[i.id] || []).length).map((i) => [i.label, picks.details[i.id]]));
  return { action: "complete", interests: [...chosen.map((i) => i.label), ...picks.custom], custom: picks.custom, details };
}

export const broadPicks = (all, picks) => all.filter((i) => i.more && picks.ids.includes(i.id));
/** The picked names, narrower answers first ("Italian" says more than "Restaurants"). */
export function pickedLabels(all, picks) {
  return [...picks.custom, ...all.filter((i) => picks.ids.includes(i.id)).map((i) => { const d = picks.details[i.id] || []; return d.length ? `${i.label} (${d.slice(0, 3).join(", ")})` : i.label; })];
}

const toggle = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** The picks page. `onChange` runs after every tap so the footer can count. */
export function paintInterests({ h, box, data, picks, onChange }) {
  const all = data.interests;
  const icon = (name) => { const i = h("img", "ob-ico"); i.src = `/interest-icons/${name}.svg`; i.alt = ""; i.loading = "lazy"; i.draggable = false; return i; };
  const tile = (name, label, on, tap) => {
    const b = h("button", "ob-tile"); b.type = "button"; b.setAttribute("role", "checkbox"); b.setAttribute("aria-label", label);
    const set = (v) => { b.classList.toggle("on", v); b.setAttribute("aria-checked", String(v)); };
    b.append(icon(name), h("span", "ob-tile-name", label)); set(on);
    b.addEventListener("click", () => { const v = tap(); if (typeof v === "boolean") set(v); onChange(); });
    return b;
  };
  const tiles = (list) => { const g = h("div", "ob-tiles"); for (const i of list) g.append(tile(i.icon, i.label, picks.ids.includes(i.id), () => { picks.ids = toggle(picks.ids, i.id); return picks.ids.includes(i.id); })); return g; };
  const section = (title, grid) => { const s = h("section", "ob-group"); s.append(h("h2", "ob-group-name", title), grid); return s; };

  const search = h("input", "ob-search"); search.type = "text"; search.placeholder = "Search or add your own"; search.setAttribute("aria-label", "Search or add your own"); search.autocomplete = "off"; search.enterKeyHint = "search";
  const list = h("div", "ob-lists");
  const addOwn = (label) => { picks.custom = [...picks.custom, label]; search.value = ""; fill(); onChange(); };
  function fill() {
    const q = search.value.trim();
    list.replaceChildren();
    if (q) {
      const found = findInterests(all, q);
      if (found.length) list.append(tiles(found));
      const own = picks.custom.length < MAX_CUSTOM ? customInterest(all, q, picks.custom) : "";
      if (own) { const b = h("button", "ob-own", `+ Add "${own}"`); b.type = "button"; b.addEventListener("click", () => addOwn(own)); list.append(b); }
      else if (!found.length) list.append(h("p", "ob-cap", "Keep typing to add your own."));
      return;
    }
    if (picks.custom.length) {
      const g = h("div", "ob-tiles");
      for (const c of picks.custom) g.append(tile("sparkles", c, true, () => { picks.custom = picks.custom.filter((x) => x !== c); fill(); }));
      list.append(section("You added", g));
    }
    const popular = data.popular.map((id) => all.find((i) => i.id === id)).filter(Boolean);
    list.append(section("Most popular", tiles(popular)));
    for (const g of data.groups) { const rest = all.filter((i) => i.group === g && !popular.includes(i)); if (rest.length) list.append(section(g, tiles(rest))); }
  }
  search.addEventListener("input", fill);
  search.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const found = findInterests(all, search.value), own = customInterest(all, search.value, picks.custom);
    if (found.length === 1) { picks.ids = [...new Set([...picks.ids, found[0].id])]; search.value = ""; fill(); onChange(); }
    else if (!found.length && own && picks.custom.length < MAX_CUSTOM) addOwn(own);
  });
  box.append(search, list);
  fill();
}

/** One short question per broad pick. */
export function paintMore({ h, box, data, picks }) {
  for (const i of broadPicks(data.interests, picks)) {
    const s = h("section", "ob-group"); s.setAttribute("role", "group"); s.setAttribute("aria-label", i.more.ask);
    const t = h("h2", "ob-group-name with-ico"); const ic = h("img", "ob-ico sm"); ic.src = `/interest-icons/${i.icon}.svg`; ic.alt = ""; t.append(ic, h("span", "", i.more.ask));
    const g = h("div", "ob-opts");
    for (const o of i.more.options) {
      const b = h("button", "ob-opt", o); b.type = "button"; b.setAttribute("role", "checkbox");
      const set = () => { const on = (picks.details[i.id] || []).includes(o); b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); };
      b.addEventListener("click", () => { picks.details[i.id] = toggle(picks.details[i.id] || [], o); set(); });
      set(); g.append(b);
    }
    s.append(t, g); box.append(s);
  }
}
