// The Workspace's MIND tabs: Maps, Docs and Code. They show and edit the signed-in user's OWN MIND apps (mind maps, MIND documents, MIND
// Repos) through the gateway's /ws/mind/* routes (gateway/mind-work.ts), which use this user's own MIND key. What Daebot builds with
// mind_maps, mind_docs and mind_repos shows up here; a chat tool call to one of those refreshes the open tab.
// Nothing here makes anything public except the Docs tab's Publish button, which asks first.
// Built with createElement and textContent only (a document's HTML is shown in the canvas's sandboxed frame, never in this page).

import { writeClipboard } from "./msgmenu.js";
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

/** A Workspace deep link: #ws/doc/<id>, #ws/map/<id>, #ws/repo/<id>[/<file path>], #ws/sheet/<id>, #ws/form/<id>, #ws/life[/<id>].
 *  Returns {kind, id, path?} or null. Ids are MIND's (letters, digits, _ . : -); a repo file path must stay inside the repo. */
export function parseWsLink(hash) {
  const m = /^#ws\/(doc|map|repo|sheet|form|life)(?:\/([A-Za-z0-9_.:-]{1,100}))?(?:\/(.+))?$/.exec(String(hash || ""));
  if (!m) return null;
  const [, kind, id, rest] = m;
  if (!id && kind !== "life") return null;
  if (rest && kind !== "repo") return null;
  let path = "";
  if (rest) {
    try { path = decodeURIComponent(rest); } catch { return null; }
    const parts = path.split("/").filter((p) => p && p !== ".");
    if (!parts.length || parts.some((p) => p === ".." || p === ".git") || /[\\\u0000-\u001f]/.test(path) || path.length > 400) return null;
    path = parts.join("/");
  }
  return { kind, id: id || "", ...(path ? { path } : {}) };
}

/** A repo's sync state from its log (newest first, each commit `synced` when MIND has it): how many GitHub commits MIND does not
 *  have yet (behind) and the newest commit. changed = files edited in MIND and not pushed (ahead). */
export function syncState(log, changed = 0) {
  const commits = Array.isArray(log?.commits) ? log.commits : [];
  const firstSynced = commits.findIndex((c) => c.synced);
  const behind = commits.length ? (firstSynced === -1 ? commits.length : firstSynced) : 0;
  const last = commits[0];
  const words = [];
  if (changed) words.push(`${changed} change${changed === 1 ? "" : "s"} to push`);
  if (behind) words.push(`${behind} new commit${behind === 1 ? "" : "s"} on GitHub to pull`);
  if (!changed && !behind && commits.length) words.push("up to date with GitHub");
  return { behind, ahead: changed, last, words: words.join(" · ") };
}

/** What Daebot can do with a connected app, in words, from the app's capabilities (MIND apps) or its tool names (App Store connectors). */
const CAP_WORDS = { mail: "read, search and triage your mail; draft replies", calendar: "read your calendar and add events", contacts: "look up your contacts", files: "find, read and save files" };
export function appActions(row) {
  const out = [];
  for (const c of row.caps || []) if (CAP_WORDS[c]) out.push(CAP_WORDS[c]);
  if (row.provider === "github") out.push("import repos, push code, open pull requests");
  if (row.tools?.length) {
    const ro = row.tools.filter((t) => t.readOnly).length;
    out.push(`use ${row.tools.length} tools${ro ? ` (${ro} read-only; the others ask you first)` : ""}`);
  }
  return out;
}
/** A first thing to ask Daebot with an app, for its Try it button. Reads only; nothing is sent or changed. */
export function tryPrompt(row) {
  const caps = row.caps || [];
  if (row.provider === "github") return "Using my GitHub, list my repos with open pull requests and anything waiting on my review.";
  if (caps.includes("mail")) return `Using my ${row.name}, summarize today's unread email and tell me which messages need a reply. Do not send anything.`;
  if (caps.includes("calendar")) return `Using my ${row.name}, what is on my calendar tomorrow, and is there anything I should prepare?`;
  if (caps.includes("files")) return `Using my ${row.name}, show me my most recently changed files.`;
  return `Using ${row.name}, show me one useful thing you can do with it on my account. Read only; do not change anything.`;
}
/** One row per app: MIND apps (GET /apps/integrations) and App Store connectors (GET /mcp/servers). A connector that IS a MIND app
 *  (GitHub through MIND) joins that app's row, so nothing is listed twice. */
export function appRows(providers, servers) {
  const rows = (providers || []).map((p) => ({
    key: `mind:${p.provider}`, kind: "mind", provider: p.provider, name: p.name, blurb: p.blurb, auth: p.auth, multi: !!p.multi,
    configured: p.configured !== false, connected: !!p.connected, needsReconnect: !!p.needsReconnect, caps: p.caps || [],
    accounts: Array.isArray(p.accounts) && p.accounts.length ? p.accounts.map((a) => a.label || a.login || a.account).filter(Boolean) : p.account ? [p.account] : [],
    tools: [],
  }));
  for (const sv of servers || []) {
    const mine = sv.integration && rows.find((r) => r.provider === sv.integration);
    const tools = Array.isArray(sv.tools) ? sv.tools : [];
    if (mine) { mine.tools = tools; mine.serverStatus = sv.status; continue; }
    rows.push({ key: `mcp:${sv.id}`, kind: "mcp", provider: sv.name, name: sv.name.charAt(0).toUpperCase() + sv.name.slice(1), blurb: sv.host, configured: true, connected: true, enabled: sv.enabled !== false, needsReconnect: sv.status === "auth" || sv.status === "error" || sv.status === "unauthorized", caps: [], accounts: [], tools, addedAt: sv.addedAt, status: sv.status });
  }
  return rows;
}

export function initMindWork({ $, h, json, renderMarkdown, ask, connectApp, disconnectApp, openAppsCard }) {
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
    loaders.maps = () => { const want = M.want; M.want = ""; return loadList(want || M.cur); };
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
        if (D.want) { const id = D.want; D.want = ""; await openDoc(id); }
        else if (!D.cur && r.docs?.length && !matchMedia("(max-width: 700px)").matches) void openDoc(r.docs[0].id);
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
          const cp = btn("Copy"); cp.addEventListener("click", async () => { try { await writeClipboard(r.url); cp.textContent = "Copied"; } catch { cp.textContent = "Copy failed"; } });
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
    // GitHub line (connected as whom, or Connect), then two plain tabs: the MIND repos, and the GitHub repos to bring in.
    const ghLine = h("div", "rc-gh");
    const ctabs = h("div", "pt-tabs"); ctabs.setAttribute("role", "tablist"); ctabs.setAttribute("aria-label", "Code");
    const ctab = {};
    for (const [k, label] of [["mind", "MIND repos"], ["github", "GitHub repos"]]) { const b = h("button", "pt-tab", label); b.type = "button"; b.setAttribute("role", "tab"); b.addEventListener("click", () => void showCode(k)); ctab[k] = b; ctabs.append(b); }
    const mindBox = h("div", "rc-box"), ghBox = h("div", "rc-box"); ghBox.hidden = true;
    const pick = h("select", "mw-select"); pick.setAttribute("aria-label", "Your MIND repos");
    const fresh = btn("New repo"), changes = btn("Changes"), history = btn("History"), branches = btn("Branches"), pull = btn("Pull"), push = btn("Commit & push", "btn-primary mw-btn");
    const gh = h("a", "mw-link", "GitHub"); gh.target = "_blank"; gh.rel = "noopener"; gh.hidden = true;
    const bar = h("div", "mw-bar"); bar.append(pick, fresh);
    const tools = h("div", "mw-tools"); tools.append(changes, history, branches, pull, push, gh);
    const info = h("p", "mw-sub"); info.hidden = true;
    const sync = h("p", "mw-sub rc-sync"); sync.hidden = true;
    const note = h("p", "mw-note"); note.hidden = true;
    const empty = h("div", "rc-empty"); empty.hidden = true;
    const split = h("div", "mw-split");
    const list = h("ul", "mw-list mw-tree"); list.setAttribute("aria-label", "Files");
    const view = h("section", "mw-view");
    split.append(list, view);
    mindBox.append(bar, tools, info, sync, empty, split);
    pane.append(ghLine, ctabs, note, mindBox, ghBox);

    // ---- GitHub, as connected in MIND (the same connection the Apps card shows)
    const G = { provider: null, repos: null, q: "", loading: false };
    async function loadGithubStatus() {
      try {
        const r = await json("/apps/integrations");
        G.provider = (r && Array.isArray(r.providers) ? r.providers : []).find((p) => p.provider === "github") || null;
      } catch { G.provider = null; }
      paintGhLine();
      return G.provider;
    }
    function paintGhLine() {
      const p = G.provider;
      ghLine.replaceChildren();
      if (!p) { ghLine.hidden = true; return; }
      ghLine.hidden = false;
      const accounts = Array.isArray(p.accounts) && p.accounts.length ? p.accounts.map((a) => a.label || a.login || a.account).filter(Boolean) : p.account ? [p.account] : [];
      if (p.connected && !p.needsReconnect) {
        ghLine.append(h("span", "rc-dot ok"), h("span", "", `GitHub connected${accounts.length ? ` as ${accounts.join(", ")}` : ""}.`));
        if (connectApp && p.multi) { const add = btn("Add an account"); add.addEventListener("click", () => connectApp(p, () => void refreshGithub(), { addAccount: true })); ghLine.append(add); }
      } else if (p.connected && p.needsReconnect) {
        ghLine.append(h("span", "rc-dot warn"), h("span", "", "GitHub needs to be reconnected before Daebot can pull or push."));
        if (connectApp) { const re = btn("Reconnect GitHub", "btn-primary mw-btn"); re.addEventListener("click", () => connectApp(p, () => void refreshGithub())); ghLine.append(re); }
      } else if (p.configured === false) {
        ghLine.append(h("span", "rc-dot"), h("span", "", "GitHub is not set up on this MIND yet."));
      } else {
        ghLine.append(h("span", "rc-dot"), h("span", "", "Connect GitHub to import your repos, push MIND repos to GitHub and let Daebot open pull requests."));
        if (connectApp) { const c = btn("Connect GitHub", "btn-primary mw-btn"); c.addEventListener("click", () => connectApp(p, () => void refreshGithub())); ghLine.append(c); }
      }
    }
    async function refreshGithub() { G.repos = null; await loadGithubStatus(); if (!ghBox.hidden) await paintGithub(); else if (!C.repos.length) paintEmpty(); }
    const linkedTo = (full) => C.repos.find((x) => x.repo && `${x.repo.owner}/${x.repo.name}`.toLowerCase() === full.toLowerCase());
    async function paintGithub() {
      const ghOk = G.provider && G.provider.connected && !G.provider.needsReconnect;
      if (!ghOk) {
        ghBox.replaceChildren(h("p", "mw-sub", G.provider ? "Connect GitHub (above) to see your repos here." : "GitHub is not available here. Sign in with MIND to use it."));
        return;
      }
      const search = h("input", "mw-input rc-search"); search.type = "search"; search.placeholder = "Search your GitHub repos"; search.value = G.q; search.setAttribute("aria-label", "Search your GitHub repos");
      const ul = h("ul", "rc-list"); ul.setAttribute("aria-label", "Your GitHub repos");
      const count = h("p", "mw-sub");
      const row = h("div", "mw-bar"); row.append(search);
      ghBox.replaceChildren(row, count, ul);
      const draw = () => {
        const q = search.value.trim().toLowerCase(); G.q = search.value;
        const rows = (G.repos || []).filter((r) => !q || r.full.toLowerCase().includes(q));
        count.textContent = G.repos ? `${rows.length} of ${G.repos.length} repos${G.total > G.repos.length ? ` (the ${G.repos.length} most recent of ${G.total}; search to find others)` : ""}` : "Loading your GitHub repos…";
        ul.replaceChildren();
        for (const r of rows.slice(0, 150)) {
          const li = h("li", "rc-item");
          const main = h("div", "rc-item-main");
          main.append(h("span", "rc-item-n", r.full), h("span", "rc-item-m", `${r.private ? "private" : "public"} · ${r.branch}`));
          const acts = h("div", "wf-acts");
          const mine = linkedTo(r.full);
          if (mine) {
            const open = btn("Open"); open.title = `Open the MIND repo ${mine.name}`;
            open.addEventListener("click", () => { void showCode("mind").then(() => openRepo(mine.id)); });
            acts.append(h("span", "rc-item-m", "in MIND"), open);
          } else {
            const imp = btn("Import", "btn-primary mw-btn"); imp.title = `Copy ${r.full} (${r.branch}) into a new MIND repo, linked so you can pull and push`;
            imp.addEventListener("click", async () => {
              imp.disabled = true; imp.textContent = "Importing…"; status(note, `Importing ${r.full} into MIND…`);
              try {
                const out = await json("/ws/mind/github/import", { method: "POST", body: JSON.stringify({ repo: r.full, branch: r.branch }) });
                const p = out.pull || {};
                status(note, p.status === "completed" ? `Imported ${r.full}: ${p.result?.files_pulled ?? 0} files in MIND, linked to ${r.branch}.` : `Made the MIND repo and linked it; the pull is ${p.status || "still running"}${p.error ? `: ${p.error}` : ""}.`, p.status === "failed");
                await showCode("mind"); await loadRepos(out.repo.id);
              } catch (e) { imp.disabled = false; imp.textContent = "Import"; status(note, err(e), true); }
            });
            acts.append(imp);
          }
          const gh = h("a", "mw-link", "GitHub"); gh.href = r.url; gh.target = "_blank"; gh.rel = "noopener"; gh.setAttribute("aria-label", `Open ${r.full} on GitHub`);
          acts.append(gh);
          li.append(main, acts); ul.append(li);
        }
        if (G.repos && !rows.length) ul.append(h("li", "mw-sub", q ? "No repo matches. Search asks GitHub when you press Enter." : "This GitHub account has no repos yet."));
      };
      let t = 0;
      search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(draw, 120); });
      search.addEventListener("keydown", async (ev) => {
        if (ev.key !== "Enter") return;
        ev.preventDefault();
        try { const r = await json(`/ws/mind/github/repos?q=${encodeURIComponent(search.value.trim())}&limit=100`); const known = new Set(G.repos.map((x) => x.full)); for (const x of r.repos || []) if (!known.has(x.full)) G.repos.push(x); draw(); } catch (e) { status(note, err(e), true); }
      });
      draw();
      if (!G.repos) {
        try { const r = await json("/ws/mind/github/repos?limit=200"); G.repos = r.repos || []; G.total = r.total || G.repos.length; if (!r.connected) { G.provider = { ...(G.provider || {}), connected: false }; paintGhLine(); } draw(); }
        catch (e) { count.textContent = ""; status(note, err(e), true); }
      }
    }
    async function showCode(k) {
      for (const [key, b] of Object.entries(ctab)) b.setAttribute("aria-selected", String(key === k));
      mindBox.hidden = k !== "mind"; ghBox.hidden = k !== "github";
      if (k === "github") await paintGithub();
    }
    function paintEmpty() {
      empty.replaceChildren(h("h3", "rc-empty-h", "No MIND repos yet"), h("p", "mw-sub", "A MIND repo keeps code in your MIND, where Daebot can read and edit it, and syncs with GitHub."));
      const acts = h("div", "wf-acts");
      const ghOk = G.provider && G.provider.connected && !G.provider.needsReconnect;
      if (ghOk) { const imp = btn("Import from GitHub", "btn-primary mw-btn"); imp.addEventListener("click", () => void showCode("github")); acts.append(imp); }
      else if (G.provider && connectApp && G.provider.configured !== false) { const c = btn("Connect GitHub", "btn-primary mw-btn"); c.addEventListener("click", () => connectApp(G.provider, () => void refreshGithub())); acts.append(c); }
      const nw = btn("New repo"); nw.addEventListener("click", () => fresh.click()); acts.append(nw);
      empty.append(acts);
      if (ask) {
        const f = h("form", "wf-describe-row rc-ask");
        const inp = h("input", "wf-describe-in"); inp.placeholder = "Ask Daebot to build… (“a landing page for my bakery”)"; inp.setAttribute("aria-label", "Ask Daebot to build something in a new MIND repo");
        const go = btn("Build it", "btn-primary mw-btn"); go.type = "submit";
        f.append(inp, go);
        f.addEventListener("submit", (ev) => { ev.preventDefault(); const what = inp.value.trim(); if (!what) { inp.focus(); return; } ask(`Build this and keep it in a new MIND repo: ${what}\n\nUse your MIND repo tools; tell me what you made and how to open it.`); inp.value = ""; status(note, "Sent to Daebot. The repo shows up here when it is saved."); });
        empty.append(f);
      }
      empty.hidden = false;
    }

    async function loadRepos(keep) {
      status(note, "Loading your repos…");
      try {
        const r = await json("/ws/mind/repos");
        C.repos = r.repos || [];
        pick.replaceChildren(...C.repos.map((x) => { const o = h("option", "", x.repo ? `${x.name} · ${x.repo.owner}/${x.repo.name}` : x.name); o.value = x.id; return o; }));
        pick.hidden = !C.repos.length; split.hidden = !C.repos.length;
        ctab.mind.textContent = C.repos.length ? `MIND repos (${C.repos.length})` : "MIND repos";
        if (!C.repos.length) { tools.hidden = true; info.hidden = true; sync.hidden = true; list.replaceChildren(); view.replaceChildren(); status(note, ""); paintEmpty(); return; }
        empty.hidden = true; tools.hidden = false; if (!note.classList.contains("warn") && /^Loading/.test(note.textContent)) status(note, "");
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
        push.hidden = !t.linked; pull.hidden = !t.linked; push.disabled = !t.changed; history.hidden = !t.linked; branches.hidden = !t.linked;
        gh.hidden = !(t.linked && t.repo); if (t.linked && t.repo) gh.href = `https://github.com/${encodeURIComponent(t.repo.owner)}/${encodeURIComponent(t.repo.name)}`;
        gh.textContent = "Open on GitHub";
        sync.hidden = true;
        if (t.linked) void json(`/ws/mind/repos/${encodeURIComponent(id)}/log?limit=30`).then((lg) => {
          if (C.cur !== id) return;
          const st = syncState(lg, t.changed);
          sync.replaceChildren();
          if (st.words) sync.append(h("span", st.behind || st.ahead ? "rc-due" : "", st.words));
          if (st.last) sync.append(h("span", "", ` · last commit ${ago(st.last.date)}: ${st.last.message.split("\n")[0].slice(0, 90)}${st.last.author ? ` (${st.last.author})` : ""}`));
          sync.hidden = !sync.childNodes.length;
          if (st.behind) pull.textContent = `Pull ${st.behind}`; else pull.textContent = "Pull";
        }).catch(() => {});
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
        if (C.wantPath) { const p = C.wantPath; C.wantPath = ""; if (t.files.some((f) => f.path === p)) await openFile(p); }
      } catch (e) { status(note, err(e), true); }
    }
    /** A GitHub repo name from the folder's: letters, numbers, dots, dashes and underscores. */
    const ghName = (n) => String(n || "").trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "mind-repo";
    function paintLink() {
      const make = h("form", "mw-linkform");
      make.append(h("p", "mw-sub", "Put this repo on GitHub: make a new, empty GitHub repo on the GitHub you connected in MIND. Your files go up as its first commit when you push."));
      const nm = h("input", "mw-input"); nm.value = ghName(C.repos.find((x) => x.id === C.cur)?.name); nm.setAttribute("aria-label", "New GitHub repo name");
      const privL = h("label", "mw-check"); const priv = h("input"); priv.type = "checkbox"; priv.checked = true; privL.append(priv, " Private");
      const mk = btn("Create on GitHub", "btn-primary mw-btn"); mk.type = "submit";
      const mrow = h("div", "mw-tools"); mrow.append(nm, privL, mk); make.append(mrow);
      make.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const name = ghName(nm.value);
        if (!priv.checked && !confirm(`Make "${name}" a PUBLIC GitHub repo? Anyone will be able to see its code once you push.`)) return;
        mk.disabled = true; status(note, "Making the GitHub repo…");
        try {
          const r = await json(`/ws/mind/repos/${encodeURIComponent(C.cur)}/create-github`, { method: "POST", body: JSON.stringify({ name, private: priv.checked }) });
          await loadRepos(C.cur);
          status(note, `Made github.com/${r.repo.owner}/${r.repo.name} (${r.repo.private ? "private" : "public"}). Commit & push sends your files as its first commit.`);
        } catch (e) { mk.disabled = false; status(note, err(e), true); }
      });
      const box = h("form", "mw-linkform");
      box.append(h("p", "mw-sub", "Or link it to one of your GitHub repos (pull and push then sync with it)."));
      const full = h("input", "mw-input"); full.placeholder = "owner/repo"; full.setAttribute("aria-label", "GitHub repo (owner/repo)");
      const dl = h("datalist"); dl.id = `rc-gh-${Math.random().toString(36).slice(2, 8)}`; full.setAttribute("list", dl.id);
      const fill = () => { dl.replaceChildren(...(G.repos || []).filter((r) => !linkedTo(r.full)).slice(0, 200).map((r) => Object.assign(h("option"), { value: r.full }))); };
      if (G.repos) fill(); else if (G.provider?.connected) void json("/ws/mind/github/repos?limit=200").then((r) => { G.repos = r.repos || []; G.total = r.total; fill(); }).catch(() => {});
      const go = btn("Link"); go.type = "submit";
      const row = h("div", "mw-tools"); row.append(full, dl, go); box.append(row);
      box.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const m = /^\s*(?:https:\/\/github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?\s*$/.exec(full.value);
        if (!m) { status(note, "Type the GitHub repo as owner/repo.", true); return; }
        const branch = (G.repos || []).find((r) => r.full.toLowerCase() === `${m[1]}/${m[2]}`.toLowerCase())?.branch;
        go.disabled = true;
        try { await json(`/ws/mind/repos/${encodeURIComponent(C.cur)}/link`, { method: "POST", body: JSON.stringify({ owner: m[1], name: m[2], ...(branch ? { branch } : {}) }) }); await loadRepos(C.cur); status(note, `Linked to ${m[1]}/${m[2]}. Pull brings its files in; Commit & push sends yours.`); }
        catch (e) { go.disabled = false; status(note, err(e), true); }
      });
      view.replaceChildren(make, box);
    }
    async function showHistory() {
      try {
        const d = await json(`/ws/mind/repos/${encodeURIComponent(C.cur)}/log?limit=50`);
        split.classList.add("has-doc");
        const head = h("div", "mw-vhead");
        const back = btn("Back", "btn-quiet mw-btn mw-back"); back.addEventListener("click", () => { split.classList.remove("has-doc"); view.replaceChildren(); });
        head.append(back, h("h3", "mw-vtitle", d.commits.length ? `History of ${d.branch}` : `No commits on ${d.branch || "this branch"} yet`));
        const out = h("ol", "mw-commits");
        for (const c of d.commits) {
          const li = h("li", "mw-commit");
          const top = h("div", "mw-commit-top");
          const sha = c.url ? Object.assign(h("a", "mw-link mono", c.sha.slice(0, 7)), { href: c.url, target: "_blank", rel: "noopener" }) : h("span", "mono", c.sha.slice(0, 7));
          top.append(sha, h("span", "mw-commit-m", c.message.split("\n")[0]));
          if (c.synced) top.append(h("span", "mw-badge add", "in MIND"));
          li.append(top, h("p", "mw-row-s", [c.author, ago(c.date)].filter(Boolean).join(" · ")));
          out.append(li);
        }
        if (!d.commits.length) out.append(h("li", "mw-sub", "The GitHub repo is empty. Commit & push sends your files as its first commit."));
        view.replaceChildren(head, out);
      } catch (e) { status(note, err(e), true); }
    }
    async function showBranches() {
      try {
        const d = await json(`/ws/mind/repos/${encodeURIComponent(C.cur)}/branches`);
        split.classList.add("has-doc");
        const head = h("div", "mw-vhead");
        const back = btn("Back", "btn-quiet mw-btn mw-back"); back.addEventListener("click", () => { split.classList.remove("has-doc"); view.replaceChildren(); });
        head.append(back, h("h3", "mw-vtitle", `${d.branches.length} branch${d.branches.length === 1 ? "" : "es"}`));
        const out = h("ul", "mw-commits");
        for (const b of d.branches) {
          const li = h("li", "mw-commit"); const top = h("div", "mw-commit-top");
          top.append(h("span", "mono", b.name));
          if (b.current) top.append(h("span", "mw-badge add", "this repo follows it"));
          if (b.default) top.append(h("span", "mw-badge mod", "default"));
          if (b.protected) top.append(h("span", "mw-row-s", "protected"));
          li.append(top, h("p", "mw-row-s mono", b.sha.slice(0, 7))); out.append(li);
        }
        if (!d.branches.length) out.append(h("li", "mw-sub", "No branches yet: the GitHub repo is empty."));
        view.replaceChildren(head, out);
      } catch (e) { status(note, err(e), true); }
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
    history.addEventListener("click", () => void showHistory());
    branches.addEventListener("click", () => void showBranches());
    pull.addEventListener("click", async () => {
      pull.disabled = true; status(note, "Pulling from GitHub…");
      try { const r = await json(`/ws/mind/repos/${encodeURIComponent(C.cur)}/pull`, { method: "POST", body: "{}" }); status(note, r.status === "completed" ? `Pulled: ${r.result?.files_pulled ?? 0} files in, ${r.result?.files_unchanged ?? 0} unchanged.` : `Pull ${r.status}${r.error ? `: ${r.error}` : ""}`, r.status === "failed"); await openRepo(C.cur); }
      catch (e) { status(note, err(e), true); } finally { pull.disabled = false; }
    });
    push.addEventListener("click", async () => {
      const msg = prompt("Commit message", "Update from Daebot"); if (!msg || !msg.trim()) return;
      push.disabled = true; status(note, "Pushing to GitHub…");
      try { const r = await json(`/ws/mind/repos/${encodeURIComponent(C.cur)}/push`, { method: "POST", body: JSON.stringify({ message: msg.trim() }) }); status(note, r.committed ? `Pushed ${r.files} file${r.files === 1 ? "" : "s"}${r.firstCommit ? " as the repo's first commit" : ""}${r.commitSha ? ` (${String(r.commitSha).slice(0, 7)})` : ""}.` : `Nothing to push (${r.reason || "no changes"}).`); await openRepo(C.cur); }
      catch (e) { status(note, err(e), true); push.disabled = false; }
    });
    loaders.code = async () => {
      const want = C.want; C.want = "";
      if (!ctab.mind.hasAttribute("aria-selected")) ctab.mind.setAttribute("aria-selected", "true"), ctab.github.setAttribute("aria-selected", "false");
      await Promise.all([loadGithubStatus(), loadRepos(want || C.cur)]);
      if (!C.repos.length) paintEmpty();
    };
  }

  // ------------------------------------------------------------------ Apps: the other MIND apps. Sheets, Forms and LIFE are edited right
  // here (the user's own MIND, through /ws/mind/sheets|forms|life); the rest open in MIND. Nothing here is shared except a form the user
  // publishes with its own button (it asks first).
  const A = { view: "connected", table: "", form: "", formDraft: null, lifeQ: "", lifeDone: false, q: "" };
  if (tabs.apps.pane) {
    const pane = tabs.apps.pane;
    const seg = h("div", "mw-seg"); seg.setAttribute("role", "tablist"); seg.setAttribute("aria-label", "MIND apps");
    const views = [["connected", "Connected apps"], ["all", "MIND apps"], ["sheets", "Sheets"], ["forms", "Forms"], ["life", "LIFE"]];
    const segBtns = {};
    for (const [k, label] of views) { const b = btn(label, "mw-seg-b"); b.setAttribute("role", "tab"); b.addEventListener("click", () => setView(k)); segBtns[k] = b; seg.append(b); }
    const note = h("p", "mw-note"); note.hidden = true;
    const body = h("div", "mw-appbody");
    pane.append(seg, note, body);
    const setView = (k, id) => {
      A.view = k;
      if (k === "sheets" && id) A.table = id;
      if (k === "forms" && id) { A.form = id; A.formDraft = null; }
      for (const [key, b] of Object.entries(segBtns)) b.setAttribute("aria-selected", String(key === k));
      status(note, "");
      return k === "sheets" ? loadSheets() : k === "forms" ? loadForms() : k === "life" ? loadLife() : k === "connected" ? loadConnected() : loadAll();
    };
    const openLink = (href, label = "Open in MIND") => { const a = h("a", "mw-link", label); a.href = href; a.target = "_blank"; a.rel = "noopener"; return a; };

    // ---- Connected apps: the same list as the sidebar Apps card (MIND apps + App Store connectors), as a dashboard: who it is
    // connected as, what Daebot can do with it, whether it needs a reconnect, and Connect / Reconnect / Disconnect / Try it.
    async function loadConnected() {
      if (!body.querySelector(".ap-list")) status(note, "Loading your apps…");
      const [m, sv] = await Promise.allSettled([json("/apps/integrations"), json("/mcp/servers")]);
      if (A.view !== "connected") return;
      status(note, "");
      const mind = m.status === "fulfilled" && m.value && m.value.signedIn !== false ? m.value.providers || [] : null;
      const servers = sv.status === "fulfilled" ? sv.value.servers || [] : [];
      const rows = appRows(mind || [], servers);
      const on = rows.filter((r) => r.connected), off = rows.filter((r) => !r.connected && r.configured), later = rows.filter((r) => !r.connected && !r.configured);
      const search = h("input", "mw-input ap-search"); search.type = "search"; search.placeholder = "Search your apps"; search.value = A.q; search.setAttribute("aria-label", "Search your apps");
      const head = h("div", "mw-bar"); head.append(search);
      if (openAppsCard) { const more = btn("App Store"); more.title = "More apps Daebot can connect to (the sidebar Apps card)"; more.addEventListener("click", () => openAppsCard()); head.append(more); }
      const list = h("div", "ap-list");
      const draw = () => {
        const q = search.value.trim().toLowerCase(); A.q = search.value;
        const hit = (r) => !q || `${r.name} ${r.blurb || ""} ${r.accounts.join(" ")} ${appActions(r).join(" ")}`.toLowerCase().includes(q);
        const out = [];
        const fix = on.filter((r) => r.needsReconnect && hit(r));
        if (fix.length) out.push(h("p", "ap-alert", `${fix.map((r) => r.name).join(", ")} ${fix.length === 1 ? "needs" : "need"} to be reconnected. Daebot cannot use ${fix.length === 1 ? "it" : "them"} until then.`));
        const sec = (title, items, sub) => { if (!items.length) return; out.push(h("h3", "wf-h", title)); if (sub) out.push(h("p", "mw-sub ap-sub", sub)); const ul = h("ul", "ap-rows"); for (const r of items) ul.append(appRow(r)); out.push(ul); };
        sec(`Connected (${on.filter(hit).length})`, on.filter(hit));
        sec("Connect in one click", off.filter(hit), "Daebot reaches these through your MIND; you approve on the app's own sign-in page.");
        if (later.filter(hit).length) out.push(h("p", "mw-sub ap-later", `Not available on this MIND yet: ${later.filter(hit).map((r) => r.name).join(", ")}.`));
        if (!out.length) out.push(h("p", "mw-sub", q ? "No app matches." : mind === null ? "Sign in with MIND to connect apps." : "No apps yet."));
        list.replaceChildren(...out);
      };
      search.addEventListener("input", draw);
      body.replaceChildren(head, list);
      draw();
    }
    function appRow(r) {
      const li = h("li", `ap-row${r.needsReconnect ? " warn" : ""}`);
      const main = h("div", "ap-main");
      const title = h("div", "ap-title");
      title.append(h("span", `rc-dot ${r.connected ? (r.needsReconnect ? "warn" : "ok") : ""}`), h("strong", "ap-n", r.name));
      if (r.connected) title.append(h("span", "ap-who", r.needsReconnect ? "needs reconnect" : r.accounts.length ? `as ${r.accounts.join(", ")}` : r.kind === "mcp" ? (r.enabled === false ? "off" : "connected") : "connected"));
      main.append(title);
      const acts = appActions(r);
      if (r.connected && acts.length) main.append(h("p", "ap-can", `Daebot can ${acts.join("; ")}.`));
      else if (r.blurb) main.append(h("p", "ap-can", r.blurb));
      if (r.kind === "mcp" && r.addedAt) main.append(h("p", "ap-meta", `App Store connector · added ${new Date(r.addedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`));
      const bar = h("div", "wf-acts ap-acts");
      const p = { provider: r.provider, name: r.name, auth: r.auth };
      const reload = () => void loadConnected();
      if (r.kind === "mind") {
        if (!r.connected && connectApp) { const c = btn(`Connect`, "btn-primary mw-btn"); c.setAttribute("aria-label", `Connect ${r.name}`); c.addEventListener("click", () => connectApp(p, reload)); bar.append(c); }
        if (r.connected && r.needsReconnect && connectApp) { const c = btn("Reconnect", "btn-primary mw-btn"); c.setAttribute("aria-label", `Reconnect ${r.name}`); c.addEventListener("click", () => connectApp(p, reload, r.accounts[0] ? { login: r.accounts[0] } : undefined)); bar.append(c); }
        if (r.connected && r.multi && connectApp) { const c = btn("Add account"); c.addEventListener("click", () => connectApp(p, reload, { addAccount: true })); bar.append(c); }
      }
      if (r.connected && !r.needsReconnect && ask) { const t = btn("Try it"); t.title = tryPrompt(r); t.setAttribute("aria-label", `Try ${r.name} in a chat`); t.addEventListener("click", () => ask(tryPrompt(r), { typed: false })); bar.append(t); }
      if (r.connected && r.kind === "mind" && disconnectApp) {
        const d = btn("Disconnect"); d.setAttribute("aria-label", `Disconnect ${r.name}`);
        d.addEventListener("click", async () => { if (!confirm(`Disconnect ${r.name}${r.accounts.length ? ` (${r.accounts.join(", ")})` : ""}? Daebot and MIND stop using it until you connect it again.`)) return; d.disabled = true; await disconnectApp(p, reload); });
        bar.append(d);
      }
      if (r.kind === "mcp" && openAppsCard) { const m = btn("Manage"); m.addEventListener("click", () => openAppsCard()); bar.append(m); }
      li.append(main, bar);
      return li;
    }

    async function loadAll() {
      status(note, "Loading…");
      try {
        const d = new Date(); const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const r = await json(`/ws/mind/apps?today=${today}`);
        if (A.view !== "all") return;
        const grid = h("ul", "mw-apps"); grid.setAttribute("aria-label", "Your MIND apps");
        for (const a of r.apps || []) {
          const li = h("li", "mw-app");
          const top = h("div", "mw-app-top"); top.append(h("strong", "mw-app-n", a.name));
          const acts = h("span", "mw-app-acts");
          if (a.key === "sheets" || a.key === "forms" || a.key === "life") { const ed = btn("Edit here", "btn-quiet mw-btn mw-app-edit"); ed.setAttribute("aria-label", `Edit ${a.name} here`); ed.addEventListener("click", () => void setView(a.key)); acts.append(ed); }
          const open = openLink(a.url, "Open"); open.setAttribute("aria-label", `Open ${a.name} in MIND`); acts.append(open);
          top.append(acts); li.append(top, h("p", "mw-app-w", a.what));
          if (a.line) li.append(h("p", "mw-app-l", a.line));
          if (a.items?.length) { const ul = h("ul", "mw-app-items"); for (const it of a.items) ul.append(h("li", "", it.title)); li.append(ul); }
          grid.append(li);
        }
        body.replaceChildren(h("p", "mw-sub", "Your other MIND apps. Edit Sheets, Forms and LIFE here; the others open in MIND."), grid);
        status(note, "");
      } catch (e) { status(note, err(e), true); }
    }

    // ---- Sheets: pick a table, edit cells in place (each change saves), add and delete rows, add columns.
    function cellInput(col, val, onSave) {
      let el;
      if (col.type === "checkbox") { el = h("input", "mw-cell-c"); el.type = "checkbox"; el.checked = !!val; el.addEventListener("change", () => onSave(el.checked)); }
      else if (col.type === "select") {
        el = h("select", "mw-cell"); const blank = h("option", "", ""); blank.value = ""; el.append(blank);
        for (const o of col.options || []) { const op = h("option", "", o); op.value = o; el.append(op); }
        el.value = val == null ? "" : String(val); el.addEventListener("change", () => onSave(el.value || null));
      } else {
        el = h("input", "mw-cell"); el.type = col.type === "number" ? "number" : col.type === "date" ? "date" : col.type === "url" ? "url" : "text";
        el.value = val == null ? "" : String(val); let was = el.value;
        const commit = () => { if (el.value === was) return; was = el.value; onSave(col.type === "number" ? (el.value === "" ? null : Number(el.value)) : el.value); };
        el.addEventListener("change", commit); el.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); el.blur(); } });
      }
      el.setAttribute("aria-label", col.name);
      return el;
    }
    async function loadSheets() {
      status(note, "Loading your tables…");
      try {
        const r = await json("/ws/mind/sheets");
        if (A.view !== "sheets") return;
        const tables = r.tables || [];
        const pick = h("select", "mw-select"); pick.setAttribute("aria-label", "Your tables");
        pick.replaceChildren(...tables.map((t) => { const o = h("option", "", `${t.name} · ${t.rowCount} rows`); o.value = t.id; return o; }));
        const fresh = btn("New table"), addCol = btn("Add column");
        const bar = h("div", "mw-bar"); bar.append(pick, fresh, addCol, openLink("https://m-i-n-d.ai/#/sheets"));
        const box = h("div", "mw-gridbox");
        body.replaceChildren(bar, box);
        pick.hidden = !tables.length; addCol.hidden = !tables.length;
        fresh.addEventListener("click", async () => {
          const name = prompt("Name the new table", ""); if (!name || !name.trim()) return;
          try { const t = await json("/ws/mind/sheets", { method: "POST", body: JSON.stringify({ name: name.trim(), columns: [{ name: "Name", type: "text" }, { name: "Notes", type: "text" }] }) }); A.table = t.table.id; await loadSheets(); } catch (e) { status(note, err(e), true); }
        });
        addCol.addEventListener("click", async () => {
          const name = prompt("Column name", ""); if (!name || !name.trim()) return;
          const type = (prompt("Type: text, number, checkbox, select, date or url", "text") || "text").trim().toLowerCase();
          const options = type === "select" ? (prompt("Choices, separated by commas", "") || "").split(",").map((x) => x.trim()).filter(Boolean) : undefined;
          try { await json(`/ws/mind/sheets/${encodeURIComponent(A.table)}/columns`, { method: "POST", body: JSON.stringify({ name: name.trim(), type, options }) }); await openTable(A.table); } catch (e) { status(note, err(e), true); }
        });
        if (!tables.length) { status(note, "No tables yet. Make one here, or ask Daebot to start one."); return; }
        status(note, "");
        pick.addEventListener("change", () => void openTable(pick.value));
        const id = tables.some((t) => t.id === A.table) ? A.table : tables[0].id;
        pick.value = id;
        await openTable(id, box);
      } catch (e) { status(note, err(e), true); }
    }
    async function openTable(id, box = body.querySelector(".mw-gridbox")) {
      if (!box) return;
      A.table = id;
      try {
        const r = await json(`/ws/mind/sheets/${encodeURIComponent(id)}`);
        const cols = r.table.columns || [];
        const tbl = h("table", "mw-grid"); tbl.setAttribute("aria-label", r.table.name);
        const hr = h("tr"); for (const c of cols) { const th = h("th", "", c.name); th.title = c.type; hr.append(th); } hr.append(h("th", "mw-grid-x", ""));
        const thead = h("thead"); thead.append(hr);
        const tb = h("tbody");
        const rowEl = (row) => {
          const tr = h("tr");
          for (const c of cols) {
            const td = h("td");
            td.append(cellInput(c, row.cells[c.id], async (v) => {
              try { await json(`/ws/mind/sheets/${encodeURIComponent(id)}/rows/${encodeURIComponent(row.id)}`, { method: "PATCH", body: JSON.stringify({ cells: { [c.id]: v } }) }); row.cells[c.id] = v; status(note, "Saved."); }
              catch (e) { status(note, err(e), true); }
            }));
            tr.append(td);
          }
          const x = btn("×", "btn-quiet mw-btn mw-grid-del"); x.setAttribute("aria-label", "Delete this row");
          x.addEventListener("click", async () => { if (!confirm("Delete this row?")) return; try { await json(`/ws/mind/sheets/${encodeURIComponent(id)}/rows/${encodeURIComponent(row.id)}`, { method: "DELETE" }); tr.remove(); status(note, "Row deleted."); } catch (e) { status(note, err(e), true); } });
          const td = h("td", "mw-grid-x"); td.append(x); tr.append(td);
          return tr;
        };
        for (const row of r.rows || []) tb.append(rowEl(row));
        tbl.append(thead, tb);
        const add = btn("Add row");
        add.addEventListener("click", async () => { try { const n = await json(`/ws/mind/sheets/${encodeURIComponent(id)}/rows`, { method: "POST", body: JSON.stringify({ cells: {} }) }); const tr = rowEl(n.row); tb.append(tr); tr.querySelector("input,select")?.focus(); } catch (e) { status(note, err(e), true); } });
        const foot = h("div", "mw-tools"); foot.append(add);
        if (r.total > (r.rows || []).length) foot.append(h("span", "mw-sub", `Showing ${(r.rows || []).length} of ${r.total} rows. Open in MIND for the rest.`));
        const scroll = h("div", "mw-gridscroll"); scroll.append(tbl);
        box.replaceChildren(scroll, foot);
        if (!cols.length) status(note, "This table has no columns yet. Add one.");
      } catch (e) { status(note, err(e), true); }
    }

    // ---- Forms: edit a form's name, description and fields; publish or take it down (asks first); see what came in.
    const FIELD_TYPES = [["short_text", "Short text"], ["long_text", "Long text"], ["email", "Email"], ["phone", "Phone"], ["number", "Number"], ["select", "One choice"], ["multi_select", "Several choices"], ["date", "Date"], ["checkbox", "Checkbox"]];
    async function loadForms() {
      status(note, "Loading your forms…");
      try {
        const r = await json("/ws/mind/forms");
        if (A.view !== "forms") return;
        const forms = r.forms || [];
        const pick = h("select", "mw-select"); pick.setAttribute("aria-label", "Your forms");
        pick.replaceChildren(...forms.map((f) => { const o = h("option", "", `${f.name}${f.published ? "" : " (not published)"}`); o.value = f.id; return o; }));
        const fresh = btn("New form");
        const bar = h("div", "mw-bar"); bar.append(pick, fresh, openLink("https://m-i-n-d.ai/#/apps"));
        const box = h("div", "mw-formbox");
        body.replaceChildren(bar, box);
        pick.hidden = !forms.length;
        fresh.addEventListener("click", async () => {
          const name = prompt("Name the new form", ""); if (!name || !name.trim()) return;
          try { const f = await json("/ws/mind/forms", { method: "POST", body: JSON.stringify({ name: name.trim(), fields: [{ label: "Name", type: "short_text", required: true, maps_to: "name" }, { label: "Email", type: "email", required: true, maps_to: "email" }] }) }); A.form = f.form.id; A.formDraft = null; await loadForms(); } catch (e) { status(note, err(e), true); }
        });
        if (!forms.length) { status(note, "No forms yet. Make one here; it stays private until you publish it."); return; }
        status(note, "");
        pick.addEventListener("change", () => { if (A.formDraft?.dirty && !confirm("This form has changes that are not saved. Leave it?")) { pick.value = A.form; return; } A.form = pick.value; A.formDraft = null; paintForm(forms.find((f) => f.id === pick.value), box); });
        const cur = forms.find((f) => f.id === A.form) || forms[0];
        pick.value = cur.id; A.form = cur.id;
        paintForm(A.formDraft && A.formDraft.id === cur.id ? A.formDraft : cur, box);
      } catch (e) { status(note, err(e), true); }
    }
    function paintForm(f, box) {
      const draft = A.formDraft && A.formDraft.id === f.id ? A.formDraft : (A.formDraft = { ...f, fields: (f.fields || []).map((x) => ({ ...x, options: [...(x.options || [])] })), dirty: false });
      const save = btn("Save", "btn-primary mw-btn"); save.disabled = !draft.dirty;
      const dirty = () => { draft.dirty = true; save.disabled = false; save.textContent = "Save"; };
      const name = h("input", "mw-input"); name.value = draft.name; name.setAttribute("aria-label", "Form name"); name.addEventListener("input", () => { draft.name = name.value; dirty(); });
      const desc = h("textarea", "mw-input mw-ta"); desc.value = draft.description || ""; desc.placeholder = "What this form is for (shown above the questions)"; desc.setAttribute("aria-label", "Form description"); desc.addEventListener("input", () => { draft.description = desc.value; dirty(); });
      const pubState = h("p", "mw-sub");
      const pub = btn(draft.published ? "Unpublish" : "Publish…");
      const subsB = btn(`Answers (${draft.submissions || 0})`);
      const paintPub = () => {
        pubState.replaceChildren(draft.published ? h("span", "", "Published. Anyone with the link can fill it: ") : h("span", "", "Not published: nobody can fill it yet."));
        if (draft.published && draft.publicUrl) pubState.append(openLink(draft.publicUrl, draft.publicUrl));
        pub.textContent = draft.published ? "Unpublish" : "Publish…";
      };
      paintPub();
      pub.addEventListener("click", async () => {
        const going = !draft.published;
        if (going && !confirm(`Publish "${draft.name}"? Anyone with its link will be able to fill it in, and answers come into your MIND.`)) return;
        pub.disabled = true;
        try { const r = await json(`/ws/mind/forms/${encodeURIComponent(f.id)}`, { method: "PATCH", body: JSON.stringify({ published: going }) }); draft.published = r.form.published; draft.publicUrl = r.form.publicUrl; paintPub(); status(note, going ? "Published." : "Taken down: the link no longer works."); }
        catch (e) { status(note, err(e), true); } finally { pub.disabled = false; }
      });
      const list = h("ol", "mw-fields");
      const paintFields = () => {
        list.replaceChildren();
        draft.fields.forEach((fd, i) => {
          const li = h("li", "mw-field");
          const label = h("input", "mw-input"); label.value = fd.label; label.placeholder = "Question"; label.setAttribute("aria-label", `Question ${i + 1}`); label.addEventListener("input", () => { fd.label = label.value; dirty(); });
          const type = h("select", "mw-select mw-ftype"); type.setAttribute("aria-label", `Answer type for question ${i + 1}`);
          for (const [v, t] of FIELD_TYPES) { const o = h("option", "", t); o.value = v; type.append(o); }
          type.value = fd.type; type.addEventListener("change", () => { fd.type = type.value; dirty(); paintFields(); });
          const reqL = h("label", "mw-check"); const req = h("input"); req.type = "checkbox"; req.checked = !!fd.required; req.addEventListener("change", () => { fd.required = req.checked; dirty(); }); reqL.append(req, " Required");
          const up = btn("↑", "btn-quiet mw-btn mw-mini"); up.setAttribute("aria-label", "Move up"); up.disabled = i === 0; up.addEventListener("click", () => { draft.fields.splice(i - 1, 0, draft.fields.splice(i, 1)[0]); dirty(); paintFields(); });
          const rm = btn("Remove", "btn-quiet mw-btn mw-mini"); rm.addEventListener("click", () => { draft.fields.splice(i, 1); dirty(); paintFields(); });
          const row = h("div", "mw-field-row"); row.append(label, type);
          const row2 = h("div", "mw-field-row"); row2.append(reqL, up, rm);
          li.append(row);
          if (fd.type === "select" || fd.type === "multi_select") {
            const opts = h("input", "mw-input"); opts.value = (fd.options || []).join(", "); opts.placeholder = "Choices, separated by commas"; opts.setAttribute("aria-label", `Choices for question ${i + 1}`);
            opts.addEventListener("input", () => { fd.options = opts.value.split(",").map((x) => x.trim()).filter(Boolean); dirty(); });
            li.append(opts);
          }
          li.append(row2);
          list.append(li);
        });
      };
      paintFields();
      const addF = btn("Add question"); addF.addEventListener("click", () => { draft.fields.push({ label: "", type: "short_text", required: false, options: [] }); dirty(); paintFields(); list.lastElementChild?.querySelector("input")?.focus(); });
      save.addEventListener("click", async () => {
        save.disabled = true; save.textContent = "Saving…";
        try {
          const r = await json(`/ws/mind/forms/${encodeURIComponent(f.id)}`, { method: "PATCH", body: JSON.stringify({ name: draft.name, description: draft.description || "", fields: draft.fields.filter((x) => x.label && x.label.trim()) }) });
          A.formDraft = null; status(note, "Saved."); paintForm(r.form, box);
        } catch (e) { save.disabled = false; save.textContent = "Save"; status(note, err(e), true); }
      });
      const subsBox = h("div", "mw-subs"); subsBox.hidden = true;
      subsB.addEventListener("click", async () => {
        if (!subsBox.hidden) { subsBox.hidden = true; return; }
        try {
          const r = await json(`/ws/mind/forms/${encodeURIComponent(f.id)}/submissions`);
          const rows = r.submissions || [];
          subsBox.replaceChildren();
          if (!rows.length) subsBox.append(h("p", "mw-sub", "No answers yet."));
          else {
            const keys = [...new Set(rows.flatMap((x) => Object.keys(x.data || {})))].slice(0, 12);
            const t = h("table", "mw-grid mw-grid-ro"); const hr = h("tr"); hr.append(h("th", "", "When")); for (const k of keys) hr.append(h("th", "", k)); const th = h("thead"); th.append(hr);
            const tb = h("tbody"); for (const x of rows) { const tr = h("tr"); tr.append(h("td", "", ago(x.createdAt))); for (const k of keys) tr.append(h("td", "", x.data?.[k] == null ? "" : String(x.data[k]))); tb.append(tr); }
            t.append(th, tb); const sc = h("div", "mw-gridscroll"); sc.append(t); subsBox.append(sc);
          }
          subsBox.hidden = false;
        } catch (e) { status(note, err(e), true); }
      });
      const head = h("div", "mw-tools"); head.append(pub, subsB, save);
      const foot = h("div", "mw-tools"); foot.append(addF);
      const scroll = h("div", "mw-formscroll"); scroll.append(name, desc, pubState, subsBox, list, foot);
      box.replaceChildren(head, scroll);
    }

    // ---- LIFE: search, add, rename, set status / priority / due date, mark done.
    const LIFE_STATUS = [["thought", "Thought"], ["ready", "Ready"], ["action", "Action"], ["active_mind", "In focus"], ["completed", "Done"]];
    const LIFE_PRIO = [["none", "No priority"], ["low", "Low"], ["medium", "Medium"], ["high", "High"], ["urgent", "Urgent"]];
    const sel = (pairs, val, label) => { const s = h("select", "mw-select mw-lsel"); s.setAttribute("aria-label", label); for (const [v, t] of pairs) { const o = h("option", "", t); o.value = v; s.append(o); } s.value = val; return s; };
    async function loadLife() {
      const search = h("input", "mw-input"); search.type = "search"; search.placeholder = "Search LIFE"; search.value = A.lifeQ; search.setAttribute("aria-label", "Search your LIFE items");
      const doneL = h("label", "mw-check"); const done = h("input"); done.type = "checkbox"; done.checked = A.lifeDone; doneL.append(done, " Show done");
      const bar = h("div", "mw-bar"); bar.append(search, doneL, openLink("https://m-i-n-d.ai/#/life"));
      const addF = h("form", "mw-tools"); const nt = h("input", "mw-input"); nt.placeholder = "Add an item"; nt.setAttribute("aria-label", "New LIFE item"); const go = btn("Add"); go.type = "submit"; addF.append(nt, go);
      const list = h("ul", "mw-life"); list.setAttribute("aria-label", "LIFE items");
      body.replaceChildren(bar, addF, list);
      let t = 0;
      search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { A.lifeQ = search.value.trim(); void fill(); }, 300); });
      done.addEventListener("change", () => { A.lifeDone = done.checked; void fill(); });
      addF.addEventListener("submit", async (ev) => {
        ev.preventDefault(); if (!nt.value.trim()) return; go.disabled = true;
        try { await json("/ws/mind/life", { method: "POST", body: JSON.stringify({ title: nt.value.trim(), status: "ready" }) }); nt.value = ""; await fill(); status(note, "Added."); } catch (e) { status(note, err(e), true); } finally { go.disabled = false; }
      });
      async function patch(it, p) { try { const r = await json(`/ws/mind/life/${encodeURIComponent(it.id)}`, { method: "PATCH", body: JSON.stringify(p) }); Object.assign(it, r.item); status(note, "Saved."); } catch (e) { status(note, err(e), true); } }
      async function fill() {
        status(note, "Loading…");
        try {
          const q = new URLSearchParams(); if (A.lifeQ) q.set("q", A.lifeQ); if (A.lifeDone) q.set("done", "1");
          const r = await json(`/ws/mind/life${q.toString() ? `?${q}` : ""}`);
          list.replaceChildren();
          for (const it of r.items || []) {
            const li = h("li", `mw-litem${it.done ? " done" : ""}`); li.dataset.id = it.id;
            const ck = h("input", "mw-lck"); ck.type = "checkbox"; ck.checked = it.done; ck.setAttribute("aria-label", `Done: ${it.title}`);
            ck.addEventListener("change", async () => {
              try { if (ck.checked) await json(`/ws/mind/life/${encodeURIComponent(it.id)}/complete`, { method: "POST", body: "{}" }); else await json(`/ws/mind/life/${encodeURIComponent(it.id)}`, { method: "PATCH", body: JSON.stringify({ status: "ready" }) }); li.classList.toggle("done", ck.checked); status(note, ck.checked ? "Marked done." : "Opened again."); }
              catch (e) { ck.checked = !ck.checked; status(note, err(e), true); }
            });
            const title = h("input", "mw-input mw-ltitle"); title.value = it.title; title.setAttribute("aria-label", "Title");
            let was = it.title; title.addEventListener("change", () => { const v = title.value.trim(); if (!v) { title.value = was; return; } if (v !== was) { was = v; void patch(it, { title: v }); } });
            title.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); title.blur(); } });
            const st = sel(LIFE_STATUS, it.status, `Status of ${it.title}`); st.addEventListener("change", () => void patch(it, { status: st.value }));
            const pr = sel(LIFE_PRIO, it.priority, `Priority of ${it.title}`); pr.addEventListener("change", () => void patch(it, { priority: pr.value }));
            const due = h("input", "mw-input mw-ldue"); due.type = "date"; due.value = (it.dueDate || "").slice(0, 10); due.setAttribute("aria-label", `Due date of ${it.title}`); due.addEventListener("change", () => void patch(it, { dueDate: due.value || null }));
            const row = h("div", "mw-lrow"); row.append(ck, title);
            const meta = h("div", "mw-lmeta"); meta.append(st, pr, due);
            li.append(row, meta); list.append(li);
          }
          status(note, (r.items || []).length ? "" : A.lifeQ ? `Nothing matches "${A.lifeQ}".` : "Nothing open in LIFE. Add an item above.");
          if (A.lifeFocus) { const el = list.querySelector(`[data-id="${CSS.escape(A.lifeFocus)}"]`); if (el) { el.classList.add("hl"); el.scrollIntoView({ block: "center" }); } A.lifeFocus = ""; }
        } catch (e) { status(note, err(e), true); }
      }
      await fill();
    }
    loaders.apps = () => setView(A.view);
    A.setView = setView;
  }

  /** Opens one thing in the Workspace (a deep link, #ws/<kind>/<id>): its tab comes up on it. */
  function open(link) {
    if (!link) return false;
    const key = { map: "maps", doc: "docs", repo: "code", sheet: "apps", form: "apps", life: "apps" }[link.kind];
    const t = tabs[key]; if (!t || !t.pane) return false;
    if (link.kind === "map") M.want = link.id;
    if (link.kind === "doc") D.want = link.id;
    if (link.kind === "repo") { C.want = link.id; C.wantPath = link.path || ""; }
    if (key === "apps") {
      A.view = link.kind === "sheet" ? "sheets" : link.kind === "form" ? "forms" : "life";
      if (link.kind === "sheet" && link.id) A.table = link.id;
      if (link.kind === "form" && link.id) { A.form = link.id; A.formDraft = null; }
      if (link.kind === "life" && link.id) { A.lifeFocus = link.id; A.lifeQ = ""; A.lifeDone = true; }
    }
    if (t.pane.hidden) t.toggle.click(); else void loaders[key]?.();
    return true;
  }

  return {
    open,
    /** Daebot just changed a map, a document or a repo (a mind_maps / mind_docs / mind_repos call finished): refresh that tab if it is open, or open it when asked. */
    noteTool(tool, open = false) {
      const key = tool === "mind_maps" ? "maps" : tool === "mind_docs" ? "docs" : tool === "mind_repos" ? "code" : "";
      const t = tabs[key]; if (!t || !t.pane) return;
      if (!t.pane.hidden) void loaders[key]?.();
      else if (open) t.toggle.click();
    },
  };
}
