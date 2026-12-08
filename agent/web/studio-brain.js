// The Brain explorer: the real knowledge graph behind the Studio's centre tile. It opens on the owner's MIND (GET /studio/brain)
// and switches to any bot's own MIND (GET /studio/brain?mind=<bot id>); a tap on a node shows what MIND knows about it and its
// neighbours, "Explore from here" re-centres the graph on that node, and the trail at the top walks back. Pan with a drag, zoom with
// a pinch, the wheel or the buttons. Everything is built with createElement/createElementNS and textContent: no innerHTML.
// Pure helpers (layoutGraph, brainHubs, typeHue, neighbours) are exported for tests.

const NS = "http://www.w3.org/2000/svg";

/** A stable hash of a string (FNV-1a), for seeded positions and type colours. */
export function hashStr(s) {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
  return x >>> 0;
}
/** One hue per node type, the same on every paint and every device. */
export function typeHue(type) { return hashStr(String(type || "thing").toLowerCase()) % 360; }

/**
 * A force-directed layout (Fruchterman-Reingold, seeded so the same graph lands the same way every time).
 * nodes: [{ id, degree }]; edges: [{ a, b }]. Returns Map id -> { x, y } inside [-w/2, w/2] x [-h/2, h/2].
 */
export function layoutGraph(nodes, edges, w = 1000, h = 700, iters = 220) {
  const n = nodes.length, pos = new Map();
  if (!n) return pos;
  const P = nodes.map((nd, i) => {
    const s = hashStr(nd.id), a = (s % 6283) / 1000, r = 0.15 + ((s >>> 13) % 1000) / 1400;
    return { id: nd.id, x: Math.cos(a) * r * w / 2, y: Math.sin(a) * r * h / 2, dx: 0, dy: 0, i };
  });
  const idx = new Map(P.map((p, i) => [p.id, i]));
  const E = edges.map((e) => [idx.get(e.a), idx.get(e.b)]).filter(([a, b]) => a !== undefined && b !== undefined);
  const k = Math.sqrt((w * h) / Math.max(1, n)) * 0.62;
  let t = w / 8;
  for (let it = 0; it < iters; it++) {
    for (const p of P) { p.dx = 0; p.dy = 0; }
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = P[i], b = P[j];
      let dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
      if (d2 < 0.01) { dx = (i - j) * 0.1; dy = 0.1; d2 = dx * dx + dy * dy; }
      const f = (k * k) / d2;
      a.dx += dx * f; a.dy += dy * f; b.dx -= dx * f; b.dy -= dy * f;
    }
    for (const [ia, ib] of E) {
      const a = P[ia], b = P[ib], dx = a.x - b.x, dy = a.y - b.y, d = Math.sqrt(dx * dx + dy * dy) || 0.01, f = d / k;
      a.dx -= dx * f; a.dy -= dy * f; b.dx += dx * f; b.dy += dy * f;
    }
    for (const p of P) {
      // A light pull to the middle keeps islands of the graph on screen.
      p.dx -= p.x * 0.02; p.dy -= p.y * 0.02;
      const d = Math.sqrt(p.dx * p.dx + p.dy * p.dy) || 1, m = Math.min(d, t);
      p.x = Math.max(-w / 2, Math.min(w / 2, p.x + (p.dx / d) * m));
      p.y = Math.max(-h / 2, Math.min(h / 2, p.y + (p.dy / d) * m));
    }
    t = Math.max(1, t * 0.975);
  }
  for (const p of P) pos.set(p.id, { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
  return pos;
}

/** The hubs drawn on the Brain's slab: the n best-connected nodes and the edges between them. */
export function brainHubs(graph, n = 14) {
  if (!graph || !Array.isArray(graph.nodes)) return { nodes: [], edges: [] };
  const nodes = [...graph.nodes].sort((a, b) => (b.degree || 0) - (a.degree || 0)).slice(0, n);
  const ids = new Set(nodes.map((x) => x.id));
  return { nodes, edges: (graph.edges || []).filter((e) => ids.has(e.a) && ids.has(e.b)) };
}

/** A node's neighbours in a graph, best-connected first. */
export function neighbours(graph, id) {
  if (!graph) return [];
  const by = new Map(graph.nodes.map((n) => [n.id, n]));
  const out = new Map();
  for (const e of graph.edges) {
    const other = e.a === id ? e.b : e.b === id ? e.a : null;
    if (other && by.has(other) && !out.has(other)) out.set(other, { node: by.get(other), label: e.label || "" });
  }
  return [...out.values()].sort((a, b) => (b.node.degree || 0) - (a.node.degree || 0));
}

/** The query string of one Brain read. */
export function brainUrl(mind, focus) {
  const q = new URLSearchParams();
  if (mind && mind !== "main") q.set("mind", mind);
  if (focus && focus !== "*") q.set("focus", focus);
  q.set("max", "90");
  return `/studio/brain?${q.toString()}`;
}

/**
 * The explorer. h: the app's element helper; json: the app's fetch helper; faceSvg/safeColor from the Studio; host: where the overlay lives.
 * Returns { open(mind, minds), close, isOpen, read(mind) } — read() is the cached graph fetch the floor's Brain uses for its hubs.
 */
export function createBrainExplorer({ h, json, faceSvg, safeColor, host }) {
  const S = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const k in attrs || {}) n.setAttribute(k, String(attrs[k])); return n; };
  const cache = new Map(); // url -> { at, graph } (a minute)
  async function read(mind, focus) {
    const url = brainUrl(mind, focus);
    const c = cache.get(url);
    if (c && Date.now() - c.at < 60_000) return c.graph;
    const graph = await json(url);
    cache.set(url, { at: Date.now(), graph });
    return graph;
  }

  const st = { mind: "main", minds: [], trail: [], graph: null, pos: null, sel: "", loading: false, error: "", z: { k: 1, x: 0, y: 0 }, q: "" };
  const root = h("div", "bx"); root.hidden = true; root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", "The Brain"); root.tabIndex = -1;
  const head = h("header", "bx-head");
  const titleBox = h("div", "bx-title");
  const flame = h("img", "bx-flame"); flame.src = "/brand/mind-flame.png"; flame.alt = ""; flame.width = 20; flame.height = 20;
  const title = h("h2", "", "The Brain");
  const sub = h("span", "bx-sub", "");
  // A labelled way back on the left (where a back button is looked for) and the × on the right; Escape and the browser or
  // phone back gesture close it too.
  const backBtn = h("button", "bx-back"); backBtn.type = "button"; backBtn.setAttribute("aria-label", "Back to the Studio");
  backBtn.append(h("span", "", "←"), document.createTextNode("Studio"));
  titleBox.prepend(backBtn);
  titleBox.append(flame, title, sub);
  const close = h("button", "bx-x", "×"); close.type = "button"; close.setAttribute("aria-label", "Close the Brain");
  head.append(titleBox, close);
  const minds = h("div", "bx-minds"); minds.setAttribute("role", "tablist"); minds.setAttribute("aria-label", "Whose mind");
  const tools = h("div", "bx-tools");
  const trail = h("nav", "bx-trail"); trail.setAttribute("aria-label", "Where you are");
  const find = h("input", "bx-find"); find.type = "search"; find.placeholder = "Find in this mind"; find.setAttribute("aria-label", "Find a node in this mind");
  tools.append(trail, find);
  const stage = h("div", "bx-stage");
  const svg = S("svg", { class: "bx-svg", role: "img", "aria-label": "Knowledge graph" });
  const world = S("g", { class: "bx-world" });
  svg.append(world);
  const state = h("p", "bx-state", ""); state.setAttribute("role", "status");
  const zoom = h("div", "bx-zoom");
  const zb = (t, l, f) => { const b = h("button", "bx-zbtn", t); b.type = "button"; b.setAttribute("aria-label", l); b.addEventListener("click", f); zoom.append(b); };
  zb("+", "Zoom in", () => zoomBy(1.25)); zb("−", "Zoom out", () => zoomBy(1 / 1.25)); zb("⌂", "Fit the graph", () => { st.z = { k: 1, x: 0, y: 0 }; applyZoom(); });
  stage.append(svg, state, zoom);
  const detail = h("aside", "bx-detail"); detail.hidden = true;
  root.append(head, minds, tools, stage, detail);
  host.append(root);

  let back = null, pushed = false;
  close.addEventListener("click", () => hide());
  backBtn.addEventListener("click", () => hide());
  // Escape closes it wherever focus is (a click on the graph can leave focus on the page, not in the overlay).
  const onKey = (e) => { if (e.key !== "Escape" || root.hidden || e.defaultPrevented) return; e.stopPropagation(); if (st.sel) select(""); else hide(); };
  document.addEventListener("keydown", onKey);
  // The browser back button and the phone's back gesture close the Brain instead of leaving the app.
  window.addEventListener("popstate", () => { if (pushed) { pushed = false; hide({ fromHistory: true }); } });
  function hide(opts) {
    if (root.hidden) return;
    root.hidden = true; document.documentElement.classList.remove("bx-on");
    if (pushed && !(opts && opts.fromHistory)) { pushed = false; try { if (history.state && history.state.bx) history.back(); } catch {} }
    if (back && back.isConnected) back.focus();
  }

  // ---- whose mind ----
  function paintMinds() {
    minds.replaceChildren();
    for (const m of st.minds) {
      const b = h("button", "bx-mind"); b.type = "button"; b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(m.id === st.mind));
      if (m.id === "main") { const i = h("img", "bx-mind-ic"); i.src = "/brand/mind-flame.png"; i.alt = ""; i.width = 18; i.height = 18; b.append(i); }
      else { const f = h("span", "bx-mind-ic face"); f.style.setProperty("--c", safeColor(m.color)); const svgF = m.face && faceSvg ? faceSvg(m.face) : null; if (svgF) f.append(svgF); else f.textContent = (m.name || "?").slice(0, 1).toUpperCase(); b.append(f); }
      b.append(h("span", "", m.id === "main" ? "Your MIND" : m.name));
      b.addEventListener("click", () => { if (m.id !== st.mind) { st.mind = m.id; st.trail = []; st.sel = ""; paintMinds(); void load(); } });
      minds.append(b);
    }
    const cur = minds.querySelector('[aria-selected="true"]');
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest", inline: "center" });
  }
  const mindName = () => { const m = st.minds.find((x) => x.id === st.mind); return !m || m.id === "main" ? "Your MIND" : `${m.name}'s mind`; };

  // ---- the trail ----
  function paintTrail() {
    trail.replaceChildren();
    const steps = [{ focus: "*", label: mindName() }, ...st.trail.map((f) => ({ focus: f, label: f }))];
    steps.forEach((s, i) => {
      if (i) trail.append(h("span", "bx-sep", "›"));
      const last = i === steps.length - 1;
      const b = h("button", last ? "bx-crumb on" : "bx-crumb", s.label); b.type = "button"; b.disabled = last; b.title = s.label;
      b.addEventListener("click", () => { st.trail = st.trail.slice(0, i); st.sel = ""; void load(); });
      trail.append(b);
    });
  }

  // ---- reading ----
  async function load() {
    const focus = st.trail[st.trail.length - 1] || "*";
    st.loading = true; st.error = ""; paintTrail(); paintState();
    sub.textContent = mindName();
    try {
      const g = await read(st.mind, focus);
      if (st.mind !== (g.mind || "main") && !(st.mind === "main" && !g.mind)) { /* a newer pick is on its way */ }
      st.graph = g; st.pos = layoutGraph(g.nodes, g.edges, 1000, 720);
      st.z = { k: 1, x: 0, y: 0 };
      if (focus !== "*") st.sel = g.nodes.some((n) => n.id === focus) ? focus : st.sel;
    } catch (e) {
      st.graph = null; st.pos = null;
      const s = e && e.status;
      st.error = s === 404 ? "That mind is not available here." : `Could not read ${mindName()} right now. ${e && e.message ? e.message : ""}`.trim();
    } finally { st.loading = false; }
    paintGraph(); paintState(); paintDetail();
  }
  function paintState() {
    const g = st.graph;
    state.hidden = false;
    if (st.loading) state.textContent = `Reading ${mindName()}…`;
    else if (st.error) state.textContent = st.error;
    else if (!g || !g.nodes.length) state.textContent = st.mind === "main" ? "Nothing in your MIND's graph yet." : "Nothing in this bot's mind yet. It fills as the bot works and files what it learns.";
    else { state.hidden = true; state.textContent = ""; }
    stage.classList.toggle("busy", st.loading);
    const cnt = g && g.nodes ? `${g.nodes.length}${g.truncated ? ` of ${g.total}+` : ""} nodes · ${g.edges.length} links` : "";
    sub.textContent = cnt ? `${mindName()} · ${cnt}` : mindName();
  }

  // ---- drawing ----
  function paintGraph() {
    world.replaceChildren();
    const g = st.graph;
    if (!g || !st.pos) return;
    const maxDeg = Math.max(1, ...g.nodes.map((n) => n.degree || 0));
    const near = new Set(st.sel ? [st.sel, ...neighbours(g, st.sel).map((x) => x.node.id)] : []);
    const lines = S("g", { class: "bx-edges" });
    for (const e of g.edges) {
      const a = st.pos.get(e.a), b = st.pos.get(e.b);
      if (!a || !b) continue;
      const on = st.sel && (e.a === st.sel || e.b === st.sel);
      const l = S("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: on ? "on" : st.sel ? "dim" : "" });
      lines.append(l);
    }
    world.append(lines);
    const dots = S("g", { class: "bx-nodes" });
    // Labels for the hubs, the selection and its neighbours; everything else on hover or tap.
    const labelled = new Set([...g.nodes].sort((a, b) => (b.degree || 0) - (a.degree || 0)).slice(0, 14).map((n) => n.id));
    for (const n of g.nodes) {
      const p = st.pos.get(n.id); if (!p) continue;
      const r = 5 + 11 * Math.sqrt((n.degree || 0) / maxDeg);
      const gg = S("g", { class: `bx-node${n.id === st.sel ? " sel" : ""}${st.sel && !near.has(n.id) ? " dim" : ""}${n.id === (st.trail[st.trail.length - 1] || "") ? " focus" : ""}`, transform: `translate(${p.x} ${p.y})`, tabindex: "0", role: "button", "aria-label": `${n.id}, ${n.type}, ${n.degree} links` });
      gg.dataset.r = r.toFixed(1);
      const c = S("circle", { r: r.toFixed(1) }); c.style.setProperty("--hue", String(typeHue(n.type)));
      gg.append(c);
      if (labelled.has(n.id) || near.has(n.id)) { const t = S("text", { y: (r + 14).toFixed(1), "text-anchor": "middle" }); t.textContent = n.id.length > 28 ? `${n.id.slice(0, 27)}…` : n.id; gg.append(t); }
      const tt = S("title"); tt.textContent = `${n.id} (${n.type})`; gg.append(tt);
      gg.addEventListener("click", (e) => { e.stopPropagation(); if (moved) return; select(n.id); });
      gg.addEventListener("dblclick", (e) => { e.stopPropagation(); explore(n.id); });
      gg.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(n.id); } });
      dots.append(gg);
    }
    world.append(dots);
    applyZoom();
  }
  function select(id) {
    st.sel = id;
    paintGraph(); paintDetail();
    if (id) { const g = world.querySelector(".bx-node.sel"); if (g && g.focus) g.focus({ preventScroll: true }); }
  }
  function explore(id) {
    if (!id) return;
    if (st.trail[st.trail.length - 1] !== id) st.trail = [...st.trail, id].slice(-12);
    st.sel = id; void load();
  }
  function paintDetail() {
    const g = st.graph, n = g && st.sel ? g.nodes.find((x) => x.id === st.sel) : null;
    detail.hidden = !n;
    root.classList.toggle("has-detail", !!n);
    if (!n) { detail.replaceChildren(); return; }
    const hd = h("div", "bx-d-head");
    const type = h("span", "bx-type", n.type); type.style.setProperty("--hue", String(typeHue(n.type)));
    const x = h("button", "bx-d-x", "×"); x.type = "button"; x.setAttribute("aria-label", "Close the details"); x.addEventListener("click", () => select(""));
    hd.append(h("h3", "", n.id), x);
    const nb = neighbours(g, n.id);
    const go = h("button", "bx-go", "Explore from here"); go.type = "button"; go.addEventListener("click", () => explore(n.id));
    const desc = h("p", "bx-desc", n.desc || "MIND has no description for this yet.");
    const list = h("ul", "bx-nb");
    for (const { node, label } of nb.slice(0, 24)) {
      const li = h("li", "");
      const b = h("button", "bx-nb-btn"); b.type = "button";
      const dot = h("i", "bx-dot"); dot.style.setProperty("--hue", String(typeHue(node.type)));
      b.append(dot, h("span", "bx-nb-name", node.id));
      if (label) b.append(h("span", "bx-nb-why", label));
      b.addEventListener("click", () => select(node.id));
      li.append(b); list.append(li);
    }
    detail.replaceChildren(hd, type, desc, h("p", "bx-d-meta", `${n.degree} link${n.degree === 1 ? "" : "s"} · ${nb.length} shown here`), go, ...(nb.length ? [h("h4", "", "Connected to"), list] : []));
  }

  // ---- pan and zoom (drag, pinch, wheel) ----
  // The view fits the drawn graph's own bounds (not a fixed box), so a phone sees the whole graph large; labels and dots keep a
  // readable screen size at any zoom.
  function fitBase() {
    const r = stage.getBoundingClientRect();
    const w = Math.max(200, r.width), hh = Math.max(200, r.height);
    let x0 = -500, x1 = 500, y0 = -360, y1 = 360;
    if (st.pos && st.pos.size) { x0 = Infinity; x1 = -Infinity; y0 = Infinity; y1 = -Infinity; for (const p of st.pos.values()) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); } }
    const pad = 56, gw = Math.max(80, x1 - x0), gh = Math.max(80, y1 - y0);
    const s = Math.min((w - 2 * pad) / gw, (hh - 2 * pad) / gh, 2.2);
    return { s, x: w / 2 - ((x0 + x1) / 2) * s, y: hh / 2 - ((y0 + y1) / 2) * s, w, h: hh };
  }
  function applyZoom() {
    const b = fitBase(), s = b.s * st.z.k;
    svg.setAttribute("viewBox", `0 0 ${b.w} ${b.h}`);
    world.setAttribute("transform", `translate(${(b.x + st.z.x).toFixed(1)} ${(b.y + st.z.y).toFixed(1)}) scale(${s.toFixed(4)})`);
    // Counter-scale: a dot and its label stay about the same size on screen whether the graph is zoomed in or out.
    const inv = 1 / s;
    world.style.fontSize = `${(12.5 * inv).toFixed(2)}px`;
    for (const g of world.querySelectorAll(".bx-node")) {
      const c = g.firstChild, r0 = Number(g.dataset.r || 6);
      if (c) c.setAttribute("r", (r0 * inv).toFixed(2));
      const t = g.querySelector("text"); if (t) t.setAttribute("y", ((r0 + 14) * inv).toFixed(2));
    }
    root.style.setProperty("--bx-stroke", `${(3 * inv).toFixed(2)}px`);
  }
  function zoomBy(f, cx, cy) {
    const b = fitBase(), px = cx ?? b.w / 2, py = cy ?? b.h / 2;
    const k2 = Math.max(0.4, Math.min(6, st.z.k * f)), real = k2 / st.z.k;
    const ox = b.x + st.z.x, oy = b.y + st.z.y;
    st.z = { k: k2, x: px - (px - ox) * real - b.x, y: py - (py - oy) * real - b.y };
    applyZoom();
  }
  const pts = new Map();
  let drag = null, pinch = null, moved = false;
  svg.addEventListener("wheel", (e) => { e.preventDefault(); const r = stage.getBoundingClientRect(); zoomBy(Math.exp(-e.deltaY * 0.0018), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  svg.addEventListener("pointerdown", (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { svg.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    moved = false;
    if (pts.size === 1) drag = { x: e.clientX, y: e.clientY, zx: st.z.x, zy: st.z.y };
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: st.z.k }; drag = null; }
  });
  svg.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size >= 2) {
      const [a, b] = [...pts.values()], r = stage.getBoundingClientRect();
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      zoomBy((pinch.k * d / Math.max(1, pinch.d)) / st.z.k, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      moved = true;
    } else if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 5) moved = true;
      st.z.x = drag.zx + dx; st.z.y = drag.zy + dy; applyZoom();
    }
  });
  const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) { drag = null; setTimeout(() => { moved = false; }, 0); } };
  svg.addEventListener("pointerup", up); svg.addEventListener("pointercancel", up);
  svg.addEventListener("click", () => { if (!moved && st.sel) select(""); });
  if (typeof ResizeObserver === "function") new ResizeObserver(() => { if (!root.hidden) applyZoom(); }).observe(stage);

  // ---- find ----
  find.addEventListener("input", () => {
    const q = find.value.trim().toLowerCase();
    for (const g of world.querySelectorAll(".bx-node")) g.classList.toggle("hit", !!q && (g.getAttribute("aria-label") || "").toLowerCase().includes(q));
  });
  find.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const q = find.value.trim();
    if (!q) return;
    const g = st.graph, lower = q.toLowerCase();
    const hit = g && g.nodes.find((n) => n.id.toLowerCase() === lower) || g && g.nodes.find((n) => n.id.toLowerCase().includes(lower));
    // Not on screen: ask MIND for that node's neighbourhood (its graph is bigger than what is drawn).
    if (hit) select(hit.id); else explore(q);
  });

  return {
    read,
    isOpen: () => !root.hidden,
    close: hide,
    /** mind: "main" or a bot id; list: [{ id, name, color, face }] of the bots (the owner's MIND is added first). focus: a node to open on. */
    open(mind, list, focus) {
      back = document.activeElement;
      st.minds = [{ id: "main", name: "Your MIND" }, ...(list || []).filter((b) => b && b.id && b.id !== "main")];
      st.mind = st.minds.some((m) => m.id === mind) ? mind : "main";
      st.trail = focus && focus !== "*" ? [focus] : []; st.sel = ""; find.value = "";
      const was = !root.hidden;
      root.hidden = false; document.documentElement.classList.add("bx-on");
      if (!was && !pushed) { try { history.pushState({ ...(history.state || {}), bx: 1 }, ""); pushed = true; } catch {} }
      paintMinds(); void load();
      requestAnimationFrame(() => root.focus({ preventScroll: true }));
    },
  };
}
