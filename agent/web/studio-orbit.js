// Daebot Studio Overview (Dec 2026): the whole team around its MIND. Your knowledge graph is the lit core in the middle, departments are
// sectors of the disc round it, and every bot is joined to the core by a line of light. The disc opens flat, tilts into 3D and settles;
// drag turns it, the wheel or a pinch zooms, a tap on a bot turns the disc to it and opens its panel.
// Every light means something: core lights are MIND nodes, the sparks round a bot are its reports, a bright line means it reported today,
// and a pulse is one report filed today or a job running now. Nothing moves to look busy. DOM only: no innerHTML.
// Pure helpers (discLayout, project, pulsePlan, greeting) are exported for tests.

import { dutyOf, onCall, dayLine, upcoming, clockText, whenText, nextText, tickText, nb, DUTY_WORD } from "./studio-hq.js";

const TAU = Math.PI * 2, FRONT = Math.PI / 2;
export const SCENE_KEY = "daebot.studio.scene";
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, k) => a + (b - a) * k;
const easeOut = (k) => 1 - Math.pow(1 - clamp(k, 0, 1), 4);
const easeIO = (k) => { k = clamp(k, 0, 1); return k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };

/** Daebot is a company OS once people share the office, and a personal OS for one person. */
export const osKind = (people = []) => (people.some((p) => p && p.teammate) ? "Your company OS" : "Your personal OS");
export function greeting(at) { const x = new Date(at).getHours(); return x < 5 ? "Good evening" : x < 12 ? "Good morning" : x < 18 ? "Good afternoon" : "Good evening"; }

/**
 * Where everything sits on the unit disc: departments are sectors (wider for more bots), the main Daebot sits on the inner ring in front.
 * Returns { bots: Map id -> { a, r, dept }, sectors: [{ slug, name, palette, a0, a1, mid, n }] }.
 */
export function discLayout(v) {
  const bots = new Map(), sectors = [];
  const all = ((v && v.bots) || []), known = new Set(all.map((b) => b.id));
  if (known.has("main")) bots.set("main", { a: FRONT, r: .5, dept: "manager-office" });
  const depts = ((v && v.departments) || []).map((d) => ({ d, ids: (d.bots || []).filter((id) => id !== "main" && known.has(id)) })).filter((x) => x.ids.length);
  const placed = new Set(depts.flatMap((x) => x.ids));
  const loose = all.filter((b) => b.id !== "main" && !placed.has(b.id)).map((b) => b.id);
  if (loose.length) depts.push({ d: { slug: "team", name: "Team", palette: "indigo" }, ids: loose });
  const total = depts.reduce((s, x) => s + x.ids.length, 0);
  if (!total) return { bots, sectors };
  const gap = depts.length > 1 ? Math.min(.16, .9 / depts.length) : 0;
  const room = TAU - gap * depts.length, rings = total > 34 ? 3 : total > 15 ? 2 : 1;
  // every sector gets a base share, then more by size, so one bot still has room for its name
  const weight = (n) => n + .55, sum = depts.reduce((s, x) => s + weight(x.ids.length), 0);
  let a = -FRONT - (room * weight(depts[0].ids.length)) / sum / 2;
  for (const { d, ids } of depts) {
    const w = (room * weight(ids.length)) / sum;
    sectors.push({ slug: d.slug, name: d.name, palette: d.palette || "indigo", a0: a, a1: a + w, mid: a + w / 2, n: ids.length });
    ids.forEach((id, i) => { const r = rings === 1 ? .88 : .95 - (i % rings) * (rings === 2 ? .2 : .16); bots.set(id, { a: a + (w * (i + .5)) / ids.length, r, dept: d.slug }); });
    a += w + gap;
  }
  // turn the whole ring so the main Daebot, in front, has the widest opening behind it
  const angles = [...bots].filter(([id]) => id !== "main").map(([, p]) => p.a), off = (x) => Math.abs(((x - FRONT + Math.PI) % TAU + TAU) % TAU - Math.PI);
  let turn = 0, best = -1;
  if (known.has("main")) for (let i = -30; i <= 30; i++) { const d = i * .02, m = Math.min(...angles.map((x) => off(x + d))) - Math.abs(d) * .05; if (m > best + 1e-9) { best = m; turn = d; } }
  if (total <= 2) turn = -.3 - bots.get(depts[0].ids[0]).a; // one or two bots stand beside the MIND, not behind it
  for (const [id, p] of bots) if (id !== "main") p.a += turn;
  for (const s of sectors) { s.a0 += turn; s.a1 += turn; s.mid += turn; }
  return { bots, sectors };
}

/** A bot's angle on the disc right now. The main Daebot does not turn with the ring: it stays front centre, so nothing covers the MIND. */
export const angleOf = (at, id, yaw) => (id === "main" ? FRONT - yaw : at.a);

/** A point on the disc to the screen: yaw round the axis, tilt (pitch 90 deg = straight down), then perspective. depth grows toward the viewer. */
export function project(p, cam) {
  const c = Math.cos(cam.yaw), s = Math.sin(cam.yaw);
  const x = p.x * c - p.z * s, z = p.x * s + p.z * c;
  const sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch);
  const y2 = z * sp - p.y * cp, depth = z * cp + p.y * sp;
  const k = cam.dist / (cam.dist - depth);
  return { x: cam.cx + x * k * cam.scale, y: cam.cy + y2 * k * cam.scale, k, depth };
}

/** What a new team can be asked first. Each one is something a bot can do with your MIND and the web, with nothing else connected. */
export const FIRST_JOBS = ["Every weekday at 8 AM, tell me what needs my attention today", "Research my three closest competitors and what they changed this month", "Every Friday at 4 PM, sum up what got done this week"];

/** Phone: the turn that puts a picked bot at one side of the MIND with no other bot at the very front, where the task box would hide its name. */
export function sideYaw(layout, id) {
  const at = layout.bots.get(id), others = [...layout.bots].filter(([k]) => k !== id && k !== "main").map(([, p]) => p.a);
  let best = -.3 - at.a, most = -1;
  for (let i = 0; i <= 26; i++) for (const spot of [-1 + i * .05, Math.PI + 1 - i * .05]) {
    const yaw = spot - at.a, clear = others.length ? Math.min(...others.map((a) => Math.acos(clamp(Math.cos(a + yaw - FRONT), -1, 1)))) : 1;
    const score = Math.min(clear, .6) - Math.abs(Math.sin(spot) + .3) * .05; if (score > most + 1e-9) { most = score; best = yaw; }
  }
  return best;
}

/** The pulses to play: one per report filed to MIND today (oldest first), then every job running now. Never anything else. */
export function pulsePlan(v, now = Date.now()) {
  const d0 = new Date(now); d0.setHours(0, 0, 0, 0);
  const since = (v && v.today && v.today.since) || d0.getTime();
  const filed = ((v && v.results) || []).filter((r) => r.status === "ok" && r.filed && r.at >= since).sort((a, b) => a.at - b.at).slice(-12).map((r) => r.bot);
  return { filed, running: ((v && v.bots) || []).filter((b) => b.status === "working").map((b) => b.id) };
}

/**
 * The raised hand under a bot that waits on you (Anthony, Jan 1 2027: "it's supposed to have that underneath... a little hand raised").
 * It shows whenever the bot is blocked or has something in Needs you, at every size and on a phone, not only on hover.
 * Returns null when nothing waits, else { label, title, count }.
 */
export function handFor(b, needs, duty) {
  if (!b) return null;
  const mine = (needs || []).filter((n) => n && n.bot === b.id);
  if (!mine.length && duty !== "blocked" && b.status !== "blocked") return null;
  const count = mine.length;
  return { count, label: count > 1 ? `${count} need you` : "Needs you", title: (mine[0] && mine[0].title) || "Waiting for your answer" };
}

/** The hand icon, drawn as SVG (no innerHTML): an open palm raised. */
function handIcon() {
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("width", "14"); svg.setAttribute("height", "14"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("class", "orb-hand-i");
  path.setAttribute("d", "M18 11V6a2 2 0 0 0-4 0v0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15");
  for (const [k, v] of [["fill", "none"], ["stroke", "currentColor"], ["stroke-width", "2"], ["stroke-linecap", "round"], ["stroke-linejoin", "round"]]) path.setAttribute(k, v);
  svg.append(path); return svg;
}

function hash(s) { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return x >>> 0; }
const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const mixc = (a, b, k) => a.map((x, i) => Math.round(lerp(x, b[i], k)));
const css = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

export function createOrbit({ h, avatarFor, safeColor, openReport, openBot, openNeeds, openRoom, openBrain, sendTask, now = () => Date.now() }) {
  const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const root = h("section", "orb"); root.setAttribute("aria-label", "Overview: your team around your MIND");
  const canvas = h("canvas", "orb-gl"); canvas.setAttribute("aria-hidden", "true");
  const layer = h("div", "orb-layer");
  const stage = h("div", "orb-stage"); stage.append(canvas, layer);
  const head = h("header", "orb-head");
  const hello = h("h2", "", ""), day = h("p", "orb-day"); day.setAttribute("role", "status"); const os = h("p", "orb-os"); head.append(os, hello, day);
  const panel = h("aside", "orb-panel"); panel.setAttribute("aria-label", "Details");
  const tools = h("div", "orb-tools");
  const btn = (cls, text, label, fn) => { const b = h("button", cls, text); b.type = "button"; if (label) { b.setAttribute("aria-label", label); b.title = label; } b.addEventListener("click", fn); return b; };

  let scene = "dark"; try { if (localStorage.getItem(SCENE_KEY) === "light") scene = "light"; } catch { /* per viewer */ }
  const paintScene = () => { root.dataset.scene = scene; draw(); };
  const find = h("input", "orb-find"); find.type = "search"; find.placeholder = "Find a bot"; find.setAttribute("aria-label", "Find a bot"); find.autocomplete = "off";
  const matches = () => { const q = find.value.trim().toLowerCase(); return q ? view.bots.filter((b) => `${b.name} ${b.purpose || ""}`.toLowerCase().includes(q)).sort((a, b) => b.name.toLowerCase().includes(q) - a.name.toLowerCase().includes(q)) : []; };
  find.addEventListener("input", () => { const m = new Set(matches().map((b) => b.id)); for (const [id, p] of pods) p.el.classList.toggle("miss", !!find.value.trim() && !m.has(id)); wake(); });
  find.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); const m = matches()[0]; if (m) { find.value = ""; for (const p of pods.values()) p.el.classList.remove("miss"); select(m.id); } } else if (e.key === "Escape") { find.value = ""; for (const p of pods.values()) p.el.classList.remove("miss"); } });
  tools.append(find, btn("orb-tool sq", "\u2212", "Zoom out", () => zoomBy(1 / 1.2)), btn("orb-tool sq", "+", "Zoom in", () => zoomBy(1.2)), btn("orb-tool", "Reset", "Back to the whole team", () => { select(""); goal.zoom = 1; goal.yaw = nearest(0); goal.pitch = tilt(); glideTo(); wake(); }));

  // One box to type in: it goes to the bot you picked, or to your main Daebot.
  const ask = h("form", "orb-ask"), askIn = h("textarea", ""), askBtn = h("button", "", "Send"), askSay = h("span", "orb-ask-say"); askBtn.type = "submit"; askSay.setAttribute("role", "status");
  // the box grows with what is in it, up to four lines; Enter sends, Shift+Enter starts a new line
  const fitAsk = () => { askIn.style.height = "38px"; if (askIn.value) askIn.style.height = `${Math.min(104, Math.max(38, askIn.scrollHeight))}px`; };
  askIn.rows = 1; askIn.addEventListener("input", fitAsk);
  askIn.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask.requestSubmit(); } });
  askIn.maxLength = 4000; askIn.autocomplete = "off"; ask.append(askIn, askBtn, askSay);
  const askTarget = () => (view && view.bots.find((b) => b.id === (sel || "main"))) || { id: "main", name: "Daebot" };
  const paintAsk = () => { const t = askTarget(); askIn.placeholder = t.id === "main" ? "Give your team a task" : `Give ${t.name} a task`; askIn.setAttribute("aria-label", askIn.placeholder); };
  ask.addEventListener("submit", async (e) => {
    e.preventDefault(); const text = askIn.value.trim(), t = askTarget(); if (!text || askBtn.disabled) return;
    askBtn.disabled = true; askSay.textContent = "Sending";
    try { await sendTask(t.id, text); askIn.value = ""; fitAsk(); askSay.textContent = `${t.name} has it.`; }
    catch (err) { askSay.textContent = `Not sent. ${(err && err.message) || "Try again."}`; }
    askBtn.disabled = false; setTimeout(() => { askSay.textContent = ""; }, 6000);
  });
  root.append(stage, head, tools, panel, ask);

  // ---- state ----
  const PITCH = .66, tilt = () => (phone ? 1.3 : PITCH);
  let view = null, sel = "", layout = { bots: new Map(), sectors: [] }, graph = null, core = [], coreEdges = [], plan = { filed: [], running: [] }, panelSig = "", podSig = "", phone = false;
  const pods = new Map(), deptEls = new Map();
  const cam = { yaw: -.5, pitch: 1.5, zoom: .72, dist: 3.4, cx: 0, cy: 0, scale: 1 }, goal = { yaw: 0, pitch: PITCH, zoom: 1 };
  let W = 0, H = 0, raf = 0, t0 = 0, last = 0, drag = null, touched = 0, opened = false, tiltWas = false, hoverId = "";
  // a turn the eye can follow: it eases in and out over about a second, and names step out of the way while it runs
  let glide = null, airy = 1;
  const glideTo = () => { glide = { t: performance.now(), yaw: cam.yaw, pitch: cam.pitch, zoom: cam.zoom }; };
  const ctx = canvas.getContext ? canvas.getContext("2d") : null;
  const nearest = (yaw) => yaw + Math.round((cam.yaw - yaw) / TAU) * TAU;

  const coreBtn = h("button", "orb-core"); coreBtn.type = "button";
  { const im = h("img", ""); im.src = "/brand/mind-flame.png"; im.alt = ""; im.width = 34; im.height = 34; const tx = h("span", "orb-core-t"); tx.append(h("b", "", "Your MIND"), h("span", "", "")); coreBtn.append(im, tx); coreBtn.addEventListener("click", () => (openBrain ? openBrain() : openRoom("mymind"))); }
  layer.append(coreBtn);
  const coreTx = coreBtn.querySelector(".orb-core-t"), coreTag = { x: 0, ty: 0, tw: 0, th: 0 };

  /** The real knowledge graph as the core: the best-connected nodes sit nearest the centre. */
  function setGraph(g) {
    if (!g || !Array.isArray(g.nodes)) return;
    graph = g;
    const nodes = [...g.nodes].sort((a, b) => (b.degree || 0) - (a.degree || 0)).slice(0, 120), idx = new Map(), n = nodes.length;
    core = nodes.map((nd, i) => {
      idx.set(nd.id, i);
      const y = 1 - 2 * ((.5 + i * .7548776662) % 1), rr = Math.sqrt(1 - y * y), a = ((i * .5698402909) % 1) * TAU, r = .115 + .17 * Math.pow((i + 1) / n, .55), s = hash(nd.id);
      return { x: Math.cos(a) * rr * r, y: y * r * .92 + .1, z: Math.sin(a) * rr * r, s: 1 + Math.min(2.4, Math.sqrt(nd.degree || 0) * .42), d: Math.min(7, nd.degree || 0), h: s, hot: s % 5 === 0, ph: (s % 628) / 100 };
    });
    coreEdges = (g.edges || []).map((e) => [idx.get(e.a), idx.get(e.b)]).filter(([a, b]) => a !== undefined && b !== undefined).slice(0, 260);
    if (view) paintCore();
    wake();
  }
  function paintCore() {
    const f = view.brain && view.brain.inMind, today = (view.today && view.today.filed) || 0;
    coreBtn.querySelector(".orb-core-t span").textContent = f ? nb(`${f} filed in 2 weeks${today ? `, ${today} today` : ""}`) : "Open it";
    coreBtn.setAttribute("aria-label", `Your MIND${graph ? `, showing its ${core.length} best-connected topics` : ""}. Open it`);
  }

  const dutyFor = (b, t) => { const d = dutyOf(b, t); return b.department === "paused" && d !== "working" && d !== "blocked" ? "paused" : d; };
  const todayStart = () => { const d = new Date(now()); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const litToday = (b) => !!(b.latest && b.latest.status === "ok" && b.latest.at >= todayStart());
  function podWord(b, duty, t) {
    if (duty === "working") return "At work";
    if (duty === "blocked") return "Needs you";
    if (duty === "paused") return "Paused";
    if (duty === "off") return "No job yet";
    if (b.latest && b.latest.status === "ok") return nb(`Reported ${whenText(b.latest.at, t).replace(/^yesterday\b.*/, "yesterday").replace(/^(\w{3}) \d.*M$/, "$1")}`);
    if (b.latest) return "Last run failed";
    if (onCall(b)) return "On call";
    return b.next ? nb(`First run ${nextText(b.next.at, t)}`) : DUTY_WORD[duty];
  }

  function paintPods(t) {
    const sig = JSON.stringify([view.bots.map((b) => [b.id, b.name, b.color, b.face, dutyFor(b, t), b.latest && b.latest.id, b.next && b.next.at]), (view.needsYou || []).map((n) => [n.bot, n.title]), view.departments.map((d) => [d.slug, d.name, d.palette, d.bots]), new Date(t).toDateString()]);
    if (sig === podSig) return; podSig = sig;
    layout = discLayout(view);
    const n = view.bots.length; root.dataset.size = n > 26 ? "s" : n > 13 ? "m" : "l";
    for (const [id, p] of pods) if (!layout.bots.has(id)) { p.el.remove(); if (p.hand) p.hand.remove(); pods.delete(id); }
    for (const b of view.bots) {
      const at = layout.bots.get(b.id); if (!at) continue;
      const duty = dutyFor(b, t), psig = JSON.stringify([b.name, b.color, b.face, duty, podWord(b, duty, t)]);
      let p = pods.get(b.id);
      const hand = handFor(b, view.needsYou, duty);
      if (p) paintHand(p, b, hand);
      if (!p) { const el = h("button", "orb-bot"); el.type = "button"; el.addEventListener("click", () => { if (drag && drag.moved) return; select(sel === b.id ? "" : b.id); }); el.addEventListener("pointerenter", () => { hoverId = b.id; if (p.face) p.face.hot = true; wake(); }); el.addEventListener("pointerleave", () => { hoverId = ""; if (p.face) p.face.hot = false; wake(); }); layer.append(el); p = { el, sig: "", id: b.id }; pods.set(b.id, p); paintHand(p, b, hand); }
      p.at = at; p.color = rgb(safeColor(b.color)); p.duty = duty; p.lit = litToday(b); p.reports = Math.min(10, (view.results || []).filter((r) => r.bot === b.id && r.status === "ok").length);
      if (p.sig === psig) continue; p.sig = psig;
      p.el.className = `orb-bot ${duty}${p.lit ? " lit" : ""}${b.id === "main" ? " main" : ""}${sel === b.id ? " on" : ""}`;
      p.el.style.setProperty("--bc", safeColor(b.color));
      const pod = h("span", "orb-pod"), av = avatarFor(h, b, 40); p.face = av.querySelector("m-bot"); p.av = av;
      if (p.face && duty === "working") p.face.setAttribute("mood", "think"); else if (p.face && duty === "blocked") p.face.setAttribute("mood", "alert"); else if (p.face && duty === "paused") p.face.setAttribute("mood", "sleep");
      pod.append(h("i", "orb-rim"), h("i", "orb-gloss"), av);
      const tag = h("span", "orb-tag"); tag.append(h("b", "", b.name), h("span", "", podWord(b, duty, t)));
      p.el.replaceChildren(pod, tag); p.el.setAttribute("aria-label", `${b.name}, ${podWord(b, duty, t)}`); p.el.setAttribute("aria-pressed", String(sel === b.id));
    }
    for (const [slug, el] of deptEls) if (!layout.sectors.some((s) => s.slug === slug)) { el.remove(); deptEls.delete(slug); }
    for (const s of layout.sectors) { let el = deptEls.get(s.slug); if (!el) { el = h("span", "orb-dept"); layer.append(el); deptEls.set(s.slug, el); } el.className = `orb-dept pal-${s.palette}`; el.textContent = s.name; }
  }

  /** A separate button (not inside the bot's button): a click opens what this bot waits on, where you can answer it right there. */
  function paintHand(p, b, hand) {
    if (!hand) { if (p.hand) { p.hand.remove(); p.hand = null; } return; }
    if (!p.hand) {
      const el = h("button", "orb-hand"); el.type = "button";
      el.addEventListener("pointerdown", (e) => e.stopPropagation());
      el.addEventListener("click", (e) => { e.stopPropagation(); openNeeds(p.id); });
      layer.append(el); p.hand = el; p.handSig = "";
    }
    const sig = JSON.stringify([b.name, hand.label, hand.title]); if (p.handSig === sig) return; p.handSig = sig;
    p.hand.replaceChildren(handIcon(), h("span", "orb-hand-t", hand.label)); if (hand.count > 1) p.hand.append(h("span", "orb-hand-n", String(hand.count)));
    p.hand.title = hand.title; p.hand.setAttribute("aria-label", `${b.name} ${hand.label.toLowerCase()}: ${hand.title}. Answer it`);
  }

  // ---- the glass panel: the day, or the bot you picked ----
  const row = (kicker, title, sub, fn) => { const b = h(fn ? "button" : "div", "orb-row"); if (fn) { b.type = "button"; b.addEventListener("click", fn); } if (kicker) b.append(h("span", "orb-k", kicker)); b.append(h("b", "", title)); if (sub) b.append(h("span", "orb-s", sub)); return b; };
  function paintPanel(t) {
    const b = sel && view.bots.find((x) => x.id === sel);
    const sig = JSON.stringify([sel, b ? [b.name, b.purpose, b.status, b.latest, b.next, b.running, dutyFor(b, t)] : [(view.results || []).slice(0, 4).map((r) => r.id), (view.needsYou || []).map((x) => x.title), upcoming(view, t).slice(0, 3)], Math.floor(t / 60000)]);
    if (sig === panelSig) return; panelSig = sig;
    const out = [];
    if (b) {
      const duty = dutyFor(b, t), hd = h("header", "orb-ph"); hd.style.setProperty("--bc", safeColor(b.color));
      const pod = h("span", "orb-pod"); pod.append(h("i", "orb-rim"), h("i", "orb-gloss"), avatarFor(h, b, 46));
      const id = h("div", ""); id.append(h("h3", "", b.name), h("span", `orb-st ${duty === "working" || duty === "blocked" ? duty : litToday(b) ? "fresh" : ""}`, podWord(b, duty, t)));
      hd.append(pod, id, btn("orb-x", "\u00d7", "Close", () => select(""))); out.push(hd);
      if (b.purpose) out.push(h("p", "orb-purpose", b.purpose));
      if (b.status === "blocked") out.push(row("Needs you", ((view.needsYou || []).find((x) => x.bot === b.id) || {}).title || "Waiting for your answer", "Answer it", () => openNeeds(b.id)));
      if (b.running) out.push(row("Running now", b.running.name, nb(`Started ${clockText(b.running.at)}, ${tickText(t - new Date(b.running.at).getTime())} so far`)));
      if (b.latest) out.push(row(b.latest.status === "ok" ? "Latest report" : "Last run failed", b.latest.headline, [b.latest.detail, nb(whenText(b.latest.at, t))].filter(Boolean).join(" \u00b7 "), b.latest.threadId ? () => openReport(b.latest.threadId) : null));
      if (b.next) out.push(row("Next run", nb(nextText(b.next.at, t)).replace(/^./, (c) => c.toUpperCase()), b.next.name));
      out.push(btn("orb-more", "Everything about this bot", "", () => openBot(b)));
    } else {
      const needs = view.needsYou || [], found = (view.results || []).filter((r) => r.status === "ok" && r.headline).slice(0, 3), next = upcoming(view, t).slice(0, 3);
      if (needs.length) { out.push(h("h3", "orb-h", "Needs you")); out.push(row("", needs[0].title, needs.length > 1 ? `and ${needs.length - 1} more` : "", () => openNeeds())); }
      if (found.length) { out.push(h("h3", "orb-h", "What your bots found")); for (const r of found) out.push(row(nb(`${r.botName} \u00b7 ${whenText(r.at, t)}`), r.headline, "", r.threadId ? () => openReport(r.threadId) : null)); }
      if (next.length) { out.push(h("h3", "orb-h", "Coming up")); for (const s of next) out.push(row("", s.botName, nb(`${s.name} \u00b7 ${nextText(s.nextDueAt, t)}`))); }
      if (!out.length) { const who = view.bots.find((x) => x.id !== "main" && dutyFor(x, t) === "off") || view.bots.find((x) => x.id !== "main") || view.bots[0] || { id: "main", name: "Daebot" };
        out.push(h("h3", "orb-h", `Give ${who.name} a job`), h("p", "orb-purpose", "What it finds shows up here and is filed in your MIND. Start with one of these, or type your own."));
        // an example only fills the box: nothing is sent until you press Send
        for (const job of FIRST_JOBS) out.push(row("", job, "", () => { if (who.id !== "main") select(who.id); askIn.value = job; fitAsk(); askIn.focus({ preventScroll: true }); }));
      }
      if (found.length) out.push(btn("orb-more", "All reports", "", () => openRoom("today")));
    }
    panel.replaceChildren(...out); if (b && !still()) { panel.classList.remove("in"); void panel.offsetWidth; panel.classList.add("in"); }
  }

  function select(id) {
    sel = id; panelSig = "";
    for (const [k, p] of pods) { p.el.classList.toggle("on", k === id); p.el.setAttribute("aria-pressed", String(k === id)); }
    root.classList.toggle("picked", !!id);
    const at = layout.bots.get(id);
    // on a phone the picked bot stops beside the MIND: at the front its name would sit behind the task box
    if (at && id !== "main") { goal.yaw = nearest(phone ? sideYaw(layout, id) : FRONT - .35 - at.a); goal.zoom = phone ? 1 : Math.max(goal.zoom, 1.08); } else if (!id) goal.zoom = 1;
    touched = performance.now(); glideTo();
    if (view) { paintPanel(now()); paintAsk(); }
    wake();
  }

  // ---- input: drag turns and tilts, wheel and pinch zoom ----
  const zoomBy = (k) => { glide = null; goal.zoom = clamp(goal.zoom * k, .6, 2.6); wake(); };
  const fingers = new Map(); let pinch = 0;
  stage.addEventListener("pointerdown", (e) => { if (e.button) return; fingers.set(e.pointerId, e); if (fingers.size === 1) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: goal.yaw, pitch: goal.pitch, moved: false }; else pinch = 0; });
  addEventListener("pointermove", (e) => {
    if (!fingers.has(e.pointerId)) return; fingers.set(e.pointerId, e);
    if (fingers.size === 2) { const [a, b] = [...fingers.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); if (pinch) zoomBy(d / pinch); pinch = d; return; }
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true; glide = null; root.classList.add("turning"); goal.yaw = drag.yaw - dx * .006; if (!phone) goal.pitch = clamp(drag.pitch + dy * .004, .28, 1.45); touched = performance.now(); wake();
  });
  const up = (e) => { if (!fingers.delete(e.pointerId)) return; pinch = 0; root.classList.remove("turning"); const d = drag; setTimeout(() => { if (drag === d) drag = null; }, 0); };
  addEventListener("pointerup", up); addEventListener("pointercancel", up);
  stage.addEventListener("wheel", (e) => { if (phone) return; e.preventDefault(); zoomBy(Math.exp(-clamp(e.deltaY, -60, 60) * .004)); }, { passive: false });
  root.addEventListener("keydown", (e) => { if (e.key === "Escape" && sel && e.target !== find) { e.stopPropagation(); select(""); } });

  // ---- the frame ----
  function size() {
    const r = stage.getBoundingClientRect(); if (!r.width || !r.height) return false;
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    if (W !== r.width || H !== r.height || canvas.width !== Math.round(r.width * dpr)) { W = r.width; H = r.height; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }
  const disc = (a, r, y = 0) => ({ x: Math.cos(a) * r, y, z: Math.sin(a) * r });
  function ring(r, style, w = 1, a0 = 0, a1 = TAU) {
    const n = Math.max(8, Math.ceil(((a1 - a0) / TAU) * 96)); ctx.beginPath();
    for (let i = 0; i <= n; i++) { const q = project(disc(a0 + ((a1 - a0) * i) / n, r), cam); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }
    ctx.strokeStyle = style; ctx.lineWidth = w; ctx.stroke();
  }
  /** The line of light from a bot to the core, lifted into a low arc. */
  const arcPt = (p, k) => { const r = lerp(p.at.r, .2, k); return disc(angleOf(p.at, p.id, cam.yaw), r, .1 * k + Math.sin(k * Math.PI) * .1); };
  function glow(q, r, c, a) { const g = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, r); g.addColorStop(0, css(c, a)); g.addColorStop(1, css(c, 0)); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, TAU); ctx.fill(); }

  function draw(ts = performance.now()) {
    if (!view || !root.isConnected || !size()) return;
    const quiet = still(), dark = scene === "dark";
    const ink = dark ? [246, 234, 216] : [58, 44, 34], warm = dark ? [255, 210, 90] : [190, 120, 10], red = dark ? [255, 92, 80] : [205, 38, 38];
    const time = ts / 1000, intro = quiet ? 1 : clamp((ts - t0) / 2200, 0, 1), show = quiet ? 1 : easeOut((ts - t0 - 700) / 900);
    { let i = 0; for (const p of pods.values()) p.show = quiet ? 1 : easeOut((ts - t0 - 180 - 60 * Math.min(i++, 14)) / 650); }
    const side = phone ? 0 : panel.offsetWidth + 22;
    cam.cx = (W - side) / 2; cam.cy = phone ? H * .47 : 78 + (H - 78 - 96) * .445;
    cam.scale = (phone ? Math.min(W * .385, H * .42) : Math.min((W - side) * .36, (H - 174) * .72)) * cam.zoom * (pods.size < 4 ? .86 : 1);
    if (!ctx) return place(show);
    ctx.clearRect(0, 0, W, H); ctx.lineCap = "round"; ctx.globalCompositeOperation = dark ? "lighter" : "source-over";
    const mid = project({ x: 0, y: .1, z: 0 }, cam);
    glow(mid, cam.scale * .95, red, dark ? .13 : .07); glow(mid, cam.scale * .42, warm, dark ? .2 : .13);
    // the disc: fine rings, a dial of ticks, and one sector per department in its colour
    for (const r of [.32, .47, .68, 1.06]) ring(r, css(ink, (r === 1.06 ? .26 : .1) * intro));
    ctx.beginPath(); for (let i = 0; i < 180; i++) { const a = (i / 180) * TAU, p = project(disc(a, 1.075), cam), q = project(disc(a, i % 15 ? 1.09 : 1.115), cam); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); } ctx.strokeStyle = css(ink, .22 * intro); ctx.lineWidth = 1; ctx.stroke();
    for (const s of layout.sectors) {
      const el = deptEls.get(s.slug), c = el && el._rgb ? el._rgb : (() => { const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(getComputedStyle(el).borderTopColor); const x = m ? [+m[1], +m[2], +m[3]] : ink; el._rgb = x; return x; })();
      const a1 = lerp(s.a0, s.a1, easeIO(intro)), n = Math.max(6, Math.ceil((a1 - s.a0) * 16));
      ctx.beginPath(); for (let i = 0; i <= n; i++) { const q = project(disc(lerp(s.a0, a1, i / n), 1.06), cam); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); } for (let i = n; i >= 0; i--) { const q = project(disc(lerp(s.a0, a1, i / n), .56), cam); ctx.lineTo(q.x, q.y); } ctx.closePath();
      const g = ctx.createRadialGradient(cam.cx, cam.cy, cam.scale * .3, cam.cx, cam.cy, cam.scale * 1.2); g.addColorStop(0, css(c, 0)); g.addColorStop(1, css(c, dark ? .16 : .13)); ctx.fillStyle = g; ctx.fill();
      ring(1.06, css(c, (dark ? .85 : .8) * (layout.sectors.length < 2 ? .45 : 1)), layout.sectors.length < 2 ? 1.4 : 2, s.a0, a1);
    }
    // bots that talked to each other in the last days: a dotted arc between their departments (real counts)
    ctx.setLineDash([1.5, 6]);
    for (const l of view.links || []) { const a = layout.sectors.find((s) => s.slug === l.a), b = layout.sectors.find((s) => s.slug === l.b); if (!a || !b) continue; const p = project(disc(a.mid, .62), cam), q = project(disc(b.mid, .62), cam), m = project({ x: 0, y: .34, z: 0 }, cam); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.quadraticCurveTo(m.x, m.y, q.x, q.y); ctx.strokeStyle = css(ink, .2 * show); ctx.lineWidth = 1.2; ctx.stroke(); }
    ctx.setLineDash([]);
    // lines of light
    for (const [id, p] of pods) {
      const hot = id === sel || id === hoverId, a = (hot ? .95 : p.duty === "working" ? .85 : p.lit ? .62 : .17) * show, c = dark ? mixc(p.color, [255, 255, 255], .3) : mixc(p.color, [20, 16, 12], .15);
      const p0 = project(arcPt(p, 0), cam), p1 = project(arcPt(p, 1), cam), g = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y); g.addColorStop(0, css(c, a)); g.addColorStop(1, css(warm, a * .7));
      ctx.beginPath(); for (let i = 0; i <= 18; i++) { const q = project(arcPt(p, i / 18), cam); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }
      ctx.strokeStyle = g; if (hot || p.lit || p.duty === "working") { ctx.globalAlpha = .22; ctx.lineWidth = 6; ctx.stroke(); ctx.globalAlpha = 1; } ctx.lineWidth = hot ? 2.2 : 1.4; ctx.stroke();
      // one spark per report it has made
      const o = project(disc(angleOf(p.at, id, cam.yaw), p.at.r), cam); for (let i = 0; i < p.reports; i++) { const an = (i / p.reports) * TAU + (quiet ? 0 : time * .12), rr = (p.r || 30) * 1.24; ctx.fillStyle = css(c, .85 * show); ctx.beginPath(); ctx.arc(o.x + Math.cos(an) * rr, (p.y || o.y) + Math.sin(an) * rr, 1.5, 0, TAU); ctx.fill(); }
    }
    // the core: your MIND's own nodes and links, turning slowly
    if (core.length) {
      const spin = quiet ? 0 : time * .07, cs = Math.cos(spin), sn = Math.sin(spin), grow = easeOut(intro * 1.3) * (pods.size < 4 ? 1.08 : 1);
      const P = core.map((n) => project({ x: (n.x * cs - n.z * sn) * grow, y: n.y * grow, z: (n.x * sn + n.z * cs) * grow }, cam));
      ctx.beginPath(); for (const [a, b] of coreEdges) { ctx.moveTo(P[a].x, P[a].y); ctx.lineTo(P[b].x, P[b].y); } ctx.strokeStyle = css(ink, dark ? .22 : .24); ctx.lineWidth = .7; ctx.stroke();
      // round each topic, one fine point per link it has: a well-connected MIND is visibly denser
      const u = cam.scale * .052;
      core.forEach((n, i) => { const q = P[i]; ctx.fillStyle = css(i % 4 ? ink : warm, clamp(.5 + q.depth * 1.4, .25, .9)); for (let j = 0; j < n.d; j++) { const an = (j / n.d) * TAU + n.ph + (quiet ? 0 : time * (.1 + (n.h % 7) * .02)), rr = u * (.45 + ((n.h >> (j * 3)) % 8) * .1); ctx.fillRect(q.x + Math.cos(an) * rr, q.y + Math.sin(an) * rr * .7, 1.3, 1.3); } });
      core.forEach((n, i) => { const q = P[i], c = n.hot ? red : i % 3 ? ink : warm, a = clamp(.5 + q.depth * 1.6, .3, 1); ctx.fillStyle = css(c, a); ctx.beginPath(); ctx.arc(q.x, q.y, n.s * q.k * clamp(cam.scale / 380, .6, 1.5), 0, TAU); ctx.fill(); if (n.s > 2.2) glow(q, n.s * 5, c, .3 * a); });
    }
    // pulses: today's filed reports, one after another, and a steady stream from a bot that is working
    if (!quiet && show > .9) {
      const shot = (id, k) => { const p = pods.get(id); if (!p || k <= 0 || k >= 1) return; const e = easeIO(k), c = mixc(p.color, dark ? [255, 255, 255] : [20, 16, 12], .35); for (let i = 7; i >= 0; i--) { const q = project(arcPt(p, clamp(e - i * .018, 0, 1)), cam); glow(q, (i ? 5 : 13) * q.k, c, i ? .32 * (1 - i / 8) : .95); } };
      const step = 1.5, loop = Math.max(8, plan.filed.length * step + 4), at = ((ts - t0) / 1000 - 2.2) % loop; plan.filed.forEach((id, i) => shot(id, (at - i * step) / 1.7));
      for (const id of plan.running) for (let j = 0; j < 3; j++) shot(id, (time / 2.4 + j / 3) % 1);
    }
    // names sit in clear air: every line fades out behind them
    ctx.globalCompositeOperation = "destination-out";
    for (const p of [...pods.values(), coreTag]) if (p.tw) { ctx.save(); ctx.translate(p.x, p.ty + p.th / 2); ctx.scale(p.tw / 2 + 14, p.th / 2 + 9); const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); const f = p === coreTag ? .5 * show : .82 * p.show * airy; g.addColorStop(0, `rgba(0,0,0,${f})`); g.addColorStop(.6, `rgba(0,0,0,${f * .9})`); g.addColorStop(1, "rgba(0,0,0,0)"); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill(); ctx.restore(); }
    ctx.globalCompositeOperation = "source-over";
    place(show);
  }
  function place(show) {
    const base = phone ? (pods.size > 10 ? 38 : 50) : root.dataset.size === "s" ? 40 : root.dataset.size === "m" ? 52 : 68;
    const q0 = project({ x: 0, y: .1, z: 0 }, cam); coreBtn.style.transform = `translate(${q0.x.toFixed(1)}px,${q0.y.toFixed(1)}px) translate(-50%,-17px)`; coreBtn.style.opacity = String(show); coreBtn.style.zIndex = "50"; coreTag.x = q0.x; coreTag.ty = q0.y + 21; coreTag.tw = coreTx.offsetWidth; coreTag.th = coreTx.offsetHeight;
    const spots = [];
    for (const [id, p] of pods) { const q = project(disc(angleOf(p.at, id, cam.yaw), p.at.r, .02), cam), s = clamp(q.k * (.72 + .28 * cam.zoom), .72, 1.3); spots.push({ id, p, q, s, y: q.y, r: (base * s) / 2 }); }
    // A bot in front never hides the name of the one behind it: it slides down just enough to clear it.
    spots.sort((a, b) => a.y - b.y);
    const tall = phone ? 24 : 40, near = phone ? 62 : 104;
    for (let i = 1; i < spots.length; i++) for (let k = 0; k < i; k++) { const b = spots[k], f = spots[i], over = b.y + b.r + tall + (b.p.hand && !phone ? 26 : 0) - (f.y - f.r); if (over > 0) f.y += Math.min(over, phone ? 26 : 46) * clamp((near - Math.abs(f.q.x - b.q.x)) / 24, 0, 1); }
    for (const { id, p, q, s, y, r } of spots) {
      p.r = r; p.y = y; p.x = q.x;
      if (!p.tag || !p.tag.isConnected) p.tag = p.el.querySelector(".orb-tag");
      p.tw = p.tag ? p.tag.offsetWidth : 0; p.th = p.tag ? p.tag.offsetHeight : 0; p.ty = y + r + (id === sel ? 20 : 8);
      p.el.style.transform = `translate(${q.x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,${(-r).toFixed(1)}px)`; p.el.style.setProperty("--ps", `${(base * s).toFixed(1)}px`); if (p.av) p.av.style.setProperty("--av", `${(base * s * (phone ? .6 : .66)).toFixed(1)}px`);
      if (p.hand) {
        // desktop: a labelled pill under the name; phone: a round hand on the bot's shoulder, where nothing else sits and the task box never covers it
        if (phone) p.hand.style.transform = `translate(${(q.x + r * .72).toFixed(1)}px,${(y - r * .72).toFixed(1)}px) translate(-50%,-50%)`;
        else p.hand.style.transform = `translate(${q.x.toFixed(1)}px,${(p.ty + (p.tag && p.th ? p.th + 4 : 0)).toFixed(1)}px) translate(-50%,0)`;
        p.hand.classList.toggle("miss", p.el.classList.contains("miss")); p.hand.style.opacity = String(p.show); p.hand.style.zIndex = String(id === hoverId || id === sel ? 201 : 61 + Math.round(q.depth * 40));
      }
      p.el.style.opacity = String(p.show); if (p.tag) p.tag.style.opacity = airy < 1 ? String(airy) : ""; p.el.style.zIndex = String(id === hoverId || id === sel ? 200 : 60 + Math.round(q.depth * 40));
    }
    const rim = phone ? [] : Array.from({ length: 96 }, (_, i) => project(disc((i / 96) * TAU, 1.09), cam));
    for (const s of layout.sectors) {
      // a department name takes the free spot nearest the middle of its arc, and keeps it while it stays free
      const el = deptEls.get(s.slug), wd = el.offsetWidth || 60, lim = W - (phone ? 0 : panel.offsetWidth + 24), half = (s.a1 - s.a0) / 2;
      const at = (o) => { const a = s.mid + o * half, cs = Math.cos(a + cam.yaw), q = project(disc(a, 1.17 + .04 * Math.abs(cs)), cam), x = clamp(q.x + (cs * 50 - 50) / 100 * wd, 10, Math.max(10, lim - wd)), y = q.y; return { x, y, rim: rim.some((r) => r.x > x - 8 && r.x < x + wd + 8 && Math.abs(r.y - y) < 14), ok: y < H - 96 && !spots.some(({ p }) => p.tw && x < p.x + p.tw / 2 + 8 && x + wd > p.x - p.tw / 2 - 8 && y - 9 < p.ty + p.th && y + 9 > p.y - p.r - 6) && !spots.some(({ p }) => Math.hypot(clamp(p.x, x, x + wd) - p.x, y - p.y) < p.r + 10) }; };
      let spot = at(el._o || 0); if (!spot.ok || spot.rim) { const tries = [0, .35, -.35, .6, -.6, .85, -.85, 1, -1].map((o) => [o, at(o)]), best = tries.find(([, c]) => c.ok && !c.rim) || (spot.ok ? null : tries.find(([, c]) => c.ok)); if (best) { el._o = best[0]; spot = best[1]; } }
      el.style.transform = `translate(${spot.x.toFixed(1)}px,${spot.y.toFixed(1)}px) translate(0,-50%)`; el.style.opacity = String(phone || !spot.ok ? 0 : show * airy * .95);
    }
  }
  function frame(ts) {
    raf = 0; if (!root.isConnected || !view) return;
    const quiet = still(), dt = Math.min(.05, (ts - last) / 1000 || .016); last = ts;
    if (!t0) t0 = ts;
    if (quiet) { glide = null; airy = 1; cam.yaw = goal.yaw; cam.pitch = goal.pitch; cam.zoom = goal.zoom; draw(ts); return; }
    // a slow sway while nobody is steering; it holds still while a bot is picked, hovered or dragged
    const idle = !sel && !hoverId && !drag && ts - touched > 4000 && ts - t0 > 2600, sway = idle ? Math.sin((ts - t0) / 9000) * .07 : 0;
    const k = 1 - Math.exp(-dt * (ts - t0 < 2400 ? 2.6 : 6)); 
    const g = glide ? clamp((ts - glide.t) / 1050, 0, 1) : 1, e = g * g * g * (g * (g * 6 - 15) + 10);
    if (glide && g < 1) { cam.yaw = lerp(glide.yaw, goal.yaw, e); cam.pitch = lerp(glide.pitch, goal.pitch, e); cam.zoom = lerp(glide.zoom, goal.zoom, e); airy = Math.abs(goal.yaw - glide.yaw) < .15 ? 1 : 1 - clamp(Math.min(g, 1 - g) * 7, 0, 1); }
    else { glide = null; airy = 1; cam.yaw = lerp(cam.yaw, goal.yaw + sway, k); cam.pitch = lerp(cam.pitch, goal.pitch, k); cam.zoom = lerp(cam.zoom, goal.zoom, k); }
    draw(ts); wake();
  }
  function wake() { if (!raf && root.isConnected && !document.hidden && typeof requestAnimationFrame === "function") raf = requestAnimationFrame(frame); }
  document.addEventListener("visibilitychange", () => { last = 0; wake(); });
  if (typeof ResizeObserver === "function") new ResizeObserver(() => { if (root.isConnected) { draw(); wake(); } }).observe(stage);
  paintScene();

  /** Paints a Studio view. The same element is reused, so typing, the camera and the picked bot survive every refresh. */
  function render(v, opts = {}) {
    const t = now(); view = v; phone = !!opts.phone; root.classList.toggle("phone", phone);
    if (opts.graph && opts.graph !== graph) setGraph(opts.graph);
    if (sel && !v.bots.some((b) => b.id === sel)) sel = "";
    plan = pulsePlan(v, t); hello.textContent = greeting(t); os.textContent = osKind(opts.people); day.textContent = dayLine(v, t).slice(0, 2).map(nb).join(". ");
    paintPods(t); paintCore(); paintPanel(t); paintAsk();
    if (!opened || tiltWas !== phone) { opened = true; tiltWas = phone; goal.pitch = tilt(); }
    setTimeout(wake, 0);
    return root;
  }
  return { el: root, render, select,
    /** The Studio's one light switch drives this scene while the Overview is open. */
    get scene() { return scene; }, setScene(next) { scene = next === "light" ? "light" : "dark"; try { localStorage.setItem(SCENE_KEY, scene); } catch { /* per viewer */ } paintScene(); },
    replay: () => { t0 = 0; cam.yaw = goal.yaw - .5; cam.pitch = 1.5; cam.zoom = .72; wake(); } };
}
