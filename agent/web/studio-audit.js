// Daebot Studio: the Audit room. Every outward action a bot took or tried (sends, posts, web requests, connector writes, deploys),
// every permission card and how it was answered, and every kernel block, newest first, from GET /studio/audit (src/studio/audit.ts).
// Per row: when, which bot, what in plain words, where it went (a host, never a full URL), what happened, and a link to the thread.
// Filters by bot and by outcome; "Show older" pages back. DOM by createElement and textContent only.

/** The outcome filter: [key, label]. The keys are the server's outcome groups. */
export const AUDIT_FILTERS = [["all", "All"], ["allowed", "Allowed"], ["approved", "Approved"], ["blocked", "Blocked"], ["asked", "Waiting"]];

/** One row's outcome in plain words, and its badge class. */
export function outcomeText(r) {
  const by = r && r.by;
  switch (r && r.outcome) {
    case "allowed": return { text: "Allowed", cls: "ok" };
    case "approved": return { text: by === "rule" ? "Allowed by your rule" : "You approved", cls: "ok" };
    case "blocked": return { text: by === "rule" ? "Blocked by your rule" : "Blocked", cls: "bad" };
    case "denied": return { text: "You denied", cls: "bad" };
    case "expired": return { text: "No answer", cls: "muted" };
    case "asked": return { text: "Waiting on you", cls: "warn" };
    case "failed": return { text: "Failed", cls: "bad" };
    default: return { text: "Unknown", cls: "muted" };
  }
}

/** The GET path for a page: bot, outcome group, the cursor of the previous page. */
export function auditPath(q) {
  const p = new URLSearchParams();
  if (q && q.bot && q.bot !== "all") p.set("bot", q.bot);
  if (q && q.outcome && q.outcome !== "all") p.set("outcome", q.outcome);
  if (q && q.before) p.set("before", q.before);
  p.set("limit", String((q && q.limit) || 50));
  return `/studio/audit?${p.toString()}`;
}

/** The bot filter's choices: every bot in the office, then any bot the log names that is gone now. */
export function botChoices(view, logBots) {
  const out = [];
  const seen = new Set();
  for (const b of (view && view.bots) || []) { out.push({ id: b.id, name: b.name }); seen.add(b.id); }
  for (const id of logBots || []) if (!seen.has(id)) { out.push({ id, name: id === "main" ? "Daebot" : `${id} (removed)` }); seen.add(id); }
  return out;
}

/**
 * The room. ctx: { h, ago, json, openSession(id), avatar(bot, size), repaint() }. Keeps its own page state; render(view) draws it,
 * ensure() loads the first page (again when it is older than `maxAgeMs`).
 */
export function createAuditRoom(ctx) {
  const { h, ago, json } = ctx;
  const st = { bot: "all", outcome: "all", rows: [], next: "", counts: {}, bots: [], at: 0, loading: false, error: "" };
  async function load(more) {
    if (st.loading) return;
    st.loading = true;
    try {
      const r = await json(auditPath({ bot: st.bot, outcome: st.outcome, before: more ? st.next : "" }));
      st.rows = more ? [...st.rows, ...(r.rows || [])] : (r.rows || []);
      st.next = r.next || ""; st.counts = r.counts || {}; st.bots = r.bots || []; st.error = ""; st.at = Date.now();
    } catch (e) { st.error = (e && e.message) || "Could not load the audit trail."; st.at = Date.now(); }
    finally { st.loading = false; ctx.repaint(); }
  }
  function ensure(maxAgeMs = 10000) { if (!st.loading && Date.now() - st.at > maxAgeMs) void load(false); }
  function render(view) {
    const wrap = h("div", "sp-room au-room");
    const head = h("div", "sp-room-head");
    const tb = h("div", "");
    tb.append(h("h2", "sp-room-title", "Audit"), h("p", "sp-room-sub", "Every outward action your bots took or tried: emails, posts, web requests, connector writes and deploys, each permission you answered, and every block. Targets show the site only, never the full link."));
    head.append(tb);
    const sel = h("select", "sp-select au-bot"); sel.setAttribute("aria-label", "Filter by bot");
    const all = h("option", "", "All bots"); all.value = "all"; sel.append(all);
    for (const b of botChoices(view, st.bots)) { const o = h("option", "", b.name); o.value = b.id; if (b.id === st.bot) o.selected = true; sel.append(o); }
    sel.addEventListener("change", () => { st.bot = sel.value; st.rows = []; st.next = ""; void load(false); });
    head.append(sel);
    wrap.append(head);
    const pills = h("div", "oc-pills au-pills"); pills.setAttribute("role", "group"); pills.setAttribute("aria-label", "Filter by outcome");
    for (const [key, label] of AUDIT_FILTERS) {
      const b = h("button", "oc-pill"); b.type = "button"; b.dataset.key = key; b.setAttribute("aria-pressed", String(st.outcome === key));
      b.append(h("span", "", label), h("b", "", String(st.counts[key] ?? 0)));
      b.addEventListener("click", () => { if (st.outcome === key) return; st.outcome = key; st.rows = []; st.next = ""; void load(false); ctx.repaint(); });
      pills.append(b);
    }
    wrap.append(pills);
    if (st.error) wrap.append(h("p", "org-err", st.error));
    const names = new Map(((view && view.bots) || []).map((b) => [b.id, b]));
    if (!st.rows.length) {
      const e = h("div", "sp-empty");
      if (!st.at || st.loading) e.append(h("strong", "", "Reading the trail…"));
      else e.append(h("strong", "", st.outcome === "all" && st.bot === "all" ? "Nothing outward yet." : "Nothing under this filter."), h("p", "", "When a bot sends an email, posts, calls a website with data, writes to a connector or deploys, it shows here with what you or a gate decided."));
      wrap.append(e);
      return wrap;
    }
    const list = h("ol", "au-list"); list.setAttribute("aria-label", "Outward actions, newest first");
    for (const r of st.rows) {
      const li = h("li", `au-row ${r.outcome}`);
      const bot = names.get(r.bot) || { id: r.bot, name: r.bot === "main" ? "Daebot" : r.bot, color: "" };
      const when = h("time", "au-when", ago(r.at)); when.dateTime = new Date(r.at).toISOString(); when.title = new Date(r.at).toLocaleString();
      const who = h("span", "au-who");
      if (ctx.avatar) who.append(ctx.avatar(bot, 22));
      who.append(h("span", "au-name", bot.name));
      const what = h("div", "au-what");
      what.append(h("strong", "au-action", r.action));
      const line = h("div", "au-line");
      if (r.target) line.append(h("span", "au-target", r.target));
      line.append(h("span", "au-tool", r.tool));
      if (r.reason) line.append(h("span", "au-reason", r.reason));
      what.append(line);
      const o = outcomeText(r);
      const badge = h("span", `au-badge ${o.cls}`, o.text);
      const open = h("button", "sp-btn ghost au-open", "Thread"); open.type = "button";
      open.setAttribute("aria-label", `Open the thread where ${bot.name} did this`);
      open.disabled = !r.session;
      open.addEventListener("click", () => ctx.openSession(r.session));
      li.append(when, who, what, badge, open);
      list.append(li);
    }
    wrap.append(list);
    if (st.next) {
      const more = h("button", "sp-btn au-more", st.loading ? "Loading…" : "Show older"); more.type = "button"; more.disabled = st.loading;
      more.addEventListener("click", () => void load(true));
      wrap.append(more);
    }
    return wrap;
  }
  return { render, ensure, load, state: st };
}
