// Daebot Studio 7: the people in the office and everything you can do from it without leaving it.
//  - People: your teammates (MIND accounts you added, GET/POST/DELETE /studio/people) and the people who share threads with you
//    (GET /shared-threads). Giving a teammate work starts a thread and shares it with them as an editor (/sessions/:id/members); MIND
//    sends them the notification. Nothing here invents presence: a person shows what we really know (role, team, last handoff).
//  - Sheets: one panel (a side sheet on a laptop, a bottom sheet on a phone) for a bot, a person or a task.
//  - The needs strip: what waits on you, answered in place (a reply into the session, or allow/deny on a permission card).
//  - The command bar (Cmd/Ctrl-K): rooms, bots, people, tasks and actions in one search.
//  - Today: what each bot and person did in the last day, newest first.
//  - The phone office: the islands as swipeable cards with the bots' faces, instead of the isometric floor.
// DOM only (createElement, textContent): no innerHTML anywhere. Pure helpers are exported for tests.
import { reportsToPicker } from "./studio-org.js";
import { facePicker } from "./studio-editor.js";
import { mascotFor } from "./mbadge.js";
import { hireCard } from "./studio-hire.js";
import { proofChips } from "./board.js";
import { isleFolded, setIsleFolded } from "./studio-alert-fold.js";

export const PERSON_COLORS = ["#ff8a65", "#4fc3f7", "#aed581", "#ba68c8", "#ffd54f", "#4db6ac", "#f06292", "#9fa8da"];
export const STATUS_TEXT = { idle: "Idle", working: "Working", blocked: "Needs you" };
const LIGHTS = { not_started: "red", in_progress: "yellow", ready_to_test: "green", stopped: "red", cancelled: "grey" };
/** A phone department card shows at most this many desks. */
export const PHONE_DESKS = 3;
export const STATUS_WORD = { not_started: "To do", in_progress: "In progress", ready_to_test: "Done", stopped: "Waiting on you", cancelled: "Cancelled" };

/** "Maya Ortiz" -> "MO", "sam" -> "S". */
export function initials(name) {
  const parts = String(name || "").trim().split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts.length === 1 ? parts[0].slice(0, 1) : parts[0].slice(0, 1) + parts[parts.length - 1].slice(0, 1)).toUpperCase();
}
/** A stable colour per username (the avatar ring when there is no photo). */
export function personColor(username) {
  let x = 0;
  for (const c of String(username || "")) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return PERSON_COLORS[x % PERSON_COLORS.length];
}
/** The "@word" being typed right before the caret, or null. */
export function mentionAt(text, caret) {
  const before = String(text || "").slice(0, caret ?? String(text || "").length);
  const m = /(^|\s)@([\w.-]{0,40})$/.exec(before);
  return m ? { start: before.length - m[2].length - 1, q: m[2] } : null;
}
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
/** Bots and people whose name, slug or username starts with (then contains) q. */
export function mentionMatches(q, bots, people, max = 6) {
  const n = norm(q);
  const all = [
    ...(bots || []).map((b) => ({ kind: "bot", id: b.id, label: b.name, handle: b.id === "main" ? "dae" : b.slug || b.name, sub: b.id === "main" ? "Your main Daebot" : b.purpose || "Bot", color: b.color, face: b.face })),
    ...(people || []).map((p) => ({ kind: "person", id: p.username, label: p.label, handle: p.username, sub: [p.role, p.department].filter(Boolean).join(" · ") || `@${p.username}`, avatar: p.avatar })),
  ];
  const score = (x) => { const a = norm(x.label), b = norm(x.handle); if (!n) return 1; if (a.startsWith(n) || b.startsWith(n)) return 3; if (a.includes(n) || b.includes(n)) return 2; return 0; };
  return all.map((x) => ({ x, s: score(x) })).filter((y) => y.s > 0).sort((a, b) => b.s - a.s || a.x.label.localeCompare(b.x.label)).slice(0, max).map((y) => y.x);
}
/** The bots and people named with @ in a message (by handle, by full name without spaces, or by first name). */
export function parseMentions(text, bots, people) {
  const words = [...String(text || "").matchAll(/(^|\s)@([\w.-]{1,40})/g)].map((m) => norm(m[2]));
  const out = { bots: [], people: [] };
  for (const w of words) {
    const b = (bots || []).find((x) => norm(x.id === "main" ? "dae" : x.slug) === w || norm(x.name) === w || norm(String(x.name).split(/\s+/)[0]) === w);
    if (b) { if (!out.bots.includes(b.id)) out.bots.push(b.id); continue; }
    const p = (people || []).find((x) => norm(x.username) === w || norm(x.label) === w || norm(String(x.label).split(/\s+/)[0]) === w);
    if (p && !out.people.includes(p.username)) out.people.push(p.username);
  }
  return out;
}
/** Teammates plus the people who share threads with you, one row per username. */
export function mergePeople(teammates, threads) {
  const by = new Map();
  for (const p of teammates || []) if (p && p.username) by.set(p.username.toLowerCase(), { ...p, teammate: true, sharedWithMe: 0 });
  for (const t of threads || []) {
    const o = t && t.owner;
    if (!o || !o.username) continue;
    const k = o.username.toLowerCase();
    const cur = by.get(k) || { username: o.username, label: o.label || o.username, teammate: false, sharedWithMe: 0 };
    cur.sharedWithMe++;
    by.set(k, cur);
  }
  return [...by.values()].sort((a, b) => Number(b.teammate) - Number(a.teammate) || (b.lastAt || 0) - (a.lastAt || 0) || a.label.localeCompare(b.label));
}
/** The command bar's results for a query: rooms, actions, bots, people and tasks. */
export function paletteItems(view, people, rooms, q) {
  const n = norm(q);
  const hit = (s) => !n || norm(s).includes(n);
  const out = [];
  for (const [key, label] of rooms || []) if (hit(label) || hit(`room ${label}`)) out.push({ kind: "room", id: key, label, sub: "Room" });
  for (const [id, label] of [["task", "New task for the team"], ["person", "Add a teammate"], ["lights", "Switch the office lights"], ["rebuild", "Rebuild the office"]]) if (hit(label)) out.push({ kind: "action", id, label, sub: "Action" });
  for (const b of (view && view.bots) || []) if (hit(b.name) || hit(b.purpose)) out.push({ kind: "bot", id: b.id, label: b.name, sub: `${STATUS_TEXT[b.status] || b.status}${b.task ? ` · ${b.task.title}` : ""}`, color: b.color, face: b.face });
  for (const p of people || []) if (hit(p.label) || hit(p.username) || hit(p.role)) out.push({ kind: "person", id: p.username, label: p.label, sub: [p.role, `@${p.username}`].filter(Boolean).join(" · ") });
  for (const t of (view && view.tasks) || []) if (n && (hit(t.title) || hit(t.project))) out.push({ kind: "task", id: `${t.sessionId}/${t.id}`, label: t.title, sub: `${STATUS_WORD[t.status] || t.status} · ${t.botName}`, sessionId: t.sessionId });
  const order = n ? { bot: 1, person: 2, room: 3, action: 4, task: 5 } : { bot: 0, person: 1, action: 2, room: 3, task: 5 };
  return out.sort((a, b) => order[a.kind] - order[b.kind]).slice(0, 40);
}
/** Today: what moved in the last day, newest first (task changes and bot talk), at most `max` rows. */
export function timeline(view, now = Date.now(), max = 60) {
  const day = 24 * 60 * 60 * 1000;
  const rows = [];
  const color = new Map(((view && view.bots) || []).map((b) => [b.id, b.color]));
  for (const t of (view && view.tasks) || []) {
    if (!t || now - t.updatedAt > day) continue;
    rows.push({ at: t.updatedAt, kind: t.closed ? "ready_to_test" : t.status, who: t.botName, whoId: t.bot, color: color.get(t.bot), text: t.title, verb: t.closed ? "finished" : t.status === "ready_to_test" ? "finished" : t.status === "in_progress" ? "is working on" : t.status === "stopped" ? "is waiting on you for" : t.status === "cancelled" ? "dropped" : "picked up", sessionId: t.sessionId, taskId: t.id, project: t.project, ...(t.closed ? { closed: true } : {}) });
  }
  for (const m of (view && view.meetings) || []) {
    if (!m || !m.last || now - m.last.at > day) continue;
    if (m.hiddenAt && m.last.at <= m.hiddenAt) continue; // trashed in the Today room (a newer message brings it back)
    const to = m.last.from === m.a ? m.bName : m.aName;
    rows.push({ at: m.last.at, kind: "talk", who: m.last.fromName, whoId: m.last.from, color: color.get(m.last.from), text: m.last.text, verb: `told ${to}`, meeting: m.id });
  }
  return rows.sort((a, b) => b.at - a.at).slice(0, max);
}
/** "Morning", "Afternoon" or "Evening" for the timeline's group headings. */
export function partOfDay(at) {
  const h = new Date(at).getHours();
  return h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening";
}
/** What a teammate's thread says first: who it is for and what to do, so Dae (and the person) read the same brief. */
export function briefFor(person, text, kind = "task") {
  const who = `${person.label} (@${person.username})`;
  return kind === "message" ? `Note for ${who}: ${text}` : `Task for ${who}. I'm sharing this thread with them. Help them get it done and keep the plan on the board: ${text}`;
}

/** One-tap answers: a reaction is a short reply sent into the task's own thread, so the bot reads it like anything you type. */
export const QUICK_REPLIES = {
  question: ["Yes, go ahead", "No, hold off", "Your call"],
  decision: ["Go with your pick", "Not yet, wait for me"],
  review: ["Looks good, ship it", "Close, but needs changes", "Not what I wanted"],
};

/** The brief a bot gets when a task card is dropped on its desk: what the task is, who had it, and where the work lives. */
export function dropBrief(task, bot) {
  const from = task.botName && task.bot !== bot.id ? ` ${task.botName} had it` : "";
  const state = STATUS_WORD[task.status] ? ` (${STATUS_WORD[task.status].toLowerCase()})` : "";
  const q = task.status === "stopped" && task.question ? ` It stopped on: "${task.question}".` : "";
  return `Take over this task: "${task.title}"${state}.${from ? `${from}.` : ""}${q} Plan it on the board and get it done.`;
}

/** The first message when you step into two bots' conversation: what they said last, then your words, addressed to one of them. */
export function joinBrief(m, to, text) {
  const other = to === m.a ? m.bName : m.aName;
  const last = m.last ? ` The last word was ${m.last.fromName}'s: "${String(m.last.text).slice(0, 280)}".` : "";
  return `I'm joining your conversation with ${other}.${last} ${text}`;
}

// ---------------------------------------------------------------------------------------------------------------------------- DOM
/** Presence words: "Online", "Away", "Last seen 3h ago", or "Not seen on Daebot yet". `ago` formats a past time. */
export const PRESENCE_WORD = { online: "Online", away: "Away", offline: "Offline" };
export function presenceText(pr, ago) {
  if (!pr) return "";
  if (pr.state === "online") return "Online";
  if (pr.state === "away") return "Away";
  return pr.lastSeen ? `Last seen ${ago(pr.lastSeen)}` : "Not seen on Daebot yet";
}
/** Sorts people for the team row: online, then away, then most recently seen, then by name. */
export function byPresence(a, b) {
  const rank = { online: 0, away: 1, offline: 2 };
  const ra = rank[a.presence?.state] ?? 3, rb = rank[b.presence?.state] ?? 3;
  if (ra !== rb) return ra - rb;
  const la = a.presence?.lastSeen || 0, lb = b.presence?.lastSeen || 0;
  if (la !== lb) return lb - la;
  return String(a.label).localeCompare(String(b.label));
}

export function avatarFor(h, who, size = 36) {
  const box = h("span", `sp-av${who.kind === "person" || who.username ? " person" : ""}`);
  box.style.setProperty("--av", `${size}px`);

  if (who.username || who.kind === "person") {
    const uname = who.username || who.id;
    box.style.setProperty("--pc", personColor(uname));
    if (who.avatar && /^https:\/\//.test(who.avatar)) { const img = h("img", ""); img.src = who.avatar; img.alt = ""; img.referrerPolicy = "no-referrer"; img.addEventListener("error", () => { img.replaceWith(document.createTextNode(initials(who.label))); }); box.append(img); }
    else box.textContent = initials(who.label);
  } else {
    box.classList.add("bot");
    box.append(mascotFor({ face: who.face, color: who.color }));
  }
  if (who.presence && who.presence.state) {
    // The presence dot sits on the avatar's corner (after the photo or initials are set); the words are in the card or sheet text.
    const dot = h("i", `sp-pres ${who.presence.state}`); dot.setAttribute("aria-hidden", "true");
    box.append(dot);
  }
  return box;
}

/** One sheet for the Studio: a side panel on a laptop, a bottom sheet on a phone. Escape or the scrim closes it; focus returns. */
export function createSheet(h, host) {
  const scrim = h("div", "sp-scrim"); scrim.hidden = true;
  const panel = h("section", "sp-sheet"); panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true"); panel.hidden = true; panel.tabIndex = -1;
  const grip = h("i", "sp-grip"); grip.setAttribute("aria-hidden", "true");
  const head = h("header", "sp-sheet-head");
  const title = h("h2", "sp-sheet-title", "");
  const close = h("button", "sp-x", "×"); close.type = "button"; close.setAttribute("aria-label", "Close");
  head.append(title, close);
  const body = h("div", "sp-sheet-body");
  panel.append(grip, head, body);
  host.append(scrim, panel);
  let back = null, onClose = null;
  const hide = () => { if (panel.hidden) return; panel.hidden = true; scrim.hidden = true; body.replaceChildren(); const f = onClose; onClose = null; if (f) f(); if (back && back.isConnected) back.focus(); };
  close.addEventListener("click", hide); scrim.addEventListener("click", hide);
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); hide(); } });
  // Phones: drag the grip down to put the sheet away.
  let y0 = null;
  grip.addEventListener("pointerdown", (e) => { y0 = e.clientY; grip.setPointerCapture(e.pointerId); });
  grip.addEventListener("pointermove", (e) => { if (y0 !== null) panel.style.transform = `translateY(${Math.max(0, e.clientY - y0)}px)`; });
  grip.addEventListener("pointerup", (e) => { const d = y0 === null ? 0 : e.clientY - y0; y0 = null; panel.style.transform = ""; if (d > 90) hide(); });
  return {
    open(t, nodes, opts = {}) {
      back = document.activeElement;
      title.textContent = t;
      body.replaceChildren(...nodes);
      panel.dataset.kind = opts.kind || "";
      onClose = opts.onClose || null;
      panel.hidden = false; scrim.hidden = false;
      requestAnimationFrame(() => { const f = body.querySelector("[autofocus], textarea, input, button"); (f || panel).focus({ preventScroll: true }); });
    },
    close: hide,
    isOpen: () => !panel.hidden,
    kind: () => panel.dataset.kind || "",
  };
}

/** A one-line "do it" form: an input and a button; `send` gets the text and returns a promise. */
export function quickForm(h, { placeholder, button, send, label, autofocus, extra }) {
  const f = h("form", "sp-quick");
  const input = h("input", "sp-input"); input.type = "text"; input.placeholder = placeholder; input.maxLength = 4000; input.setAttribute("aria-label", label || placeholder);
  if (autofocus) input.autofocus = true;
  const b = h("button", "sp-btn primary", button); b.type = "submit";
  const state = h("p", "sp-state", ""); state.setAttribute("role", "status");
  const row = h("div", "sp-quick-row"); row.append(input); if (extra) row.append(extra); row.append(b);
  f.append(row, state);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    b.disabled = true; state.textContent = "Sending…"; state.className = "sp-state";
    try { const msg = await send(text); input.value = ""; state.textContent = msg || "Sent."; state.className = "sp-state ok"; }
    catch (err) { state.textContent = (err && err.message) || "That did not go through."; state.className = "sp-state err"; }
    finally { b.disabled = false; }
  });
  return f;
}

/** A row of one-tap replies into a thread. After one is sent the row says so and the others step back. */
export function reactions(ctx, sessionId, who, options, label = "Quick replies") {
  const { h, app } = ctx;
  const row = h("div", "sp-react"); row.setAttribute("role", "group"); row.setAttribute("aria-label", label);
  const state = h("span", "sp-state", ""); state.setAttribute("role", "status");
  for (const text of options) {
    const b = h("button", "sp-react-chip", text); b.type = "button";
    b.addEventListener("click", async () => {
      for (const x of row.querySelectorAll("button")) x.disabled = true;
      b.classList.add("on"); state.textContent = "Sending…"; state.className = "sp-state";
      try { await app.reply(sessionId, text); state.textContent = `Sent to ${who}.`; state.className = "sp-state ok"; ctx.refresh(); }
      catch (e) { b.classList.remove("on"); state.textContent = (e && e.message) || "That did not go through."; state.className = "sp-state err"; for (const x of row.querySelectorAll("button")) x.disabled = false; }
    });
    row.append(b);
  }
  row.append(state);
  return row;
}

/** Step into two bots' conversation: pick which of them you are talking to, say your piece; it starts a thread with that bot. */
export function joinForm(ctx, m) {
  const { h, app } = ctx;
  const box = h("div", "sp-join");
  box.append(h("h3", "sp-h", "Join in"));
  const pick = h("select", "sp-select"); pick.setAttribute("aria-label", "Talk to");
  for (const [id, name] of [[m.a, m.aName], [m.b, m.bName]]) { const o = h("option", "", `To ${name}`); o.value = id; pick.append(o); }
  box.append(quickForm(h, { placeholder: "Add your view, a fact, or a new direction…", button: "Send", label: `Join ${m.aName} and ${m.bName}`, extra: pick, send: async (text) => {
    const to = pick.value;
    const name = to === m.a ? m.aName : m.bName;
    await app.startThread(to, joinBrief(m, to, text), `Joined ${m.aName} ↔ ${m.bName}`);
    ctx.refresh();
    return `${name} has your message in a new thread. It is on the board.`;
  } }));
  return box;
}

export function statusPill(h, status) { return h("span", `sp-status ${status}`, STATUS_TEXT[status] || status); }
export function taskRow(h, ago, t, onOpen) {
  const b = h("button", `sp-task ${t.status}`); b.type = "button";
  b.append(h("i", `st-dot ${LIGHTS[t.status] || "red"}`), h("span", "sp-task-title", t.title), h("span", "sp-task-when", ago(t.updatedAt)));
  b.addEventListener("click", onOpen);
  return b;
}

/** The bot sheet's content. ctx: { h, ago, view, people, app, share(sessionId, username), openTask(sessionId) }. */
export function botSheet(ctx, bot) {
  const { h, ago, view, app } = ctx;
  const out = [];
  const hero = h("div", "sp-hero");
  hero.style.setProperty("--bot", bot.color || "#ffd25a");
  const id = h("div", "sp-hero-id");
  const dept = (view.departments.find((d) => d.bots.includes(bot.id)) || {}).name || "General";
  id.append(h("strong", "sp-hero-name", bot.name), h("span", "sp-hero-sub", bot.id === "main" ? "Your main Daebot · Manager office" : dept));
  hero.append(avatarFor(h, bot, 64), id, statusPill(h, bot.status));
  out.push(hero);
  if (bot.purpose) out.push(h("p", "sp-purpose", bot.purpose));
  const facts = h("div", "sp-facts");
  const fact = (k, v) => { const x = h("div", "sp-fact"); x.append(h("b", "", v), h("span", "", k)); facts.append(x); };
  fact("sessions", String(bot.sessions || 0));
  fact("last seen", bot.lastSeen ? ago(bot.lastSeen) : "never");
  for (const c of (bot.counters || []).slice(0, 2)) fact(c.name, String(c.value));
  out.push(facts);
  if (ctx.openMind) {
    // Every bot has its own MIND (what it learned and filed); the main Daebot's is yours.
    const m = h("button", "sp-btn sp-mind-btn", bot.id === "main" ? "Open your MIND" : `Open ${bot.name}'s mind`); m.type = "button";
    m.addEventListener("click", () => ctx.openMind(bot.id));
    out.push(m);
  }
  if (ctx.liveBits) out.push(...ctx.liveBits(bot));
  const needs = view.needsYou.filter((n) => n.bot === bot.id);
  if (bot.task && !(bot.status === "blocked" && needs.some((n) => n.sessionId === bot.task.sessionId))) {
    const now = h("div", "sp-now");
    now.append(h("h3", "sp-h", bot.status === "blocked" ? "Waiting on you" : "Working on"), taskRow(h, ago, { ...bot.task, updatedAt: bot.lastSeen || Date.now() }, () => app.openSession(bot.task.sessionId)));
    out.push(now);
  }
  for (const n of needs) out.push(needCard(ctx, n));
  const pc = proofChips(bot.proof);
  if (pc.length) {
    const box = h("div", "sp-proof"); box.append(h("h3", "sp-h", "Last turn"));
    const row = h("div", "sp-chips");
    for (const c of pc) { const s = h("span", `bd-chip ${c.cls || ""}`.trim(), c.text); if (c.title) s.title = c.title; row.append(s); }
    box.append(row); out.push(box);
  }
  out.push(h("h3", "sp-h", `Give ${bot.name} a task`));
  out.push(quickForm(h, { placeholder: `What should ${bot.name} do?`, button: "Send", autofocus: true, send: async (text) => { await app.startThread(bot.id, text); ctx.refresh(); return `${bot.name} has it. It is on the board.`; } }));
  const recent = view.tasks.filter((t) => t.bot === bot.id).slice(0, 6);
  if (recent.length) {
    out.push(h("h3", "sp-h", "Recent work"));
    const list = h("div", "sp-list");
    for (const t of recent) list.append(taskRow(h, ago, t, () => app.openSession(t.sessionId)));
    out.push(list);
  }
  const acts = h("div", "sp-actions");
  const talk = h("button", "sp-btn", bot.id === "main" ? "Open a new session" : `Open ${bot.name}'s thread`); talk.type = "button";
  talk.addEventListener("click", () => app.pickBot(bot.id));
  acts.append(talk);
  if (bot.task && ctx.people.length) acts.append(handoffPicker(ctx, bot.task.sessionId, `Share ${bot.name}'s current task`));
  if (bot.id !== "main" && ctx.setReportsTo) out.push(reportsToPicker(h, view, bot, (slug) => ctx.setReportsTo(bot, slug)));
  if (ctx.setFace) out.push(facePicker(h, bot, (face) => ctx.setFace(bot, face)));
  out.push(acts);
  return out;
}

/** A "hand this to a teammate" picker: shares the session with the chosen person as an editor (MIND notifies them). */
export function handoffPicker(ctx, sessionId, label = "Hand to a teammate") {
  const { h } = ctx;
  const wrap = h("div", "sp-handoff");
  const sel = h("select", "sp-select"); sel.setAttribute("aria-label", label);
  const first = h("option", "", label); first.value = ""; sel.append(first);
  for (const p of ctx.people.filter((x) => x.teammate)) { const o = h("option", "", `${p.label}${p.role ? ` · ${p.role}` : ""}`); o.value = p.username; sel.append(o); }
  const state = h("span", "sp-state", ""); state.setAttribute("role", "status");
  sel.addEventListener("change", async () => {
    const u = sel.value; if (!u) return;
    sel.disabled = true; state.textContent = "Sharing…"; state.className = "sp-state";
    try { await ctx.share(sessionId, u); const p = ctx.people.find((x) => x.username === u); state.textContent = `${p ? p.label : u} can open it now. MIND told them.`; state.className = "sp-state ok"; }
    catch (e) { state.textContent = (e && e.message) || "Could not share it."; state.className = "sp-state err"; }
    finally { sel.disabled = false; sel.value = ""; }
  });
  wrap.append(sel, state);
  return wrap;
}

/** One thing that waits on you, answered in place. */
export function needCard(ctx, n) {
  if (n.kind === "hire" && n.hire) return hireCard(ctx, n, avatarFor); // a hiring proposal: Approve / Decline (studio-hire.js)
  const { h, ago, app, json } = ctx;
  const card = h("div", `sp-need ${n.kind}`);
  const top = h("div", "sp-need-top");
  const bot = ctx.view.bots.find((b) => b.id === n.bot);
  top.append(avatarFor(h, bot || { name: n.botName, color: "#ffd25a" }, 28));
  const who = h("div", "sp-need-who");
  who.append(h("strong", "", n.botName), h("span", "", `${n.kind === "permission" ? "asks to run a tool" : n.kind === "decision" ? "needs a decision" : "has a question"} · ${ago(n.at)}`));
  top.append(who);
  card.append(top, h("p", "sp-need-title", n.title));
  if (n.question) card.append(h("p", "sp-need-q", n.question));
  if (n.kind === "permission" && n.pendingId) {
    const row = h("div", "sp-need-row");
    const state = h("span", "sp-state", ""); state.setAttribute("role", "status");
    const go = async (decision) => {
      for (const b of row.querySelectorAll("button")) b.disabled = true;
      try { await json(`/permissions/${encodeURIComponent(n.pendingId)}/decide`, { method: "POST", body: JSON.stringify({ decision, remember: "once" }) }); state.textContent = decision === "allow" ? "Allowed once." : "Denied."; state.className = "sp-state ok"; card.classList.add("done"); ctx.refresh(); }
      catch (e) { state.textContent = (e && e.message) || "That card is no longer waiting."; state.className = "sp-state err"; for (const b of row.querySelectorAll("button")) b.disabled = false; }
    };
    const allow = h("button", "sp-btn primary", "Allow once"); allow.type = "button"; allow.addEventListener("click", () => go("allow"));
    const deny = h("button", "sp-btn", "Deny"); deny.type = "button"; deny.addEventListener("click", () => go("deny"));
    const open = h("button", "sp-btn ghost", "Open"); open.type = "button"; open.addEventListener("click", () => app.openSession(n.sessionId));
    row.append(allow, deny, open, state);
    card.append(row);
  } else {
    const open = h("button", "sp-btn ghost", "Open"); open.type = "button"; open.addEventListener("click", () => app.openSession(n.sessionId));
    card.append(reactions(ctx, n.sessionId, n.botName, QUICK_REPLIES[n.kind === "decision" ? "decision" : "question"], `Quick answers for ${n.botName}`));
    card.append(quickForm(h, { placeholder: n.kind === "decision" ? "Your decision…" : "Your answer…", button: "Reply", label: `Reply to ${n.botName}`, extra: open, send: async (text) => { await app.reply(n.sessionId, text); ctx.refresh(); return `Sent to ${n.botName}.`; } }));
  }
  if (ctx.people.some((p) => p.teammate)) card.append(handoffPicker(ctx, n.sessionId, "Or hand it to a teammate"));
  return card;
}

/** The person sheet's content. */
export function personSheet(ctx, p) {
  const { h, app } = ctx;
  const out = [];
  const hero = h("div", "sp-hero person");
  const id = h("div", "sp-hero-id");
  id.append(h("strong", "sp-hero-name", p.label), h("span", "sp-hero-sub", [`@${p.username}`, p.role, p.department].filter(Boolean).join(" · ")));
  if (p.presence) { const pr = h("span", `sp-pres-line ${p.presence.state}`); pr.append(h("i", `sp-pres-dot ${p.presence.state}`), document.createTextNode(presenceText(p.presence, ctx.ago))); id.append(pr); }
  hero.append(avatarFor(h, { ...p, kind: "person" }, 64), id);
  out.push(hero);
  const facts = h("div", "sp-facts");
  const fact = (k, v) => { const x = h("div", "sp-fact"); x.append(h("b", "", v), h("span", "", k)); facts.append(x); };
  fact("in your office", p.teammate ? "yes" : "not yet");
  fact("threads shared with you", String(p.sharedWithMe || 0));
  fact("last handoff", p.lastAt ? ctx.ago(p.lastAt) : "none yet");
  out.push(facts);
  const bots = ctx.view.bots;
  const pick = h("select", "sp-select"); pick.setAttribute("aria-label", "Which bot runs it");
  for (const b of bots) { const o = h("option", "", b.id === "main" ? `${b.name} (main)` : b.name); o.value = b.id; pick.append(o); }
  out.push(h("h3", "sp-h", `Give ${p.label.split(" ")[0]} a task`));
  out.push(h("p", "sp-hint", "Starts a thread with the bot you pick and shares it with them as an editor. MIND notifies them; they work it from their own Daebot."));
  out.push(quickForm(h, { placeholder: "What should they get done?", button: "Hand off", autofocus: true, extra: pick, send: async (text) => {
    const sid = await app.startThread(pick.value || "main", briefFor(p, text), `${p.label}: ${text}`);
    await ctx.share(sid, p.username);
    ctx.touch(p.username);
    ctx.refresh();
    return `Shared with ${p.label}. MIND told them.`;
  } }));
  out.push(h("h3", "sp-h", "Message"));
  out.push(quickForm(h, { placeholder: `Write to ${p.label.split(" ")[0]}…`, button: "Send", send: async (text) => {
    const sid = await app.startThread("main", briefFor(p, text, "message"), `Chat with ${p.label}`);
    await ctx.share(sid, p.username);
    ctx.touch(p.username);
    return `Sent. ${p.label} can reply in the shared thread.`;
  } }));
  const acts = h("div", "sp-actions");
  if (!p.teammate) { const add = h("button", "sp-btn primary", "Add to your office"); add.type = "button"; add.addEventListener("click", async () => { add.disabled = true; try { await ctx.addPerson(p); ctx.closeSheet(); } catch (e) { add.disabled = false; add.textContent = (e && e.message) || "Could not add them"; } }); acts.append(add); }
  else { const rm = h("button", "sp-btn danger", "Remove from your office"); rm.type = "button"; rm.addEventListener("click", async () => { rm.disabled = true; try { await ctx.removePerson(p.username); ctx.closeSheet(); } catch (e) { rm.disabled = false; rm.textContent = (e && e.message) || "Could not remove them"; } }); acts.append(rm); }
  out.push(acts);
  void app;
  return out;
}

/** "Add a teammate": search MIND accounts (GET /shared-threads/search), or add a username by hand. */
export function addPersonForm(ctx) {
  const { h, json } = ctx;
  const box = h("div", "sp-add");
  const input = h("input", "sp-input"); input.type = "search"; input.placeholder = "Search MIND people by username or exact email"; input.setAttribute("aria-label", "Search MIND people"); input.autofocus = true;
  const found = h("div", "sp-found");
  const state = h("p", "sp-state", ""); state.setAttribute("role", "status");
  const role = h("input", "sp-input"); role.type = "text"; role.placeholder = "Role (optional), e.g. Design lead"; role.maxLength = 40; role.setAttribute("aria-label", "Their role");
  let timer = 0;
  const add = async (u) => {
    state.textContent = "Adding…"; state.className = "sp-state";
    try { await ctx.addPerson({ username: u.username, label: u.label, ...(u.avatar ? { avatar: u.avatar } : {}), ...(role.value.trim() ? { role: role.value.trim() } : {}) }); state.textContent = `${u.label} is in your office.`; state.className = "sp-state ok"; input.value = ""; found.replaceChildren(); }
    catch (e) { state.textContent = (e && e.message) || "Could not add them."; state.className = "sp-state err"; }
  };
  const row = (u) => { const b = h("button", "sp-found-row"); b.type = "button"; b.append(avatarFor(h, { ...u, kind: "person" }, 30)); const t = h("span", ""); t.append(h("strong", "", u.label), h("span", "", `@${u.username}`)); b.append(t, h("span", "sp-found-add", "Add")); b.addEventListener("click", () => add(u)); return b; };
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) { found.replaceChildren(); return; }
    timer = setTimeout(async () => {
      try {
        const r = await json(`/shared-threads/search?q=${encodeURIComponent(q)}`);
        found.replaceChildren(...(r.users || []).map(row));
        if (!(r.users || []).length) found.append(manual(q));
      } catch { found.replaceChildren(manual(q)); }
    }, 220);
  });
  const manual = (q) => {
    const clean = q.replace(/^@/, "").trim();
    const wrap = h("div", "sp-found-none");
    wrap.append(h("span", "", /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(clean) ? `No match in MIND search here. Add @${clean} by username?` : "No one found."));
    if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(clean)) { const b = h("button", "sp-btn", `Add @${clean}`); b.type = "button"; b.addEventListener("click", () => add({ username: clean, label: clean })); wrap.append(b); }
    return wrap;
  };
  box.append(input, role, found, state);
  return box;
}

/** The phone office: each island as a card with its bots' faces, swipeable sideways; a tap opens the bot sheet. */
export function phoneOffice(ctx, onBot, onDept) {
  const { h, view } = ctx;
  const wrap = h("div", "sp-phone");
  const rail = h("div", "sp-rail"); rail.setAttribute("role", "list"); rail.setAttribute("aria-label", "Departments");
  const bots = new Map(view.bots.map((b) => [b.id, b]));
  for (const d of view.departments) {
    const c = h("article", `sp-isle${d.needsYou ? " warn" : ""}`); c.setAttribute("role", "listitem");
    c.style.setProperty("--isl", ctx.isleColor(d));
    const head = h("button", "sp-isle-head"); head.type = "button";
    head.append(h("i", "sp-isle-dot"), h("strong", "", d.name), h("span", "", `${d.bots.length} ${d.bots.length === 1 ? "bot" : "bots"}`));
    head.addEventListener("click", () => onDept(d));
    const desks = h("div", "sp-isle-desks");
    const here = d.bots.map((id) => bots.get(id)).filter(Boolean);
    // Busy and blocked bots first; a card shows at most PHONE_DESKS desks so the swipe row stays short, the rest are one tap away.
    const rank = { blocked: 0, working: 1, idle: 2 };
    here.sort((x, y) => (rank[x.status] ?? 3) - (rank[y.status] ?? 3));
    for (const b of here.slice(0, PHONE_DESKS)) {
      const desk = h("button", `sp-desk ${b.status}`); desk.type = "button"; desk.setAttribute("aria-label", `${b.name}: ${STATUS_TEXT[b.status]}${b.task ? `, ${b.task.title}` : ""}`);
      const info = h("span", "sp-desk-info"); info.append(h("strong", "", b.name), h("span", b.activity && b.status !== "idle" ? "sp-desk-now" : "", b.activity && b.status !== "idle" ? b.activity.doing : b.task ? b.task.title : STATUS_TEXT[b.status]));
      desk.append(avatarFor(h, b, 40), info);
      if (b.needs) desk.append(h("b", "sp-desk-need", String(b.needs)));
      desk.addEventListener("click", () => onBot(b));
      desks.append(desk);
    }
    if (here.length > PHONE_DESKS) { const more = h("button", "sp-isle-more", `${here.length - PHONE_DESKS} more ${here.length - PHONE_DESKS === 1 ? "bot" : "bots"}`); more.type = "button"; more.addEventListener("click", () => onDept(d)); desks.append(more); }
    if (!d.bots.length) desks.append(h("p", "sp-hint", "No bots here yet."));
    const flow = h("div", "sp-isle-flow");
    for (const [k, n] of [["doing", d.counts.working], ["next", d.counts.next], ["done", d.counts.done]]) { const x = h("span", ""); x.append(h("b", "", String(n)), document.createTextNode(` ${k}`)); flow.append(x); }
    // Every card folds to its name row (and its "waiting on you" button), remembered per viewer; the Manager office too.
    const top = h("div", "sp-isle-top");
    const chev = h("button", "sp-isle-fold"); chev.type = "button";
    top.append(head, chev);
    c.append(top, desks, flow);
    const spend = ctx.isleSpend && ctx.isleSpend(d); if (spend) c.append(spend);
    if (d.needsYou) { const w = h("button", "sp-isle-wait", `${d.needsYou} waiting on you`); w.type = "button"; w.addEventListener("click", () => ctx.openNeeds(d.slug)); c.append(w); }
    let store = null; try { store = window.localStorage; } catch { /* none */ }
    const owner = view.name || "";
    const fold = (on) => {
      c.classList.toggle("folded", on);
      for (const el of [desks, flow, spend]) if (el) el.hidden = on;
      chev.textContent = on ? "Show" : "Hide";
      chev.setAttribute("aria-expanded", String(!on)); chev.setAttribute("aria-label", `${on ? "Show" : "Hide"} ${d.name}`);
    };
    chev.addEventListener("click", (e) => { e.stopPropagation(); const on = !c.classList.contains("folded"); setIsleFolded(store, owner, d.slug, on); fold(on); });
    fold(isleFolded(store, owner, d.slug));
    rail.append(c);
  }
  wrap.append(rail);
  return wrap;
}
