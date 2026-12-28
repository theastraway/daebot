// "An Evie short waits for your approval": one quiet line under the top bar, plus a native notification for a new one.
// Daebot never approves anything itself. The person approves in Evie, or by replying to the email or text.

export const CHECK_MS = 60_000;
const EVIE = "https://evie.m-i-n-d.ai/";
const DISMISSED = "daebot.approvals.dismissed", TOLD = "daebot.approvals.told";
const KEEP = 200;

/** What the bar shows: the first item that was not dismissed, and how many more wait behind it. */
export function pick(items, dismissed) {
  const open = (Array.isArray(items) ? items : []).filter((i) => i && i.id && !dismissed.includes(i.id));
  return { item: open[0] || null, more: Math.max(0, open.length - 1), open };
}

/** The one notification for the items not told about yet, or null. */
export function noteFor(open, told) {
  const fresh = open.filter((i) => !told.includes(i.id));
  if (!fresh.length) return null;
  const note = fresh.length === 1
    ? { title: fresh[0].title, body: fresh[0].message || "Open Evie to decide." }
    : { title: `${fresh.length} Evie shorts are waiting for your approval`, body: "Open Evie to decide." };
  return { ids: fresh.map((i) => i.id), note };
}

/** The desktop app's own bridge, else a browser notification if the person already allowed them. Never asks for permission. */
export function raise(note, w = window) {
  try {
    if (w.daebotDesktop && typeof w.daebotDesktop.notify === "function") { w.daebotDesktop.notify(note); return true; }
    if (typeof w.Notification === "function" && w.Notification.permission === "granted") { new w.Notification(note.title, { body: note.body }); return true; }
  } catch { /* some phones refuse page notifications: the bar still shows */ }
  return false;
}

export function initApprovals({ json, doc = document, win = window }) {
  const $ = (id) => doc.getElementById(id);
  const bar = $("evie-bar"), title = $("evie-title"), more = $("evie-more"), open = $("evie-open"), x = $("evie-x");
  if (!bar) return { refresh: async () => {} };
  const mem = {}; // private mode: remembered for this page only
  const read = (k) => { try { const v = JSON.parse(win.localStorage.getItem(k) || "[]"); return Array.isArray(v) ? v : []; } catch { return mem[k] || []; } };
  const add = (k, ids) => {
    const v = [...read(k).filter((i) => !ids.includes(i)), ...ids].slice(-KEEP);
    mem[k] = v;
    try { win.localStorage.setItem(k, JSON.stringify(v)); } catch { /* mem has it */ }
  };
  let items = [], shown = null;

  function paint() {
    const p = pick(items, read(DISMISSED));
    shown = p.item;
    bar.hidden = !shown;
    if (!shown) return p;
    title.textContent = shown.title; title.title = shown.title;
    more.textContent = p.more ? `${p.more} more` : ""; more.hidden = !p.more;
    open.href = String(shown.url || "").startsWith(EVIE) ? shown.url : `${EVIE}pipeline`;
    return p;
  }
  async function refresh() {
    try { const r = await json("/api/approvals"); items = Array.isArray(r && r.approvals) ? r.approvals : []; }
    catch { return; } // a failed read leaves the bar as it was
    const n = noteFor(paint().open, read(TOLD));
    if (n && raise(n.note, win)) add(TOLD, n.ids);
  }

  x.addEventListener("click", () => { if (shown) add(DISMISSED, [shown.id]); paint(); });
  // MIND has no push channel to Daebot, so the page asks (plain HTTP, no AI): on load, when it becomes visible, and once a minute while visible.
  doc.addEventListener("visibilitychange", () => { if (!doc.hidden) void refresh(); });
  win.setInterval(() => { if (!doc.hidden) void refresh(); }, CHECK_MS);
  void refresh();
  return { refresh };
}
