// The Workspace's News tab: the person's private daily news scroll on what they follow (teams, rumors, releases, tours), kept by MIND
// (My news) and read through /apps/news (gateway/my-news.ts) with their own MIND key. The tab shows only when MIND says My news is on
// for the account. Topics start from the interests picked in the first setup; the person can replace them here. Nothing is posted.
// Built with createElement and textContent only.

export const MAX_TOPICS = 12;
const POLL_MS = 6000, POLL_LIMIT = 40;

/** "Today", "Yesterday", or "Tue, Dec 29" for a YYYY-MM-DD day (UTC, as MIND stores it). */
export function dayLabel(day, now = new Date()) {
  const [y, m, d] = String(day || "").split("-").map(Number);
  if (!y || !m || !d) return "";
  const that = Date.UTC(y, m - 1, d), today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const diff = Math.round((today - that) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return new Date(that).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

/** Items in order, split into runs of the same day. */
export function groupByDay(items) {
  const out = [];
  for (const it of items || []) {
    const last = out[out.length - 1];
    if (last && last.day === it.day) last.items.push(it); else out.push({ day: it.day, items: [it] });
  }
  return out;
}

/** The topic list after adding `text`: trimmed, no repeats (any case), at most MAX_TOPICS. */
export function addTopic(topics, text) {
  const t = String(text || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!t || topics.length >= MAX_TOPICS || topics.some((x) => x.toLowerCase() === t.toLowerCase())) return topics;
  return [...topics, t];
}

/** Only http(s) links are ever put in an href. */
export function safeUrl(u) { return /^https?:\/\//i.test(String(u || "")) ? String(u) : ""; }

export function initNews({ $, h, json }) {
  const pane = $("news-pane"), toggle = $("btn-news");
  if (!pane || !toggle) return null;
  const err = (e) => (e && e.message) || "Something went wrong";
  const btn = (label, cls = "btn-quiet mw-btn") => { const b = h("button", cls, label); b.type = "button"; return b; };

  const S = { data: null, items: [], topic: "", editing: false, draft: [], polls: 0, timer: 0 };
  const head = h("div", "nw-head");
  const title = h("div", "nw-title-wrap");
  title.append(h("h3", "nw-title", "My news"), h("p", "mw-sub nw-sub", "The latest on what you follow. Updated every day. Only you see it."));
  const edit = btn("Topics"), refresh = btn("Refresh");
  const actions = h("div", "nw-actions"); actions.append(edit, refresh);
  head.append(title, actions);
  const chips = h("div", "nw-chips"); chips.setAttribute("role", "tablist"); chips.setAttribute("aria-label", "Topics");
  const editor = h("div", "nw-editor"); editor.hidden = true;
  const note = h("p", "mw-note"); note.hidden = true;
  const list = h("div", "nw-list");
  const more = btn("Show more"); more.hidden = true;
  const scroll = h("div", "nw-scroll"); scroll.append(chips, editor, note, list, more);
  pane.append(head, scroll);

  const say = (text, warn = false) => { note.textContent = text || ""; note.classList.toggle("warn", !!warn); note.hidden = !text; };

  function drawChips() {
    const topics = S.data?.topics || [];
    chips.replaceChildren();
    chips.hidden = S.editing || !topics.length;
    for (const t of ["", ...topics]) {
      const c = h("button", "nw-chip", t || "All"); c.type = "button"; c.setAttribute("role", "tab"); c.setAttribute("aria-selected", String(S.topic === t));
      c.addEventListener("click", () => { S.topic = t; void load(); });
      chips.append(c);
    }
  }

  function drawEditor() {
    editor.hidden = !S.editing;
    editor.replaceChildren();
    if (!S.editing) return;
    const tags = h("div", "nw-tags");
    for (const t of S.draft) {
      const tag = h("span", "nw-tag", t);
      const x = h("button", "nw-tag-x", "×"); x.type = "button"; x.setAttribute("aria-label", `Remove ${t}`);
      x.addEventListener("click", () => { S.draft = S.draft.filter((d) => d !== t); drawEditor(); });
      tag.append(x); tags.append(tag);
    }
    if (!S.draft.length) tags.append(h("span", "mw-sub", "No topics yet."));
    const form = h("form", "nw-add");
    const input = h("input", "mw-input"); input.maxLength = 80; input.placeholder = S.draft.length >= MAX_TOPICS ? `Up to ${MAX_TOPICS} topics` : "Mets trade rumors"; input.setAttribute("aria-label", "New topic"); input.disabled = S.draft.length >= MAX_TOPICS;
    const add = btn("Add"); add.type = "submit";
    form.append(input, add);
    form.addEventListener("submit", (e) => { e.preventDefault(); S.draft = addTopic(S.draft, input.value); drawEditor(); editor.querySelector("input")?.focus(); });
    const save = btn("Save topics", "btn-primary mw-btn"), cancel = btn("Cancel");
    save.addEventListener("click", async () => {
      save.disabled = true;
      const topics = addTopic(S.draft, input.value);
      try {
        const r = await json("/apps/news/topics", { method: "POST", body: JSON.stringify({ topics }) });
        S.editing = false; S.topic = "";
        S.data = { ...(S.data || {}), topics: r.topics || topics, from_setup: false, building: !!r.building };
        await load();
      } catch (e) { say(err(e), true); save.disabled = false; }
    });
    cancel.addEventListener("click", () => { S.editing = false; draw(); });
    const row = h("div", "nw-editor-actions"); row.append(cancel, save);
    editor.append(h("p", "nw-editor-q", "What do you want news on?"), h("p", "mw-sub", "A team, a rumor, a show, a band on tour. Be as specific as you like."), tags, form, row);
  }

  function card(it) {
    const a = h("article", "nw-card");
    const top = h("div", "nw-card-top");
    top.append(h("span", "nw-topic", it.topic || ""));
    const x = h("button", "nw-x", "×"); x.type = "button"; x.setAttribute("aria-label", "Hide this story");
    x.addEventListener("click", async () => {
      const before = S.items; S.items = S.items.filter((i) => i.id !== it.id); drawList();
      try { await json("/apps/news/dismiss", { method: "POST", body: JSON.stringify({ id: it.id }) }); } catch (e) { S.items = before; drawList(); say(err(e), true); }
    });
    top.append(x);
    const url = safeUrl(it.url);
    const link = h(url ? "a" : "span", "nw-card-title", it.title || "");
    if (url) { link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer"; }
    a.append(top, link);
    if (it.summary) a.append(h("p", "nw-summary", it.summary));
    a.append(h("p", "nw-src", `${it.source || ""}${it.published ? ` · ${dayLabel(it.published)}` : ""}`));
    return a;
  }

  function drawList() {
    list.replaceChildren();
    const d = S.data || {};
    if (d.building) list.append(h("p", "nw-building", "Finding the latest news on your topics…"));
    if (!S.editing && !(d.topics || []).length) {
      const empty = h("div", "nw-empty");
      const go = btn("Add topics", "btn-primary mw-btn"); go.addEventListener("click", () => { S.editing = true; S.draft = []; draw(); });
      empty.append(h("p", "nw-editor-q", "Tell MIND what to follow"), h("p", "mw-sub", "Teams, trade rumors, releases, tours. The news comes to you every day."), go);
      list.append(empty);
    } else if (!S.items.length && !d.building) {
      list.append(h("p", "mw-sub nw-none", S.topic ? `Nothing new on ${S.topic} yet.` : "Nothing new yet. Fresh news arrives every day."));
    }
    if (d.from_setup && (d.topics || []).length && !S.editing) list.append(h("p", "mw-sub nw-hint", "These topics come from the interests you picked. Press Topics to make them yours."));
    for (const g of groupByDay(S.items)) {
      const sec = h("section", "nw-day");
      sec.append(h("h4", "nw-day-label", dayLabel(g.day)));
      for (const it of g.items) sec.append(card(it));
      list.append(sec);
    }
    more.hidden = !d.has_more;
  }

  function draw() {
    const d = S.data || {};
    const wait = Number(d.refresh_in_min) || 0;
    refresh.disabled = !!d.building || wait > 0 || !(d.topics || []).length;
    refresh.title = wait > 0 ? `You can refresh again in ${wait} min` : "Look for news now";
    edit.setAttribute("aria-pressed", String(S.editing));
    drawChips(); drawEditor(); drawList();
  }

  function poll() {
    clearTimeout(S.timer);
    if (!S.data?.building || pane.hidden) { S.polls = 0; return; }
    if (S.polls >= POLL_LIMIT) return;
    S.timer = setTimeout(() => { S.polls += 1; void load(); }, POLL_MS);
  }

  let latest = 0;
  async function load() {
    const mine = ++latest;
    try {
      const q = new URLSearchParams(); if (S.topic) q.set("topic", S.topic);
      const r = await json(`/apps/news${q.size ? `?${q}` : ""}`);
      if (mine !== latest) return; // a newer request (another topic) answers instead
      if (!r.enabled) { toggle.hidden = true; say("My news is not on for this account."); S.data = null; S.items = []; draw(); return; }
      S.data = r; S.items = r.items || []; say("");
    } catch (e) { if (mine !== latest) return; say(err(e), true); }
    draw(); poll();
  }

  edit.addEventListener("click", () => { S.editing = !S.editing; S.draft = [...(S.data?.topics || [])]; draw(); });
  refresh.addEventListener("click", async () => {
    try { await json("/apps/news/refresh", { method: "POST", body: "{}" }); S.data = { ...(S.data || {}), building: true }; draw(); poll(); }
    catch (e) { say(err(e), true); }
  });
  more.addEventListener("click", async () => {
    more.disabled = true;
    try {
      const q = new URLSearchParams({ page: String((S.data?.page || 1) + 1) }); if (S.topic) q.set("topic", S.topic);
      const r = await json(`/apps/news?${q}`);
      const seen = new Set(S.items.map((i) => i.id));
      S.items = [...S.items, ...(r.items || []).filter((i) => !seen.has(i.id))];
      S.data = { ...S.data, page: r.page, has_more: r.has_more };
      drawList();
    } catch (e) { say(err(e), true); } finally { more.disabled = false; }
  });
  toggle.addEventListener("click", () => {
    pane.hidden = !pane.hidden; toggle.setAttribute("aria-expanded", String(!pane.hidden));
    if (!pane.hidden) void load(); else clearTimeout(S.timer);
  });

  // The tab shows only when MIND has My news on for this account (peek: not an open, builds nothing).
  json("/apps/news?peek=1").then((r) => { toggle.hidden = !r?.enabled; }).catch(() => { toggle.hidden = true; });
  return { load };
}
