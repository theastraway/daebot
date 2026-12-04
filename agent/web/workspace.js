// The Workspace: ONE panel where Daebot works and shows you things, instead of a header chip per tool. Its tabs are the canvas (what
// Daebot built and showed, web/canvas.js), the live task
// board (with past jobs under Done), the browser and the simulator while Daebot is using them, the terminal, and Safety (kernel
// violations and lessons). Each tool keeps its own module and its own toggle (board.js, browser-pane.js, the simulator and terminal
// panes, the violations drawer); the Workspace hosts their panels, shows one at a time, and drives them through those toggles, so
// nothing a tool does today (auto-open when Daebot starts browsing, the board's badge, follow mode) changes.
// Built with createElement and textContent only.

/** The tools the Workspace hosts, in tab order. `pane` is the panel's id, `toggle` the id of the (now hidden) button that opens and closes it. */
export const WS_TOOLS = [
  { key: "canvas", label: "Canvas", pane: "canvas-pane", toggle: "btn-canvas" },
  { key: "board", label: "Board", pane: "board-drawer", toggle: "btn-board", always: true },
  { key: "browser", label: "Browser", pane: "browser-pane", toggle: "btn-browser" },
  { key: "simulator", label: "Simulator", pane: "sim-pane", toggle: "btn-simulator" },
  { key: "terminal", label: "Terminal", pane: "term-pane", toggle: "btn-terminal" },
  { key: "safety", label: "Safety", pane: "drawer", toggle: "btn-violations", always: true },
];

/** Which tabs show: the always-on ones, plus each tool whose toggle the app has made available (it un-hides it when the tool exists). */
export function visibleTools(tools, isAvailable) { return tools.filter((t) => t.always || isAvailable(t)); }

/** The tab to show when the panel opens with nothing chosen: a tool that just opened wins, else the last one, else the board. */
export function pickTab(tools, { opened, last }) {
  if (opened && tools.some((t) => t.key === opened)) return opened;
  if (last && tools.some((t) => t.key === last)) return last;
  return tools[0] ? tools[0].key : "";
}

export function initWorkspace({ $, h }) {
  const btn = $("btn-workspace");
  const host = $("workspace");
  if (!btn || !host) return null;
  const tabsEl = h("div", "ws-tabs"); tabsEl.setAttribute("role", "tablist"); tabsEl.setAttribute("aria-label", "Workspace");
  const close = h("button", "icon-btn ws-x"); close.type = "button"; close.setAttribute("aria-label", "Close the workspace");
  const xi = document.createElementNS("http://www.w3.org/2000/svg", "svg"); xi.setAttribute("class", "ic"); const use = document.createElementNS("http://www.w3.org/2000/svg", "use"); use.setAttribute("href", "#i-x"); xi.append(use); close.append(xi);
  const head = h("div", "ws-head");
  head.append(h("h2", "ws-title", "Workspace"), tabsEl, close);
  const body = h("div", "ws-body");
  host.append(head, body);
  const badge = $("ws-count");

  const tools = WS_TOOLS.map((t) => ({ ...t, paneEl: $(t.pane), toggleEl: $(t.toggle) })).filter((t) => t.paneEl && t.toggleEl);
  for (const t of tools) { t.paneEl.classList.add("in-ws"); body.append(t.paneEl); }
  let last = "board", syncing = false;
  const isOpen = (t) => !t.paneEl.hidden;
  const available = (t) => !t.toggleEl.hidden;

  function paintTabs(active) {
    tabsEl.replaceChildren();
    for (const t of visibleTools(tools, available)) {
      const b = h("button", "ws-tab", t.label); b.type = "button"; b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(t.key === active));
      const cnt = t.key === "board" ? $("board-count") : t.key === "safety" ? $("viol-count") : null;
      if (cnt && !cnt.hidden && cnt.textContent && cnt.textContent !== "0") b.append(h("span", "ws-tab-n", cnt.textContent));
      if (t.key === "browser" || t.key === "simulator") { if (available(t)) b.append(h("i", "ws-live")); }
      if (t.key === "canvas") b.classList.add("ws-tab-canvas");
      b.addEventListener("click", () => show(t.key));
      tabsEl.append(b);
    }
  }
  /** Opens one tool's panel (through its own toggle) and closes the others. */
  function show(key) {
    const t = tools.find((x) => x.key === key);
    if (!t) return;
    syncing = true;
    try {
      for (const o of tools) if (o !== t && isOpen(o)) o.toggleEl.click();
      if (!isOpen(t)) t.toggleEl.click();
    } finally { syncing = false; }
    last = key; settle();
  }
  function hideAll() { syncing = true; try { for (const o of tools) if (isOpen(o)) o.toggleEl.click(); } finally { syncing = false; } settle(); }
  /** The panel follows its tools: open while one of them is, on that tool's tab; closed when none is. */
  function settle(opened) {
    const open = tools.filter(isOpen);
    // A tool that opened on its own (Daebot started browsing, the board's "open" link) takes the panel; the others step aside.
    if (open.length > 1 && opened) { syncing = true; try { for (const o of open) if (o.key !== opened) o.toggleEl.click(); } finally { syncing = false; } }
    const cur = tools.find(isOpen);
    if (cur) placeTop();
    host.hidden = !cur;
    document.documentElement.classList.toggle("ws-open", !!cur);
    btn.setAttribute("aria-expanded", String(!!cur));
    if (cur) last = cur.key;
    paintTabs(cur ? cur.key : "");
  }
  // The panel starts under the chat's header wherever that is (a banner above it pushes it down), so it never covers the header's buttons.
  const topbar = document.querySelector(".topbar");
  function placeTop() { if (!topbar) return; const b = Math.max(0, Math.round(topbar.getBoundingClientRect().bottom)); document.documentElement.style.setProperty("--ws-top", `${b}px`); }
  if (topbar && typeof ResizeObserver === "function") new ResizeObserver(() => { if (!host.hidden) placeTop(); }).observe(document.body);
  window.addEventListener("resize", () => { if (!host.hidden) placeTop(); });
  // Watch every tool panel and toggle: a panel opening (by Daebot or by the user) brings the Workspace up on its tab.
  const mo = new MutationObserver((recs) => {
    if (syncing) return;
    const opened = recs.map((r) => tools.find((t) => t.paneEl === r.target && isOpen(t))).find(Boolean);
    settle(opened ? opened.key : undefined);
  });
  for (const t of tools) { mo.observe(t.paneEl, { attributes: true, attributeFilter: ["hidden"] }); mo.observe(t.toggleEl, { attributes: true, attributeFilter: ["hidden"] }); }
  // The header badge: what waits on you on the board.
  const boardCount = $("board-count");
  const paintBadge = () => { if (!badge || !boardCount) return; const n = boardCount.hidden ? "" : boardCount.textContent; badge.hidden = !n || n === "0"; badge.textContent = n || ""; btn.setAttribute("aria-label", n && n !== "0" ? `Workspace, ${n} waiting on you` : "Workspace"); paintTabs(tools.find(isOpen)?.key || ""); };
  if (boardCount) new MutationObserver(paintBadge).observe(boardCount, { attributes: true, childList: true, characterData: true, subtree: true });
  paintBadge();

  btn.addEventListener("click", () => { if (tools.some(isOpen)) hideAll(); else show(pickTab(visibleTools(tools, available), { last })); });
  close.addEventListener("click", hideAll);
  host.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); hideAll(); btn.focus(); } });
  settle();
  return { show, close: hideAll, isOpen: () => !host.hidden };
}
