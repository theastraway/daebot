// The canvas: what Daebot built and showed with canvas_show (src/tools/canvas.ts), in the Workspace next to the chat, like an artifact.
// The canvases of the open chat come from its own history (the tool call carries the content), so they survive a reload and follow the
// chat to every device. A markdown canvas is drawn here with the app's own markdown renderer; an html or svg canvas never runs in this
// page: it gets a short-lived view ticket (POST /canvas/ticket) and loads in a sandboxed frame with its own strict policy (gateway/canvas.ts).
// Built with createElement and textContent only.

import { writeClipboard } from "./msgmenu.js";
import { drawFile, fileKind, fileView } from "./fileview.js";
/** Markdown sent as an html page (kind html is the default): no tags at all, and markdown structure. Shown as the document it is,
 *  never as raw text in a frame. The same test as canvasFromArgs (src/tools/canvas.ts looksLikeMarkdown), for transcripts made before it. */
export function looksLikeMarkdown(content) {
  const t = String(content ?? "");
  if (/<[a-z!/][^>]*>/i.test(t)) return false;
  return /^\s{0,3}#{1,6}\s+\S/m.test(t) || (/^\s*\|.*\|\s*$/m.test(t) && /^\s*\|?\s*:?-{3,}/m.test(t)) || /^\s*(?:[-*]|\d+\.)\s+\S/m.test(t);
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "canvas";
/** The canvases and opened files in a transcript, newest version per id, in the order they first appeared. */
export function canvasesFrom(items) {
  const byId = new Map();
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || it.kind !== "tool" || it.status === "fail") continue;
    // A real file a tool opened (canvas_open, mind_invoices): its bytes are in the chat's attachments, under file.id.
    if (it.file && typeof it.file.id === "string") {
      const id = slug(`file-${it.file.title || it.file.name}`), prev = byId.get(id);
      if (prev && prev.file.id === it.file.id) { prev.receiptId = it.receiptId; byId.delete(id); byId.set(id, prev); continue; } // the same file again: it moves to the front, no new version
      byId.set(id, { id, title: it.file.title || it.file.name, kind: "file", file: it.file, content: "", version: prev ? prev.version + 1 : 1, receiptId: it.receiptId });
      continue;
    }
    if (it.tool !== "canvas_show") continue;
    const a = it.args || {};
    if (typeof a.title !== "string") continue;
    // A multi-file app (kind app): its files travel in the call; the gateway serves them under one ticket, so its pages and modules load each other.
    const files = Array.isArray(a.files) ? a.files.filter((f) => f && typeof f.path === "string" && typeof f.content === "string").map((f) => ({ path: f.path, content: f.content })) : [];
    const isApp = a.kind === "app" || files.length > 0;
    if (isApp ? !files.length : typeof a.content !== "string" || !a.content.trim()) continue;
    const kind = isApp ? "app" : a.kind === "markdown" || a.kind === "svg" ? a.kind : looksLikeMarkdown(a.content) ? "markdown" : "html";
    const id = slug(a.id || a.title);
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

/** What a document is, in words: "PDF · 2 pages", "Page", "App · 3 files · v2". */
export function kindWords(c) {
  const k = c.kind === "file" ? fileKind(c.file) : c.kind === "markdown" ? "Document" : c.kind === "svg" ? "Drawing" : c.kind === "app" ? `App · ${c.files.length} files` : "Page";
  return `${k}${c.version > 1 ? ` · v${c.version}` : ""}`;
}

export function initCanvas({ $, h, json, api, renderMarkdown }) {
  const pane = $("canvas-pane"), toggle = $("btn-canvas");
  if (!pane || !toggle) return null;
  const st = { session: "", list: [], made: [], opened: [], cur: "", sig: "" };
  const bytes = new Map(); // session/file id -> the file, kept while the page is open (an id never changes its bytes)
  async function load(f) {
    if (f.dataUrl) return Uint8Array.from(atob(f.dataUrl.slice(f.dataUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0)).buffer; // just sent, not stored yet (the page policy allows no fetch of data:)
    const key = `${f.sid || st.session}/${f.id}`;
    if (!bytes.has(key)) {
      const res = await api(`/sessions/${encodeURIComponent(f.sid || st.session)}/photos/${encodeURIComponent(f.id)}`);
      if (!res.ok) throw new Error(res.status === 404 ? "it is no longer stored in this chat" : `HTTP ${res.status}`);
      if (bytes.size > 20) bytes.clear();
      bytes.set(key, await res.arrayBuffer());
    }
    return bytes.get(key).slice(0); // pdf.js takes its copy away to its worker
  }
  const bar = h("div", "cv-bar");
  // Which document: its title opens the list of everything in this chat, and the arrows step through it. The list stands beside the
  // document when the panel is wide, and drops over it when it is narrow (Jan 1 2027: one small dropdown hid the other documents).
  const picks = h("div", "cv-picks");
  const pickBtn = h("button", "cv-select"); pickBtn.type = "button"; pickBtn.setAttribute("aria-controls", "cv-list");
  const pickTitle = h("span", "cv-title", "");
  pickBtn.append(pickTitle);
  const nav = h("nav", "cv-list"); nav.id = "cv-list"; nav.setAttribute("aria-label", "Documents in this chat");
  let listOn = null; // null: open when there is room
  const roomy = () => pane.clientWidth >= 720;
  const showList = () => { const on = st.list.length > 1 && (listOn ?? roomy()); nav.hidden = !on; pickBtn.setAttribute("aria-expanded", String(on)); };
  const go = (id, focus = false) => { if (!id) return; st.cur = id; if (!roomy()) listOn = null; paint(); if (focus) nav.querySelector('[aria-current="true"]')?.focus(); };
  const step = (by) => { const l = newest(), at = l.indexOf(current()); go(l[at + by]?.id); };
  pickBtn.addEventListener("click", () => { listOn = nav.hidden; showList(); if (!nav.hidden) nav.querySelector('[aria-current="true"]')?.focus(); });
  nav.addEventListener("keydown", (e) => {
    const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (by) { e.preventDefault(); const l = newest(); go(l[l.indexOf(current()) + by]?.id, !nav.hidden && roomy()); }
    else if (e.key === "Escape" && !roomy()) { e.preventDefault(); e.stopPropagation(); listOn = null; showList(); pickBtn.focus(); }
  });
  const acts = h("div", "cv-acts");
  // Text for the two that act on your MIND and the web; icons (with their names on hover) for the everyday three.
  const iconBtn = (label, ico) => {
    const b = h("button", "cv-ibtn"); b.type = "button"; b.title = label; b.setAttribute("aria-label", label);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("class", "ic"); svg.setAttribute("aria-hidden", "true");
    const u = document.createElementNS("http://www.w3.org/2000/svg", "use"); u.setAttribute("href", `#${ico}`); svg.append(u); b.append(svg);
    return b;
  };
  const back = iconBtn("Previous document", "i-chev"), fwd = iconBtn("Next document", "i-chev"); back.classList.add("cv-back");
  const count = h("span", "cv-count", "");
  const steps = h("div", "cv-steps"); steps.append(back, count, fwd);
  back.addEventListener("click", () => step(-1)); fwd.addEventListener("click", () => step(1));
  picks.append(pickBtn, steps);
  const full = iconBtn("Open full page", "i-external");
  const save = iconBtn("Download", "i-download");
  const copy = iconBtn("Copy source", "i-copy");
  // Into the user's own MIND (a page becomes a MIND document, an app a MIND repo), and Publish: a link anyone with it can open, made only here, after a confirm.
  const keep = h("button", "cv-tbtn cv-keep", "Save to MIND"); keep.type = "button";
  const pub = h("button", "cv-tbtn", "Publish"); pub.type = "button"; pub.title = "Make a link to this page that anyone with it can open";
  const sep = h("i", "cv-sep");
  acts.append(keep, pub, sep, full, save, copy);
  const out = h("p", "cv-out"); out.hidden = true;
  const meta = h("p", "cv-meta", "");
  bar.append(picks, meta, acts);
  const stage = h("div", "cv-stage");
  const main = h("div", "cv-main"); main.append(nav, stage);
  pane.append(bar, out, main);
  if (typeof ResizeObserver === "function") { let was = null; new ResizeObserver(() => { if (pane.hidden || roomy() === was) return; was = roomy(); showList(); }).observe(pane); }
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

  toggle.addEventListener("click", () => { pane.hidden = !pane.hidden; if (pane.hidden) { wide(false); gen++; if (stop) { stop(); stop = null; } } toggle.setAttribute("aria-expanded", String(!pane.hidden)); if (!pane.hidden) paint(); });
  const newest = () => [...st.list].reverse(); // the last thing opened first
  const spots = new Map(); // where each document was left, so coming back to it lands on the same page
  const scroller = () => stage.querySelector(".fv-scroll, .cv-doc, .fv-image");
  const spotKey = (c) => `${st.session}/${c.id}:${c.version}`;
  let drawn = "";
  const keepSpot = () => { const el = drawn && scroller(); if (el) { if (spots.size > 200) spots.clear(); spots.set(drawn, el.scrollTop); } drawn = ""; };
  const backToSpot = (c) => { drawn = spotKey(c); const el = scroller(), y = spots.get(drawn); if (el && y) el.scrollTop = y; };
  const current = () => st.list.find((c) => c.id === st.cur) || st.list[st.list.length - 1];

  async function frameUrl(c) {
    if (c.kind === "file") {
      const content = new TextDecoder().decode(await load(c.file));
      c = { kind: c.file.mime === "image/svg+xml" ? "svg" : "html", content, title: c.title };
    }
    const r = await json("/canvas/ticket", { method: "POST", body: JSON.stringify(c.kind === "app" ? { kind: "app", files: c.files, entry: c.entry, title: c.title } : { kind: c.kind, content: c.content, title: c.title }) });
    return r.url;
  }
  let gen = 0, stop = null;
  async function paintStage() {
    const c = current();
    const my = ++gen;
    keepSpot();
    if (stop) { stop(); stop = null; }
    stage.replaceChildren();
    if (!c) { stage.append(h("p", "cv-empty", "Nothing on the canvas yet. Ask Daebot to build or show you something: a page, a chart, a one-pager.")); meta.textContent = ""; return; }
    const isFile = c.kind === "file";
    for (const b of [keep, pub, sep, copy]) b.hidden = isFile; // a file is downloaded as it is
    meta.textContent = kindWords(c);
    say([]);
    if (isFile && fileView(c.file.mime) !== "frame") {
      stage.append(h("p", "cv-empty", "Opening the file…"));
      try {
        const data = await load(c.file);
        if (my !== gen) return;
        const end = await drawFile({ stage, file: { ...c.file, title: c.title }, data, h, renderMarkdown, alive: () => my === gen });
        if (my === gen) { stop = end; backToSpot(c); } else end();
      } catch (e) { if (my === gen) stage.replaceChildren(h("p", "cv-empty", `${c.title} could not be opened: ${(e && e.message) || "error"}.`)); }
      return;
    }
    if (c.kind === "markdown") { const doc = h("article", "cv-doc md"); doc.append(renderMarkdown(c.content)); stage.append(doc); backToSpot(c); return; }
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
    const l = newest(), at = l.indexOf(cur), many = l.length > 1;
    pickTitle.textContent = cur ? cur.title : "";
    pickBtn.title = cur ? (many ? `${cur.title} (show all ${l.length})` : cur.title) : "";
    pickBtn.disabled = !many; picks.classList.toggle("is-multi", many);
    steps.hidden = !many; count.textContent = `${at + 1} of ${l.length}`;
    back.disabled = at <= 0; fwd.disabled = at >= l.length - 1;
    nav.replaceChildren(...l.map((c) => {
      const b = h("button", "cv-item"); b.type = "button"; b.title = c.title;
      b.append(h("span", "cv-item-t", c.title), h("span", "cv-item-k", kindWords(c)));
      if (c === cur) b.setAttribute("aria-current", "true");
      b.addEventListener("click", () => go(c.id));
      return b;
    }));
    showList();
    nav.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
    picks.hidden = !cur;
    void paintStage();
  }
  // Full page, over the whole app. Not a new tab: the desktop app opens no second window for its own pages, so that button did nothing there.
  const wide = (on) => { pane.classList.toggle("cv-full", on); full.title = on ? "Close full page" : "Open full page"; full.setAttribute("aria-label", full.title); full.classList.toggle("is-done", on); };
  full.addEventListener("click", () => wide(!pane.classList.contains("cv-full")));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && pane.classList.contains("cv-full")) { e.preventDefault(); e.stopImmediatePropagation(); wide(false); } }, true);
  save.addEventListener("click", async () => {
    const c = current(); if (!c) return;
    let data = null;
    if (c.kind === "file") try { data = await load(c.file); } catch (e) { say([document.createTextNode(`Not downloaded: ${(e && e.message) || "error"}`)], true); return; }
    const f = data ? { name: c.file.name, type: c.file.mime } : canvasFile(c);
    const url = URL.createObjectURL(new Blob([data ?? canvasSource(c)], { type: f.type }));
    const a = document.createElement("a"); a.href = url; a.download = f.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  copy.addEventListener("click", async () => { const c = current(); if (!c) return; try { await writeClipboard(canvasSource(c)); copy.classList.add("is-done"); copy.title = "Copied"; setTimeout(() => { copy.classList.remove("is-done"); copy.title = "Copy source"; }, 1400); } catch { say([document.createTextNode("Could not copy the source.")], true); } });

  const merge = () => { st.list = [...st.made.filter((c) => !st.opened.some((o) => o.id === c.id)), ...st.opened]; toggle.hidden = st.list.length === 0; };
  return {
    /** Opens an attachment of the open chat (a PDF the user sent): { id, name, mime, pages } or, just sent, { dataUrl }. */
    openFile(sid, p) {
      const mime = p.mime || (p.kind === "document" ? "application/pdf" : (/^data:([^;,]+)/.exec(p.dataUrl || "") || [])[1]) || "application/octet-stream";
      const id = slug(`attached-${p.id || p.name}`);
      st.opened = [...st.opened.filter((c) => c.id !== id), { id, title: p.name || "File", kind: "file", file: { id: p.id, sid, name: p.name || "file", mime, pages: p.pages, dataUrl: p.id ? undefined : p.dataUrl }, content: "", version: 1 }];
      merge(); st.cur = id;
      if (pane.hidden) toggle.click(); else paint();
    },
    /** Shows one canvas (by its id or title) in the Workspace. */
    open(idOrTitle) {
      const key = slug(idOrTitle || "");
      const c = st.list.find((x) => x.id === key) || st.list.find((x) => x.title === idOrTitle);
      if (c) st.cur = c.id;
      if (pane.hidden) toggle.click(); else paint();
    },
    /** The open chat's transcript changed: re-read its canvases. open=true brings the canvas up (a canvas_show just arrived live). */
    sync(sessionId, items, open = false) {
      const list = canvasesFrom(items);
      const sig = `${sessionId}|${list.map((c) => `${c.id}:${c.version}:${c.file ? c.file.id : ""}`).join(",")}`;
      const changedSession = sessionId !== st.session;
      if (changedSession) { st.cur = ""; st.opened = []; }
      st.session = sessionId; st.made = list;
      merge();
      if (!st.list.length && !pane.hidden) toggle.click();
      if (sig === st.sig && !open) return;
      st.sig = sig;
      if (open && list.length) { st.cur = list[list.length - 1].id; if (pane.hidden) toggle.click(); else paint(); return; }
      if (!pane.hidden) paint();
    },
  };
}
