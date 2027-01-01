// Daebot Studio: the user's bots as workers in a dark isometric office (the view behind the Studio tab). Studio 5: the floor is drawn
// from the account's own layout (GET /studio .layout + each department's palette, slot and card stats), which the Studio Builder on the
// server builds from the account's bots and keeps current; this file is the one renderer every account shares. One department is one island;
// each bot is a desk on its island, drawn with its own face and LED colour; the main Daebot sits in the Manager office; MIND is the
// Brain in the middle (THE BRAIN, a node graph on a grey platform, walkways to every island); dotted arcs are bot_talk traffic between
// islands with dots walking them. A card floats over each island (name, N agents, the two stats its layout picked, doing · next · done,
// a yellow "N waiting approval" pill that opens the task board). The top bar shows the workspace, the apps it is connected to, what it
// runs headless on and a live clock; the rooms are tabs under it. The right column is the task status (a new-task box, six filter
// pills with counts, cards with a progress pill) or the bot talk log. Everything is built with createElement/createElementNS and
// textContent: no innerHTML anywhere. Pure helpers are exported for tests; the DOM lives in initStudio.
import { faceSvg } from "./faces.js";
import { isFolded, setFolded } from "./studio-alert-fold.js";
import { roomOrg, commonPrefix, shortName } from "./studio-org.js";
import { createAuditRoom } from "./studio-audit.js";
import { outsideBots, outsideDept, outsideSheet, connectBox, OUTSIDE_SLUG } from "./studio-outside.js";
import { createOfficeEditor } from "./studio-editor.js";
import { teamSheet } from "./studio-hire.js";
import { roomPortfolio, portfolioBridge } from "./studio-portfolio.js";
import { proofChips } from "./board.js";
import { markFor } from "./apps-icons.js";
import { initProjects } from "./projects.js";
import { roomGoals, goalForm, sendBackForm, deliverablesShelf, sendBackText, mergeLinked, closeBtn } from "./studio-goals.js";
import { liveLayer, bubbleText, islandSpendRow, botSpend, sheetBits, finishedSince, playChime, unlockAudio } from "./studio-activity.js";
import { createMyMindRoom } from "./studio-mymind.js";
import { createBrainExplorer, brainHubs, layoutGraph, hashStr } from "./studio-brain.js";
import { createHQ, readLook, LOOK_KEY } from "./studio-hq.js";
import { createOrbit, osKind } from "./studio-orbit.js";
import { createSheet, handoffPicker, botSheet, personSheet, needCard, addPersonForm, phoneOffice, avatarFor, mergePeople, mentionAt, mentionMatches, parseMentions, paletteItems, timeline, partOfDay, briefFor, STATUS_WORD, reactions, joinForm, QUICK_REPLIES, dropBrief, presenceText, byPresence } from "./studio-plus.js";

const NS = "http://www.w3.org/2000/svg";
export const REFRESH_MS = 10000;
export const VIEW_W = 1000, VIEW_H = 640;
export const STATUS = { idle: "Idle", working: "Working", blocked: "Needs you" };
export const FILTERS = [["all", "All"], ["waiting", "Waiting"], ["in_progress", "In progress"], ["not_started", "Backlog"], ["ready_to_test", "Done"]];
export const LIGHT = { not_started: "red", in_progress: "yellow", ready_to_test: "green", stopped: "red", cancelled: "grey" };
export const ROOMS = [["orbit", "Overview"], ["overview", "Office"], ["projects", "Projects"], ["goals", "Goals"], ["people", "People"], ["org", "Org chart"], ["audit", "Audit"], ["today", "Today"], ["live", "Live"], ["office", "Manager office"], ["meeting", "Meeting room"], ["lounge", "Lounge"], ["workspaces", "Workspaces"], ["team", "Token team"], ["pipelines", "Pipelines"], ["portfolio", "Portfolio"], ["mymind", "My MIND"]];
/** Stage marks for an island: done ✓, running ◐, failed ✗, todo ○. */
/** The Live room (helpers and loops, agents/hub.ts) refreshes this often while something runs or the room is open. */
export const LIVE_MS = 2000;
/** Rooms every office has, whatever its saved layout lists. */
export const ALWAYS_ROOMS = ["orbit", "overview", "projects", "goals", "people", "org", "audit", "today", "live", "portfolio", "mymind"];
/** Rooms that need the desktop app (the Portfolio reads the accounts saved on this computer). */
export const roomHere = (key) => key !== "portfolio" || !!portfolioBridge();
/** The phone tab bar (five fit at 390px); every other room is under More. */
export const TAB_ROOMS = ["orbit", "overview", "projects", "people", "today"];
/** Studio 7: changes arrive over the live feed (GET /studio/events); this slow poll only covers a dropped feed or a change made elsewhere (a MIND board edit). */
export const FALLBACK_MS = 30000;
/** One line under each room in the phone's More sheet. */
export const MORE_ROOM_HINT = { goals: "Your goals, the projects serving them and how far each has come", org: "Who reports to whom, and what each bot is doing", audit: "Every outward action a bot took or tried, and who allowed it", office: "Dae's desk, its last turn and its tasks", meeting: "What the bots said to each other; join in", lounge: "Bots with nothing to do right now", workspaces: "Every department and its bots", team: "Which models did the work and what it cost", pipelines: "Staged pipelines and the skills they use", portfolio: "Every account on this computer, side by side", mymind: "Your MIND and every MIND you own, as one live graph" };
/** Presence (online, away, last seen) is re-read this often even when no presence frame arrives. */
export const PRESENCE_MS = 60000;
/** Under this width the Studio is the phone office (cards, not the isometric floor). */
export const PHONE_MAX = 760;
export const KIND_LABEL = { explore: "Explore", research: "Research", review: "Review", plan: "Plan", build: "Build", grade: "Grade", draft: "Draft" };
export const PHASE_LABEL = { study: "Studying MIND", build: "Building", grade: "Grading", cleared: "Cleared", stopped: "Stopped", failed: "Failed" };
/** Counts for the Live room's tiles and the top bar's live chip. */
export function liveSummary(live) {
  const helpers = (live && Array.isArray(live.helpers)) ? live.helpers : [];
  const loops = (live && Array.isArray(live.loops)) ? live.loops : [];
  const branches = new Set([...helpers.filter((x) => x.branch).map((x) => x.branch), ...loops.filter((l) => l.branch && l.endedAt).map((l) => l.branch)]);
  return { working: helpers.filter((x) => x.status === "running").length, loops: loops.filter((l) => !l.endedAt).length, branches: branches.size, done: helpers.filter((x) => x.status === "done").length, failed: helpers.filter((x) => x.status === "failed").length };
}
/** One mark per cycle of a loop: a score, "now" for the cycle in flight, or "todo". */
export function loopRail(l) {
  const out = [];
  const n = Math.max(1, Math.min(10, Number(l && l.maxCycles) || 1));
  const scores = Array.isArray(l && l.scores) ? l.scores : [];
  for (let i = 0; i < n; i++) {
    if (i < scores.length) out.push({ kind: scores[i] >= l.bar ? "pass" : "score", score: scores[i] });
    else if (!l.endedAt && i === scores.length && l.cycle > 0) out.push({ kind: "now" });
    else out.push({ kind: "todo" });
  }
  return out;
}
/** "42s", "3m 05s", "1h 02m". */
export function elapsedText(ms) {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}
export const LIVE_EXAMPLES = [
  ["Explore in parallel", "Use helpers in parallel to map how sign-in, billing and the task board work in this codebase, then give me a one-page summary."],
  ["Run a loop", "/loop write a go-to-market launch plan for Daebot Studio with pricing, ICP and a two-week launch checklist"],
];

export const STAGE_MARK = { done: "✓", running: "◐", failed: "✗", todo: "○" };
export const stageMarks = (marks) => (Array.isArray(marks) ? marks.map((m) => STAGE_MARK[m] || STAGE_MARK.todo).join("") : "");
/** One line for the island card: the newest counters ("applications 389 · docs live 8"). */
export const countersLine = (list) => (Array.isArray(list) ? list.filter((c) => c && c.name).slice(0, 3).map((c) => `${c.name} ${fmtNum(c.value)}`).join(" · ") : "");
export const fmtNum = (n) => (typeof n !== "number" || !Number.isFinite(n) ? "–" : Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 10000 ? `${(n / 1000).toFixed(1)}k` : Number.isInteger(n) ? String(n) : n.toFixed(2));
/** The token team's roles by tier, as the Altair "token team" screenshot names them. */
export const TIER_ROLES = { frontier: "advisor", reasoner: "worker (standard)", coder: "worker", light: "chat", reflex: "scout", local: "scout (local)" };
export const fmtUsd = (n) => (!n ? "$0.00" : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
export const fmtTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n || 0));
export const EXAMPLES = ["Research our top three competitors and file a one-page brief in MIND", "Draft this week's client follow-up emails for my review", "Audit the open tasks on the board and tell me what is stuck", "Build a landing page for the new offer and show me a screenshot"];
/** Idle lines for the Lounge; picked per bot and hour, so a bot keeps its line for a while and the floor still changes over the day. */
export const LOUNGE_LINES = ["grabbing a coffee", "reading the board", "tidying its MIND", "waiting for a task", "at the whiteboard", "stretching its legs", "filing yesterday's notes", "back at the desk soon"];
const COLOR_RE = /^#[0-9a-f]{6}$/i;
export const MAX_LOG = 40;

export const badgeText = (n) => (n === 1 ? "1 waiting approval" : `${n} waiting approval`);
export const safeColor = (c) => (typeof c === "string" && COLOR_RE.test(c) ? c : "#ffd25a");

/** The task column under a filter chip. "waiting" is the red rows (stopped). Cancelled rows show only under All. */
export function filterTasks(tasks, f) {
  const list = Array.isArray(tasks) ? tasks.filter((t) => t && typeof t.title === "string") : [];
  if (f === "waiting") return list.filter((t) => t.status === "stopped");
  if (f === "in_progress" || f === "not_started" || f === "ready_to_test") return list.filter((t) => t.status === f);
  return list;
}

/** Island centres: the first (the Manager office) at the top, the rest around an ellipse, clockwise; the Brain is the middle. */
export function layoutIslands(n, W = VIEW_W, H = VIEW_H) {
  const out = [];
  if (n <= 0) return out;
  const cx = W / 2, cy = H / 2 + 10, rx = W * 0.37, ry = H * 0.34;
  if (n === 1) return [{ x: cx, y: cy - ry }];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    out.push({ x: Math.round(cx + rx * Math.cos(a)), y: Math.round(cy + ry * Math.sin(a)) });
  }
  return out;
}

/** The top face of an isometric slab as a polygon points string. */
export function isoPoints(cx, cy, w, h) {
  return `${cx},${cy - h / 2} ${cx + w / 2},${cy} ${cx},${cy + h / 2} ${cx - w / 2},${cy}`;
}

/** Desk positions on an island's top face: an isometric grid, as square as the count allows, centred on the slab. */
export function deskSlots(k, cx, cy, w, h) {
  const slots = [];
  if (k <= 0) return slots;
  const cols = Math.ceil(Math.sqrt(k)), rows = Math.ceil(k / cols);
  const sx = (w / 2) / (Math.max(cols, rows) + 1), sy = (h / 2) / (Math.max(cols, rows) + 1);
  for (let i = 0; i < k; i++) {
    const r = Math.floor(i / cols), c = i % cols;
    const u = c - (cols - 1) / 2, v = r - (rows - 1) / 2;
    slots.push({ x: Math.round(cx + (u - v) * sx), y: Math.round(cy + (u + v) * sy) });
  }
  return slots;
}

/** The island a bot's desk belongs to, by id; the Manager office when the bot is unknown. */
export function islandOf(view, botId) {
  const d = (view && view.departments || []).find((x) => x.bots && x.bots.includes(botId));
  return d ? d.slug : "manager-office";
}

/** A lounge line for a bot: stable within the hour, different across bots. */
export function loungeLine(botId, hour) {
  let n = 0;
  for (const ch of String(botId || "")) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return LOUNGE_LINES[(n + (hour | 0)) % LOUNGE_LINES.length];
}

/** Which island pairs got new bot_talk traffic since the last view: those get a walking dot. */
export function walks(prev, next) {
  const before = new Map();
  for (const l of (prev && prev.links) || []) before.set(`${l.a}|${l.b}`, l.at);
  const out = [];
  for (const l of (next && next.links) || []) {
    if (l.a === l.b) continue;
    const was = before.get(`${l.a}|${l.b}`);
    if (was !== undefined && l.at > was) out.push({ a: l.a, b: l.b });
  }
  return out;
}

/** The communication log: every message of the given exchanges, newest first, each with who said it to whom. */
export function mergeLog(exchanges, max = MAX_LOG) {
  const out = [];
  for (const ex of Array.isArray(exchanges) ? exchanges : []) {
    if (!ex || !Array.isArray(ex.messages)) continue;
    const a = ex.a || {}, b = ex.b || {};
    for (const m of ex.messages) {
      if (!m || typeof m.text !== "string") continue;
      const from = m.from === a.id ? a : b, to = m.from === a.id ? b : a;
      out.push({ id: `${ex.id}/${m.id}`, at: m.at || 0, from: from.name || "?", to: to.name || "?", fromColor: from.color || "", text: m.text, kind: m.kind === "reply" ? "reply" : "message", exchange: ex.id });
    }
  }
  return out.sort((p, q) => q.at - p.at).slice(0, max);
}

/** Each tier's share of the turns in a cost summary, largest first; tiers with no turns are left out. */
export function teamShares(summary) {
  const by = (summary && summary.byTier) || {};
  const total = Object.values(by).reduce((n, t) => n + (t.turns || 0), 0);
  return Object.entries(by).filter(([, t]) => t.turns > 0).map(([tier, t]) => ({ tier, turns: t.turns, costUsd: t.costUsd || 0, tokensIn: t.tokensIn || 0, tokensOut: t.tokensOut || 0, verified: t.verified || 0, share: total ? Math.round((100 * t.turns) / total) : 0 })).sort((a, b) => b.turns - a.turns || a.tier.localeCompare(b.tier));
}

/** The saving line: what the turns cost against the all-frontier counterfactual. */
export function savingText(summary) {
  if (!summary || !summary.known) return "No priced turns yet.";
  const saved = summary.frontierUsd - summary.costUsd;
  return `${fmtUsd(summary.costUsd)} spent vs ${fmtUsd(summary.frontierUsd)} all-frontier${saved > 0 ? ` (${Math.round((100 * saved) / summary.frontierUsd)}% saved)` : ""}`;
}

/** Progress of a project as a percent of tasks ready to test. */
export const progressPct = (p) => (p && p.total > 0 ? Math.round((100 * p.done) / p.total) : 0);

// ---- The office (Studio 5): one shared renderer for every account; the account's layout (islands, places, colours, card stats)
// comes from GET /studio as data (src/studio/layout.ts), so the floor is built per user and kept up to date by the Studio Builder. ----

/** Island colours by palette key: [top, left side, right side, glow]. */
export const PAL = {
  green: ["#3aa874", "#287a54", "#1f5f41", "#7fe3ad"], teal: ["#3c93c4", "#2a6c92", "#215572", "#8fd2f2"],
  pink: ["#d9607a", "#a1455a", "#7f3546", "#ffa0b3"], purple: ["#8b6bd0", "#664d9b", "#503c7a", "#c5adff"],
  indigo: ["#6b74cf", "#4d559c", "#3d437c", "#a9afff"], yellow: ["#e9b844", "#b08a2f", "#8b6c23", "#ffdf85"],
  orange: ["#e2864c", "#ab6236", "#874c29", "#ffbb8c"], cyan: ["#3db3a8", "#2b847b", "#226861", "#89e9df"],
};
export const palOf = (k) => PAL[k] || PAL.indigo;
/** Grid step of the iso floor (one slot), the island and the Brain sizes, in world units. */
export const TW = 250, TH = 146, IW = 146, IH = 73, ID = 22, BW = 128, BH = 64, BD = 28;
/** World units above an island's top corner kept clear for the desk bubbles. */
export const BUBBLE_HEAD = 22;
export const iso = (u, v) => ({ x: (u - v) * TW, y: (u + v) * TH });
/** The six filter pills of the task column, with what each counts. */
export const PILLS = [["all", "All"], ["scheduled", "Scheduled"], ["not_started", "Backlog"], ["in_progress", "In progress"], ["waiting", "Waiting"], ["ready_to_test", "Done"]];
export function pillCounts(v) {
  const t = (v && v.tasks) || [];
  const live = t.filter((x) => x.status !== "cancelled");
  return { all: live.length, scheduled: ((v && v.scheduled) || []).length, not_started: t.filter((x) => x.status === "not_started").length, in_progress: t.filter((x) => x.status === "in_progress").length, waiting: t.filter((x) => x.status === "stopped").length, ready_to_test: t.filter((x) => x.status === "ready_to_test").length };
}
/** Desk places on an island top, in island-local screen units: an iso grid as square as the count allows, and the desk scale. */
export function deskGrid(k) {
  if (k <= 0) return { slots: [], scale: 1, room: 2 * IW };
  const cols = Math.ceil(Math.sqrt(k)), rows = Math.ceil(k / cols), n = Math.max(cols, rows);
  const pitch = 1.45 / (n + 0.9);
  const slots = [];
  for (let i = 0; i < k; i++) {
    const r = Math.floor(i / cols), c = i % cols;
    const u = (c - (cols - 1) / 2) * pitch, w = (r - (rows - 1) / 2) * pitch;
    slots.push({ x: Math.round((u - w) * IW), y: Math.round((u + w) * IH) });
  }
  // room: the screen width between two desks on the same row, the most a name label may take without touching its neighbour's.
  return { slots, scale: Math.min(1.4, 3.5 / (n + 0.6)), room: Math.round(2 * pitch * IW) };
}
/** The world box that holds every island and the Brain (cards float in screen space: padTop/padBottom are the pixels they need). */
export function worldBounds(depts) {
  let x0 = -BW - 30, x1 = BW + 30, y0 = -BH - 60, y1 = BH + BD + 30, below = false, level = false;
  for (const d of depts || []) {
    const p = iso(d.u, d.v);
    if (p.y > 0) below = true;
    if (p.y === 0) level = true;
    x0 = Math.min(x0, p.x - IW - 30); x1 = Math.max(x1, p.x + IW + 30);
    y0 = Math.min(y0, p.y - IH - 20); y1 = Math.max(y1, p.y + IH + ID + 24);
  }
  const minW = 900, minH = 560;
  if (x1 - x0 < minW) { const g = (minW - (x1 - x0)) / 2; x0 -= g; x1 += g; }
  if (y1 - y0 < minH) { const g = (minH - (y1 - y0)) / 2; y0 -= g; y1 += g; }
  return { x: Math.floor(x0), y: Math.floor(y0), w: Math.ceil(x1 - x0), h: Math.ceil(y1 - y0), padTop: 150, padBottom: below ? 160 : 24, padSide: level ? 70 : 16 };
}
/**
 * Places the island cards in screen space so no two collide, none sits on the Brain's label, and as few as possible sit on an island.
 * Each card tries the far side of its island from the Brain first (above for islands above it, below for those below, outward for
 * those level with it), lifted further out in steps when that spot is taken, then the other sides. Score: a card-on-card overlap
 * outweighs everything, then leaving the floor, then covering an island; ties keep the preferred order.
 * items: [{ id, cx, cy, top, bottom, left, right, w, h, side, wx, wy }] (px; wx/wy the island's floor position); fixed: rects already
 * taken (the Brain's label); islands: island rects to avoid; bounds: { w, h } of the floor. Returns id -> { x, y, side }.
 */
export function placeCards(items, fixed = [], islands = [], bounds = null, gap = 10) {
  const placed = fixed.map((r) => ({ ...r }));
  const ov = (a, b, g) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + g) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + g);
  const cardHit = (r) => placed.reduce((n, b) => n + ov(r, b, gap), 0);
  const isleHit = (r, own) => islands.reduce((n, b) => (b.id === own ? n : n + ov(r, b, 0)), 0);
  const outside = (r) => (bounds ? Math.max(0, -r.x) + Math.max(0, r.x + r.w - bounds.w) + Math.max(0, -r.y) + Math.max(0, r.y + r.h - bounds.h) : 0);
  const spot = (it, side, lift) => side === "above" ? { x: it.cx - it.w / 2, y: it.top - it.h - gap - lift, w: it.w, h: it.h, side }
    : side === "below" ? { x: it.cx - it.w / 2, y: it.bottom + gap + lift, w: it.w, h: it.h, side }
    : side === "right" ? { x: it.right + gap + lift, y: it.cy - it.h / 2, w: it.w, h: it.h, side }
    : { x: it.left - it.w - gap - lift, y: it.cy - it.h / 2, w: it.w, h: it.h, side };
  const outward = (it) => ((it.wx ?? 0) >= 0 ? "right" : "left");
  const sides = (it) => (it.side === "above" ? ["above", outward(it), "below"] : it.side === "below" ? ["below", outward(it), "above"] : [it.side, "above", "below"]);
  const out = {};
  // The top of the floor first (its cards have only the sky above them), then the bottom, then the middle rows; the outer columns
  // before the inner ones on each row, since an outer card can still step outward.
  const key = (it) => [Math.abs(it.wy ?? 0) * -1, -Math.abs(it.wx ?? 0)];
  const list = [...items].sort((a, b) => { const p = key(a), q = key(b); return p[0] - q[0] || (a.wy ?? 0) - (b.wy ?? 0) || p[1] - q[1]; });
  for (const it of list) {
    let best = null, bestScore = Infinity, rank = 0;
    for (const sd of sides(it)) for (const lift of [0, 28, 56, 84, 112, 140]) {
      const r = spot(it, sd, lift);
      const score = cardHit(r) * 1e6 + outside(r) * 1e4 + isleHit(r, it.id) + rank++ * 40;
      if (score < bestScore) { best = r; bestScore = score; }
    }
    placed.push(best);
    out[it.id] = { x: best.x, y: best.y, side: best.side };
  }
  return out;
}

/** How many cards sit on an island top (its diamond, desks and all, not the empty corners of its box) or on another card. The floor steps
 *  back while any do. diamonds: [{ cx, cy, hw, hh }] in screen px. */
export function coverCount(spots, items, diamonds) {
  const rects = items.map((it) => ({ ...(spots[it.id] || {}), w: it.w, h: it.h })).filter((r) => r.x !== undefined);
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  // The point of the rect nearest the diamond's centre, in the diamond's own measure (|dx|/hw + |dy|/hh < 1 is inside).
  const onDiamond = (r, d) => { const dx = Math.max(0, r.x - d.cx, d.cx - (r.x + r.w)), dy = Math.max(0, r.y - d.cy, d.cy - (r.y + r.h)); return dx / d.hw + dy / d.hh < 1; };
  let n = 0;
  for (const r of rects) if (diamonds.some((d) => onDiamond(r, d)) || rects.some((o) => o !== r && hit(r, o))) n++;
  return n;
}

/** A desk's name tag: font size from the desk scale, the name clipped with an ellipsis to fit the room between desks. */
export function tagText(name, scale, room) {
  const f = Math.max(7.5, Math.min(11, 10.5 * scale));
  const cw = f * 0.6, max = Math.max(3, Math.floor((room * 0.74 - f) / cw));
  const n = String(name || "?");
  const text = n.length > max ? n.slice(0, max - 1) + "…" : n;
  return { text, f, w: Math.round(text.length * cw + f * 1.1) };
}

/** The island whose card glows: the one with the most work in flight, else the Manager office. */
export function hotIsland(depts) {
  let best = null;
  for (const d of depts || []) if (d.counts && d.counts.working > 0 && (!best || d.counts.working > best.counts.working)) best = d;
  return best ? best.slug : "manager-office";
}
/** A task's pill: a percent while it moves, a word when it is waiting or done. */
export function taskPill(t) {
  if (!t) return { text: "", cls: "" };
  if (t.status === "ready_to_test") return { text: "DONE", cls: "done" };
  if (t.status === "stopped") return { text: "WAIT", cls: "wait" };
  if (t.status === "cancelled") return { text: "OFF", cls: "off" };
  return { text: `${Math.max(0, Math.min(100, t.progress | 0))}%`, cls: t.status === "in_progress" ? "run" : "todo" };
}
/** "in 3h", "in 12m", "now": when a scheduled run is due. */
export function dueText(at, now = Date.now()) {
  const m = Math.round((at - now) / 60000);
  if (m <= 0) return "due now";
  if (m < 60) return `in ${m}m`;
  if (m < 48 * 60) return `in ${Math.round(m / 60)}h`;
  return `in ${Math.round(m / 1440)}d`;
}
/** A seeded scatter of node-graph points on the Brain's top face (the same every paint). */
export function brainNodes(n = 16, seed = 7) {
  let x = seed;
  const rnd = () => { x = (x * 16807) % 2147483647; return x / 2147483647; };
  const out = [];
  for (let i = 0; i < n; i++) { const u = rnd() * 1.6 - 0.8, w = rnd() * 1.6 - 0.8; if (Math.abs(u) + Math.abs(w) > 1.1) { i--; continue; } out.push({ x: Math.round((u - w) * BW * 0.62), y: Math.round((u + w) * BH * 0.62) }); }
  return out;
}

export function initStudio({ json, h, ago, app, els }) {
  if (!els || !els.section) return null;
  const st = { pf: { rows: [], at: 0, loading: false, error: "" }, orgFilter: "", orgCollapsed: new Set(), open: false, view: null, prev: null, filter: "all", room: "orbit", dept: "", right: "tasks", timer: 0, clockTimer: 0, loading: false, error: "", meeting: null, log: [], logAt: 0, sendTo: "main", team: null, teamAt: 0, skills: null, skillsAt: 0, skillsError: "", apps: null, appsAt: 0, zoom: { k: 1, x: 0, y: 0 }, sig: "", building: false, liveTimer: 0, liveLoading: false, people: [], teammates: [], threads: [], peopleAt: 0, loadedAt: 0, seenNeeds: null, notify: false, needsOpen: false, presence: {}, presenceAt: 0, feed: null, live: false, feedFails: 0, feedRetry: 0, again: false, caps: null, capsAt: 0, editing: false, agentsInfo: null };
  const S = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const k in attrs || {}) n.setAttribute(k, String(attrs[k])); return n; };
  const T = (x, y, cls, text, attrs) => { const t = S("text", { x, y, class: cls, ...(attrs || {}) }); t.textContent = text; return t; };
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const OFFICE_KEY = "daebot.studio.office";
  // The office follows the app's light or dark theme until its own lights are switched (then that choice is kept per viewer).
  const appTheme = () => { const t = document.documentElement.dataset.theme; return t === "light" || t === "dark" ? t : matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"; };
  const readTheme = () => { try { const v = localStorage.getItem(OFFICE_KEY); return v === "light" || v === "dark" ? v : appTheme(); } catch { return appTheme(); } };
  els.section.dataset.office = readTheme();
  // HQ (studio-hq.js) is the office by default; the classic isometric floor is one click away ("Classic office"), kept per viewer.
  try { st.look = readLook(location.search, localStorage.getItem(LOOK_KEY)); } catch { st.look = "hq"; }
  const hqOn = () => st.look === "hq" && !st.editing;
  const followApp = () => { let own = null; try { own = localStorage.getItem(OFFICE_KEY); } catch { /* none */ } if (own !== "light" && own !== "dark" && !els.section.classList.contains("orb-on")) { els.section.dataset.office = appTheme(); if (typeof paintThemeBtn === "function") paintThemeBtn(); } };
  if (typeof MutationObserver === "function") new MutationObserver(followApp).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  try { matchMedia("(prefers-color-scheme: light)").addEventListener("change", followApp); } catch { /* old engines */ }
  const narrow = () => matchMedia(`(max-width: ${PHONE_MAX}px)`).matches;

  // ---- the top bar: title, workspace, connected to, runs headless on, the clock; the rooms under it ----
  const top = h("header", "oc-top");
  const brand = h("div", "oc-brand");
  const logo = h("img", "oc-logo"); logo.src = "/brand/daebot-head.webp"; logo.alt = ""; logo.width = 26; logo.height = 26;
  const title = h("strong", "oc-title"); title.append(h("span", "oc-title-a", "Daebot"), h("span", "oc-title-b", "Studio"));
  const ver = h("span", "oc-ver", "");
  const sep1 = h("span", "oc-sep", "·");
  const who = h("span", "oc-ws", "");
  brand.append(logo, title, ver, sep1, who);
  const conn = h("div", "oc-conn"); conn.append(h("i", "oc-live"), h("span", "oc-label", "Connected to"));
  const connIcons = h("div", "oc-icons"); conn.append(connIcons);
  const runs = h("div", "oc-runs"); runs.append(h("i", "oc-live"), h("span", "oc-label", "Runs on"));
  conn.title = "Connected apps"; runs.title = "Where your bots run";
  // The model is already in the app header's picker right above the Studio; the chip stays for the phone office, where that header is gone.
  const chipModel = h("span", "oc-chip model", ""); chipModel.title = "The model new turns run on, and the router's mode";
  const chipHost = h("span", "oc-chip", "");
  const chipNeeds = h("button", "oc-chip warn"); chipNeeds.type = "button"; chipNeeds.hidden = true; chipNeeds.title = "Answer what waits on you";
  chipNeeds.addEventListener("click", () => openNeeds());
  const chipLive = h("button", "oc-chip live"); chipLive.type = "button"; chipLive.hidden = true; chipLive.title = "Helpers and loops working right now: open the Live room";
  chipLive.addEventListener("click", () => { st.room = "live"; paintRooms(); paintStage(); });
  runs.append(chipModel, chipHost, chipLive, chipNeeds);
  const clock = h("span", "oc-clock", ""); clock.setAttribute("aria-label", "Time");
  // The live dot: green while the feed is open (changes show the moment they happen), amber while it reconnects (the slow poll covers it).
  const liveDot = h("span", "sp-feed", ""); liveDot.setAttribute("role", "status");
  const paintFeed = () => { liveDot.className = `sp-feed ${st.live ? "on" : "off"}`; liveDot.textContent = st.live ? "Live" : "Reconnecting"; liveDot.title = st.live ? "Changes show here as they happen" : "The live feed dropped; refreshing every 30 seconds until it is back"; };
  const timeBox = h("span", "sp-timebox"); timeBox.append(liveDot, clock);
  top.append(brand, conn, runs, timeBox);
  paintFeed();
  const bar = h("div", "oc-bar");
  const rooms = h("div", "oc-rooms"); rooms.setAttribute("role", "tablist"); rooms.setAttribute("aria-label", "Rooms");
  for (const [key, label] of ROOMS) {
    const b = h("button", "oc-room", label); b.type = "button"; b.dataset.key = key; b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(key === st.room));
    b.addEventListener("click", () => { st.room = key; paintRooms(); paintStage(); });
    rooms.append(b);
  }
  const tools = h("div", "oc-tools");
  const rebuildBtn = h("button", "oc-tool rebuild", "Rebuild office"); rebuildBtn.type = "button"; rebuildBtn.title = "The Studio Builder plans your office again from your bots. Your own edits are kept.";
  rebuildBtn.addEventListener("click", rebuild);
  const themeBtn = h("button", "oc-tool icon oc-light"); themeBtn.type = "button";
  const paintThemeBtn = () => { const dark = els.section.dataset.office !== "light"; themeBtn.textContent = dark ? "☾" : "☀"; themeBtn.title = dark ? "Switch to light" : "Switch to dark"; themeBtn.setAttribute("aria-label", themeBtn.title); };
  // The Overview keeps its own light (dark unless you change it), and the bars above it match, so the room is one surface.
  const lightFor = (onOrbit) => { app.setStageLight?.(onOrbit && st.open ? orbit.scene : null, (next) => { orbit.setScene(next); lightFor(true); }); const want = onOrbit ? orbit.scene : readTheme(); if (els.section.dataset.office !== want) { els.section.dataset.office = want; paintThemeBtn(); } };
  themeBtn.addEventListener("click", () => { const next = els.section.dataset.office === "light" ? "dark" : "light"; els.section.dataset.office = next; if (els.section.classList.contains("orb-on")) { orbit.setScene(next); paintThemeBtn(); lightFor(true); return; } try { localStorage.setItem(OFFICE_KEY, next); } catch { /* per-viewer only */ } paintThemeBtn(); });
  paintThemeBtn();
  const findBtn = h("button", "oc-tool find"); findBtn.type = "button"; findBtn.title = "Search bots, people, tasks and rooms (Ctrl K)";
  const lens = document.createElementNS(NS, "svg"); lens.setAttribute("viewBox", "0 0 20 20"); lens.setAttribute("width", "16"); lens.setAttribute("height", "16"); lens.setAttribute("aria-hidden", "true");
  for (const [tag, at] of [["circle", { cx: 8.6, cy: 8.6, r: 5.2 }], ["path", { d: "M12.6 12.6l4 4" }]]) { const n = document.createElementNS(NS, tag); for (const k in at) n.setAttribute(k, String(at[k])); n.setAttribute("fill", "none"); n.setAttribute("stroke", "currentColor"); n.setAttribute("stroke-width", "1.7"); n.setAttribute("stroke-linecap", "round"); lens.append(n); }
  findBtn.append(lens, h("span", "", "Search"), h("kbd", "", /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K"));
  findBtn.addEventListener("click", () => openPalette());
  const bellBtn = h("button", "oc-tool icon bell"); bellBtn.type = "button";
  const bellIcon = (on) => { const svg = document.createElementNS(NS, "svg"); svg.setAttribute("viewBox", "0 0 20 20"); svg.setAttribute("width", "16"); svg.setAttribute("height", "16"); svg.setAttribute("aria-hidden", "true"); const p = document.createElementNS(NS, "path"); p.setAttribute("d", "M10 3.2a4.6 4.6 0 0 0-4.6 4.6v2.6L4 13h12l-1.4-2.6V7.8A4.6 4.6 0 0 0 10 3.2zM8.2 15.2a1.9 1.9 0 0 0 3.6 0"); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", "1.6"); p.setAttribute("stroke-linejoin", "round"); svg.append(p); if (!on) { const l = document.createElementNS(NS, "path"); l.setAttribute("d", "M3.5 3.5l13 13"); l.setAttribute("stroke", "currentColor"); l.setAttribute("stroke-width", "1.6"); l.setAttribute("stroke-linecap", "round"); svg.append(l); } return svg; };
  const paintBell = () => { bellBtn.replaceChildren(bellIcon(st.notify)); bellBtn.title = st.notify ? "Notifications on: you get a desktop notification when a bot needs you" : "Turn on notifications when a bot needs you"; bellBtn.setAttribute("aria-label", bellBtn.title); bellBtn.setAttribute("aria-pressed", String(st.notify)); };
  try { st.notify = localStorage.getItem("daebot.studio.notify") === "1" && typeof Notification === "function" && Notification.permission === "granted"; } catch { st.notify = false; }
  bellBtn.addEventListener("click", async () => {
    if (st.notify) { st.notify = false; }
    else if (typeof Notification !== "function") { note.textContent = "This browser cannot show notifications."; note.hidden = false; return; }
    else { const p = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission; st.notify = p === "granted"; if (!st.notify) { note.textContent = "Notifications are blocked for this site in the browser settings."; note.hidden = false; } }
    try { localStorage.setItem("daebot.studio.notify", st.notify ? "1" : "0"); } catch { /* per viewer */ }
    if (st.notify) unlockAudio(); // this click lets the browser play the chime later
    paintBell();
  });
  paintBell();
  // "Edit office": the layout moves (rename, recolour, reorder, move a bot) made visible as a panel over the floor (studio-editor.js).
  const editBtn = h("button", "oc-tool edit", "Edit office"); editBtn.type = "button"; editBtn.setAttribute("aria-pressed", "false");
  editBtn.title = "Rename and recolour islands, move them around the ring, move bots between islands";
  const setEditing = (on) => { st.editing = !!on; editBtn.setAttribute("aria-pressed", String(st.editing)); editBtn.textContent = st.editing ? "Done editing" : "Edit office"; if (st.editing && st.room !== "overview") { st.room = "overview"; paintRooms(); } paintStage(); fit(); };
  editBtn.addEventListener("click", () => setEditing(!st.editing));
  const lookBtn = h("button", "oc-tool look"); lookBtn.type = "button";
  const paintLookBtn = () => { lookBtn.textContent = st.look === "hq" ? "Classic office" : "New office"; lookBtn.title = st.look === "hq" ? "Switch to the classic isometric office" : "Switch to the new office: every desk shows what its bot found"; els.section.classList.toggle("hq-look", st.look === "hq"); };
  lookBtn.addEventListener("click", () => { st.look = st.look === "hq" ? "classic" : "hq"; try { localStorage.setItem(LOOK_KEY, st.look); } catch { /* per viewer */ } paintLookBtn(); st.sig = ""; if (hq) hq.reset(); paintRooms(); paintStage(); if (!hqOn()) fit(); });
  paintLookBtn();
  tools.append(findBtn, bellBtn, lookBtn, editBtn, rebuildBtn, themeBtn);
  // HQ's rooms: plain text tabs with an underline; every other room is under More (the same sheet the phone uses).
  const HQ_TABS = [["orbit", "Overview"], ["overview", "Office"], ["projects", "Projects"], ["people", "People"], ["today", "Today"], ["live", "Live"]];
  const hqTabs = h("nav", "hq-tabs"); hqTabs.setAttribute("aria-label", "Rooms");
  for (const [key, label] of HQ_TABS) { const b = h("button", "hq-tab", label); b.type = "button"; b.dataset.key = key; b.addEventListener("click", () => { st.room = key; paintRooms(); paintStage(); }); hqTabs.append(b); }
  { const b = h("button", "hq-tab", "More"); b.type = "button"; b.dataset.key = "more"; b.setAttribute("aria-haspopup", "dialog"); b.addEventListener("click", () => openMoreRooms()); hqTabs.append(b); }
  // The room strip scrolls sideways when the window is narrow: ‹ › buttons and edge fades show there is more, the pointer near an edge
  // scrolls it, a vertical wheel scrolls it sideways, arrow keys move between rooms, and a phone swipes it natively.
  const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const roomsWrap = h("div", "oc-rooms-wrap");
  const roomStep = (dir) => { const go = () => rooms.scrollBy({ left: dir * Math.max(120, rooms.clientWidth * 0.7), behavior: reduceMotion() ? "auto" : "smooth" }); go(); };
  const prevRooms = h("button", "oc-rooms-nav prev", "‹"); prevRooms.type = "button"; prevRooms.setAttribute("aria-label", "Earlier rooms"); prevRooms.tabIndex = -1; prevRooms.hidden = true;
  const nextRooms = h("button", "oc-rooms-nav next", "›"); nextRooms.type = "button"; nextRooms.setAttribute("aria-label", "More rooms"); nextRooms.tabIndex = -1; nextRooms.hidden = true;
  prevRooms.addEventListener("click", () => roomStep(-1));
  nextRooms.addEventListener("click", () => roomStep(1));
  roomsWrap.append(prevRooms, rooms, nextRooms);
  bar.append(hqTabs, roomsWrap, tools);
  const note = h("p", "oc-note", ""); note.hidden = true; note.setAttribute("role", "status"); note.setAttribute("aria-live", "polite");
  const body = h("div", "oc-body");

  // ---- the stage: the floor (pan and zoom) or a room ----
  const stage = h("div", "oc-stage");
  const floor = h("div", "oc-floor");
  const world = h("div", "oc-world");
  const cardsLayer = h("div", "oc-cards-layer");
  const leaders = S("svg", { class: "oc-leaders", "aria-hidden": "true" });
  floor.append(world, leaders, cardsLayer);
  const hud = h("div", "oc-hud");
  const kpi = (label) => { const box = h("div", "oc-kpi"); const v = h("b", "", "–"); box.append(v, h("span", "", label)); hud.append(box); return v; };
  const kActive = kpi("active"), kRunning = kpi("running"), kHelpers = kpi("helpers live"), kDone = kpi("done today"), kWaiting = kpi("waiting on you");
  const zoomBox = h("div", "oc-zoom");
  const zIn = h("button", "oc-zbtn", "+"), zOut = h("button", "oc-zbtn", "−"), zReset = h("button", "oc-zbtn", "⌂");
  zIn.type = zOut.type = zReset.type = "button";
  zIn.setAttribute("aria-label", "Zoom in"); zOut.setAttribute("aria-label", "Zoom out"); zReset.setAttribute("aria-label", "Reset the view");
  zIn.addEventListener("click", () => zoomBy(1.2)); zOut.addEventListener("click", () => zoomBy(1 / 1.2)); zReset.addEventListener("click", () => { st.zoom = { k: 1, x: 0, y: 0 }; fit(); });
  zoomBox.append(zIn, zOut, zReset);
  const roomBox = h("div", "oc-roombox");
  // The people in the office, on the floor: your teammates' faces, a tap opens one; + adds a teammate.
  const teamStrip = h("div", "sp-team-strip"); teamStrip.setAttribute("aria-label", "Your team");
  stage.append(floor, hud, zoomBox, teamStrip, roomBox);
  // The Projects room: MIND workspaces, projects and to-dos (web/projects.js), the same rows as MIND and the Astra AI portal.
  const projects = initProjects({ json, h, ago, app, goals: {
    list: () => (st.view && st.view.goals) || [],
    link: async (goalId, project) => { const r = await json("/studio/goals/link", { method: "POST", body: JSON.stringify({ goal: goalId || null, project }) }); if (st.view) st.view = { ...st.view, goals: mergeLinked(st.view.goals, r.goals) }; projects.repaint(); void load(); return r; },
    open: () => { st.room = "goals"; paintRooms(); paintStage(); },
  } });

  // ---- the right column: a new task, the filters, the cards (or the agent communication log) ----
  const aside = h("aside", "oc-col"); aside.setAttribute("aria-label", "Task status and agent communication");
  const taskBox = h("form", "oc-add"); taskBox.setAttribute("aria-label", "New task for the team");
  const taskArea = h("input", "oc-add-text"); taskArea.type = "text"; taskArea.placeholder = "Give the team a task…"; taskArea.title = "Give the team a task. Type @ to pick a bot or a teammate."; taskArea.setAttribute("aria-label", "The task"); taskArea.maxLength = 4000;
  taskArea.setAttribute("autocomplete", "off"); taskArea.setAttribute("role", "combobox"); taskArea.setAttribute("aria-autocomplete", "list"); taskArea.setAttribute("aria-expanded", "false");
  const mentionBox = h("ul", "sp-mentions"); mentionBox.id = "sp-mentions"; mentionBox.setAttribute("role", "listbox"); mentionBox.hidden = true; taskArea.setAttribute("aria-controls", mentionBox.id);
  const taskRow = h("div", "oc-add-row");
  const taskDept = h("select", "oc-select"); taskDept.setAttribute("aria-label", "Department");
  const taskTo = h("select", "oc-select"); taskTo.setAttribute("aria-label", "Who gets it");
  const taskSend = h("button", "oc-add-btn", "Send"); taskSend.type = "submit";
  taskRow.append(taskDept, taskTo, taskSend);
  const taskState = h("span", "oc-add-state", ""); taskState.setAttribute("role", "status");
  const taskWrap = h("div", "sp-mention-wrap"); taskWrap.append(taskArea, mentionBox);
  taskBox.append(taskWrap, taskRow, taskState);
  taskDept.addEventListener("change", () => fillRecipients());
  // @mentions: a bot named first takes the task; every teammate named gets the thread shared with them (MIND notifies them).
  let mIdx = 0, mList = [];
  const closeMentions = () => { mentionBox.hidden = true; mList = []; taskArea.setAttribute("aria-expanded", "false"); taskArea.removeAttribute("aria-activedescendant"); };
  const pickMention = (m) => {
    const at = mentionAt(taskArea.value, taskArea.selectionStart);
    if (!at) return closeMentions();
    const handle = m.kind === "bot" ? (m.id === "main" ? "dae" : m.handle) : m.handle;
    const v = taskArea.value;
    taskArea.value = `${v.slice(0, at.start)}@${String(handle).replace(/\s+/g, "")} ${v.slice(taskArea.selectionStart)}`;
    closeMentions(); taskArea.focus();
  };
  const paintMentions = () => {
    const at = mentionAt(taskArea.value, taskArea.selectionStart);
    if (!at || !st.view) return closeMentions();
    mList = mentionMatches(at.q, st.view.bots, st.people.filter((p) => p.teammate));
    if (!mList.length) return closeMentions();
    mIdx = Math.min(mIdx, mList.length - 1);
    mentionBox.replaceChildren(...mList.map((m, i) => {
      const li = h("li", "sp-mention"); li.id = `sp-m-${i}`; li.setAttribute("role", "option"); li.setAttribute("aria-selected", String(i === mIdx));
      li.append(avatarFor(h, m.kind === "person" ? { ...m, username: m.id } : m, 24));
      const t = h("span", ""); t.append(h("strong", "", m.label), h("span", "", m.kind === "person" ? `@${m.handle} · teammate` : m.sub));
      li.append(t);
      li.addEventListener("mousedown", (e) => { e.preventDefault(); pickMention(m); });
      return li;
    }));
    mentionBox.hidden = false; taskArea.setAttribute("aria-expanded", "true"); taskArea.setAttribute("aria-activedescendant", `sp-m-${mIdx}`);
  };
  taskArea.addEventListener("input", () => { mIdx = 0; paintMentions(); });
  taskArea.addEventListener("blur", () => setTimeout(closeMentions, 120));
  taskArea.addEventListener("keydown", (e) => {
    if (mentionBox.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); mIdx = (mIdx + (e.key === "ArrowDown" ? 1 : mList.length - 1)) % mList.length; paintMentions(); }
    else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pickMention(mList[mIdx]); }
    else if (e.key === "Escape") { e.preventDefault(); closeMentions(); }
  });
  taskBox.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = taskArea.value.trim();
    if (!text) { taskArea.focus(); return; }
    const v = st.view;
    const named = parseMentions(text, v ? v.bots : [], st.people.filter((p) => p.teammate));
    let to = taskTo.value || "main", persons = [...named.people];
    if (to.startsWith("person:")) { persons = [...new Set([to.slice(7), ...persons])]; to = "main"; }
    if (named.bots.length) to = named.bots[0];
    const people = persons.map((u) => st.people.find((p) => p.username === u)).filter(Boolean);
    taskSend.disabled = true; taskState.textContent = "Sending…"; taskState.className = "oc-add-state";
    try {
      const first = people.length === 1 ? briefFor(people[0], text) : text;
      const sid = await app.startThread(to, first, text);
      for (const p of people) { await share(sid, p.username); touch(p.username); }
      const bot = v && v.bots.find((b) => b.id === to);
      taskArea.value = "";
      taskState.textContent = `${bot ? bot.name : "Dae"} has it${people.length ? `, shared with ${people.map((p) => p.label).join(", ")}` : ""}.`; taskState.className = "oc-add-state ok";
      setTimeout(() => { if (taskState.className.includes("ok")) { taskState.textContent = ""; taskState.className = "oc-add-state"; } }, 6000);
      void load();
    } catch (err) { taskState.textContent = (err && err.message) || "Could not send it."; taskState.className = "oc-add-state err"; }
    finally { taskSend.disabled = false; }
  });
  const colHead = h("div", "oc-col-head");
  const colTitle = h("strong", "oc-col-title", "Tasks");
  const rightTabs = h("div", "oc-col-tabs"); rightTabs.setAttribute("role", "tablist");
  const tabTasks = h("button", "oc-col-tab", "Status"); tabTasks.type = "button"; tabTasks.setAttribute("role", "tab");
  const tabLog = h("button", "oc-col-tab", "Bot talk"); tabLog.type = "button"; tabLog.setAttribute("role", "tab");
  rightTabs.append(tabTasks, tabLog);
  colHead.append(colTitle, rightTabs);
  const filters = h("div", "oc-pills"); filters.setAttribute("role", "group"); filters.setAttribute("aria-label", "Filter tasks");
  const list = h("ul", "oc-cards");
  const logList = h("ul", "oc-cards oc-log"); logList.hidden = true;
  const pickRight = (k) => { st.right = k; colTitle.textContent = k === "log" ? "Bot talk" : "Tasks"; tabTasks.setAttribute("aria-selected", String(k === "tasks")); tabLog.setAttribute("aria-selected", String(k === "log")); filters.hidden = k !== "tasks"; list.hidden = k !== "tasks"; logList.hidden = k !== "log"; if (k === "log") void loadLog(true); };
  tabTasks.addEventListener("click", () => pickRight("tasks")); tabLog.addEventListener("click", () => pickRight("log"));
  // What waits on you, answered right here (a reply into the session, allow/deny a permission, or hand it to a teammate).
  const needsBox = h("section", "sp-needs"); needsBox.setAttribute("aria-label", "Waiting on you"); needsBox.hidden = true;
  aside.append(taskBox, needsBox, colHead, filters, list, logList);
  body.append(stage, aside);
  // ---- the phone's bottom tab bar: the five rooms every office has, then More (the rest in a sheet). Hidden above PHONE_MAX by CSS. ----
  const TAB_ICONS = {
    orbit: "M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM12 18c5 0 9-2.7 9-6s-4-6-9-6-9 2.7-9 6 4 6 9 6zM19 5h.01M5 19h.01",
    overview: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
    projects: "M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v11h-4z",
    people: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.6 3.3-6 6.5-6s5.9 2.4 6.5 6M16.5 11a3 3 0 1 0 0-6M17.5 14.2c2.1.7 3.6 2.9 4 5.8",
    today: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.5 2",
    live: "M3 12h4l2.5-6 5 12 2.5-6h4",
    more: "M5 12h.01M12 12h.01M19 12h.01",
  };
  const tabIcon = (key) => { const svg = S("svg", { viewBox: "0 0 24 24", width: 22, height: 22, fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }); svg.append(S("path", { d: TAB_ICONS[key] })); return svg; };
  const tabbar = h("nav", "sp-tabbar"); tabbar.setAttribute("aria-label", "Rooms");
  const tabFor = (key, label, onClick) => { const b = h("button", "sp-tab"); b.type = "button"; b.dataset.key = key; b.append(tabIcon(key), h("span", "", label)); b.addEventListener("click", onClick); return b; };
  for (const key of TAB_ROOMS) { const label = (ROOMS.find((r) => r[0] === key) || [key, key])[1]; tabbar.append(tabFor(key, label, () => { st.room = key; paintRooms(); paintStage(); body.scrollTo?.({ top: 0 }); })); }
  tabbar.append(tabFor("more", "More", () => openMoreRooms()));
  function openMoreRooms() {
    const allowed = st.view && st.view.layout && st.view.layout.rooms && st.view.layout.rooms.length ? st.view.layout.rooms : ROOMS.map((r) => r[0]);
    const list = h("div", "sp-more-rooms");
    for (const [key, label] of ROOMS) {
      if (TAB_ROOMS.includes(key) || (!allowed.includes(key) && !ALWAYS_ROOMS.includes(key)) || !roomHere(key)) continue;
      const b = h("button", "sp-card"); b.type = "button"; b.setAttribute("aria-current", String(st.room === key));
      const t = h("div", "sp-card-id"); t.append(h("strong", "", label), h("span", "", MORE_ROOM_HINT[key] || ""));
      b.append(t); b.addEventListener("click", () => { sheet.close(); st.room = key; paintRooms(); paintStage(); });
      list.append(b);
    }
    // Phones have no header tools: "Edit office" lives here.
    const edit = h("button", "sp-card"); edit.type = "button";
    const et = h("div", "sp-card-id"); et.append(h("strong", "", st.editing ? "Done editing" : "Edit office"), h("span", "", "Rename, recolour and reorder islands; move bots between them"));
    edit.append(et); edit.addEventListener("click", () => { sheet.close(); setEditing(!st.editing); });
    list.append(edit);
    const rb = h("button", "sp-card"); rb.type = "button";
    const rt = h("div", "sp-card-id"); rt.append(h("strong", "", "Rebuild office"), h("span", "", "Plan the rooms again from your bots; your own edits are kept"));
    rb.append(rt); rb.addEventListener("click", () => { sheet.close(); void rebuild(); });
    list.append(rb);
    const lk = h("button", "sp-card"); lk.type = "button";
    const lt = h("div", "sp-card-id"); lt.append(h("strong", "", st.look === "hq" ? "Classic office" : "New office"), h("span", "", st.look === "hq" ? "The isometric floor with islands" : "Every desk shows what its bot found"));
    lk.append(lt); lk.addEventListener("click", () => { sheet.close(); lookBtn.click(); });
    list.append(lk);
    sheet.open("More rooms", [list], { kind: "more-rooms" });
  }
  els.section.replaceChildren(top, bar, note, body, tabbar);
  pickRight("tasks");
  for (const [key, label] of PILLS) {
    const b = h("button", "oc-pill"); b.type = "button"; b.dataset.key = key; b.setAttribute("aria-pressed", String(key === st.filter));
    b.append(h("span", "", label), h("b", "", "0"));
    b.addEventListener("click", () => { st.filter = key; paintFilters(); paintTasks(); });
    filters.append(b);
  }
  function paintFilters() {
    const c = pillCounts(st.view);
    for (const b of filters.children) { b.setAttribute("aria-pressed", String(b.dataset.key === st.filter)); b.lastChild.textContent = String(c[b.dataset.key] ?? 0); }
  }
  function edgeRooms() {
    const over = rooms.scrollWidth - rooms.clientWidth > 2;
    const right = over && rooms.scrollLeft < rooms.scrollWidth - rooms.clientWidth - 2, left = over && rooms.scrollLeft > 2;
    rooms.classList.toggle("more-right", right);
    rooms.classList.toggle("more-left", left);
    nextRooms.hidden = !right; prevRooms.hidden = !left;
  }
  rooms.addEventListener("scroll", edgeRooms, { passive: true });
  addEventListener("resize", () => { edgeRooms(); keepRoomInView(false); }, { passive: true });
  // A vertical wheel or trackpad swipe scrolls the strip sideways (a sideways swipe already does).
  rooms.addEventListener("wheel", (e) => {
    if (rooms.scrollWidth - rooms.clientWidth <= 2 || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    e.preventDefault();
    rooms.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 32 : 1);
  }, { passive: false });
  // Edge hover: a mouse within 64px of an edge that has more rooms past it scrolls that way, faster nearer the edge.
  let edgeDir = 0, edgeSpeed = 0, edgeRaf = 0;
  const edgeTick = () => {
    edgeRaf = 0;
    if (!edgeDir) return;
    const before = rooms.scrollLeft;
    rooms.scrollLeft += edgeDir * edgeSpeed;
    if (rooms.scrollLeft !== before) edgeRaf = requestAnimationFrame(edgeTick);
  };
  rooms.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || rooms.scrollWidth - rooms.clientWidth <= 2) { edgeDir = 0; return; }
    const r = rooms.getBoundingClientRect(), zone = Math.min(64, r.width / 4);
    const fromR = r.right - e.clientX, fromL = e.clientX - r.left;
    edgeDir = fromR < zone ? 1 : fromL < zone ? -1 : 0;
    edgeSpeed = edgeDir ? 2 + 10 * (1 - Math.max(0, edgeDir > 0 ? fromR : fromL) / zone) : 0;
    if (edgeDir && !edgeRaf) edgeRaf = requestAnimationFrame(edgeTick);
  });
  rooms.addEventListener("pointerleave", () => { edgeDir = 0; });
  // Keyboard: arrow keys, Home and End move between the rooms you can see and open the one you land on.
  rooms.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const tabs = [...rooms.children].filter((b) => !b.hidden);
    let i = tabs.indexOf(document.activeElement); if (i < 0) i = tabs.findIndex((b) => b.dataset.key === st.room);
    const j = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : Math.min(tabs.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1)));
    if (!tabs[j]) return;
    e.preventDefault();
    tabs[j].focus({ preventScroll: true });
    tabs[j].click();
  });
  /** Scroll the current room's tab into view (past the ‹ › buttons), smoothly when asked. */
  function keepRoomInView(smooth) {
    const cur = [...rooms.children].find((b) => b.dataset.key === st.room && !b.hidden);
    if (!cur || rooms.scrollWidth - rooms.clientWidth <= 2) return;
    const pad = 36, l = cur.offsetLeft - rooms.offsetLeft, r = l + cur.offsetWidth;
    let to = rooms.scrollLeft;
    if (l - pad < rooms.scrollLeft) to = Math.max(0, l - pad);
    else if (r + pad > rooms.scrollLeft + rooms.clientWidth) to = r + pad - rooms.clientWidth;
    if (to !== rooms.scrollLeft) rooms.scrollTo({ left: to, behavior: smooth && !reduceMotion() ? "smooth" : "auto" });
  }
  function paintRooms() {
    const allowed = st.view && st.view.layout && st.view.layout.rooms && st.view.layout.rooms.length ? st.view.layout.rooms : ROOMS.map((r) => r[0]);
    for (const t of tabbar.children) t.setAttribute("aria-current", String(t.dataset.key === st.room || (t.dataset.key === "more" && !TAB_ROOMS.includes(st.room))));
    for (const t of hqTabs.children) t.setAttribute("aria-current", String(t.dataset.key === st.room || (t.dataset.key === "more" && !HQ_TABS.some((x) => x[0] === st.room))));
    for (const b of rooms.children) { b.hidden = (!allowed.includes(b.dataset.key) && !ALWAYS_ROOMS.includes(b.dataset.key)) || !roomHere(b.dataset.key); b.setAttribute("aria-selected", String(b.dataset.key === st.room)); }
    // A long room strip scrolls sideways: fade the edge that has more rooms past it, and keep the current room in view.
    for (const b of rooms.children) b.tabIndex = b.dataset.key === st.room ? 0 : -1; // one tab stop for the strip; arrows move inside it
    keepRoomInView(true);
    edgeRooms();
    const n = liveSummary(st.view && st.view.live);
    const liveTab = [...rooms.children].find((b) => b.dataset.key === "live");
    if (liveTab) { liveTab.classList.toggle("on-air", n.working + n.loops > 0); liveTab.textContent = n.working + n.loops > 0 ? `Live · ${n.working + n.loops}` : "Live"; }
  }
  const statusChip = (bot) => h("span", `st-status ${bot.status}`, STATUS[bot.status] || bot.status);

  // ---- Studio 7: people, sheets, the needs strip and the command bar (web/studio-plus.js) ----
  const sheet = createSheet(h, els.section);
  const hq = createHQ({ h, avatarFor, safeColor, openReport: (id) => app.openSession(id), openBot: (b) => openBot(b), openNeeds: () => openNeeds(), openRoom: (key) => { st.room = key; paintRooms(); paintStage(); } });
  // The Brain: the real knowledge graph of your MIND and of every bot's own mind (studio-brain.js), opened from the centre tile.
  const brainX = createBrainExplorer({ h, json, faceSvg, safeColor, host: els.section });
  const mindList = () => ((st.view && st.view.bots) || []).filter((b) => b.id !== "main" && !b.external).map((b) => ({ id: b.id, name: b.name, color: b.color, face: b.face }));
  function openMind(id, focus) { sheet.close(); brainX.open(id || "main", mindList(), focus); }
  // The My MIND room (studio-mymind.js): its own canvas and state, kept between paints like the Projects room.
  let mymind = null;
  const myMind = () => mymind || (mymind = createMyMindRoom({ h, json, ago, section: els.section, openBrain: () => openMind("main") }));
  // The slab's hubs come from the real graph: read once on open, then every five minutes; the floor repaints when they change.
  async function loadBrainHubs(force) {
    if (!force && st.brainAt && Date.now() - st.brainAt < 300_000) return;
    st.brainAt = Date.now();
    try { const g = await brainX.read("main"); st.brainGraph = g; st.brainTries = 0; const hubs = brainHubs(g, 16); const sig = hubs.nodes.map((n) => n.id).join("|"); if (sig !== st.brainSig) { st.brainSig = sig; st.brainHub = { ...hubs, total: g.total || g.nodes.length }; st.sig = ""; if (st.open) paintStage(); } }
    catch { // the slab keeps its placeholder network; the first read after a release can time out, so it tries again soon, a few times
      st.brainAt = 0; st.brainTries = (st.brainTries || 0) + 1;
      if (st.brainTries <= 4) setTimeout(() => { if (st.open) void loadBrainHubs(false); }, 4000 * st.brainTries); else st.brainAt = Date.now();
    }
  }
  const share = (sessionId, username) => json(`/sessions/${encodeURIComponent(sessionId)}/members`, { method: "POST", body: JSON.stringify({ username, role: "editor" }) });
  const touch = (username) => { void json(`/studio/people/${encodeURIComponent(username)}/touch`, { method: "POST", body: "{}" }).then((r) => { st.teammates = r.people || st.teammates; mergeNow(); }).catch(() => {}); };
  const mergeNow = () => { const before = st.people.map((p) => p.username).join(","); st.people = mergePeople(st.teammates, st.threads).map((p) => ({ ...p, presence: st.presence[p.username] })).sort((a, b) => (a.teammate === b.teammate ? byPresence(a, b) : a.teammate ? -1 : 1)); if (st.people.map((p) => p.username).join(",") !== before) void loadPresence(true); paintTeamStrip(); if (st.room === "people" || (st.room === "overview" && narrow())) paintStage(true); fillRecipients(); };
  async function loadPeople(force) {
    if (!force && Date.now() - st.peopleAt < 30_000) return;
    st.peopleAt = Date.now();
    const [tm, th] = await Promise.all([json("/studio/people").then((r) => r.people || []).catch(() => null), json("/shared-threads").then((r) => r.threads || []).catch(() => [])]);
    if (tm) st.teammates = tm;
    st.threads = th;
    mergeNow();
  }
  const addPerson = async (p) => { const r = await json("/studio/people", { method: "POST", body: JSON.stringify(p) }); st.teammates = r.people || []; mergeNow(); };
  const removePerson = async (u) => { const r = await json(`/studio/people/${encodeURIComponent(u)}`, { method: "DELETE" }); st.teammates = r.people || []; mergeNow(); };
  const setReportsTo = async (bot, slug) => { try { await json(`/bots/${encodeURIComponent(bot.id)}`, { method: "PATCH", body: JSON.stringify({ reportsTo: slug }) }); await load(); sheet.close(); openBot((st.view.bots || []).find((b) => b.id === bot.id) || bot); } catch (e) { throw new Error(String((e && e.message) || e).slice(0, 200)); } };
  const setFace = async (bot, face) => {
    if (bot.id === "main") await json("/settings/daebot", { method: "PATCH", body: JSON.stringify({ face }) });
    else await json(`/bots/${encodeURIComponent(bot.id)}`, { method: "PATCH", body: JSON.stringify({ face }) });
    st.sig = ""; await load();
  };
  const ctx = () => ({ h, ago, json, app, openMind, view: st.view, people: st.people, setReportsTo, setFace, share, touch, addPerson, removePerson, refresh: () => void load(), closeSheet: () => sheet.close(), isleColor: (d) => palOf(d.palette)[3], openNeeds: () => openNeeds(), liveBits: (b) => sheetBits(h, b, botSpend(st.caps, b)), isleSpend: (d) => islandSpendRow(h, d.bots.map((id) => botSpend(st.caps, (st.view.bots || []).find((b) => b.id === id)))) });
  function openBot(bot) { if (!st.view) return; sheet.open(bot.id === "main" ? "Your main Daebot" : "Bot", botSheet(ctx(), bot), { kind: `bot:${bot.id}` }); }
  // The Overview (studio-orbit.js): the team round its MIND, drawn from the same view and the real knowledge graph.
  const orbit = createOrbit({ h, avatarFor, safeColor, openReport: (id) => app.openSession(id), openBot: (b) => openBot(b), openNeeds: (bot) => openNeeds(bot), openRoom: (key) => { st.room = key; paintRooms(); paintStage(); }, openBrain: () => openMind("main"), sendTask: async (id, text) => { await app.startThread(id, text); void load(); } });
  // The Audit room (studio-audit.js), outside agents' sheets (studio-outside.js) and the office editor (studio-editor.js).
  const audit = createAuditRoom({ h, ago, json, openSession: (id) => app.openSession(id), avatar: (b, n) => avatarFor(h, b, n), repaint: () => { if (st.room === "audit") paintStage(); } });
  const loadAgentsInfo = async () => { if (st.agentsInfo) return st.agentsInfo; try { st.agentsInfo = await json("/studio/agents"); } catch { st.agentsInfo = { auth: "token", beat: "/studio/agents/beat" }; } return st.agentsInfo; };
  async function openOutside(a) { const info = await loadAgentsInfo(); sheet.open("Outside agent", outsideSheet({ ...ctx(), refresh: () => { st.sig = ""; void load(); } }, a, info), { kind: `ext:${a.slug}` }); }
  async function openConnect() { const info = await loadAgentsInfo(); sheet.open("Outside agents", [connectBox(ctx(), info)], { kind: "connect" }); }
  const editor = createOfficeEditor({ h, palOf, botsById: (id) => st.view && st.view.bots.find((b) => b.id === id), done: () => setEditing(false),
    edit: async (body) => { await json("/studio/layout", { method: "POST", body: JSON.stringify(body) }); st.sig = ""; await load(); } });
  function openPerson(p) { if (!st.view) return; sheet.open(p.teammate ? "Teammate" : "Person", personSheet(ctx(), p), { kind: `person:${p.username}` }); }
  // Hiring (web/studio-hire.js): a proposal's card from the Org chart, and the "Hire a team" sheet.
  function openProposal(p) { const n = st.view && st.view.needsYou.find((x) => x.kind === "hire" && x.hire && x.hire.id === p.id); if (n) sheet.open("Hiring proposal", [needCard(ctx(), n)], { kind: `hire:${p.id}` }); }
  function openTeams() { sheet.open("Hire a team", [teamSheet({ h, json, faceSvg, refresh: () => void load() })], { kind: "teams" }); }
  // The Portfolio (web/studio-portfolio.js): every saved account's counts, asked by the desktop with each account's own key. Never switches accounts.
  async function loadPortfolio(force) {
    const b = portfolioBridge();
    if (!b || st.pf.loading || (!force && Date.now() - st.pf.at < 60_000)) return;
    st.pf.loading = true; st.pf.error = ""; if (st.room === "portfolio") paintStage();
    try { st.pf.rows = (await b.portfolio()) || []; } catch (e) { st.pf.error = `Could not read the accounts: ${String((e && e.message) || e).slice(0, 160)}`; }
    st.pf.at = Date.now(); st.pf.loading = false;
    if (st.room === "portfolio") paintStage();
  }
  function openAddPerson() { sheet.open("Add a teammate", [h("p", "sp-hint", "Teammates are MIND accounts. Add someone here, then hand them a task or a whole thread: MIND notifies them and they work it from their own Daebot."), addPersonForm(ctx())], { kind: "add-person" }); }
  /** Everything waiting on you, or only what one bot waits on (its raised hand on the Overview). */
  function openNeeds(bot) {
    const v = st.view; if (!v) return;
    const mine = typeof bot === "string" && bot ? v.needsYou.filter((n) => n.bot === bot) : [];
    if (mine.length) { const who = mine[0].botName || "This bot"; sheet.open(mine.length > 1 ? `${who}: ${mine.length} waiting on you` : `${who} needs you`, mine.map((n) => needCard(ctx(), n)), { kind: `needs:${bot}` }); return; }
    if (!v.needsYou.length) { sheet.open("Nothing waits on you", [h("p", "sp-hint", "When a bot asks a question, needs a decision or wants to run a risky tool, it shows here and you can answer without leaving the Studio.")], { kind: "needs" }); return; }
    sheet.open(`${v.needsYou.length} waiting on you`, v.needsYou.map((n) => needCard(ctx(), n)), { kind: "needs" });
  }
  function openTask(t) {
    const v = st.view; if (!v) return;
    const bot = v.bots.find((b) => b.id === t.bot);
    const body = [];
    const top = h("div", "sp-hero"); if (bot) top.append(avatarFor(h, bot, 44));
    const id = h("div", "sp-hero-id"); id.append(h("strong", "sp-hero-name", t.title), h("span", "sp-hero-sub", `${STATUS_WORD[t.status] || t.status} · ${t.botName}${t.project ? ` · ${t.project}` : ""} · ${ago(t.updatedAt)}`));
    top.append(id); body.push(top);
    if (t.progress) { const bar = h("div", "sp-progress"); const fill = h("i", ""); fill.style.width = `${t.progress}%`; bar.append(fill); body.push(bar, h("p", "sp-hint", `${t.progress}% of this plan is done.`)); }
    const need = v.needsYou.find((n) => n.sessionId === t.sessionId && (n.taskId === t.id || n.kind === "permission"));
    if (need) body.push(needCard(ctx(), need));
    const acts = h("div", "sp-actions");
    const open = h("button", "sp-btn primary", "Open the thread"); open.type = "button"; open.addEventListener("click", () => { sheet.close(); app.openSession(t.sessionId); });
    acts.append(open);
    if (bot) { const b = h("button", "sp-btn", `About ${bot.name}`); b.type = "button"; b.addEventListener("click", () => openBot(bot)); acts.append(b); }
    if (t.status === "ready_to_test") { const rv = h("div", "sp-proof"); rv.append(h("h3", "sp-h", `Tell ${t.botName} what you think`), reactions(ctx(), t.sessionId, t.botName, QUICK_REPLIES.review, `Review ${t.title}`)); body.push(rv); }
    body.push(acts);
    const others = v.bots.filter((b) => b.id !== t.bot);
    if (others.length && t.status !== "cancelled") body.push(botHandoffBox(t, others));
    if (st.people.some((p) => p.teammate)) body.push(handoffBox(t.sessionId));
    sheet.open("Task", body, { kind: `task:${t.sessionId}/${t.id}` });
  }
  /** Give a task to another bot: the touch version of dragging its card onto a desk. */
  function botHandoffBox(t, others) {
    const box = h("div", "sp-proof"); box.append(h("h3", "sp-h", "Give it to another bot"));
    const wrap = h("div", "sp-handoff");
    const sel = h("select", "sp-select"); sel.setAttribute("aria-label", "Choose a bot");
    const first = h("option", "", "Choose a bot"); first.value = ""; sel.append(first);
    for (const b of others) { const o = h("option", "", `${b.name}${b.purpose ? ` · ${b.purpose}` : ""}`); o.value = b.id; sel.append(o); }
    const state = h("span", "sp-state", ""); state.setAttribute("role", "status");
    sel.addEventListener("change", async () => {
      const b = others.find((x) => x.id === sel.value); if (!b) return;
      sel.disabled = true; state.textContent = "Handing it over…"; state.className = "sp-state";
      try { await giveToBot(t, b); state.textContent = `${b.name} has it now. It is on the board.`; state.className = "sp-state ok"; }
      catch (e) { state.textContent = (e && e.message) || "Could not hand it over."; state.className = "sp-state err"; }
      finally { sel.disabled = false; sel.value = ""; }
    });
    wrap.append(sel, state); box.append(wrap);
    return box;
  }
  const giveToBot = async (t, b) => { await app.startThread(b.id, dropBrief(t, b), t.title, { typed: false }); void load(); };
  // ---- drag a task card onto a bot's desk (it takes the task) or a teammate's face (the thread is shared with them) ----
  const DRAG_TYPE = "application/x-daebot-task";
  let dragging = null;
  function dragTask(el, t) {
    if (t.status === "cancelled") return;
    el.draggable = true;
    el.addEventListener("dragstart", (e) => { dragging = t; els.section.classList.add("dragging"); if (e.dataTransfer) { e.dataTransfer.effectAllowed = "copy"; e.dataTransfer.setData(DRAG_TYPE, `${t.sessionId}/${t.id}`); e.dataTransfer.setData("text/plain", t.title); } });
    el.addEventListener("dragend", () => { dragging = null; els.section.classList.remove("dragging"); for (const z of els.section.querySelectorAll(".sp-drop-over")) z.classList.remove("sp-drop-over"); });
  }
  function dropZone(el, target) {
    el.addEventListener("dragover", (e) => { if (!dragging || (target.bot && target.bot.id === dragging.bot)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; el.classList.add("sp-drop-over"); });
    el.addEventListener("dragleave", () => el.classList.remove("sp-drop-over"));
    el.addEventListener("drop", async (e) => {
      e.preventDefault(); el.classList.remove("sp-drop-over");
      const t = dragging; dragging = null; els.section.classList.remove("dragging");
      if (!t) return;
      note.hidden = false;
      try {
        if (target.bot) { note.textContent = `Handing "${t.title}" to ${target.bot.name}…`; await giveToBot(t, target.bot); note.textContent = `${target.bot.name} took "${t.title}". It is on the board.`; }
        else if (target.person) { const p = target.person; note.textContent = `Sharing "${t.title}" with ${p.label}…`; await share(t.sessionId, p.username); touch(p.username); note.textContent = `${p.label} can open "${t.title}" now. MIND told them.`; }
      } catch (err) { note.textContent = (err && err.message) || "That hand-off did not go through."; }
    });
  }
  const handoffBox = (sid) => { const box = h("div", "sp-proof"); box.append(h("h3", "sp-h", "Hand it to a teammate"), handoffPicker(ctx(), sid, "Choose a teammate")); return box; };
  function paintTeamStrip() {
    const team = st.people.filter((p) => p.teammate).slice(0, 6);
    teamStrip.replaceChildren();
    const label = h("span", "sp-team-label", team.length ? "Team" : "Add your team");
    teamStrip.append(label);
    for (const p of team) { const b = h("button", "sp-team-av"); b.type = "button"; b.title = [p.label, p.role, presenceText(p.presence, ago)].filter(Boolean).join(" · "); b.setAttribute("aria-label", b.title); b.append(avatarFor(h, { ...p, kind: "person" }, 30)); b.addEventListener("click", () => openPerson(p)); dropZone(b, { person: p }); teamStrip.append(b); }
    const more = st.people.filter((p) => p.teammate).length - team.length;
    if (more > 0) { const m = h("button", "sp-team-more", `+${more}`); m.type = "button"; m.addEventListener("click", () => { st.room = "people"; paintRooms(); paintStage(); }); teamStrip.append(m); }
    const add = h("button", "sp-team-add", "+"); add.type = "button"; add.title = "Add a teammate"; add.setAttribute("aria-label", "Add a teammate"); add.addEventListener("click", openAddPerson);
    teamStrip.append(add);
  }
  function paintNeeds() {
    const v = st.view;
    needsBox.replaceChildren();
    if (!v || !v.needsYou.length) { needsBox.hidden = true; return; }
    needsBox.hidden = false;
    const head = h("button", "sp-needs-head"); head.type = "button"; head.setAttribute("aria-expanded", String(st.needsOpen));
    head.append(h("i", "sp-needs-mark", "!"), h("strong", "", `${v.needsYou.length} waiting on you`), h("span", "sp-needs-sub", v.needsYou.slice(0, 3).map((n) => n.botName).filter((x, i, a) => a.indexOf(x) === i).join(", ")), h("span", "sp-needs-chev", st.needsOpen ? "Hide" : "Answer"));
    head.addEventListener("click", () => { st.needsOpen = !st.needsOpen; paintNeeds(); });
    needsBox.append(head);
    if (st.needsOpen) { const list = h("div", "sp-needs-list"); for (const n of v.needsYou.slice(0, 6)) list.append(needCard(ctx(), n)); if (v.needsYou.length > 6) { const more = h("button", "sp-btn ghost", `All ${v.needsYou.length}`); more.type = "button"; more.addEventListener("click", openNeeds); list.append(more); } needsBox.append(list); }
  }
  /** Desktop notifications for new things that wait on you (opt-in with the bell). */
  function notifyNeeds() {
    const v = st.view; if (!v) return;
    const ids = v.needsYou.map((n) => `${n.kind}:${n.sessionId}:${n.taskId || n.pendingId || (n.hire && n.hire.id) || ""}`);
    if (st.seenNeeds && st.notify && typeof Notification === "function" && Notification.permission === "granted") {
      if (ids.some((id) => !st.seenNeeds.has(id))) playChime("need");
      else if (finishedSince(st.prev, v).length) playChime("done");
      for (let i = 0; i < ids.length; i++) if (!st.seenNeeds.has(ids[i])) { const n = v.needsYou[i]; try { const x = new Notification(`${n.botName} needs you`, { body: n.question || n.title, tag: ids[i], icon: "/brand/icon-512.png" }); x.onclick = () => { window.focus(); openNeeds(); x.close(); }; } catch { /* no notifications here */ } }
    }
    st.seenNeeds = new Set(ids);
  }

  // ---- the command bar (Cmd/Ctrl-K) ----
  function openPalette() {
    const input = h("input", "sp-input big"); input.type = "search"; input.placeholder = "Find a bot, a teammate, a task or a room…"; input.setAttribute("aria-label", "Search the Studio"); input.autofocus = true;
    const list = h("ul", "sp-pal"); list.setAttribute("role", "listbox");
    let idx = 0, items = [];
    const run = (it) => {
      sheet.close();
      if (it.kind === "room") { st.room = it.id; paintRooms(); paintStage(); }
      else if (it.kind === "bot") { const b = st.view && st.view.bots.find((x) => x.id === it.id); if (b) openBot(b); }
      else if (it.kind === "person") { const p = st.people.find((x) => x.username === it.id); if (p) openPerson(p); }
      else if (it.kind === "task") { const t = st.view && st.view.tasks.find((x) => `${x.sessionId}/${x.id}` === it.id); if (t) openTask(t); }
      else if (it.id === "task") taskArea.focus();
      else if (it.id === "person") openAddPerson();
      else if (it.id === "lights") themeBtn.click();
      else if (it.id === "rebuild") void rebuild();
    };
    const paint = () => {
      items = paletteItems(st.view, st.people, ROOMS, input.value);
      idx = Math.min(idx, Math.max(0, items.length - 1));
      list.replaceChildren(...items.map((it, i) => {
        const li = h("li", "sp-pal-row"); li.setAttribute("role", "option"); li.setAttribute("aria-selected", String(i === idx));
        const ic = it.kind === "bot" ? avatarFor(h, it, 26) : it.kind === "person" ? avatarFor(h, { ...it, username: it.id, kind: "person" }, 26) : h("span", `sp-pal-ic ${it.kind}`, it.kind === "room" ? "▦" : it.kind === "task" ? "◉" : "↵");
        const t = h("span", "sp-pal-text"); t.append(h("strong", "", it.label), h("span", "", it.sub));
        li.append(ic, t);
        li.addEventListener("click", () => run(it));
        return li;
      }));
      if (!items.length) list.append(h("li", "sp-pal-none", "Nothing matches."));
    };
    input.addEventListener("input", () => { idx = 0; paint(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (items.length) idx = (idx + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length; paint(); list.children[idx]?.scrollIntoView({ block: "nearest" }); }
      else if (e.key === "Enter" && items[idx]) { e.preventDefault(); run(items[idx]); }
    });
    paint();
    sheet.open("Search the Studio", [input, list], { kind: "palette" });
  }
  document.addEventListener("keydown", (e) => {
    if (!st.open || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "k" || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (sheet.isOpen() && sheet.kind() === "palette") sheet.close(); else openPalette();
  });

  // ---- pan and zoom (one transform on the world: the floor, the lines and the cards move together) ----
  let base = { s: 1, x: 0, y: 0 }, box = { x: 0, y: 0, w: 1000, h: 660, padTop: 150, padBottom: 24, padSide: 16 };
  function applyZoom() {
    const z = st.zoom, s = base.s * z.k, ox = base.x + z.x, oy = base.y + z.y;
    world.style.transform = `translate(${ox}px, ${oy}px) scale(${s})`;
    // The cards float in screen space: they follow the floor but keep a readable size at any zoom, and never collide (placeCards).
    const cs = Math.max(0.78, Math.min(1.08, s * 1.05));
    const sx = (wx) => ox + (wx - box.x) * s, sy = (wy) => oy + (wy - box.y) * s;
    const cards = [...cardsLayer.querySelectorAll(".oc-card")];
    const pill = cardsLayer.querySelector(".oc-brain-pill");
    const fixed = [];
    if (pill) {
      const pw = pill.offsetWidth * cs, ph = pill.offsetHeight * cs, px = sx(0) - pw / 2, py = sy(Number(pill.dataset.y));
      pill.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) scale(${cs.toFixed(3)})`;
      fixed.push({ x: px, y: py, w: pw, h: ph });
    }
    const items = cards.map((c) => {
      const x = Number(c.dataset.x), y = Number(c.dataset.y);
      // top: headroom over the island for the desk bubbles (studio-activity.js), so no card sits on them.
      return { id: c.dataset.dept, cx: sx(x), cy: sy(y), top: sy(y - IH - BUBBLE_HEAD), bottom: sy(y + IH + ID), left: sx(x - IW), right: sx(x + IW), w: c.offsetWidth * cs, h: c.offsetHeight * cs, side: y < -1 ? "above" : y > 1 ? "below" : x >= 0 ? "right" : "left", wx: x, wy: y };
    });
    const isles = items.map((it) => ({ id: it.id, x: it.left, y: it.top, w: it.right - it.left, h: it.bottom - it.top }));
    isles.push({ id: "brain", x: sx(-BW), y: sy(-BH), w: 2 * BW * s, h: (2 * BH + BD) * s });
    const fr = floor.getBoundingClientRect();
    // The HUD and the zoom buttons sit over the floor: no card goes under them.
    for (const el of [hud, zoomBox, ...(editor.el.isConnected ? [editor.el] : [])]) { if (el.hidden) continue; const r = el.getBoundingClientRect(); if (r.width) fixed.push({ x: r.left - fr.left, y: r.top - fr.top, w: r.width, h: r.height }); }
    const spots = placeCards(items, fixed, isles, { w: fr.width, h: fr.height });
    const covered = coverCount(spots, items, [...items.map((it) => ({ cx: it.cx, cy: it.cy, hw: IW * s, hh: IH * s })), { cx: sx(0), cy: sy(0), hw: BW * s, hh: BH * s }]);
    // A dotted leader from each card to its island, so a card that had to move still points home.
    leaders.replaceChildren();
    for (const c of cards) {
      const p = spots[c.dataset.dept];
      if (!p) continue;
      const it = items.find((x) => x.id === c.dataset.dept);
      c.dataset.side = p.side;
      c.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${cs.toFixed(3)})`;
      const cw = it.w, ch = it.h;
      const from = p.side === "above" ? { x: p.x + cw / 2, y: p.y + ch } : p.side === "below" ? { x: p.x + cw / 2, y: p.y } : p.side === "right" ? { x: p.x, y: p.y + ch / 2 } : { x: p.x + cw, y: p.y + ch / 2 };
      const to = p.side === "above" ? { x: it.cx, y: it.top + (BUBBLE_HEAD + 6) * s } : p.side === "below" ? { x: it.cx, y: it.bottom - 6 } : p.side === "right" ? { x: it.right - 8, y: it.cy } : { x: it.left + 8, y: it.cy };
      leaders.append(S("line", { class: "oc-leader", x1: from.x.toFixed(1), y1: from.y.toFixed(1), x2: to.x.toFixed(1), y2: to.y.toFixed(1) }));
      const dot = S("circle", { class: "oc-leader-dot", cx: to.x.toFixed(1), cy: to.y.toFixed(1), r: 3.6 }); dot.style.fill = getComputedStyle(c).getPropertyValue("--isl"); leaders.append(dot);
    }
    return covered;
  }
  function fit() {
    const r = floor.getBoundingClientRect();
    if (!r.width || !r.height) return;
    // Phones fold the island cards to their names, so the floor needs far less headroom over it.
    const ph = narrow() && st.room === "overview";
    const top = (ph ? 64 : box.padTop) + 8, bottom = (ph ? 8 : box.padBottom) + 8, availH = Math.max(120, r.height - top - bottom);
    // The office editor's panel covers the left of the floor: the floor fits in what is left.
    const er = st.editing && st.room === "overview" && !narrow() && editor.el.isConnected ? editor.el.getBoundingClientRect() : null;
    const lead = er && er.width ? Math.max(0, er.right - r.left + 8) : 0;
    const availW = Math.max(160, r.width - lead - 2 * box.padSide);
    let s = Math.min(availW / box.w, availH / box.h, ph ? 1.6 : 1.3);
    // Cards keep a readable size while the floor scales: when one would sit on an island (a small window, the editor open), the floor
    // steps back until every card finds open floor (at most 8 steps, about half the size).
    const at = (k) => { base = { s: k, x: lead + (r.width - lead - box.w * k) / 2, y: top + (availH - box.h * k) / 2 }; return applyZoom(); };
    // Phones: the cards are folded to their names, so the office itself gets the width (pinch to see more).
    if (ph) { at(s * 1.45); return; }
    let best = { s, n: Infinity };
    for (let i = 0; i < 9; i++, s *= 0.92) {
      const n = at(s);
      if (n < best.n) best = { s, n };
      if (!n) break;
    }
    // None cleared: keep the largest floor with the fewest cards in the way, not the smallest.
    if (best.n) at(best.s);
  }
  function zoomBy(f, cx, cy) {
    const r = floor.getBoundingClientRect();
    const px = cx ?? r.width / 2, py = cy ?? r.height / 2;
    const z = st.zoom, k2 = Math.max(0.5, Math.min(4, z.k * f)), real = k2 / z.k;
    const ox = base.x + z.x, oy = base.y + z.y;
    st.zoom = { k: k2, x: px - (px - ox) * real - base.x, y: py - (py - oy) * real - base.y };
    applyZoom();
  }
  floor.addEventListener("wheel", (e) => { e.preventDefault(); const r = floor.getBoundingClientRect(); zoomBy(Math.exp(-e.deltaY * 0.0016), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  // Drag pans, two fingers pinch-zoom (phones). The pointer is captured only once it has moved, so a plain tap still reaches the
  // Brain, a bot's mind orb or a desk under it.
  let drag = null, dragMoved = false, pinch = null;
  const touches = new Map();
  floor.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest(".oc-card, .oc-desk, button")) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragMoved = false;
    if (touches.size === 2) { const [p, q] = [...touches.values()]; pinch = { d: Math.hypot(p.x - q.x, p.y - q.y), k: st.zoom.k }; drag = null; return; }
    drag = { x: e.clientX, y: e.clientY, zx: st.zoom.x, zy: st.zoom.y, id: e.pointerId, held: false };
  });
  floor.addEventListener("pointermove", (e) => {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && touches.size >= 2) {
      const [p, q] = [...touches.values()], r = floor.getBoundingClientRect();
      zoomBy((pinch.k * Math.hypot(p.x - q.x, p.y - q.y) / Math.max(1, pinch.d)) / st.zoom.k, (p.x + q.x) / 2 - r.left, (p.y + q.y) / 2 - r.top);
      dragMoved = true; return;
    }
    if (!drag) return;
    if (!drag.held) {
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) <= 6) return;
      drag.held = true; dragMoved = true;
      try { floor.setPointerCapture(drag.id); } catch { /* gone */ }
      floor.classList.add("dragging");
    }
    st.zoom.x = drag.zx + e.clientX - drag.x; st.zoom.y = drag.zy + e.clientY - drag.y; applyZoom();
  });
  const endDrag = (e) => {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
    if (!drag || drag.id !== e.pointerId) return;
    if (drag.held) { try { floor.releasePointerCapture(drag.id); } catch { /* gone */ } }
    drag = null; floor.classList.remove("dragging");
  };
  floor.addEventListener("pointerup", endDrag); floor.addEventListener("pointercancel", endDrag);
  if (typeof ResizeObserver === "function") new ResizeObserver(() => fit()).observe(floor);

  // ---- drawing ----
  function slab(g, w, hh, d, top, left, right, cls) {
    g.append(S("polygon", { class: `${cls}-l`, points: `${-w},0 0,${hh} 0,${hh + d} ${-w},${d}`, fill: left }));
    g.append(S("polygon", { class: `${cls}-r`, points: `0,${hh} ${w},0 ${w},${d} 0,${hh + d}`, fill: right }));
    g.append(S("polygon", { class: `${cls}-t`, points: `0,${-hh} ${w},0 0,${hh} ${-w},0`, fill: top }));
  }
  function desk(bot, x, y, s) {
    const g = S("g", { class: `oc-desk ${bot.status}`, transform: `translate(${x} ${y}) scale(${s})`, tabindex: "0", role: "button" });
    const label = `${bot.name}: ${STATUS[bot.status] || bot.status}${bot.task ? `, ${bot.task.title}` : ""}`;
    g.setAttribute("aria-label", label);
    const tip = S("title"); tip.textContent = label; g.append(tip);
    const c = safeColor(bot.color);
    g.append(S("ellipse", { class: "oc-desk-shadow", cx: 0, cy: 12, rx: 24, ry: 9 }));
    // the desk: a small slab
    g.append(S("polygon", { class: "oc-dk-l", points: "-20,0 0,10 0,16 -20,6" }));
    g.append(S("polygon", { class: "oc-dk-r", points: "0,10 20,0 20,6 0,16" }));
    g.append(S("polygon", { class: "oc-dk-t", points: "0,-10 20,0 0,10 -20,0" }));
    // the monitor at the back edge, its screen lit by the bot's state
    g.append(S("polygon", { class: "oc-mon", points: "-12,-6 6,-15 6,-29 -12,-20" }));
    g.append(S("polygon", { class: "oc-scr", points: "-10.5,-7.6 4.6,-15.2 4.6,-27.4 -10.5,-19.8" }));
    g.append(S("line", { class: "oc-stand", x1: -3, y1: -10.5, x2: -3, y2: -5 }));
    // the worker: body and head in the bot's colour, seated at the front edge
    const w = S("g", { class: "oc-worker", transform: "translate(7 3)" });
    const body = S("path", { class: "oc-torso", d: "M-6,6 Q-6,-4 0,-4 Q6,-4 6,6 Z" }); body.style.fill = c;
    // The head is the Daebot LED screen: a dark plate with the bot's eyes and smile lit in its colour (the M's dot-matrix face).
    const head = S("g", { class: "oc-led-head", transform: "translate(0 -10)" });
    head.append(S("rect", { class: "oc-led-plate", x: -6.2, y: -5.4, width: 12.4, height: 10.4, rx: 3 }));
    for (const ex of [-2.4, 2.4]) { const e = S("circle", { class: "oc-led-eye", cx: ex, cy: -1.4, r: 1.25 }); e.style.fill = c; head.append(e); }
    const mouth = S("path", { class: "oc-led-mouth", d: bot.status === "blocked" ? "M-2.2,2.8 L2.2,2.8" : "M-2.4,1.6 Q0,4 2.4,1.6" }); mouth.style.stroke = c; head.append(mouth);
    w.append(body, head);
    g.append(w);
    if (bot.needs > 0 && !bubbleText(bot)) { const b = S("g", { class: "oc-need", transform: "translate(10 -38)" }); b.append(S("circle", { r: 7 })); b.append(T(0, 3.6, "oc-need-mark", "!", { "text-anchor": "middle" })); g.append(b); }
    if (bot.external) g.classList.add("external");
    if (bot.stale) g.classList.add("stale");
    const open = () => (bot.external ? void openOutside(bot) : openBot(bot));
    if (!bot.external) dropZone(g, { bot });
    g.addEventListener("click", open);
    g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    return g;
  }
  function nameTag(name, x, y, scale, room) {
    const t = tagText(name, scale, room);
    const g = S("g", { class: "oc-tag", transform: `translate(${x} ${y})`, "aria-hidden": "true" });
    g.append(S("rect", { x: -t.w / 2, y: -t.f * 0.82, width: t.w, height: t.f * 1.5, rx: t.f * 0.75 }));
    g.append(T(0, t.f * 0.32, "oc-tag-text", t.text, { "text-anchor": "middle", "font-size": t.f.toFixed(1) }));
    return g;
  }
  const liveSpots = new Map();
  /** Redraws only the bubbles and spend bars (the walking dots keep walking). */
  function paintLive() {
    const v = st.view; if (!v) return;
    const bots = new Map(v.bots.map((b) => [b.id, b]));
    for (const old of world.querySelectorAll(".oc-live")) {
      const sp = liveSpots.get(old.dataset.dept); if (!sp) continue;
      const fresh = liveLayer(S, T, sp.order.map(({ b, s }) => ({ b: bots.get(b.id) || b, s })), sp.scale, sp.room, st.caps, safeColor);
      fresh.dataset.dept = old.dataset.dept; old.replaceWith(fresh);
    }
  }
  function islandG(d, bots) {
    const p = iso(d.u, d.v), pal = palOf(d.palette);
    const g = S("g", { class: "oc-island", transform: `translate(${p.x} ${p.y})`, "data-dept": d.slug });
    g.append(S("ellipse", { class: "oc-shadow", cx: 0, cy: ID + 14, rx: IW * 0.95, ry: IH * 0.75 }));
    slab(g, IW, IH, ID, pal[0], pal[1], pal[2], "oc-is");
    // the floor grid and a rim on the top face
    const grid = S("g", { class: "oc-grid" });
    for (let i = 1; i < 6; i++) { const f = i / 6; grid.append(S("line", { x1: -IW + IW * f, y1: -IH * f, x2: IW * f, y2: IH - IH * f })); grid.append(S("line", { x1: IW * f, y1: -IH + IH * f, x2: -IW + IW * f, y2: IH * f })); }
    g.append(grid);
    g.append(S("polygon", { class: "oc-rim", points: `0,${-IH + 5} ${IW - 10},0 0,${IH - 5} ${-IW + 10},0` }));
    const { slots, scale, room } = deskGrid(bots.length);
    const order = bots.map((b, i) => ({ b, s: slots[i] })).sort((a, z) => a.s.y - z.s.y);
    const pfx = commonPrefix((st.view ? st.view.bots : bots).filter((x) => x.id !== "main").map((x) => x.name));
    for (const { b, s } of order) g.append(desk(b, s.x, s.y + 4, scale));
    // Every desk has its name tag, on a layer above all desks (a desk in front never hides a name), sized to the room between desks.
    const tags = S("g", { class: "oc-tags" });
    for (const { b, s } of order) tags.append(nameTag(b.id === "main" ? b.name : shortName(b.name, pfx), s.x, s.y + 4 + 22 * scale, scale, room));
    g.append(tags);
    // What each bot is doing now and its spend bar (studio-activity.js); repainted in place by paintLive when only that changes.
    liveSpots.set(d.slug, { order, scale, room });
    const live = liveLayer(S, T, order, scale, room, st.caps, safeColor); live.dataset.dept = d.slug; g.append(live);
    if (!bots.length) g.append(T(0, 5, "oc-empty-isl", "no desks yet", { "text-anchor": "middle" }));
    if (!d.external) g.addEventListener("dblclick", () => { st.dept = d.slug; st.room = "workspaces"; paintRooms(); paintStage(); });
    return g;
  }
  function brainG(v) {
    const g = S("g", { class: "oc-brain", role: "button", tabindex: "0", "aria-label": "Open the Brain: your MIND and every bot's mind" });
    g.append(S("ellipse", { class: "oc-shadow", cx: 0, cy: BD + 16, rx: BW, ry: BH * 0.8 }));
    slab(g, BW, BH, BD, "var(--o-brain-t)", "var(--o-brain-l)", "var(--o-brain-r)", "oc-br");
    const net = S("g", { class: "oc-net" });
    const hub = st.brainHub;
    if (hub && hub.nodes.length >= 3) {
      // The real graph: your MIND's best-connected nodes, laid out by their links and pressed onto the slab's diamond.
      const lay = layoutGraph(hub.nodes, hub.edges, 2, 2, 160);
      const onSlab = (p) => { let u = p.x * 0.9, w = p.y * 0.9; const m = Math.abs(u) + Math.abs(w); if (m > 0.86) { u *= 0.86 / m; w *= 0.86 / m; } return { x: Math.round((u - w) * BW * 0.5), y: Math.round((u + w) * BH * 0.5) }; };
      const at = new Map(hub.nodes.map((n) => [n.id, onSlab(lay.get(n.id) || { x: 0, y: 0 })]));
      for (const e of hub.edges) { const a = at.get(e.a), b = at.get(e.b); if (a && b) net.append(S("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y })); }
      const top = Math.max(1, ...hub.nodes.map((n) => n.degree || 0));
      hub.nodes.forEach((n, i) => {
        const p = at.get(n.id), big = i < 4;
        const c = S("circle", { cx: p.x, cy: p.y, r: (1.8 + 2.4 * Math.sqrt((n.degree || 0) / top)).toFixed(1), class: big ? "hub" : "" });
        const t = S("title"); t.textContent = `${n.id} (${n.type}): ${n.degree} links in your MIND`; c.append(t);
        c.addEventListener("click", (e) => { e.stopPropagation(); if (!dragMoved) openMind("main", n.id); });
        net.append(c);
      });
    } else {
      const nodes = brainNodes(18);
      for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) { const a = nodes[i], b = nodes[j]; if (Math.hypot(a.x - b.x, (a.y - b.y) * 2) < 62) net.append(S("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y })); }
      nodes.forEach((n, i) => net.append(S("circle", { cx: n.x, cy: n.y, r: i % 5 === 0 ? 3.2 : 2, class: i % 5 === 0 ? "hub" : "" })));
    }
    g.append(net);
    // Every bot's own mind: a small orb in its colour on the slab's rim, wired to your MIND. A tap opens that bot's graph.
    const minds = mindList().slice(0, 16);
    const orbs = S("g", { class: "oc-minds" });
    minds.forEach((b, i) => {
      const a = (i / Math.max(1, minds.length)) * Math.PI * 2 - Math.PI / 2 + (hashStr(b.id) % 100) / 1000;
      const x = Math.round(Math.cos(a) * BW * 0.78), y = Math.round(Math.sin(a) * BH * 0.78);
      const o = S("g", { class: "oc-mind-orb", transform: `translate(${x} ${y})`, role: "button", tabindex: "0", "aria-label": `Open ${b.name}'s mind` });
      o.style.setProperty("--c", safeColor(b.color));
      o.append(S("line", { class: "oc-mind-wire", x1: 0, y1: 0, x2: (-x * 0.35).toFixed(1), y2: (-y * 0.35).toFixed(1) }), S("circle", { class: "oc-mind-halo", r: 6.5 }), S("circle", { class: "oc-mind-core", r: 3.4 }));
      const t = S("title"); t.textContent = `${b.name}'s mind`; o.append(t);
      const go = (e) => { e.stopPropagation(); if (!dragMoved) openMind(b.id); };
      o.addEventListener("click", go);
      o.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openMind(b.id); } });
      orbs.append(o);
    });
    g.append(orbs);
    const t = S("title"); t.textContent = `The Brain: your MIND${hub ? ` (${hub.total} nodes)` : ""}. ${v.brain.inMind} tasks filed, ${v.brain.decisions} decisions, ${v.brain.sessions} sessions in the last two weeks. Tap to explore it and every bot's mind.`; g.append(t);
    g.addEventListener("click", () => { if (!dragMoved) openMind("main"); });
    g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openMind("main"); } });
    return g;
  }
  /** The floor's line layer: walkways from the Brain to every island, dotted lines to the cards, bot_talk arcs with walking dots. */
  function linesG(v, pos) {
    const g = S("g", { class: "oc-lines" });
    for (const d of v.departments) { const p = pos.get(d.slug); g.append(S("line", { class: "oc-walk", x1: 0, y1: 0, x2: p.x, y2: p.y })); }
    for (const d of v.departments) { const p = pos.get(d.slug); g.append(S("line", { class: "oc-walk-mid", x1: 0, y1: 0, x2: p.x, y2: p.y })); }
    return g;
  }
  function wiresG(v, pos) {
    const g = S("g", { class: "oc-wires" });
    for (const d of v.departments) { const p = pos.get(d.slug); if (p.y > 0) g.append(S("path", { class: "oc-wire", d: `M0,${BH + BD} Q${p.x * 0.5},${p.y + IH} ${p.x},${p.y + IH + ID}` })); else g.append(S("path", { class: "oc-wire", d: `M0,${-BH - 30} Q${p.x * 0.5},${Math.min(p.y, 0) - 120} ${p.x},${p.y - IH}` })); }
    let dots = 0;
    const bots = new Map(v.bots.map((b) => [b.id, b]));
    for (const l of v.links) {
      if (l.a === l.b) continue;
      const a = pos.get(l.a), b = pos.get(l.b);
      if (!a || !b) continue;
      const mx = (a.x + b.x) / 2, my = Math.min(a.y, b.y) - 90 - Math.abs(a.x - b.x) * 0.12;
      const d = `M${a.x},${a.y - IH - 6} Q${mx},${my} ${b.x},${b.y - IH - 6}`;
      const path = S("path", { class: "oc-talk", d, "stroke-width": Math.min(3, 1.2 + Math.log2(1 + l.count) * 0.4) });
      const tt = S("title"); tt.textContent = `${l.count} bot_talk ${l.count === 1 ? "message" : "messages"}, last ${ago(l.at)}`; path.append(tt);
      g.append(path);
      if (reduced() || dots >= 24) continue;
      const dept = v.departments.find((x) => x.slug === l.a);
      const color = dept ? palOf(dept.palette)[3] : "#ffd25a";
      const len = Math.hypot(b.x - a.x, b.y - a.y) + 120;
      const n = Math.min(3, 1 + Math.floor(Math.log2(1 + l.count)));
      for (let i = 0; i < n && dots < 24; i++, dots++) {
        const dot = S("circle", { class: "oc-dot", r: 4.2 }); dot.style.fill = color;
        const dur = Math.max(2.6, len / 95);
        const mv = S("animateMotion", { dur: `${dur.toFixed(1)}s`, repeatCount: "indefinite", path: d, begin: `${(-(dur * i) / n).toFixed(2)}s`, keyPoints: i % 2 ? "1;0" : "0;1", keyTimes: "0;1", calcMode: "linear" });
        dot.append(mv); g.append(dot);
      }
      void bots;
    }
    return g;
  }
  function safeStore() { try { return window.localStorage; } catch { return null; } }
  function card(d, v, p, hot) {
    const pal = palOf(d.palette);
    const c = h("div", `oc-card${hot ? " hot" : ""}`);
    // Where the card goes is decided at every pan and zoom by placeCards (far side of the island from the Brain, never on another card).
    c.dataset.x = String(p.x); c.dataset.y = String(p.y); c.dataset.dept = d.slug;
    c.style.setProperty("--isl", pal[3]);
    const head = h("div", "oc-card-head");
    const dot = h("i", `oc-sdot ${d.counts.working ? "on" : d.needsYou ? "warn" : ""}`);
    head.append(dot, h("span", "oc-card-name", d.name));
    const agents = h("div", "oc-agents"); agents.append(h("b", "", String(d.bots.length)), h("span", "", d.external ? (d.bots.length === 1 ? "agent" : "agents") : d.bots.length === 1 ? "bot" : "bots"));
    const stats = h("div", "oc-stats");
    for (const s of d.stats || []) { const row = h("div", "oc-stat"); row.append(h("span", "", s.label), h("b", "", fmtNum(s.value))); stats.append(row); }
    const flow = h("div", "oc-flow");
    for (const [k, n] of [["doing", d.counts.working], ["next", d.counts.next], ["done", d.counts.done]]) { const x = h("span", ""); x.append(h("b", "", String(n)), document.createTextNode(` ${k}`)); flow.append(x); }
    // The floor stays quiet: an island shows its name chip; the full card pops up on hover, focus or a tap on the chip.
    head.append(h("span", "oc-card-count", String(d.bots.length)));
    head.tabIndex = 0; head.setAttribute("role", "button"); head.setAttribute("aria-expanded", "false");
    head.setAttribute("aria-label", `${d.name}: ${d.bots.length} ${d.bots.length === 1 ? "bot" : "bots"}. Show details.`);
    const peek = (on) => { c.classList.toggle("peek", on); head.setAttribute("aria-expanded", String(on)); };
    head.addEventListener("click", (e) => { e.stopPropagation(); peek(!c.classList.contains("peek")); });
    head.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); peek(!c.classList.contains("peek")); } else if (e.key === "Escape") peek(false); });
    const more = h("div", "oc-card-more");
    more.append(agents, stats, flow);
    if (d.pipeline) more.append(h("div", "oc-pipe", `Stage ${d.pipeline.stage} of ${d.pipeline.of} ${stageMarks(d.pipeline.marks)}`));
    const spend = ctx().isleSpend(d); if (spend) more.append(spend);
    c.append(head, more);
    if (d.external) {
      // Outside agents: no task flow of their own; the pop-up opens the connect snippet.
      c.classList.add("external"); flow.remove();
      const add = h("button", "oc-wait ox-add", "Connect an agent"); add.type = "button"; add.addEventListener("click", () => void openConnect());
      more.append(add); c.title = "Agents outside Daebot that post a beat to your Studio";
      return c;
    }
    if (d.needsYou > 0) {
      // Something waits on the owner: the island gets an alert card that stays open, and each item answers right here.
      c.classList.add("alert");
      const needs = (v.needsYou || []).filter((n) => n.department === d.slug);
      const al = h("div", "oc-alert");
      // The card can fold down to its name chip (per viewer, per island). A new item on the island opens it again by itself.
      const top = h("div", "oc-alert-top");
      const hide = h("button", "oc-alert-fold", "Hide"); hide.type = "button";
      hide.setAttribute("aria-label", `Hide ${d.name}'s waiting card`);
      top.append(h("p", "oc-alert-head", `${d.needsYou} waiting on you`), hide);
      al.append(top);
      const pill = h("button", "oc-alert-pill", `${d.needsYou} waiting`); pill.type = "button";
      pill.setAttribute("aria-label", `Show what ${d.name} is waiting on you for`);
      const fold = (on, save = true) => {
        if (save) setFolded(safeStore(), v.name, d.slug, needs, on);
        c.classList.toggle("alert-folded", on); al.hidden = on; pill.hidden = !on;
        applyZoom();
      };
      hide.addEventListener("click", (e) => { e.stopPropagation(); fold(true); pill.focus({ preventScroll: true }); });
      pill.addEventListener("click", (e) => { e.stopPropagation(); fold(false); });
      head.append(pill);
      for (const n of needs.slice(0, 3)) {
        const row = h("div", "oc-alert-item");
        const btn = h("button", "oc-alert-row"); btn.type = "button"; btn.setAttribute("aria-expanded", "false");
        btn.append(h("i", "oc-wait-mark", "!"), h("span", "oc-alert-who", n.botName), h("span", "oc-alert-what", n.question || n.title));
        const slot = h("div", "oc-alert-answer"); slot.hidden = true;
        btn.addEventListener("click", () => {
          const open = slot.hidden;
          if (open && !slot.childNodes.length) slot.append(needCard(ctx(), n));
          slot.hidden = !open; btn.setAttribute("aria-expanded", String(open)); row.classList.toggle("open", open);
          applyZoom();
          if (open) { const f = slot.querySelector("input, textarea, button.primary"); if (f) f.focus({ preventScroll: true }); }
        });
        row.append(btn, slot); al.append(row);
      }
      if (needs.length > 3) { const all = h("button", "oc-alert-all", `All ${needs.length}`); all.type = "button"; all.addEventListener("click", () => openNeeds()); al.append(all); }
      c.append(al);
      fold(isFolded(safeStore(), v.name, d.slug, needs), false);
    }
    c.title = `${d.name}: double-click the island to open its workspace`;
    c.addEventListener("dblclick", () => { st.dept = d.slug; st.room = "workspaces"; paintRooms(); paintStage(); });
    return c;
  }
  function paintFloor(view) {
    // Outside agents sit on their own island in a free slot (studio-outside.js); the floor draws it like any department.
    const od = outsideDept(view);
    const v = od ? { ...view, departments: [...view.departments, od], bots: [...view.bots, ...outsideBots(view)] } : view;
    box = worldBounds(v.departments);
    world.replaceChildren();
    world.style.width = `${box.w}px`; world.style.height = `${box.h}px`;
    const svg = S("svg", { viewBox: `${box.x} ${box.y} ${box.w} ${box.h}`, width: box.w, height: box.h, class: "oc-svg", role: "img", "aria-label": `${v.name}'s office: ${v.departments.length} islands around the Brain` });
    const pos = new Map(v.departments.map((d) => [d.slug, iso(d.u, d.v)]));
    const bots = new Map(v.bots.map((b) => [b.id, b]));
    svg.append(linesG(v, pos));
    // Back to front: islands behind the Brain, the Brain, then the rest.
    const order = [...v.departments].sort((a, b) => pos.get(a.slug).y - pos.get(b.slug).y);
    for (const d of order) if (pos.get(d.slug).y < 0) svg.append(islandG(d, d.bots.map((id) => bots.get(id)).filter(Boolean)));
    svg.append(brainG(v));
    for (const d of order) if (pos.get(d.slug).y >= 0) svg.append(islandG(d, d.bots.map((id) => bots.get(id)).filter(Boolean)));
    svg.append(wiresG(v, pos));
    world.append(svg);
    const cards = document.createDocumentFragment();
    const hot = hotIsland(v.departments);
    for (const d of v.departments) cards.append(card(d, v, pos.get(d.slug), d.slug === hot));
    const pill = h("button", "oc-brain-pill"); pill.type = "button"; pill.title = "Explore your MIND and every bot's mind";
    pill.addEventListener("click", () => openMind("main"));
    pill.dataset.x = "0"; pill.dataset.y = String(BH + BD + 12); // under the Brain's front edge: the one spot no island or desk tag reaches
    const mark = h("img", "oc-mind"); mark.src = "/brand/mind-flame.png"; mark.alt = ""; mark.width = 14; mark.height = 14;
    pill.append(mark, h("span", "", "The Brain"), h("b", "", String(v.brain.inMind)), h("span", "dim", "filed to MIND"), h("b", "", String(v.brain.sessions)), h("span", "dim", "sessions"));
    cards.append(pill);
    cardsLayer.replaceChildren(...cards.childNodes);
    for (const g of svg.querySelectorAll(".oc-island")) {
      const c = cardsLayer.querySelector(`.oc-card[data-dept="${CSS.escape(g.dataset.dept)}"]`);
      if (!c) continue;
      g.addEventListener("pointerenter", () => c.classList.add("peek-isle"));
      g.addEventListener("pointerleave", () => c.classList.remove("peek-isle"));
    }
    fit();
  }
  function islandSolo(d, v) {
    const bots = new Map(v.bots.map((b) => [b.id, b]));
    const svg = S("svg", { viewBox: `${-IW - 20} ${-IH - 60} ${2 * IW + 40} ${2 * IH + ID + 90}`, class: "oc-svg oc-solo", role: "img", "aria-label": `The ${d.name} island` });
    const g = islandG({ ...d, u: 0, v: 0 }, d.bots.map((id) => bots.get(id)).filter(Boolean));
    svg.append(g);
    return svg;
  }

  async function rebuild() {
    if (st.building) return;
    st.building = true; rebuildBtn.disabled = true; rebuildBtn.textContent = "Rebuilding…";
    try {
      const r = await json("/studio/rebuild", { method: "POST", body: "{}" });
      note.textContent = r && r.note ? r.note : `Office rebuilt: ${r && r.islands} islands.`; note.hidden = false;
      st.sig = ""; await load();
    } catch (e) { note.textContent = `Could not rebuild the office: ${(e && e.message) || "error"}`; note.hidden = false; }
    finally { st.building = false; rebuildBtn.disabled = false; rebuildBtn.textContent = "Rebuild office"; }
  }
  async function loadApps() {
    if (st.apps && Date.now() - st.appsAt < 5 * 60_000) return;
    st.appsAt = Date.now();
    try { const r = await json("/apps/integrations"); st.apps = (Array.isArray(r && r.providers) ? r.providers : []).filter((p) => p && p.connected).map((p) => ({ key: String(p.provider || ""), name: String(p.name || p.provider || "") })); }
    catch { st.apps = []; }
    paintTop();
  }
  // ---- rooms ----
  function botCard(bot, v) {
    const card = h("div", `st-botcard ${bot.status}`);
    card.style.setProperty("--bot", safeColor(bot.color));
    const head = h("div", "st-botcard-head");
    const face = faceSvg(bot.face);
    const av = h("span", "st-botcard-face"); av.style.color = safeColor(bot.color);
    if (face) av.append(face); else av.textContent = (bot.name || "?").slice(0, 1).toUpperCase();
    const nm = h("div", "st-botcard-name"); nm.append(h("strong", "", bot.id === "main" ? bot.name : shortName(bot.name, commonPrefix(v.bots.filter((x) => x.id !== "main").map((x) => x.name)))), statusChip(bot)); nm.title = bot.name;
    head.append(av, nm);
    head.classList.add("clickable"); head.tabIndex = 0; head.setAttribute("role", "button"); head.setAttribute("aria-label", `About ${bot.name}`);
    head.addEventListener("click", () => openBot(bot));
    head.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openBot(bot); } });
    dropZone(card, { bot });
    card.append(head);
    if (bot.purpose) card.append(h("p", "st-botcard-purpose", bot.purpose));
    if (bot.counters && bot.counters.length) card.append(h("p", "st-botcard-counters", countersLine(bot.counters)));
    if (bot.task) { const t = h("button", "st-botcard-task"); t.type = "button"; t.append(h("i", `st-dot ${LIGHT[bot.task.status] || "red"}`), h("span", "", bot.task.title)); t.addEventListener("click", () => app.openSession(bot.task.sessionId)); card.append(t); }
    else { const b = h("button", "st-botcard-task quiet", bot.id === "main" ? "Open a new session" : "Open a thread"); b.type = "button"; b.addEventListener("click", () => app.pickBot(bot.id)); card.append(b); }
    const dept = v.departments.find((d) => d.bots.includes(bot.id));
    const meta = h("div", "st-botcard-meta"); meta.append(h("span", "", dept ? dept.name : "General"), h("span", "sep", "·"), h("span", "", `${bot.sessions} ${bot.sessions === 1 ? "session" : "sessions"}`), h("span", "sep", "·"), h("span", "", bot.lastSeen ? ago(bot.lastSeen) : "never"));
    card.append(meta);
    return card;
  }

  function roomOffice(v) {
    const wrap = h("div", "st-room-wrap");
    const dae = v.bots.find((b) => b.id === "main");
    if (!dae) return wrap;
    const office = v.departments.find((d) => d.slug === "manager-office");
    const left = h("div", "st-room-col");
    if (office) left.append(islandSolo(office, v));
    left.append(botCard(dae, v));
    const proofBox = h("div", "st-proof"); proofBox.append(h("h3", "st-h", "Last turn"));
    const chipsRow = h("div", "st-proof-chips");
    const pc = proofChips(dae.proof);
    if (!pc.length) chipsRow.append(h("span", "st-muted", "No turn yet."));
    for (const c of pc) { const s = h("span", `bd-chip ${c.cls || ""}`.trim(), c.text); if (c.title) s.title = c.title; chipsRow.append(s); }
    proofBox.append(chipsRow); left.append(proofBox);
    const mine = v.tasks.filter((t) => t.bot === "main");
    left.append(h("h3", "st-h", `${dae.name}'s tasks`), taskList(mine, v, "Nothing on the board for the main Daebot."));
    const right = h("div", "st-room-col");
    right.append(h("h3", "st-h", "Project progress"));
    if (!v.projects.length) right.append(h("p", "st-muted", "No project yet. Tasks filed to a MIND project show their progress here."));
    for (const p of v.projects) {
      const row = h("div", "st-proj");
      const head = h("div", "st-proj-head"); head.append(h("span", "st-proj-name", p.name), h("span", "st-proj-pct", `${progressPct(p)}%`));
      const bar = h("div", "st-proj-bar"); bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", "100"); bar.setAttribute("aria-valuenow", String(progressPct(p))); bar.setAttribute("aria-label", `${p.name} progress`);
      const fill = h("i", ""); fill.style.width = `${progressPct(p)}%`; bar.append(fill);
      row.append(head, bar, h("div", "st-proj-meta", `${p.done} done · ${p.working} working · ${p.next} next${p.waiting ? ` · ${p.waiting} waiting on you` : ""}`));
      right.append(row);
    }
    right.append(h("h3", "st-h", "Agent activity"));
    const act = h("ul", "st-activity");
    for (const b of v.bots) {
      const li = h("li", `st-act ${b.status}`);
      const btn = h("button", "st-act-btn"); btn.type = "button";
      const av = h("span", "st-act-face"); av.style.color = safeColor(b.color); const f = faceSvg(b.face); if (f) av.append(f); else av.textContent = (b.name || "?").slice(0, 1).toUpperCase();
      const txt = h("div", "st-act-text"); const nm = h("div", "st-act-name"); nm.append(h("strong", "", b.name), statusChip(b)); txt.append(nm);
      txt.append(h("div", "st-act-task", b.task ? b.task.title : b.status === "idle" ? loungeLine(b.id, new Date().getHours()) : "working"));
      btn.append(av, txt);
      btn.addEventListener("click", () => { if (b.task) app.openSession(b.task.sessionId); else app.pickBot(b.id); });
      li.append(btn); act.append(li);
    }
    right.append(act);
    right.append(h("h3", "st-h", "Ideas for the team"));
    const ex = h("div", "st-examples");
    for (const e of EXAMPLES) { const b = h("button", "st-example", e); b.type = "button"; b.addEventListener("click", () => { taskArea.value = e; taskArea.focus(); }); ex.append(b); }
    right.append(ex);
    wrap.append(left, right);
    return wrap;
  }

  function roomMeeting(v) {
    const wrap = h("div", "st-room-wrap col");
    if (!v.meetings.length) { wrap.append(h("p", "st-muted", "No bot has talked to another yet. When Dae hands work to a bot with bot_talk, the exchange shows here.")); return wrap; }
    const ul = h("ul", "st-meetings");
    for (const m of v.meetings) {
      const li = h("li", "st-meeting");
      const btn = h("button", "st-meeting-btn"); btn.type = "button"; btn.setAttribute("aria-expanded", String(st.meeting === m.id));
      btn.append(h("strong", "", `${m.aName} ↔ ${m.bName}`), h("span", "st-muted", ` · ${m.count} ${m.count === 1 ? "message" : "messages"} · ${ago(m.updatedAt)}`));
      if (m.last) btn.append(h("div", "st-meeting-last", `${m.last.fromName}: ${m.last.text}`));
      btn.addEventListener("click", () => { st.meeting = st.meeting === m.id ? null : m.id; paintStage(); });
      li.append(btn);
      if (st.meeting === m.id) { const tr = h("div", "st-transcript", "Loading…"); li.append(tr, joinForm(ctx(), m)); void loadTranscript(m.id, tr); }
      ul.append(li);
    }
    wrap.append(ul);
    return wrap;
  }

  async function loadTranscript(id, box) {
    try {
      const ex = (await json(`/exchanges/${encodeURIComponent(id)}`)).exchange;
      box.replaceChildren();
      const log = mergeLog([ex], 500).reverse();
      if (!log.length) box.append(h("p", "st-muted", "Empty exchange."));
      for (const m of log) { const p = h("div", `st-tr-msg ${m.kind}`); const w = h("strong", "", `${m.from} → ${m.to}`); w.style.color = safeColor(m.fromColor); p.append(w, h("span", "st-muted", ` ${ago(m.at)}`), h("p", "", m.text)); box.append(p); }
      box.append(h("p", "st-muted", "Bots wrote this to each other. Join in below to message either of them; your words start a thread with that bot."));
    } catch (e) { box.textContent = `Could not load the exchange: ${(e && e.message) || "error"}`; }
  }

  function roomLounge(v) {
    const wrap = h("div", "st-room-wrap col");
    const idle = v.bots.filter((b) => b.status === "idle");
    if (!idle.length) { wrap.append(h("p", "st-muted", "Nobody is in the lounge: every bot is working or waiting on you.")); return wrap; }
    const hour = new Date().getHours();
    const grid = h("div", "st-grid");
    for (const b of idle) { const c = botCard(b, v); c.append(h("p", "st-lounge-line", `${b.name} is ${loungeLine(b.id, hour)}.`)); grid.append(c); }
    wrap.append(grid);
    return wrap;
  }

  function roomWorkspaces(v) {
    const wrap = h("div", "st-room-wrap col");
    const picker = h("div", "st-filters"); picker.setAttribute("role", "tablist"); picker.setAttribute("aria-label", "Departments");
    if (!v.departments.some((d) => d.slug === st.dept)) st.dept = (v.departments[0] || {}).slug || "";
    for (const d of v.departments) { const b = h("button", "st-filter", d.name); b.type = "button"; b.setAttribute("aria-pressed", String(d.slug === st.dept)); b.addEventListener("click", () => { st.dept = d.slug; paintStage(); }); picker.append(b); }
    wrap.append(picker);
    const d = v.departments.find((x) => x.slug === st.dept);
    if (!d) return wrap;
    const row = h("div", "st-room-wrap");
    row.append(islandSolo(d, v));
    const col = h("div", "st-room-col");
    col.append(h("h3", "st-h", `${d.name}: ${d.bots.length} ${d.bots.length === 1 ? "bot" : "bots"}, done ${d.counts.done}, working ${d.counts.working}, next ${d.counts.next}, waiting ${d.counts.waiting}`));
    col.append(taskList(v.tasks.filter((t) => t.department === d.slug), v, "No tasks on this island yet."));
    const lead = v.bots.find((b) => b.id === d.lead);
    if (lead) { const b = h("button", "btn-quiet st-task-for", `Type a task for ${d.name} (goes to ${lead.name})`); b.type = "button"; b.addEventListener("click", () => { taskDept.value = d.slug; fillRecipients(); taskTo.value = lead.id; taskArea.focus(); }); col.append(b); }
    row.append(col);
    wrap.append(row);
    return wrap;
  }

  // ---- the token team room ----
  async function loadTeam() {
    const sid = app.currentId ? app.currentId() : "";
    try { st.team = await json(`/studio/team${sid ? `?session=${encodeURIComponent(sid)}` : ""}`); st.teamAt = Date.now(); }
    catch (e) { st.team = { error: (e && e.message) || "Could not load the token team." }; }
    if (st.room === "team") paintStage();
  }
  function teamGraph(t) {
    const svg = S("svg", { viewBox: "0 0 600 300", class: "st-svg st-svg-small", role: "img", "aria-label": "The token team: tiers and their share of today's turns" });
    const shares = teamShares(t.today);
    const tiers = t.tiers || [];
    const center = { x: 300, y: 150 };
    const n = Math.max(1, tiers.length);
    tiers.forEach((tier, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
      const x = Math.round(center.x + 200 * Math.cos(a)), y = Math.round(center.y + 105 * Math.sin(a));
      const s = shares.find((z) => z.tier === tier.tier);
      const w = s ? Math.min(6, 1 + Math.log2(1 + s.turns)) : 0.6;
      const ln = S("line", { class: `st-tt-edge ${s ? "live" : ""}`, x1: center.x, y1: center.y, x2: x, y2: y, "stroke-width": w });
      const tt = S("title"); tt.textContent = s ? `${s.turns} turns today, ${fmtUsd(s.costUsd)}` : "no turns today"; ln.append(tt);
      svg.append(ln);
      const g = S("g", { class: `st-tt-node ${tier.tier} ${s ? "live" : ""}`, transform: `translate(${x} ${y})` });
      g.append(S("circle", { r: s ? 22 + Math.min(14, s.share / 5) : 18 }));
      g.append(T(0, -3, "st-tt-name", tier.tier, { "text-anchor": "middle" }));
      g.append(T(0, 10, "st-tt-role", TIER_ROLES[tier.tier] || "", { "text-anchor": "middle" }));
      g.append(T(0, 44, "st-tt-share", s ? `${s.share}% · ${s.turns} turn${s.turns === 1 ? "" : "s"}` : "idle", { "text-anchor": "middle" }));
      const nt = S("title"); nt.textContent = `${tier.tier}: ${tier.model}. ${tier.use}`; g.append(nt);
      svg.append(g);
    });
    const c = S("g", { class: "st-tt-center", transform: `translate(${center.x} ${center.y})` });
    c.append(S("circle", { r: 30 }));
    c.append(T(0, -2, "st-tt-name", "Dae", { "text-anchor": "middle" }));
    c.append(T(0, 11, "st-tt-role", t.mode === "off" ? "router off" : `router ${t.mode}`, { "text-anchor": "middle" }));
    svg.append(c);
    return svg;
  }
  function roomTeam(v) {
    const wrap = h("div", "st-room-wrap col");
    const t = st.team;
    if (!t) { wrap.append(h("p", "st-muted", "Loading the token team…")); void loadTeam(); return wrap; }
    if (t.error) { wrap.append(h("p", "st-muted", `Could not load the token team: ${t.error}`)); return wrap; }
    const grid = h("div", "st-room-wrap");
    const left = h("div", "st-room-col");
    left.append(teamGraph(t));
    const bill = h("div", "st-bill");
    const line = (label, s) => { const row = h("div", "st-bill-row"); row.append(h("span", "st-bill-label", label), h("strong", "", savingText(s))); return row; };
    if (t.session) bill.append(line("This session", t.session));
    bill.append(line("Today", t.today), line("All time", t.all));
    const cap = h("div", "st-bill-row"); cap.append(h("span", "st-bill-label", "Frontier today"), h("strong", "", `${fmtUsd(t.frontierSpentUsd)} of ${fmtUsd(t.frontierCapUsd)} cap`)); bill.append(cap);
    left.append(bill);
    const cards = h("div", "st-tiers");
    for (const s of teamShares(t.all)) {
      const c = h("div", `st-tier ${s.tier}`);
      c.append(h("div", "st-tier-head", `${s.tier} · ${TIER_ROLES[s.tier] || ""}`));
      c.append(h("div", "st-tier-line", `${s.turns} turn${s.turns === 1 ? "" : "s"} · ${fmtUsd(s.costUsd)} · in ${fmtTok(s.tokensIn)} · out ${fmtTok(s.tokensOut)}`));
      c.append(h("div", "st-tier-line", `verified ${s.turns ? Math.round((100 * s.verified) / s.turns) : 0}%`));
      cards.append(c);
    }
    if (!cards.children.length) cards.append(h("p", "st-muted", "No routed turns in the log yet. Turns are logged once the router has a decision for them."));
    left.append(h("h3", "st-h", "All time, by tier"), cards);
    const right = h("div", "st-room-col");
    right.append(h("h3", "st-h", "Rules in play"));
    const ul = h("ul", "st-rules");
    for (const r of t.protocol || []) ul.append(h("li", "", r));
    right.append(ul);
    right.append(h("h3", "st-h", "Flags"));
    const flags = h("ul", "st-rules");
    flags.append(h("li", "", `Router: ${t.mode} (${t.mode === "enforce" ? "the router picks the model" : t.mode === "shadow" ? "decisions are logged, the configured model runs" : "off"})`));
    flags.append(h("li", "", `Consult before done: ${t.consultBeforeDone ? "on" : "off (DAEBOT_CONSULT_BEFORE_DONE=1 turns it on)"}`));
    right.append(flags);
    right.append(h("h3", "st-h", "Guard rules"));
    const gl = h("ul", "st-rules");
    if (!(t.guards || []).length) gl.append(h("li", "st-muted", "No guard rules. Settings → Guards adds standing allow or deny rules per tool."));
    for (const g of t.guards || []) gl.append(h("li", "", `${g.effect} ${g.tool}${g.scope ? ` (${g.scope})` : ""}`));
    right.append(gl);
    grid.append(left, right);
    wrap.append(grid);
    return wrap;
  }

  // ---- the pipelines room ----
  async function loadSkills() {
    try { st.skills = (await json("/studio/skills")).skills || []; } catch (e) { st.skills = []; st.skillsError = (e && e.message) || "error"; }
    st.skillsAt = Date.now();
    if (st.room === "pipelines") paintStage();
  }
  function roomPipelines(v) {
    const wrap = h("div", "st-room-wrap col");
    const intro = h("p", "st-muted", "A department runs a staged pipeline: each stage names the skill that runs it and the bot that owns it. Ask Dae: \"set up a pipeline for Design with the stages style, design, system, build, review\" (the studio_pipeline tool), and the island shows where it stands.");
    wrap.append(intro);
    if (!v.pipelines.length) wrap.append(h("p", "st-muted", "No pipeline yet."));
    for (const p of v.pipelines) {
      const dept = v.departments.find((d) => d.slug === p.department);
      const box = h("div", "st-pipe");
      const head = h("div", "st-pipe-head");
      head.append(h("strong", "", dept ? dept.name : p.department), h("span", "st-muted", ` · stage ${p.stage} of ${p.of} · ${p.done} done · ${ago(p.updatedAt)}`), h("span", `st-marks-text ${p.status}`, stageMarks(p.marks)));
      box.append(head);
      const stages = h("ol", "st-stages");
      p.stages.forEach((s, i) => {
        const li = h("li", `st-stage ${s.status}`);
        li.append(h("span", "st-stage-mark", STAGE_MARK[s.status] || "○"), h("strong", "", `${i + 1} ${s.name}`));
        const meta = [];
        if (s.skill) meta.push(`skill ${s.skill}`);
        if (s.bot) meta.push(`→ ${s.bot}`);
        meta.push(s.status);
        if (s.note) meta.push(s.note);
        li.append(h("span", "st-muted", ` · ${meta.join(" · ")}`));
        stages.append(li);
      });
      box.append(stages);
      const log = h("ul", "st-exec");
      for (const e of [...p.log].reverse()) log.append(h("li", `st-exec-row ${e.status}`, `${ago(e.at)} · ${e.stage} · ${e.status} · by ${e.by}${e.skill ? ` · ${e.skill}` : ""}${e.note ? ` · ${e.note}` : ""}`));
      if (p.log.length) { box.append(h("h3", "st-h", "Exec log"), log); }
      wrap.append(box);
    }
    wrap.append(h("h3", "st-h", "Skills inventory"));
    if (!st.skills) { wrap.append(h("p", "st-muted", "Loading skills…")); void loadSkills(); return wrap; }
    if (!st.skills.length) { wrap.append(h("p", "st-muted", st.skillsError ? `Could not load the skills: ${st.skillsError}` : "No file skills loaded.")); return wrap; }
    const table = h("table", "st-skills");
    const thead = h("thead"); const tr = h("tr"); for (const c of ["Skill", "What it does", "Group", "Licence", "Source"]) tr.append(h("th", "", c)); thead.append(tr); table.append(thead);
    const tb = h("tbody");
    for (const s of st.skills) {
      const r = h("tr");
      r.append(h("td", "st-skill-name", s.name), h("td", "", s.description), h("td", "", s.group || ""), h("td", "", s.license || "own"), h("td", "st-muted", s.source || (s.origin === "embedded" ? "bundled" : "bundled file")));
      tb.append(r);
    }
    table.append(tb);
    wrap.append(table);
    return wrap;
  }

  function taskList(rows, v, empty) {
    const ul = h("ul", "st-list inline");
    if (!rows.length) { ul.append(h("li", "st-empty", empty)); return ul; }
    for (const t of rows) ul.append(taskItem(t, v));
    return ul;
  }
  function taskItem(t, v) {
    const li = h("li", `st-task ${t.status}`);
    const btn = h("button", "st-task-btn"); btn.type = "button"; btn.setAttribute("aria-label", `${t.title}, ${t.botName}, open the session`);
    const dot = h("i", `st-dot ${LIGHT[t.status] || "red"}`); dot.setAttribute("aria-hidden", "true");
    const main = h("div", "st-task-main");
    main.append(h("div", "st-task-title", t.title));
    const meta = h("div", "st-task-meta");
    const dept = (v.departments.find((d) => d.slug === t.department) || {}).name || t.department;
    meta.append(h("span", "st-task-dept", dept), h("span", "sep", "·"), h("span", "", t.botName), h("span", "sep", "·"), h("span", "", ago(t.updatedAt)));
    if (t.project) meta.append(h("span", "sep", "·"), h("span", "st-task-proj", t.project));
    main.append(meta);
    if (t.status === "stopped" && t.question) main.append(h("div", "st-task-q", t.question));
    btn.append(dot, main);
    btn.addEventListener("click", () => openTask(t));
    dragTask(btn, t);
    li.append(btn);
    return li;
  }

  function paintStage() {
    const v = st.view;
    els.section.classList.toggle("pj-room", st.room === "projects"); if (st.room !== "orbit") { els.section.classList.remove("orb-on"); lightFor(false); }
    if (projects) projects.show(st.room === "projects" && st.open);
    els.section.classList.toggle("mmr-room", st.room === "mymind");
    if (st.room !== "mymind" && mymind) mymind.show(false);
    if (st.room === "mymind") {
      floor.hidden = true; hud.hidden = true; zoomBox.hidden = true; teamStrip.hidden = true; roomBox.hidden = false; stage.classList.add("room"); stage.classList.remove("floor-phone");
      const m = myMind();
      if (roomBox.childNodes.length !== 1 || roomBox.firstChild !== m.el) roomBox.replaceChildren(m.el);
      m.show(st.open);
      return;
    }
    if (st.room === "projects") {
      // The Projects room keeps its own DOM and state between refreshes (typing and the open card must survive the floor's poll),
      // and it does not need the floor's /studio read to work.
      floor.hidden = true; hud.hidden = true; zoomBox.hidden = true; roomBox.hidden = false; stage.classList.add("room");
      if (projects && (roomBox.childNodes.length !== 1 || roomBox.firstChild !== projects.el)) roomBox.replaceChildren(projects.el);
      return;
    }
    if (!v) return;
    // Phones: the overview is the same animated floor (pinch and drag), with the phone office's cards and team row under it.
    const phone = narrow();
    els.section.classList.toggle("phone", phone);
    // Phones: the rooms live in the bottom tab bar, so the bar under the title held only the three tool buttons (a whole extra
    // row on every room). They sit in the title row there instead, and go back to the bar on wider screens.
    if (phone ? tools.parentElement !== top : tools.parentElement !== bar) { if (phone) top.insertBefore(tools, timeBox); else bar.append(tools); }
    const onOrbit = st.room === "orbit";
    els.section.classList.toggle("orb-on", onOrbit); lightFor(onOrbit);
    if (onOrbit) {
      els.section.classList.remove("hq-floor-on"); if (taskBox.parentElement !== aside) aside.insertBefore(taskBox, needsBox);
      floor.hidden = true; hud.hidden = true; zoomBox.hidden = true; teamStrip.hidden = true; roomBox.hidden = false; stage.classList.add("room"); stage.classList.remove("floor-phone");
      const el = orbit.render(v, { phone, graph: st.brainGraph, people: st.people });
      if (roomBox.childNodes.length !== 1 || roomBox.firstChild !== el) roomBox.replaceChildren(el);
      paintEditor(v, false);
      return;
    }
    const onFloor = st.room === "overview";
    const useHq = onFloor && hqOn();
    els.section.classList.toggle("hq-floor-on", useHq);
    if (!useHq && taskBox.parentElement !== aside) aside.insertBefore(taskBox, needsBox);
    if (useHq) {
      floor.hidden = true; hud.hidden = true; zoomBox.hidden = true; teamStrip.hidden = true; roomBox.hidden = false;
      stage.classList.add("room"); stage.classList.remove("floor-phone");
      const typing = document.activeElement && roomBox.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      const el = hq.render(v, { phone, taskBox });
      if (!typing && (roomBox.childNodes.length !== 1 || roomBox.firstChild !== el)) roomBox.replaceChildren(el);
      paintEditor(v, false);
      return;
    }
    floor.hidden = !onFloor; hud.hidden = !onFloor || phone; zoomBox.hidden = !onFloor; teamStrip.hidden = !onFloor || phone; roomBox.hidden = onFloor && !phone;
    stage.classList.toggle("room", !onFloor);
    stage.classList.toggle("floor-phone", onFloor && phone);
    if (onFloor) {
      // Redraw the floor only when something on it changed, so the walking dots keep walking between refreshes.
      const sig = JSON.stringify([v.departments, v.links, v.bots.map((b) => [b.id, b.status, b.needs, b.name, b.color]), v.brain, st.capsAt, st.brainSig || "", phone, v.outside && v.outside.agents.map((a) => [a.id, a.status, a.stale, a.task])]);
      const answering = document.activeElement && document.activeElement.closest && document.activeElement.closest(".oc-alert-answer");
      cardsLayer.classList.toggle("phone-cards", phone);
      if (sig !== st.sig && !answering) { st.sig = sig; paintFloor(v); } else paintLive();
      if (phone) {
        const typing = document.activeElement && roomBox.contains(document.activeElement) && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
        if (!typing) roomBox.replaceChildren(phoneHud(v), phoneOffice(ctx(), openBot, (d) => { st.dept = d.slug; st.room = "workspaces"; paintRooms(); paintStage(); }), phoneTeam());
      }
      paintEditor(v, phone);
      return;
    }
    roomBox.replaceChildren();
    paintEditor(v, false);
    if (st.room === "audit") { roomBox.append(audit.render(v)); audit.ensure(REFRESH_MS); }
    else if (st.room === "org") {
      const had = document.activeElement && document.activeElement.classList.contains("org-find") ? document.activeElement.selectionEnd : -1;
      roomBox.append(roomOrg({ h, view: v, faceSvg, safeColor, openBot, collapsed: st.orgCollapsed, filter: st.orgFilter, onProposal: openProposal, onHireTeam: openTeams, outside: outsideBots(v), openOutside: (a) => void openOutside(a),
        onFilter: (t) => { st.orgFilter = t; paintStage(); },
        onToggle: (id) => { if (st.orgCollapsed.has(id)) st.orgCollapsed.delete(id); else st.orgCollapsed.add(id); paintStage(); } }));
      if (had >= 0) { const f = roomBox.querySelector(".org-find"); if (f) { f.focus(); try { f.setSelectionRange(had, had); } catch { /* search inputs */ } } }
    }
    else if (st.room === "people") { roomBox.append(roomPeople(v)); void loadPeople(); }
    else if (st.room === "today") roomBox.append(roomToday(v));
    else if (st.room === "goals") roomBox.append(roomGoals({ h, view: v, openSession: (sid) => app.openSession(sid), onEdit: editGoal, onRemove: removeGoal, goProjects: () => { st.room = "projects"; paintRooms(); paintStage(); } }));
    else if (st.room === "live") roomBox.append(roomLive(v));
    else if (st.room === "office") roomBox.append(roomOffice(v));
    else if (st.room === "meeting") roomBox.append(roomMeeting(v));
    else if (st.room === "lounge") roomBox.append(roomLounge(v));
    else if (st.room === "workspaces") roomBox.append(roomWorkspaces(v));
    else if (st.room === "team") { roomBox.append(roomTeam(v)); if (!st.team || Date.now() - st.teamAt > REFRESH_MS) void loadTeam(); }
    else if (st.room === "portfolio" && portfolioBridge()) { roomBox.append(roomPortfolio({ h, view: v, bridge: portfolioBridge(), state: st.pf, reload: () => void loadPortfolio(true) })); void loadPortfolio(false); }
    else if (st.room === "pipelines") { roomBox.append(roomPipelines(v)); if (st.skills && Date.now() - st.skillsAt > 60_000) void loadSkills(); }
  }

  /** The office editor: over the floor on a laptop, at the top of the phone office; gone in every other room or when not editing. */
  function paintEditor(v, phone) {
    const on = st.editing && st.room === "overview";
    // While editing, the island cards shrink to their names: the editor panel takes a third of the floor and the islands stay in view.
    cardsLayer.classList.toggle("compact", on && !phone);
    els.section.classList.toggle("editing-office", on && !narrow());
    if (!on) { editor.el.remove(); stage.classList.remove("editing"); return; }
    const typing = document.activeElement && editor.el.contains(document.activeElement) && document.activeElement.classList.contains("oe-name");
    if (typing && editor.el.isConnected) return; // never repaint under a name being typed
    editor.paint(v);
    stage.classList.add("editing");
    if (phone) roomBox.prepend(editor.el); else if (editor.el.parentNode !== stage) stage.append(editor.el);
  }

  // ---- Studio 7 rooms: People and Today; the phone office's header and team row ----
  function phoneHud(v) {
    const row = h("div", "sp-phone-hud");
    const tile = (n, label, cls, onClick) => { const b = h(onClick ? "button" : "div", `sp-tile ${cls || ""}`); if (onClick) { b.type = "button"; b.addEventListener("click", onClick); } b.append(h("b", "", String(n)), h("span", "", label)); return b; };
    row.append(tile(`${v.bots.filter((b) => b.status !== "idle").length}/${v.bots.length}`, "active"), tile(v.tasks.filter((t) => t.status === "in_progress").length, "running"), tile(v.today.completed, "done today"), tile(v.needsYou.length, "waiting on you", v.needsYou.length ? "warn" : "", openNeeds));
    return row;
  }
  function phoneTeam() {
    const box = h("section", "sp-phone-team");
    const head = h("div", "sp-row-head"); head.append(h("h3", "sp-h", "Your team"));
    const add = h("button", "sp-btn ghost", "Add a teammate"); add.type = "button"; add.addEventListener("click", openAddPerson); head.append(add);
    box.append(head);
    const team = st.people.filter((p) => p.teammate);
    if (!team.length) { box.append(h("p", "sp-hint", "Add the people you work with. Hand them a task or a whole thread from here; MIND tells them.")); return box; }
    const row = h("div", "sp-people-row");
    for (const p of team) { const b = h("button", "sp-person-chip"); b.type = "button"; b.setAttribute("aria-label", [p.label, presenceText(p.presence, ago)].filter(Boolean).join(", ")); b.append(avatarFor(h, { ...p, kind: "person" }, 32), h("span", "", p.label.split(" ")[0])); b.addEventListener("click", () => openPerson(p)); row.append(b); }
    box.append(row);
    return box;
  }
  function roomPeople(v) {
    const wrap = h("div", "sp-room");
    const head = h("div", "sp-room-head");
    const tb = h("div", ""); tb.append(h("h2", "sp-room-title", "People"), h("p", "sp-room-sub", "Your team and your bots, in one office. Hand anyone a task: bots start on it now; teammates get the thread shared with them and MIND notifies them."));
    const add = h("button", "sp-btn primary", "Add a teammate"); add.type = "button"; add.addEventListener("click", openAddPerson);
    head.append(tb, add);
    wrap.append(head);
    const team = st.people.filter((p) => p.teammate), others = st.people.filter((p) => !p.teammate);
    wrap.append(h("h3", "sp-h", `Teammates · ${team.length}`));
    const grid = h("div", "sp-grid");
    if (!team.length) { const e = h("div", "sp-empty"); e.append(h("strong", "", "No teammates yet."), h("p", "", "Add someone by their MIND username. Then @mention them in a task, or open their card to hand them work.")); const b = h("button", "sp-btn primary", "Add your first teammate"); b.type = "button"; b.addEventListener("click", openAddPerson); e.append(b); grid.append(e); }
    for (const p of team) grid.append(personCard(p, v));
    wrap.append(grid);
    if (others.length) {
      wrap.append(h("h3", "sp-h", `Sharing threads with you · ${others.length}`));
      const g2 = h("div", "sp-grid"); for (const p of others) g2.append(personCard(p, v)); wrap.append(g2);
    }
    wrap.append(h("h3", "sp-h", `Bots · ${v.bots.length}`));
    const g3 = h("div", "sp-grid");
    for (const b of v.bots) {
      const c = h("button", `sp-card ${b.status}`); c.type = "button"; c.style.setProperty("--bot", safeColor(b.color));
      const t = h("div", "sp-card-id"); t.append(h("strong", "", b.name), h("span", "", b.task ? b.task.title : (b.purpose || STATUS[b.status])));
      c.append(avatarFor(h, b, 44), t, h("span", `sp-status ${b.status}`, STATUS[b.status]));
      c.addEventListener("click", () => openBot(b));
      g3.append(c);
    }
    wrap.append(g3);
    return wrap;
  }
  function personCard(p, v) {
    const c = h("button", "sp-card person"); c.type = "button";
    const t = h("div", "sp-card-id");
    t.append(h("strong", "", p.label), h("span", "", [presenceText(p.presence, ago), p.role, p.department, p.teammate ? (p.lastAt ? `last handoff ${ago(p.lastAt)}` : "") : `${p.sharedWithMe} shared with you`].filter(Boolean).join(" · ") || `@${p.username}`));
    c.append(avatarFor(h, { ...p, kind: "person" }, 44), t, h("span", "sp-handle", `@${p.username}`));
    c.addEventListener("click", () => openPerson(p));
    return c;
  }
  // ---- Goals and the Deliverables shelf (web/studio-goals.js): edits go through the sheet, so a refresh never eats what is being typed ----
  function editGoal(g) {
    sheet.open(g ? "Edit goal" : "New goal", [goalForm(h, g, async (f) => {
      await json("/studio/goals", { method: "POST", body: JSON.stringify({ ...(g ? { id: g.id } : {}), ...f }) });
      sheet.close(); void load();
    })], { kind: "goal" });
  }
  async function removeGoal(g) {
    if (!confirm(`Remove the goal "${g.title}"? Its projects stay; they are just no longer linked to it.`)) return;
    try { await json(`/studio/goals/${encodeURIComponent(g.id)}`, { method: "DELETE" }); void load(); }
    catch (e) { note.textContent = `Could not remove the goal: ${(e && e.message) || e}`; note.hidden = false; }
  }
  // ---- the Today room's Done / Trash: stored with the task (or the conversation), so it holds on every device; Trash offers Undo ----
  const closeTask = (t, action) => json(`/board/tasks/${encodeURIComponent(t.sessionId)}/${encodeURIComponent(t.taskId || t.id)}/${action}`, { method: "POST", body: "{}" }).then(() => { void load(); });
  const hideTalk = (id, hide) => json(`/exchanges/${encodeURIComponent(id)}/${hide ? "hide" : "unhide"}`, { method: "POST", body: "{}" }).then(() => { void load(); });
  const undoBar = h("div", "sp-undo"); undoBar.hidden = true; undoBar.setAttribute("role", "status"); undoBar.setAttribute("aria-live", "polite");
  els.section.append(undoBar);
  let undoTimer = 0;
  function offerUndo(text, restore) {
    clearTimeout(undoTimer);
    const btn = h("button", "sp-undo-btn", "Undo"); btn.type = "button";
    btn.addEventListener("click", async () => {
      clearTimeout(undoTimer); btn.disabled = true;
      try { await restore(); undoBar.hidden = true; } catch (e) { undoBar.firstChild.textContent = `Could not undo: ${(e && e.message) || e}`; }
    });
    undoBar.replaceChildren(h("span", "", text), btn); undoBar.hidden = false;
    btn.focus({ preventScroll: true });
    undoTimer = setTimeout(() => { undoBar.hidden = true; }, 7000);
  }
  const doneTask = (t) => closeTask(t, "done");
  const trashTask = (t) => closeTask(t, "trash").then(() => offerUndo(`Trashed “${t.title || t.text}”`, () => closeTask(t, "restore")));
  const trashTalk = (r) => hideTalk(r.meeting, true).then(() => offerUndo("Conversation trashed", () => hideTalk(r.meeting, false)));
  const review = (t, verdict) => json(`/board/tasks/${encodeURIComponent(t.sessionId)}/${encodeURIComponent(t.id)}/${verdict}`, { method: "POST", body: "{}" }).then(() => { void load(); });
  function openSendBack(t) {
    sheet.open(`Send back to ${t.botName}`, [sendBackForm(h, t, async (text) => {
      await review(t, "send-back");
      await app.reply(t.sessionId, sendBackText(t, text));
      sheet.close();
    })], { kind: "send-back" });
  }
  function roomToday(v) {
    const wrap = h("div", "sp-room");
    const head = h("div", "sp-room-head");
    const tb = h("div", ""); tb.append(h("h2", "sp-room-title", "Today"), h("p", "sp-room-sub", "What your office did in the last 24 hours: tasks picked up, finished and waiting, and what the bots told each other."));
    head.append(tb);
    const sum = h("div", "sp-today-sum");
    const k = (n, l) => { const x = h("div", "sp-tile"); x.append(h("b", "", String(n)), h("span", "", l)); return x; };
    sum.append(k(v.today.completed, "finished"), k(v.today.moved, "threads moved"), k(v.needsYou.length, "waiting on you"), k(v.meetings.length, "conversations"));
    head.append(sum);
    wrap.append(head);
    wrap.append(deliverablesShelf({ h, ago, view: v, openSession: (sid) => app.openSession(sid), approve: (t) => review(t, "approve"), sendBack: openSendBack, done: doneTask, trash: trashTask }));
    const rows = timeline(v);
    if (!rows.length) { wrap.append(h("p", "sp-hint", "Nothing moved in the last day. Give the team a task and it shows up here as it happens.")); return wrap; }
    const list = h("ol", "sp-timeline");
    let part = "";
    for (const r of rows) {
      const pd = partOfDay(r.at);
      if (pd !== part) { part = pd; list.append(h("li", "sp-tl-part", pd)); }
      const li = h("li", `sp-tl ${r.kind}`);
      const bot = v.bots.find((b) => b.id === r.whoId);
      const b = h("button", "sp-tl-btn"); b.type = "button";
      b.append(avatarFor(h, bot || { name: r.who, color: r.color }, 30));
      const text = h("div", "sp-tl-text");
      const line = h("p", ""); line.append(h("strong", "", r.who), document.createTextNode(` ${r.verb} `), h("span", "sp-tl-what", r.text));
      text.append(line, h("span", "sp-tl-when", `${new Date(r.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${r.project ? ` · ${r.project}` : ""}`));
      b.append(text);
      b.addEventListener("click", () => { if (r.sessionId) { const t = v.tasks.find((x) => x.sessionId === r.sessionId && x.title === r.text); if (t) openTask(t); else app.openSession(r.sessionId); } else if (r.meeting) { st.room = "meeting"; st.meeting = r.meeting; paintRooms(); paintStage(); } });
      li.append(b);
      // Done (a task still open) and Trash (anything): on hover or focus with a mouse, always on a touch screen.
      const acts = h("div", "sp-tl-acts");
      const what = r.meeting ? "this conversation" : r.text;
      if (r.taskId && !r.closed && r.kind !== "cancelled") { const dn = closeBtn("done", what); dn.addEventListener("click", () => { dn.disabled = true; doneTask(r).catch((e) => { dn.disabled = false; note.textContent = `Could not mark it done: ${(e && e.message) || e}`; note.hidden = false; }); }); acts.append(dn); }
      if (r.taskId || r.meeting) { const tr = closeBtn("trash", what); tr.addEventListener("click", () => { tr.disabled = true; (r.meeting ? trashTalk(r) : trashTask(r)).catch((e) => { tr.disabled = false; note.textContent = `Could not trash it: ${(e && e.message) || e}`; note.hidden = false; }); }); acts.append(tr); }
      if (acts.childElementCount) li.append(acts);
      list.append(li);
    }
    wrap.append(list);
    return wrap;
  }

  // ---- the Live room: helpers and loops at work right now (GET /studio/live, agents/hub.ts) ----
  function roomLive(v) {
    const live = v.live || { helpers: [], loops: [], running: 0 };
    const sum = liveSummary(live);
    const wrap = h("div", "lv-wrap");
    const head = h("div", "lv-head");
    const titleBox = h("div", "lv-titlebox");
    titleBox.append(h("h2", "lv-title", "Live"), h("p", "lv-sub", "Your Daebot's helpers and loops, as they work. Every helper starts from your MIND; builders work in their own branch so nothing collides."));
    const tiles = h("div", "lv-tiles");
    const tile = (n, label, cls) => { const t = h("div", `lv-tile ${cls || ""}`); t.append(h("b", "", String(n)), h("span", "", label)); return t; };
    tiles.append(tile(sum.working, "helpers working", sum.working ? "on" : ""), tile(sum.loops, "loops running", sum.loops ? "on" : ""), tile(sum.branches, "branches to review", sum.branches ? "warn" : ""), tile(sum.done, "finished this hour", ""));
    head.append(titleBox, tiles);
    wrap.append(head);
    if (!live.helpers.length && !live.loops.length) {
      const empty = h("div", "lv-empty");
      empty.append(h("strong", "", "Nobody is out on a job right now."), h("p", "", "Ask Dae to split a big job across helpers, or type /loop with a goal: it studies MIND, builds, checks, grades itself and keeps going until the work clears 9/10."));
      const row = h("div", "lv-empty-row");
      for (const [label, text] of LIVE_EXAMPLES) {
        const b = h("button", "lv-try", label); b.type = "button"; b.title = text;
        b.addEventListener("click", async () => { b.disabled = true; try { await app.sendTo("main", text); } catch { /* the chat shows the error */ } finally { b.disabled = false; } });
        row.append(b);
      }
      empty.append(row);
      wrap.append(empty);
      return wrap;
    }
    if (live.loops.length) {
      wrap.append(h("h3", "lv-h", "Loops"));
      const grid = h("div", "lv-loops");
      for (const l of live.loops) grid.append(loopCard(l));
      wrap.append(grid);
    }
    if (live.helpers.length) {
      wrap.append(h("h3", "lv-h", "Helpers"));
      const grid = h("ul", "lv-helpers");
      for (const x of live.helpers) grid.append(helperCard(x));
      wrap.append(grid);
    }
    return wrap;
  }
  function loopCard(l) {
    const card = h("button", `lv-loop ${l.endedAt ? l.phase : "running"}`); card.type = "button";
    card.setAttribute("aria-label", `Loop: ${l.goal}. ${PHASE_LABEL[l.phase] || l.phase}. Open the chat.`);
    card.addEventListener("click", () => app.openSession(l.session));
    const top = h("div", "lv-loop-top");
    top.append(h("span", `lv-phase ${l.phase}`, PHASE_LABEL[l.phase] || l.phase), h("span", "lv-time", l.endedAt ? ago(l.endedAt) : elapsedText(Date.now() - l.startedAt)));
    const last = l.scores.length ? l.scores[l.scores.length - 1] : null;
    const score = h("div", "lv-score");
    score.append(h("b", "", last === null ? "–" : last.toFixed(1)), h("span", "", `/ 10 · bar ${l.bar}`));
    const rail = h("div", "lv-rail"); rail.setAttribute("aria-label", `Cycle ${l.cycle} of ${l.maxCycles}`);
    for (const m of loopRail(l)) {
      const seg = h("i", `lv-seg ${m.kind}`);
      if (m.score !== undefined) { seg.style.setProperty("--fill", `${Math.max(4, Math.min(100, m.score * 10))}%`); seg.title = `${m.score}/10`; }
      rail.append(seg);
    }
    const meta = h("div", "lv-meta");
    meta.append(h("span", "", `Cycle ${Math.max(l.cycle, l.scores.length)} of ${l.maxCycles}`));
    if (l.weakest) meta.append(h("span", "", `weakest: ${l.weakest}`));
    if (l.branch) meta.append(h("span", "lv-branch", l.branch));
    card.append(top, h("div", "lv-goal", l.goal), score, rail, meta);
    return card;
  }
  function helperCard(x) {
    const li = h("li", `lv-helper ${x.status}`);
    const btn = h("button", "lv-helper-btn"); btn.type = "button";
    btn.setAttribute("aria-label", `${x.title}, ${x.status}. Open the chat that started it.`);
    btn.addEventListener("click", () => app.openSession(x.session));
    const top = h("div", "lv-helper-top");
    const dot = h("i", `lv-dot ${x.status}`); dot.setAttribute("aria-hidden", "true");
    top.append(dot, h("span", `lv-kind ${x.kind}`, KIND_LABEL[x.kind] || x.kind), h("span", "lv-time", x.endedAt ? elapsedText(x.endedAt - x.startedAt) : elapsedText(Date.now() - x.startedAt)));
    const now = x.status === "running" ? (x.tool ? `Using ${x.tool}` : "Thinking…") : x.status === "done" ? "Finished" : (x.note || "Did not finish");
    btn.append(top, h("div", "lv-helper-title", x.title), h("div", "lv-helper-now", now));
    const foot = h("div", "lv-meta");
    foot.append(h("span", "", `${x.calls} tool call${x.calls === 1 ? "" : "s"}`));
    if (x.loop) foot.append(h("span", "", `loop cycle ${x.cycle || 1}`));
    if (x.branch) foot.append(h("span", "lv-branch", `${x.branch}${x.files ? ` · ${x.files} file${x.files === 1 ? "" : "s"}` : ""}`));
    btn.append(foot);
    li.append(btn);
    return li;
  }
  async function loadLive() {
    if (st.liveLoading || !st.view) return;
    st.liveLoading = true;
    try {
      const live = await json("/studio/live");
      const act = (live && live.activity) || {};
      const changed = JSON.stringify(st.view.bots.map((b) => b.activity || null)) !== JSON.stringify(st.view.bots.map((b) => act[b.id] || null));
      st.view = { ...st.view, live, bots: st.view.bots.map((b) => { const { activity: _drop, ...rest } = b; return act[b.id] ? { ...rest, activity: act[b.id] } : rest; }) };
      if (changed && st.room === "overview") { if (narrow()) paintStage(); else paintLive(); }
      paintLiveBits();
      if (st.room === "live") paintStage();
    } catch { /* the next tick tries again */ } finally { st.liveLoading = false; }
  }
  function paintLiveBits() {
    const n = liveSummary(st.view && st.view.live);
    const busy = n.working + n.loops;
    chipLive.hidden = !busy;
    chipLive.textContent = busy ? `● LIVE · ${n.working} helper${n.working === 1 ? "" : "s"}${n.loops ? ` · ${n.loops} loop${n.loops === 1 ? "" : "s"}` : ""}` : "";
    paintRooms(); paintHud();
  }
  function liveTick() {
    if (!st.open || document.visibilityState === "hidden") return;
    const n = liveSummary(st.view && st.view.live);
    if (st.room === "live" || n.working + n.loops > 0 || (st.view && st.view.bots.some((b) => b.status === "working" || b.activity))) void loadLive();
  }

  function paintHud() {
    const v = st.view;
    if (!v) return;
    kActive.textContent = `${v.bots.filter((b) => b.status !== "idle").length}/${v.bots.length}`;
    kRunning.textContent = String(v.tasks.filter((t) => t.status === "in_progress").length);
    const ls = liveSummary(v.live);
    kHelpers.textContent = String(ls.working + ls.loops);
    kHelpers.parentElement.classList.toggle("live", ls.working + ls.loops > 0);
    kDone.textContent = String(v.today.completed);
    kWaiting.textContent = String(v.needsYou.length);
    kWaiting.parentElement.classList.toggle("warn", v.needsYou.length > 0);
  }

  // The new-task box: a department (or the whole office), then who gets it (the main Daebot or that island's bots).
  function fillDepts() {
    const v = st.view;
    if (!v) return;
    const prev = taskDept.value;
    taskDept.replaceChildren();
    const all = h("option", "", "Whole office"); all.value = ""; taskDept.append(all);
    for (const d of v.departments) { const o = h("option", "", d.name); o.value = d.slug; taskDept.append(o); }
    taskDept.value = [...taskDept.options].some((o) => o.value === prev) ? prev : "";
    fillRecipients();
  }
  function fillRecipients() {
    const v = st.view;
    if (!v) return;
    const prev = taskTo.value || st.sendTo;
    taskTo.replaceChildren();
    const d = v.departments.find((x) => x.slug === taskDept.value);
    const ids = d ? d.bots : ["main", ...v.departments.filter((x) => x.slug !== "manager-office").map((x) => x.lead).filter(Boolean)];
    for (const id of ids) {
      const b = v.bots.find((x) => x.id === id);
      if (!b) continue;
      const o = h("option", "", id === "main" ? `${b.name} (main)` : b.name); o.value = b.id; taskTo.append(o);
    }
    if (!taskTo.options.length) { const o = h("option", "", `${v.name} (main)`); o.value = "main"; taskTo.append(o); }
    // Teammates: the task starts with Dae and the thread is shared with them.
    const team = st.people.filter((p) => p.teammate);
    if (team.length) { const g = h("optgroup", ""); g.label = "Teammates"; for (const p of team) { const o = h("option", "", p.label); o.value = `person:${p.username}`; g.append(o); } taskTo.append(g); }
    taskTo.value = [...taskTo.options].some((o) => o.value === prev) ? prev : taskTo.options[0].value;
  }

  // ---- the right column ----
  function cardOf(t, v) {
    const li = h("li", `oc-tcard ${t.status}`);
    const btn = h("button", "oc-tcard-btn"); btn.type = "button"; btn.setAttribute("aria-label", `${t.title}, ${t.botName}, open the session`);
    const p = taskPill(t);
    const top = h("div", "oc-tcard-top");
    top.append(h("span", `oc-tpill ${p.cls}`, p.text), h("span", "oc-tcard-title", t.title), h("span", "oc-tcard-time", ago(t.updatedAt)));
    const dept = (v.departments.find((d) => d.slug === t.department) || {}).name || t.department;
    const meta = h("div", "oc-tcard-meta", `${dept} · ${t.botName}${t.project ? ` · ${t.project}` : ""}`);
    btn.append(top, meta);
    if (t.status === "stopped" && t.question) btn.append(h("div", "oc-tcard-q", t.question));
    if (t.status === "in_progress" && t.progress > 0) { const bar = h("div", "sp-progress thin"); const f = h("i", ""); f.style.width = `${t.progress}%`; bar.append(f); btn.append(bar); }
    btn.addEventListener("click", () => openTask(t));
    dragTask(btn, t);
    li.append(btn);
    return li;
  }
  function schedCard(r, v) {
    const li = h("li", "oc-tcard scheduled");
    const btn = h("button", "oc-tcard-btn"); btn.type = "button";
    const top = h("div", "oc-tcard-top");
    top.append(h("span", "oc-tpill sched", "⏱"), h("span", "oc-tcard-title", r.name), h("span", "oc-tcard-time", dueText(r.nextDueAt)));
    const dept = (v.departments.find((d) => d.slug === r.department) || {}).name || r.department;
    btn.append(top, h("div", "oc-tcard-meta", `${dept} · ${r.botName} · ${new Date(r.nextDueAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}`));
    btn.addEventListener("click", () => app.pickBot(r.bot));
    li.append(btn);
    return li;
  }
  function paintTasks() {
    const v = st.view;
    list.replaceChildren();
    if (!v) return;
    paintFilters();
    if (st.filter === "scheduled") {
      if (!v.scheduled.length) { list.append(h("li", "oc-empty", "Nothing scheduled. Ask Dae to run something every morning and it shows here.")); return; }
      for (const r of v.scheduled) list.append(schedCard(r, v));
      return;
    }
    const rows = filterTasks(v.tasks, st.filter === "waiting" ? "waiting" : st.filter);
    if (!rows.length) { list.append(h("li", "oc-empty", st.filter === "all" ? "No tasks yet. Type one above and your team picks it up." : "Nothing under this filter.")); return; }
    for (const t of rows) list.append(cardOf(t, v));
  }
  async function loadLog(force) {
    const v = st.view;
    if (!v) return;
    const top5 = v.meetings.slice(0, 5);
    const newest = top5.reduce((m, x) => Math.max(m, x.updatedAt), 0);
    if (!force && newest <= st.logAt) { paintLog(); return; }
    try {
      const exs = await Promise.all(top5.map((m) => json(`/exchanges/${encodeURIComponent(m.id)}`).then((r) => r.exchange).catch(() => null)));
      st.log = mergeLog(exs.filter(Boolean)); st.logAt = newest;
    } catch { /* keep the last log */ }
    paintLog();
  }
  function paintLog() {
    logList.replaceChildren();
    if (!st.log.length) { logList.append(h("li", "oc-empty", "No bot talk yet. When your bots message each other, who said what to whom shows here and a dot walks the line between their islands.")); return; }
    for (const m of st.log) {
      const li = h("li", `oc-tcard log ${m.kind}`);
      const head = h("div", "oc-tcard-top"); const w = h("strong", "oc-log-from", m.from); w.style.color = safeColor(m.fromColor);
      head.append(w, h("span", "oc-tcard-title dim", `→ ${m.to}`), h("span", "oc-tcard-time", ago(m.at)));
      li.append(head, h("p", "oc-log-text", m.text.length > 400 ? m.text.slice(0, 399) + "…" : m.text));
      logList.append(li);
    }
  }

  function tickClock() { clock.textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }).toLowerCase(); }
  function paintTop() {
    const v = st.view;
    if (!v) return;
    who.textContent = osKind(st.people);
    title.title = "Daebot Studio: your bots and your team at work";
    ver.textContent = `v${(v.layout && v.layout.v) || 1}`;
    ver.title = v.layout ? `Layout schema ${v.layout.v} · renderer ${v.layout.renderer} · built by ${v.layout.builtBy}` : "";
    chipModel.textContent = v.chip.model.split("/").pop();
    chipModel.title = `New turns run on ${v.chip.model}${v.chip.mode && v.chip.mode !== "off" ? ` · router ${v.chip.mode}` : ""}`;
    chipHost.textContent = /^(localhost|127\.|\[::1\])/.test(location.hostname) ? "this computer" : "Daebot cloud";
    chipNeeds.hidden = !v.needsYou.length;
    chipNeeds.textContent = v.needsYou.length ? `${v.needsYou.length} waiting on you` : "";
    connIcons.replaceChildren();
    const mind = h("span", "oc-app mind"); const mi = h("img", ""); mi.src = "/brand/mind-flame.png"; mi.alt = ""; mi.width = 16; mi.height = 16; mind.append(mi); mind.title = "MIND: the Brain"; connIcons.append(mind);
    for (const a of (st.apps || []).slice(0, 9)) {
      const s = h("span", "oc-app"); s.title = a.name;
      const img = markFor(a.key, () => { s.textContent = (a.name || "?").slice(0, 1).toUpperCase(); });
      if (img) { img.width = 16; img.height = 16; s.append(img); } else s.textContent = (a.name || "?").slice(0, 1).toUpperCase();
      connIcons.append(s);
    }
    tickClock();
  }

  async function load() {
    if (st.loading) { st.again = true; return; }
    st.loading = true;
    st.again = false;
    try {
      const v = await json("/studio");
      st.prev = st.view; st.view = v;
      st.error = "";
      if (!st.building) { note.textContent = ""; note.hidden = true; }
      st.loadedAt = Date.now();
      paintTop(); paintRooms(); paintHud(); paintLiveBits(); fillDepts(); paintStage(); paintTasks(); paintNeeds(); notifyNeeds();
      if (projects && st.room === "projects") projects.repaint();
      void loadPeople(false);
      void loadCaps();
      void loadBrainHubs(false);
      if (st.right === "log") void loadLog(false);
      void loadApps();
    } catch (e) {
      st.error = (e && e.message) || "Could not load the studio.";
      note.textContent = `Could not load the studio: ${st.error}`; note.hidden = false;
    } finally { st.loading = false; if (st.again && st.open) void load(); }
  }

  /** Spend caps by bot slug (GET /spend-caps, MIND's own numbers), re-read at most once a minute. No MIND billing: no bars. */
  async function loadCaps() {
    if (Date.now() - st.capsAt < 60000 && st.capsAt) return;
    st.capsAt = Date.now();
    try { const r = await json("/spend-caps"); st.caps = r && r.source === "mind" && r.caps ? r.caps : null; } catch { st.caps = null; }
    st.capsAt = Date.now();
    if (st.room === "overview" || st.room === "orbit") paintStage();
  }

  // ---- the live feed: a frame names what changed; the page reloads only that. A dropped feed reconnects with backoff; tick() is the slow fallback. ----
  function openFeed() {
    if (st.feed || !app.stream || !st.open) return;
    const ctl = new AbortController();
    st.feed = ctl;
    app.stream("/studio/events", (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "hello") { st.live = true; st.feedFails = 0; paintFeed(); return; }
      if (msg.type !== "studio") return;
      const why = Array.isArray(msg.reasons) ? msg.reasons : [];
      if (why.includes("people")) void loadPeople(true);
      if (why.includes("presence")) void loadPresence(true);
      if (why.includes("activity")) void loadLive();
      if (why.some((r) => r !== "people" && r !== "presence" && r !== "activity")) void load();
    }, ctl.signal).catch(() => { /* reconnect below */ }).finally(() => {
      if (st.feed !== ctl) return;
      st.feed = null; st.live = false; paintFeed();
      if (st.open && !ctl.signal.aborted) { clearTimeout(st.feedRetry); st.feedRetry = setTimeout(openFeed, Math.min(30000, 1000 * 2 ** Math.min(st.feedFails++, 5))); }
    });
  }
  function closeFeed() { clearTimeout(st.feedRetry); if (st.feed) { const f = st.feed; st.feed = null; f.abort(); } st.live = false; paintFeed(); }
  async function loadPresence(force) {
    const names = st.people.map((p) => p.username).filter(Boolean);
    if (!names.length) return;
    if (!force && Date.now() - st.presenceAt < PRESENCE_MS - 500) return;
    st.presenceAt = Date.now();
    try { const r = await json(`/studio/presence?u=${encodeURIComponent(names.join(","))}`); st.presence = (r && r.presence) || {}; } catch { return; }
    mergeNow();
  }
  // The fallback: the feed carries changes as they happen; this catches a dropped feed and changes made outside Daebot (a MIND board edit).
  function tick() {
    if (!st.open || document.visibilityState === "hidden") return;
    if (!st.live || Date.now() - st.loadedAt >= FALLBACK_MS - 500) void load();
    void loadPresence(false);
    if (!st.feed) openFeed();
  }
  function show(on) {
    st.open = !!on;
    els.section.hidden = !st.open;
    document.body.classList.toggle("studio-on", st.open); lightFor(els.section.classList.contains("orb-on"));
    if (st.open) requestAnimationFrame(() => { keepRoomInView(false); edgeRooms(); }); // laid out now: bring the current room's tab into view
    clearInterval(st.timer); st.timer = 0; clearInterval(st.clockTimer); st.clockTimer = 0; clearInterval(st.liveTimer); st.liveTimer = 0;
    if (!st.open && projects) projects.show(false);
    if (!st.open && mymind) mymind.show(false);
    if (!st.open) { sheet.close(); closeFeed(); brainX.close(); } // leaving the Studio from the sidebar closes the Brain too
    if (st.open) { void load(); void loadPeople(true); openFeed(); st.timer = setInterval(tick, FALLBACK_MS); st.clockTimer = setInterval(tickClock, 1000); st.liveTimer = setInterval(liveTick, LIVE_MS); requestAnimationFrame(fit); }
  }
  document.addEventListener("visibilitychange", () => { if (st.open && document.visibilityState === "visible") void load(); });
  // Crossing the phone width swaps the floor for the phone office (and back).
  let wasNarrow = narrow();
  window.addEventListener("resize", () => { const n = narrow(); if (n !== wasNarrow) { wasNarrow = n; st.sig = ""; if (st.open) paintStage(); } });

  return { show, refresh: load, isOpen: () => st.open, view: () => st.view, room: (r) => { if (ROOMS.some((x) => x[0] === r)) { st.room = r; paintRooms(); paintStage(); } } };
}
