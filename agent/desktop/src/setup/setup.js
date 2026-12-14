// First-run setup and boot screen (desktop only). Talks to the main process only through window.daebotSetup (setup-preload.cjs).
// ?mode=first     boot animation, then the four steps (account, model, where chats live, terminal)
// ?mode=settings  the steps straight away, from Settings > Setup and terminal (no boot)
// ?mode=boot      the main window's loading screen while the gateway starts (main swaps the page when Daebot is ready)
// DOM is built with createElement + textContent only. No key ever reaches this page after it is submitted.
import "./brand/mbot.js";
import { groupModels, normalizeModels, shortName, prettyModel, isLocalModel, LOCAL_GROUP } from "./models.js";
import { initialModel, modelToSave as saveRule, stepTarget } from "./model-pick.js";

const $ = (id) => document.getElementById(id);
const api = window.daebotSetup;
const mode = new URLSearchParams(location.search).get("mode") || "first";
const STEPS = ["account", "model", "data", "terminal"];
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, reduced ? Math.min(ms, 120) : ms));

const st = { step: "account", signedIn: false, model: "", saved: "", touched: false, home: "cloud", models: null, installed: false };

// ---------------- boot ----------------
const bootBot = $("boot-bot");
function bootLine(text, pct) {
  $("boot-line").textContent = text;
  if (typeof pct === "number") $("boot-fill").style.width = `${Math.max(0, Math.min(100, pct))}%`;
}
api?.onBoot?.((m) => { if (m && typeof m.text === "string") bootLine(m.text.slice(0, 80), m.pct); });

async function boot() {
  bootLine("Waking up", 12);
  await sleep(700);
  bootBot.flash?.("wink", 700);
  bootLine("Checking this computer", 38);
  const modelsP = api.models().catch(() => ({ local: [], cloud: [] }));
  const stateP = api.state();
  await sleep(650);
  bootLine("Looking for local models", 64);
  bootBot.setAttribute("mood", "think");
  st.models = await modelsP;
  const s = await stateP;
  bootBot.removeAttribute("mood");
  const n = st.models.local?.length || 0;
  bootLine(n ? `Found ${n} model${n === 1 ? "" : "s"} on this computer` : "Ready", 100);
  bootBot.flash?.("happy", 900);
  await sleep(900);
  $("boot").classList.add("leaving");
  await sleep(450);
  $("boot").hidden = true;
  return s;
}

// ---------------- steps ----------------
let navBack = false;
function go(step) {
  const from = STEPS.indexOf(st.step), to = STEPS.indexOf(step);
  navBack = to < from;
  st.step = step;
  for (const li of $("steps").children) {
    const i = STEPS.indexOf(li.dataset.step);
    li.toggleAttribute("aria-current", false);
    if (i === to) li.setAttribute("aria-current", "step");
    li.classList.toggle("done", i < to || (li.dataset.step === "account" && st.signedIn && to > 0));
  }
  for (const p of document.querySelectorAll(".pane")) {
    const on = p.dataset.pane === step;
    p.hidden = !on;
    if (on) { p.classList.toggle("back-in", navBack); p.style.animation = "none"; void p.offsetWidth; p.style.animation = ""; }
  }
  const railBot = $("rail-bot");
  railBot.flash?.(step === "terminal" ? "happy" : "wink", 600);
  if (step === "model") void renderModels();
  if (step === "terminal") void refreshTerminal();
  document.querySelector(`.pane[data-pane="${step}"] .btn.primary:not([disabled])`)?.focus({ preventScroll: true });
}
for (const b of document.querySelectorAll(".back")) b.addEventListener("click", () => go(STEPS[Math.max(0, STEPS.indexOf(st.step) - 1)]));

// 1. account
function showSignedIn(name) {
  st.signedIn = true;
  $("acct-signed").hidden = false;
  $("acct-name").textContent = name ? `Signed in as ${name}` : "Signed in";
  $("acct-sub").textContent = "MIND account on this computer";
  $("acct-actions").hidden = true;
  $("acct-err").hidden = true;
  $("next-account").disabled = false;
  $("rail-bot").flash?.("love", 1100);
}
function acctError(msg) { const e = $("acct-err"); e.textContent = msg || "Sign-in failed."; e.hidden = false; }

$("btn-mind").addEventListener("click", async () => {
  const b = $("btn-mind");
  b.disabled = true; b.classList.add("busy"); b.textContent = "Finish signing in in your browser…"; $("mind-wait").hidden = false; $("acct-err").hidden = true;
  $("rail-bot").setAttribute("mood", "think");
  let r;
  try { r = await api.signInMind(); } catch { r = { ok: false, error: "Sign-in failed." }; }
  $("rail-bot").removeAttribute("mood");
  b.disabled = false; b.classList.remove("busy"); b.textContent = "Sign in with MIND"; $("mind-wait").hidden = true;
  if (r?.ok) { showSignedIn(r.name); st.models = null; } else acctError(r?.error);
});
$("btn-key-toggle").addEventListener("click", () => { $("key-form").hidden = false; $("btn-key-toggle").hidden = true; $("key-in").focus(); });
$("key-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const b = $("btn-key"); b.disabled = true; b.textContent = "Checking…";
  let r;
  try { r = await api.signInKey($("key-in").value); } catch { r = { ok: false, error: "Sign-in failed." }; }
  $("key-in").value = "";
  b.disabled = false; b.textContent = "Continue";
  if (r?.ok) { showSignedIn(r.name); st.models = null; } else acctError(r?.error);
});
$("next-account").addEventListener("click", () => go("model"));

// 2. model
// The same lineup, names and company groups as the chat's model menu: ./models.js is a byte-for-byte copy of agent/web/models.js
// (test/setup.test.mjs fails if they differ), and the rows come from MIND exactly as the gateway's /models builds them (model-probe.mjs).
const visibleRows = () => [...document.querySelectorAll("#models .model")].filter((r) => !r.hidden && !r.disabled && !r.closest(".mgroup")?.hidden);
/** One Tab stop for the whole list: the first visible copy of the choice (a model can show twice), else the first visible row. */
function syncTabStops() {
  const rows = visibleRows();
  const stop = rows.find((r) => r.dataset.id === st.model) || rows[0];
  for (const x of document.querySelectorAll("#models .model")) x.tabIndex = x === stop ? 0 : -1;
}
const pickSelected = (id, byUser = true) => {
  st.model = id;
  if (byUser) st.touched = true;
  for (const x of document.querySelectorAll("#models .model")) x.setAttribute("aria-checked", String(x.dataset.id === st.model));
  syncTabStops();
};
/** The Recommended rows name the company ("DeepSeek V4 Flash"); company groups drop it, since the header already says it. */
const fullName = (name, provider) => { const s = shortName(name, provider); return provider && provider !== LOCAL_GROUP && provider !== "Auto" && !s.toLowerCase().startsWith(provider.toLowerCase()) ? `${provider} ${s}` : s; };

function modelRow(r, { name, desc, note, def }) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "model"; b.setAttribute("role", "radio"); b.dataset.id = r.id;
  b.dataset.search = `${name} ${r.provider} ${desc} ${r.id}`.toLowerCase();
  b.setAttribute("aria-checked", String(r.id === st.model));
  b.tabIndex = -1;
  if (r.allowed === false) { b.disabled = true; note = "Not on your plan"; }
  if (r.priceHint) b.title = r.priceHint;
  const radio = document.createElement("span"); radio.className = "radio";
  const main = document.createElement("span"); main.className = "mmain";
  const nm = document.createElement("span"); nm.className = "mname"; nm.textContent = name;
  main.append(nm);
  if (desc) { const d = document.createElement("span"); d.className = "mdesc"; d.textContent = desc; main.append(d); }
  b.append(radio, main);
  if (note) { const n = document.createElement("span"); n.className = `mnote${def ? " def" : ""}`; n.textContent = note; b.append(n); }
  b.addEventListener("click", () => { pickSelected(r.id); $("rail-bot").flash?.(r.provider === LOCAL_GROUP ? "happy" : "wink", 500); });
  return b;
}
function group(title, sub, rows) {
  // Each group is its own radio group, so a model listed in Recommended and under its company is never two checked radios in one group.
  const g = document.createElement("div"); g.className = "mgroup";
  const h = document.createElement("h3"); h.textContent = title;
  if (sub) { const s = document.createElement("small"); if (sub === "count") s.dataset.count = ""; else s.textContent = sub; h.append(s); }
  const list = document.createElement("div"); list.className = "mlist"; list.setAttribute("role", "radiogroup"); list.setAttribute("aria-label", title);
  rows.forEach((row, i) => { row.style.animationDelay = `${Math.min(i, 8) * 30}ms`; list.append(row); });
  g.append(h, list);
  return g;
}
async function renderModels() {
  const box = $("models");
  if (!st.models) {
    box.replaceChildren(Object.assign(document.createElement("p"), { className: "hint", textContent: "Looking for models on this computer and in MIND…" }));
    try { st.models = await api.models(); } catch { st.models = { local: [], cloud: [] }; }
  }
  const { local = [], cloud = [], recommended = [], fallback } = st.models;
  const def = st.models.default || fallback || "";
  const src = cloud.length ? cloud : fallback ? [{ id: fallback, name: "Daebot's default", desc: "MIND's model list didn't load just now. Reopen this from Settings to see every model.", allowed: true }] : [];
  const info = new Map([...src, ...local].map((m) => [m.id, m]));
  // Same shape the chat menu gets from GET /models: MIND's rows first, then this computer's (grouped first by groupModels).
  const { rows } = normalizeModels({ models: [...src, ...local].map((m) => ({ id: m.id, name: m.name, free: !!m.free, allowed: m.allowed !== false, price_hint: m.price_hint })) });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const descOf = (r) => (r.provider === LOCAL_GROUP ? `Runs on this computer with ${info.get(r.id)?.server || "a local server"} · Free and private` : info.get(r.id)?.desc || "");
  // A choice made in this window wins; else the saved model (kept even when the list can't show it right now), else the default.
  if (!st.touched || !st.model) st.model = initialModel({ saved: st.saved, def, recommended: recommended.map((x) => x.id), rows });
  $("model-lede").textContent = st.saved && st.model === st.saved
    ? "Your current model is selected: press Continue to keep it, or choose another. You can switch any time from the model menu in a chat."
    : "The recommended pick is selected: press Continue, or choose another. You can switch any time from the model menu in a chat.";
  const groups = [];
  if (st.model && !byId.has(st.model)) {
    const cur = { id: st.model, name: prettyModel(st.model), provider: isLocalModel(st.model) ? LOCAL_GROUP : "", allowed: true };
    const why = isLocalModel(st.model) ? "Not running on this computer right now. Keep it, or pick another below." : "Not in the list right now. Keep it, or pick another below.";
    groups.push(group("Your current model", "", [modelRow(cur, { name: shortName(cur.name, cur.provider), desc: why })]));
  }
  const rec = recommended.map((x) => ({ r: byId.get(x.id), why: x.why })).filter((x) => x.r);
  if (rec.length) {
    groups.push(group("Recommended", "", rec.map(({ r, why }) => modelRow(r, { name: fullName(r.name, r.provider), desc: why, note: r.id === def ? "Default" : "", def: r.id === def }))));
  }
  for (const g of groupModels(rows)) {
    groups.push(group(g.provider, g.provider === LOCAL_GROUP ? "· private, free" : "count", g.models.map((r) => modelRow(r, { name: shortName(r.name, r.provider), desc: descOf(r), note: r.id === def ? "Default" : "", def: r.id === def }))));
  }
  if (!local.length && cloud.length) {
    const tip = document.createElement("p"); tip.className = "hint"; tip.textContent = "To run models free on this computer, install Ollama (ollama.com), pull a model, then reopen this from Settings.";
    groups.push(tip);
  }
  const none = document.createElement("p"); none.className = "empty"; none.id = "models-none"; none.hidden = true;
  box.replaceChildren(...(groups.length ? groups : [Object.assign(document.createElement("p"), { className: "empty", textContent: "Sign in to see your MIND models." })]), none);
  filterModels();
  pickSelected(st.model, false);
}
function filterModels() {
  const q = $("model-search").value.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  let shown = 0;
  for (const g of document.querySelectorAll("#models .mgroup")) {
    let any = false;
    for (const r of g.querySelectorAll(".model")) { const ok = words.every((w) => r.dataset.search.includes(w)); r.hidden = !ok; any ||= ok; if (ok) shown++; }
    g.hidden = !any;
    const n = g.querySelector("h3 small[data-count]");
    if (n) n.textContent = `· ${[...g.querySelectorAll(".model")].filter((r) => !r.hidden).length}`;
  }
  const none = $("models-none");
  if (none) { none.hidden = !q || shown > 0; none.textContent = `No model matches "${$("model-search").value.trim()}".`; }
  syncTabStops();
}
$("model-search").addEventListener("input", filterModels);
$("model-search").addEventListener("keydown", (e) => {
  const rows = visibleRows();
  if (e.key === "ArrowDown" && rows.length) { e.preventDefault(); const r = rows.find((x) => x.dataset.id === st.model) || rows[0]; pickSelected(r.dataset.id); r.focus(); r.scrollIntoView({ block: "nearest" }); }
  else if (e.key === "Enter" && rows.length) { e.preventDefault(); const r = rows.find((x) => x.dataset.id === st.model) || rows[0]; pickSelected(r.dataset.id); r.focus(); r.scrollIntoView({ block: "nearest" }); }
  else if (e.key === "Escape" && e.target.value) { e.preventDefault(); e.target.value = ""; filterModels(); }
});
// Arrow keys move the choice (a radio group), Home/End jump, Enter continues with it, typing a letter or "/" goes to search.
$("models").addEventListener("keydown", (e) => {
  const rows = visibleRows();
  const i = rows.indexOf(document.activeElement);
  if (i < 0) return;
  const to = stepTarget(rows.map((r) => r.dataset.id), i, e.key);
  if (to >= 0) { e.preventDefault(); const r = rows[to]; pickSelected(r.dataset.id); r.focus(); r.scrollIntoView({ block: "nearest" }); return; }
  if (e.key === "Enter") { e.preventDefault(); pickSelected(rows[i].dataset.id); go("data"); return; }
  if (e.key === "/" || (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey)) { e.preventDefault(); const s = $("model-search"); s.focus(); if (e.key !== "/") { s.value += e.key; filterModels(); } }
});
$("next-model").addEventListener("click", () => go("data"));
// Keeping Daebot's default saves no model at all, so a later change to the default reaches this computer too (same as before setup).
const modelToSave = () => saveRule(st.model, st.models?.default || st.models?.fallback || "");

// 3. data
for (const c of document.querySelectorAll(".choice")) {
  c.addEventListener("click", () => {
    st.home = c.dataset.home;
    for (const x of document.querySelectorAll(".choice")) x.setAttribute("aria-checked", String(x.dataset.home === st.home));
  });
}
$("next-data").addEventListener("click", async () => { await api.save({ model: modelToSave(), home: st.home }); go("terminal"); });

// 4. terminal
function termState(t) {
  const s = $("term-state"), b = $("btn-install");
  s.classList.remove("installed");
  if (!t) { s.textContent = ""; return; }
  if (t.installed) {
    st.installed = true;
    b.textContent = "Reinstall terminal command";
    b.classList.remove("primary");
    s.classList.add("installed");
    s.textContent = t.onPath ? `Installed at ${t.path}. Open a terminal and type daebot.` : `Installed at ${t.path}. Open a new terminal window, then type daebot.`;
  } else s.textContent = "Not installed yet.";
}
async function refreshTerminal() { try { termState(await api.terminalStatus()); } catch { termState(null); } }
$("btn-install").addEventListener("click", async () => {
  const b = $("btn-install"), err = $("term-err");
  err.hidden = true; b.disabled = true; b.classList.add("busy"); b.textContent = "Installing…";
  $("rail-bot").setAttribute("mood", "think");
  let r;
  try { r = await api.installTerminal(); } catch { r = { ok: false, error: "Could not install the command." }; }
  $("rail-bot").removeAttribute("mood");
  b.disabled = false; b.classList.remove("busy");
  if (!r?.ok) { b.textContent = "Install terminal command"; err.textContent = r?.error || "Could not install the command."; err.hidden = false; return; }
  $("rail-bot").flash?.("love", 1200);
  termState({ installed: true, path: r.path, onPath: !r.newTerminal });
  if (r.rcFiles?.length) $("term-state").textContent += ` (Added to your PATH in ${r.rcFiles.map((f) => f.split(/[\\/]/).pop()).join(", ")}.)`;
});
for (const c of document.querySelectorAll(".copy")) {
  c.addEventListener("click", async () => {
    await api.copy(c.dataset.copy || "");
    c.textContent = "Copied"; c.classList.add("done");
    setTimeout(() => { c.textContent = "Copy"; c.classList.remove("done"); }, 1400);
  });
}
$("btn-finish").addEventListener("click", async () => {
  const b = $("btn-finish"); b.disabled = true; b.textContent = "Starting…";
  await api.save({ model: modelToSave(), home: st.home, done: true });
  api.finish();
});

// ---------------- start ----------------
function applyState(s) {
  if (!s) return;
  if (s.computerName) $("home-computer-name").textContent = `This computer (${s.computerName})`;
  if (s.setup?.model) st.saved = s.setup.model;
  if (s.setup?.home) st.home = s.setup.home;
  for (const x of document.querySelectorAll(".choice")) x.setAttribute("aria-checked", String(x.dataset.home === st.home));
  if (s.signedIn) showSignedIn(s.accountName);
}

(async () => {
  if (mode === "boot") { // the main window's loading screen: animation only, main loads Daebot over it when the gateway answers
    document.body.dataset.view = "boot";
    bootLine("Starting Daebot", 30);
    const lines = ["Starting Daebot", "Loading your MIND", "Almost there"];
    let i = 0;
    setInterval(() => { i = Math.min(i + 1, lines.length - 1); bootLine(lines[i], 30 + i * 30); }, 1600);
    return;
  }
  if (!api) return;
  let s;
  if (mode === "settings") { $("boot").hidden = true; s = await api.state(); }
  else s = await boot();
  document.body.dataset.view = "wizard";
  $("wizard").hidden = false;
  if (mode === "settings") $("btn-finish").textContent = "Done";
  applyState(s);
  go(mode === "settings" && s?.signedIn ? "model" : "account");
})();
