// The Workspace's MIND tabs: Maps, Docs and Code. They show and edit the signed-in user's OWN MIND apps (mind maps, MIND documents, MIND
// Repos) through the gateway's /ws/mind/* routes (gateway/mind-work.ts), which use this user's own MIND key. What Daebot builds with
// mind_maps, mind_docs and mind_repos shows up here; a chat tool call to one of those refreshes the open tab.
// Nothing here makes anything public except the Docs tab's Publish button, which asks first.
// Built with createElement and textContent only (a document's HTML is shown in the canvas's sandboxed frame, never in this page).

const SVGNS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); return e; };
const NODE_W = 180, NODE_H = 54;
export const MAP_COLORS = ["slate", "blue", "teal", "green", "amber", "purple"];

/** A short "3 min ago" for a list row. */
export function ago(iso, now = Date.now()) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** The files of a repo as a sorted list with their folder depth, for the tree. */
export function treeRows(files) {
  return [...(Array.isArray(files) ? files : [])].sort((a, b) => String(a.path).localeCompare(String(b.path))).map((f) => {
    const parts = String(f.path).split("/");
    return { ...f, name: parts[parts.length - 1], dir: parts.slice(0, -1).join("/"), depth: parts.length - 1 };
  });
}

/** One unified diff as typed lines (add / del / hunk / meta / ctx), for colouring. */
export function diffLines(text) {
  return String(text || "").split("\n").filter((l, i, a) => !(i === a.length - 1 && l === "")).map((l) => ({
    kind: l.startsWith("+++") || l.startsWith("---") ? "meta" : l.startsWith("@@") ? "hunk" : l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : "ctx",
    text: l,
  }));
}

/** The id the next new map node gets: n<k>, one past the highest number used. */
export function nextNodeId(nodes) {
  let max = 0;
  for (const n of nodes || []) { const m = /^n(\d+)$/.exec(String(n.id)); if (m) max = Math.max(max, Number(m[1])); }
  return `n${max + 1}`;
}

export function initMindWork({ $, h, json, renderMarkdown }) {
  const tabs = {
    maps: { pane: $("maps-pane"), toggle: $("btn-maps") },
    docs: { pane: $("docs-pane"), toggle: $("btn-docs") },
    code: { pane: $("code-pane"), toggle: $("btn-code") },
    apps: { pane: $("mindapps-pane"), toggle: $("btn-mindapps") },
  };
  if (!tabs.maps.pane || !tabs.maps.toggle) return null;
  const err = (e) => (e && e.message) || "Something went wrong";
  const btn = (label, cls = "btn-quiet mw-btn") => { const b = h("button", cls, label); b.type = "button"; return b; };
  const status = (el, text, warn = false) => { el.textContent = text || ""; el.classList.toggle("warn", !!warn); el.hidden = !text; };
  const loaders = {};
  for (const [key, t] of Object.entries(tabs)) {
    if (!t.pane || !t.toggle) continue;
    t.toggle.hidden = false; // the tab shows; MIND answers (or says to sign in) when it opens
    t.toggle.addEventListener("click", () => { t.pane.hidden = !t.pane.hidden; t.toggle.setAttribute("aria-expanded", String(!t.pane.hidden)); if (!t.pane.hidden) void loaders[key]?.(); });
  }

  // ------------------------------------------------------------------ Maps
  const M = { list: [], cur: null, data: null, dirty: false, sel: "", linking: false, view: { x: 0, y: 0, k: 1 } };
  {
    const pane = tabs.maps.pane;
    const pick = h("select", "mw-select"); pick.setAttribute("aria-label", "Your mind maps");
    const add = btn("Add idea"), link = btn("Connect"), del = btn("Delete"), fit = btn("Fit"), save = btn("Save", "btn-primary mw-btn"), fresh = btn("New map"), open = h("a", "mw-link", "Open in MIND");
    open.target = "_blank"; open.rel = "noopener";
    const bar = h("div", "mw-bar"); bar.append(pick, fresh, open);
    const tools = h("div", "mw-tools"); tools.append(add, link, del, fit, save);
    const note = h("p", "mw-note"); note.hidden = true;
    const stage = h("div", "mw-map"); stage.tabIndex = 0; stage.setAttribute("aria-label", "Mind map. Drag ideas to move them; double-click one to rename it.");
    const sv = svg("svg", { class: "mw-svg" }); const g = svg("g"); sv.append(g); stage.append(sv);
    pane.append(bar, tools, note, stage);

    const byId = () => new Map((M.data?.nodes || []).map((n) => [n.id, n]));
    const apply = () => g.setAttribute("transform", `translate(${M.view.x} ${M.view.y}) scale(${M.view.k})`);
    const setDirty = (d) => { M.dirty = d; save.disabled = !d; save.textContent = d ? "Save" : "Saved"; };
    function draw() {
      g.replaceChildren();
      if (!M.data) return;
      const nodes = byId();
      for (const e of M.data.edges) {
        const a = nodes.get(e.from), b = nodes.get(e.to); if (!a || !b) continue;
        const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2, mx = (x1 + x2) / 2;
        g.append(svg("path", { class: "mw-edge", d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}` }));
      }
      for (const n of M.data.nodes) {
        const ng = svg("g", { class: `mw-node c-${MAP_COLORS.includes(n.color) ? n.color : "slate"}${n.id === M.sel ? " sel" : ""}`, transform: `translate(${n.x} ${n.y})`, "data-id": n.id, tabindex: 0, role: "button" });
        ng.setAttribute("aria-label", n.title);
        ng.append(svg("rect", { width: NODE_W, height: NODE_H, rx: n.shape === "rect" ? 6 : n.shape === "pill" ? NODE_H / 2 : 14 }));
        const t = svg("text", { x: NODE_W / 2, y: NODE_H / 2 + 5, "text-anchor": "middle" }); t.textContent = n.title.length > 24 ? `${n.title.slice(0, 23)}…` : n.title;
        const tip = svg("title"); tip.textContent = n.desc ? `${n.title}\n${n.desc}` : n.title;
        ng.append(t, tip);
        g.append(ng);
      }
      apply();
      del.disabled = !M.sel; link.disabled = !M.sel; link.setAttribute("aria-pressed", String(M.linking));
    }
    function fitView() {
      if (!M.data || !M.data.nodes.length) { M.view = { x: 20, y: 20, k: 1 }; apply(); return; }
      const xs = M.data.nodes.map((n) => n.x), ys = M.data.nodes.map((n) => n.y);
      const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs) + NODE_W, maxY = Math.max(...ys) + NODE_H;
      const r = stage.getBoundingClientRect(), W = Math.max(200, r.width), H = Math.max(200, r.height);
      const k = Math.min(1, Math.max(0.2, Math.min((W - 40) / (maxX - minX || 1), (H - 40) / (maxY - minY || 1))));
      M.view = { k, x: (W - (maxX - minX) * k) / 2 - minX * k, y: (H - (maxY - minY) * k) / 2 - minY * k };
      apply();
    }
    async function loadList(keep) {
      status(note, "Loading your maps…");
      try {
        const r = await json("/ws/mind/maps");
        M.list = r.maps || [];
        pick.replaceChildren(...M.list.map((m) => { const o = h("option", "", `${m.name} · ${m.nodes} ideas`); o.value = m.id; return o; }));
        pick.hidden = !M.list.length; stage.hidden = !M.list.length;
        if (!M.list.length) { status(note, "No mind maps yet. Make one here, or ask Daebot to map something out for you."); M.data = null; M.cur = null; draw(); tools.hidden = true; open.hidden = true; return; }
        tools.hidden = false; status(note, "");
        await openMap(keep && M.list.some((m) => m.id === keep) ? keep : M.list[0].id);
      } catch (e) { status(note, err(e), true); }
    }
    async function openMap(id) {
      if (M.dirty && M.cur && M.cur !== id && !confirm("This map has changes that are not saved. Leave it?")) { pick.value = M.cur; return; }
      try {
        const r = await json(`/ws/mind/maps/${encodeURIComponent(id)}`);
        M.cur = id; M.data = { ...r.map.data, nodes: r.map.data.nodes || [], edges: r.map.data.edges || [] }; M.sel = ""; M.linking = false;
        pick.value = id; open.href = r.map.url; open.hidden = false; setDirty(false); draw(); fitView();
      } catch (e) { status(note, err(e), true); }
    }
    loaders.maps = () => loadList(M.cur);
    pick.addEventListener("change", () => void openMap(pick.value));
    fresh.addEventListener("click", async () => {
      const name = prompt("Name the new map", "New map"); if (!name || !name.trim()) return;
      try { const r = await json("/ws/mind/maps", { method: "POST", body: JSON.stringify({ name: name.trim() }) }); await loadList(r.map.id); } catch (e) { status(note, err(e), true); }
    });
    add.addEventListener("click", () => {
      if (!M.data) return;
      const title = prompt("The new idea", ""); if (!title || !title.trim()) return;
      const parent = byId().get(M.sel);
      const id = nextNodeId(M.data.nodes);
      const kids = parent ? M.data.edges.filter((e) => e.from === parent.id).length : 0;
      const n = parent ? { id, title: title.trim().slice(0, 120), x: parent.x + 300, y: parent.y + kids * 100, shape: "rounded", color: "slate" } : { id, title: title.trim().slice(0, 120), x: 0, y: (Math.max(0, ...M.data.nodes.map((x) => x.y)) || 0) + 120, shape: "rounded", color: "slate" };
      M.data.nodes.push(n);
      if (parent) M.data.edges.push({ id: `e${Date.now().toString(36)}`, from: parent.id, to: id });
      M.sel = id; setDirty(true); draw();
    });
    link.addEventListener("click", () => { if (!M.sel) return; M.linking = !M.linking; status(note, M.linking ? "Now tap the idea to connect it to." : ""); draw(); });
    del.addEventListener("click", () => {
      if (!M.data || !M.sel) return;
      M.data.nodes = M.data.nodes.filter((n) => n.id !== M.sel);
      M.data.edges = M.data.edges.filter((e) => e.from !== M.sel && e.to !== M.sel);
      M.sel = ""; setDirty(true); draw();
    });
    fit.addEventListener("click", fitView);
    save.addEventListener("click", async () => {
      if (!M.cur || !M.dirty) return;
      save.disabled = true; save.textContent = "Saving…";
      try { await json(`/ws/mind/maps/${encodeURIComponent(M.cur)}`, { method: "PUT", body: JSON.stringify({ data: M.data }) }); setDirty(false); status(note, ""); }
      catch (e) { setDirty(true); status(note, err(e), true); }
    });
    // Drag a node to move it; drag the background to pan; the wheel zooms; double-click renames.
    let drag = null;
    const pt = (ev) => { const r = sv.getBoundingClientRect(); return { x: (ev.clientX - r.left - M.view.x) / M.view.k, y: (ev.clientY - r.top - M.view.y) / M.view.k }; };
    sv.addEventListener("pointerdown", (ev) => {
      const ng = ev.target.closest?.(".mw-node");
      if (ng) {
        const id = ng.getAttribute("data-id");
        if (M.linking && M.sel && id !== M.sel) {
          if (!M.data.edges.some((e) => e.from === M.sel && e.to === id)) { M.data.edges.push({ id: `e${Date.now().toString(36)}`, from: M.sel, to: id }); setDirty(true); }
          M.linking = false; status(note, ""); M.sel = id; draw(); return;
        }
        const n = byId().get(id); const p = pt(ev);
        M.sel = id; drag = { kind: "node", n, dx: p.x - n.x, dy: p.y - n.y, moved: false }; draw();
      } else { M.sel = ""; draw(); drag = { kind: "pan", sx: ev.clientX, sy: ev.clientY, x: M.view.x, y: M.view.y }; }
      sv.setPointerCapture(ev.pointerId);
    });
    sv.addEventListener("pointermove", (ev) => {
      if (!drag) return;
      if (drag.kind === "node") { const p = pt(ev); drag.n.x = Math.round(p.x - drag.dx); drag.n.y = Math.round(p.y - drag.dy); drag.moved = true; draw(); }
      else { M.view.x = drag.x + ev.clientX - drag.sx; M.view.y = drag.y + ev.clientY - drag.sy; apply(); }
    });
    sv.addEventListener("pointerup", () => { if (drag?.kind === "node" && drag.moved) setDirty(true); drag = null; });
    sv.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      const r = sv.getBoundingClientRect(), cx = ev.clientX - r.left, cy = ev.clientY - r.top;
      const k = Math.min(2.5, Math.max(0.15, M.view.k * (ev.deltaY < 0 ? 1.1 : 1 / 1.1)));
      M.view.x = cx - ((cx - M.view.x) * k) / M.view.k; M.view.y = cy - ((cy - M.view.y) * k) / M.view.k; M.view.k = k; apply();
    }, { passive: false });
    sv.addEventListener("dblclick", (ev) => {
      const ng = ev.target.closest?.(".mw-node"); if (!ng) return;
      const n = byId().get(ng.getAttribute("data-id")); if (!n) return;
      const t = prompt("Rename this idea", n.title); if (t === null || !t.trim()) return;
      n.title = t.trim().slice(0, 120); setDirty(true); draw();
    });
    stage.addEventListener("keydown", (ev) => {
      if ((ev.key === "Delete" || ev.key === "Backspace") && M.sel && document.activeElement?.tagName !== "INPUT") { ev.preventDefault(); del.click(); }
      if (ev.key === "Enter" && M.sel) { ev.preventDefault(); add.click(); }
    });
  }

  // ------------------------------------------------------------------ Docs
  const D = { cur: null, editing: false, q: "" };
  {
    const pane = tabs.docs.pane;
    const search = h("input", "mw-input"); search.type = "search"; search.placeholder = "Search your MIND documents"; search.setAttribute("aria-label", "Search your MIND documents");
    const fresh = btn("New doc");
    const bar = h("div", "mw-bar"); bar.append(search, fresh);
    const note = h("p", "mw-note"); note.hidden = true;
    const split = h("div", "mw-split");
    const list = h("ul", "mw-list"); list.setAttribute("aria-label", "Documents");
    const view = h("section", "mw-view");
    split.append(list, view);
    pane.append(bar, note, split);

    async function loadList() {
      status(note, "Loading…");
      try {
        const r = await json(`/ws/mind/docs${D.q ? `?q=${encodeURIComponent(D.q)}` : ""}`);
        list.replaceChildren();
        for (const d of r.docs || []) {
          const li = h("li"); const b = h("button", "mw-row"); b.type = "button";
          b.append(h("span", "mw-row-t", d.title), h("span", "mw-row-s", [ago(d.createdAt), d.status && d.status !== "PROCESSED" ? d.status.toLowerCase() : ""].filter(Boolean).join(" · ")));
          b.dataset.id = d.id; b.setAttribute("aria-current", String(d.id === D.cur?.id));
          b.addEventListener("click", () => void openDoc(d.id));
          li.append(b); list.append(li);
        }
        status(note, (r.docs || []).length ? "" : D.q ? `Nothing matches "${D.q}".` : "No documents yet. Ask Daebot to write one, or make one here.");
        if (!D.cur && r.docs?.length && !matchMedia("(max-width: 700px)").matches) void openDoc(r.docs[0].id);
      } catch (e) { status(note, err(e), true); }
    }
    function isHtml(d) { return /\.html?$/i.test(d.title) || /^\s*(<!doctype html|<html)/i.test(d.content.slice(0, 200)); }
    function paintDoc() {
      const d = D.cur; view.replaceChildren();
      if (!d) return;
      split.classList.add("has-doc");
      const head = h("div", "mw-vhead");
      const back = btn("Back", "btn-quiet mw-btn mw-back"); back.addEventListener("click", () => { D.cur = null; split.classList.remove("has-doc"); view.replaceChildren(); });
      const title = h("h3", "mw-vtitle", d.title);
      const edit = btn(D.editing ? "Cancel" : "Edit");
      const pub = btn("Publish…");
      pub.title = "Make a link to this document that anyone with it can open";
      const open = h("a", "mw-link", "Open in MIND"); open.href = d.url; open.target = "_blank"; open.rel = "noopener";
      head.append(back, title, edit, pub, open);
      view.append(head);
      const linkOut = h("p", "mw-note"); linkOut.hidden = true; view.append(linkOut);
      edit.addEventListener("click", () => { D.editing = !D.editing; paintDoc(); });
      pub.addEventListener("click", async () => {
        if (!confirm(`Publish "${d.title}"? Anyone with the link will be able to read it. You can turn the link off in MIND (Shared links).`)) return;
        pub.disabled = true;
        try {
          const r = await json(`/ws/mind/docs/${encodeURIComponent(d.id)}/publish`, { method: "POST", body: "{}" });
          linkOut.replaceChildren(h("span", "", "Published. Link: "), Object.assign(h("a", "mw-link", r.url), { href: r.url, target: "_blank", rel: "noopener" }));
          const cp = btn("Copy"); cp.addEventListener("click", async () => { try { await navigator.clipboard.writeText(r.url); cp.textContent = "Copied"; } catch { cp.textContent = "Copy failed"; } });
          linkOut.append(" ", cp); linkOut.hidden = false;
        } catch (e) { status(linkOut, err(e), true); } finally { pub.disabled = false; }
      });
      if (D.editing) {
        const ta = h("textarea", "mw-editor"); ta.value = d.content; ta.setAttribute("aria-label", `Text of ${d.title}`);
        const save = btn("Save", "btn-primary mw-btn");
        const row = h("div", "mw-tools"); row.append(save);
        save.addEventListener("click", async () => {
          save.disabled = true; save.textContent = "Saving…";
          try {
            const r = await json(`/ws/mind/docs/${encodeURIComponent(d.id)}`, { method: "PATCH", body: JSON.stringify({ content: ta.value }) });
            D.editing = false; await openDoc(r.doc.id); void loadList();
            if (r.doc.kept) status(note, "Saved as a new version beside the old one (this MIND cannot replace text yet).");
          } catch (e) { save.disabled = false; save.textContent = "Save"; status(note, err(e), true); }
        });
        view.append(ta, row);
        return;
      }
      if (isHtml(d)) {
        const frameBox = h("div", "mw-frame-box"); view.append(frameBox);
        json("/canvas/ticket", { method: "POST", body: JSON.stringify({ kind: "html", content: d.content, title: d.title }) }).then((r) => {
          const f = document.createElement("iframe"); f.className = "cv-frame"; f.title = d.title; f.src = r.url;
          f.setAttribute("sandbox", "allow-scripts allow-popups allow-modals allow-popups-to-escape-sandbox"); f.setAttribute("referrerpolicy", "no-referrer");
          frameBox.replaceChildren(f);
        }).catch((e) => frameBox.replaceChildren(h("p", "mw-note warn", err(e))));
        return;
      }
      const art = h("article", "mw-doc md"); art.append(renderMarkdown(d.content || "")); view.append(art);
    }
    async function openDoc(id) {
      try { const r = await json(`/ws/mind/docs/${encodeURIComponent(id)}`); D.cur = r.doc; D.editing = false; paintDoc(); for (const b of list.querySelectorAll(".mw-row")) b.setAttribute("aria-current", String(b.dataset.id === D.cur.id)); }
      catch (e) { status(note, err(e), true); }
    }
    let t = 0;
    search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { D.q = search.value.trim(); void loadList(); }, 300); });
    fresh.addEventListener("click", async () => {
      const title = prompt("Title of the new document", ""); if (!title || !title.trim()) return;
      try { const r = await json("/ws/mind/docs", { method: "POST", body: JSON.stringify({ title: title.trim(), content: `# ${title.trim()}\n\n` }) }); await loadList(); await openDoc(r.doc.id); D.editing = true; paintDoc(); }
      catch (e) { status(note, err(e), true); }
    });
    loaders.docs = () => loadList();
  }

  // ------------------------------------------------------------------ Code (MIND Repos)
  const C = { repos: [], cur: "", tree: null, file: null, dirty: false };
  {
    const pane = tabs.code.pane;
    const pick = h("select", "mw-select"); pick.setAttribute("aria-label", "Your MIND repos");
    const fresh = btn("New repo"), changes = btn("Changes"), pull = btn("Pull"), push = btn("Commit & push", "btn-primary mw-btn");
    const bar = h("div", "mw-bar"); bar.append(pick, fresh);
    const tools = h("div", "mw-tools"); tools.append(changes, pull, push);
    const info = h("p", "mw-sub"); info.hidden = true;
    const note = h("p", "mw-note"); note.hidden = true;
    const split = h("div", "mw-split");
    const list = h("ul", "mw-list mw-tree"); list.setAttribute("aria-label", "Files");
    const view = h("section", "mw-view");
    split.append(list, view);
    pane.append(bar, tools, info, note, split);

    async function loadRepos(keep) {
      status(note, "Loading your repos…");
      try {
        const r = await json("/ws/mind/repos");
        C.repos = r.repos || [];
        pick.replaceChildren(...C.repos.map((x) => { const o = h("option", "", x.repo ? `${x.name} · ${x.repo.owner}/${x.repo.name}` : x.name); o.value = x.id; return o; }));
        pick.hidden = !C.repos.length; split.hidden = !C.repos.length;
        if (!C.repos.length) { tools.hidden = true; info.hidden = true; list.replaceChildren(); view.replaceChildren(); status(note, "No MIND repos yet. Ask Daebot to build something and keep it in a MIND repo, or make an empty one here."); return; }
        tools.hidden = false; status(note, "");
        await openRepo(keep && C.repos.some((x) => x.id === keep) ? keep : C.repos[0].id);
      } catch (e) { status(note, err(e), true); }
    }
    async function openRepo(id) {
      if (C.dirty && !confirm("This file has changes that are not saved. Leave it?")) { pick.value = C.cur; return; }
      C.cur = id; pick.value = id; C.file = null; C.dirty = false; view.replaceChildren(); split.classList.remove("has-doc");
      try {
        const t = await json(`/ws/mind/repos/${encodeURIComponent(id)}/tree`);
        C.tree = t;
        info.textContent = `${t.files.length} file${t.files.length === 1 ? "" : "s"} · ${t.changed} changed · ${t.linked && t.repo ? `GitHub ${t.repo.owner}/${t.repo.name}${t.repo.branch ? ` (${t.repo.branch})` : ""}` : "not linked to GitHub"}`;
        info.hidden = false;
        push.hidden = !t.linked; pull.hidden = !t.linked; push.disabled = !t.changed;
        list.replaceChildren();
        let lastDir = "";
        for (const f of treeRows(t.files)) {
          if (f.dir && f.dir !== lastDir) { const dl = h("li", "mw-dir", `${f.dir}/`); dl.style.paddingLeft = `${10 + (f.depth - 1) * 14}px`; list.append(dl); }
          lastDir = f.dir;
          const li = h("li"); const b = h("button", "mw-row mw-file"); b.type = "button"; b.style.paddingLeft = `${10 + f.depth * 14}px`;
          b.append(h("span", "mw-row-t", f.name));
          if (f.changed) b.append(h("span", `mw-badge ${f.new ? "add" : "mod"}`, f.new ? "new" : "changed"));
          if (f.dir) b.title = f.path;
          b.addEventListener("click", () => void openFile(f.path));
          li.append(b); list.append(li);
        }
        if (!t.linked) paintLink();
      } catch (e) { status(note, err(e), true); }
    }
    function paintLink() {
      const box = h("form", "mw-linkform");
      box.append(h("p", "mw-sub", "Link this repo to an existing GitHub repo (GitHub must be connected in MIND) to pull and push."));
      const owner = h("input", "mw-input"); owner.placeholder = "owner"; owner.setAttribute("aria-label", "GitHub owner");
      const name = h("input", "mw-input"); name.placeholder = "repo"; name.setAttribute("aria-label", "GitHub repo name");
      const go = btn("Link"); go.type = "submit";
      const row = h("div", "mw-tools"); row.append(owner, name, go); box.append(row);
      box.addEventListener("submit", async (ev) => {
        ev.preventDefault(); if (!owner.value.trim() || !name.value.trim()) return;
        go.disabled = true;
        try { await json(`/ws/mind/repos/${encodeURIComponent(C.cur)}/link`, { method: "POST", body: JSON.stringify({ owner: owner.value.trim(), name: name.value.trim() }) }); await openRepo(C.cur); }
        catch (e) { go.disabled = false; status(note, err(e), true); }
      });
      view.replaceChildren(box);
    }
    async function openFile(path) {
      if (C.dirty && !confirm("This file has changes that are not saved. Leave it?")) return;
      try {
        const f = await json(`/ws/mind/repos/${encodeURIComponent(C.cur)}/file?path=${encodeURIComponent(path)}`);
        C.file = f; C.dirty = false; split.classList.add("has-doc");
        const head = h("div", "mw-vhead");
        const back = btn("Back", "btn-quiet mw-btn mw-back"); back.addEventListener("click", () => { split.classList.remove("has-doc"); view.replaceChildren(); C.file = null; });
        const save = btn("Save", "btn-primary mw-btn"); save.disabled = true;
        head.append(back, h("h3", "mw-vtitle mono", f.path), save);
        const ta = h("textarea", "mw-editor mono"); ta.value = f.content; ta.spellcheck = false; ta.setAttribute("aria-label", `Contents of ${f.path}`);
        ta.addEventListener("input", () => { C.dirty = true; save.disabled = false; });
        ta.addEventListener("keydown", (ev) => { if (ev.key === "Tab") { ev.preventDefault(); const s = ta.selectionStart; ta.setRangeText("  ", s, ta.selectionEnd, "end"); C.dirty = true; save.disabled = false; } if ((ev.metaKey || ev.ctrlKey) && ev.key === "s") { ev.preventDefault(); save.click(); } });
        save.addEventListener("click", async () => {
          save.disabled = true; save.textContent = "Saving…";
          try { await json(`/ws/mind/repos/${encodeURIComponent(C.cur)}/file`, { method: "PUT", body: JSON.stringify({ path: f.path, content: ta.value }) }); C.dirty = false; save.textContent = "Saved"; const keep = f.path; await openRepo(C.cur); await openFile(keep); }
          catch (e) { save.disabled = false; save.textContent = "Save"; status(note, err(e), true); }
        });
        view.replaceChildren(head, ta);
      } catch (e) { status(note, err(e), true); }
    }
    async function showChanges() {
      try {
        const d = await json(`/ws/mind/repos/${encodeURIComponent(C.cur)}/diff`);
        split.classList.add("has-doc");
        const head = h("div", "mw-vhead");
        const back = btn("Back", "btn-quiet mw-btn mw-back"); back.addEventListener("click", () => { split.classList.remove("has-doc"); view.replaceChildren(); });
        head.append(back, h("h3", "mw-vtitle", d.files.length ? `${d.files.length} changed file${d.files.length === 1 ? "" : "s"}` : "No changes"));
        const out = h("div", "mw-diff");
        for (const f of d.files) {
          out.append(h("p", "mw-diff-f", `${f.path} · ${f.status}`));
          const pre = h("pre", "mw-diff-b");
          for (const l of diffLines(f.diff)) pre.append(h("span", `dl-${l.kind}`, `${l.text}\n`));
          out.append(pre);
        }
        view.replaceChildren(head, out);
      } catch (e) { status(note, err(e), true); }
    }
    pick.addEventListener("change", () => void openRepo(pick.value));
    fresh.addEventListener("click", async () => {
      const name = prompt("Name the new repo", ""); if (!name || !name.trim()) return;
      try { const r = await json("/ws/mind/repos", { method: "POST", body: JSON.stringify({ name: name.trim() }) }); await loadRepos(r.repo.id); }
      catch (e) { status(note, err(e), true); }
    });
    changes.addEventListener("click", () => void showChanges());
    pull.addEventListener("click", async () => {
      pull.disabled = true; status(note, "Pulling from GitHub…");
      try { const r = await json(`/ws/mind/repos/${encodeURIComponent(C.cur)}/pull`, { method: "POST", body: "{}" }); status(note, r.status === "completed" ? `Pulled: ${r.result?.files_pulled ?? 0} files in, ${r.result?.files_unchanged ?? 0} unchanged.` : `Pull ${r.status}${r.error ? `: ${r.error}` : ""}`, r.status === "failed"); await openRepo(C.cur); }
      catch (e) { status(note, err(e), true); } finally { pull.disabled = false; }
    });
    push.addEventListener("click", async () => {
      const msg = prompt("Commit message", "Update from Daebot"); if (!msg || !msg.trim()) return;
      push.disabled = true; status(note, "Pushing to GitHub…");
      try { const r = await json(`/ws/mind/repos/${encodeURIComponent(C.cur)}/push`, { method: "POST", body: JSON.stringify({ message: msg.trim() }) }); status(note, r.committed ? `Pushed ${r.files} file${r.files === 1 ? "" : "s"}${r.commitSha ? ` as ${String(r.commitSha).slice(0, 7)}` : ""}.` : `Nothing to push (${r.reason || "no changes"}).`); await openRepo(C.cur); }
      catch (e) { status(note, err(e), true); push.disabled = false; }
    });
    loaders.code = () => loadRepos(C.cur);
  }

  // ------------------------------------------------------------------ Apps (the other MIND apps: a light view, each opens in MIND)
  if (tabs.apps.pane) {
    const pane = tabs.apps.pane;
    const note = h("p", "mw-note"); note.hidden = true;
    const grid = h("ul", "mw-apps"); grid.setAttribute("aria-label", "Your MIND apps");
    pane.append(h("p", "mw-sub", "Your other MIND apps. Ask Daebot to work in any of them; open one to use it in MIND."), note, grid);
    loaders.apps = async () => {
      status(note, "Loading…");
      try {
        const d = new Date(); const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const r = await json(`/ws/mind/apps?today=${today}`);
        grid.replaceChildren();
        for (const a of r.apps || []) {
          const li = h("li", "mw-app");
          const top = h("div", "mw-app-top"); top.append(h("strong", "mw-app-n", a.name));
          const open = h("a", "mw-link", "Open"); open.href = a.url; open.target = "_blank"; open.rel = "noopener"; open.setAttribute("aria-label", `Open ${a.name} in MIND`);
          top.append(open); li.append(top, h("p", "mw-app-w", a.what));
          if (a.line) li.append(h("p", "mw-app-l", a.line));
          if (a.items?.length) { const ul = h("ul", "mw-app-items"); for (const it of a.items) ul.append(h("li", "", it.title)); li.append(ul); }
          grid.append(li);
        }
        status(note, "");
      } catch (e) { status(note, err(e), true); }
    };
  }

  return {
    /** Daebot just changed a map, a document or a repo (a mind_maps / mind_docs / mind_repos call finished): refresh that tab if it is open, or open it when asked. */
    noteTool(tool, open = false) {
      const key = tool === "mind_maps" ? "maps" : tool === "mind_docs" ? "docs" : tool === "mind_repos" ? "code" : "";
      const t = tabs[key]; if (!t || !t.pane) return;
      if (!t.pane.hidden) void loaders[key]?.();
      else if (open) t.toggle.click();
    },
  };
}
