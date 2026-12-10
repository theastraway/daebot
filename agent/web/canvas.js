// The canvas: what Daebot built and showed with canvas_show (src/tools/canvas.ts), in the Workspace next to the chat, like an artifact.
// The canvases of the open chat come from its own history (the tool call carries the content), so they survive a reload and follow the
// chat to every device. A markdown canvas is drawn here with the app's own markdown renderer; an html or svg canvas never runs in this
// page: it gets a short-lived view ticket (POST /canvas/ticket) and loads in a sandboxed frame with its own strict policy (gateway/canvas.ts).
// Built with createElement and textContent only.

import { writeClipboard } from "./msgmenu.js";
/** Markdown sent as an html page (kind html is the default): no tags at all, and markdown structure. Shown as the document it is,
 *  never as raw text in a frame. The same test as canvasFromArgs (src/tools/canvas.ts looksLikeMarkdown), for transcripts made before it. */
export function looksLikeMarkdown(content) {
  const t = String(content ?? "");
  if (/<[a-z!/][^>]*>/i.test(t)) return false;
  return /^\s{0,3}#{1,6}\s+\S/m.test(t) || (/^\s*\|.*\|\s*$/m.test(t) && /^\s*\|?\s*:?-{3,}/m.test(t)) || /^\s*(?:[-*]|\d+\.)\s+\S/m.test(t);
}

/** The canvases in a transcript, newest version per id, in the order they first appeared. */
export function canvasesFrom(items) {
  const byId = new Map();
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || it.kind !== "tool" || it.tool !== "canvas_show" || it.status === "fail") continue;
    const a = it.args || {};
    if (typeof a.title !== "string") continue;
    // A multi-file app (kind app): its files travel in the call; the gateway serves them under one ticket, so its pages and modules load each other.
    const files = Array.isArray(a.files) ? a.files.filter((f) => f && typeof f.path === "string" && typeof f.content === "string").map((f) => ({ path: f.path, content: f.content })) : [];
    const isApp = a.kind === "app" || files.length > 0;
    if (isApp ? !files.length : typeof a.content !== "string" || !a.content.trim()) continue;
    const kind = isApp ? "app" : a.kind === "markdown" || a.kind === "svg" ? a.kind : looksLikeMarkdown(a.content) ? "markdown" : "html";
    const id = String(a.id || a.title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "canvas";
    const prev = byId.get(id);
    byId.set(id, { id, title: a.title.slice(0, 120), kind, content: isApp ? "" : a.content, ...(isApp ? { files, entry: typeof a.entry === "string" ? a.entry : undefined } : {}), version: prev ? prev.version + 1 : 1, receiptId: it.receiptId });
  }
  return [...byId.values()];
}

/** The file a canvas downloads as: its title as the name, the extension and type its kind needs. */
export function canvasFile(c) {
  const base = String(c?.title || "canvas").replace(/[^\w .-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "canvas";
  const kind = c?.kind === "markdown" ? ["md", "text/markdown"] : c?.kind === "svg" ? ["svg", "image/svg+xml"] : c?.kind === "app" ? ["json", "application/json"] : ["html", "text/html"];
  return { name: `${base}.${kind[0]}`, type: `${kind[1]};charset=utf-8` };
}

/** What a canvas downloads and copies as: its text, or for an app its files as JSON ({path, content}[]). */
export function canvasSource(c) { return c?.kind === "app" ? JSON.stringify({ title: c.title, entry: c.entry, files: c.files }, null, 2) : String(c?.content ?? ""); }

export function initCanvas({ $, h, json, renderMarkdown }) {
  const pane = $("canvas-pane"), toggle = $("btn-canvas");
  if (!pane || !toggle) return null;
  const st = { session: "", list: [], cur: "", sig: "" };
  const bar = h("div", "cv-bar");
  // Which canvas: its title as plain text, and a quiet dropdown when the chat has more than one (no chips).
  const picks = h("label", "cv-picks");
  const pickSel = document.createElement("select"); pickSel.className = "cv-select"; pickSel.setAttribute("aria-label", "Canvases in this chat");
  const pickTitle = h("span", "cv-title", "");
  picks.append(pickTitle, pickSel);
  pickSel.addEventListener("change", () => { st.cur = pickSel.value; paint(); });
  const acts = h("div", "cv-acts");
  // Text for the two that act on your MIND and the web; icons (with their names on hover) for the everyday three.
  const iconBtn = (label, ico) => {
    const b = h("button", "cv-ibtn"); b.type = "button"; b.title = label; b.setAttribute("aria-label", label);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("class", "ic"); svg.setAttribute("aria-hidden", "true");
    const u = document.createElementNS("http://www.w3.org/2000/svg", "use"); u.setAttribute("href", `#${ico}`); svg.append(u); b.append(svg);
    return b;
  };
  const full = iconBtn("Open full page", "i-external");
  const save = iconBtn("Download", "i-download");
  const copy = iconBtn("Copy source", "i-copy");
  // Into the user's own MIND (a page becomes a MIND document, an app a MIND repo), and Publish: a link anyone with it can open, made only here, after a confirm.
  const keep = h("button", "cv-tbtn cv-keep", "Save to MIND"); keep.type = "button";
  const pub = h("button", "cv-tbtn", "Publish"); pub.type = "button"; pub.title = "Make a link to this page that anyone with it can open";
  acts.append(keep, pub, h("i", "cv-sep"), full, save, copy);
  const out = h("p", "cv-out"); out.hidden = true;
  const meta = h("p", "cv-meta", "");
  bar.append(picks, meta, acts);
  const stage = h("div", "cv-stage");
  pane.append(bar, out, stage);
  const saved = new Map(); // canvas id:version -> what Save to MIND made, so Publish reuses it
  const say = (nodes, warn = false) => { out.replaceChildren(...nodes); out.classList.toggle("warn", warn); out.hidden = !nodes.length; };
  const link = (text, href) => { const a = h("a", "mw-link", text); a.href = href; a.target = "_blank"; a.rel = "noopener"; return a; };
  const body = (c, as) => JSON.stringify({ title: c.title, kind: c.kind, ...(c.kind === "app" ? { files: c.files, entry: c.entry } : { content: c.content }), ...(as ? { as } : {}) });
  keep.addEventListener("click", async () => {
    const c = current(); if (!c) return;
    keep.disabled = true; say([document.createTextNode("Saving to your MIND…")]);
    try {
      const r = await json("/ws/mind/canvas/save", { method: "POST", body: body(c) });
      saved.set(`${c.id}:${c.version}`, r);
      say(r.saved === "repo" ? [document.createTextNode(`Saved to your MIND as the repo "${r.repo.name}" (${r.files} files). It is in the Code tab. `)] : [document.createTextNode(`${r.note ? `${r.note} ` : ""}Saved to your MIND documents. It is in the Docs tab. `), link("Open in MIND", r.doc.url)]);
    } catch (e) { say([document.createTextNode(`Not saved: ${(e && e.message) || "error"}`)], true); } finally { keep.disabled = false; }
  });
  pub.addEventListener("click", async () => {
    const c = current(); if (!c) return;
    if (!confirm(`Publish "${c.title}"? It is saved to your MIND and anyone with the link will be able to open it. You can turn the link off in MIND (Shared links).`)) return;
    pub.disabled = true; say([document.createTextNode("Publishing…")]);
    try {
      let doc = saved.get(`${c.id}:${c.version}:page`) || (saved.get(`${c.id}:${c.version}`)?.saved === "doc" ? saved.get(`${c.id}:${c.version}`) : null);
      if (!doc) { doc = await json("/ws/mind/canvas/save", { method: "POST", body: body(c, "page") }); saved.set(`${c.id}:${c.version}:page`, doc); }
      const r = await json(`/ws/mind/docs/${encodeURIComponent(doc.doc.id)}/publish`, { method: "POST", body: "{}" });
      const cp = h("button", "btn-quiet mw-btn", "Copy link"); cp.type = "button";
      cp.addEventListener("click", async () => { try { await writeClipboard(r.url); cp.textContent = "Copied"; } catch { cp.textContent = "Copy failed"; } });
      say([document.createTextNode("Published: "), link(r.url, r.url), document.createTextNode(" "), cp]);
    } catch (e) { say([document.createTextNode(`Not published: ${(e && e.message) || "error"}`)], true); } finally { pub.disabled = false; }
  });

  toggle.addEventListener("click", () => { pane.hidden = !pane.hidden; toggle.setAttribute("aria-expanded", String(!pane.hidden)); if (!pane.hidden) paint(); });
  const current = () => st.list.find((c) => c.id === st.cur) || st.list[st.list.length - 1];

  async function frameUrl(c) {
    const r = await json("/canvas/ticket", { method: "POST", body: JSON.stringify(c.kind === "app" ? { kind: "app", files: c.files, entry: c.entry, title: c.title } : { kind: c.kind, content: c.content, title: c.title }) });
    return r.url;
  }
  let gen = 0;
  async function paintStage() {
    const c = current();
    const my = ++gen;
    stage.replaceChildren();
    if (!c) { stage.append(h("p", "cv-empty", "Nothing on the canvas yet. Ask Daebot to build or show you something: a page, a chart, a one-pager.")); meta.textContent = ""; return; }
    meta.textContent = `${c.kind === "markdown" ? "Document" : c.kind === "svg" ? "Drawing" : c.kind === "app" ? `App · ${c.files.length} files` : "Page"}${c.version > 1 ? ` · v${c.version}` : ""}`;
    say([]);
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
    const cur = current();
    pickSel.replaceChildren();
    for (const c of st.list) { const o = document.createElement("option"); o.value = c.id; o.textContent = c.title; o.selected = c === cur; pickSel.append(o); }
    pickTitle.textContent = cur ? cur.title : "";
    picks.title = cur ? cur.title : "";
    picks.classList.toggle("is-multi", st.list.length > 1);
    pickSel.hidden = st.list.length < 2; pickTitle.hidden = !pickSel.hidden;
    picks.hidden = !cur;
    void paintStage();
  }
  full.addEventListener("click", async () => { const c = current(); if (!c) return; try { window.open(await frameUrl(c), "_blank", "noopener"); } catch { /* the stage shows errors */ } });
  save.addEventListener("click", () => {
    const c = current(); if (!c) return;
    const f = canvasFile(c);
    const url = URL.createObjectURL(new Blob([canvasSource(c)], { type: f.type }));
    const a = document.createElement("a"); a.href = url; a.download = f.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  copy.addEventListener("click", async () => { const c = current(); if (!c) return; try { await writeClipboard(canvasSource(c)); copy.classList.add("is-done"); copy.title = "Copied"; setTimeout(() => { copy.classList.remove("is-done"); copy.title = "Copy source"; }, 1400); } catch { say([document.createTextNode("Could not copy the source.")], true); } });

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
