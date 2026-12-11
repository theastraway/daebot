// Daebot Studio: the My MIND room. A graph-infrastructure view in the workers floor's visual language (the dark isometric stage, slabs,
// glow, pan and zoom): your MIND is the raised core in the middle with its real knowledge graph (GET /studio/brain) floating above it as
// a slowly turning constellation; every MIND tenant you own (GET /studio/mymind, MIND's own list, owner grants only) is a smaller slab in
// rings around it, wired to the core by a conduit with data pulses (more and faster when that MIND changed in the last 24 hours). A
// tenant's constellation grows with its real document count when MIND reports one; with no count it is a small uniform cluster and no
// number is shown. Canvas 2D, one requestAnimationFrame loop that stops when the room or the tab is hidden; reduced motion draws one
// still frame. A keyboard list of the same MINDs sits under the canvas for screen readers. DOM is createElement + textContent only.
import { hashStr } from "./studio-brain.js";

/** Screen y per ground unit (the same flattening as the workers floor: 146 / 250). */
export const ISO = 0.584;
/** Most tenants drawn as full slabs; past this they are beads on an outer ring, and past the beads one "+N" hub. */
export const DETAIL_MAX = 40;
export const RINGS = [{ r: 470, cap: 16, scale: 1 }, { r: 660, cap: 24, scale: 0.82 }];
export const BEAD_R = 830, BEAD_CAP = 96;
export const DAY_MS = 86_400_000;
export const MIND_URL = "https://m-i-n-d.ai";
/** The workers floor's island colours ([top, left side, right side, glow]); a tenant takes one by its username. Same values as studio.js PAL. */
export const MM_PAL = [
  ["#3aa874", "#287a54", "#1f5f41", "#7fe3ad"], ["#3c93c4", "#2a6c92", "#215572", "#8fd2f2"], ["#d9607a", "#a1455a", "#7f3546", "#ffa0b3"],
  ["#8b6bd0", "#664d9b", "#503c7a", "#c5adff"], ["#6b74cf", "#4d559c", "#3d437c", "#a9afff"], ["#e9b844", "#b08a2f", "#8b6c23", "#ffdf85"],
  ["#e2864c", "#ab6236", "#874c29", "#ffbb8c"], ["#3db3a8", "#2b847b", "#226861", "#89e9df"],
];
export const palFor = (username) => MM_PAL[hashStr(String(username || "")) % MM_PAL.length];

/**
 * n angles around an ellipse (rx by ry on screen) spaced evenly by screen arc length, the first at `start` (π/2 = front and centre).
 * Even arc length keeps the slabs at the ellipse's left and right ends as far apart as the ones at the front and back.
 */
export function ellipseStations(n, rx, ry, start = Math.PI / 2) {
  if (!(n > 0)) return [];
  if (n === 1) return [start];
  const M = 720, lens = [0], angs = [start];
  let px = rx * Math.cos(start), py = ry * Math.sin(start), total = 0;
  for (let i = 1; i <= M; i++) {
    const a = start + (2 * Math.PI * i) / M, x = rx * Math.cos(a), y = ry * Math.sin(a);
    total += Math.hypot(x - px, y - py); lens.push(total); angs.push(a); px = x; py = y;
  }
  const out = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const want = (total * k) / n;
    while (j < M && lens[j + 1] < want) j++;
    const seg = lens[j + 1] - lens[j] || 1;
    out.push(angs[j] + ((want - lens[j]) / seg) * (angs[j + 1] - angs[j]));
  }
  return out;
}

/**
 * Where n tenants go. The first DETAIL_MAX are slabs: ring 1 (up to 16), then ring 2 (up to 24, staggered half a step). The rest are
 * beads on an outer ring; past BEAD_CAP the last bead is a "+N" hub. Ground (gx, gy) and screen (x, y) positions, centre at 0,0.
 * Ring 1 starts half a step off the front so no slab sits straight in front of (or behind) the core and its graph. `sq` narrows the
 * rings on screen (a phone is tall, not wide); the ground positions stay round.
 */
export function ringLayout(n, sq = 1) {
  const slots = [];
  const count = Math.max(0, Math.floor(Number(n) || 0));
  const d = Math.min(count, DETAIL_MAX);
  const per = [Math.min(d, RINGS[0].cap), Math.max(0, d - RINGS[0].cap)];
  let i = 0;
  per.forEach((k, ri) => {
    const R = RINGS[ri];
    const stagger = ri === 0 && k > 1 ? Math.PI / k : 0;
    for (const a of ellipseStations(k, R.r * sq, R.r * ISO, Math.PI / 2 + stagger)) {
      const gx = R.r * Math.cos(a), gy = R.r * Math.sin(a);
      slots.push({ kind: "platform", i: i++, ring: ri + 1, gx, gy, x: gx * sq, y: gy * ISO, scale: R.scale });
    }
  });
  const rest = count - d;
  let more = 0, beads = Math.min(rest, BEAD_CAP);
  if (rest > BEAD_CAP) { beads = BEAD_CAP - 1; more = rest - beads; }
  const total = beads + (more ? 1 : 0);
  const angs = ellipseStations(total, BEAD_R * sq, BEAD_R * ISO, Math.PI / 2 + Math.PI / Math.max(1, total));
  for (let b = 0; b < total; b++) {
    const a = angs[b], gx = BEAD_R * Math.cos(a), gy = BEAD_R * Math.sin(a);
    const isMore = more && b === total - 1;
    slots.push({ kind: isMore ? "more" : "bead", i: isMore ? -1 : i++, ring: 3, gx, gy, x: gx * sq, y: gy * ISO, scale: 0.5 });
  }
  const rings = slots.length ? Math.max(...slots.map((s) => s.ring)) : 0;
  return { slots, more, rings, sq };
}

/** How big a tenant's constellation is: points and radius grow with the log of a real document count; no count = a small uniform cluster. */
export function clusterSpec(documents) {
  if (typeof documents !== "number" || !Number.isFinite(documents) || documents < 0) return { n: 7, r: 20, known: false };
  const L = Math.log10(documents + 1);
  return { n: Math.max(5, Math.min(30, Math.round(5 + L * 4.4))), r: Math.round(Math.max(15, Math.min(46, 15 + L * 5.6))), known: true };
}

/** A seeded 3D cluster in the unit ball: points (x, y up, z) and edges to each point's nearest earlier neighbour (a second one every third). */
export function constellation(seed, n) {
  let s = (seed >>> 0) % 2147483646 + 1;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  const pts = [];
  for (let i = 0; i < n; i++) {
    const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, rr = i === 0 ? 0 : 0.35 + 0.65 * Math.cbrt(rnd());
    const q = Math.sqrt(1 - u * u);
    pts.push({ x: rr * q * Math.cos(th), y: rr * u * 0.8, z: rr * q * Math.sin(th), w: 0.6 + rnd() * 0.8 });
  }
  const edges = [];
  for (let i = 1; i < pts.length; i++) {
    const near = pts.slice(0, i).map((p, j) => [j, (p.x - pts[i].x) ** 2 + (p.y - pts[i].y) ** 2 + (p.z - pts[i].z) ** 2]).sort((a, b) => a[1] - b[1]);
    edges.push([i, near[0][0]]);
    if (i % 3 === 0 && near[1]) edges.push([i, near[1][0]]);
  }
  return { pts, edges };
}

/** Your real graph as a 3D cluster: best-connected nodes nearest the middle, spread over a Fibonacci sphere; only edges between kept nodes. */
export function brainCloud(graph, max = 60) {
  const nodes = (graph && Array.isArray(graph.nodes) ? graph.nodes : []).filter((x) => x && typeof x.id === "string");
  const keep = [...nodes].sort((a, b) => (b.degree || 0) - (a.degree || 0) || a.id.localeCompare(b.id)).slice(0, max);
  const idx = new Map(keep.map((x, i) => [x.id, i]));
  const n = keep.length, golden = Math.PI * (3 - Math.sqrt(5));
  const pts = keep.map((x, i) => {
    const y = n === 1 ? 0 : 1 - (2 * (i + 0.5)) / n, q = Math.sqrt(Math.max(0, 1 - y * y)), th = golden * i + (hashStr(x.id) % 628) / 100;
    const rr = i === 0 ? 0 : Math.min(1, 0.22 + 0.78 * Math.sqrt((i + 1) / n) + ((hashStr(x.id) % 17) - 8) / 160);
    return { id: x.id, type: x.type || "", deg: x.degree || 0, x: rr * q * Math.cos(th), y: rr * y * 0.75, z: rr * q * Math.sin(th), w: 0.7 + Math.min(1.6, Math.sqrt(x.degree || 0) / 2.2), hub: i < 6 };
  });
  const edges = [];
  for (const e of (graph && Array.isArray(graph.edges) ? graph.edges : [])) {
    const a = idx.get(e && e.a), b = idx.get(e && e.b);
    if (a !== undefined && b !== undefined && a !== b) edges.push([a, b]);
  }
  return { pts, edges, total: (graph && graph.total) || nodes.length };
}

export const isFresh = (lastAt, now = Date.now()) => typeof lastAt === "number" && Number.isFinite(lastAt) && now - lastAt < DAY_MS && now - lastAt > -60_000;
/** Pulses on a tenant's conduit: three quick ones for a MIND updated in the last day, one slow one otherwise. */
export const pulsePlan = (lastAt, now = Date.now()) => (isFresh(lastAt, now) ? { n: 3, speed: 0.32, alpha: 1 } : { n: 1, speed: 0.11, alpha: 0.55 });
/** "18.4k", "960", "1.2M"; "" when MIND gave no count (never a made-up number). */
export const fmtDocs = (n) => (typeof n !== "number" || !Number.isFinite(n) ? "" : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(Math.round(n)));
export const docsLine = (n) => (typeof n === "number" && Number.isFinite(n) ? `${fmtDocs(n)} ${n === 1 ? "doc" : "docs"}` : "");

/** The HUD numbers. documents is null when MIND reported no count at all; partial when only some MINDs reported one. */
export function mymindTotals(view, now = Date.now()) {
  const all = view && view.me ? [view.me, ...((view && view.tenants) || [])] : ((view && view.tenants) || []);
  const known = all.filter((t) => typeof t.documents === "number");
  return {
    minds: all.length,
    owned: ((view && view.tenants) || []).length,
    documents: known.length ? known.reduce((s, t) => s + t.documents, 0) : null,
    partial: known.length > 0 && known.length < all.length,
    today: all.filter((t) => isFresh(t.lastAt, now)).length,
  };
}

/** One line a screen reader reads for a MIND. */
export function mindSummary(t, ago, now = Date.now()) {
  const bits = [t.label || t.username];
  if (typeof t.documents === "number") bits.push(`${t.documents.toLocaleString("en-US")} documents`);
  if (typeof t.lastAt === "number") bits.push(`updated ${ago ? ago(t.lastAt) : `${Math.round((now - t.lastAt) / 3_600_000)}h ago`}`);
  if (t.active) bits.push("open in this Studio");
  return bits.join(", ");
}

/** Fit a world box into a w by h viewport with room for the HUD on top: scale and offset (screen = world * k + offset). */
export function fitView(b, w, h, top = 96, pad = 28) {
  const aw = Math.max(80, w - pad * 2), ah = Math.max(80, h - top - pad);
  const k = Math.max(0.18, Math.min(1.35, Math.min(aw / b.w, ah / b.h)));
  return { k, x: w / 2 - (b.x + b.w / 2) * k, y: top + ah / 2 - (b.y + b.h / 2) * k };
}

/** The world box of a layout: the core, its constellation, every slab with its label and cluster. */
export function layoutBounds(layout) {
  let x0 = -230, x1 = 230, y0 = -400, y1 = 200;
  for (const s of (layout && layout.slots) || []) {
    const half = s.kind === "platform" ? 70 * s.scale + 20 : 24;
    x0 = Math.min(x0, s.x - half - 30); x1 = Math.max(x1, s.x + half + 30);
    y0 = Math.min(y0, s.y - (s.kind === "platform" ? 150 * s.scale : 30)); y1 = Math.max(y1, s.y + (s.kind === "platform" ? 70 : 26));
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// The room. ctx: { h, json, ago, section (the .studio element, for the office theme), openBrain() (the Brain explorer), notify(text) }.
export function createMyMindRoom(ctx) {
  const { h, json, ago } = ctx;
  const doc = document;
  const st = { data: null, brain: null, cloud: null, error: "", loading: false, at: 0, brainAt: 0, on: false, raf: 0, view: null, user: false, hover: null, pick: null, w: 0, h: 0, dpr: 1, layout: null, items: [], theme: "", col: null, pointers: new Map(), drag: null, pinch: null, clusters: new Map() };
  const phoneW = () => st.w > 0 && st.w < 560;
  const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  const el = h("section", "mmr-wrap"); el.setAttribute("aria-label", "My MIND");
  const stage = h("div", "mmr-stage");
  const canvas = h("canvas", "mmr-canvas"); canvas.setAttribute("role", "img");
  const hud = h("div", "mmr-hud");
  const titleBox = h("div", "mmr-title");
  const title = h("h2", "mmr-h", "My MIND");
  const sub = h("p", "mmr-sub", "Your MIND and every MIND you own");
  titleBox.append(title, sub);
  const kpis = h("div", "mmr-kpis");
  const kpi = (label) => { const b = h("div", "oc-kpi"); const v = h("b", "", "–"); b.append(v, h("span", "", label)); kpis.append(b); return { b, v }; };
  const kMinds = kpi("MINDs"), kDocs = kpi("documents"), kToday = kpi("updated today");
  hud.append(titleBox, kpis);
  const zoomBox = h("div", "oc-zoom mmr-zoom");
  const zb = (txt, label, fn) => { const b = h("button", "oc-zbtn", txt); b.type = "button"; b.setAttribute("aria-label", label); b.addEventListener("click", fn); zoomBox.append(b); };
  zb("+", "Zoom in", () => zoomAt(1.2)); zb("−", "Zoom out", () => zoomAt(1 / 1.2)); zb("⌂", "Fit everything in view", () => { st.user = false; refit(); paint(); });
  const note = h("p", "mmr-note", ""); note.hidden = true; note.setAttribute("role", "status");
  const empty = h("div", "mmr-empty"); empty.hidden = true;
  const tip = h("div", "mmr-tip"); tip.hidden = true; tip.setAttribute("aria-hidden", "true");
  const sheet = h("aside", "mmr-sheet"); sheet.hidden = true; sheet.setAttribute("aria-label", "MIND details");
  // The keyboard and screen-reader way in: a list of the same MINDs. It stays out of sight until it holds focus, then shows as a panel.
  const listBox = h("nav", "mmr-list"); listBox.setAttribute("aria-label", "Your MINDs");
  const list = h("ul", "mmr-list-ul");
  listBox.append(h("p", "mmr-list-h", "Your MINDs"), list);
  stage.append(canvas, hud, zoomBox, note, empty, tip, sheet, listBox);
  el.append(stage);

  // ---- data ----
  async function load(force) {
    if (st.loading || (!force && st.data && Date.now() - st.at < 60_000)) return;
    st.loading = true;
    try {
      const d = await json("/studio/mymind");
      st.data = { me: d.me || { username: "you", label: "Your MIND", active: true }, tenants: Array.isArray(d.tenants) ? d.tenants : [], hosted: !!d.hosted, at: d.at || Date.now() };
      st.error = d.error ? `MIND did not list your MINDs just now: ${d.error}` : "";
      st.at = Date.now();
      rebuild();
    } catch (e) { st.error = `Could not load your MINDs: ${String((e && e.message) || e).slice(0, 160)}`; if (!st.data) { st.data = { me: { username: "you", label: "Your MIND", active: true }, tenants: [], hosted: false, at: Date.now() }; rebuild(); } }
    finally { st.loading = false; paintChrome(); paint(); }
    if (!st.brainAt || Date.now() - st.brainAt > 300_000) void loadBrain();
  }
  async function loadBrain() {
    st.brainAt = Date.now();
    try { st.brain = await json("/studio/brain?mind=main&max=60"); st.cloud = brainCloud(st.brain, 60); }
    catch { st.brain = null; st.cloud = null; }
    paintChrome(); paint();
  }

  function rebuild() {
    const d = st.data;
    st.layout = ringLayout(d.tenants.length, phoneW() ? 0.66 : 1);
    st.items = st.layout.slots.map((s) => ({ ...s, t: s.i >= 0 ? d.tenants[s.i] : null, pal: s.i >= 0 ? palFor(d.tenants[s.i].username) : MM_PAL[5] }));
    st.clusters = new Map();
    for (const it of st.items) if (it.t) { const sp = clusterSpec(it.t.documents); st.clusters.set(it.t.username, { ...constellation(hashStr(it.t.username), sp.n), spec: sp, phase: (hashStr(it.t.username) % 628) / 100 }); }
    if (!st.user) refit();
    paintList();
  }

  // ---- the chrome around the canvas: HUD numbers, notes, the empty card, the list ----
  function paintChrome() {
    const d = st.data;
    if (!d) return;
    const tt = mymindTotals(d);
    kMinds.v.textContent = String(tt.minds);
    kDocs.v.textContent = tt.documents === null ? "—" : `${fmtDocs(tt.documents)}${tt.partial ? "+" : ""}`;
    kDocs.b.title = tt.documents === null ? "MIND has not reported document counts yet" : tt.partial ? "Only the MINDs that reported a count" : "Documents across every MIND";
    kToday.v.textContent = d.tenants.some((t) => typeof t.lastAt === "number") || typeof d.me.lastAt === "number" ? String(tt.today) : "—";
    kToday.b.classList.toggle("live", tt.today > 0);
    sub.textContent = tt.owned ? `${d.me.label || d.me.username} and the ${tt.owned} ${tt.owned === 1 ? "MIND" : "MINDs"} you own` : `${d.me.label || d.me.username}`;
    const nodes = st.cloud ? st.cloud.pts.length : 0;
    canvas.setAttribute("aria-label", `Your MIND${nodes ? ` with ${nodes} of its knowledge-graph nodes` : ""}, connected to ${tt.owned} ${tt.owned === 1 ? "MIND" : "MINDs"} you own.`);
    note.hidden = !st.error; note.textContent = st.error;
    empty.hidden = tt.owned > 0;
    if (!tt.owned) {
      const link = h("a", "mmr-link", "Open MIND"); link.href = MIND_URL; link.target = "_blank"; link.rel = "noopener";
      empty.replaceChildren(h("strong", "", "Just your MIND for now"),
        h("p", "", d.hosted
          ? "When you make another MIND (for a client, a team or a project) it shows up here, wired to yours, with its own graph."
          : "This Studio runs on this computer. On daebot.live, signed in with MIND, every MIND you own shows up here wired to yours. Make one for a client, a team or a project in MIND."),
        link);
    }
  }
  function paintList() {
    const d = st.data;
    const now = Date.now();
    const row = (t, me) => {
      const li = h("li", "");
      const b = h("button", "mmr-list-btn"); b.type = "button";
      b.append(h("span", "mmr-sw"), h("span", "mmr-list-l", t.label || t.username), h("span", "mmr-list-m", [docsLine(t.documents), typeof t.lastAt === "number" ? ago(t.lastAt) : ""].filter(Boolean).join(" · ")));
      b.firstChild.style.background = me ? "var(--o-led)" : palFor(t.username)[0];
      b.setAttribute("aria-label", `${me ? "Your MIND: " : ""}${mindSummary(t, ago, now)}`);
      b.addEventListener("click", () => openSheet(me ? "me" : t.username, true));
      b.addEventListener("focus", () => { st.hover = me ? "me" : t.username; paint(); });
      li.append(b); return li;
    };
    list.replaceChildren(row(d.me, true), ...d.tenants.map((t) => row(t, false)));
  }

  // ---- the side sheet ----
  function openSheet(key, fromList) {
    const d = st.data;
    if (!d) return;
    const me = key === "me";
    const t = me ? d.me : d.tenants.find((x) => x.username === key);
    if (!t) return;
    st.pick = key;
    const pal = me ? null : palFor(t.username);
    const head = h("div", "mmr-sheet-head");
    const sw = h("span", "mmr-sheet-sw"); sw.style.background = pal ? `linear-gradient(135deg, ${pal[3]}, ${pal[0]})` : "linear-gradient(135deg, var(--o-led), var(--o-led-2))";
    const id = h("div", "mmr-sheet-id");
    id.append(h("strong", "", t.label || t.username), h("span", "", `@${t.username}`));
    const x = h("button", "mmr-x", "×"); x.type = "button"; x.setAttribute("aria-label", "Close"); x.addEventListener("click", () => closeSheet(true));
    head.append(sw, id, x);
    const dl = h("dl", "mmr-stats");
    const stat = (k, v) => { const s = h("div", "mmr-stat"); s.append(h("dt", "", k), h("dd", "", v)); dl.append(s); };
    stat("Documents", typeof t.documents === "number" ? t.documents.toLocaleString("en-US") : "—");
    stat("Last update", typeof t.lastAt === "number" ? ago(t.lastAt) : "—");
    if (me && st.cloud) stat("Graph", `${st.cloud.total.toLocaleString("en-US")} nodes`);
    stat("Role", me ? "You" : "Owner");
    const tags = h("div", "mmr-tags");
    if (t.active) tags.append(h("span", "mmr-tag on", "Open in this Studio"));
    if (isFresh(t.lastAt)) tags.append(h("span", "mmr-tag fresh", "Updated today"));
    const act = h("div", "mmr-act");
    if (me) {
      if (ctx.openBrain) { const b = h("button", "sp-btn primary", "Explore your graph"); b.type = "button"; b.addEventListener("click", () => ctx.openBrain()); act.append(b); }
    } else if (!t.active) {
      const b = h("button", "sp-btn primary", "Open in Studio"); b.type = "button";
      b.addEventListener("click", () => void openInStudio(t, b));
      act.append(b);
    }
    const m = h("a", "sp-btn", "Open in MIND"); m.href = MIND_URL; m.target = "_blank"; m.rel = "noopener";
    act.append(m);
    const hint = h("p", "mmr-sheet-hint", me ? "Your own MIND: the graph floating over the core is its real knowledge graph." : t.active ? "This Studio is running as this MIND right now." : typeof t.documents === "number" ? "Its constellation grows with its documents. Open it in Studio to run its own bots." : "MIND has not reported its size yet, so its cluster is drawn small and without a number.");
    sheet.replaceChildren(head, tags, dl, act, hint);
    sheet.hidden = false;
    if (fromList) x.focus();
    paint();
  }
  function closeSheet(focusBack) {
    const was = st.pick;
    sheet.hidden = true; st.pick = null; paint();
    if (focusBack && was) { const btns = [...list.querySelectorAll("button")]; const i = was === "me" ? 0 : 1 + st.data.tenants.findIndex((t) => t.username === was); if (btns[i] && listBox.matches(":focus-within, :hover")) btns[i].focus(); }
  }
  el.addEventListener("keydown", (e) => { if (e.key === "Escape" && !sheet.hidden) { e.stopPropagation(); closeSheet(true); } });
  // Hosted: the same switch the account menu makes (POST /auth/switch; MIND checks the grant again). The desktop app opens the account in
  // a window of its own and never changes the account this app runs as.
  async function openInStudio(t, btn) {
    const desk = typeof window !== "undefined" && window.daebotDesktop && window.daebotDesktop.accounts;
    btn.disabled = true; btn.textContent = "Opening…";
    try {
      if (desk && typeof desk.open === "function") {
        const r = await desk.open(t.username);
        if (r && r.ok === false) throw new Error(r.error || "The desktop app could not open that account.");
        btn.disabled = false; btn.textContent = "Open in Studio"; return;
      }
      await json("/auth/switch", { method: "POST", body: JSON.stringify({ username: t.username }) });
      try { sessionStorage.removeItem("daebot:current"); sessionStorage.removeItem("daebot:bot"); localStorage.removeItem("daebot:inflight"); } catch { /* none */ }
      location.replace("/");
    } catch (e) {
      btn.disabled = false; btn.textContent = "Open in Studio";
      const msg = `Could not open ${t.label || t.username}: ${String((e && e.message) || e).slice(0, 140)}`;
      if (ctx.notify) ctx.notify(msg); else { note.textContent = msg; note.hidden = false; }
    }
  }

  // ---- view: fit, zoom, pan, pinch, hover and tap ----
  function refit() {
    if (!st.layout || !st.w) return;
    const phone = phoneW();
    st.view = fitView(layoutBounds(st.layout), st.w, st.h, phone ? 108 : 104, phone ? 10 : 30);
  }
  function zoomAt(f, sx = st.w / 2, sy = st.h / 2) {
    if (!st.view) return;
    const k = Math.max(0.15, Math.min(3.2, st.view.k * f)), r = k / st.view.k;
    st.view = { k, x: sx - (sx - st.view.x) * r, y: sy - (sy - st.view.y) * r };
    st.user = true; paint();
  }
  const local = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); const p = local(e); zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016)), p.x, p.y); }, { passive: false });
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture?.(e.pointerId);
    st.pointers.set(e.pointerId, local(e));
    if (st.pointers.size === 2) { const [a, b] = [...st.pointers.values()]; st.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: st.view.k }; st.drag = null; }
    else st.drag = { start: local(e), view: { ...st.view }, moved: false };
  });
  canvas.addEventListener("pointermove", (e) => {
    const p = local(e);
    if (st.pointers.has(e.pointerId)) st.pointers.set(e.pointerId, p);
    if (st.pinch && st.pointers.size === 2) {
      const [a, b] = [...st.pointers.values()];
      const f = Math.hypot(a.x - b.x, a.y - b.y) / (st.pinch.d || 1);
      zoomAt((st.pinch.k * f) / st.view.k, (a.x + b.x) / 2, (a.y + b.y) / 2);
      return;
    }
    if (st.drag) {
      const dx = p.x - st.drag.start.x, dy = p.y - st.drag.start.y;
      if (!st.drag.moved && Math.hypot(dx, dy) > 4) { st.drag.moved = true; stage.classList.add("dragging"); }
      if (st.drag.moved) { st.view = { ...st.drag.view, x: st.drag.view.x + dx, y: st.drag.view.y + dy }; st.user = true; paint(); }
      return;
    }
    const hit = hitTest(p);
    const key = hit ? hit.key : null;
    canvas.style.cursor = hit ? "pointer" : "";
    if (key !== st.hover) { st.hover = key; paint(); }
    if (hit && hit.tip) { tip.textContent = hit.tip; tip.style.left = `${Math.round(p.x + 14)}px`; tip.style.top = `${Math.round(p.y + 12)}px`; tip.hidden = false; } else tip.hidden = true;
  });
  const end = (e) => {
    const drag = st.drag;
    st.pointers.delete(e.pointerId);
    if (st.pointers.size < 2) st.pinch = null;
    stage.classList.remove("dragging");
    st.drag = null;
    if (e.type === "pointerup" && drag && !drag.moved) {
      const hit = hitTest(local(e));
      if (hit && hit.key === "more") { const first = st.items.find((x) => x.kind === "bead"); if (first) { st.user = true; st.view = { ...st.view }; zoomAt(1.6, st.view.x + first.x * st.view.k, st.view.y + first.y * st.view.k); } focusList(); }
      else if (hit) openSheet(hit.key, false);
      else if (!sheet.hidden) closeSheet(false);
    }
  };
  canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("pointerleave", () => { tip.hidden = true; if (st.hover && !st.drag) { st.hover = null; paint(); } });
  function focusList() { const b = list.querySelector("button"); if (b) b.focus(); }

  /** What sits under a screen point: the core, a slab (its top or its cluster), a bead or the +N hub. Front-most first. */
  function hitTest(p) {
    if (!st.view) return null;
    const { k, x: ox, y: oy } = st.view;
    const wx = (p.x - ox) / k, wy = (p.y - oy) / k;
    const sorted = [...st.items].sort((a, b) => b.y - a.y);
    for (const it of sorted) {
      if (it.kind === "platform") {
        const s = 64 * it.scale, c = st.clusters.get(it.t.username), cr = c ? c.spec.r : 20, cz = 40 * it.scale + cr + 18;
        if (Math.abs(wx - it.x) / s + Math.abs(wy - it.y) / (s * ISO) <= 1.1 || Math.hypot(wx - it.x, wy - (it.y - cz)) < cr + 12 || (Math.abs(wx - it.x) < 60 * it.scale && wy > it.y && wy < it.y + 56)) return { key: it.t.username };
      } else if (Math.hypot((wx - it.x) * k, (wy - it.y) * k) < 12) {
        return it.kind === "more" ? { key: "more", tip: `${st.layout.more} more MINDs: use the list to reach them` } : { key: it.t.username, tip: [it.t.label, docsLine(it.t.documents)].filter(Boolean).join(" · ") };
      }
    }
    if (Math.abs(wx) / 190 + Math.abs(wy + 10) / (190 * ISO) <= 1.05 || Math.hypot(wx, wy + 250) < 170) return { key: "me" };
    return null;
  }

  // ---- drawing ----
  const cssVar = (cs, n, fb) => (cs.getPropertyValue(n) || "").trim() || fb;
  function colours() {
    const host = ctx.section || el;
    const theme = (host.dataset && host.dataset.office) || "dark";
    if (st.col && st.theme === theme) return st.col;
    const cs = getComputedStyle(host);
    st.theme = theme;
    st.col = {
      light: theme === "light", ink: cssVar(cs, "--o-ink", "#f6ead8"), ink3: cssVar(cs, "--o-ink-3", "#8f8573"), panel: cssVar(cs, "--o-panel", "rgba(24,21,18,.94)"),
      line: cssVar(cs, "--o-line-2", "rgba(246,234,216,.16)"), led: cssVar(cs, "--o-led", "#ffd25a"), dots: cssVar(cs, "--o-dots", "rgba(246,234,216,.06)"),
      bt: cssVar(cs, "--o-brain-t", "#2b2723"), bl: cssVar(cs, "--o-brain-l", "#1f1c19"), br: cssVar(cs, "--o-brain-r", "#171512"), shadow: cssVar(cs, "--o-shadow", "rgba(0,0,0,.62)"),
      sans: cs.fontFamily || "system-ui, sans-serif",
    };
    return st.col;
  }
  function resize() {
    const r = stage.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width)), hh = Math.max(1, Math.round(r.height)), dpr = Math.min(2.5, window.devicePixelRatio || 1);
    if (w === st.w && hh === st.h && dpr === st.dpr) return;
    const was = phoneW();
    st.w = w; st.h = hh; st.dpr = dpr;
    if (st.data && was !== phoneW()) rebuild();
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hh * dpr);
    canvas.style.width = `${w}px`; canvas.style.height = `${hh}px`;
    if (!st.user) refit();
    paint();
  }
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => resize()) : null;
  if (ro) ro.observe(stage);

  function paint() { if (!st.raf && st.on) draw(performance.now()); }
  function loop(ts) { st.raf = 0; if (!st.on || doc.visibilityState === "hidden") return; draw(ts); if (!reduced()) st.raf = requestAnimationFrame(loop); }
  function start() { if (!st.raf && st.on && doc.visibilityState !== "hidden") st.raf = requestAnimationFrame(loop); }
  function stop() { if (st.raf) cancelAnimationFrame(st.raf); st.raf = 0; }
  doc.addEventListener("visibilitychange", () => { if (doc.visibilityState === "hidden") stop(); else if (st.on) { start(); void load(false); } });

  const rgba = (hex, a) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); if (!m) return hex; const n = parseInt(m[1], 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  /** An isometric slab: a diamond top face (half-diagonal s) over two sides d deep, with a soft shadow and a rim. */
  function slab(g, cx, cy, s, d, top, left, right, opts = {}) {
    const hy = s * ISO;
    g.fillStyle = opts.shadow; g.beginPath(); g.ellipse(cx, cy + d + hy * 0.35, s * 1.08, hy * 0.9, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = left; g.beginPath(); g.moveTo(cx - s, cy); g.lineTo(cx, cy + hy); g.lineTo(cx, cy + hy + d); g.lineTo(cx - s, cy + d); g.closePath(); g.fill();
    g.fillStyle = right; g.beginPath(); g.moveTo(cx + s, cy); g.lineTo(cx, cy + hy); g.lineTo(cx, cy + hy + d); g.lineTo(cx + s, cy + d); g.closePath(); g.fill();
    const grad = g.createLinearGradient(cx - s, cy - hy, cx + s, cy + hy);
    grad.addColorStop(0, opts.sheen || top); grad.addColorStop(1, top);
    g.fillStyle = grad; g.beginPath(); g.moveTo(cx, cy - hy); g.lineTo(cx + s, cy); g.lineTo(cx, cy + hy); g.lineTo(cx - s, cy); g.closePath(); g.fill();
    g.strokeStyle = opts.rim || "rgba(255,255,255,.22)"; g.lineWidth = opts.rimW || 1.2; g.stroke();
    if (opts.grid) {
      g.strokeStyle = opts.grid; g.lineWidth = 0.8; g.beginPath();
      for (let i = 1; i < 4; i++) {
        const f = i / 4;
        g.moveTo(cx - s + s * f, cy - hy * f); g.lineTo(cx + s * f, cy + hy - hy * f);
        g.moveTo(cx + s - s * f, cy - hy * f); g.lineTo(cx - s * f, cy + hy - hy * f);
      }
      g.stroke();
    }
  }
  /** A cluster of points over (cx, groundY - z), turned by angle a about the vertical. */
  function cluster(g, pts, edges, cx, cy, R, a, col, opts = {}) {
    const ca = Math.cos(a), sa = Math.sin(a);
    const P = pts.map((p) => { const x = p.x * ca - p.z * sa, z = p.x * sa + p.z * ca; return { sx: cx + x * R, sy: cy - p.y * R + z * R * ISO * 0.55, depth: z, w: p.w, p }; });
    g.lineWidth = opts.lineW || 0.8;
    g.strokeStyle = rgba(col, opts.edgeA ?? 0.38);
    g.beginPath();
    for (const [i, j] of edges) { const A = P[i], B = P[j]; if (!A || !B) continue; g.moveTo(A.sx, A.sy); g.lineTo(B.sx, B.sy); }
    g.stroke();
    const order = P.map((q, i) => i).sort((i, j) => P[i].depth - P[j].depth);
    for (const i of order) {
      const q = P[i], r = (opts.dot || 2.2) * q.w * (1 + q.depth * 0.18), fade = 0.55 + 0.45 * (q.depth + 1) / 2;
      if (opts.glow) { g.fillStyle = rgba(col, 0.16 * fade); g.beginPath(); g.arc(q.sx, q.sy, r * 3.2, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = q.p.hub ? (opts.hubCol || "#ffffff") : rgba(col, fade);
      g.beginPath(); g.arc(q.sx, q.sy, r, 0, Math.PI * 2); g.fill();
    }
    return P;
  }
  /** A label pill in screen space; returns its box (or null when it would sit on one already drawn). */
  function pill(g, C, sx, sy, text, sub, boxes, force, accent) {
    g.font = `600 12px ${C.sans}`;
    const tw = g.measureText(text).width;
    g.font = `600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace`;
    const sw = sub ? g.measureText(sub).width + 8 : 0;
    const w = Math.round(tw + sw + (accent ? 30 : 20)), hh = 22, x = Math.round(Math.max(6, Math.min(st.w - w - 6, sx - w / 2))), y = Math.round(sy);
    const box = { x: x - 3, y: y - 3, w: w + 6, h: hh + 6 };
    if (!force && boxes.some((b) => b.x < box.x + box.w && box.x < b.x + b.w && b.y < box.y + box.h && box.y < b.y + b.h)) return null;
    boxes.push(box);
    g.fillStyle = C.panel; g.strokeStyle = accent && accent.ring ? accent.ring : C.line; g.lineWidth = accent && accent.ring ? 1.5 : 1;
    g.beginPath(); g.roundRect(x, y, w, hh, 11); g.fill(); g.stroke();
    let tx = x + 10;
    if (accent) { g.fillStyle = accent.dot; g.beginPath(); g.arc(x + 13, y + hh / 2, 4, 0, Math.PI * 2); g.fill(); tx = x + 22; }
    g.fillStyle = C.ink; g.font = `600 12px ${C.sans}`; g.textBaseline = "middle"; g.fillText(text, tx, y + hh / 2 + 0.5);
    if (sub) { g.fillStyle = C.ink3; g.font = `600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace`; g.fillText(sub, tx + tw + 8, y + hh / 2 + 0.5); }
    return box;
  }
  const short = (s, n = 22) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

  function draw(ts) {
    const g = canvas.getContext("2d");
    if (!g || !st.view || !st.data) return;
    const C = colours(), still = reduced(), t = still ? 0 : ts / 1000, now = Date.now();
    const { k, x: ox, y: oy } = st.view, dpr = st.dpr;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height);
    g.setTransform(dpr * k, 0, 0, dpr * k, dpr * ox, dpr * oy);
    const add = C.light ? "source-over" : "lighter";

    // the floor: an iso dot grid that fades out from the core, and the core's glow
    const span = BEAD_R + 200;
    g.fillStyle = C.dots;
    for (let u = -span; u <= span; u += 60) for (let v = -span; v <= span; v += 60) {
      const x = (u - v) * 0.5, y = (u + v) * 0.5 * ISO; const r2 = (x * x + (y / ISO) * (y / ISO)) / (span * span);
      if (r2 > 0.8) continue; g.globalAlpha = 1 - r2 / 0.8; g.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
    }
    g.globalAlpha = 1;
    const glow = g.createRadialGradient(0, 0, 10, 0, 0, 520);
    glow.addColorStop(0, rgba(C.led.startsWith("#") ? C.led : "#ffd25a", C.light ? 0.2 : 0.13)); glow.addColorStop(1, "rgba(0,0,0,0)");
    g.save(); g.scale(1, ISO); g.fillStyle = glow; g.beginPath(); g.arc(0, 0, 520, 0, Math.PI * 2); g.fill(); g.restore();
    // the orbit tracks of the rings in use
    g.lineWidth = 1 / k; g.setLineDash([3 / k, 7 / k]); g.strokeStyle = C.line;
    for (const R of [RINGS[0].r, RINGS[1].r, BEAD_R].slice(0, st.layout.rings)) { g.beginPath(); g.ellipse(0, 0, R * st.layout.sq, R * ISO, 0, 0, Math.PI * 2); g.stroke(); }
    g.setLineDash([]);

    // conduits: from the core's rim to every tenant, a wide dim walkway with a bright core line, then the pulses running in to your MIND
    const hot = st.hover || st.pick;
    for (const it of st.items) {
      if (it.kind === "more") continue;
      const ang = Math.atan2(it.gy, it.gx), r0 = 150;
      const ax = r0 * Math.cos(ang) * Math.max(0.8, st.layout.sq), ay = r0 * Math.sin(ang) * ISO, bx = it.x, by = it.y;
      const bend = 0.18, mx = (ax + bx) / 2 - (by - ay) * bend, my = (ay + by) / 2 + (bx - ax) * bend * ISO;
      const on = hot && it.t && hot === it.t.username, col = it.pal[3];
      g.strokeStyle = rgba(col, on ? 0.34 : it.kind === "bead" ? 0.06 : 0.12); g.lineWidth = it.kind === "bead" ? 3 : on ? 12 : 9;
      g.beginPath(); g.moveTo(ax, ay); g.quadraticCurveTo(mx, my, bx, by); g.stroke();
      g.strokeStyle = rgba(col, on ? 0.95 : it.kind === "bead" ? 0.18 : 0.42); g.lineWidth = on ? 1.8 : 1;
      g.beginPath(); g.moveTo(ax, ay); g.quadraticCurveTo(mx, my, bx, by); g.stroke();
      const plan = pulsePlan(it.t && it.t.lastAt, now);
      if (it.kind === "bead" && plan.n === 1) continue;
      const n = it.kind === "bead" ? 1 : plan.n, phase = (hashStr(it.t ? it.t.username : "x") % 1000) / 1000;
      g.globalCompositeOperation = add;
      for (let p = 0; p < n; p++) {
        const f = still ? (p + 0.5) / n : (t * plan.speed * (on ? 1.6 : 1) + phase + p / n) % 1;
        for (let tr = 0; tr < (still ? 1 : 4); tr++) {
          const ff = 1 - Math.max(0, f - tr * 0.018), u = 1 - ff; // from the tenant (f = 0) in to the core (f = 1)
          const qx = u * u * bx + 2 * u * ff * mx + ff * ff * ax, qy = u * u * by + 2 * u * ff * my + ff * ff * ay;
          const a = plan.alpha * (1 - tr * 0.24) * Math.sin(Math.PI * Math.min(1, Math.max(0, f))) ** 0.5;
          g.fillStyle = rgba(col, a * 0.35); g.beginPath(); g.arc(qx, qy, (it.kind === "bead" ? 3 : 6) - tr, 0, Math.PI * 2); g.fill();
          g.fillStyle = rgba("#ffffff", a * 0.9); g.beginPath(); g.arc(qx, qy, (it.kind === "bead" ? 1.2 : 2.2) - tr * 0.3, 0, Math.PI * 2); g.fill();
        }
      }
      g.globalCompositeOperation = "source-over";
    }

    // everything that stands on the floor, back to front: the core, the slabs with their clusters, the beads
    const labels = [];
    const scene = [...st.items.map((it) => ({ y: it.y, it })), { y: 0, core: true }].sort((a, b) => a.y - b.y);
    for (const s of scene) {
      if (s.core) { drawCore(g, C, t, still, labels); continue; }
      const it = s.it;
      if (it.kind === "bead" || it.kind === "more") {
        const on = hot && it.t && hot === it.t.username;
        g.fillStyle = rgba(it.pal[3], 0.22); g.beginPath(); g.ellipse(it.x, it.y, 13, 13 * ISO, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = it.kind === "more" ? C.led : on ? "#ffffff" : it.pal[0]; g.beginPath(); g.arc(it.x, it.y - 5, it.kind === "more" ? 9 : on ? 6 : 4.5, 0, Math.PI * 2); g.fill();
        if (it.kind === "more") labels.push({ sx: ox + it.x * k, sy: oy + (it.y + 10) * k, text: `+${st.layout.more}`, sub: "more", force: true, accent: { dot: C.led } });
        else if (on) labels.push({ sx: ox + it.x * k, sy: oy + (it.y + 8) * k, text: short(it.t.label || it.t.username), sub: docsLine(it.t.documents), force: true, accent: { dot: it.pal[0] } });
        continue;
      }
      const tn = it.t, on = hot === tn.username, sel = st.pick === tn.username, sc = it.scale, s0 = 64 * sc, d0 = 16 * sc, lift = on ? 5 : 0;
      const [top, left, right, gl] = it.pal;
      if (tn.active) { const pr = still ? 1 : 1 + 0.06 * Math.sin(t * 2.4); g.strokeStyle = rgba(C.led.startsWith("#") ? C.led : "#ffd25a", 0.85); g.lineWidth = 2; g.beginPath(); g.ellipse(it.x, it.y + d0 * 0.5, s0 * 1.35 * pr, s0 * 1.35 * ISO * pr, 0, 0, Math.PI * 2); g.stroke(); }
      slab(g, it.x, it.y - lift, s0, d0, top, left, right, { shadow: C.shadow, sheen: rgba(gl, 0.95), rim: on || sel ? "rgba(255,255,255,.75)" : "rgba(255,255,255,.24)", rimW: on || sel ? 2 : 1.2, grid: "rgba(255,255,255,.16)" });
      const c = st.clusters.get(tn.username), R = c.spec.r * (0.9 + 0.25 * sc), cz = 30 * sc + R + 16 + lift;
      // the light beam from the slab up to its cluster
      const beam = g.createLinearGradient(0, it.y - lift, 0, it.y - cz);
      beam.addColorStop(0, rgba(gl, 0.5)); beam.addColorStop(1, rgba(gl, 0));
      g.fillStyle = beam; g.beginPath(); g.moveTo(it.x - 5 * sc, it.y - lift); g.lineTo(it.x + 5 * sc, it.y - lift); g.lineTo(it.x + 1.5, it.y - cz); g.lineTo(it.x - 1.5, it.y - cz); g.closePath(); g.fill();
      g.globalCompositeOperation = add;
      const breathe = still ? 1 : 1 + 0.03 * Math.sin(t * 1.3 + c.phase);
      cluster(g, c.pts, c.edges, it.x, it.y - cz, R * breathe, c.phase + t * (isFresh(tn.lastAt, now) ? 0.45 : 0.22), C.light ? left : gl, { glow: true, dot: 1.7 + 0.5 * sc, edgeA: on ? 0.75 : C.light ? 0.6 : 0.4, hubCol: C.light ? top : "#ffffff" });
      g.globalCompositeOperation = "source-over";
      const showLabel = it.ring === 1 || k >= 0.62 || on || sel || tn.active;
      if (showLabel) labels.push({ sx: ox + it.x * k, sy: oy + (it.y + s0 * ISO + d0 + 8) * k, text: short(tn.label || tn.username), sub: docsLine(tn.documents), force: on || sel, pri: (tn.active ? 4 : 0) + (on || sel ? 8 : 0) + (isFresh(tn.lastAt, now) ? 2 : 0) + (it.ring === 1 ? 1 : 0), accent: { dot: top, ring: tn.active ? C.led : on || sel ? "rgba(255,255,255,.55)" : "" } });
    }

    // labels last, in screen space at a fixed size, the important ones first so a crowded ring never covers them
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const boxes = [];
    labels.sort((a, b) => (b.force ? 100 : b.pri || 0) - (a.force ? 100 : a.pri || 0));
    for (const L of labels) pill(g, C, L.sx, L.sy, L.text, L.sub, boxes, L.force, L.accent);
  }

  /** Your MIND: a two-tier core (the workers floor's Brain slab), its real graph turning above it, and its name plate. */
  function drawCore(g, C, t, still, labels) {
    const { k, x: ox, y: oy } = st.view;
    const me = st.data.me, on = st.hover === "me" || st.pick === "me";
    const led = C.led.startsWith("#") ? C.led : "#ffd25a";
    slab(g, 0, 0, 190, 34, C.bt, C.bl, C.br, { shadow: C.shadow, rim: on ? rgba(led, 0.9) : "rgba(255,255,255,.14)", rimW: on ? 2 : 1.2, grid: C.light ? "rgba(20,18,17,.08)" : "rgba(255,255,255,.06)" });
    slab(g, 0, -22, 128, 22, C.bt, C.bl, C.br, { shadow: "rgba(0,0,0,0)", sheen: C.light ? "#f1e7d6" : "#3a342d", rim: rgba(led, on ? 1 : 0.55), rimW: 1.6 });
    // concentric rings of light on the top tier, slowly spreading
    g.save(); g.translate(0, -22); g.scale(1, ISO);
    for (let i = 0; i < 3; i++) {
      const f = still ? (i + 1) / 4 : ((t * 0.18 + i / 3) % 1);
      g.strokeStyle = rgba(led, (1 - f) * (C.light ? 0.45 : 0.55)); g.lineWidth = 1.4; g.beginPath(); g.arc(0, 0, 20 + f * 95, 0, Math.PI * 2); g.stroke();
    }
    g.restore();
    if (me.active !== false) { g.fillStyle = rgba(led, 0.9); g.beginPath(); g.ellipse(0, -22, 7, 7 * ISO, 0, 0, Math.PI * 2); g.fill(); }
    // the graph over the core
    const cz = 196, R = 140;
    const beam = g.createLinearGradient(0, -22, 0, -cz);
    beam.addColorStop(0, rgba(led, C.light ? 0.4 : 0.32)); beam.addColorStop(1, rgba(led, 0));
    g.fillStyle = beam; g.beginPath(); g.moveTo(-26, -22); g.lineTo(26, -22); g.lineTo(6, -cz); g.lineTo(-6, -cz); g.closePath(); g.fill();
    const cloud = st.cloud && st.cloud.pts.length ? st.cloud : null;
    const fallback = st.fallback || (st.fallback = constellation(hashStr(me.username || "me"), 34));
    const a = still ? 0.6 : t * 0.07, breathe = still ? 1 : 1 + 0.025 * Math.sin(t * 0.9);
    // a soft sphere of light the graph floats in
    const halo = g.createRadialGradient(0, -cz, 8, 0, -cz, R * 1.25);
    halo.addColorStop(0, rgba(led, C.light ? 0.28 : 0.2)); halo.addColorStop(0.6, rgba(led, C.light ? 0.1 : 0.06)); halo.addColorStop(1, rgba(led, 0));
    g.fillStyle = halo; g.beginPath(); g.arc(0, -cz, R * 1.25, 0, Math.PI * 2); g.fill();
    g.globalCompositeOperation = C.light ? "source-over" : "lighter";
    const P = cluster(g, cloud ? cloud.pts : fallback.pts, cloud ? cloud.edges : fallback.edges, 0, -cz, R * breathe, a, C.light ? "#b07800" : led, { glow: true, dot: 3.1, lineW: 1.1, edgeA: on ? 0.7 : C.light ? 0.5 : 0.42, hubCol: C.light ? "#141211" : "#ffffff" });
    g.globalCompositeOperation = "source-over";
    // hub names, front-most only, when there is room to read them
    if (cloud && k >= 0.45) {
      for (const q of P.filter((x) => x.p.hub && x.depth > -0.2).slice(0, 6)) labels.push({ sx: ox + q.sx * k + 8, sy: oy + q.sy * k - 9, text: short(q.p.id, 18), sub: "", pri: 3, hubTag: true });
    }
    const docs = docsLine(me.documents);
    labels.push({ sx: ox, sy: oy + (190 * ISO + 6) * k, text: me.label || me.username || "Your MIND", sub: docs || (cloud ? `${cloud.total.toLocaleString("en-US")} nodes` : ""), force: true, accent: { dot: led, ring: me.active !== false ? led : "" } });
  }

  function show(on) {
    st.on = !!on;
    if (!st.on) { stop(); tip.hidden = true; return; }
    resize();
    void load(false);
    start();
    paint();
  }
  return { el, show, refresh: () => load(true), state: st };
}
