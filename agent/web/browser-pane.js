// Daebot's browser pane. The page itself is an Electron view laid over #browser-view; this file is the chrome:
// title, URL, who has control, and the take-over bar. Page text is assigned with textContent only.

export const PANE_LABEL = "Daebot's browser";
export const CONTROL_USER = "You have control";
export const CONTROL_AGENT = "Daebot has control";
export const GIVE_LABEL = "Give back to Daebot";
export const TAKE_LABEL = "Take over";
export const POLL_MS = 2000;
export const PANE_MIN_W = 420;
export const PANE_MAX_W = 760;
const WIDTH_KEY = "daebot.browserPaneWidth";

/** Side-pane width. 0 means it has not been chosen, so the CSS default (about 45% of the window) applies. */
export function clampPaneWidth(n) {
  const x = Number(n);
  if (!Number.isFinite(x) || x <= 0) return 0;
  return Math.max(PANE_MIN_W, Math.min(PANE_MAX_W, Math.round(x)));
}

function readStoredWidth() {
  try { return clampPaneWidth(localStorage.getItem(WIDTH_KEY)); } catch { return 0; }
}

function writeStoredWidth(w) {
  try { localStorage.setItem(WIDTH_KEY, String(w)); } catch { /* private mode */ }
}

/** The hole for the native page view, in whole CSS pixels (the desktop places the view in the same units). */
export function viewportRect(r) {
  return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
}

export function sameViewport(a, b) {
  return !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

export function controlLabel(control) {
  return control === "user" ? CONTROL_USER : CONTROL_AGENT;
}

/** Tool-card title. The typed text is not included. */
export function browserActionLabel(args) {
  const a = args && typeof args.action === "string" ? args.action : "browser";
  if ((a === "open" || a === "navigate") && args && typeof args.url === "string" && args.url) return `Browser ${a} ${args.url.slice(0, 60)}`;
  if (args && typeof args.ref === "string" && args.ref) return `Browser ${a} ${args.ref}`;
  return `Browser ${a}`;
}

/** A copy of the arguments safe to draw. Typed text is never shown: it may be a password the model tried. */
export function browserArgsForCard(args) {
  if (!args || typeof args !== "object") return args;
  const out = { ...args };
  if (out.action === "type" && typeof out.text === "string") out.text = "[not shown]";
  return out;
}

export function activeTab(snap) {
  const tabs = snap && Array.isArray(snap.tabs) ? snap.tabs : [];
  return tabs.find((t) => t && t.active) || tabs[0] || null;
}

export function shouldShowChip(snap) {
  if (!snap) return false;
  if (snap.remote) return true; // hosted: the tab is always there (gated users see why)
  if (snap.connected) return true;
  if (snap.pane && snap.pane.open) return true;
  return Array.isArray(snap.tabs) && snap.tabs.length > 0;
}

/** A point on the shown frame, in the page's CSS pixels. `rect` is the image's box; `frame` is { w, h } of the page. */
export function frameToPage(clientX, clientY, rect, frame) {
  if (!rect || !frame || rect.width <= 0 || rect.height <= 0) return null;
  const x = Math.round(((clientX - rect.left) / rect.width) * frame.w);
  const y = Math.round(((clientY - rect.top) / rect.height) * frame.h);
  if (x < 0 || y < 0 || x > frame.w || y > frame.h) return null;
  return { x, y };
}

const NAMED_KEYS = new Set(["Enter", "Tab", "Escape", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

/** What a key press in the hosted view sends: text for a printable character, a named key, or nothing (shortcuts stay with this page). */
export function keyInput(e) {
  if (!e || e.metaKey || e.ctrlKey || e.altKey) return null;
  if (e.key === " ") return { kind: "key", key: "Space" };
  if (typeof e.key === "string" && e.key.length === 1) return { kind: "text", text: e.key };
  if (NAMED_KEYS.has(e.key)) return { kind: "key", key: e.key };
  return null;
}

/** "Closes in 4 min" for the hosted browser's idle and hard limits. */
export function endsLabel(snap, now = Date.now()) {
  if (!snap || !snap.remote || !snap.started) return "";
  const ends = Math.min(snap.idleEndsAt || Infinity, snap.endsAt || Infinity);
  if (!Number.isFinite(ends)) return "";
  const min = Math.max(0, Math.round((ends - now) / 60000));
  return min <= 1 ? "Closes in about a minute if unused" : `Closes in ${min} min if unused`;
}

function parseSseBlock(block) {
  let event = "message";
  const data = [];
  for (const line of block.split("\n")) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) {
      let v = line.slice(5);
      if (v.startsWith(" ")) v = v.slice(1);
      data.push(v);
    }
  }
  if (!data.length) return null;
  try { return { event, data: JSON.parse(data.join("\n")) }; } catch { return null; }
}

/**
 * @param {{ json: Function, currentId: () => string | null,
 *   chip: HTMLElement, pane: HTMLElement, urlEl: HTMLElement, controlEl: HTMLElement,
 *   noticeEl: HTMLElement, viewEl: HTMLElement, takeBtn: HTMLElement, giveBtn: HTMLElement, closeBtn: HTMLElement }} opts
 */
export function initBrowserPane(opts) {
  const nop = { noteTool() {}, sync() {} };
  if (!opts || !opts.chip || !opts.pane) return nop;
  const { chip, pane } = opts;
  const urlEl = opts.urlEl;
  const controlEl = opts.controlEl;
  const noticeEl = opts.noticeEl;
  const viewEl = opts.viewEl;
  const takeBtn = opts.takeBtn;
  const giveBtn = opts.giveBtn;
  let poll = null;
  let streamCtl = null;
  let chat = null;
  let last = null;
  let dragging = false;
  const stored = readStoredWidth();
  if (stored) pane.style.width = `${stored}px`;

  function stopStream() { if (streamCtl) { streamCtl.abort(); streamCtl = null; } }
  function desktop() { return typeof window !== "undefined" ? window.mindclawDesktop : undefined; }
  let sentRect = undefined; // the last hole reported to the desktop: only a change is sent again
  function reportViewport() {
    const api = desktop();
    const set = api && api.browser && api.browser.setViewport;
    if (typeof set !== "function") return;
    if (pane.hidden || !viewEl) { if (sentRect !== null) { sentRect = null; set(null); } return; }
    const r = viewEl.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return;
    const rect = viewportRect(r);
    if (sentRect && sameViewport(sentRect, rect)) return;
    sentRect = rect;
    set(rect);
  }
  function reflow() {
    const open = !pane.hidden;
    document.documentElement.classList.toggle("browser-open", open);
    if (!open) {
      document.documentElement.style.removeProperty("--browser-pane-w");
      return;
    }
    const w = Math.round(pane.getBoundingClientRect().width);
    if (w >= 8) document.documentElement.style.setProperty("--browser-pane-w", `${w}px`);
  }
  function setOpen(open) {
    const wasOpen = !pane.hidden;
    pane.hidden = !open;
    chip.setAttribute("aria-expanded", String(!!open));
    if (!open) stopStream();
    else if (!wasOpen) void follow();
    reflow();
    reportViewport();
  }
  // ---- Hosted (daebot.live): the page is a live JPEG screencast of the user's own browser on Daebot's servers.
  // Clicks, scrolls and keys on the picture go to /browser/input, which hands that tab to the person (Take over).
  let remote = null;
  let frameDims = null;
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function sendInput(body) {
    const id = opts.currentId();
    if (!id) return Promise.resolve();
    return opts.json(`/sessions/${encodeURIComponent(id)}/browser/input`, { method: "POST", body: JSON.stringify({ ...body, tab: activeTab(last)?.id }) })
      .then((snap) => paint(snap))
      .catch((e) => { if (noticeEl) { noticeEl.textContent = e.message || "That did not work."; noticeEl.hidden = false; } });
  }
  function buildRemote() {
    if (remote || !viewEl) return remote;
    const wrap = el("div", "browser-remote");
    const nav = el("form", "browser-nav");
    const mk = (label, aria, kind) => { const b = el("button", "btn-quiet browser-navbtn", label); b.type = "button"; b.setAttribute("aria-label", aria); b.addEventListener("click", () => { void sendInput({ kind }); }); return b; };
    const urlIn = el("input", "browser-addr"); urlIn.type = "text"; urlIn.inputMode = "url"; urlIn.autocomplete = "off"; urlIn.spellcheck = false; urlIn.placeholder = "Type an address"; urlIn.setAttribute("aria-label", "Address");
    const go = el("button", "btn-quiet", "Go"); go.type = "submit";
    nav.append(mk("‹", "Back", "back"), mk("›", "Forward", "forward"), mk("↻", "Reload", "reload"), urlIn, go);
    nav.addEventListener("submit", (e) => {
      e.preventDefault();
      const url = urlIn.value.trim();
      if (!url) return;
      void sendInput({ kind: activeTab(last) ? "navigate" : "open", url });
      urlIn.blur();
    });
    const stageEl = el("div", "browser-stage");
    const img = el("img", "browser-frame"); img.alt = "Daebot's hosted browser, live"; img.tabIndex = 0; img.draggable = false; img.hidden = true;
    const empty = el("p", "browser-empty", "Daebot opens pages here, live. You can watch, click and type, or enter an address above.");
    stageEl.append(img, empty);
    const typeRow = el("form", "browser-typerow");
    const typeIn = el("input", "browser-typein"); typeIn.type = "text"; typeIn.autocomplete = "off"; typeIn.placeholder = "Type into the page"; typeIn.setAttribute("aria-label", "Type into the page");
    const sendBtn = el("button", "btn-quiet", "Send"); sendBtn.type = "submit";
    const enterBtn = el("button", "btn-quiet", "Enter"); enterBtn.type = "button"; enterBtn.addEventListener("click", () => { void sendInput({ kind: "key", key: "Enter" }); });
    typeRow.append(typeIn, sendBtn, enterBtn);
    typeRow.addEventListener("submit", (e) => { e.preventDefault(); const t = typeIn.value; if (!t) return; typeIn.value = ""; void sendInput({ kind: "text", text: t }); });
    const foot = el("div", "browser-foot");
    const ends = el("span", "browser-ends");
    const endBtn = el("button", "btn-quiet", "Close browser"); endBtn.type = "button";
    endBtn.addEventListener("click", () => { void post("end", {}); img.hidden = true; empty.hidden = false; });
    foot.append(ends, endBtn);
    wrap.append(nav, stageEl, typeRow, foot);
    viewEl.replaceChildren(wrap);
    // Pointer: a tap or click clicks; a drag scrolls (phones); the wheel scrolls.
    let down = null;
    img.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; img.focus({ preventScroll: true }); });
    img.addEventListener("pointerup", (e) => {
      if (!down || !frameDims) { down = null; return; }
      const rect = img.getBoundingClientRect();
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      const at = frameToPage(down.x, down.y, rect, frameDims);
      down = null;
      if (!at) return;
      if (Math.hypot(dx, dy) < 8) void sendInput({ kind: "click", ...at });
      else void sendInput({ kind: "scroll", ...at, dx: Math.round(-dx * frameDims.w / rect.width), dy: Math.round(-dy * frameDims.h / rect.height) });
    });
    let wheel = null;
    img.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (!frameDims) return;
      const at = frameToPage(e.clientX, e.clientY, img.getBoundingClientRect(), frameDims);
      if (!at) return;
      if (wheel) { wheel.dx += e.deltaX; wheel.dy += e.deltaY; return; }
      wheel = { ...at, dx: e.deltaX, dy: e.deltaY };
      setTimeout(() => { const w = wheel; wheel = null; if (w) void sendInput({ kind: "scroll", x: w.x, y: w.y, dx: Math.round(w.dx), dy: Math.round(w.dy) }); }, 120);
    }, { passive: false });
    img.addEventListener("keydown", (e) => { const k = keyInput(e); if (!k) return; e.preventDefault(); void sendInput(k); });
    remote = { wrap, nav, urlIn, img, empty, typeRow, ends, foot };
    return remote;
  }
  function showFrame(f) {
    if (!remote || !f || typeof f.data !== "string") return;
    frameDims = { w: Number(f.w) || 1280, h: Number(f.h) || 800 };
    remote.img.src = `data:image/jpeg;base64,${f.data}`;
    remote.img.hidden = false;
    remote.empty.hidden = true;
  }
  function paintRemote(snap) {
    const r = buildRemote();
    if (!r) return;
    const gated = !!snap.gated;
    r.nav.hidden = gated; r.typeRow.hidden = gated; r.foot.hidden = gated || !snap.started;
    if (gated) { r.img.hidden = true; r.empty.hidden = true; }
    else if (!snap.started) { r.img.hidden = true; r.empty.hidden = false; frameDims = null; }
    const tab = activeTab(snap);
    if (document.activeElement !== r.urlIn) r.urlIn.value = tab && tab.url && tab.url !== "about:blank" ? tab.url : "";
    r.ends.textContent = endsLabel(snap);
    if (takeBtn && gated) takeBtn.hidden = true;
  }

  function paint(snap) {
    last = snap || null;
    const show = shouldShowChip(snap);
    chip.hidden = !show;
    if (!snap) return;
    if (snap.pane && snap.pane.open) setOpen(true);
    const tab = activeTab(snap);
    if (urlEl) urlEl.textContent = tab ? `${tab.title || "New tab"}${tab.url ? ` — ${tab.url}` : ""}` : "No page open";
    const control = tab ? tab.control : "agent";
    if (controlEl) controlEl.textContent = controlLabel(control);
    if (takeBtn) takeBtn.hidden = control === "user";
    if (giveBtn) giveBtn.hidden = control !== "user";
    if (noticeEl) {
      const text = snap.notice && snap.notice.text ? String(snap.notice.text) : "";
      noticeEl.textContent = text;
      noticeEl.hidden = !text;
      noticeEl.dataset.kind = snap.notice && snap.notice.kind ? snap.notice.kind : "";
    }
    if (snap.remote) paintRemote(snap);
    if (!pane.hidden) {
      const w = clampPaneWidth(snap.pane?.width);
      if (w && !dragging) pane.style.width = `${w}px`;
      reflow();
    }
    reportViewport();
  }
  async function refresh() {
    const id = opts.currentId();
    if (!id) return;
    try { paint(await opts.json(`/sessions/${encodeURIComponent(id)}/browser`)); } catch { /* the next poll retries */ }
  }
  async function follow() {
    stopStream();
    const id = opts.currentId();
    if (!id || pane.hidden || typeof fetch !== "function") return;
    const ctl = streamCtl = new AbortController();
    try {
      const res = await fetch(`/sessions/${encodeURIComponent(id)}/browser/stream`, { signal: ctl.signal, headers: opts.authHeaders ? opts.authHeaders() : {} });
      if (!res.ok || !res.body) return;
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done || ctl.signal.aborted) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) !== -1) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const msg = parseSseBlock(block);
          if (msg && msg.event === "state") paint(msg.data);
          else if (msg && msg.event === "frame") showFrame(msg.data);
        }
      }
    } catch { /* closed or a replaced stream */ }
  }
  async function post(path, body) {
    const id = opts.currentId();
    if (!id) return;
    try { paint(await opts.json(`/sessions/${encodeURIComponent(id)}/browser/${path}`, { method: "POST", body: JSON.stringify(body) })); } catch { /* the bar stays as it was */ }
  }
  function ensurePoll(on) {
    if (on && !poll) poll = setInterval(() => { void refresh(); }, POLL_MS);
    if (!on && poll) { clearInterval(poll); poll = null; }
  }
  chip.addEventListener("click", () => {
    const open = pane.hidden;
    setOpen(open);
    void post("pane", { open });
  });
  opts.closeBtn?.addEventListener("click", () => { setOpen(false); void post("pane", { open: false }); });
  takeBtn?.addEventListener("click", () => { void post("control", { action: "take", tab: activeTab(last)?.id }); });
  giveBtn?.addEventListener("click", () => { void post("control", { action: "give", tab: activeTab(last)?.id }); });
  const handle = pane.querySelector(".browser-resize");
  if (handle) {
    handle.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      dragging = true;
      const startX = ev.clientX;
      const startW = pane.getBoundingClientRect().width;
      handle.setPointerCapture?.(ev.pointerId);
      ev.preventDefault();
      const move = (e) => {
        const w = clampPaneWidth(startW + (startX - e.clientX));
        if (!w) return;
        pane.style.width = `${w}px`;
        reflow();
        reportViewport();
      };
      const up = (e) => {
        dragging = false;
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
        const w = clampPaneWidth(startW + (startX - e.clientX));
        if (!w) return;
        pane.style.width = `${w}px`;
        writeStoredWidth(w);
        reflow();
        reportViewport();
        void post("pane", { open: true, width: w });
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });
  }
  if (typeof ResizeObserver === "function" && viewEl) {
    const ro = new ResizeObserver(() => { reflow(); reportViewport(); });
    ro.observe(viewEl);
    ro.observe(pane);
  }
  window.addEventListener("resize", () => { reflow(); reportViewport(); });
  return {
    noteTool() { chip.hidden = false; void refresh(); },
    sync() {
      const id = opts.currentId();
      if (id !== chat) { chat = id; stopStream(); last = null; }
      const on = !!id;
      ensurePoll(on);
      if (on) { void refresh(); if (!pane.hidden) void follow(); }
      else { chip.hidden = true; setOpen(false); }
    },
  };
}
