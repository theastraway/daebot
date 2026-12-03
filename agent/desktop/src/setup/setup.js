// First-run setup and boot screen (desktop only). Talks to the main process only through window.daebotSetup (setup-preload.cjs).
// ?mode=first     boot animation, then the four steps (account, model, where chats live, terminal)
// ?mode=settings  the steps straight away, from Settings > Setup and terminal (no boot)
// ?mode=boot      the main window's loading screen while the gateway starts (main swaps the page when Daebot is ready)
// DOM is built with createElement + textContent only. No key ever reaches this page after it is submitted.
import "./brand/mbot.js";

const $ = (id) => document.getElementById(id);
const api = window.daebotSetup;
const mode = new URLSearchParams(location.search).get("mode") || "first";
const STEPS = ["account", "model", "data", "terminal"];
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, reduced ? Math.min(ms, 120) : ms));

const st = { step: "account", signedIn: false, model: "", home: "cloud", models: null, installed: false };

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
function modelRow(m, group) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "model"; b.setAttribute("role", "radio"); b.dataset.id = m.id;
  b.setAttribute("aria-checked", String(m.id === st.model));
  if (m.allowed === false) { b.disabled = true; b.title = "Not on your MIND plan"; }
  const radio = document.createElement("span"); radio.className = "radio";
  const name = document.createElement("span"); name.className = "mname"; name.textContent = m.name || m.id;
  const tag = document.createElement("span"); tag.className = `tag${group === "local" ? " local" : ""}`;
  tag.textContent = group === "local" ? `free · ${m.server || "local"}` : m.allowed === false ? "upgrade" : m.hint || m.tier || "";
  b.append(radio, name);
  if (tag.textContent) b.append(tag);
  b.addEventListener("click", () => {
    st.model = m.id;
    for (const x of document.querySelectorAll(".model")) x.setAttribute("aria-checked", String(x.dataset.id === st.model));
    $("rail-bot").flash?.(group === "local" ? "happy" : "wink", 500);
  });
  return b;
}
function group(title, sub, rows, kind, emptyText) {
  const g = document.createElement("div"); g.className = "mgroup";
  const h = document.createElement("h3"); h.textContent = title;
  if (sub) { const s = document.createElement("small"); s.textContent = sub; h.append(s); }
  const list = document.createElement("div"); list.className = "mlist";
  if (rows.length) rows.forEach((m, i) => { const r = modelRow(m, kind); r.style.animationDelay = `${Math.min(i, 8) * 35}ms`; list.append(r); });
  else { const e = document.createElement("p"); e.className = "empty"; e.textContent = emptyText; list.append(e); }
  g.append(h, list);
  return g;
}
async function renderModels() {
  const box = $("models");
  if (!st.models) {
    box.replaceChildren(Object.assign(document.createElement("p"), { className: "hint", textContent: "Looking for models on this computer and in MIND…" }));
    try { st.models = await api.models(); } catch { st.models = { local: [], cloud: [] }; }
  }
  const { local = [], cloud = [], fallback } = st.models;
  if (!st.model) st.model = local[0]?.id || cloud.find((m) => m.allowed !== false)?.id || fallback || "";
  const cloudRows = cloud.length ? cloud : fallback ? [{ id: fallback, name: "Daebot's default (MIND)", allowed: true }] : [];
  box.replaceChildren(
    group("This computer", "· private, free", local, "local", "No local models found. Install Ollama (ollama.com) and pull a model, then reopen this from Settings."),
    group("MIND models", "· your MIND plan", cloudRows, "cloud", "Sign in to see your MIND models."),
  );
}
$("next-model").addEventListener("click", () => go("data"));

// 3. data
for (const c of document.querySelectorAll(".choice")) {
  c.addEventListener("click", () => {
    st.home = c.dataset.home;
    for (const x of document.querySelectorAll(".choice")) x.setAttribute("aria-checked", String(x.dataset.home === st.home));
  });
}
$("next-data").addEventListener("click", async () => { await api.save({ model: st.model || null, home: st.home }); go("terminal"); });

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
  await api.save({ model: st.model || null, home: st.home, done: true });
  api.finish();
});

// ---------------- start ----------------
function applyState(s) {
  if (!s) return;
  if (s.computerName) $("home-computer-name").textContent = `This computer (${s.computerName})`;
  if (s.setup?.model) st.model = s.setup.model;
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
