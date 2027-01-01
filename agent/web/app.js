// Daebot web client. A thin client of the gateway: HTTP + SSE. Never touches the provider/tools/kernel.
// All dynamic text goes through textContent / createTextNode. No innerHTML anywhere.

import { forgetHere, initTester } from "./tester.js";
import { initVoice } from "/voice.js";
import { initVoiceAgent } from "/voiceagent.js";
import { fromVoice } from "/voicechat-bridge.js";
import { createOpening, paintOpening } from "/opening.js";
import { initScreen } from "/screen.js";
import { initHotkeys } from "/hotkeys.js";
import { initUpdates } from "/updates.js";
import { initBots, generalSessions, peerLabel } from "/bots.js";
import { initScrollbars } from "/scrollbars.js";
import { initModels } from "/models.js";
import { initApps } from "/apps.js";
import { initMcp } from "/mcp.js";
import { buildAppCard } from "/appcard.js";
import { initConnectors } from "/connectors.js";
import { openConnectorDetail } from "/connector-detail.js";
import { createDrivers, modelRefused, newUserTexts, transcriptBehind } from "/sync.js";
import { lruPut, raceAbort, windowPlan, scrollMemory } from "/switchcache.js";
import { confirmDialog, editInline, isRenaming, sessionDeleteText } from "/manage.js";
import { createSharedThreads, parseSender, roleHint } from "/sharedthreads.js";
import { groupByEnv, renderGroups, parseCollapsed, serializeCollapsed, COLLAPSE_KEY } from "/envgroups.js";
import { createRowMenu } from "/rowmenu.js";
import { openSessionSettings } from "/sessionsettings.js";
import { compareBuild, webUpdateText, WEB_CHECK_MS } from "/webupdate.js";
import { buildPermissionCard, initChatMode, initPermissions } from "/permissions.js";
import { initAccount } from "/account.js";
import { initMainBot } from "/mainbot.js";
import { fetchRetrying } from "/retry.js";
import { initUsage } from "/usage.js";
import { initUpgrade, upgradeAllowed } from "/upgrade.js";
import { initImessage } from "/imessage.js";
import { initMindFree, isFreeUsageUp } from "/mindfree.js";
import { tableAt, buildTable } from "/mdtable.js";
import { initSpendCaps } from "/spendcaps.js";
import { initApprovals } from "/approvals.js";
import { initFeedback } from "/feedback.js";
import { initConnections } from "/connections.js";
import { initBoard } from "/board.js";
import { initExchanges } from "/exchanges.js";
import { initSuggest } from "/suggest.js";
import { initGift } from "/gift.js";
import { initSearch } from "/search.js";
import { initPhotos, normQueue, packQueue, queueLabel, SAYS as PHOTO_SAYS } from "/photos.js";
import { createVideoBox } from "/videos.js";
import { calendarCapabilities, createDeviceCalls, deviceCalendar } from "/device-calendar.js";
import { createOnboarding, shouldOnboard } from "/onboarding.js";
import { initMessageMenu, copyText, writeClipboard } from "/msgmenu.js";
import { initToolRoll } from "/toolroll.js";
import { initTerminalPane } from "/terminal-pane.js";
import { initSimulatorPane, startChatText } from "/simulator-pane.js";
import { initBrowserPane, browserActionLabel, browserArgsForCard } from "/browser-pane.js";
import { initWorkspace } from "/workspace.js";
import { initCanvas } from "/canvas.js";
import { fileKind } from "/fileview.js";
import { initMindWork, parseWsLink } from "/mindwork.js";
import { initWorkflows } from "/workflows.js";
import { initNews } from "/news.js";
import { initVoiceMenu } from "/voicemenu.js";
import { initMainInstructions } from "/maininstr.js";
import { initStudio } from "/studio.js";
import { argSummary } from "/toolargs.js";
import { initCtxMeter } from "/ctxmeter.js";
import { CHAT_PLACEHOLDER, CRAFT_CAP, CRAFT_PLACEHOLDER, buildScorecard, craftOn, initCraftSwitch, moveCraft } from "/craft.js";
initScrollbars(); // scrollbars stay hidden until the user scrolls

const $ = (id) => document.getElementById(id);
const els = {
  app: $("app"), sidebar: $("sidebar"), scrim: $("scrim"), list: $("session-list"), btnNew: $("btn-new"),
  btnMenu: $("btn-menu"), title: $("title"), subtitle: $("subtitle"), usage: $("usage"),
  usageTokens: $("usage-tokens"), usageCost: $("usage-cost"), btnViol: $("btn-violations"), violCount: $("viol-count"),
  btnTheme: $("btn-theme"), themeIc: $("theme-ic"), scroll: $("scroll"), thread: $("thread"),
  composer: $("composer"), input: $("input"), btnSend: $("btn-send"), btnStop: $("btn-stop"),
  drawer: $("drawer"), drawerClose: $("btn-drawer-close"), drawerNote: $("drawer-note"), violList: $("viol-list"), lessonNote: $("lesson-note"), lessonList: $("lesson-list"),
  connDot: $("conn-dot"), connText: $("conn-text"), tokenGate: $("token-gate"), tokenForm: $("token-form"),
  tokenInput: $("token-input"), tokenErr: $("token-err"), btnLogout: $("btn-logout"),
  attachStrip: $("attach-strip"), attachNote: $("attach-note"), dropOverlay: $("drop-overlay"), photoInput: $("photo-input"), btnAttach: $("btn-attach"),
};

// ---------- storage (always guarded) ----------
const store = {
  get(area, k) { try { return window[area].getItem(k); } catch { return null; } },
  set(area, k, v) { try { window[area].setItem(k, v); } catch { /* private mode etc */ } },
};

// ---------- token: read ?token= once, keep in sessionStorage, scrub the URL ----------
let account; // the sidebar bar + account menu (account.js), assigned below once the helpers it needs exist
let chatMode; // the per-chat permission control above the composer
let craftSwitch; // Chat | Craft next to it (web/craft.js)
let ctxMeter; // the auto-compact meter to the right of Chat | Craft (web/ctxmeter.js)
const craftStore = (() => { try { return localStorage; } catch { return null; } })(); // null in a locked-down webview: Craft is then never remembered
let token = store.get("sessionStorage", "mc_token") || "";
{
  const u = new URL(location.href);
  const t = u.searchParams.get("token");
  if (t) {
    token = t;
    store.set("sessionStorage", "mc_token", t);
    u.searchParams.delete("token");
    history.replaceState(null, "", u.pathname + (u.search || "") + u.hash);
  }
}

// ---------- state ----------
const state = {
  sessions: [],            // server list
  envs: [],                // the places sessions live: MIND Cloud, computers, servers (server list, with online state)
  currentId: null,         // gateway session id, null = draft (created on first send)
  transcripts: new Map(),  // id -> { items: [], usage: {in,out,cost}, violCount }
  busy: new Set(),         // ids with a turn in flight
  online: null,
  model: "",               // the LLM powering the agent, from /health
  hosted: false,           // public deployment: cookie login instead of the pasted gateway token
  curBot: "",              // id of the bot whose thread is on screen (or being drafted); "" = a plain session
};
const DRAFT = "__draft__";
const tkey = () => state.currentId ?? DRAFT;
/** The Workspace canvas (web/canvas.js), set once the panels exist. */
let canvas = null;
let mindWork = null;
let workflowsTab = null;
function transcript(id) {
  if (!state.transcripts.has(id)) state.transcripts.set(id, { items: [], usage: { in: 0, out: 0, cost: 0 }, nodes: new Map() });
  return state.transcripts.get(id);
}

// ---------- api ----------
async function api(path, opts = {}) {
  // A deploy of daebot.live (or the desktop app's update restart) takes the server away for up to a minute: wait for it (web/retry.js)
  // instead of showing "HTTP 502" on whatever session was open.
  const res = await fetchRetrying(() => fetch(path, {
    ...opts,
    credentials: "same-origin",
    headers: { ...(opts.headers || {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(opts.body ? { "content-type": "application/json" } : {}) },
  }), { method: opts.method || "GET", path, signal: opts.signal, onWait: (on, back) => { if (on) setOnline(false); else if (back) setOnline(true); } });
  if (res.status === 401) {
    if (state.hosted) { location.replace("/"); throw new Error("unauthorized"); } // session ended: back to the sign-in screen
    showTokenGate("That token was not accepted."); throw new Error("unauthorized");
  }
  return res;
}
async function json(path, opts) {
  const res = await api(path, opts);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  return res.json();
}
// Apple Calendar on the user's own device (the iPhone and Mac apps): the agent's device_call events are answered here, natively, and POSTed back.
const deviceCalls = createDeviceCalls({ post: (sid, body) => api(`/sessions/${encodeURIComponent(sid)}/device-result`, { method: "POST", body: JSON.stringify(body) }) });
// The terminal pane and the iOS Simulator pane. A desktop PTY is typeable. A pipe session stays read-only and says so.
let simPane = { close() {}, noteTool() {}, sync() {} };
const termPane = initTerminalPane({
  json,
  authHeaders: () => (token ? { authorization: `Bearer ${token}` } : {}),
  currentId: () => state.currentId,
  chip: $("btn-terminal"),
  pane: $("term-pane"),
  list: $("term-list"),
  out: $("term-out"),
  screenEl: $("term-screen"),
  noteEl: $("term-note"),
  exitEl: $("term-exit"),
  emptyEl: $("term-empty"),
  closeBtn: $("btn-term-close"),
  onOpen(open) { if (open) simPane.close(); },
});
simPane = initSimulatorPane({
  json,
  authHeaders: () => (token ? { authorization: `Bearer ${token}` } : {}),
  chip: $("btn-simulator"),
  pane: $("sim-pane"),
  body: $("sim-body"),
  closeBtn: $("btn-sim-close"),
  onOpen(open) { if (open) termPane.close(); },
  // What Daebot did with the simulator in the open chat (the tab itself belongs to the Mac, not to the chat).
  chatActivity: () => (state.currentId ? transcript(state.currentId).items.filter((it) => it.kind === "tool" && it.tool === "simulator") : []),
  // A new chat bound to this device: the opening line names it; the person says what to test and sends it with the model they picked.
  onStartChat(d) {
    newSession();
    els.input.value = startChatText(d);
    els.input.dispatchEvent(new Event("input"));
    els.input.focus();
    els.input.setSelectionRange(els.input.value.length, els.input.value.length);
    if (window.matchMedia("(max-width: 760px)").matches) simPane.close();
  },
});
const browserPane = initBrowserPane({
  json,
  authHeaders: () => (token ? { authorization: `Bearer ${token}` } : {}),
  currentId: () => state.currentId,
  chip: $("btn-browser"),
  pane: $("browser-pane"),
  urlEl: $("browser-url"),
  controlEl: $("browser-control"),
  noticeEl: $("browser-notice"),
  viewEl: $("browser-view"),
  takeBtn: $("browser-take"),
  giveBtn: $("browser-give"),
  closeBtn: $("btn-browser-close"),
});

// ---------- markdown-lite (DOM-built; escapes everything by construction) ----------
const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[[^\]\n]+\]\((https?:\/\/[^\s)]+|#ws\/[^\s)]+)\))|(https?:\/\/[^\s<>)\]]+)|(\*[^*\n]+\*)/g;

function inline(parent, text) {
  let last = 0;
  INLINE.lastIndex = 0;
  for (let m; (m = INLINE.exec(text)); ) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    if (m[1]) { const c = document.createElement("code"); c.textContent = m[1].slice(1, -1); parent.append(c); }
    else if (m[2]) { const b = document.createElement("strong"); b.textContent = m[2].slice(2, -2); parent.append(b); }
    else if (m[3]) { parent.append(link(m[3].slice(1, m[3].indexOf("](")), m[4])); }
    else if (m[5]) { parent.append(link(m[5], m[5])); }
    else if (m[6]) { const em = document.createElement("em"); em.textContent = m[6].slice(1, -1); parent.append(em); }
    last = m.index + m[0].length;
  }
  if (last < text.length) parent.append(text.slice(last));
}
function link(label, href) {
  const a = document.createElement("a");
  a.textContent = label; a.href = href;
  // A Workspace link (#ws/doc/<id>, …) opens that doc, map, repo or app in the Workspace, in this tab; every other link opens a new one.
  if (href.startsWith("#ws/")) { a.className = "ws-link"; return a; }
  a.target = "_blank"; a.rel = "noopener noreferrer nofollow";
  return a;
}

function codeBlock(lang, body) {
  const wrap = document.createElement("div"); wrap.className = "code";
  const head = document.createElement("div"); head.className = "code-head";
  const l = document.createElement("span"); l.textContent = lang || "code";
  const copy = document.createElement("button"); copy.type = "button"; copy.className = "copy";
  copy.append(icon("i-copy"), document.createTextNode("Copy"));
  copy.addEventListener("click", async () => {
    try { await writeClipboard(body); copy.lastChild.textContent = "Copied"; setTimeout(() => (copy.lastChild.textContent = "Copy"), 1200); } catch { /* clipboard blocked */ }
  });
  head.append(l, copy);
  const pre = document.createElement("pre"); const code = document.createElement("code"); code.textContent = body; pre.append(code);
  wrap.append(head, pre);
  return wrap;
}

function renderMarkdown(src) {
  const frag = document.createDocumentFragment();
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  let para = [], list = null, i = 0;
  const flushPara = () => { if (para.length) { const p = document.createElement("p"); inline(p, para.join("\n")); frag.append(p); para = []; } };
  const flushList = () => { list = null; };
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^```\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      flushPara(); flushList();
      const body = []; i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) body.push(lines[i++]);
      i++; // closing fence (or EOF while streaming)
      frag.append(codeBlock(fence[1], body.join("\n")));
      continue;
    }
    // A GFM pipe table (header, separator with alignment colons, rows): web/mdtable.js.
    const table = line.includes("|") ? tableAt(lines, i) : null;
    if (table) { flushPara(); flushList(); frag.append(buildTable(document, table, inline)); i = table.next; continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    const li = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
    if (h) { flushPara(); flushList(); const e = document.createElement(h[1].length <= 2 ? "h3" : "h4"); inline(e, h[2]); frag.append(e); }
    else if (li) {
      flushPara();
      if (!list) {
        const num = /^\s*(\d+)\./.exec(line);
        list = document.createElement(num ? "ol" : "ul");
        // "1. ...\n\n2. ...": a blank line between items starts a new list; it keeps its own number instead of showing "1." again.
        if (num && Number(num[1]) > 1) list.start = Number(num[1]);
        frag.append(list);
      }
      const item = document.createElement("li"); inline(item, li[1]); list.append(item);
    } else if (line.trim() === "") { flushPara(); flushList(); }
    else { flushList(); para.push(line); }
    i++;
  }
  flushPara();
  return frag;
}

// ---------- small DOM helpers ----------
function icon(id) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "ic");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#${id}`);
  svg.append(use);
  return svg;
}
function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
const pretty = (v) => { try { return JSON.stringify(v, null, 2); } catch { return String(v); } };
function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
const fmtCost = (n) => (n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
const fmtTok = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

// ---------- photos (drag and drop, paste, attach button) ----------
const photos = initPhotos({
  els: { strip: els.attachStrip, note: els.attachNote, overlay: els.dropOverlay, picker: els.photoInput, btn: els.btnAttach, input: els.input },
  h, icon, api, makeVideoBox: createVideoBox, openFile: (sid, p) => { if (!canvas) return false; canvas.openFile(sid, p); return true; },
});

// ---------- thread rendering ----------
initToolRoll(els.thread); // a run of action rows shows the newest 4 and rolls; "See all" opens the rest
let stick = true;
els.scroll.addEventListener("scroll", () => {
  stick = els.scroll.scrollHeight - els.scroll.scrollTop - els.scroll.clientHeight < 80;
});
function toBottom(force) { if (force || stick) els.scroll.scrollTop = els.scroll.scrollHeight; }
// The on-screen keyboard rose or fell (shell.js): a reader who was at the bottom stays at the bottom.
window.addEventListener("daebot:viewport", () => toBottom());

// The opening of a new chat: the greeting at once, then what needs the user and three starters from their MIND (web/opening.js, GET /home/brief).
const openingBriefs = createOpening({ json });
function openingSlug() { const b = state.curBot ? bots.bot(state.curBot) : null; return b && b.slug ? b.slug : "main"; }
function startFromOpening(prompt) {
  els.input.value = prompt;
  els.input.dispatchEvent(new Event("input"));
  els.composer.requestSubmit();
}
function renderEmpty() {
  const box = h("div", "empty opening");
  const slug = openingSlug();
  const held = openingBriefs.cached(slug);
  paintOpening(box, held, { h, onStart: startFromOpening, loading: true });
  els.thread.append(box);
  void openingBriefs.load(slug).then((b) => { if (box.isConnected) paintOpening(box, b || held, { h, onStart: startFromOpening, loading: false }); });
}

/** A notice about the MIND plan (a paid model on the free plan, usage used up): it gets an in-app Upgrade plan button. */
function isPlanNotice(text) { return /\bupgrade\b|not on your plan|paid MIND plan|plan usage/i.test(String(text || "")); }

function buildItem(it, tr) {
  let node;
  switch (it.kind) {
    case "user": {
      // In a shared thread every message says who wrote it: a guest's carries their name (the server puts it there); the owner's is unmarked.
      const sp = parseSender(it.text), sh = currentMeta()?.shared;
      const who = sp.name ? (sh && sp.name === sh.you ? "You" : sp.name) : it.mine ? "You" : sh && sh.owner ? (sh.owner.label || sh.owner.username) : "";
      node = h("div", (it.photos?.length ? "msg-user has-photos" : "msg-user") + (it.quote ? " has-quote" : ""), sp.text || undefined);
      if (who) { node.classList.add("has-from"); node.prepend(h("div", "mx-from", who)); }
      if (it.photos?.length) node.prepend(photos.thumbs(it.photos, tkey()));
      if (it.quote?.text) node.prepend(h("div", "mx-quote", oneLine(it.quote.text, 200)));
      break;
    }
    case "assistant": node = h("div", "msg-asst"); node.tabIndex = 0; node.setAttribute("aria-haspopup", "menu"); updateAssistant(node, it); break;
    case "think": node = buildThink(it); break;
    case "tool": node = buildTool(it); break;
    case "gate": node = buildGate(it); break;
    case "confirm": node = buildConfirm(it); break;
    case "permission": node = buildPermissionCard(it, { json, h, notify, onChange: () => toBottom() }); break;
    case "mcp": node = mcp.buildCard(it.pending, () => { it.done = true; }); if (it.done) node.classList.add("done"); break;
    case "appcard": node = buildAppCard({ provider: it.provider, h, apps, onDone: () => { it.done = true; } }); if (it.done) node.classList.add("done"); break; // Authorize card for a MIND app (Google, Dropbox, ...)
    case "exchange": case "xin": node = xchg ? xchg.buildCard(it) : h("div", "notice", "Agent exchange"); break; // bot_talk cards: "Messaged <agent>" and "<agent> messaged you"
    case "loop": node = buildScorecard(it.loop, { h }); break; // Craft mode / /loop: the live scorecard (web/craft.js)
    default: // a billing notice carries an upgrade link; anything else stays plain text
      node = h("div", `notice ${it.level === "warn" ? "warn" : ""}`, /https?:\/\//.test(it.text) ? undefined : it.text);
      if (/https?:\/\//.test(it.text)) inline(node, it.text);
      if (it.action && it.action.label) { const ab = h("button", "btn-quiet notice-action", it.action.label); ab.type = "button"; ab.addEventListener("click", () => noticeAction(it, ab)); node.append(" ", ab); }
      else if (isFreeUsageUp(it.text)) {
        if (upgradeAllowed()) { const ub = h("button", "btn-primary sm notice-action", "Upgrade"); ub.type = "button"; ub.addEventListener("click", () => upgrade.open()); node.append(" ", ub); }
        const cb = h("button", "btn-quiet sm notice-action", "Continue with MIND Free"); cb.type = "button"; cb.addEventListener("click", () => { cb.disabled = true; mindFree.freeUsageUp(); }); node.append(" ", cb);
      }
      else if (isPlanNotice(it.text) && upgradeAllowed()) { const ub = h("button", "btn-primary sm notice-action", "Upgrade plan"); ub.type = "button"; ub.addEventListener("click", () => upgrade.open()); node.append(" ", ub); }
  }
  it.node = node;
  return node;
}
// The model's inner voice: a dimmed, collapsible block ahead of the answer. Open while it streams, folded once the answer starts
// (unless the reader opened it). It is narration, never the answer: nothing in it is a receipt.
function buildThink(it) {
  const d = document.createElement("details"); d.className = "think";
  const s = document.createElement("summary");
  const label = h("span", "think-label", "");
  s.append(label);
  const body = h("div", "think-body", "");
  d.append(s, body);
  d.addEventListener("toggle", () => { if (it.done) it.userOpened = d.open; });
  it.paint = () => {
    body.textContent = it.text;
    d.classList.toggle("live", !it.done);
    label.textContent = it.done ? "Thought" : "Thinking…";
    d.open = it.done ? !!it.userOpened : true;
  };
  it.paint();
  return d;
}
function paintThink(it) { if (it.paint) it.paint(); }
function closeThink(tr) { const th = tr.curThink; if (th && !th.done) { th.done = true; paintThink(th); } tr.curThink = null; }
// The receipt gate's internal marker; a model sometimes copies it into a later draft. Never shown (agent/src/loop.ts WITHHELD_MARK).
const WITHHELD_MARK = "[WITHHELD by the receipt gate: the user never saw this draft. Do not refer to it as shown.]";
// Receipt lines (MIND✓ #c3 ... / SURFACE✓ ...) are the kernel's evidence for the gate, never part of the answer a person reads (agent/src/kernel/receipt.ts stripReceiptLines).
const RECEIPT_LINES = /^[ \t]*(?:[-*\u2022]|\d+[.)])?[ \t]*(?:\*\*)?(?:MIND\u2713|SURFACE\u2713).*(?:\r?\n|$)/gm;
const RECEIPT_MARKS = /^[ \t]*(?:[-*\u2022]|\d+[.)])?[ \t]*(?:\*\*)?(?:MIND\u2713|SURFACE\u2713)(?:\*\*)?(?:[ \t]+#c\d+\b)?[ \t:\u2014-]*/gm;
const shownText = (t) => {
  const raw = String(t || "").split(WITHHELD_MARK).join("");
  const tidy = (x) => x.replace(/\n{3,}/g, "\n\n").replace(/^\s*\n+/, "");
  const out = tidy(raw.replace(RECEIPT_LINES, ""));
  // A reply that is all receipt lines ("SURFACE\u2713 #c1 The cup is cream..."): show the words without the markers, never an empty bubble.
  return out.trim() ? out : tidy(raw.replace(RECEIPT_MARKS, ""));
};
function updateAssistant(node, it) {
  node.replaceChildren(renderMarkdown(shownText(it.text)));
  node.classList.toggle("streaming", !!it.streaming);
  node.classList.toggle("revising", !!it.revising); // a gate pulled this draft back: it stays, dimmed, until the rewrite replaces its words
  node.classList.toggle("aside", !!it.aside); // the orchestrator's quick line while the work runs
  // Emoji reactions sit under the message; tapping one toggles your own.
  if (it.reactions?.length && !it.streaming) {
    const row = h("div", "mx-reacts");
    for (const e of it.reactions) {
      const b = h("button", "mx-react", e); b.type = "button"; b.setAttribute("aria-label", `Remove reaction ${e}`);
      b.addEventListener("click", () => msgReact(it, e));
      row.append(b);
    }
    node.append(row);
  }
}
function buildTool(it) {
  // A real file a tool opened (canvas_open, mind_invoices): a card that opens it in the Workspace.
  if (it.file) {
    const card = h("div", `canvas-card ${it.status}`), txt = h("div", "cc-text");
    txt.append(h("span", "cc-kind", fileKind(it.file)), h("strong", "cc-title", it.file.title || it.file.name));
    const open = h("button", "btn-quiet cc-open", "Open"); open.type = "button";
    open.addEventListener("click", () => { if (canvas) canvas.open(`file-${it.file.title || it.file.name}`); });
    card.append(icon("i-doc"), txt, open);
    it.parts = { state: h("span"), result: h("div") };
    return card;
  }
  // canvas_show: a card that opens the canvas in the Workspace, never the page source dumped into the thread.
  if (it.tool === "canvas_show" && it.args && typeof it.args.title === "string") {
    const card = h("div", `canvas-card ${it.status}`);
    const kind = it.args.kind === "markdown" ? "Document" : it.args.kind === "svg" ? "Drawing" : it.args.kind === "app" || Array.isArray(it.args.files) ? "App" : "Page";
    const txt = h("div", "cc-text"); txt.append(h("span", "cc-kind", `Canvas · ${kind}`), h("strong", "cc-title", it.args.title.slice(0, 120)));
    const open = h("button", "btn-quiet cc-open", "Open"); open.type = "button";
    open.addEventListener("click", () => { if (canvas) canvas.open(it.args.id || it.args.title); });
    card.append(icon("i-workspace"), txt, open);
    it.parts = { state: h("span"), result: h("div") };
    return card;
  }
  const d = document.createElement("details"); d.className = `tool ${it.status}`;
  const s = document.createElement("summary");
  const chev = icon("i-chev"); chev.classList.add("chev");
  const state = h("span", "tool-state");
  const shownArgs = it.tool === "browser" ? browserArgsForCard(it.args) : it.args;
  const toolName = it.tool === "browser" ? browserActionLabel(it.args) : it.tool;
  // Browser cards redact typed text before the summary. Every other tool keeps
  // the shared argSummary(it.args) call the rest of the page already uses.
  const argsEl = h("span", "tool-args", argSummary(it.args));
  if (it.tool === "browser") argsEl.textContent = argSummary(shownArgs);
  s.append(chev, h("span", "tool-name", toolName), argsEl, state);
  const body = h("div", "tool-body");
  const a = h("div"); a.append(h("h4", "", "Arguments"), h("pre", "", pretty(shownArgs)));
  body.append(a);
  const r = h("div"); r.hidden = true; r.append(h("h4", "", "Result"), h("pre", "", ""));
  body.append(r);
  d.append(s, body);
  it.parts = { state, result: r };
  refreshTool(it);
  return d;
}
function refreshTool(it) {
  if ((it.tool === "canvas_show" || it.file) && it.node && it.node.classList.contains("canvas-card")) { it.node.className = `canvas-card ${it.status}`; return; }
  const { state, result } = it.parts;
  it.node && (it.node.className = `tool ${it.status}`);
  state.replaceChildren();
  if (it.status === "ok") state.append(icon("i-check"), document.createTextNode("ok"));
  else if (it.status === "fail") state.append(icon("i-x"), document.createTextNode("failed"));
  else state.append(document.createTextNode("running"));
  if (it.preview !== undefined) { result.hidden = false; result.querySelector("pre").textContent = it.preview || "(empty)"; }
}
function buildGate(it) {
  const v = it.verdict;
  const g = h("div", `gate ${it.enforced ? "enforced" : "shadow"}`);
  g.append(h("span", "gate-label", "Gate"), h("span", "gate-name", v.gate), h("span", "gate-mode", `${v.action} · ${it.enforced ? "enforced" : "shadow"}`), h("span", "gate-reason", v.reason));
  return g;
}
// A permission card in the thread. state: pending (waiting on a click) | resolved | gone (a saved transcript, nothing waits).
function permissionItem(ev) {
  return { kind: "permission", id: ev.id, tool: ev.tool, cls: ev.cls, title: ev.title, detail: ev.detail || [], args: ev.args || {},
    allowOptions: ev.allowOptions || [], denyOptions: ev.denyOptions || [], suggest: ev.suggest, expiresAt: ev.expiresAt, state: "pending" };
}
function resolvePermission(it, ev) {
  it.state = "resolved"; it.outcome = ev.outcome; it.remembered = ev.remembered;
}
function buildConfirm(it) {
  const c = h("div", "confirm");
  if (it.done) c.classList.add("done"); // replayed from history: the moment to answer has passed
  c.append(h("h3", "", "Confirmation needed"), h("p", "why", it.reason));
  const act = h("div", "act"); act.append(h("div", "act-tool", it.tool), h("pre", "", pretty(it.args)));
  c.append(act);
  c.append(h("p", "hint-line", "Nothing runs until you reply. Reply “send it” to approve, or say what to change."));
  const row = h("div", "reply");
  const input = document.createElement("input");
  input.value = "send it"; input.setAttribute("aria-label", "Your reply"); input.spellcheck = false;
  const send = h("button", "btn-primary", "Send reply"); send.type = "button";
  const dismiss = h("button", "btn-quiet", "Dismiss"); dismiss.type = "button";
  const go = () => { const t = input.value.trim(); if (!t) return; c.classList.add("done"); sendMessage(t); };
  send.addEventListener("click", go);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
  dismiss.addEventListener("click", () => c.classList.add("done"));
  row.append(input, send, dismiss);
  c.append(row);
  return c;
}

// A chat shows its newest FIRST_PAINT items at once (what fits on screen), the rest of a WINDOW_ITEMS window is filled in
// above them while the browser is idle, and anything older loads when you scroll up. A 300-message chat costs the same
// to open as a 10-message one. Items whose DOM node already exists (the chat was open before) are re-attached, not rebuilt.
const FIRST_PAINT_ITEMS = 6, WINDOW_ITEMS = 40, OLDER_STEP = 40, SLICE_MS = 8;
const REUSE_KINDS = new Set(["user", "tool", "gate", "notice", "think"]);
let renderGen = 0, olderIO = null;
const whenIdle = (f) => (window.requestIdleCallback ? window.requestIdleCallback(f, { timeout: 250 }) : setTimeout(f, 16));
// The thread is a polite live region: while history is being built into it, screen readers must not read it all out.
let busyT = 0;
function threadBusy() { els.thread.setAttribute("aria-busy", "true"); clearTimeout(busyT); busyT = setTimeout(() => els.thread.removeAttribute("aria-busy"), 400); }
function nodeFor(it, tr, old) {
  const reuse = it.node && (REUSE_KINDS.has(it.kind) || (it.kind === "assistant" && !it.streaming));
  const n = reuse ? it.node : buildItem(it, tr);
  if (old) n.classList.add("cv"); else n.classList.remove("cv"); // offscreen history skips layout and paint until scrolled near
  return n;
}
/** Insert nodes above everything shown and keep the reader looking at the same message. */
function prependKeep(frag) {
  const sc = els.scroll, before = sc.scrollHeight, top = sc.scrollTop;
  const older = els.thread.querySelector(":scope > .older");
  els.thread.insertBefore(frag, older ? older.nextSibling : els.thread.firstChild);
  sc.scrollTop = top + (sc.scrollHeight - before);
}
function placeOlder(tr) {
  if (olderIO) { olderIO.disconnect(); olderIO = null; }
  els.thread.querySelector(":scope > .older")?.remove();
  if (!(tr.from > 0)) return placeArchived(tr);
  const b = h("button", "older", `Show earlier messages (${tr.from})`); b.type = "button";
  b.addEventListener("click", () => loadOlder(tr));
  els.thread.prepend(b);
  if (window.IntersectionObserver) {
    olderIO = new IntersectionObserver((en) => { if (en.some((x) => x.isIntersecting)) loadOlder(tr); }, { root: els.scroll, rootMargin: "500px 0px 0px 0px" });
    olderIO.observe(b);
  }
}
// A long thread keeps its newest part hot on the server; older messages live in gzipped archive segments (GET .../archive?seg=N,
// 1 = oldest). Once everything hot is shown, the same button pages them in, newest segment first. Nothing is ever lost.
// tr.archShown = how many segments the reader opened; a re-render (new message, sync) puts those back from tr.archCache at once.
// tr.archGen changes on every re-render, so a fetch that was in flight never prepends into a thread that was rebuilt meanwhile.
function archLeft(tr) { const a = tr.archive; if (!a || !(a.segments > 0)) return 0; if (!(tr.archNext >= 0) || tr.archFor !== a.segments) { tr.archNext = a.segments; tr.archFor = a.segments; } return tr.archNext; }
function prependArchived(tr, items) {
  threadBusy();
  const frag = document.createDocumentFragment();
  for (const it of items) frag.append(nodeFor(it, tr, true));
  prependKeep(frag);
}
function placeArchived(tr) {
  // Segments the reader already opened come straight back from the cache after a re-render.
  while (archLeft(tr) > 0 && (tr.archive.segments - tr.archNext) < (tr.archShown || 0) && tr.archCache?.has(tr.archNext)) {
    prependArchived(tr, tr.archCache.get(tr.archNext));
    tr.archNext--;
  }
  const left = archLeft(tr);
  if (!(left > 0)) return;
  const b = h("button", "older", tr.archLoading ? "Loading earlier messages…" : `Show earlier messages (archived, ${left} ${left === 1 ? "part" : "parts"})`); b.type = "button";
  b.addEventListener("click", () => void loadArchived(tr));
  els.thread.prepend(b);
  if (window.IntersectionObserver) {
    olderIO = new IntersectionObserver((en) => { if (en.some((x) => x.isIntersecting)) void loadArchived(tr); }, { root: els.scroll, rootMargin: "500px 0px 0px 0px" });
    olderIO.observe(b);
  }
}
async function loadArchived(tr) {
  const id = tkey();
  if (transcript(id) !== tr || tr.archLoading || !(archLeft(tr) > 0)) return;
  const seg = tr.archNext, gen = tr.archGen;
  tr.archLoading = true; placeOlder(tr);
  try {
    const cache = (tr.archCache ||= new Map());
    let items = cache.get(seg);
    if (!items) {
      const body = await json(`/sessions/${enc(id)}/archive?seg=${seg}`);
      items = itemsFromHistory(body.events || []).items;
      cache.set(seg, items);
    }
    tr.archShown = Math.max(tr.archShown || 0, tr.archive.segments - seg + 1);
    // Rebuilt or switched meanwhile: the re-render already (or next time) shows this segment from the cache.
    if (transcript(tkey()) !== tr || gen !== tr.archGen || tr.archNext !== seg) return;
    prependArchived(tr, items);
    tr.archNext = seg - 1;
  } catch (e) {
    if (e.message !== "unauthorized") menu.toast(`Could not load earlier messages: ${e.message}`);
  } finally {
    if (gen === tr.archGen) tr.archLoading = false;
  }
  if (transcript(tkey()) === tr && gen === tr.archGen) placeOlder(tr);
}
function loadOlder(tr) {
  if (transcript(tkey()) !== tr || !(tr.from > 0)) return;
  threadBusy();
  const from = Math.max(0, tr.from - OLDER_STEP), frag = document.createDocumentFragment();
  for (let i = from; i < tr.from; i++) frag.append(nodeFor(tr.items[i], tr, true));
  tr.from = from;
  prependKeep(frag);
  placeOlder(tr);
}
function renderThread() {
  const gen = ++renderGen;
  threadBusy();
  const tr = transcript(tkey()), items = tr.items, total = items.length;
  if (canvas) canvas.sync(tkey(), items);
  if (olderIO) { olderIO.disconnect(); olderIO = null; }
  els.thread.replaceChildren();
  tr.archNext = undefined; tr.archLoading = false; tr.archGen = (tr.archGen || 0) + 1; // opened archive segments come back from the cache (placeArchived)
  if (!total) {
    if (!tr.pending) renderEmpty(); // a chat still loading shows nothing (no "What should we work on?" flash)
    renderHeader(); paintReplyChip(); toBottom(true);
    return;
  }
  const mem = tr.scrollMem; tr.scrollMem = undefined;
  const { away, tailFrom, fillTo } = windowPlan({ total, mem, first: FIRST_PAINT_ITEMS, win: WINDOW_ITEMS }); // away: came back to a chat that was scrolled up
  const frag = document.createDocumentFragment();
  for (let i = tailFrom; i < total; i++) frag.append(nodeFor(items[i], tr, false)); // coming back to a scrolled-up chat builds it whole (no estimated heights) so the reader lands exactly where they were
  els.thread.append(frag);
  tr.from = tailFrom;
  renderHeader(); paintReplyChip();
  if (away) { stick = false; els.scroll.scrollTop = els.scroll.scrollHeight - els.scroll.clientHeight - mem.fromBottom; }
  else toBottom(true);
  // Short items at the end of a chat may not fill the screen: add earlier ones now, or the idle fill would push what is on screen down.
  while (!away && tr.from > 0 && els.scroll.scrollHeight < els.scroll.clientHeight * 1.3) {
    const f = document.createDocumentFragment(), from = Math.max(0, tr.from - 4);
    for (let i = from; i < tr.from; i++) f.append(nodeFor(items[i], tr, false));
    tr.from = from;
    els.thread.insertBefore(f, els.thread.firstChild);
  }
  if (!away && tr.from > fillTo) {
    // The rest of the window is built a few items at a time, each slice capped at SLICE_MS, so typing and scrolling never wait on it.
    const slice = () => {
      if (gen !== renderGen || transcript(tkey()) !== tr) return; // another chat was opened meanwhile
      const f = document.createDocumentFragment(), t0 = performance.now();
      let from = tr.from;
      while (from > fillTo && (from === tr.from || performance.now() - t0 < SLICE_MS)) { from--; f.prepend(nodeFor(items[from], tr, true)); }
      tr.from = from;
      threadBusy();
      prependKeep(f);
      if (tr.from > fillTo) whenIdle(slice); else placeOlder(tr);
    };
    whenIdle(slice);
  } else placeOlder(tr);
}
/** Remember where the reader was in the chat being left. */
function rememberScroll() {
  const tr = state.transcripts.get(tkey());
  if (!tr || !tr.items.length) return;
  const sc = els.scroll;
  tr.scrollMem = scrollMemory({ scrollHeight: sc.scrollHeight, scrollTop: sc.scrollTop, clientHeight: sc.clientHeight, total: tr.items.length, from: tr.from });
}

// Take one item out of the transcript (a withheld draft that was never rewritten in place).
function removeItem(sessionId, it) {
  const tr = transcript(sessionId);
  const i = tr.items.indexOf(it);
  if (i >= 0) tr.items.splice(i, 1);
  if (it.node) it.node.remove();
}

// POST a message into the turn that is running (the agent reads it at its next step and answers it). false: hold it in the queue.
async function steerTurn(id, text) {
  if (!id || !text.trim()) return false;
  try {
    const r = await api(`/sessions/${encodeURIComponent(id)}/steer`, { method: "POST", body: JSON.stringify({ text }) });
    if (!r.ok) return false;
    const j = await r.json().catch(() => ({}));
    return !!j.ok;
  } catch { return false; }
}

// Rebuild transcript items from the server's saved history (same shapes the live stream produces).
function itemsFromHistory(events) {
  const items = [], byReceipt = new Map(), usage = { in: 0, out: 0, cost: 0 }, permById = new Map();
  let asst = null, model = "", afterRetract = false;
  for (const ev of events) {
    if (ev.type !== "gate" && ev.type !== "retract" && ev.type !== "usage") afterRetract = false;
    switch (ev.type) {
      case "user": asst = null; items.push({ kind: "user", text: ev.text, ...(ev.typed === false ? { typed: false } : {}), ...(ev.id ? { mid: ev.id } : {}), ...(ev.rid ? { rid: ev.rid } : {}), ...(ev.quote ? { quote: ev.quote } : {}), ...(ev.photos?.length ? { photos: ev.photos } : {}) }); break;
      case "thinking": {
        asst = null;
        const last = items[items.length - 1];
        if (last && last.kind === "think") last.text += ev.delta; else items.push({ kind: "think", text: ev.delta, done: true });
        break;
      }
      case "route": case "proof": case "handoff": break;
      case "text":
        if (!asst) { asst = { kind: "assistant", text: "", streaming: false, ...(ev.id ? { mid: ev.id } : {}), ...(ev.rid ? { rid: ev.rid } : {}) }; items.push(asst); }
        asst.text += ev.delta; break;
      case "retract": { // the withheld draft never shows in a saved chat; only the rewrite that replaced it does
        if (asst) items.splice(items.indexOf(asst), 1);
        asst = null; afterRetract = true; break;
      }
      case "aside": asst = null; items.push({ kind: "assistant", text: ev.text, streaming: false, aside: true }); break;
      case "toolStart": {
        asst = null;
        const it = { kind: "tool", receiptId: ev.receiptId, tool: ev.tool, args: ev.args, status: "run" };
        byReceipt.set(ev.receiptId, it); items.push(it); break;
      }
      case "toolEnd": { const it = byReceipt.get(ev.receiptId); if (it) { it.status = ev.ok ? "ok" : "fail"; it.preview = ev.preview; if (ev.file) it.file = ev.file; } break; }
      case "gate": asst = null; if (!afterRetract) items.push({ kind: "gate", verdict: ev.verdict, enforced: ev.enforced }); afterRetract = false; break;
      case "confirm": asst = null; items.push({ kind: "confirm", id: ev.id, tool: ev.tool, args: ev.args, reason: ev.reason, done: true }); break;
      case "permission": { asst = null; const it = permissionItem(ev); items.push(it); permById.set(ev.id, it); break; }
      case "permissionResolved": { const it = permById.get(ev.id); if (it) resolvePermission(it, ev); break; }
      case "notice": items.push({ kind: "notice", level: ev.level, text: ev.text, ...(ev.action ? { action: ev.action } : {}) }); break;
      case "exchange": asst = null; items.push({ kind: "exchange", exchangeId: ev.exchangeId, from: ev.from, to: ev.to, message: ev.message, reply: ev.reply, at: ev.at }); break;
      case "loop": { // the server keeps the newest snapshot per loop; a saved one that never finished (a restart) shows as stopped
        if (!ev.loop || !ev.loop.id) break;
        asst = null;
        const old = items.find((x) => x.kind === "loop" && x.loop.id === ev.loop.id);
        if (old) old.loop = ev.loop; else items.push({ kind: "loop", loop: ev.loop });
        break;
      }
      case "usage": usage.in += ev.usage.promptTokens; usage.out += ev.usage.completionTokens; usage.cost = ev.totalCostUsd; if (ev.model) model = ev.model; if (ev.context) usage.ctx = ev.context; break;
      case "done": asst = null; break; // a later assistant post (the voice agent writing into this chat) is its own message
      default: break;
    }
  }
  for (const it of items) if (it.kind === "tool" && it.status === "run") it.status = "fail";
  for (const it of items) if (it.kind === "loop" && !it.loop.done) it.loop = { ...it.loop, done: true, phase: "stopped", endedAt: it.loop.endedAt || Date.now() };
  for (const it of items) if (it.kind === "permission" && it.state === "pending") it.state = "gone"; // a finished transcript has no card still waiting
  return { items, usage, model };
}

// ---------- history: one cached, conditional read per chat ----------
// The last transcript the server sent for each chat (newest HIST_MAX kept). A chat that is already here paints at once on
// open and is only re-checked in the background; GET history carries an ETag, so an unchanged chat costs a 304.
const HIST_MAX = 12;
const hist = new Map();       // id -> { events, meta, run, etag }
const histFlight = new Map(); // id -> Promise: one request per chat at a time, shared by hover prefetch, a switch and the sync tick
function histPut(id, e) { lruPut(hist, id, e, HIST_MAX); }
function getHistory(id, { signal } = {}) {
  let p = histFlight.get(id);
  if (!p) {
    const prev = hist.get(id);
    p = (async () => {
      const res = await api(`/sessions/${encodeURIComponent(id)}/history`, prev?.etag ? { headers: { "if-none-match": prev.etag } } : {});
      if (res.status === 304 && prev) return prev;
      if (!res.ok) {
        // A thread someone shared with you, and they took you off it (or deleted it): it leaves your list and you land on a new chat.
        const row = state.openedRow;
        if ((res.status === 403 || res.status === 404) && row && row.id === id && row.shared) { sharedThreads.forget(id); hist.delete(id); if (state.currentId === id) { newSession(); notify("You no longer have access to that thread."); } }
        throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
      }
      const body = await res.json();
      if (body.shared) { const row = state.openedRow; if (row && row.id === id && row.shared) row.shared = { ...row.shared, role: body.shared.role, you: body.shared.you }; }
      const e = { events: body.events, meta: body.meta, run: body.run, archive: body.archive, etag: res.headers.get("etag") || "" };
      histPut(id, e);
      return e;
    })().finally(() => histFlight.delete(id));
    histFlight.set(id, p);
  }
  return raceAbort(p, signal);
}
/** Warm the cache for a chat the user is about to open (hover, focus, press, neighbours of the open one). */
function prefetchHistory(id) {
  if (!id || id === state.currentId || hist.has(id) || histFlight.has(id)) return;
  void getHistory(id).catch(() => { /* a failed prefetch only means the click fetches it */ });
}
function fillTranscript(tr, e) {
  const r = itemsFromHistory(e.events);
  tr.items.length = 0; tr.items.push(...r.items);
  tr.archive = e.archive;
  applyMeta(tr, e.meta);
  tr.usage = r.usage; if (r.model) tr.model = r.model;
}
// Bring a chat's transcript up to what the server holds. Returns true when the visible thread was rebuilt.
// Fills an empty transcript (first open, resume after a restart), picks up turns that happened elsewhere, and attaches to a
// reply still being written.
function reconcile(id, e) {
  const tr = transcript(id);
  if (!e || !Array.isArray(e.events) || state.busy.has(id)) return false;
  tr.pending = false;
  if (e.run && e.run.status === "running") { tr.appliedEtag = undefined; void attachRun(id, e.events); return true; } // a reply is still being written on the server
  if (tr.appliedEtag && tr.appliedEtag === e.etag && tr.items.length) return false; // nothing changed since the last look
  const empty = !tr.items.length;
  if (e.archive) tr.archive = e.archive;
  applyMeta(tr, e.meta); // reactions made on another device (or before a reload) show up even when no new message did
  const localUsers = tr.items.filter((x) => x.kind === "user").length;
  const { behind, dones, text } = transcriptBehind({ events: e.events, localUsers, lastDones: tr.syncDones, lastText: tr.syncText });
  tr.syncDones = dones;
  tr.syncText = text;
  tr.appliedEtag = e.etag || undefined;
  if (!empty && !behind) return false;
  if (empty && !e.events.length) { if (id === tkey()) renderThread(); return false; }
  // A user message that landed while this tab was idle (another device, MINDbots). Not the agent's chat_post.
  // First paint has no previous user lines, so newUserTexts returns [] and the old thread is not replayed into the call.
  for (const text of newUserTexts(tr.items.filter((x) => x.kind === "user").map((x) => x.text), e.events)) tellCall(id, { type: "user", text });
  const top = els.scroll.scrollTop, pinned = stick;
  fillTranscript(tr, e);
  if (id === tkey()) {
    renderThread();
    if (!empty && !pinned) els.scroll.scrollTop = top;
  }
  saveTranscriptSoon(id);
  return true;
}

// Pull in turns that happened outside this tab (a MINDbots reply run through /api/agent/turn, another device).
// Only the open conversation, only while it is idle here and the tab is visible; the server history is the truth.
let syncing = false;
async function syncCurrent() {
  const id = state.currentId;
  if (!id || syncing || document.hidden || state.busy.has(id) || !state.online) return;
  syncing = true;
  try {
    const e = await getHistory(id);
    if (id !== state.currentId || state.busy.has(id)) return;
    reconcile(id, e);
  } catch { /* offline or no saved history yet: try again on the next tick */ }
  finally { syncing = false; }
}
setInterval(syncCurrent, 4000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) syncCurrent(); });

function addItem(sessionId, it) {
  const tr = transcript(sessionId);
  tr.items.push(it);
  if (sessionId === tkey()) {
    if (tr.items.length === 1) els.thread.replaceChildren();
    els.thread.append(buildItem(it, tr));
    toBottom();
  }
  return it;
}

// ---------- message menu: react, reply, mark unread, copy, select, request id, report ----------
const enc = encodeURIComponent;
// The server's per-message extras (reactions, feedback) and unread marker, kept on the transcript and painted onto the messages.
function applyMeta(tr, meta) {
  if (!meta) return;
  tr.meta = meta;
  for (const it of tr.items) {
    if (it.kind !== "assistant" || !it.mid) continue;
    const next = meta.messages?.[it.mid]?.reactions || [];
    if (JSON.stringify(next) === JSON.stringify(it.reactions || [])) continue;
    it.reactions = next;
    if (it.node && !it.streaming) updateAssistant(it.node, it);
  }
}
// Messages streamed in this tab have no server id yet. Read the saved thread and match the two lists from the end (same kind, same words).
async function resolveIds(id) {
  const tr = transcript(id);
  if (!tr.items.some((x) => (x.kind === "assistant" || x.kind === "user") && !x.mid)) return true;
  try {
    const { events, meta, run } = await json(`/sessions/${enc(id)}/history`);
    if (run && run.status === "running") return false; // the saved thread stops before the turn still being written
    const srv = itemsFromHistory(events || []).items.filter((x) => x.kind === "assistant" || x.kind === "user");
    const loc = tr.items.filter((x) => x.kind === "assistant" || x.kind === "user");
    const norm = (t) => String(t || "").replace(/\s+/g, " ").trim();
    for (let i = 1; i <= Math.min(srv.length, loc.length); i++) {
      const a = srv[srv.length - i], b = loc[loc.length - i];
      if (a.kind !== b.kind || norm(a.text) !== norm(b.text)) break;
      if (!b.mid) { b.mid = a.mid; if (a.rid) b.rid = a.rid; }
    }
    applyMeta(tr, meta);
    saveTranscript(id);
    return true;
  } catch { return false; }
}
const itemOfNode = (node) => (node ? transcript(tkey()).items.find((x) => x.node === node) : undefined);
const replies = new Map(); // chat id -> the message being replied to { mid, text }
const chipEl = $("reply-chip"), chipText = $("reply-chip-text");
function paintReplyChip() {
  const q = replies.get(tkey());
  chipEl.hidden = !q;
  chipText.textContent = q ? q.text : "";
}
$("reply-chip-x").addEventListener("click", () => { replies.delete(tkey()); paintReplyChip(); els.input.focus(); });
const plain = (md) => String(md || "").replace(/```[a-z]*\n?/gi, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*`#]+/g, "");
const oneLine = (t, n) => { const x = plain(t).replace(/\s+/g, " ").trim(); return x.length > n ? x.slice(0, n - 1) + "…" : x; };

async function msgReact(it, emoji) {
  const id = state.currentId;
  if (!id || !it.mid) return;
  try {
    const r = await json(`/sessions/${enc(id)}/messages/${enc(it.mid)}/react`, { method: "POST", body: JSON.stringify({ emoji }) });
    it.reactions = r.reactions || [];
    const tr = transcript(id);
    if (tr.meta) { const m = (tr.meta.messages ||= {}); if (it.reactions.length || r.feedback) m[it.mid] = { reactions: it.reactions, ...(r.feedback ? { feedback: r.feedback } : {}) }; else delete m[it.mid]; }
    if (it.node) updateAssistant(it.node, it);
    saveTranscript(id);
    if (r.feedback && (emoji === "👍" || emoji === "👎")) menu.toast("Thanks, Daebot will learn from this");
  } catch (e) { if (e.message !== "unauthorized") menu.toast(`Could not react: ${e.message}`); }
}
function setUnreadLocal(id, unread) {
  for (const list of [state.sessions, bots.threads(), ...bots.cached()]) for (const r of list) if (r.id === id) { if (unread) r.unread = true; else delete r.unread; }
  renderSessions(); bots.renderList();
}
async function msgUnread(it) {
  const id = state.currentId;
  if (!id || !it.mid) return;
  try {
    await json(`/sessions/${enc(id)}`, { method: "PATCH", body: JSON.stringify({ unreadFrom: it.mid }) });
    setUnreadLocal(id, true);
    menu.toast("Marked as unread");
  } catch (e) { if (e.message !== "unauthorized") menu.toast(`Could not mark unread: ${e.message}`); }
}
async function clearUnread(s) {
  if (!s.unread) return;
  setUnreadLocal(s.id, false);
  try { await api(`/sessions/${enc(s.id)}`, { method: "PATCH", body: JSON.stringify({ unreadFrom: null }) }); } catch { /* the next list refresh shows the truth */ }
}
async function openMessageMenu(node, point) {
  const id = state.currentId;
  const it = itemOfNode(node);
  if (!id || !it || it.kind !== "assistant" || it.streaming || state.busy.has(id) && !it.mid) return menu.toast("Daebot is still replying");
  if (!it.mid && !(await resolveIds(id))) return menu.toast("Could not open the menu, try again in a moment");
  if (!it.mid) return menu.toast("Could not open the menu for this message");
  menu.open({
    node, point, reactions: it.reactions || [],
    act: {
      react: (e) => msgReact(it, e),
      reply: () => { replies.set(id, { mid: it.mid, text: oneLine(it.text, 160), full: it.text }); paintReplyChip(); els.input.focus(); },
      unread: () => msgUnread(it),
      copy: async () => menu.toast((await copyText(it.text)) ? "Copied" : "Could not copy"),
      select: () => { if (menu.phone() || matchMedia("(pointer: coarse)").matches) menu.selectSheet(it.text); else menu.selectDesktop(node); },
      copyId: async () => menu.toast(it.rid ? ((await copyText(it.rid)) ? "Request ID copied" : "Could not copy") : "No request ID for this message"),
      report: async (reason, comment) => {
        try {
          await json(`/sessions/${enc(id)}/messages/${enc(it.mid)}/report`, { method: "POST", body: JSON.stringify({ reason, ...(comment ? { comment } : {}) }) });
          it.reactions = [...new Set([...(it.reactions || []).filter((x) => x !== "👍"), "👎"])];
          if (it.node) updateAssistant(it.node, it);
          menu.toast("Thanks, reported");
          return true;
        } catch (e) { if (e.message !== "unauthorized") menu.toast(`Could not send the report: ${e.message}`); return false; }
      },
    },
  });
}
const menu = initMessageMenu({ h, icon, host: els.thread, pick: (n) => (n && itemOfNode(n) ? n : null), onRequest: (node, point) => { void openMessageMenu(node, point); } });

// ---------- header / sessions ----------
// The row of a chat: the plain list, the selected bot's threads, any bot's cached thread list, or the row that was just clicked
// (a thread opened from a bot list that is not the selected one is in none of the lists until they refresh).
function metaById(id) {
  return state.sessions.find((s) => s.id === id) || bots.threads().find((s) => s.id === id)
    || bots.cached().reduce((hit, list) => hit || list.find((s) => s.id === id), undefined)
    || (state.openedRow && state.openedRow.id === id ? state.openedRow : undefined);
}
function currentMeta() { return metaById(state.currentId); }
function renderHeader() {
  const meta = currentMeta();
  const bot = state.curBot ? bots.bot(state.curBot) : null;
  if (isRenaming()) return;
  els.title.textContent = meta ? meta.title || "Untitled" : bot ? "New thread" : "New session";
  const shared = meta && meta.shared;
  els.title.classList.toggle("renamable", !!meta && !shared);
  els.title.title = meta && !shared ? "Click to rename" : "";
  els.subtitle.textContent = shared
    ? [`Shared by ${shared.owner.label || shared.owner.username}`, shared.botName, roleHint(shared.role)].filter(Boolean).join(" · ")
    : meta
    ? [bot && bot.name, meta.peer && peerLabel(meta.peer, bots.bots()), `${meta.surface}${meta.live ? " · live" : ""}`].filter(Boolean).join(" · ")
    : bot ? `${bot.name} · Not started` : "Not started";
  const u = transcript(tkey()).usage;
  els.usage.hidden = !(u.in || u.out || u.cost);
  els.usageTokens.textContent = `${fmtTok(u.in)} in / ${fmtTok(u.out)} out`;
  els.usageCost.textContent = fmtCost(u.cost);
  ctxMeter?.set(u.ctx || null);
  const tm = transcript(tkey()).model || state.model; els.usage.title = tm ? `Model: ${tm}` : "";
  models.setServed(transcript(tkey()).model || "");
  models.setPinned(bot && bot.model ? bot.model : ""); // a bot thread whose bot has its own model: the badge shows it, locked
  bots.sync();
  setBusyUi();
  chatMode?.render();
  // A thread shared with you as view only: the box says so and does not take words. (Everything else about it works like any chat.)
  const viewOnly = !!shared && shared.role === "viewer";
  els.input.disabled = viewOnly;
  els.input.placeholder = viewOnly ? "You can read this thread but not post in it" : craftOn(craftStore, tkey()) ? CRAFT_PLACEHOLDER : CHAT_PLACEHOLDER;
  craftSwitch?.render();
  els.composer.classList.toggle("view-only", viewOnly);
}
// Messages sent while Dae is working wait here (per chat) and go out in order, one per turn, when Dae finishes (drainQueue).
// Each one also has Send now (stops the running turn first), Copy, and remove. Kept in sessionStorage so a reload does not drop them.
var QKEY = "daebot.queue";
// A queued message is { text, photos: [{ name, dataUrl, width, height }], lost }. Photos stay in memory; a reload restores them only
// while they fit the sessionStorage budget (packQueue), and says how many it could not keep.
var queue = (() => { try { return normQueue(JSON.parse(sessionStorage.getItem(QKEY) || "{}")); } catch { return {}; } })();
function saveQueue() {
  try {
    const { json, dropped } = packQueue(queue);
    sessionStorage.setItem(QKEY, json);
    if (dropped) photos.say(`Queued photos are too big to keep across a reload; ${dropped} will be lost if you reload now.`);
  } catch { /* private mode */ }
}
function queueFor(key) { if (!queue) queue = {}; return queue[key]; }
function enqueue(key, text, attached = [], quote) { (queue[key] ||= []).push({ text: text.trim(), photos: attached, lost: 0, ...(quote ? { quote } : {}) }); saveQueue(); renderQueue(); }
// Send one queued message now. If Dae is still working, the server stops that turn and runs this message in its place
// (send with interrupt: true): one request, no polling, no "did not stop in time".
var queueSendWanted = null;
var turnEnded = new Map(); // chat key -> resolve functions waiting for this tab's stream of that chat to finish
function whenStreamEnds(key, ms) {
  if (!state.busy.has(key)) return Promise.resolve();
  return new Promise((resolve) => { const t = setTimeout(resolve, ms); (turnEnded.get(key) || turnEnded.set(key, new Set()).get(key)).add(() => { clearTimeout(t); resolve(); }); });
}
function streamEnded(key) { const s = turnEnded.get(key); if (!s) return; turnEnded.delete(key); for (const f of s) f(); }
async function sendQueued(i) {
  const key = tkey(), q = queueFor(key);
  if (!q || !q[i]) return;
  const item = q.splice(i, 1)[0];
  if (!q.length) delete queue[key];
  saveQueue(); renderQueue();
  if (!state.busy.has(key)) return sendMessage(item.text, item.photos, item.quote);
  queueSendWanted = { key, item }; // holds the queue (drainQueue) while the running turn is being replaced
  try {
    await abortTurn(); // returns once the server has let go of the turn
    await whenStreamEnds(key, 3000); // this tab's stream of the stopped turn has closed, so its cleanup cannot clear the new turn
  } finally { queueSendWanted = null; }
  return sendMessage(item.text, item.photos, item.quote, { interrupt: true });
}
// The turn in this chat ended: send the next queued message. Runs after the turn's own cleanup, never while a Send now is pending.
function drainQueue(key) {
  setTimeout(() => {
    if (key !== tkey() || state.busy.has(key) || queueSendWanted) return;
    const q = queueFor(key);
    if (!q || !q.length) return;
    const item = q.shift();
    if (!q.length) delete queue[key];
    saveQueue(); renderQueue();
    sendMessage(item.text, item.photos, item.quote);
  }, 0);
}
function renderQueue() {
  let box = document.getElementById("queue");
  const q = queueFor(tkey()) || [];
  if (!box) { box = document.createElement("div"); box.id = "queue"; box.className = "queue"; (els.attachNote || els.composer).before(box); }
  box.replaceChildren();
  box.hidden = !q.length;
  q.forEach((it, i) => {
    const t = it.text;
    const row = h("div", "queue-item");
    row.append(h("span", "queue-tag", `Queued ${i + 1}`));
    if (it.photos.length) row.append(photos.mini(it.photos));
    const label = queueLabel(it) + (it.lost ? ` (${it.lost} photo${it.lost === 1 ? "" : "s"} not kept after the reload)` : "");
    const lbl = h("span", "queue-text", label); lbl.title = t; row.append(lbl); // full text on hover; the row stays one line
    const send = h("button", "btn-quiet queue-btn", "Send now"); send.type = "button";
    send.title = state.busy.has(tkey()) ? "Stop what Dae is doing and send this now" : "Send this message";
    send.onclick = () => { sendQueued(i); };
    const copy = h("button", "btn-quiet queue-btn", "Copy"); copy.type = "button"; copy.title = "Copy this message"; copy.hidden = !t.trim();
    copy.onclick = async () => { try { await writeClipboard(t); copy.textContent = "Copied"; setTimeout(() => { copy.textContent = "Copy"; }, 1200); } catch { els.input.value = t; grow(); els.input.focus(); } };
    const x = h("button", "btn-quiet queue-x", "×"); x.type = "button"; x.title = "Remove from queue"; x.setAttribute("aria-label", "Remove queued message");
    x.onclick = () => { q.splice(i, 1); if (!q.length) delete queue[tkey()]; saveQueue(); renderQueue(); };
    row.append(send, copy, x); box.append(row);
  });
}
function setBusyUi() {
  const busy = state.busy.has(tkey());
  els.btnSend.hidden = false; els.btnStop.hidden = !busy; // Send stays: while busy it queues
  els.btnSend.setAttribute("aria-label", busy ? "Queue message" : "Send"); els.btnSend.title = busy ? "Queue: sends when Dae finishes" : "Send";
  renderQueue();
  workingSignal(state.busy.size > 0);
}

// "Still working" signal: while any turn is in flight the sidebar M thinks and the tab favicon shows a slowly breathing
// LED dot, so a long turn never looks idle. Back to the plain icon the moment every turn ends.
var favTimer = 0, favImg = null, favLinks = null, favOrig = null; // var, not let: setBusyUi may run before this line
function workingSignal(on) {
  if (!favLinks) { favLinks = [...document.querySelectorAll('link[rel="icon"]')]; favOrig = favLinks.map((l) => l.href); }
  const bot = document.querySelector("m-bot.brand-bot");
  if (bot) { if (on) { if (bot.mood === "idle") bot.mood = "think"; } else if (bot.mood === "think") bot.mood = "idle"; }
  if (on === !!favTimer) return;
  if (!on) { clearInterval(favTimer); favTimer = 0; favLinks.forEach((l, i) => { l.href = favOrig[i]; }); return; }
  const c = document.createElement("canvas"); c.width = c.height = 32;
  const g = c.getContext("2d");
  if (!g) return;
  if (!favImg) { favImg = new Image(); favImg.src = favOrig[0] || "/brand/favicon-32.png"; }
  const t0 = performance.now();
  favTimer = setInterval(() => {
    const t = (performance.now() - t0) / 1000;
    const a = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 3.2)); // slow breathe
    g.clearRect(0, 0, 32, 32);
    if (favImg.complete && favImg.naturalWidth) g.drawImage(favImg, 0, 0, 32, 32);
    g.beginPath(); g.arc(25, 25, 6.5, 0, Math.PI * 2); g.fillStyle = "#0c0b0a"; g.fill();
    g.beginPath(); g.arc(25, 25, 4.5, 0, Math.PI * 2); g.fillStyle = `rgba(255, 90, 82, ${a.toFixed(2)})`; g.fill();
    const url = c.toDataURL("image/png");
    favLinks.forEach((l) => { l.href = url; });
  }, 250);
}
// Home-environment groups: collapsed state is remembered per device (localStorage); the pinned section is never collapsed.
const collapsedEnvs = parseCollapsed(store.get("localStorage", COLLAPSE_KEY));
function toggleEnv(id) {
  if (collapsedEnvs.has(id)) collapsedEnvs.delete(id); else collapsedEnvs.add(id);
  store.set("localStorage", COLLAPSE_KEY, serializeCollapsed(collapsedEnvs));
  renderSessions(); bots.renderList();
}
// Rename a place (a computer, a server, MIND Cloud): kept on the account, so the web, the phone and every desktop show the same name.
async function renameEnv(env, name) {
  await json("/envs/rename", { method: "POST", body: JSON.stringify({ id: env.id, name }) });
  await refreshSessions(); // new names in the sessions list, and the bots list when that view is open
}
const rowMenu = createRowMenu({ h, icon });
function envFor(row) { const g = groupByEnv([row], state.envs); return g.envOf(row); }
/** What the row menu needs for a session or bot thread: its Remote state comes from the bot that owns it. */
function sessionSpec(s) {
  const bot = s.bot ? bots.bot(s.bot) : null;
  const env = envFor(s), local = !!env && env.kind !== "cloud";
  // A session on ANOTHER computer can be moved to the one this window is on (a computer's own window only: daebot.live is not a computer).
  const away = local && !state.hosted && env.current === false;
  return { name: s.title || "Untitled", pinned: !!s.pinnedAt, share: !s.shared && !s.peer, remote: bot ? bots.remoteSpec(bot) : { state: local ? "on" : "off", where: local ? env.name : "", ...(away ? { moveHere: true } : {}) } };
}
function sessionActions(s) {
  return {
    settings: () => { if (s.bot) { bots.ensureLoaded().then(() => bots.openSettings(s.bot)); return; } openSessionSettings({ s, env: envFor(s), h, icon, ago, onRename: (t) => renameThread(s, t), onHome: (on) => setSessionHome(s, on) }); },
    pin: () => pinSession(s, !s.pinnedAt),
    share: () => sharedThreads.openShare(s),
    delete: () => deleteSession(s),
    remote: (on) => { if (s.bot) bots.setRemote(s.bot, on); else setSessionHome(s, on); },
    movehere: () => { if (s.bot) bots.moveHere(s.bot); else setSessionHome(s, true); },
  };
}
/**
 * Choose where a session runs: on a computer (on) or in MIND Cloud (off, the standard). Saved with the session, so it follows every device.
 * Resolves to what the server answered ({ ok, home, env, queued? }) or null when it said no (the reason is shown).
 */
async function setSessionHome(s, on) {
  try {
    const r = await api(`/sessions/${encodeURIComponent(s.id)}`, { method: "PATCH", body: JSON.stringify({ home: on ? "local" : "cloud" }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) { notify(body.message || `Could not change where this session runs (${body.error || `HTTP ${r.status}`}).`); await refreshSessions(); return null; }
    for (const x of [state.sessions, bots.threads(), ...bots.cached()]) for (const row of x) if (row.id === s.id && body.env) row.env = body.env;
    renderSessions(); bots.renderList(); renderHeader();
    notify(on ? `This session now runs on ${body.env ? body.env.name : "a computer"}.` : "This session now runs in MIND Cloud.");
    return body;
  } catch (e) { if (e.message !== "unauthorized") notify(`Could not change where this session runs: ${e.message}`); return null; }
}
/** A button under a notice: "Move to MIND Cloud" (the computer is off: the thread continues in the cloud now) or "Run on this computer" (the cloud could not answer). */
async function noticeAction(it, btn) {
  const a = it.action;
  if (!a || btn.disabled) return;
  btn.disabled = true;
  const s = metaById(a.sessionId) || { id: a.sessionId };
  const r = await setSessionHome(s, a.kind === "run_here");
  if (!r) { btn.disabled = false; return; }
  btn.textContent = a.kind === "run_here" ? "Running on this computer" : "Moved to MIND Cloud";
  // The message that was waiting (or that the cloud could not answer) is sent again where the session now runs.
  const tr = transcript(a.sessionId);
  let text = (r.queued && r.queued[0]) || "", typed;
  if (!text) { for (let i = tr.items.length - 1; i >= 0; i--) if (tr.items[i].kind === "user") { text = tr.items[i].text || ""; break; } }
  if (text && a.sessionId === state.currentId) {
    for (let i = tr.items.length - 1; i >= 0; i--) if (tr.items[i].kind === "user" && tr.items[i].text === text) { const [gone] = tr.items.splice(i, 1); typed = gone.typed; if (gone.node) gone.node.remove(); break; }
    sendMessage(text, [], undefined, { typed });
  }
}
/** Pin or unpin a session or bot thread. Saved with the session (it follows every device); optimistic, rolled back on failure. */
async function pinSession(s, on) {
  const prev = s.pinnedAt;
  const apply = (v) => { for (const x of [state.sessions, bots.threads(), ...bots.cached()]) for (const r of x) if (r.id === s.id) { if (v) r.pinnedAt = v; else delete r.pinnedAt; } renderSessions(); bots.renderList(); };
  apply(on ? Date.now() : 0);
  try {
    const r = await api(`/sessions/${encodeURIComponent(s.id)}`, { method: "PATCH", body: JSON.stringify({ pinned: on }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
  } catch (e) { apply(prev || 0); if (e.message !== "unauthorized") notify(`Could not ${on ? "pin" : "unpin"} the session: ${e.message}`); }
}
function sessionRow(s, { pinned } = {}) {
  const b = h("button", "sess"); b.type = "button"; b.dataset.sid = s.id;
  if (s.id === state.currentId) b.setAttribute("aria-current", "true");
  if (s.unread) { b.classList.add("unread"); b.title = "Unread"; }
  const m = h("span", "sess-m");
  m.append(h("span", "", s.surface), h("span", "", "·"), h("span", "", ago(s.updatedAt)));
  if (s.live) { m.append(h("span", "", "·"), h("span", "live", s.busy ? "working" : "live")); }
  const t = h("span", "sess-t");
  if (pinned) { const pm = icon("i-pin"); pm.classList.add("sess-pin"); pm.setAttribute("aria-hidden", "true"); t.append(pm); }
  t.append(document.createTextNode(s.title || "Untitled"));
  b.append(t, m);
  b.addEventListener("click", () => selectSession(s, { userClick: true }));
  const row = h("div", "sess-row");
  b.addEventListener("dblclick", (e) => { e.preventDefault(); rowMenu.close(); renameRow(b, s); }); // inline rename stays on double-click
  row.append(b);
  rowMenu.attach(row, () => sessionSpec(s), sessionActions(s));
  return row;
}
function renderSessions() {
  if (isRenaming()) return; // an inline rename is open: the list is redrawn when it ends
  rowMenu.close();
  els.list.replaceChildren();
  const shown = generalSessions(state.sessions); // bot threads live under their bot, in the Bots view
  sharedThreads.renderInto(els.list, { current: state.currentId }); // threads other people shared with you
  if (!shown.length) { if (!sharedThreads.threads().length) els.list.append(h("div", "empty-side", "No sessions yet.")); return; }
  renderGroups(els.list, groupByEnv(shown, state.envs), { build: sessionRow, collapsed: collapsedEnvs, onToggle: toggleEnv, onRename: renameEnv, h, icon });
}
// Rename a thread (session or bot thread): PATCH the title, keep it in every cached copy, redraw. The server keeps it for good.
async function renameThread(s, title) {
  const prev = s.title;
  const apply = (t) => { for (const x of [state.sessions, bots.threads(), ...bots.cached()]) for (const r of x) if (r.id === s.id) r.title = t; renderSessions(); renderHeader(); bots.renderList(); };
  apply(title);
  try {
    const r = await api(`/sessions/${encodeURIComponent(s.id)}`, { method: "PATCH", body: JSON.stringify({ title }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
  } catch (e) { apply(prev); if (e.message !== "unauthorized") notify(`Could not rename the thread: ${e.message}`); }
}
function renameRow(btn, s) {
  editInline({ host: btn, current: s.title || "", onSave: (t) => renameThread(s, t), onEnd: () => { renderSessions(); bots.renderList(); } });
}
// The chat title in the header renames the open thread the same way.
function renameCurrent() {
  const meta = currentMeta();
  if (!meta || meta.shared) return; // only the owner names a shared thread
  editInline({ host: els.title, current: meta.title || "", className: "head-edit", onSave: (t) => renameThread(meta, t), onEnd: () => { renderHeader(); } });
}
// Delete a session for good: confirm (naming it), the server removes it and its messages, the list updates; if it was open, land on a new session.
async function deleteSession(s) {
  const t = sessionDeleteText(s.title);
  if (!(await confirmDialog(t))) return;
  try {
    const res = await api(`/sessions/${encodeURIComponent(s.id)}?purge=1`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
  } catch (e) { if (e.message !== "unauthorized") notify(`Could not delete the session: ${e.message}`); return; }
  state.transcripts.delete(s.id);
  hist.delete(s.id);
  try { sessionStorage.removeItem(`daebot:t:${s.id}`); } catch { /* none */ }
  const wasOpen = state.currentId === s.id;
  state.sessions = state.sessions.filter((x) => x.id !== s.id);
  if (wasOpen) { newSession(); }
  await refreshSessions();
}
// View-aware: the Sessions view lists plain sessions; the Bots view also refreshes the bots and the selected bot's threads.
// A bot thread can be open while the Sessions view shows, so its bot is kept fresh too.
const sharedThreads = createSharedThreads({
  json, h, icon, ago, notify: (t) => notify(t),
  onOpen: (row) => selectSession(row, { userClick: true }),
  onChange: () => { renderSessions(); },
});
async function refreshSessions() {
  void sharedThreads.refresh();
  try { const r = await json("/sessions"); state.sessions = r.sessions; state.envs = r.envs || state.envs; } catch { /* shown via connection state */ }
  if (bots.view() !== "sessions" || state.curBot) await bots.refresh(); // the Studio view lists the bots in the sidebar too
  renderSessions(); renderHeader();
}

// Opening a chat: paint what we already hold for it right away (memory, then this tab's saved copy, then the last server read),
// then check with the server in the background. The network is never on the path to the first frame.
let switchSeq = 0, switchCtl = null;
const resuming = new Map(); // chat id -> Promise: the server is bringing a saved chat back to life; a send waits for it
function markCurrentRows() {
  for (const b of document.querySelectorAll(".sess[aria-current]")) b.removeAttribute("aria-current");
  const cur = state.currentId;
  if (!cur) return;
  for (const b of document.querySelectorAll(".sess[data-sid]")) if (b.dataset.sid === cur) b.setAttribute("aria-current", "true");
}
function resumeSession(s, signal) {
  const p = (async () => {
    const { sessionId } = await json("/sessions", { method: "POST", signal, body: JSON.stringify({ surface: "web", title: s.title, resumeId: s.id, ...(s.bot ? { bot: s.bot } : {}) }) });
    s.live = true;
    for (const r of state.sessions) if (r.id === s.id) r.live = true;
    return sessionId;
  })().finally(() => { if (resuming.get(s.id) === p) resuming.delete(s.id); });
  resuming.set(s.id, p);
  return p;
}
async function selectSession(s, opts = {}) {
  if (xchg) xchg.close("nav"); // opening a session leaves any open agent exchange
  const seq = ++switchSeq;
  if (switchCtl) switchCtl.abort(); // the previous chat's resume / read stops; whatever it still returns is ignored below
  const ctl = switchCtl = new AbortController();
  const gone = () => seq !== switchSeq;
  closeSidebar();
  suggest.clear();
  rememberScroll();
  state.currentId = s.id;
  state.curBot = s.bot || "";
  state.openedRow = s;
  const tr = transcript(s.id);
  if (!tr.items.length && !s.shared) restoreTranscript(s.id); // this tab's saved copy of the thread (a shared thread is always read fresh: its names come from the server)
  const held = hist.get(s.id);
  if (!tr.items.length && held && !held.run) { fillTranscript(tr, held); tr.appliedEtag = undefined; }
  tr.pending = !tr.items.length; // nothing to show yet: a blank thread, not the "What should we work on?" card
  markCurrentRows(); bots.sync();
  renderThread();
  // Background: bring the saved chat back to life if needed, and read the server's copy. Both at once.
  const resume = s.live ? null : resumeSession(s, ctl.signal);
  const read = getHistory(s.id, { signal: ctl.signal });
  try {
    const e = await read;
    if (gone()) return;
    reconcile(s.id, e);
  } catch (err) {
    if (gone() || (err && (err.name === "AbortError" || err.message === "unauthorized"))) return;
    transcript(s.id).pending = false;
    if (!transcript(s.id).items.length) renderThread(); // no saved history: the session starts empty
  }
  if (resume) {
    try {
      const sid = await resume;
      if (gone()) return;
      if (sid !== s.id) { transcript(sid); state.currentId = sid; markCurrentRows(); }
      renderSessions(); bots.renderList(); // the row now reads "live"
    } catch (err) {
      if (gone() || (err && (err.name === "AbortError" || err.message === "unauthorized"))) return;
      return notify(`Could not resume: ${err.message}`);
    }
  }
  if (opts.userClick) await clearUnread(s); // opening the thread yourself reads it; a reload that lands back on it does not
  if (gone()) return;
  termPane.sync();
  simPane.sync();
  browserPane.sync();
  if (!els.drawer.hidden) loadViolations();
  whenIdle(() => { if (!gone()) { saveTranscriptSoon(state.currentId); prefetchNeighbors(); } });
}
// Hover, keyboard focus or the start of a press on a chat row: read that chat now, so the click that follows finds it in memory.
{
  let hoverT = 0;
  const sidOf = (ev) => (ev.target && ev.target.closest ? ev.target.closest(".sess[data-sid]") : null)?.dataset.sid;
  for (const root of [els.list, document.getElementById("bot-list")]) {
    if (!root) continue;
    root.addEventListener("pointerover", (ev) => { const id = sidOf(ev); if (!id) return; clearTimeout(hoverT); hoverT = setTimeout(() => prefetchHistory(id), 70); });
    root.addEventListener("pointerout", () => clearTimeout(hoverT));
    root.addEventListener("pointerdown", (ev) => { const id = sidOf(ev); if (id) prefetchHistory(id); });
    root.addEventListener("focusin", (ev) => { const id = sidOf(ev); if (id) prefetchHistory(id); });
  }
}
// Warm the chats on either side of the open one in the list, one at a time while the page is idle.
function prefetchNeighbors() {
  const rows = [...document.querySelectorAll(".sess[data-sid]")].map((b) => b.dataset.sid);
  const i = rows.indexOf(state.currentId);
  const near = (i < 0 ? rows.slice(0, 3) : [rows[i + 1], rows[i - 1], rows[i + 2], rows[i - 2]]).filter(Boolean);
  const next = () => { const id = near.shift(); if (!id) return; if (hist.has(id) || histFlight.has(id) || id === state.currentId) return next(); getHistory(id).catch(() => {}).finally(() => whenIdle(next)); };
  whenIdle(next);
}
function newSession() {
  if (xchg) xchg.close("nav");
  rememberScroll();
  closeSidebar();
  suggest.clear();
  state.currentId = null;
  state.curBot = "";
  state.transcripts.delete(DRAFT);
  renderSessions(); renderThread();
  termPane.sync();
  simPane.sync();
  browserPane.sync();
  els.input.focus();
}
// A new thread with one of the user's bots: a draft until the first message, like a new session.
function newBotThread(botId) {
  if (xchg) xchg.close("nav");
  rememberScroll();
  closeSidebar();
  suggest.clear();
  state.currentId = null;
  state.curBot = botId;
  state.transcripts.delete(DRAFT);
  renderSessions(); renderThread();
  bots.renderList();
  termPane.sync();
  simPane.sync();
  browserPane.sync();
  els.input.focus();
}
function notify(text) { addItem(tkey(), { kind: "notice", level: "warn", text }); }

// ---------- sending ----------
/**
 * Open a new, empty chat on the server. The one place that does it, so a new chat always carries the chosen model.
 * The server refusing that model (off the plan, gone from the list) starts the chat on the default and says so; any other
 * failure is reported, never answered by quietly dropping the model.
 */
async function openNewChat() {
  const body = { surface: "web", title: "New session", ...(state.curBot ? { bot: state.curBot } : {}) };
  const dm = models.defaultForNew();
  const res = await api("/sessions", { method: "POST", body: JSON.stringify(dm ? { ...body, model: dm } : body) });
  if (res.ok) return { sessionId: (await res.json()).sessionId };
  const why = (await res.json().catch(() => ({}))).error || `HTTP ${res.status}`;
  if (!dm || !modelRefused(res.status)) throw new Error(why);
  const { sessionId } = await json("/sessions", { method: "POST", body: JSON.stringify(body) });
  return { sessionId, notice: `${models.labelOf(dm)} is not available right now (${why}). This chat uses the default model.` };
}
let opening = null; // one in-flight session open, shared by the boot prewarm and the first send
async function ensureSession() {
  if (state.currentId) { const r = resuming.get(state.currentId); if (r) await r; return state.currentId; } // a saved chat must be live before it can take a message
  if (!opening) {
    opening = (async () => {
      const { sessionId, notice } = await openNewChat();
      // migrate draft transcript
      const draft = state.transcripts.get(DRAFT);
      if (draft && !state.transcripts.has(sessionId)) { state.transcripts.set(sessionId, draft); state.transcripts.delete(DRAFT); }
      state.currentId = sessionId;
      if (notice) notify(notice);
      simPane.sync();
      browserPane.sync();
      return sessionId;
    })().finally(() => { opening = null; });
  }
  return opening;
}

// ---------- server-owned runs: stream, re-attach, resume ----------
// A turn keeps running on the server when this connection drops (app closed, phone locked, tab closed, another session opened).
// readStream feeds one SSE response into ctx; pumpRun re-attaches with ?after=<last seq> until the run reports done.
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
async function readStream(res, ctx) {
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      const chunk = buf.slice(0, idx); buf = buf.slice(idx + 2);
      const lines = chunk.split("\n");
      const data = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
      if (!data) continue;
      let ev; try { ev = JSON.parse(data); } catch { continue; }
      const idl = lines.find((l) => l.startsWith("id:"));
      if (idl) { const n = Number(idl.slice(3)); if (n > ctx.seq) ctx.seq = n; }
      if (ev.type === "done") ctx.sawDone = true;
      ctx.handle(ev);
    }
  }
}
async function pumpRun(id, ctx, res) {
  let tries = 0;
  for (;;) {
    try { await readStream(res, ctx); tries = 0; } catch (e) { if (e && e.message === "unauthorized") throw e; }
    if (ctx.sawDone) return;
    for (;;) { // dropped before the run finished: it is still going on the server, so take it up again from where we stopped
      if (++tries > 30) throw new Error("Lost connection to the gateway.");
      await sleepMs(Math.min(500 * tries, 4000));
      try {
        const r = await api(`/sessions/${encodeURIComponent(id)}/events?after=${ctx.seq}`);
        if (r.status === 404) { ctx.lost = true; return; }
        if (r.ok) { res = r; setOnline(true); break; }
      } catch (e) { if (e && e.message === "unauthorized") throw e; setOnline(false); }
    }
  }
}
// Replace the visible transcript with the server's saved one (the truth after a restart or a lost run).
async function resyncFromServer(id) {
  try {
    const { events, meta } = await json(`/sessions/${encodeURIComponent(id)}/history`);
    if (!Array.isArray(events)) return;
    const tr = transcript(id), r = itemsFromHistory(events);
    tr.items.length = 0; tr.items.push(...r.items); tr.usage = r.usage; if (r.model) tr.model = r.model;
    applyMeta(tr, meta);
    if (id === tkey()) renderThread();
  } catch { /* offline: the next sync tick retries */ }
}
// Pick up a turn that is running on the server but not driven by this tab (reload, app reopened, another device).
const attached = new Set();
const drivers = createDrivers(); // which reader draws each chat: the newest one, never two
async function attachRun(id, baseEvents) {
  if (attached.has(id) || state.busy.has(id)) return;
  attached.add(id); state.busy.add(id);
  const tr = transcript(id), r = itemsFromHistory(baseEvents);
  tr.items.length = 0; tr.items.push(...r.items); tr.usage = r.usage; if (r.model) tr.model = r.model;
  if (id === tkey()) renderThread();
  setBusyUi();
  const ctx = {
    seq: 0, sawDone: false, lost: false, asst: null, tools: new Map(),
    handle(ev) {
      if (!drivers.owns(id, ctx)) return;
      if (ev.type === "user") { addItem(id, { kind: "user", text: ev.text, ...(ev.typed === false ? { typed: false } : {}), ...(ev.photos?.length ? { photos: ev.photos } : {}) }); if (ev.text) tellCall(id, { type: "user", text: ev.text }); return; }
      if (ev.type === "device_call") { void deviceCalls.handle(id, ev); return; } // the device runs it; the turn keeps streaming
      ctx.asst = onEvent(id, ev, ctx.asst, ctx.tools);
    },
  };
  drivers.claim(id, ctx);
  try {
    const res = await api(`/sessions/${encodeURIComponent(id)}/events?after=0`);
    if (res.ok) await pumpRun(id, ctx, res); else ctx.lost = true;
  } catch (e) { if (!e || e.message !== "unauthorized") ctx.lost = true; }
  finally {
    if (ctx.asst) { ctx.asst.streaming = false; if (ctx.asst.node) updateAssistant(ctx.asst.node, ctx.asst); }
    if (drivers.owns(id, ctx) && (ctx.lost || !ctx.sawDone)) await resyncFromServer(id);
    attached.delete(id);
    if (drivers.release(id, ctx)) { state.busy.delete(id); markInflight(id, false); } // a newer turn in this chat keeps its own busy mark
    void resolveIds(id); setBusyUi(); streamEnded(id);
    renderQueue();
    drainQueue(id);
    transcript(id).syncDones = undefined;
    transcript(id).syncText = undefined;
    saveTranscript(id); refreshSessions();
  }
}

// A message the person typed into the call's chat, forwarded to the open ElevenLabs socket.
// No-op until voiceChat exists (boot runs after that). Never called with the agent's own posts.
let tellCall = (_sessionId, _ev) => {};

// opts.typed false: the app wrote this text (a button), so MIND must not read it as the person's own words.
async function sendMessage(text, attached = [], quote, opts = {}) {
  text = text.trim();
  if (!text && !attached.length) return;
  suggest.onSend(text); // tells Dae whether the suggested replies were taken, edited or ignored, and clears them
  // Show the message immediately; opening a session can take several seconds while MIND boots.
  const startKey = tkey();
  const craft = craftOn(craftStore, startKey); // the composer's Chat | Craft switch for this chat, read before the chat gets its id
  const userItem = addItem(startKey, { kind: "user", text, ...(opts.typed === false ? { typed: false } : {}), ...(currentMeta()?.shared ? { mine: true } : {}), ...(quote ? { quote: { id: quote.mid, text: quote.text } } : {}), ...(attached.length ? { photos: attached.map((p) => ({ name: p.name, dataUrl: p.dataUrl, width: p.width, height: p.height, ...(p.kind === "document" ? { kind: "document" } : {}) })) } : {}) });
  voice.turnStart();
  const waiting = addItem(startKey, { kind: "notice", level: "info", text: opts.firstRun ? FIRST_RUN_WAITING : "Thinking…" });
  state.busy.add(startKey); setBusyUi(); stick = true; toBottom(true);
  const dropWaiting = () => {
    const t = transcript(tkey());
    const i = t.items.indexOf(waiting);
    if (i >= 0) t.items.splice(i, 1);
    if (waiting.node) waiting.node.remove();
  };
  let id;
  try { id = await ensureSession(); } catch (e) {
    state.busy.delete(startKey); setBusyUi(); dropWaiting();
    els.input.value = text; grow();
    if (attached.length && !photos.count()) photos.set(attached);
    return notify(`Could not start a session: ${e.message}`);
  }
  if (startKey !== id) { state.busy.delete(startKey); state.busy.add(id); moveCraft(craftStore, startKey, id); }
  // Before the SSE read: the send button. interrupt barges in only while the agent is speaking; "!" always does.
  if (text) tellCall(id, { type: "user", text, interrupt: true });
  markInflight(id, true); // a reload or reopen mid-reply lands back on this chat and picks the reply up
  refreshSessions();
  const tr = transcript(id);
  const meta = metaById(id);
  if (meta && (!meta.title || meta.title === "New session")) meta.title = text.slice(0, 60) || (attached.length ? "Photo" : meta.title);
  let first = true;
  const ctx = {
    seq: 0, sawDone: false, lost: false, asst: null, tools: new Map(),
    handle(ev) {
      if (!drivers.owns(id, ctx)) return; // another reader took this chat over: it draws the turn
      // The server stored the photos: remember their ids so the thumbnails can be loaded again after a reload.
      if (ev.type === "photos") { (userItem.photos || []).forEach((p, i) => { if (ev.photos?.[i]) p.id = ev.photos[i].id; }); return; }
      if (ev.type === "device_call") { void deviceCalls.handle(id, ev); return; } // the device runs it; the turn keeps streaming
      if (first && ev.type !== "usage") { first = false; dropWaiting(); }
      ctx.asst = onEvent(id, ev, ctx.asst, ctx.tools);
    },
  };
  drivers.claim(id, ctx);
  let refused = false; // the server turned the message away before any turn started
  try {
    const capabilities = [...calendarCapabilities()]; // ["apple_calendar"] inside the iPhone and Mac apps, [] anywhere else
    if (voice.spokenTurn && voice.spokenTurn()) capabilities.push("spoken"); // the answer will be heard: short, fast, one lookup
    if (craft) capabilities.push(CRAFT_CAP); // Craft: the server runs this message as a loop (bar 9) and streams the scorecard
    if (opts.firstRun) capabilities.push("first_run"); // the first request after setup: fast, read-only, answered in this chat (agent/src/first-run.ts)
    const body = { text, ...(opts.typed === false ? { typed: false } : {}), ...(opts.interrupt ? { interrupt: true } : {}), ...(quote ? { quote: { id: quote.mid, text: (quote.full || quote.text).slice(0, 600) } } : {}), ...(attached.length ? { photos: attached.map(({ name, dataUrl }) => ({ name, dataUrl })) } : {}), ...(capabilities.length ? { capabilities } : {}) };
    let res = await api(`/sessions/${encodeURIComponent(id)}/send`, { method: "POST", body: JSON.stringify(body) });
    if (res.status === 404 && (await res.clone().json().catch(() => ({}))).error === "no such session") {
      // The server dropped this empty chat (idle timeout or a restart) before anything was saved: nothing is lost, so start a fresh one and send there.
      const fresh = await openNewChat();
      const old = id; markInflight(old, false); markInflight(fresh.sessionId, true);
      if (state.currentId === old) state.currentId = fresh.sessionId;
      const t = state.transcripts.get(old);
      if (t && !state.transcripts.has(fresh.sessionId)) { state.transcripts.set(fresh.sessionId, t); state.transcripts.delete(old); }
      // The new chat is the busy one now. Without this the 4 s sync saw a running turn nobody was reading and attached a second reader (every answer twice).
      state.busy.delete(old); state.busy.add(fresh.sessionId);
      drivers.release(old, ctx); drivers.claim(fresh.sessionId, ctx);
      if (queue[old]) { queue[fresh.sessionId] = [...(queue[fresh.sessionId] || []), ...queue[old]]; delete queue[old]; saveQueue(); }
      moveCraft(craftStore, old, fresh.sessionId);
      setBusyUi();
      if (fresh.notice) addItem(fresh.sessionId, { kind: "notice", level: "warn", text: fresh.notice });
      id = fresh.sessionId;
      res = await api(`/sessions/${encodeURIComponent(id)}/send`, { method: "POST", body: JSON.stringify(body) });
    }
    if (res.status === 409) throw new Error("This session is busy with another turn.");
    if (!res.ok) { refused = true; throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`); }
    setOnline(true);
    // The turn runs on the server and keeps going if this connection drops; pumpRun re-attaches from the last event seen.
    await pumpRun(id, ctx, res);
  } catch (e) {
    if (e.message !== "unauthorized") { notify(e.message === "Failed to fetch" ? "Lost connection to the gateway." : e.message); if (e.message === "Failed to fetch") setOnline(false); }
    // A message with photos that the server refused (too big, wrong type, chat full) never reached Dae: take it back out of the
    // transcript and put the words and photos back in the composer so nothing is lost.
    if (refused && attached.length) {
      const t = transcript(id), i = t.items.indexOf(userItem);
      if (i >= 0) t.items.splice(i, 1);
      if (userItem.node) userItem.node.remove();
      if (!els.input.value.trim()) { els.input.value = text; grow(); }
      if (!photos.count()) photos.set(attached);
    }
  } finally {
    dropWaiting();
    const asst = ctx.asst;
    if (asst) { asst.streaming = false; if (asst.node) updateAssistant(asst.node, asst); }
    const mine = drivers.release(id, ctx);
    if (mine) { state.busy.delete(id); markInflight(id, false); } // a newer turn in this chat keeps its own busy mark
    setBusyUi(); streamEnded(id);
    renderQueue();
    if (mine && ctx.lost) await resyncFromServer(id); // the run is gone from the server (restart): show what it saved, including the interrupted note
    transcript(id).syncDones = undefined; // this tab just ran the turn itself: re-baseline instead of re-rendering it
    transcript(id).syncText = undefined;
    saveTranscript(id);
    void resolveIds(id); // so the message menu works on this turn without a wait
    refreshSessions();
    if (!els.drawer.hidden) loadViolations(); else refreshViolCount();
    board.refresh();
    if (id === state.currentId || id === tkey()) voice.turnDone(answerText(transcript(id), userItem));
    else voice.turnDone("");
    if (id === state.currentId) suggest.load(id); // drafts what the user will probably say next, if the reply waits on them
    drainQueue(id); if (startKey !== id) drainQueue(startKey); // the next queued message goes out now
  }
}

// Remember which chat has a reply being written (tab: sessionStorage; app/browser closed: localStorage), so reopening lands on it.
function markInflight(id, on) {
  try {
    if (on) {
      sessionStorage.setItem("daebot:current", id); sessionStorage.setItem("daebot:bot", state.curBot || "");
      localStorage.setItem("daebot:inflight", JSON.stringify({ id, bot: state.curBot || "" }));
    } else {
      const cur = JSON.parse(localStorage.getItem("daebot:inflight") || "null");
      if (cur && cur.id === id) localStorage.removeItem("daebot:inflight");
    }
  } catch { /* storage unavailable */ }
}

// The assistant text of one turn: every assistant block after that turn's user message.
function answerText(tr, userItem) {
  // What the turn finally said: after the last message the user sent into it (a steer lands mid-turn), without the quick asides already spoken.
  let i = tr.items.indexOf(userItem);
  for (let k = tr.items.length - 1; k > i; k--) if (tr.items[k].kind === "user") { i = k; break; }
  return tr.items.slice(i < 0 ? 0 : i + 1).filter((x) => x.kind === "assistant" && !x.aside).map((x) => x.text).join("\n\n");
}

// Keep the visible conversation across reloads (this browser tab only).
const TLRU_KEY = "daebot:tlru", TLRU_MAX = 14;
// The saved copies are kept for the TLRU_MAX most recently used chats; when storage is full the oldest go first.
function touchTranscriptLru(id, drop) {
  let order = [];
  try { order = JSON.parse(sessionStorage.getItem(TLRU_KEY) || "[]").filter((x) => typeof x === "string" && x !== id); } catch { order = []; }
  if (!drop) order.push(id);
  while (order.length > TLRU_MAX) { try { sessionStorage.removeItem(`daebot:t:${order.shift()}`); } catch { /* none */ } }
  try { sessionStorage.setItem(TLRU_KEY, JSON.stringify(order)); } catch { /* none */ }
  return order;
}
function saveTranscript(id) {
  try {
    // Photo data never goes into sessionStorage (it would fill it); a photo is shown again from the server by its id.
    const items = transcript(id).items.filter((it) => it.kind !== "notice" || it.level === "warn").map(({ node, parts, ...rest }) => (rest.photos ? { ...rest, photos: rest.photos.map(({ dataUrl, ...p }) => p) } : rest));
    const val = JSON.stringify(items.slice(-200)), key = `daebot:t:${id}`;
    try { sessionStorage.setItem(key, val); }
    catch { // full: drop the oldest saved chats until it fits
      for (const old of touchTranscriptLru(id, true)) { try { sessionStorage.removeItem(`daebot:t:${old}`); sessionStorage.setItem(key, val); break; } catch { /* next */ } }
    }
    touchTranscriptLru(id);
    if (id === state.currentId) { // "the chat to reopen" is the one on screen, not whichever finished last in the background
      sessionStorage.setItem("daebot:current", id);
      sessionStorage.setItem("daebot:bot", state.curBot || "");
    }
  } catch { /* storage unavailable: transcript stays in memory */ }
}
const saveQueued = new Set();
/** saveTranscript off the click path: serialising a long chat is work the reader should not wait for. */
function saveTranscriptSoon(id) {
  if (saveQueued.has(id)) return;
  saveQueued.add(id);
  whenIdle(() => { saveQueued.delete(id); saveTranscript(id); });
}
function restoreTranscript(id) {
  try {
    const raw = sessionStorage.getItem(`daebot:t:${id}`);
    if (!raw) return false;
    const tr = transcript(id);
    if (tr.items.length) return true;
    for (const it of JSON.parse(raw)) tr.items.push(it);
    return true;
  } catch { return false; }
}

const pendingPaint = new Set();
function paintAssistant(it) {
  if (pendingPaint.has(it)) return;
  pendingPaint.add(it);
  requestAnimationFrame(() => { pendingPaint.delete(it); if (it.node) { updateAssistant(it.node, it); toBottom(); } });
}

function onEvent(id, ev, asst, toolByReceipt) {
  const tr = transcript(id);
  switch (ev.type) {
    case "thinking": {
      if (asst) { asst.streaming = false; paintAssistant(asst); }
      let th = tr.curThink;
      if (!th || th.done) { th = addItem(id, { kind: "think", text: "", done: false }); tr.curThink = th; }
      th.text += ev.delta; paintThink(th);
      return null; // the answer that follows is a new block
    }
    case "route": return asst; // the router's decision shows on the board's proof card
    case "proof": case "handoff": board.poke(); return asst;
    case "text":
      closeThink(tr);
      if (asst && asst.revising) { asst.text = ""; asst.revising = false; tr.revising = null; } // the rewrite takes the same bubble
      if (!asst) asst = addItem(id, { kind: "assistant", text: "", streaming: true });
      asst.text += ev.delta; paintAssistant(asst);
      return asst;
    case "retract": {
      // A gate withheld the draft that just streamed: keep the bubble, dimmed, and let the rewrite stream into it (no flash, no note).
      if (!asst) return null;
      asst.revising = true; asst.streaming = true; paintAssistant(asst);
      tr.revising = asst;
      return asst;
    }
    case "aside": { // the orchestrator's quick natural-language line while tools run
      if (asst && asst.revising) { removeItem(id, asst); tr.revising = null; asst = null; }
      if (asst) { asst.streaming = false; paintAssistant(asst); }
      addItem(id, { kind: "assistant", text: ev.text, streaming: false, aside: true });
      if (id === state.currentId) { try { voice.speakAside(ev.text); } catch { /* voice not ready yet */ } }
      return null;
    }
    case "steer": { // a message the user sent while the turn ran: it joins the thread here, and the answer continues below it
      if (asst && asst.revising) { removeItem(id, asst); tr.revising = null; asst = null; }
      if (asst) { asst.streaming = false; paintAssistant(asst); }
      if (!(ev.id && tr.items.some((x) => x.mid === ev.id))) addItem(id, { kind: "user", text: ev.text, mine: true, ...(ev.id ? { mid: ev.id } : {}) });
      return null;
    }
    case "toolStart": {
      closeThink(tr);
      if (asst && asst.revising) { removeItem(id, asst); tr.revising = null; asst = null; }
      if (asst) { asst.streaming = false; paintAssistant(asst); }
      const it = addItem(id, { kind: "tool", receiptId: ev.receiptId, tool: ev.tool, args: ev.args, status: "run" });
      toolByReceipt.set(ev.receiptId, it);
      if (ev.tool === "terminal" && id === state.currentId) termPane.noteTool();
      if (ev.tool === "simulator" && id === state.currentId) simPane.noteTool();
      if (ev.tool === "browser" && id === state.currentId) browserPane.noteTool();
      // Daebot showed something on the canvas: bring the Workspace up on it.
      if (ev.tool === "canvas_show" && id === state.currentId && canvas) canvas.sync(id, transcript(id).items, true);
      // A bot asked for a voice chat: open it on this screen (only the window showing this very thread, never a replay of a finished turn).
      if (ev.tool === "start_voice_agent" && id === state.currentId && state.busy.has(id) && !voiceChat.active()) void voiceChat.start(typeof (ev.args || {}).prompt === "string" ? ev.args.prompt : undefined);
      return null; // text after a tool starts a new block
    }
    case "toolEnd": {
      const it = toolByReceipt.get(ev.receiptId);
      if (it) { it.status = ev.ok ? "ok" : "fail"; it.preview = ev.preview; if (it.parts) refreshTool(it); }
      // It opened a real file: the row becomes the file's card, and the Workspace comes up on it.
      if (it && ev.ok && ev.file) {
        it.file = ev.file;
        if (it.node) { const was = it.node, card = buildTool(it); for (const [k, v] of Object.entries(was.dataset)) card.dataset[k] = v; was.replaceWith(card); it.node = card; }
        if (id === state.currentId && canvas) canvas.sync(id, transcript(id).items, true);
      }
      // Daebot changed a map, a document or a repo in the user's MIND: the open Maps / Docs / Code tab shows it at once.
      if (/^mind_(maps|docs|repos)$/.test(ev.tool) && ev.ok && id === state.currentId && mindWork) mindWork.noteTool(ev.tool);
      if (ev.tool === "workflow" && ev.ok && id === state.currentId && workflowsTab) workflowsTab.noteTool();
      // Daebot proposed an MCP server: put the consent card in the thread (only the card's Connect button can connect it).
      if (ev.tool === "terminal" && id === state.currentId) termPane.noteTool();
      if (ev.tool === "simulator" && id === state.currentId) simPane.noteTool();
      if (ev.tool === "browser" && id === state.currentId) browserPane.noteTool();
      if (ev.tool === "task_board") board.poke(); // the board changed: refresh it if it is open
      if (ev.tool === "bot_manage") bots.refresh(); // Daebot just made, changed or deleted a bot: the Bots tab shows it without a reload
      // Daebot put an Authorize card for a MIND app in the chat (the click on it is the only thing that connects anything).
      if (ev.tool === "mcp_connect" && ev.ok && it && it.args && it.args.action === "connect_app" && typeof it.args.provider === "string") addItem(id, { kind: "appcard", provider: it.args.provider.trim().toLowerCase() });
      if (ev.tool === "mcp_connect" && ev.ok) mcp.newPending().then((ps) => { for (const p of ps) addItem(id, { kind: "mcp", pending: p }); }).catch(() => {});
      return asst;
    }
    case "gate":
      if (tr.revising && tr.revising === asst) return asst; // the gate behind a pulled draft: the rewrite says it, no card
      if (asst) { asst.streaming = false; paintAssistant(asst); }
      addItem(id, { kind: "gate", verdict: ev.verdict, enforced: ev.enforced });
      return null;
    case "confirm":
      if (asst) { asst.streaming = false; paintAssistant(asst); }
      addItem(id, { kind: "confirm", id: ev.id, tool: ev.tool, args: ev.args, reason: ev.reason });
      return null;
    case "permission": {
      board.poke(); // a card is waiting on the user: that session turns red on the board
      if (asst) { asst.streaming = false; paintAssistant(asst); }
      const it = addItem(id, permissionItem(ev));
      (tr.perms ||= new Map()).set(ev.id, it);
      return null;
    }
    case "permissionResolved": {
      const it = tr.perms && tr.perms.get(ev.id);
      if (it) { resolvePermission(it, ev); if (it.repaint) it.repaint(); }
      return asst;
    }
    case "notice":
      addItem(id, { kind: "notice", level: ev.level, text: ev.text, ...(ev.action ? { action: ev.action } : {}) });
      if (isFreeUsageUp(ev.text) && id === state.currentId) mindFree.freeUsageUp(); // MIND Free ran out: Upgrade or Continue with MIND Free
      return asst;
    case "exchange":
      if (asst) { asst.streaming = false; paintAssistant(asst); }
      addItem(id, { kind: "exchange", exchangeId: ev.exchangeId, from: ev.from, to: ev.to, message: ev.message, reply: ev.reply, at: ev.at });
      if (xchg) xchg.poke();
      return null;
    case "loop": { // a loop's newest snapshot: update its scorecard in place, or put one in the thread
      if (!ev.loop || !ev.loop.id) return asst;
      const it = tr.items.find((x) => x.kind === "loop" && x.loop.id === ev.loop.id);
      if (it) { it.loop = ev.loop; if (it.node && it.node.update) it.node.update(ev.loop); return asst; }
      if (asst) { asst.streaming = false; paintAssistant(asst); }
      addItem(id, { kind: "loop", loop: ev.loop });
      return null;
    }
    case "usage":
      tr.usage.in += ev.usage.promptTokens; tr.usage.out += ev.usage.completionTokens; tr.usage.cost = ev.totalCostUsd;
      if (ev.context) tr.usage.ctx = ev.context;
      if (ev.model) tr.model = ev.model;
      models.answered(id, id === state.currentId ? ev.model : "");
      if (id === tkey()) renderHeader();
      return asst;
    case "done":
      closeThink(tr);
      if (asst && asst.revising) { removeItem(id, asst); asst = null; }
      tr.revising = null;
      if (asst) { asst.streaming = false; paintAssistant(asst); }
      refreshPlan();
      if (ev.finalText) { // a live voice call on this chat hears what Daebot finished (not what it asked for itself: that comes back as the tool result)
        const lastUser = tr.items.filter((x) => x.kind === "user").pop();
        tellCall(id, { type: "daebot_done", text: ev.finalText, viaVoice: fromVoice(lastUser && lastUser.text) });
      }
      return null;
    default: return asst;
  }
}

async function abortTurn() {
  const id = state.currentId;
  if (!id || !state.busy.has(id)) return;
  try { await api(`/sessions/${encodeURIComponent(id)}/abort`, { method: "POST" }); } catch { /* the stream will report */ }
}

// ---------- reply from the task board ----------
// The session on screen takes the normal composer path (so the reply streams into the chat). Any other session is brought back
// live and gets the same POST /sessions/:id/send; the turn is server-owned, so we only wait for the server to accept it.
async function replyInto(id, text) {
  if (id === state.currentId) {
    if (state.busy.has(id)) { if (!(await steerTurn(id, text))) enqueue(id, text, []); return; }
    sendMessage(text, []);
    return;
  }
  const row = state.sessions.find((x) => x.id === id);
  const opened = await json("/sessions", { method: "POST", body: JSON.stringify({ surface: "web", title: row ? row.title : "", resumeId: id }) });
  const sid = opened.sessionId || id;
  if (text) tellCall(sid, { type: "user", text, interrupt: true });
  const res = await api(`/sessions/${encodeURIComponent(sid)}/send`, { method: "POST", body: JSON.stringify({ text, ...(calendarCapabilities().length ? { capabilities: calendarCapabilities() } : {}) }) });
  if (!res.ok) throw new Error(res.status === 409 ? "That session is busy right now. Try again in a moment." : (await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  try { await res.body?.cancel(); } catch { /* the run continues on the server */ }
  state.transcripts.delete(sid); // our copy is now behind the server's; reopening the session reloads it
  refreshSessions();
}

// ---------- violations drawer ----------
async function loadViolations() {
  const id = state.currentId;
  els.violList.replaceChildren();
  if (!id) { els.drawerNote.textContent = "Start a session to see kernel activity."; return; }
  try {
    const { violations } = await json(`/sessions/${encodeURIComponent(id)}/violations`);
    setViolCount(violations.length);
    els.drawerNote.textContent = violations.length
      ? `${violations.length} gate event${violations.length === 1 ? "" : "s"} in this session.`
      : "No violations. The kernel has had nothing to correct.";
    for (const v of violations.slice().reverse()) {
      const li = h("li", "viol");
      const top = h("div", "viol-top");
      top.append(h("span", "g", v.gate), h("span", "a", v.action), h("span", `m ${v.enforced ? "" : "shadow"}`, v.enforced ? "Enforced" : "Shadow"));
      const t = document.createElement("time"); t.textContent = new Date(v.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      li.append(top, h("p", "", v.reason), t);
      els.violList.append(li);
    }
  } catch (e) { els.drawerNote.textContent = `Could not load violations: ${e.message}`; }
  await loadLessons(id);
}
// The lesson drawer: what Daebot learned that is in play for this chat, with the reader's thumbs (helped / hurt, written to MIND).
async function loadLessons(id) {
  if (!els.lessonList) return;
  els.lessonList.replaceChildren();
  try {
    const { items, scope } = await json(`/sessions/${encodeURIComponent(id)}/lessons`);
    const list = Array.isArray(items) ? items : [];
    els.lessonNote.textContent = list.length
      ? `${list.length} lesson${list.length === 1 ? "" : "s"} in play${scope ? ` for ${scope}` : ""}. Thumbs tell Daebot whether one helped.`
      : "No lessons yet. Daebot files one when a turn teaches it something.";
    for (const it of list) {
      const li = h("li", `viol lesson ${it.status}`);
      const top = h("div", "viol-top");
      top.append(h("span", "g", `${it.type === "lesson" ? "L" : "S"}-${it.key}`), h("span", "a", it.status), h("span", "m", `${it.helped} helped · ${it.hurt} hurt`));
      const row = h("div", "lesson-votes");
      for (const [rating, label] of [["up", "👍 helped"], ["down", "👎 hurt"]]) {
        const b = h("button", "bd-act", label); b.type = "button"; b.dataset.rating = rating; b.dataset.key = it.key;
        b.addEventListener("click", async () => {
          b.disabled = true;
          try { await json(`/sessions/${encodeURIComponent(id)}/lessons`, { method: "POST", body: JSON.stringify({ key: it.key, rating }) }); await loadLessons(id); }
          catch (e) { notify(`Could not record that: ${e.message}`); b.disabled = false; }
        });
        row.append(b);
      }
      li.append(top, h("p", "", it.text), row);
      if (it.scope) li.append(h("div", "lesson-scope", `${it.scope}${Array.isArray(it.scopes) && it.scopes.length >= 2 ? " · promoted (helped in two places)" : ""}`));
      els.lessonList.append(li);
    }
  } catch (e) { els.lessonNote.textContent = `Could not load lessons: ${e.message}`; }
}
async function refreshViolCount() {
  if (!state.currentId) return setViolCount(0);
  try { setViolCount((await json(`/sessions/${encodeURIComponent(state.currentId)}/violations`)).violations.length); } catch { /* ignore */ }
}
function setViolCount(n) { els.violCount.hidden = n === 0; els.violCount.textContent = String(n); }
function toggleDrawer(open) {
  els.drawer.hidden = !open;
  els.btnViol.setAttribute("aria-expanded", String(open));
  if (open) { bots.closeDrawer(); board.close(); loadViolations(); }
}

// ---------- theme ----------
// The Studio Overview is a dark room: while it is open the whole window follows its light, and the person's own choice comes back after.
let stageLight = null, stageFlip = null;
function setStageLight(light, flip) { if (light === stageLight) return; stageLight = light; stageFlip = flip || null; applyTheme(store.get("localStorage", "mc_theme")); }
function applyTheme(t) {
  if (stageLight) t = stageLight;
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  const dark = effectiveDark();
  els.themeIc.firstElementChild.setAttribute("href", dark ? "#i-sun" : "#i-moon");
  try { window.daebotDesktop?.titleBar?.setTheme(dark); } catch { /* not the desktop app */ } // Windows/Linux window buttons follow the page
}
const effectiveDark = () => {
  const t = document.documentElement.dataset.theme;
  return t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
};
const toggleTheme = () => {
  const next = effectiveDark() ? "light" : "dark";
  store.set("localStorage", "mc_theme", next); if (stageLight) stageFlip?.(next); applyTheme(next);
};
els.btnTheme.addEventListener("click", toggleTheme);
$("btn-theme-side").addEventListener("click", toggleTheme); // phones: the top bar has no room for it
applyTheme(store.get("localStorage", "mc_theme"));
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme(store.get("localStorage", "mc_theme")));

// ---------- connection ----------
function renderConn() {
  // The model badge in the header is filled by brand.js from /health; this line stays plain.
  els.connText.textContent = state.online ? "Connected" : "Gateway offline";
}
function setOnline(on) {
  if (state.online === on) return;
  state.online = on;
  els.connDot.className = `dot ${on ? "on" : "off"}`;
  renderConn();
  account?.setOnline(!!on);
}
// DAEBOT_BOTS_ENABLED: when the gateway says bots are off, the Sessions|Bots toggle is hidden and the sidebar stays on Sessions.
function applyBotsFlag(on) {
  const seg = document.getElementById("seg");
  if (seg) { seg.hidden = !on; seg.style.display = on ? "" : "none"; }
  if (!on && typeof bots !== "undefined" && bots.view() === "bots") bots.setView("sessions", { silent: true });
}
async function ping() {
  try {
    const r = await fetch("/health", { cache: "no-store" });
    setOnline(r.ok);
    if (r.ok) { const h = await r.json().catch(() => ({})); state.hosted = h.hosted === true; applyBotsFlag(h.bots === true); els.btnLogout.hidden = !state.hosted && !desktopBridge(); if (h.model !== state.model) { state.model = h.model || ""; renderConn(); models.setHealth(typeof state.model === "string" ? state.model : state.model.id || state.model.name || ""); } if (state.hosted && !state.who) showWho(); else if (!state.hosted && !state.who) showDesktopWho(); }
  } catch { setOnline(false); }
}

// Re-read the usage line after a turn (and whenever the account menu opens). The gateway holds the plan; MIND answers GET /usage.
function refreshPlan() { usage?.refresh(); }

// Desktop app: the shell exposes signOut(); the gateway answers /account with the MIND account the app signed in as.
function desktopBridge() { return typeof window.daebotDesktop?.signOut === "function" ? window.daebotDesktop : null; }
async function showDesktopWho() {
  try {
    const r = await api("/account");
    if (!r.ok) return;
    const me = await r.json().catch(() => ({}));
    if (!me.signedIn || !me.username) return;
    state.who = me.username; window.dispatchEvent(new Event("daebot:who"));
    account?.setIdentity({ username: me.username, owner: false, sub: "MIND account" });
    usage?.refresh();
  } catch { /* shown on the next ping */ }
}

// Desktop app: the shell checks for updates on launch and every hour and downloads in the background. The account menu shows
// "New update available" with a Restart button, and a "Check for updates" item (account.js).
function desktopUpdates() { const u = desktopBridge()?.updates; return u && typeof u.get === "function" ? u : null; }
function renderUpdate(s) { account?.setUpdate(s); }
async function initDesktopUpdates() {
  const u = desktopUpdates();
  if (!u) return;
  u.onChange(renderUpdate);
  try { renderUpdate(await u.get()); } catch { /* older shell */ }
}
initDesktopUpdates();

// Web and mobile apps: same bar, but "latest" is the live gateway's build. A newer build shows Reload; Check for updates re-reads it now.
let webBuild = null;
async function checkWebUpdate(manual) {
  const box = document.getElementById("upd"), text = document.getElementById("upd-text"), btn = document.getElementById("upd-btn");
  if (!box || desktopUpdates()) return;
  let h = null;
  try { const r = await fetch("/health", { cache: "no-store" }); if (r.ok) h = await r.json(); } catch { /* offline: keep what is shown */ }
  if (!h && !manual) return;
  const st = compareBuild(webBuild, h);
  webBuild = st.loaded;
  const t = webUpdateText(st);
  box.hidden = false; box.classList.toggle("ready", st.stale);
  text.textContent = h || webBuild ? t.text : "Daebot · update check failed";
  btn.textContent = t.button; btn.hidden = false; btn.disabled = false;
  btn.onclick = st.stale ? () => location.reload() : () => { btn.disabled = true; checkWebUpdate(true); };
}
if (!desktopUpdates()) { checkWebUpdate(false); setInterval(() => checkWebUpdate(false), WEB_CHECK_MS); document.addEventListener("visibilitychange", () => { if (!document.hidden) checkWebUpdate(false); }); }

// Hosted: show which MIND account this session is acting as (its own MIND, or the owner's).
async function showWho() {
  try {
    const r = await fetch("/auth/me", { credentials: "same-origin" });
    if (!r.ok) return r.status === 401 ? false : true; // 401 = not signed in; anything else is a hiccup, not a sign-out
    const me = await r.json();
    state.who = me.username; window.dispatchEvent(new Event("daebot:who"));
    account?.setIdentity({ username: me.username, owner: me.owner, planName: me.tierName });
    usage?.refresh();
    return true;
  } catch { return true; /* network blip: not a sign-out */ }
}

function showTokenGate(msg) {
  els.tokenGate.hidden = false;
  els.tokenErr.hidden = !msg; els.tokenErr.textContent = msg || "";
  els.tokenInput.focus();
}
els.tokenForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  token = els.tokenInput.value.trim();
  store.set("sessionStorage", "mc_token", token);
  els.tokenInput.value = "";
  try { const r = await fetch("/sessions", { headers: { authorization: `Bearer ${token}` } }); if (r.status === 401) return showTokenGate("That token was not accepted."); } catch { return showTokenGate("Could not reach the gateway."); }
  els.tokenGate.hidden = true; boot();
});

// ---------- chrome ----------
function openSidebar() { els.sidebar.classList.add("open"); els.scrim.hidden = false; }
function closeSidebar() { els.sidebar.classList.remove("open"); els.scrim.hidden = true; }
els.btnMenu.addEventListener("click", openSidebar);
els.scrim.addEventListener("click", closeSidebar);
initGift();
$("btn-newbot").addEventListener("click", () => { closeSidebar(); bots.openCard(); });
initSearch({
  h, getSessions: () => state.sessions, getBots: () => bots.bots(), ensureLoaded: async () => { await bots.ensureLoaded(); try { const r = await json("/sessions"); state.sessions = r.sessions; state.envs = r.envs || state.envs; } catch { /* the list on screen */ } },
  openSession: (s) => selectSession(s, { userClick: true }), openBot: (id) => bots.pickBot(id), closeSidebar,
});
els.btnNew.addEventListener("click", () => (bots.view() === "bots" ? bots.openCard() : newSession()));
els.btnViol.addEventListener("click", () => toggleDrawer(els.drawer.hidden));
els.drawerClose.addEventListener("click", () => toggleDrawer(false));
els.btnStop.addEventListener("click", abortTurn);

function grow() { els.input.style.height = "auto"; els.input.style.height = `${Math.min(els.input.scrollHeight, 200)}px`; }
els.input.addEventListener("input", grow);
els.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); els.composer.requestSubmit(); }
});
els.composer.addEventListener("submit", (e) => {
  e.preventDefault();
  const t = els.input.value;
  if (!t.trim() && !photos.count()) return;
  if (photos.preparing()) { photos.say(PHOTO_SAYS.preparing); return; } // the words stay in the box
  els.input.value = ""; grow();
  photos.say("");
  const attached = photos.take();
  const quote = replies.get(tkey());
  replies.delete(tkey()); paintReplyChip();
  if (state.busy.has(tkey())) { // talk to the turn that is running: the agent reads it at its next step; photos or a quote wait for the turn to end
    const key = tkey();
    if (attached.length || quote || !state.currentId) { enqueue(tkey(), t, attached, quote); return; } // queued messages keep their photos
    void steerTurn(state.currentId, t).then((ok) => { if (!ok) enqueue(key, t, attached, quote); });
    return;
  }
  sendMessage(t, attached, quote);
});
let escArmed = 0;
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (state.busy.has(tkey())) { // one press warns, a second within 1.5 s stops: a stray Esc no longer kills the answer
    e.preventDefault();
    const now = Date.now();
    if (now - escArmed < 1500) { escArmed = 0; abortTurn(); }
    else { escArmed = now; menu.toast("Press Esc again to stop"); }
  }
  else if (!els.drawer.hidden) toggleDrawer(false);
  else if (board.isOpen()) board.close();
  else if (bots.drawerOpen()) bots.closeDrawer();
  else closeSidebar();
});

// ---------- voice (MIND Voice: mic, spoken answers, hands-free; billed to the user's MIND credits) ----------
const voice = initVoice({
  els: { mic: $("btn-mic"), voiceBtn: $("btn-voice"), pill: $("voice-pill"), speak: $("btn-speak"), convo: $("btn-convo"), dock: $("voice-dock"), status: $("voice-status"), stop: $("voice-stop"),
         bars: [...document.querySelectorAll("#voice-dock .vbars i")], composer: els.composer, input: els.input },
  authHeaders: () => (token ? { authorization: `Bearer ${token}` } : {}),
  onUnauthorized: () => { if (state.hosted) location.replace("/"); else showTokenGate("That token was not accepted."); },
  isBusy: () => state.busy.has(tkey()),
  notify: (t) => notify(t),
  creditsChanged: () => refreshPlan(),
  bots: () => [...document.querySelectorAll(".hero-bot, .bot-dock m-bot")],
  botSlug: () => { const b = state.curBot ? bots.bot(state.curBot) : null; return b && b.slug ? b.slug : "main"; }, // whose voice speaks the answer
  chatId: () => state.currentId || "", // the speech writer reads the user's question from this chat
});

// Voice chat: a live voice agent for the bot on screen (its voice, its instructions, it can read the user's chats). The bot's start_voice_agent tool opens it too.
const voiceChat = initVoiceAgent({
  api, els: { dock: $("vc-dock"), status: $("vc-status"), stop: $("vc-stop") },
  notify: (t) => notify(t),
  botSlug: () => { const b = state.curBot ? bots.bot(state.curBot) : null; return b && b.slug ? b.slug : "main"; },
  chatId: () => state.currentId || undefined, // the open chat, when this tab already has one; a draft lets the server open the call's chat
  onSaved: () => { refreshSessions(); if (state.curBot) bots.refresh(); },
});
$("btn-vchat").addEventListener("click", () => { if (voiceChat.active()) voiceChat.stop(); else void voiceChat.start(); });
tellCall = (sessionId, ev) => { if (sessionId && sessionId === voiceChat.chatId()) voiceChat.onChatEvent(ev); };

// Hold-to-talk hotkeys (Right Option = dictation, Right Command = voice by default) + the Keyboard shortcuts card.
const hotkeys = initHotkeys({
  voice, h, icon, notify,
  getUser: () => state.who || "",
  desktop: () => (typeof window.daebotDesktop?.shortcuts?.get === "function" ? window.daebotDesktop : null),
  hintEl: $("hotkey-hint"), buttons: { dictate: $("btn-mic"), voice: $("btn-voice") }, openButton: $("am-keys"),
});
$("am-keys").addEventListener("click", closeSidebar);
// "Let Daebot watch my screen" (desktop app only; hidden everywhere else): the menu switch, the red pill with Stop, the permission card.
initScreen({ h, item: $("am-screen"), pill: $("screen-pill") });

// ---------- suggested replies + permissions ----------
const suggest = initSuggest({
  json, h, wrap: $("suggest"), input: els.input, grow,
  currentId: () => state.currentId, isBusy: (id) => state.busy.has(id),
});
const permissions = initPermissions({ json, h, icon, notify, button: $("btn-perms") });
$("btn-perms").addEventListener("click", closeSidebar);
// Chat | Craft, next to the permission control: per chat, remembered on this device (web/craft.js).
craftSwitch = initCraftSwitch({
  h, mount: document.getElementById("mode-row"), storage: craftStore, getKey: () => tkey(),
  onChange: (on) => { els.input.placeholder = on ? CRAFT_PLACEHOLDER : CHAT_PLACEHOLDER; els.input.focus(); },
});
ctxMeter = initCtxMeter({ mount: document.getElementById("mode-row") });
chatMode = initChatMode({
  json, h, icon, notify,
  ids: { btn: "mode-btn", label: "mode-label", menu: "mode-menu" },
  ensureSession: () => ensureSession(),
  getSessionId: () => state.currentId,
  getRow: () => state.sessions.find((s) => s.id === state.currentId),
  onRowMode: (id, mode) => { const r = state.sessions.find((s) => s.id === id); if (r) { if (mode) r.permMode = mode; else delete r.permMode; } },
});
// The in-app Upgrade plan modal (web/upgrade.js). After an upgrade: usage line, model list and the account's plan are read again.
const upgrade = initUpgrade({
  json, h, notify,
  onMindFree: () => mindFree && mindFree.explainer(),
  onUpgraded: async () => { usage.refresh(); if (models) await models.reload(); try { await fetch("/auth/me?fresh=1", { credentials: "same-origin" }); } catch { /* next load */ } },
});
const usage = initUsage({ json, notify, onUpgrade: () => upgrade.open(), canUpgrade: () => upgradeAllowed() });
const caps = initSpendCaps({ json, h, notify });
const connections = initConnections({ json, h, notify, isHosted: () => state.hosted, onPick: (id) => models.pick(id), currentModel: () => (models ? models.current() : "") }); // models is assigned below; Use is only pressed later
const imessage = initImessage({ json, h, notify, item: $("am-imessage"), closeMenu: () => account && account.close && account.close() });
initApprovals({ json });
initFeedback({ json, notify, where: () => { const s = document.querySelector(".seg-btn[aria-pressed=\"true\"]"); return s ? s.textContent : ""; } });
void caps.refresh();
setInterval(() => { if (!document.hidden) void caps.refresh(); }, 120_000);
account = initAccount({
  json, h, icon, notify,
  onOpen: () => { usage.refresh(); void caps.refresh(); void imessage.refresh(); },
  desktop: () => desktopBridge(),
  isHosted: () => state.hosted,
  closeSidebar,
  openApps: () => $("btn-apps").click(),
});
if (state.online !== null) account.setOnline(!!state.online);

// ---------- bots + model picker ----------
const models = initModels({
  json, store, notify, icon,
  getSessionId: () => state.currentId,
  onPicked: (_id, moved) => {
    if (moved && moved.env) {
      for (const x of [state.sessions, bots.threads(), ...bots.cached()]) for (const row of x) if (row.id === state.currentId) row.env = moved.env;
      renderSessions(); bots.renderList();
      notify(`A local model runs on this computer, so this session now runs on ${moved.env.name || "this computer"}.`);
    }
    renderHeader();
  },
  onPinnedClick: () => { if (state.curBot) bots.openSettings(state.curBot); },
  onConnectors: () => connections.open(),
  onUpgrade: upgradeAllowed() ? (r) => upgrade.open(r ? { reason: `${r.name} needs a paid plan. Pick one and pay here, without leaving Daebot.` } : {}) : undefined,
});
// MIND Free: the "Your free usage is up" screen and the MIND Free explainer (web/mindfree.js).
const mindFree = initMindFree({
  json, h, notify, upgrade, canUpgrade: () => upgradeAllowed(),
  onChanged: async () => { usage.refresh(); await models.reload(); },
  // Continue with MIND Free: this chat and new chats switch to the free model (said out loud), and the message that hit the limit
  // is sent again so it gets its answer.
  onContinueFree: async () => {
    await models.reload();
    const id = models.freeModel();
    // announce: the gateway saves the switch notice into the thread, so it survives the history refresh after the next turn.
    if (!id || !(await models.pick(id, { announce: "mind_free" }))) { notify("Could not switch to the free model. Pick a free model in the model menu."); return; }
    notify(`Switched to ${models.labelOf(id)}. You're on MIND Free: free models are unlimited.`);
    const sid = state.currentId;
    if (!sid) return;
    const tr = transcript(sid);
    for (let i = tr.items.length - 1; i >= 0; i--) {
      if (tr.items[i].kind === "user") { const [gone] = tr.items.splice(i, 1); if (gone.node) gone.node.remove(); if (gone.text) sendMessage(gone.text, [], undefined, { typed: gone.typed }); break; }
    }
  },
});
els.title.addEventListener("click", () => renameCurrent());
let xchg = null; // agent exchanges (cards in the chat, the read-only transcript, the Bots tab group); assigned just after the bots module
let studio = null; // Daebot Studio (the third sidebar view); assigned after the task board exists, which its badge opens
const bots = initBots({
  json, api, store, h, icon, ago, notify,
  app: {
    // Phones: picking the Studio puts the drawer away, so the office (not the bot list) is what shows.
    setStudio: (on) => { if (studio) studio.show(on); if (on && matchMedia("(max-width: 760px)").matches) closeSidebar(); },
    mountBotCap: (host, id) => caps.mountBot(host, id), // keyed by the bot's slug: ids are per device, the slug is the same on every device
    exchangesGroup: () => (xchg ? xchg.group() : null),
    exchangeUnread: (id) => (xchg ? xchg.unreadFor(id) : 0),
    currentBot: () => state.curBot,
    // The main Daebot's settings live in the account menu. Open it after this click has finished bubbling (the menu's own
    // close-on-outside-click would shut it at once), bring the sidebar out first on a phone, and land on the Settings group.
    // The main Daebot's button opens its own instructions (like every bot's); "More settings" there goes on to the account menu.
    mainSettings: () => setTimeout(() => { if (mainInstr) mainInstr.open(); else openAccountSettings(); }, 0),
    openMain: () => { bots.setView("sessions", { silent: true }); newSession(); }, // the main Daebot's row in the Bots list
    currentId: () => state.currentId,
    refresh: () => refreshSessions(),
    newThread: (id) => newBotThread(id),
    openThread: (s) => selectSession(s, { userClick: true }),
    closeViolations: () => { if (!els.drawer.hidden) toggleDrawer(false); board.close(); },
    botChanged: () => renderHeader(),
    modelRows: async () => { if (!models) return []; await models.list(); return models.rows(); },
    botDeleted: (id) => { if (state.curBot === id) newSession(); refreshSessions(); },
    threadDeleted: (s) => deleteSession(s),
    pinThread: (s, on) => pinSession(s, on),
    sessionSpec, sessionActions, rowMenu, renameEnv, envs: () => state.envs, collapsed: () => collapsedEnvs, toggleEnv,
    renameThread: (btn, s) => renameRow(btn, s),
  },
});
// A setup link from Daebot (#setup=<bot id>/<routine id>) opens that routine's Set up step.
{
  const openFromHash = (tries = 4) => { const m = /^#setup=(b_[0-9a-f]{12})\/(r_[0-9a-f]{12})$/.exec(location.hash); if (m) bots.openSetup(m[1], m[2]).then((ok) => { if (ok) history.replaceState(null, "", location.pathname + location.search); else if (tries > 1) setTimeout(() => openFromHash(tries - 1), 1500); }).catch(() => { if (tries > 1) setTimeout(() => openFromHash(tries - 1), 1500); }); };
  openFromHash();
  window.addEventListener("hashchange", () => openFromHash());
}

xchg = initExchanges({
  json, h, icon, ago,
  app: {
    online: () => state.online,
    notify,
    // The agent whose thread is on screen: a bot id, or "main" for a plain session. Cards "X messaged you" appear in that thread.
    currentParty: () => (state.currentId ? (state.curBot || "main") : ""),
    addInbound: (it) => { if (state.currentId) addItem(state.currentId, it); },
    beforeOpen: () => { closeSidebar(); if (!els.drawer.hidden) toggleDrawer(false); board.close(); },
    listChanged: () => bots.renderList(),
  },
});
bots.renderList();

// ---------- task board (right-side drawer, sibling of the violations drawer) ----------
const board = initBoard({
  json, h,
  els: { btn: $("btn-board"), count: $("board-count"), drawer: $("board-drawer"), close: $("btn-board-close"), note: $("board-note"), list: $("board-list"), filters: $("board-filters") },
  app: {
    closeOthers: () => { if (!els.drawer.hidden) toggleDrawer(false); bots.closeDrawer(); },
    openSession: async (id) => {
      const s = state.sessions.find((x) => x.id === id);
      if (!s) return notify("That session is not in your list any more.");
      if (matchMedia("(max-width: 700px)").matches) board.close(); // on a phone the sheet covers the chat
      await selectSession(s);
    },
    // The reply goes through the normal durable send path, into the session the question belongs to.
    reply: (id, text) => replyInto(id, text),
    // The empty workspace's starters: into the message box, the cursor at the end so the user finishes the sentence.
    start: (prompt) => {
      if (matchMedia("(max-width: 700px)").matches) board.close();
      els.input.value = prompt; els.input.dispatchEvent(new Event("input"));
      els.input.focus(); els.input.setSelectionRange(prompt.length, prompt.length);
    },
  },
});
// The canvas: what Daebot built and showed (canvas_show), hosted in the Workspace (web/canvas.js). Created first: the Workspace adopts its panel.
canvas = initCanvas({ $, h, json, api, renderMarkdown });
// ask: a request the user typed in a Workspace tab ("Describe it and Daebot builds it", "Try it") goes to the chat as their message.
// connectApp: the Apps card's own MIND-app connect flow (the same handler as its Connect button), then `after` when they come back.
const askDaebot = (text, opts) => { if (matchMedia("(max-width: 700px)").matches) board.close(); return sendMessage(text, [], undefined, opts); };
const connectApp = (p, after, opts) => {
  const ctl = { busy() {}, say(t) { if (t) apps.say(t); } };
  void apps.mind.handlers.onConnect({ id: p.provider, name: p.name, auth: p.auth }, ctl, opts);
  if (after) window.addEventListener("focus", () => after(), { once: true });
};
const disconnectApp = (p, after) => {
  const ctl = { busy() {}, say(t) { if (t) apps.say(t); } };
  return Promise.resolve(apps.mind.handlers.onDisconnect({ id: p.provider, name: p.name }, ctl)).then(() => after && after());
};
// Maps, Docs, Code and Apps: the user's own MIND apps in the Workspace (web/mindwork.js). Created before the Workspace adopts their panels.
mindWork = initMindWork({ $, h, json, renderMarkdown, ask: askDaebot, connectApp, disconnectApp, openAppsCard: () => apps.open() });
// Workflows: the user's own automation workflows in the Workspace (web/workflows.js).
workflowsTab = initWorkflows({ $, h, json, ask: askDaebot, connectApp });
initNews({ $, h, json });
// The Workspace: one panel for the canvas, the board (past jobs under Done), the browser, the simulator, the terminal and Safety (web/workspace.js).
// The account menu's Settings group. Opened after the current click has finished bubbling (the menu's own close-on-outside-click
// would shut it at once), with the sidebar brought out first on a phone.
function openAccountSettings() {
  setTimeout(() => {
    if (getComputedStyle(els.btnMenu).display !== "none") openSidebar();
    $("acct-btn").click();
    const s = $("am-settings"); if (s && s.getAttribute("aria-expanded") !== "true") s.click();
  }, 0);
}
const mainInstr = initMainInstructions({ $, json, onMoreSettings: openAccountSettings });
const workspace = initWorkspace({ $, h, onOpen: () => { void refreshViolCount(); } });
void workspace;
// A Workspace deep link (#ws/doc/<id>, #ws/map/<id>, #ws/repo/<id>[/<path>], #ws/sheet/<id>, #ws/form/<id>, #ws/life[/<id>]) opens that
// thing in the Workspace, on page load and when a link in the chat is clicked; the hash is then cleared.
{
  const openWsLink = () => {
    const link = parseWsLink(location.hash);
    if (!link) return;
    history.replaceState(null, "", location.pathname + location.search);
    mindWork?.open(link);
  };
  openWsLink();
  window.addEventListener("hashchange", openWsLink);
}
// One voice control: Voice chat, with Hands-free and Read answers aloud in its menu (web/voicemenu.js).
initVoiceMenu({ $, h });

// ---------- Daebot Studio: the bots as workers on an isometric floor (the Studio tab; a sibling of the thread, shown instead of it) ----------
studio = initStudio({
  json, h, ago,
  els: { section: $("studio") },
  app: { setStageLight, 
    // Opening a thread from the floor leaves the Studio: the sidebar goes back to Bots (or Sessions for the main Daebot) and the thread shows.
    openSession: async (id) => {
      const s = state.sessions.find((x) => x.id === id);
      if (!s) return notify("That session is not in your list any more.");
      bots.setView(s.bot ? "bots" : "sessions", { silent: true });
      await selectSession(s, { userClick: true });
    },
    pickBot: (id) => { if (id === "main") { bots.setView("sessions", { silent: true }); newSession(); return; } bots.pickBot(id); },
    openBoard: () => { if (!board.isOpen()) $("btn-board").click(); },
    currentId: () => state.currentId,
    // The "new task for the team" box: a fresh thread with the chosen bot (or a new main session), then the text goes through the normal durable send path.
    sendTo: async (to, text) => {
      if (to === "main") { bots.setView("sessions", { silent: true }); newSession(); }
      else { bots.setView("bots", { silent: true }); newBotThread(to); }
      await sendMessage(text);
    },
    // Studio 7: start a thread with a bot (or the main Daebot) and send the first message WITHOUT leaving the Studio. Returns the session id,
    // so the Studio can share it with a teammate. The run continues on the server; the thread shows in the sidebar like any other.
    startThread: async (to, text, title, opts = {}) => {
      const body = { surface: "web", title: String(title || text).replace(/\s+/g, " ").trim().slice(0, 80) || "New session" };
      if (to && to !== "main") body.bot = to;
      const { sessionId } = await json("/sessions", { method: "POST", body: JSON.stringify(body) });
      const res = await api(`/sessions/${encodeURIComponent(sessionId)}/send`, { method: "POST", body: JSON.stringify({ text, ...(opts.typed === false ? { typed: false } : {}) }) });
      if (!res.ok) throw new Error(res.status === 409 ? "That thread is busy right now. Try again in a moment." : (await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
      try { await res.body?.cancel(); } catch { /* the run continues on the server */ }
      refreshSessions();
      return sessionId;
    },
    // A reply typed in the Studio goes into that session through the normal durable path (the same as the task board's reply box).
    reply: (id, text) => replyInto(id, text),
    // The Studio's live feed: GET /studio/events as server-sent events (one JSON object per data line). Resolves when the stream ends.
    stream: async (path, onData, signal) => {
      const res = await api(path, { signal, headers: { accept: "text/event-stream" } });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      const flush = (block) => {
        const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
        if (!data) return;
        try { onData(JSON.parse(data)); } catch { /* a malformed frame is skipped */ }
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (value) buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) !== -1) { flush(buf.slice(0, i)); buf = buf.slice(i + 2); }
        if (done) break;
      }
    },
    notify,
  },
});
if (bots.view() === "studio") studio.show(true); // the remembered view was the Studio: the tab is already pressed, show the floor

// Apps card: the sidebar's Apps button opens MIND integrations (and any section other modules add with apps.addSection).
const apps = initApps({ api, signOut: () => els.btnLogout.click() });
$("btn-apps").addEventListener("click", closeSidebar); // phones: the drawer steps aside for the card
// "Connected MCP servers" is a section of the Apps card (hidden when the deployment has the feature off).
// "Connectors" (the MIND App Store's MCP servers) is registered first so it sits above the connected-servers list.
let mcp; // assigned just below; the Connectors section only uses it after the user clicks
initConnectors({ apps, json, getMcp: () => mcp, openDetail: openConnectorDetail });
const mcpSec = h("section", "apps-sec"); mcpSec.dataset.sec = "mcp"; mcpSec.hidden = true;
const mcpHead = h("h3", "", "Connected MCP servers"); mcpHead.id = "apps-h-mcp";
const mcpBody = h("div", "apps-body mcp-panel"); mcpBody.setAttribute("role", "group"); mcpBody.setAttribute("aria-labelledby", "mcpHead");
mcpBody.setAttribute("aria-labelledby", "apps-h-mcp");
mcpSec.append(mcpHead, h("p", "apps-note", "Daebot can find a server and ask to connect it. Only your click connects it."), mcpBody);
$("apps-sections").append(mcpSec);
mcp = initMcp({ json, api, h, icon, notify, mount: mcpBody, section: mcpSec, openApps: () => $("btn-apps").click(), suspendApps: () => apps.suspend(), resumeApps: () => apps.resume() });
$("btn-apps").addEventListener("click", () => mcp.load());
{
  // Back from a server's sign-in: this gateway's own callback sends ?mcp=connected|failed, MIND's sends ?mcp_connected=<server id> or ?mcp_error=<code>.
  const sp = new URL(location.href).searchParams;
  const q = sp.get("mcp"), okId = sp.get("mcp_connected"), errCode = sp.get("mcp_error");
  if (q || okId || errCode) { mcp.returned(q, { connectedId: okId || "", errorCode: errCode || "" }); history.replaceState(null, "", location.pathname); }
}

// ---------- boot ----------
const mainBot = initMainBot({ json, onChange: () => { bots.sync(); bots.renderList(); } });
// Presence: while a Daebot page is open it tells the gateway about once a minute; `active` = visible and touched in the last 3 minutes.
// Teammates see online, away or "last seen" in their Studio (hosted keeps two timestamps per account; a desktop forwards to daebot.live).
const PRESENCE_BEAT_MS = 60_000;
const PRESENCE_IDLE_MS = 3 * 60_000;
let lastInputAt = Date.now();
for (const ev of ["pointerdown", "keydown", "wheel", "touchstart"]) addEventListener(ev, () => { lastInputAt = Date.now(); }, { passive: true, capture: true });
function presenceBeat() {
  if (!token && !state.hosted) return;
  const active = document.visibilityState === "visible" && Date.now() - lastInputAt < PRESENCE_IDLE_MS;
  void api("/presence/beat", { method: "POST", body: JSON.stringify({ active }) }).catch(() => { /* next beat */ });
}
function startPresence() {
  presenceBeat();
  setInterval(presenceBeat, PRESENCE_BEAT_MS);
  document.addEventListener("visibilitychange", presenceBeat);
}

async function boot() {
  try { localStorage.setItem("daebot.returning", "1"); } catch { /* storage off */ } // the sign-in page then says "Welcome back"
  renderThread();
  await ping();
  if (!token && !state.hosted) return showTokenGate();
  // Prewarming a session boots MIND, so it only ever runs for a signed-in user (hosted: the session cookie must be valid).
  if (state.hosted && !(await showWho())) return location.replace("/");
  setupState = json("/apps/setup").catch(() => null);
  void startTester();
  await refreshSessions();
  mainBot.refresh();
  board.refresh();
  xchg.refresh();
  mcp.load();
  permissions.probe();
  chatMode.probe();
  let last = null;
  try { last = sessionStorage.getItem("daebot:current"); } catch { /* none */ }
  if (!last) { try { const f = JSON.parse(localStorage.getItem("daebot:inflight") || "null"); if (f && f.id) { last = f.id; sessionStorage.setItem("daebot:bot", f.bot || ""); } } catch { /* none */ } }
  let known = last && state.sessions.find((s) => s.id === last); // live, or saved on the server (survives restarts)
  let lastBot = ""; try { lastBot = sessionStorage.getItem("daebot:bot") || ""; } catch { /* none */ }
  if (!known && last && lastBot) { // a bot thread may not be in the plain list
    try { known = ((await json(`/sessions?bot=${encodeURIComponent(lastBot)}`)).sessions || []).find((s) => s.id === last); if (known && !known.bot) known = { ...known, bot: lastBot }; } catch { /* no such bot */ }
  }
  if (known && known.live && restoreTranscript(last)) { state.currentId = last; state.curBot = known.bot || ""; await bots.ensureLoaded(); renderSessions(); renderThread(); }
  else if (known) { await selectSession(known); } // resumes and replays the saved transcript
  else if (!state.currentId) { ensureSession().then(() => { renderSessions(); renderHeader(); }).catch(() => { /* first send retries */ }); }
  termPane.sync();
  simPane.sync();
  browserPane.sync();
  syncCurrent(); // a reply still running on the server is picked up and keeps streaming
  maybeOnboard();
}

// Shown under the first request until the server's first event (the same words as agent/src/first-run.ts FIRST_RUN_NOTICE, which then stays in the chat).
const FIRST_RUN_WAITING = "Reading your MIND, calendar and email now. This usually takes under a minute. You can leave the app: the answer will be waiting in this chat.";
let setupState = Promise.resolve(null); // GET /apps/setup, asked once at boot
// Official test accounts (tester.js). After a reset made in MIND the server has just emptied Daebot's side: this page starts clean too.
async function startTester() {
  let me = null;
  try { me = await json("/apps/tester"); } catch { return; }
  if (!me || me.tester !== true) return;
  if (me.cleared) { const keep = token; forgetHere(); if (keep) store.set("sessionStorage", "mc_token", keep); return location.reload(); }
  initTester({
    h, json, me,
    where: () => { const t = document.querySelector(".ob .ob-title"); return t ? `Setup: ${t.textContent}` : document.querySelector("#thread-title, .thread-title")?.textContent?.trim() || "Chat"; },
    signOut: async () => { const d = desktopBridge(); if (d) return d.signOut(); await fetch("/logout", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => {}); location.replace("/"); },
  });
}
// First-run setup (onboarding.js): once per MIND account on this device in the iPhone app, or any browser with ?welcome=1.
// It ends in a fresh chat that runs one request over the user's MIND and connected apps.
async function maybeOnboard() {
  const setup = await setupState; // a new account gets the short setup on every device
  const iosApp = document.documentElement.classList.contains("ios-app");
  let storage = null; try { storage = localStorage; } catch { /* storage off */ }
  if (!(setup?.needed === true && !/[?&]welcome=0/.test(location.search)) && (!state.hosted || !shouldOnboard({ username: state.who, iosApp, search: location.search, storage }))) return;
  createOnboarding({
    h, json, storage, username: state.who, setup,
    connectApp: (e, ctl) => apps.mind.handlers.onConnect(e, ctl),
    mountForm: (kind, host) => connections.mount(kind, host),
    calendar: iosApp ? deviceCalendar() : null,
    onFinish: (prompt) => {
      try { if (/[?&]welcome=/.test(location.search)) history.replaceState(null, "", location.pathname); } catch { /* keep the url */ }
      if (!prompt) return;
      newSession();
      void sendMessage(prompt, [], undefined, { firstRun: true, typed: false });
      if (iosApp) setTimeout(() => els.input.blur(), 0); // the first answer stays in view; no keyboard over it
    },
  }).open();
}
boot().then(startPresence);
setInterval(ping, 10000);
setInterval(() => { if ((token || state.hosted) && state.online) { refreshSessions(); mainBot.refresh(); board.refresh(); } }, 30000);
initUpdates();
