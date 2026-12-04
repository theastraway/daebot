// The canvas: what Daebot built and showed with canvas_show (src/tools/canvas.ts), in the Workspace next to the chat, like an artifact.
// The canvases of the open chat come from its own history (the tool call carries the content), so they survive a reload and follow the
// chat to every device. A markdown canvas is drawn here with the app's own markdown renderer; an html or svg canvas never runs in this
// page: it gets a short-lived view ticket (POST /canvas/ticket) and loads in a sandboxed frame with its own strict policy (gateway/canvas.ts).
// Built with createElement and textContent only.

/** The canvases in a transcript, newest version per id, in the order they first appeared. */
export function canvasesFrom(items) {
  const byId = new Map();
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || it.kind !== "tool" || it.tool !== "canvas_show" || it.status === "fail") continue;
    const a = it.args || {};
    if (typeof a.content !== "string" || !a.content.trim() || typeof a.title !== "string") continue;
    const kind = a.kind === "markdown" || a.kind === "svg" ? a.kind : "html";
    const id = String(a.id || a.title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "canvas";
    const prev = byId.get(id);
    byId.set(id, { id, title: a.title.slice(0, 120), kind, content: a.content, version: prev ? prev.version + 1 : 1, receiptId: it.receiptId });
  }
  return [...byId.values()];
}

/** The file a canvas downloads as: its title as the name, the extension and type its kind needs. */
export function canvasFile(c) {
  const base = String(c?.title || "canvas").replace(/[^\w .-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "canvas";
  const kind = c?.kind === "markdown" ? ["md", "text/markdown"] : c?.kind === "svg" ? ["svg", "image/svg+xml"] : ["html", "text/html"];
  return { name: `${base}.${kind[0]}`, type: `${kind[1]};charset=utf-8` };
}

export function initCanvas({ $, h, json, renderMarkdown }) {
  const pane = $("canvas-pane"), toggle = $("btn-canvas");
  if (!pane || !toggle) return null;
  const st = { session: "", list: [], cur: "", sig: "" };
  const bar = h("div", "cv-bar");
  const picks = h("div", "cv-picks"); picks.setAttribute("role", "tablist"); picks.setAttribute("aria-label", "Canvases in this chat");
  const acts = h("div", "cv-acts");
  const full = h("button", "btn-quiet cv-act", "Open full page"); full.type = "button";
  const copy = h("button", "btn-quiet cv-act", "Copy source"); copy.type = "button";
  const save = h("button", "btn-quiet cv-act", "Download"); save.type = "button";
  acts.append(full, save, copy);
  const meta = h("p", "cv-meta", "");
  bar.append(meta, picks, acts);
  const stage = h("div", "cv-stage");
  pane.append(bar, stage);

  toggle.addEventListener("click", () => { pane.hidden = !pane.hidden; toggle.setAttribute("aria-expanded", String(!pane.hidden)); if (!pane.hidden) paint(); });
  const current = () => st.list.find((c) => c.id === st.cur) || st.list[st.list.length - 1];

  async function frameUrl(c) {
    const r = await json("/canvas/ticket", { method: "POST", body: JSON.stringify({ kind: c.kind, content: c.content, title: c.title }) });
    return r.url;
  }
  let gen = 0;
  async function paintStage() {
    const c = current();
    const my = ++gen;
    stage.replaceChildren();
    if (!c) { stage.append(h("p", "cv-empty", "Nothing on the canvas yet. Ask Daebot to build or show you something: a page, a chart, a one-pager.")); meta.textContent = ""; return; }
    meta.textContent = st.list.length > 1 ? "" : `${c.kind === "markdown" ? "Document" : c.kind === "svg" ? "Drawing" : "Page"}${c.version > 1 ? ` · v${c.version}` : ""}`;
    full.hidden = c.kind === "markdown";
    if (c.kind === "markdown") { const doc = h("article", "cv-doc md"); doc.append(renderMarkdown(c.content)); stage.append(doc); return; }
    stage.append(h("p", "cv-empty", "Loading the canvas…"));
    try {
      const url = await frameUrl(c);
      if (my !== gen) return;
      const f = document.createElement("iframe");
      f.className = "cv-frame"; f.title = c.title; f.src = url;
      // An opaque origin: scripts run, but the page can never reach this app, its cookies or its token.
      f.setAttribute("sandbox", "allow-scripts allow-popups allow-modals allow-popups-to-escape-sandbox");
      f.setAttribute("referrerpolicy", "no-referrer");
      stage.replaceChildren(f);
    } catch (e) { if (my === gen) stage.replaceChildren(h("p", "cv-empty", `The canvas could not be shown: ${(e && e.message) || "error"}.`)); }
  }
  function paint() {
    picks.replaceChildren();
    for (const c of st.list) {
      const b = h("button", "cv-pick", c.title); b.type = "button"; b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(c === current())); b.title = c.title;
      b.addEventListener("click", () => { st.cur = c.id; paint(); });
      picks.append(b);
    }
    picks.hidden = st.list.length < 2;
    void paintStage();
  }
  full.addEventListener("click", async () => { const c = current(); if (!c) return; try { window.open(await frameUrl(c), "_blank", "noopener"); } catch { /* the stage shows errors */ } });
  save.addEventListener("click", () => {
    const c = current(); if (!c) return;
    const f = canvasFile(c);
    const url = URL.createObjectURL(new Blob([c.content], { type: f.type }));
    const a = document.createElement("a"); a.href = url; a.download = f.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  copy.addEventListener("click", async () => { const c = current(); if (!c) return; try { await navigator.clipboard.writeText(c.content); copy.textContent = "Copied"; setTimeout(() => { copy.textContent = "Copy source"; }, 1400); } catch { copy.textContent = "Copy failed"; } });

  return {
    /** Shows one canvas (by its id or title) in the Workspace. */
    open(idOrTitle) {
      const key = String(idOrTitle || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
      const c = st.list.find((x) => x.id === key) || st.list.find((x) => x.title === idOrTitle);
      if (c) st.cur = c.id;
      if (pane.hidden) toggle.click(); else paint();
    },
    /** The open chat's transcript changed: re-read its canvases. open=true brings the canvas up (a canvas_show just arrived live). */
    sync(sessionId, items, open = false) {
      const list = canvasesFrom(items);
      const sig = `${sessionId}|${list.map((c) => `${c.id}:${c.version}`).join(",")}`;
      const changedSession = sessionId !== st.session;
      if (changedSession) st.cur = "";
      st.session = sessionId;
      toggle.hidden = list.length === 0;
      if (!list.length && !pane.hidden) toggle.click();
      if (sig === st.sig && !open) return;
      st.sig = sig; st.list = list;
      if (open && list.length) { st.cur = list[list.length - 1].id; if (pane.hidden) toggle.click(); else paint(); return; }
      if (!pane.hidden) paint();
    },
  };
}
