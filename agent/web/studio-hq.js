// Daebot Studio HQ (Dec 2026): the office as a building you can read at a glance. One room per department (the Manager office on top,
// the Brain in the middle), one workstation per bot with its face, and on every desk what that bot last found, when it ran and when it
// runs next. Motion comes only from real state: a monitor scans while a run is in flight, a paper rises to the Brain when a report has
// just come in, an amber ring pulses while the bot waits on you. A rail beside the floor lists what the bots found (newest first) and
// what runs next. The classic isometric office (studio.js) stays one switch away. Everything is createElement/createElementNS with
// textContent: no innerHTML. Pure helpers are exported for tests.

const NS = "http://www.w3.org/2000/svg";
export const LOOK_KEY = "daebot.studio.look";
export const FRESH_MS = 15 * 60_000;
export const OFF_MS = 7 * 24 * 3600_000;
const DAY = 24 * 3600_000;

/** "hq" unless the viewer switched to the classic office (or the URL asks for it with ?office=classic). */
export function readLook(search, stored) {
  const q = /[?&]office=(classic|hq)\b/.exec(String(search || ""));
  if (q) return q[1];
  return stored === "classic" ? "classic" : "hq";
}

const pad2 = (n) => String(n).padStart(2, "0");
/** 6:15 AM */
export function clockText(at) {
  const d = new Date(at);
  const h = d.getHours(), m = d.getMinutes();
  return `${h % 12 || 12}:${pad2(m)} ${h < 12 ? "AM" : "PM"}`;
}
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** When something ran, in the viewer's words: "6:15 AM", "yesterday 6:15 AM", "Wed 6:15 AM", "Dec 12". */
export function whenText(at, now = Date.now()) {
  if (!at) return "";
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY);
  if (days === 0) return clockText(at);
  if (days === 1) return `yesterday ${clockText(at)}`;
  if (days > 1 && days < 7) return `${WD[new Date(at).getDay()]} ${clockText(at)}`;
  const d = new Date(at);
  return `${MO[d.getMonth()]} ${d.getDate()}`;
}
/** When something runs next: "at 4:00 PM", "tomorrow 6:15 AM", "Wed 6:30 AM", "Jan 4". */
export function nextText(at, now = Date.now()) {
  if (!at) return "";
  const days = Math.round((startOfDay(at) - startOfDay(now)) / DAY);
  if (days <= 0) return `today ${clockText(at)}`;
  if (days === 1) return `tomorrow ${clockText(at)}`;
  if (days < 7) return `${WD[new Date(at).getDay()]} ${clockText(at)}`;
  const d = new Date(at);
  return `${MO[d.getMonth()]} ${d.getDate()}`;
}

/** On call: the main Daebot, or a bot with a purpose and no timed routine (on demand by design, e.g. a deal desk). Paused bots are not on call. */
export function onCall(bot) {
  return !!bot && bot.department !== "paused" && (bot.id === "main" || (!!String(bot.purpose || "").trim() && !bot.next));
}

/** What a bot is doing, as the floor draws it. */
export function dutyOf(bot, now = Date.now()) {
  if (!bot) return "idle";
  if (bot.status === "blocked") return "blocked";
  if (bot.status === "working") return "working";
  if (bot.latest && bot.latest.status === "ok" && now - bot.latest.at <= FRESH_MS) return "fresh";
  if (bot.id !== "main" && !onCall(bot) && !bot.next && !bot.task && (!bot.lastSeen || now - bot.lastSeen > OFF_MS) && (!bot.latest || now - bot.latest.at > OFF_MS)) return "off";
  return "idle";
}
export const DUTY_WORD = { working: "At work", blocked: "Needs you", fresh: "Just reported", idle: "At desk", off: "Ready, no job yet", paused: "Paused, jobs switched off" };

/** Keep "6:15 AM", "Thu 3:13 PM" and "· 11:14 AM" together when a line wraps. */
export const nb = (x) => String(x).replace(/ (AM|PM)\b/g, "\u00a0$1").replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun|today|tomorrow|yesterday|Next:?) /g, "$1\u00a0").replace(/ \u00b7 /g, "\u00a0\u00b7 ");
const list = (names) => (names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const uniq = (a) => [...new Set(a)];

/** The newest real finding from today, for the line over the floor ("Card Scout: Caleb Williams …"). Null on a day with no report. */
export function leadFind(v, now = Date.now()) {
  const since = (v && v.today && v.today.since) || startOfDay(now);
  const x = ((v && v.results) || []).find((r) => r.at >= since && r.status === "ok" && r.headline);
  if (!x) return null;
  const head = x.headline.length > 96 ? `${x.headline.slice(0, 95).replace(/\s+\S*$/, "")}\u2026` : x.headline;
  return { text: `${x.botName}: ${head}`, threadId: x.threadId || null };
}

/** The one sentence over the floor: what happened today, who is at work, what runs next. Never a row of zeros. */
export function dayLine(v, now = Date.now()) {
  if (!v) return [];
  const parts = [];
  const results = Array.isArray(v.results) ? v.results : [];
  const since = (v.today && v.today.since) || startOfDay(now);
  const today = results.filter((r) => r.at >= since && r.status === "ok");
  if (today.length) {
    const names = uniq(today.map((r) => r.botName));
    parts.push(`${today.length} report${today.length === 1 ? "" : "s"} in today from ${list(names.slice(0, 4))}${names.length > 4 ? ` and ${names.length - 4} more` : ""}`);
  } else {
    const last = results.find((r) => r.status === "ok");
    if (last) parts.push(`Quiet so far today. Last report: ${last.botName}, ${whenText(last.at, now)}`);
    else {
      const team = (v.bots || []).filter((b) => b.id !== "main" && b.department !== "paused").length;
      const heldBots = (v.bots || []).filter((b) => b.id !== "main" && b.department === "paused"), held = heldBots.length;
      const heldText = held && held <= 2 ? `${heldBots.map((b) => b.name).join(" and ")} paused` : `${held} paused`;
      const timed = ((v.scheduled || []).length) > 0;
      if (!team) parts.push("No reports yet");
      else if (!timed) parts.push(`${team} ${team === 1 ? "bot" : "bots"} ready${held ? ` · ${heldText}` : ""}. Give one a daily job to start.`);
      else parts.push("No reports yet");
    }
  }
  const done = v.today ? Math.max(0, v.today.completed - today.length) : 0;
  if (done > 0) parts.push(`${done} task${done === 1 ? "" : "s"} finished`);
  const working = (v.bots || []).filter((b) => b.status === "working");
  if (working.length) parts.push(`${working.length} at work now: ${list(working.slice(0, 3).map((b) => (b.running ? `${b.name} (${b.running.name})` : b.name)))}`);
  const waiting = (v.needsYou || []).length;
  if (waiting) parts.push(`${waiting} waiting on you`);
  const next = upcoming(v, now)[0];
  if (next) parts.push(`Next: ${next.botName}, ${next.name}, ${nextText(next.nextDueAt, now)}`);
  return parts;
}

/** Timed runs still ahead, soonest first. */
export function upcoming(v, now = Date.now()) {
  return ((v && v.scheduled) || []).filter((s) => s && s.nextDueAt >= now - 60_000).sort((a, b) => a.nextDueAt - b.nextDueAt);
}

/** The rooms of the building, in reading order: the Manager office, the Brain, then the departments by size. */
export function roomPlan(v) {
  const depts = ((v && v.departments) || []).filter((d) => d && d.bots && d.bots.length);
  const mgr = depts.filter((d) => d.slug === "manager-office");
  // Departments by size; a Paused room (bots with their jobs switched off) always comes last.
  const rest = depts.filter((d) => d.slug !== "manager-office").sort((a, b) => (a.slug === "paused") - (b.slug === "paused") || b.bots.length - a.bots.length || a.name.localeCompare(b.name));
  // Desks first, so a screen share opens on the people; the Brain and the Coming up board follow.
  const depts2 = rest.map((d) => ({ kind: "dept", dept: d }));
  const live = depts2.filter((r) => r.dept.slug !== "paused"), off = depts2.filter((r) => r.dept.slug === "paused");
  // Every working room fits on one screen first; the Brain follows them, then any Paused room.
  return [...mgr.map((d) => ({ kind: "dept", dept: d })), ...live, { kind: "brain" }, ...off, { kind: "board" }];
}
/** How long a job has been running, from its real start time ("4 min so far"). */
/** A running job's real elapsed time, ticking each second: "42 s", "16 min 34 s", "1 h 02 min". */
export function tickText(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  const s = Math.floor(ms / 1000), hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (n) => String(n).padStart(2, "0");
  return hh ? `${hh} h ${p(mm)} min` : mm ? `${mm} min ${p(ss)} s` : `${ss} s`;
}
/** The wall clock's text: the real local time, "2:51 PM". */
export function wallTime(t) { return new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }
let wallTimer = 0;
function startWallClock() {
  if (wallTimer || typeof document === "undefined") return;
  wallTimer = setInterval(() => {
    const els = document.querySelectorAll(".wi-digi");
    if (!els.length) { clearInterval(wallTimer); wallTimer = 0; return; }
    const txt = wallTime(Date.now()); for (const e of els) if (e.textContent !== txt) e.textContent = txt;
  }, 5000);
}
let tickTimer = 0;
function startTick() {
  if (tickTimer || typeof document === "undefined") return;
  tickTimer = setInterval(() => {
    const els = document.querySelectorAll(".hq-tick[data-since]");
    if (!els.length) { clearInterval(tickTimer); tickTimer = 0; return; }
    for (const e of els) e.textContent = nb(`${tickText(Date.now() - Number(e.dataset.since))} so far`);
  }, 1000);
}

/** One live "16 min 34 s so far" element; every running-time spot uses it, so they always agree. */
function liveSince(at, cls = "") {
  const since = new Date(at).getTime();
  const el = document.createElement("span"); el.className = `hq-tick ${cls}`.trim();
  if (!Number.isFinite(since)) return el;
  el.dataset.since = String(since); el.textContent = nb(`${tickText(Date.now() - since)} so far`); startTick();
  return el;
}
export function elapsedText(at, t) {
  const start = new Date(at).getTime();
  if (!Number.isFinite(start)) return "";
  const m = Math.max(0, Math.floor((t - start) / 60_000));
  if (m < 1) return "under a minute so far";
  return m < 60 ? `${m} min so far` : `${Math.floor(m / 60)} h ${m % 60} min so far`;
}
/** How many of the floor's 12 grid columns a room takes. */
export function roomSpan(kind, n) {
  if (kind === "brain" || kind === "board") return 6;
  // one desk takes 3 of the 12 columns
  return Math.min(12, Math.max(3, (n || 1) * 3));
}

/** A desk prop that says what the bot does, read from its own name and purpose (decoration only, never activity). */
export function propOf(bot) {
  const s = `${(bot && bot.name) || ""} ${(bot && bot.purpose) || ""}`.toLowerCase();
  const rules = [["chart", /\b(invest|portfolio|market|trend)/], ["binder", /\b(collection|binder|inventory|catalog)/], ["wine", /\b(wine|sommelier|vino|cellar)/], ["card", /\b(card|collect|grading|psa)/], ["plane", /\b(travel|trip|flight|hotel)/], ["calendar", /\b(weekend|planner|schedule|calendar|family|event)/], ["clipboard", /\b(chief|brief|staff|assistant|ops)/], ["tag", /\b(deal|offer|sale|price|buy)/], ["coins", /\b(ledger|invoice|finance|cfo|money|budget|fundrais)/], ["scale", /\b(legal|law|contract|ip\b|compliance)/], ["lens", /\b(research|scout|search|analy)/], ["shield", /\b(qa|reliab|sre|security|hygiene)/]];
  for (const [k, re] of rules) if (re.test(s)) return k;
  return "mug";
}

export function createHQ({ h, avatarFor, safeColor, openReport, openBot, openNeeds, openRoom, now = () => Date.now() }) {
  // Inline style attributes are blocked by the page's CSP; custom properties go through the CSSOM (style.setProperty), which is allowed.
  const S = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const k in attrs || {}) { if (k === "vars") for (const [p, val] of Object.entries(attrs.vars)) n.style.setProperty(p, String(val)); else n.setAttribute(k, String(attrs[k])); } return n; };
  const seen = new Set();
  let primed = false, lastSig = "", lastEl = null;

  // A desk prop, drawn at (x, y) = its bottom-left on the desk top.
  function prop(kind, x, y, k = 1) {
    const g = S("g", { class: `hq-prop ${kind}`, transform: `translate(${x} ${y}) scale(${k})` });
    const P = (tag, a) => g.append(S(tag, a));
    switch (kind) {
      case "wine": P("path", { d: "M3 -22 L13 -22 L12 -15 Q8 -10 4 -15 Z", class: "pf" }); P("path", { d: "M8 -12 L8 -3 M4 -1 L12 -1", class: "ps" }); P("path", { d: "M18 -1 L18 -18 Q18 -22 21 -24 L21 -27 L24 -27 L24 -24 Q27 -22 27 -18 L27 -1 Z", class: "pd" }); break;
      case "card": P("rect", { x: 2, y: -20, width: 13, height: 18, rx: 1.5, class: "pl", transform: "rotate(-10 8 -10)" }); P("rect", { x: 9, y: -21, width: 13, height: 18, rx: 1.5, class: "pf" }); P("rect", { x: 11, y: -19, width: 9, height: 8, rx: 1, class: "pd" }); break;
      case "plane": P("path", { d: "M2 -10 L26 -14 Q29 -14 28 -12 L8 -6 Z M12 -11 L6 -20 L10 -20 L18 -12 M10 -7 L7 -2 L10 -2 L15 -8", class: "pf" }); break;
      case "calendar": P("rect", { x: 3, y: -20, width: 20, height: 19, rx: 2, class: "pl" }); P("rect", { x: 3, y: -20, width: 20, height: 6, rx: 2, class: "pf" }); for (let i = 0; i < 6; i++) P("rect", { x: 6 + (i % 3) * 5.5, y: -11 + Math.floor(i / 3) * 4.5, width: 3, height: 2.6, class: "pd" }); break;
      case "clipboard": P("rect", { x: 4, y: -22, width: 17, height: 21, rx: 2, class: "pd" }); P("rect", { x: 6, y: -19, width: 13, height: 16, class: "pl" }); P("rect", { x: 9, y: -24, width: 7, height: 4, rx: 1, class: "pf" }); P("path", { d: "M8 -14 L17 -14 M8 -10 L17 -10 M8 -6 L14 -6", class: "ps" }); break;
      case "tag": P("path", { d: "M3 -14 L11 -22 L24 -22 L24 -6 L11 -6 Z", class: "pf" }); P("circle", { cx: 20, cy: -14, r: 2, class: "pl" }); break;
      case "chart": P("rect", { x: 2, y: -24, width: 22, height: 23, rx: 2, class: "pl" }); P("rect", { x: 5, y: -9, width: 4, height: 6, class: "pf" }); P("rect", { x: 11, y: -14, width: 4, height: 11, class: "pd" }); P("rect", { x: 17, y: -20, width: 4, height: 17, class: "pf" }); break;
      case "binder": P("rect", { x: 3, y: -24, width: 19, height: 23, rx: 2, class: "pd" }); P("rect", { x: 7, y: -21, width: 13, height: 17, rx: 1, class: "pl" }); for (let i = 0; i < 3; i++) P("circle", { cx: 5, cy: -19 + i * 7, r: 1.2, class: "pf" }); P("rect", { x: 9, y: -18, width: 4, height: 5, class: "pf" }); P("rect", { x: 14, y: -18, width: 4, height: 5, class: "pf" }); P("rect", { x: 9, y: -11, width: 4, height: 5, class: "pf" }); break;
      case "coins": for (let i = 0; i < 4; i++) P("ellipse", { cx: 13, cy: -4 - i * 4, rx: 9, ry: 3, class: i % 2 ? "pd" : "pf" }); break;
      case "scale": P("path", { d: "M13 -24 L13 -2 M6 -1 L20 -1 M3 -20 L23 -20", class: "ps" }); P("path", { d: "M1 -13 L3 -20 L5 -13 Z M21 -13 L23 -20 L25 -13 Z", class: "pf" }); break;
      case "lens": P("circle", { cx: 11, cy: -14, r: 7, class: "pl" }); P("circle", { cx: 11, cy: -14, r: 7, class: "ps" }); P("path", { d: "M16 -9 L23 -2", class: "ps thick" }); break;
      case "shield": P("path", { d: "M12 -24 L22 -20 L21 -10 Q19 -4 12 -1 Q5 -4 3 -10 L2 -20 Z", class: "pf" }); P("path", { d: "M7 -12 L11 -8 L17 -16", class: "ps" }); break;
      default: P("rect", { x: 6, y: -14, width: 11, height: 13, rx: 2, class: "pf" }); P("path", { d: "M17 -11 Q22 -11 22 -7 Q22 -4 17 -4", class: "ps" }); P("path", { d: "M9 -18 Q11 -21 9 -23 M13 -18 Q15 -21 13 -23", class: "ps steam" });
    }
    return g;
  }

  /** Graphite for the agents and their chairs (the same ids in every desk, so any one of them serves all). */
  function metal() {
    const defs = S("defs");
    for (const [id, stops] of [["hq-metal", ["#5b545c", "#2f2a30", "#141115"]], ["hq-seat", ["#b9b0b6", "#8f868d", "#675f66"]]]) { const g = S("linearGradient", { id, x1: .2, y1: 0, x2: .6, y2: 1 }); stops.forEach((c, i) => g.append(S("stop", { offset: i / 2, "stop-color": c }))); defs.append(g); }
    return defs;
  }

  // A workstation: the bot's face in its chair (the chair is the bot's colour), a desk with its prop, a monitor whose screen shows what it is doing.
  function desk(bot, duty) {
    const wrap = h("div", "hq-ws");
    const svg = S("svg", { viewBox: "2 2 172 98", class: "hq-ws-art", "aria-hidden": "true" });
    svg.style.setProperty("--bc", safeColor(bot.color));
    svg.append(metal());
    svg.append(S("ellipse", { cx: 90, cy: 97, rx: 82, ry: 5, class: "hq-shadow" }));
    // legs and a drawer unit under the desk top, so it reads as furniture standing on the floor
    svg.append(S("rect", { x: 20, y: 84, width: 4, height: 13, rx: 1, class: "hq-leg" }));
    svg.append(S("rect", { x: 118, y: 84, width: 42, height: 13, rx: 1.5, class: "hq-drawer" }));
    svg.append(S("rect", { x: 134, y: 89, width: 10, height: 2, rx: 1, class: "hq-handle" }));
    svg.append(S("rect", { x: 49, y: 8, width: 46, height: 54, rx: 14, class: "hq-chair" }));
    svg.append(S("rect", { x: 55, y: 11, width: 34, height: 4, rx: 3, class: "hq-chair-top" }));
    // the bot sits in its chair: shoulders in its colour behind the desk
    const sit = S("g", { class: "hq-sit" });
    sit.append(S("path", { d: "M47 63 C47 45 57 39 72 39 C87 39 97 45 97 63 Z", class: "hq-body" }), S("path", { d: "M65 39.5 L72 47 L79 39.5", class: "hq-collar" }),
      S("path", { d: "M54 63 C54.5 55 57 50 61 47.5 M90 63 C89.5 55 87 50 83 47.5", class: "hq-seam" }), S("circle", { cx: 72, cy: 55, r: 5, class: "hq-heart glow" }), S("circle", { cx: 72, cy: 55, r: 2, class: "hq-heart" }));
    svg.append(sit);
    svg.append(S("path", { d: "M8 62 L172 62 L164 80 L16 80 Z", class: "hq-desk-top" }));
    svg.append(S("path", { d: "M16 80 L164 80 L164 85 L16 85 Z", class: "hq-desk-edge" }));
    svg.append(S("path", { d: "M14 64.5 L166 64.5", class: "hq-desk-hi" }));
    svg.append(S("rect", { x: 112, y: 24, width: 56, height: 36, rx: 3, class: "hq-mon" }));
    // A screen lit in the bot's colour, and a printed page on the desk, only when it really reported today.
    const today = !!(bot.latest && bot.latest.status === "ok" && new Date(bot.latest.at).toDateString() === new Date(now()).toDateString());
    svg.append(S("rect", { x: 115, y: 27, width: 50, height: 28, rx: 1.5, class: `hq-scr ${duty}${today ? " today" : ""}` }));
    if (duty === "working") {
      // a running job's screen scrolls (clipped to the screen); the lines are not real output, only motion while the job really runs
      const g = S("g", { class: "hq-scroll", "clip-path": "inset(0)" });
      const cl = S("svg", { x: 115, y: 27, width: 50, height: 28, viewBox: "0 0 50 28", overflow: "hidden" });
      for (let i = 0; i < 8; i++) cl.append(S("rect", { x: 4, y: 3 + i * 6.5, width: [36, 24, 30, 18, 33, 26, 38, 20][i], height: 2.4, rx: 1, class: "hq-scr-line hq-roll" }));
      g.append(cl); svg.append(g);
    } else for (let i = 0; i < 3; i++) svg.append(S("rect", { x: 119, y: 32 + i * 6.5, width: [36, 24, 30][i], height: 2.4, rx: 1, class: "hq-scr-line" }));
    svg.append(S("circle", { cx: 162, cy: 57.5, r: 1.3, class: `hq-led ${duty}` }));
    svg.append(S("rect", { x: 136, y: 60, width: 8, height: 3, class: "hq-mon" }));
    if (duty === "working") {
      svg.insertBefore(S("ellipse", { cx: 90, cy: 90, rx: 78, ry: 9, class: "hq-floorglow" }), svg.firstChild);
      svg.append(S("rect", { x: 115, y: 27, width: 14, height: 28, class: "hq-sweep" }));
      svg.append(S("rect", { x: 115, y: 27, width: 50, height: 2.5, class: "hq-scan" }));
      svg.append(S("rect", { x: 117, y: 50, width: 46, height: 3, rx: 1.5, class: "hq-bar-track" }));
      svg.append(S("rect", { x: 117, y: 50, width: 14, height: 3, rx: 1.5, class: "hq-bar" }));
    }
    svg.append(S("rect", { x: 54, y: 66, width: 36, height: 5, rx: 1.5, class: "hq-kbd" }));
    if (today && duty !== "working") { svg.append(S("path", { d: "M90 62 L128 60 L132 84 L94 86 Z", class: "hq-sheet" })); svg.append(S("path", { d: "M90 62 L128 60 L128.6 63.5 L90.6 65.5 Z", class: "hq-sheet-top" })); for (let i = 0; i < 4; i++) svg.append(S("path", { d: `M${96 + i * 0.4} ${69 + i * 4} L${124 + i * 0.4 - (i === 3 ? 10 : 0)} ${67.6 + i * 4}`, class: "hq-sheet-l" })); }
    if (duty === "working") for (let i = 0; i < 3; i++) svg.append(S("circle", { cx: 64 + i * 8, cy: 63, r: 1.8, class: "hq-type", vars: { "animation-delay": `${i * 0.18}s` } }));
    if (duty !== "working" && duty !== "off") {
      // resting forearms on the desk; they only type while a job really runs
      for (const [d0, hx] of [["M50 58 Q51 65 57 66.5", 58], ["M94 58 Q93 65 87 66.5", 86]]) { const g = S("g", { class: "hq-arm rest" }); g.append(S("path", { d: d0, class: "hq-arm-s" }), S("circle", { cx: hx, cy: 66.5, r: 2.8, class: "hq-hand" })); svg.append(g); }
    }
    if (duty === "working") {
      // hands on the keyboard, only while a job really runs
      const arm = (d, hx, cls) => { const g = S("g", { class: `hq-arm ${cls}` }); g.append(S("path", { d, class: "hq-arm-s" }), S("circle", { cx: hx, cy: 67.5, r: 3, class: "hq-hand" })); svg.append(g); };
      arm("M50 57 Q52 66 60 67.5", 61, "a");
      arm("M94 57 Q92 66 84 67.5", 83, "b");
    }
    svg.append(prop(propOf(bot), 4, 64, 1.6));
    wrap.append(svg);
    const face = avatarFor(h, bot, 34); face.classList.add("hq-face");
    wrap.append(face);
    if (duty === "blocked") wrap.append(h("i", "hq-ring"));
    return wrap;
  }

  /** The room's wall: a few large things that belong to the room. Decoration only; the clock shows the real time. */
  function wall(d, n, t) {
    const key = `${d.slug} ${d.name}`.toLowerCase();
    const theme = /card/.test(key) ? "shelf" : /wine|cellar|somm/.test(key) ? "rack" : /manager/.test(key) ? "clock" : /paused/.test(key) ? "blinds" : /front|office|staff|ops|plan/.test(key) ? "board" : "art";
    const items = n <= 1 ? [theme] : n === 2 ? ["window", theme] : ["window", theme, theme === "board" ? "art" : "window"];
    const el = h("div", "hq-wall"); el.setAttribute("aria-hidden", "true");
    for (const k of items) el.append(wallItem(k, t));
    return el;
  }
  function wallItem(k, t) {
    const W = k === "clock" ? 92 : k === "art" ? 56 : 104;
    const svg = S("svg", { viewBox: `0 0 ${W} 44`, class: `hq-wi hq-wi-${k}` });
    svg.style.setProperty("width", `${W}px`);
    const A = (tag, at) => svg.append(S(tag, at));
    if (k === "window" || k === "blinds") {
      A("rect", { x: 1, y: 1, width: W - 2, height: 42, rx: 2, class: "wi-frame" });
      A("rect", { x: 5, y: 5, width: (W - 14) / 2, height: 34, class: "wi-sky" }); A("rect", { x: 9 + (W - 14) / 2, y: 5, width: (W - 14) / 2, height: 34, class: "wi-sky" });
      if (k === "blinds") for (let i = 0; i < 8; i++) A("rect", { x: 4, y: 6 + i * 4.2, width: W - 8, height: 2.6, class: "wi-slat" });
      else { A("path", { d: `M10 34 L22 10 L28 10 L16 34 Z`, class: "wi-glare" }); A("path", { d: `M${W / 2 + 10} 34 L${W / 2 + 20} 14 L${W / 2 + 24} 14 L${W / 2 + 14} 34 Z`, class: "wi-glare" }); }
      A("rect", { x: 0, y: 41, width: W, height: 3, rx: 1, class: "wi-sill" });
    } else if (k === "shelf") {
      for (let r = 0; r < 2; r++) {
        for (let i = 0; i < 6; i++) { const x = 6 + i * 16; A("rect", { x, y: 3 + r * 21, width: 12, height: 16, rx: 1.5, class: "wi-slab" }); A("rect", { x: x + 1.5, y: 4.5 + r * 21, width: 9, height: 3, class: `wi-label c${(i + r) % 4}` }); A("rect", { x: x + 2.5, y: 9 + r * 21, width: 7, height: 8, class: "wi-card" }); }
        A("rect", { x: 1, y: 19 + r * 21, width: W - 2, height: 3, rx: 1, class: "wi-plank" });
      }
    } else if (k === "rack") {
      A("rect", { x: 1, y: 1, width: W - 2, height: 42, rx: 3, class: "wi-rack" });
      A("rect", { x: 4, y: 4, width: W - 8, height: 36, rx: 2, class: "wi-rack-glow" });
      for (let r = 0; r < 4; r++) for (let i = 0; i < 9; i++) A("circle", { cx: 10 + i * 10.6, cy: 9 + r * 9, r: 3.4, class: `wi-bottle${(r * 9 + i) % 5 === 2 ? " light" : ""}` });
    } else if (k === "board") {
      A("rect", { x: 1, y: 1, width: W - 2, height: 42, rx: 2, class: "wi-cork" });
      const notes = [[8, 6], [30, 10], [54, 5], [78, 9], [14, 24], [44, 25], [70, 24]];
      notes.forEach(([x, y], i) => { A("rect", { x, y, width: 16, height: 13, rx: 1, class: `wi-note c${i % 4}` }); A("circle", { cx: x + 8, cy: y + 1.5, r: 1.3, class: "wi-pin" }); });
      A("path", { d: "M16 8 L38 12 L62 7 L86 11 M22 26 L52 27 L78 26", class: "wi-thread" });
    } else if (k === "clock") {
      // a digital wall clock with the real local time, kept current every few seconds
      A("rect", { x: 1, y: 3, width: W - 2, height: 38, rx: 5, class: "wi-digi-box" });
      const tx = S("text", { x: W / 2, y: 29, "text-anchor": "middle", class: "wi-digi" }); tx.textContent = wallTime(t); svg.append(tx);
      startWallClock();
    } else {
      A("rect", { x: 1, y: 3, width: W - 2, height: 38, rx: 1.5, class: "wi-frame" }); A("rect", { x: 5, y: 7, width: W - 10, height: 30, class: "wi-canvas" });
      A("circle", { cx: 20, cy: 20, r: 7, class: "wi-note c1" }); A("path", { d: `M5 37 L22 24 L32 31 L42 22 L${W - 5} 33 L${W - 5} 37 Z`, class: "wi-note c2" });
    }
    return svg;
  }
  let phone = false; // narrow screens get the short day ("Mon 10:04 AM") so "Next:" stays on one line
  const shortNext = (at, t) => nextText(at, t).replace(/^tomorrow /, `${new Date(at).toLocaleDateString("en-US", { weekday: "short" })} `);
  /** A job description cut at a word, never mid-word. */
  const cutWords = (x, n = 66) => (x && x.length > n ? `${x.slice(0, n).replace(/[\s,;:]+\S*$/, "")}\u2026` : x);
  let quiet = false; // no bot on a schedule: the headline says so once, so desks do not repeat it
  function workstation(bot, t, paused = false) {
    const raw = dutyOf(bot, t);
    const duty = paused && raw !== "working" && raw !== "blocked" ? "paused" : raw;
    const card = h("button", `hq-desk ${duty}`); card.type = "button";
    card.style.setProperty("--bc", safeColor(bot.color));
    const latest = bot.latest;
    card.title = latest && latest.threadId ? `Open ${bot.name}'s report` : `Open ${bot.name}`;
    card.addEventListener("click", () => { if (duty === "blocked") openNeeds(); else if (latest && latest.threadId) openReport(latest.threadId); else openBot(bot); });
    card.append(desk(bot, duty === "paused" ? "off" : duty));
    const plate = h("div", "hq-plate");
    const nm = h("strong", "hq-name", bot.name);
    const word = duty === "working" && bot.running ? "At work"
      : duty === "idle" && onCall(bot) ? "On call"
      : duty === "idle" && latest && latest.status === "ok" ? `Reported ${whenText(latest.at, t).replace(/^yesterday\b.*/, "yesterday")}`
      : duty === "idle" && latest ? `Last run failed ${whenText(latest.at, t)}`
      : duty === "idle" && bot.next ? `First run ${nextText(bot.next.at, t)}`
      : duty === "fresh" ? `Just reported, ${whenText(latest.at, t)}` : DUTY_WORD[duty];
    const st = h("span", `hq-duty ${duty}${onCall(bot) && duty === "idle" ? " oncall" : ""}${duty === "idle" && !onCall(bot) && !(latest && latest.status === "ok" && new Date(latest.at).toDateString() === new Date(t).toDateString()) ? " older" : ""}`); st.append(h("i", ""), document.createTextNode(nb(word)));
    if (duty === "off") st.lastChild.textContent = nb("No job yet"); // one label everywhere for a bot without a daily job
    plate.append(nm, st);
    card.append(plate);
    const note = h("div", "hq-note");
    if (latest) {
      // The takeaway (the line under the headline) when it is a whole sentence; a fragment falls back to the headline.
      const whole = latest.detail && /^["\u201c$\d\p{Lu}]/u.test(latest.detail) && latest.detail.length >= 24;
      const take = latest.status === "ok" ? latest.headline : `Last run failed: ${latest.headline}`; void whole;
      note.append(h("span", "hq-note-k found", latest.status === "ok" ? "Latest report" : "Last run"));
      const fp = h("p", `hq-find${latest.status !== "ok" ? " bad" : ""}`, take); fp.title = latest.status === "ok" ? `${latest.headline}${latest.detail ? ` \u2014 ${latest.detail}` : ""}` : take;
      note.append(fp);
      const meta = h("p", "hq-when");
      // the job name shows in the right column with the full finding; the desk keeps the headline and what runs next
      if (!bot.next) meta.append(h("span", "", latest.name));
      // the next run names its own job when it is not the one that just reported
      if (bot.next) {
        const other = bot.next.name && bot.next.name !== latest.name;
        const nx = h("span", "hq-next", other ? `Next: ${bot.next.name}` : nb(`Next: ${shortNext(bot.next.at, t)}`));
        if (other) nx.append(h("span", "hq-next-at", nb(shortNext(bot.next.at, t))));
        meta.append(nx);
      }
      note.append(meta);
      if (duty === "working" && bot.running) { const m = h("span", "hq-now-t", nb(`Started ${clockText(bot.running.at)} · `)); m.append(liveSince(bot.running.at)); meta.append(m); }
    } else if (bot.task) {
      note.append(h("p", "hq-find", bot.task.title));
      note.append(h("p", "hq-when", bot.id === "main" ? "Your main Daebot" : "Working on it"));
    } else if (duty === "working" && bot.running) {
      // a desk running its first job shows the run itself: the job's own name, when it started, how long so far
      note.append(h("span", "hq-note-k run", "Running now"));
      note.append(h("p", "hq-find", bot.running.name));
      if (bot.purpose) { note.append(h("span", "hq-note-k sub", "What it does")); note.append(h("p", "hq-find dim two", cutWords(bot.purpose, 60))); }
    } else {
      // The main desk already says "Daebot · On call"; drop the "Your main Daebot:" lead so its job reads in two lines.
      const pur = bot.id === "main" && bot.purpose ? bot.purpose.replace(/^your main daebot:\s*/i, "").replace(/^./, (c) => c.toUpperCase()) : bot.purpose;
      const hasJob = !!(pur || bot.id === "main");
      note.append(h("span", "hq-note-k", hasJob ? "What it does" : "No reports yet")); // a bot with no purpose gets an honest label, not "What it does: No report yet"
      note.append(h("p", "hq-find dim", cutWords(pur) || (bot.id === "main" ? "Plans, builds and directs your bots" : "Give it a daily job and its reports land here.")));
      if (duty !== "off") note.append(h("p", "hq-when", bot.next ? nb(`First report ${nextText(bot.next.at, t)}`) : bot.id === "main" ? "On call any time" : onCall(bot) ? "Ask it any time" : duty === "paused" ? "Its jobs are switched off." : ""));
    }
    if (duty === "working" && bot.running && !latest) { const p = h("p", "hq-when hq-now-t"); p.append(h("span", "", nb(`Started ${clockText(bot.running.at)}`)), liveSince(bot.running.at)); note.append(p); }
    card.append(note);
    // A report that came in a moment ago rises toward the Brain, once.
    if (latest && latest.status === "ok" && !seen.has(latest.id)) {
      if (primed && t - latest.at <= FRESH_MS) card.append(h("i", "hq-paper"));
      seen.add(latest.id);
    }
    return card;
  }

  function room(d, v, t) {
    const bots = d.bots.map((id) => v.bots.find((b) => b.id === id)).filter(Boolean);
    const el = h("section", `hq-room pal-${d.palette || "indigo"}`);
    el.style.gridColumn = `span ${roomSpan("dept", bots.length)}`;
    const head = h("header", "hq-room-head");
    const at = bots.filter((b) => b.status === "working").length;
    const off = bots.filter((b) => dutyOf(b, t) === "off").length;
    head.append(h("h3", "", d.name));
    const sub = h("span", "hq-room-sub", `${bots.length} ${bots.length === 1 ? "bot" : "bots"}${at ? ` · ${at} at work` : ""}${d.needsYou ? ` · ${d.needsYou} waiting on you` : ""}`);
    const quiet = !(v.scheduled || []).length;
    const idle = d.slug === "paused" || quiet ? [] : bots.filter((b) => dutyOf(b, t) === "off");
    if (idle.length) {
      sub.append(document.createTextNode(` · ${idle.length === bots.length ? "no daily job yet" : `${idle.length} without a daily job`} · `));
      const go = h("button", "hq-give", "Give one a job"); go.type = "button"; go.style.setProperty("--bc", safeColor(idle[0].color));
      go.addEventListener("click", () => openBot(idle[0])); sub.append(go);
    }
    head.append(sub);
    el.append(head);
    // A whiteboard on the room's wall with the room's next scheduled run (real schedule, nothing when none).
    const nexts = bots.filter((b) => b.next && b.next.at).sort((a, b) => a.next.at - b.next.at);
    let wb = null;
    if (nexts.length && d.slug !== "paused") {
      wb = h("div", "hq-wb"); wb.setAttribute("aria-label", `${d.name}: next run`);
      wb.append(h("b", "", "Next"), h("span", "", nb(shortNext(nexts[0].next.at, t))));
    }
    const wallEl = wall(d, bots.length, t);
    // an empty board when nothing is scheduled: the decor stays put and the wall does not shout a negative
    if (!wb && d.slug !== "paused" && d.slug !== "manager-office") {
      // nothing scheduled in this room: the board offers the one real action, giving a bot a daily job
      wb = h("div", "hq-wb blank"); wb.setAttribute("aria-label", `${d.name}: no run scheduled`);
      const free = bots.find((b) => dutyOf(b, t) === "off") || bots[0];
      if (free) { const go = h("button", "hq-give", "Give one a job"); go.type = "button"; go.style.setProperty("--bc", safeColor(free.color)); go.addEventListener("click", () => openBot(free)); wb.append(go); }
    }
    if (wb) {
      // the board has a fixed spot on every wall (blank when nothing is scheduled), so the decor never moves; phones keep only the room's own item beside it
      if (phone && wallEl.children.length >= 2) { const keep = wallEl.children[1]; wallEl.replaceChildren(keep); }
      else if (wallEl.children.length >= 3) wallEl.lastChild.remove(); else if (wallEl.children.length === 2) wallEl.firstChild.remove();
      wallEl.prepend(wb);
    }
    el.append(wallEl);
    const grid = h("div", "hq-desks");
    for (const b of bots) grid.append(workstation(b, t, d.slug === "paused"));
    el.append(grid);
    return el;
  }

  // The Manager office's whiteboard: what runs next, soonest first.
  function whiteboard(v, t) {
    const wb = h("section", "hq-board"); wb.setAttribute("aria-label", "Coming up");
    const head = h("header", "hq-room-head"); head.append(h("h3", "", "Coming up"));
    const all = upcoming(v, t);
    wb.append(head);
    const next = all.slice(0, 3);
    if (!next.length) { wb.append(h("p", "hq-empty", "Nothing timed yet.")); return wb; }
    const ol = h("ol", "hq-times");
    for (const s of next) {
      const b = (v.bots || []).find((y) => y.name === s.botName);
      const li = h("li", ""); li.style.setProperty("--bc", safeColor(b && b.color));
      li.append(h("time", "", nextText(s.nextDueAt, t)), h("b", "", s.botName), h("span", "", s.name));
      ol.append(li);
    }
    wb.append(ol);
    if (all.length > next.length) wb.append(h("p", "hq-more", `+${all.length - next.length} more ahead`));
    return wb;
  }

  // The Brain: MIND in the middle of the building. Each bot is a node; its link lights when it reported today.
  function brain(v, t) {
    const el = h("section", "hq-room hq-brain");
    el.style.gridColumn = "span 6";
    const head = h("header", "hq-room-head");
    head.append(h("h3", "", "The Brain"));
    const filedToday = (v.today && v.today.filed) || 0;
    head.append(h("span", "hq-room-sub", v.brain.inMind ? `Your MIND · ${v.brain.inMind} filed in 2 weeks${filedToday ? ` · ${filedToday} today` : ""}` : "Your MIND · nothing filed by bots yet"));
    el.append(head);
    const bots = v.bots.filter((b) => b.id !== "main");
    const since = (v.today && v.today.since) || startOfDay(t);
    const svg = S("svg", { viewBox: "-66 -42 372 218", class: "hq-brain-art", role: "img", "aria-label": `The Brain: your MIND. ${bots.length} bots report into it.` });
    const cx = 120, cy = 75, R = 56;
    const active = bots.some((b) => b.latest && b.latest.at >= since);
    const ring = S("g", { class: `hq-brain-ring${active ? " turning" : ""}` });
    ring.append(S("circle", { cx, cy, r: R + 10, class: "hq-orbit" }));
    ring.append(S("circle", { cx, cy, r: R - 18, class: "hq-orbit dim" }));
    el.append(svg);
    svg.append(ring);
    bots.forEach((b, i) => {
      const a = (i / Math.max(1, bots.length)) * Math.PI * 2 - Math.PI / 2;
      const x = cx + Math.cos(a) * R * 1.45, y = cy + Math.sin(a) * R * 1.25;
      const lit = b.latest && b.latest.status === "ok" && b.latest.at >= since;
      svg.append(S("line", { x1: cx, y1: cy, x2: x, y2: y, class: `hq-link${lit ? " lit" : ""}${b.status === "working" ? " busy" : ""}`, vars: { "--bc": safeColor(b.color) } }));
      const n = S("circle", { cx: x, cy: y, r: lit ? 5 : 3.6, class: `hq-node${lit ? " lit" : ""}`, vars: { "--bc": safeColor(b.color) } });
      const tt = S("title", {}); tt.textContent = `${b.name}${lit ? `: reported ${whenText(b.latest.at, t)}` : ""}`; n.append(tt);
      svg.append(n);
      const lx = x + (Math.cos(a) >= 0 ? 7 : -7), ly = y + (Math.abs(Math.cos(a)) < 0.3 ? (Math.sin(a) < 0 ? -7 : 12) : 3);
      const lab = S("text", { x: Math.abs(Math.cos(a)) < 0.3 ? x : lx, y: ly, class: `hq-node-t${lit ? " lit" : ""}`, "text-anchor": Math.abs(Math.cos(a)) < 0.3 ? "middle" : Math.cos(a) >= 0 ? "start" : "end" });
      const words = b.name.split(" ");
      if (b.name.length > 14 && words.length > 1) {
        let cut = 1, best = Infinity;
        for (let k = 1; k < words.length; k++) { const d = Math.abs(words.slice(0, k).join(" ").length - words.slice(k).join(" ").length); if (d < best) { best = d; cut = k; } }
        const up = Math.sin(a) < -0.3 && Math.abs(Math.cos(a)) < 0.3;
        [words.slice(0, cut).join(" "), words.slice(cut).join(" ")].forEach((w, k) => { const ts = S("tspan", { x: lab.getAttribute("x"), dy: k ? "1.1em" : up ? "-1.1em" : Math.abs(Math.cos(a)) >= 0.3 ? "-0.45em" : "0" }); ts.textContent = w; lab.append(ts); });
      } else lab.textContent = b.name;
      svg.append(lab);
    });
    svg.append(S("circle", { cx, cy, r: 22, class: "hq-core" }));
    const word = S("text", { x: cx, y: cy + 4, class: "hq-core-t", "text-anchor": "middle" }); word.textContent = "MIND"; svg.append(word);
    const filed = (v.results || []).filter((r) => r.filed && r.status === "ok").slice(0, 3);
    if (filed.length) {
      const ol = h("ol", "hq-filed"); ol.setAttribute("aria-label", "Newest in MIND");
      for (const f of filed) { const li = h("li", ""); li.append(h("b", "", f.headline), h("span", "", nb(`${f.botName} · ${whenText(f.at, t)}`))); ol.append(li); }
      el.append(h("p", "hq-filed-t", "Newest in your MIND"), ol);
    }
    const open = h("button", "hq-link-btn", "Explore your MIND"); open.type = "button"; open.addEventListener("click", () => openRoom("mymind"));
    el.append(open);
    return el;
  }

  function rail(v, t, taskBox, phone) {
    const r = h("aside", "hq-rail"); r.setAttribute("aria-label", "What your bots found and what runs next");
    if ((v.needsYou || []).length) {
      const n = h("button", "hq-needs"); n.type = "button";
      n.append(h("strong", "", `${v.needsYou.length} waiting on you`), h("span", "", v.needsYou[0].title));
      n.addEventListener("click", () => openNeeds());
      r.append(n);
    }
    if (!phone) { const nbx = nowBox(v, t); if (nbx) r.append(nbx); }
    if (!phone && v.brain) {
      // Your MIND, from the first screen: what the bots have filed (real counts), each bot a dot lit when it reported today
      const since = (v.today && v.today.since) || startOfDay(t);
      const mb = h("button", "hq-mindbar"); mb.type = "button"; mb.addEventListener("click", () => openRoom("mymind"));
      const dots = h("span", "hq-mind-dots"); dots.setAttribute("aria-hidden", "true");
      for (const b of v.bots.filter((x) => x.id !== "main")) { const lit = !!(b.latest && b.latest.status === "ok" && b.latest.at >= since); const i = h("i", lit ? "lit" : ""); i.style.setProperty("--bc", safeColor(b.color)); dots.append(i); }
      const filedToday = (v.today && v.today.filed) || 0;
      const tx = h("span", "hq-mind-tx"); tx.append(h("b", "", "Your MIND"), h("span", "", v.brain.inMind ? nb(`${filedToday ? `${filedToday} filed to your MIND today · ` : ""}${v.brain.inMind} in 2 weeks`) : "Nothing filed by bots yet"));
      mb.append(h("span", "hq-mind-core", "M"), tx, h("span", "hq-mind-go", "Explore →"));
      r.append(mb);
    }
    // findings lead the column; what runs next follows them
    const board = upcoming(v, t).length ? whiteboard(v, t) : null;
    if (board && phone) r.append(board);
    const found = h("section", "hq-feed");
    const fh = h("header", "hq-rail-head"); fh.append(h("h3", "", "What your bots found"));
    const allBtn = h("button", "hq-link-btn", "All reports"); allBtn.type = "button"; allBtn.addEventListener("click", () => openRoom("today"));
    fh.append(allBtn);
    found.append(fh);
    const results = (v.results || []).slice(0, phone ? 4 : 5);
    if (!results.length) {
      found.append(h("p", "hq-empty", "Nothing filed yet. This is how reports get here:"));
      const steps = h("ol", "hq-steps");
      for (const s of ["Give a bot a daily or weekly job, like a morning brief or a price check.", "It runs on time, even while you are away.", "What it finds lands here, newest first, and is filed in your MIND."]) steps.append(h("li", "", s));
      found.append(steps);
      const freeAll = (v.bots || []).filter((b) => b.id !== "main" && !b.next && b.department !== "paused" && !onCall(b)); // give-it-a-job only for bots with no purpose
      const free = freeAll.slice(0, 3);
      if (free.length) {
        found.append(h("p", "hq-cta-t", "Start with one:"));
        const ul = h("div", "hq-ctas");
        for (const b of free) {
          const go = h("button", "hq-cta hq-cta-card"); go.type = "button";
          go.style.setProperty("--bc", safeColor(b.color));
          const tx = h("span", "hq-cta-tx"); tx.append(h("b", "", `Give ${b.name} a daily job`));
          if (b.purpose) tx.append(h("span", "", b.purpose));
          go.append(avatarFor(h, b, 30), tx);
          go.addEventListener("click", () => openBot(b));
          ul.append(go);
        }
        if (freeAll.length > free.length) ul.append(h("span", "hq-more", `and ${freeAll.length - free.length} more on their desks`));
        found.append(ul);
      }
    }
    const ul = h("ol", "hq-items");
    for (const x of results) ul.append(feedItem(v, x, t));
    found.append(ul);
    r.append(found);
    if (board && !phone) r.append(board);
    if (taskBox) r.append(taskBox);
    return r;
  }

  /** One report in the findings list: who, when, the headline, the takeaway, and one click to the report. */
  function feedItem(v, x, t) {
      const li = h("li", `hq-item${x.status !== "ok" ? " bad" : ""}`);
      const b = (v.bots || []).find((y) => y.id === x.bot) || { id: x.bot, name: x.botName };
      const btn = h("button", "hq-item-btn"); btn.type = "button";
      btn.append(avatarFor(h, b, 30));
      const body = h("span", "hq-item-body");
      const top = h("span", "hq-item-top"); top.append(h("b", "", x.botName), h("time", "", nb(whenText(x.at, t))));
      body.append(top, h("span", "hq-item-head", x.status === "ok" ? x.headline : `Failed: ${x.headline}`));
      if (x.detail) body.append(h("span", "hq-item-detail", x.detail));
      const foot = h("span", "hq-item-foot"); foot.append(h("span", "hq-item-src", `${x.name}${x.filed ? " · filed to MIND" : ""}`));
      if (x.threadId) foot.append(h("span", "hq-open", "Open report \u2192"));
      body.append(foot);
      btn.append(body);
      if (x.threadId) btn.addEventListener("click", () => openReport(x.threadId)); else btn.disabled = true;
      li.append(btn);
    return li;
  }

  /** Bots running a job right now, with when each started and how long it has run (real run state only). */
  function nowBox(v, t) {
    const busy = (v.bots || []).filter((b) => b.status === "working" && b.running);
    if (busy.length < (phone ? 1 : 2)) return null; // one running job already leads the desktop header and its desk
    const now = h("section", "hq-nowbox"); now.setAttribute("aria-label", "At work now");
    now.append(h("h3", "", "At work now"));
    for (const b of busy) {
      const row = h("button", "hq-now-row"); row.type = "button"; row.style.setProperty("--bc", safeColor(b.color));
      row.append(avatarFor(h, b, 26));
      const tx = h("span", ""); tx.append(h("b", "", b.name), h("span", "", nb(`${b.running.name} · started ${clockText(b.running.at)}`)), liveSince(b.running.at, "hq-now-t"));
      row.append(tx); row.addEventListener("click", () => openBot(b)); now.append(row);
    }
    return now;
  }

  /** Phones: what is happening and the newest report, right under the faces. */
  function phoneTop(v, t) {
    const el = h("div", "hq-phone-top");
    // the running job leads the phone header and its desk; no third copy here
    const found = (v.results || []).filter((r) => r.status === "ok" && r.headline).slice(0, 2);
    if (found.length) {
      const sec = h("section", "hq-newest hq-found-mini"); sec.append(h("h3", "", "What your bots found"));
      for (const r of found) { const b = h(r.threadId ? "button" : "div", "hq-mini"); if (r.threadId) { b.type = "button"; b.addEventListener("click", () => openReport(r.threadId)); } b.append(h("b", "", r.headline), h("span", "", nb(`${r.botName} · ${whenText(r.at, t)}`))); sec.append(b); }
      el.append(sec);
    }
    const x = (v.results || [])[0];
    if (!x && quiet) {
      // a quiet office says how to start, on the first screen
      const sec = h("section", "hq-newest hq-start"); sec.append(h("h3", "", "How reports get here"));
      const ol = h("ol", "hq-steps"); for (const step of ["Tap a bot and give it a daily job.", "It runs on time, even while you are away.", "What it finds lands here and in your MIND."]) ol.append(h("li", "", step));
      sec.append(ol); el.append(sec);
    }
    // the newest report already leads the phone header and the findings list; no third copy here
    return el.childNodes.length ? el : null;
  }

  // Phones: every bot in one row, its status dot on its face; a tap opens its latest report.
  function strip(v, t) {
    const el = h("nav", "hq-strip"); el.setAttribute("aria-label", "Your bots");
    el.style.setProperty("--n", String(Math.min(4, v.bots.length)));
    for (const b of v.bots) {
      const raw = dutyOf(b, t);
      const duty = b.department === "paused" && raw !== "working" && raw !== "blocked" ? "paused" : raw;
      const btn = h("button", `hq-chip ${duty}`); btn.type = "button";
      btn.style.setProperty("--bc", safeColor(b.color));
      const f = h("span", "hq-chip-face"); f.append(avatarFor(h, b, 38), h("i", ""));

      btn.append(f, h("span", "hq-chip-name", b.name));
      const today = !!(b.latest && b.latest.status === "ok" && new Date(b.latest.at).toDateString() === new Date(t).toDateString());
      if (duty === "idle" && !today && !onCall(b)) btn.classList.add("waiting");
      if (today) btn.classList.add("today");
      if (onCall(b) && duty === "idle") btn.classList.add("oncall");
      const when = duty === "idle" && b.latest && b.latest.status === "ok" ? (today ? clockText(b.latest.at) : `reported ${whenText(b.latest.at, t).replace(/^yesterday\b.*/, "yesterday").replace(/^(\w{3}) .*/, "$1")}`) : "";
      const word = ({ working: "at work", blocked: "needs you", paused: "paused", off: "no job yet", fresh: "just reported" }[duty]) || (duty === "idle" && onCall(b) ? "on call" : when ? nb(when) : "");
      if (word) btn.append(h("span", "hq-chip-state", word));
      btn.title = `${b.name}: ${DUTY_WORD[duty]}`;
      btn.addEventListener("click", () => { if (duty === "blocked") openNeeds(); else if (b.latest && b.latest.threadId) openReport(b.latest.threadId); else openBot(b); });
      el.append(btn);
    }
    return el;
  }

  /** The whole HQ for one view. Reuses the last tree when nothing it shows has changed (so running animations do not restart). */
  function render(v, opts = {}) {
    const t = now();
    const sig = JSON.stringify([v.bots.map((b) => [b.id, b.name, b.color, b.face, b.status, b.needs, b.latest && b.latest.id, b.next && b.next.at, b.running && b.running.name, b.task && b.task.title]), v.departments.map((d) => [d.slug, d.name, d.palette, d.bots]), (v.results || []).map((r) => r.id), (v.scheduled || []).map((s) => s.nextDueAt), (v.needsYou || []).length, v.today, Math.floor(t / 60_000), !!opts.phone]);
    if (sig === lastSig && lastEl) { if (opts.taskBox && opts.taskBox.parentElement !== lastEl.querySelector(".hq-rail")) { const rl = lastEl.querySelector(".hq-rail"); const fd = rl && rl.querySelector(".hq-feed"); if (rl) rl.insertBefore(opts.taskBox, fd ? fd.nextSibling : null); } return lastEl; }
    lastSig = sig;
    quiet = !(v.scheduled || []).length; phone = !!opts.phone;
    const root = h("div", `hq${opts.phone ? " phone" : ""}${quiet ? " quiet" : ""}`);
    const line = h("p", "hq-day"); line.setAttribute("role", "status");
    const dl = dayLine(v, t);
    // Lead with what was found today (real report headline, one click to it); the counts and next run follow.
    // The state of the day leads; today's newest real finding follows as a link. Who is at work shows on its desk and in the At work box, not here again.
    const lf = leadFind(v, t);
    const rest = dl.slice(1).filter((x) => !/^\d+ at work now/.test(x));
    const runners = (v.bots || []).filter((b) => b.status === "working" && b.running);
    if (runners.length) { const rl = h("button", "hq-day-run"); rl.type = "button"; rl.title = "Show the desk at work"; rl.addEventListener("click", () => { const dk = document.querySelector(".hq-desk.working"); if (dk) dk.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" }); }); rl.append(h("i", "")); runners.slice(0, 2).forEach((b, i) => { rl.append(document.createTextNode(nb(`${i ? " · " : ""}${b.name} is running ${b.running.name} · `)), liveSince(b.running.at)); }); line.append(rl); }
    if (dl.length) line.append(h("span", `hq-day-lead${runners.length ? " second" : ""}`, dl[0]));
    if (opts.phone && (lf || rest.length) && !runners.length) {
      // Phones: two short lines, who reported last and what runs next; the report card below carries the title.
      const lx = lf && (v.results || []).find((r) => r.status === "ok" && r.headline);
      if (lx) { const a = h(lx.threadId ? "button" : "span", "hq-day-rest hq-day-find", nb(`Newest · ${lx.botName}, ${whenText(lx.at, t)}`)); if (lx.threadId) { a.type = "button"; a.addEventListener("click", () => openReport(lx.threadId)); } line.append(a); }
      const nx = upcoming(v, t)[0];
      if (nx) line.append(h("span", "hq-day-rest", nb(`Next · ${nx.botName}, ${nextText(nx.nextDueAt, t)}`)));
    } else if (!opts.phone && (lf || rest.length) && !runners.length) {
      // while a job runs, the running line leads and the next run stays in Coming up
      const sub = h("span", "hq-day-rest");
      if (false && lf) { // the newest finding leads the right column; the desktop header does not repeat it
        sub.append(document.createTextNode("Newest: "));
        const a = h(lf.threadId ? "button" : "span", "hq-day-find", lf.text);
        if (lf.threadId) { a.type = "button"; a.title = "Open this report"; a.addEventListener("click", () => openReport(lf.threadId)); }
        sub.append(a);
        if (rest.length) sub.append(document.createTextNode(` · ${rest.join(" · ")}`));
      } else sub.append(document.createTextNode(rest.join(" · ")));
      line.append(sub);
    }
    root.append(line);
    const main = h("div", "hq-main");
    const floor = h("div", "hq-floor"); floor.setAttribute("aria-label", "The office");
    for (const r of roomPlan(v)) { if (r.kind === "board") continue; floor.append(r.kind === "brain" ? brain(v, t) : r.kind === "board" ? whiteboard(v, t) : room(r.dept, v, t)); }
    // Phones read top to bottom: what the bots found comes before the building.
    if (opts.phone) { main.append(strip(v, t)); const top = phoneTop(v, t); if (top) main.append(top); main.append(floor, rail(v, t, opts.taskBox, true)); } else main.append(floor, rail(v, t, opts.taskBox, false));
    root.append(main);
    primed = true;
    lastEl = root;
    return root;
  }
  return { render, reset: () => { lastSig = ""; lastEl = null; } };
}
