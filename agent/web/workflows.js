// The Workspace's Workflows tab: the signed-in user's own automations, run by Daebot's own workflow engine (not n8n: no n8n account,
// nothing to host) through /ws/workflows (gateway/workflows.ts). Four views under plain text tabs:
//   My workflows   each workflow in words (what it does, when it runs, last result), an on/off switch, failures up top, and
//                  "Describe it": the user says what should happen and Daebot builds it in chat with its workflow tool.
//   Templates      ready-made jobs as cards: what each does, when, which apps it needs (and whether they are connected, with Connect),
//                  where the result lands; "Use this" asks only for the missing pieces, creates it and test-runs it.
//   Runs           every recent run, each step with its output.
//   Import         an n8n export pasted in, converted for the steps Daebot has; the rest listed plainly.
// Opening a workflow shows the graph editor (move and connect steps, edit a step's settings, add or remove steps), its runs, Test run
// (steps that read run for real; anything that would save, send, post, pay or delete shows what it would do instead), Run now, on/off, and the approval of outward steps.
// Approvals are the user's own click on the exact steps shown (the server checks the hash). Credentials are typed here and never shown.
// Built with createElement and textContent only.

import { writeClipboard } from "./msgmenu.js";
const SVGNS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); return e; };
export const NODE_W = 200, NODE_H = 64;
const GROUP_COLOR = { trigger: "purple", mind: "blue", logic: "amber", data: "teal", net: "green" };

/** The id a new node of `type` gets: type-based, unique, lower_snake_case. */
export function newNodeId(type, nodes) {
  const base = String(type || "node").replace(/^mind_/, "").replace(/[^a-z0-9_]/g, "_").slice(0, 24) || "node";
  const taken = new Set((nodes || []).map((n) => n.id));
  for (let i = 1; ; i++) { const id = `${base}_${i}`; if (!taken.has(id)) return id; }
}

/** A plain-words line for a trigger (the server's `schedule` words when it sent them). */
export function triggerWords(t, schedule) {
  if (!t || t.type === "manual") return "Runs when you press Run";
  if (t.type === "webhook") return "Runs when its webhook URL is called";
  return schedule ? `Runs ${schedule}` : `On a schedule: ${t.cron} (${t.tz || "America/New_York"})`;
}

/** "3 min ago" / "2 h ago" / "Dec 9". */
export function since(ms, now = Date.now()) {
  if (!Number.isFinite(ms)) return "";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** A step error in plain words where MIND's reason is known (the raw text stays in the step's detail). */
export function friendly(e) {
  const t = String(e || "");
  if (/mailbox_not_connected/.test(t)) return "No mailbox is connected in MIND. Connect Google or Microsoft 365 under Workspace > Apps, then test again.";
  if (/HTTP 401|did not accept your key/i.test(t)) return "MIND did not accept your key. Sign in with MIND again.";
  if (/timed out/.test(t)) return `${t} MIND was slow to answer; test again in a minute.`;
  return t;
}

/** The status word of a run. */
export function statusWord(r) {
  if (!r) return "";
  if (r.status === "ok") return r.dryRun || r.test ? "Test run passed" : "Succeeded";
  return r.status === "blocked" ? "Waiting for your approval" : r.status === "timeout" ? "Timed out" : r.status === "stopped" ? "Stopped" : "Failed";
}

/** The status line of a run. */
export function runWords(r, now = Date.now()) {
  if (!r) return "";
  const ms = Math.max(0, (r.finishedAt || 0) - (r.startedAt || 0));
  const secs = ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const how = r.source === "test" ? "test" : r.source === "schedule" ? "on schedule" : r.source === "webhook" ? "from the webhook" : "by hand";
  return `${statusWord(r)} · ${since(r.startedAt, now)} · ${secs} · ${how}`;
}

/** What one "needs" key means for this user: label, whether it is ready, the account, and the apps to connect when it is not.
 *  providers: GET /apps/integrations providers (the same list as the Apps card). */
export function needStatus(need, providers) {
  if (providers === null) providers = undefined;
  if (!providers && (need === "email" || need === "calendar")) return { key: need, label: need === "email" ? "Email" : "Calendar", ok: true, detail: need === "email" ? "your connected mailbox" : "your MIND calendar" };
  const conn = (providers || []).filter((p) => p && p.connected && !p.needsReconnect);
  const withCap = (cap) => conn.filter((p) => Array.isArray(p.caps) && p.caps.includes(cap));
  const offer = (cap) => (providers || []).filter((p) => p && p.configured !== false && !p.connected && (!Array.isArray(p.caps) || !p.caps.length || p.caps.includes(cap)) && ["google", "microsoft", "apple"].includes(p.provider)).map((p) => ({ provider: p.provider, name: p.name, auth: p.auth }));
  switch (need) {
    case "email": {
      const m = withCap("mail");
      return m.length ? { key: need, label: "Email", ok: true, detail: m.map((p) => `${p.name}${p.account ? ` (${p.account})` : ""}`).join(", ") } : { key: need, label: "Email", ok: false, detail: "connect a mailbox", connect: offer("mail").filter((p) => p.provider !== "apple") };
    }
    case "calendar": {
      const c = withCap("calendar");
      return { key: need, label: "Calendar", ok: true, detail: c.length ? `MIND calendar, synced from ${c.map((p) => p.name).join(" and ")}` : "your MIND calendar", ...(c.length ? {} : { connect: offer("calendar") }) };
    }
    case "crm": return { key: need, label: "CRM", ok: true, detail: "MIND CRM" };
    case "life": return { key: need, label: "LIFE", ok: true, detail: "MIND LIFE" };
    case "social": return { key: need, label: "Social", ok: true, detail: "your public MIND feed" };
    case "web": return { key: need, label: "Web", ok: true, detail: "public https pages" };
    case "todos": return { key: need, label: "To-dos", ok: true, detail: "MIND to-dos" };
    case "automations": return { key: need, label: "Automations", ok: true, detail: "MIND automations" };
    default: return { key: need, label: "MIND", ok: true, detail: "your MIND" };
  }
}

/** Failed (not test) last runs, newest first: the "needs a look" banner. */
export function failing(list) {
  return (list || []).filter((w) => w.lastRun && !w.lastRun.test && (w.lastRun.status === "error" || w.lastRun.status === "timeout")).sort((a, b) => b.lastRun.at - a.lastRun.at);
}

export function initWorkflows({ $, h, json, ask, connectApp }) {
  const pane = $("workflows-pane"), toggle = $("btn-workflows");
  if (!pane || !toggle) return null;
  toggle.hidden = false;
  const err = (e) => (e && e.message) || "Something went wrong";
  const btn = (label, cls = "btn-quiet mw-btn") => { const b = h("button", cls, label); b.type = "button"; return b; };
  const status = (el, text, warn = false) => { el.textContent = text || ""; el.classList.toggle("warn", !!warn); el.hidden = !text; };

  const W = { view: "mine", list: [], catalog: [], templates: [], caps: null, usage: null, providers: null, cur: null, def: null, view_: null, hash: "", sensitive: [], dirty: false, sel: "", linking: false, k: { x: 20, y: 20, k: 1 }, runs: [] };
  const typeInfo = (t) => W.catalog.find((x) => x.type === t);

  // ---- frame: intro, plain text tabs, one body per view
  const intro = h("p", "wf-intro", "Daebot's own automation engine. Workflows run on Daebot with your MIND and the apps you connected. No n8n account needed.");
  const capLine = h("p", "mw-sub wf-caps"); capLine.hidden = true;
  const tabsEl = h("div", "pt-tabs"); tabsEl.setAttribute("role", "tablist"); tabsEl.setAttribute("aria-label", "Workflows");
  const tabBtns = {};
  for (const [k, label] of [["mine", "My workflows"], ["templates", "Templates"], ["runs", "Runs"], ["import", "Import from n8n"]]) {
    const b = h("button", "pt-tab", label); b.type = "button"; b.setAttribute("role", "tab"); b.dataset.k = k;
    b.addEventListener("click", () => { if (W.cur && W.dirty && !confirm("This workflow has changes that are not saved. Leave it?")) return; W.cur = null; show(k); });
    tabBtns[k] = b; tabsEl.append(b);
  }
  const note = h("p", "mw-note"); note.hidden = true;
  const body = h("div", "wf-scroll");
  const editorEl = h("div", "wf-editor"); editorEl.hidden = true;
  pane.append(intro, tabsEl, capLine, note, body, editorEl);

  function show(k) {
    W.view = k;
    for (const [key, b] of Object.entries(tabBtns)) b.setAttribute("aria-selected", String(key === k && !W.cur));
    status(note, "");
    editorEl.hidden = !W.cur; body.hidden = !!W.cur;
    if (W.cur) return;
    if (k === "templates") paintTemplates(); else if (k === "runs") void paintAllRuns(); else if (k === "import") paintImport(); else paintMine();
  }

  async function loadList() {
    const r = await json("/ws/workflows");
    W.list = r.workflows || []; W.catalog = r.nodeTypes || []; W.templates = r.templates || []; W.caps = r.caps; W.usage = r.usage; W.credsOn = r.credentialsEnabled;
    tabBtns.mine.textContent = W.list.length ? `My workflows (${W.list.length})` : "My workflows";
    if (W.caps) { capLine.textContent = `${W.list.length} of ${W.caps.maxWorkflows} workflows · ${W.usage?.runs ?? 0} of ${W.caps.runsPerDay} runs today`; capLine.hidden = false; }
  }
  /** The user's connected apps (the Apps card's own list), for each template's "needs" line. */
  async function loadProviders(force) {
    if (W.providers && !force) return W.providers;
    // null: the list could not be read (no MIND apps on this server); cards then do not claim an app is missing.
    try { const r = await json("/apps/integrations"); W.providers = r && r.signedIn !== false && Array.isArray(r.providers) ? r.providers : null; } catch { W.providers = null; }
    W.providersRead = true;
    return W.providers;
  }

  // ---- "Describe it": the user's words go to Daebot, which builds the workflow with its workflow tool and test-runs it.
  function describeBox() {
    const box = h("form", "wf-describe");
    const ta = h("textarea", "mw-input wf-describe-in"); ta.rows = 2; ta.maxLength = 2000;
    ta.placeholder = "Describe it and Daebot builds it: “every Friday at 4, write my week's wins from MIND and save them as a document”";
    ta.setAttribute("aria-label", "Describe a workflow for Daebot to build");
    const go = btn("Build it", "btn-primary mw-btn"); go.type = "submit";
    const row = h("div", "wf-describe-row"); row.append(ta, go);
    box.append(row);
    if (!ask) { box.hidden = true; return box; }
    box.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const what = ta.value.trim(); if (!what) { ta.focus(); return; }
      ask(`Build me a Daebot workflow: ${what}\n\nUse your workflow tool. Pick the trigger and steps, save it, test-run it once (action test) and show me each step's result. Tell me if any step needs my approval or an app I have not connected. It should show in Workspace > Workflows.`);
      ta.value = "";
      status(note, "Sent to Daebot. It builds the workflow in the chat and it shows up here when it is saved.");
    });
    ta.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); box.requestSubmit(); } });
    return box;
  }

  // ---- My workflows
  function paintMine() {
    const out = [describeBox()];
    const bad = failing(W.list);
    if (bad.length) {
      const alert = h("div", "wf-alert"); alert.setAttribute("role", "status");
      alert.append(h("strong", "", bad.length === 1 ? "1 workflow failed on its last run" : `${bad.length} workflows failed on their last run`));
      for (const w of bad.slice(0, 4)) { const a = h("button", "wf-alert-row", `${w.name}: ${friendly(w.lastRun.error) || statusWord(w.lastRun)} (${since(w.lastRun.at)})`); a.type = "button"; a.addEventListener("click", () => void openWf(w.name)); alert.append(a); }
      alert.append(h("p", "mw-sub", "You also get a MIND notification when a scheduled or webhook run fails."));
      out.push(alert);
    }
    if (!W.list.length) {
      const empty = h("div", "wf-empty");
      empty.append(h("h3", "wf-h", "No workflows yet"), h("p", "mw-sub", "Start from a template (each one test-runs before it is switched on), describe one above for Daebot to build, or bring one over from n8n."));
      const acts = h("div", "wf-acts");
      const t = btn("Browse templates", "btn-primary mw-btn"); t.addEventListener("click", () => show("templates"));
      const im = btn("Import from n8n"); im.addEventListener("click", () => show("import"));
      const blank = btn("Start blank"); blank.addEventListener("click", () => void createBlank());
      acts.append(t, im, blank); empty.append(acts);
      out.push(empty);
      // The three most useful templates, right here.
      const pick = ["daily-briefing", "email-triage-digest", "lead-follow-up"].map((n) => W.templates.find((x) => x.name === n)).filter(Boolean);
      if (pick.length) { const grid = h("div", "wf-cards"); for (const t2 of pick) grid.append(templateCard(t2)); out.push(h("h3", "wf-h", "Popular templates"), grid); }
    } else {
      const ul = h("ul", "wf-list"); ul.setAttribute("aria-label", "Your workflows");
      for (const w of W.list) ul.append(workflowRow(w));
      const acts = h("div", "wf-acts");
      const blank = btn("New blank workflow"); blank.addEventListener("click", () => void createBlank());
      const tp = btn("From a template"); tp.addEventListener("click", () => show("templates"));
      acts.append(tp, blank);
      out.push(ul, acts);
    }
    const autos = h("section", "wf-autos"); out.push(autos);
    body.replaceChildren(...out);
    void paintMindAutomations(autos);
  }

  function workflowRow(w) {
    const li = h("li", "wf-item");
    const main = h("button", "wf-item-main"); main.type = "button"; main.setAttribute("aria-label", `Open ${w.name}`);
    main.append(h("span", "wf-item-n", w.name));
    if (w.description) main.append(h("span", "wf-item-d", w.description));
    const meta = h("span", "wf-item-m");
    meta.append(h("span", "", triggerWords(w.trigger, w.schedule)));
    if (w.enabled && w.nextDueAt) meta.append(h("span", "", `next ${new Date(w.nextDueAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}`));
    if (w.lastRun) { const s = h("span", `wf-st s-${w.lastRun.status}`, `${statusWord(w.lastRun)} ${since(w.lastRun.at)}`); if (w.lastRun.error) s.title = w.lastRun.error; meta.append(s); }
    else meta.append(h("span", "", "Not run yet"));
    if (w.needsApproval?.length) meta.append(h("span", "wf-st s-blocked", "Needs your approval"));
    main.append(meta);
    main.addEventListener("click", () => void openWf(w.name));
    li.append(main);
    if (w.trigger?.type !== "manual") {
      const lab = h("label", "wf-switch"); lab.title = w.enabled ? "On: it runs by itself" : "Off";
      const cb = h("input"); cb.type = "checkbox"; cb.checked = !!w.enabled; cb.setAttribute("aria-label", `${w.name} on`);
      cb.addEventListener("change", async () => {
        cb.disabled = true;
        try { await json(`/ws/workflows/wf/${encodeURIComponent(w.name)}/enable`, { method: "POST", body: JSON.stringify({ on: cb.checked }) }); await loadList(); paintMine(); status(note, cb.checked ? `${w.name} is on.` : `${w.name} is off.`); }
        catch (e) { cb.checked = !cb.checked; cb.disabled = false; status(note, err(e), true); }
      });
      lab.append(cb, h("span", "", w.enabled ? "On" : "Off"));
      li.append(lab);
    } else li.append(h("span", "wf-switch wf-manual", "By hand"));
    return li;
  }

  async function paintMindAutomations(box) {
    try {
      const r = await json("/ws/workflows/mind-automations");
      const list = r.automations || [];
      if (!list.length) { box.hidden = true; return; }
      box.hidden = false;
      const ul = h("ul", "wf-list wf-list-ro");
      for (const a of list) {
        const li = h("li", "wf-item");
        const main = h("div", "wf-item-main");
        main.append(h("span", "wf-item-n", a.name));
        const meta = h("span", "wf-item-m");
        if (a.schedule) meta.append(h("span", "", a.schedule));
        meta.append(h("span", "", a.enabled ? "On" : "Off"));
        if (a.lastRunAt) meta.append(h("span", `wf-st s-${a.lastStatus === "success" ? "ok" : a.lastStatus ? "error" : ""}`, `${a.lastStatus === "success" ? "Succeeded" : a.lastStatus || "Ran"} ${since(Date.parse(a.lastRunAt))}`));
        main.append(meta); li.append(main); ul.append(li);
      }
      const open = h("a", "mw-link", "Manage in MIND"); open.href = "https://m-i-n-d.ai/#/automations"; open.target = "_blank"; open.rel = "noopener";
      box.replaceChildren(h("h3", "wf-h", `Your MIND automations (${list.length})`), h("p", "mw-sub", "AI tasks MIND schedules for you; each run is a Daebot turn. They are set up in MIND, separate from the workflows above."), ul, open);
    } catch { box.hidden = true; }
  }

  // ---- Templates: cards with what each needs, "Use this" asks only for what is missing, then creates and test-runs it.
  function templateCard(t, grouped = false) {
    const card = h("article", "wf-card");
    if (!grouped) card.append(h("p", "wf-card-cat", t.category || ""));
    card.append(h("h4", "wf-card-t", t.title || t.name), h("p", "wf-card-d", t.description));
    const dl = h("dl", "wf-card-dl");
    const row = (k, v) => { dl.append(h("dt", "", k)); const dd = h("dd", ""); if (typeof v === "string") dd.textContent = v; else dd.append(v); dl.append(dd); };
    row("When", t.trigger === "schedule" ? t.schedule : t.trigger === "webhook" ? "When its webhook URL is called" : "When you press Run");
    const needs = h("span", "wf-needs");
    const providers = W.providers;
    for (const n of t.needs || []) {
      const s = needStatus(n, providers);
      const it = h("span", `wf-need${s.ok ? "" : " missing"}`); it.title = s.detail;
      it.append(h("span", "wf-need-l", s.ok ? `${s.label}` : `${s.label}: not connected`));
      if (s.ok && (n === "email" || (n === "calendar" && /synced/.test(s.detail)))) it.append(h("span", "wf-need-a", ` · ${s.detail}`));
      needs.append(it);
      if (!s.ok && connectApp) for (const p of s.connect || []) { const c = btn(`Connect ${p.name}`, "btn-quiet mw-btn wf-connect"); c.addEventListener("click", () => connectApp(p, () => loadProviders(true).then(() => show(W.view)))); needs.append(c); }
    }
    row("Uses", needs);
    if (t.output) row("Result", t.output);
    if (t.sensitive?.length) row("Asks first", `Its ${t.sensitive.join(", ")} step waits for your approval; a test run only shows it.`);
    card.append(dl);
    const steps = h("details", "wf-card-steps"); steps.append(h("summary", "", `${t.steps?.length ?? t.nodes - 1} steps`));
    const ol = h("ol", ""); for (const s of t.steps || []) ol.append(h("li", "", s)); steps.append(ol); card.append(steps);
    const use = btn("Use this", "btn-primary mw-btn"); use.setAttribute("aria-label", `Use the ${t.title || t.name} template`);
    const acts = h("div", "wf-acts"); acts.append(use); card.append(acts);
    use.addEventListener("click", () => { use.hidden = true; card.append(useForm(t, () => { use.hidden = false; })); });
    return card;
  }

  function useForm(t, onCancel) {
    const f = h("form", "wf-use");
    const taken = new Set(W.list.map((w) => w.name));
    let suggested = t.name; for (let i = 2; taken.has(suggested); i++) suggested = `${t.name}-${i}`;
    const field = (label, input, help) => { const l = h("label", "wf-field"); l.append(h("span", "", label), input); if (help) l.append(h("small", "mw-sub", help)); f.append(l); return input; };
    const nameIn = h("input", "mw-input"); nameIn.value = suggested; nameIn.pattern = "[a-z0-9][a-z0-9-]{0,47}"; nameIn.required = true;
    field("Name", nameIn, "lower-case-with-dashes");
    const ins = {};
    for (const inp of t.inputs || []) {
      const el = h("input", "mw-input");
      if (inp.kind === "time") { el.type = "time"; el.value = timeOf(t) || ""; }
      else { el.type = inp.kind === "url" ? "url" : "text"; el.placeholder = inp.placeholder || ""; el.required = true; }
      ins[inp.key] = field(inp.label, el, inp.help);
    }
    const missing = (t.needs || []).map((n) => needStatus(n, W.providers)).filter((s) => !s.ok);
    if (missing.length) f.append(h("p", "mw-note warn", `${missing.map((m) => m.label).join(" and ")} ${missing.length === 1 ? "is" : "are"} not connected yet. The workflow is made, but its runs fail until you connect ${missing.length === 1 ? "it" : "them"}.`));
    const go = btn("Create and test", "btn-primary mw-btn"); go.type = "submit";
    const cancel = btn("Cancel"); cancel.addEventListener("click", () => { f.remove(); onCancel(); });
    const acts = h("div", "wf-acts"); acts.append(go, cancel); f.append(acts);
    const msg = h("p", "mw-note"); msg.hidden = true; f.append(msg);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const name = nameIn.value.trim().toLowerCase();
      const inputs = {}; for (const [k, el] of Object.entries(ins)) if (el.value.trim()) inputs[k] = el.value.trim();
      go.disabled = true; status(msg, "Creating…");
      try {
        const r = await json("/ws/workflows", { method: "POST", body: JSON.stringify({ from_template: t.name, name, inputs }) });
        await loadList();
        await openWf(r.workflow.name);
        await testRun(t.sampleInput);
      } catch (e) { go.disabled = false; status(msg, err(e), true); }
    });
    return f;
  }
  /** "07:30" from a template's schedule words ("every weekday at 7:30 AM New York"). */
  function timeOf(t) {
    const m = /at (\d{1,2}):(\d{2}) (AM|PM)/.exec(t.schedule || "");
    if (!m) return "";
    let hr = Number(m[1]) % 12; if (m[3] === "PM") hr += 12;
    return `${String(hr).padStart(2, "0")}:${m[2]}`;
  }

  function paintTemplates() {
    const out = [describeBox(), h("p", "mw-sub", "Ready-made workflows. Each one is made off, test-runs once so you see what it does, and is switched on when you are happy with it.")];
    const cats = [...new Set(W.templates.map((t) => t.category || "Other"))];
    for (const c of cats) {
      out.push(h("h3", "wf-h", c));
      const grid = h("div", "wf-cards");
      for (const t of W.templates.filter((x) => (x.category || "Other") === c)) grid.append(templateCard(t, true));
      out.push(grid);
    }
    body.replaceChildren(...out);
    if (!W.providersRead) void loadProviders().then(() => { if (W.view === "templates" && !W.cur) paintTemplates(); });
  }

  // ---- Runs (all workflows)
  /** A step's output as people read it: the text MIND wrote (or the text step made) when there is one, else the JSON. */
  function readable(preview) {
    try { const o = JSON.parse(preview); if (o && typeof o.text === "string" && o.text.trim() && !/^[[{]/.test(o.text.trim())) return o.text; } catch { /* a cut-off preview: as is */ }
    return preview;
  }
  function runList(runs, openFirst) {
    const ul = h("ul", "wf-runlist");
    runs.forEach((r, i) => {
      const li = h("li", `wf-run s-${r.status}`);
      const top = h("button", "wf-run-h"); top.type = "button"; top.setAttribute("aria-expanded", "false");
      top.append(h("span", `wf-st s-${r.status}`, statusWord(r)), h("span", "wf-run-w", r.workflow), h("span", "wf-run-m", runWords(r).split(" · ").slice(1).join(" · ")));
      const det = h("div", "wf-run-d"); det.hidden = true;
      if (r.error) det.append(h("p", "wf-err", friendly(r.error)));
      for (const s of r.steps || []) {
        const row = h("div", `wf-step s-${s.status}${s.dry ? " dry" : ""}`);
        row.append(h("span", "wf-step-n", `${s.status === "ok" ? (s.dry ? "○" : "✓") : s.status === "skipped" ? "·" : "✗"} ${s.name || s.id}`), h("span", "wf-step-t", `${s.type}${s.status === "skipped" ? " · skipped" : ` · ${s.ms} ms`}`));
        if (s.error || s.preview) row.append(h("pre", "wf-step-p", (s.error || readable(s.preview)).slice(0, 4000)));
        det.append(row);
      }
      const flip = () => { det.hidden = !det.hidden; top.setAttribute("aria-expanded", String(!det.hidden)); };
      top.addEventListener("click", flip);
      if (openFirst && i === 0) flip();
      li.append(top, det); ul.append(li);
    });
    return ul;
  }
  async function paintAllRuns() {
    body.replaceChildren(h("p", "mw-sub", "Loading runs…"));
    try {
      const r = await json("/ws/workflows/runs?limit=40");
      if (W.view !== "runs" || W.cur) return;
      body.replaceChildren(...(r.runs?.length ? [h("p", "mw-sub", "The last two weeks of runs. Open one to see what each step did."), runList(r.runs)] : [h("p", "mw-sub", "No runs yet. Test-run a workflow to see each step's output here.")]));
    } catch (e) { body.replaceChildren(h("p", "mw-note warn", err(e))); }
  }

  // ---- Import from n8n
  function paintImport() {
    const f = h("form", "wf-import");
    f.append(h("p", "mw-sub", "Paste an n8n workflow (in n8n: open it, select all, copy; or Download and paste the file). Its trigger, HTTP, IF, Filter, Set and Wait steps come over. Steps Daebot does not have yet are listed and kept as placeholders, so you can see where work is left. Nothing is saved until you press Save."));
    const ta = h("textarea", "mw-editor mono wf-import-in"); ta.rows = 10; ta.spellcheck = false; ta.placeholder = '{ "name": "My n8n workflow", "nodes": [ … ], "connections": { … } }'; ta.setAttribute("aria-label", "n8n workflow JSON");
    const go = btn("Convert", "btn-primary mw-btn"); go.type = "submit";
    const acts = h("div", "wf-acts"); acts.append(go);
    const result = h("div", "wf-import-r");
    f.append(ta, acts, result);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (!ta.value.trim()) { ta.focus(); return; }
      go.disabled = true; result.replaceChildren(h("p", "mw-sub", "Converting…"));
      try {
        const r = await json("/ws/workflows/import-n8n", { method: "POST", body: JSON.stringify({ n8n: ta.value }) });
        const w = r.workflow;
        const box = [h("h3", "wf-h", `${w.name}: ${w.nodes.length - 1} step${w.nodes.length === 2 ? "" : "s"}, ${triggerWords(w.trigger)}`)];
        const ol = h("ol", "wf-import-steps"); for (const n of w.nodes.filter((x) => x.type !== "trigger")) ol.append(h("li", "", `${n.name || n.id} · ${typeInfo(n.type)?.label || n.type}`)); box.push(ol);
        if (r.unsupported?.length) { box.push(h("p", "wf-warnh", `Not imported (${r.unsupported.length}):`)); const ul = h("ul", "wf-import-un"); for (const u of r.unsupported) ul.append(h("li", "", `${u.name} (${u.type}): ${u.why}`)); box.push(ul); }
        if (r.notes?.length) { box.push(h("p", "wf-warnh", "Check these:")); const ul = h("ul", "wf-import-un"); for (const n of r.notes) ul.append(h("li", "", n)); box.push(ul); }
        const save = btn("Save as workflow", "btn-primary mw-btn");
        save.addEventListener("click", async () => {
          save.disabled = true;
          try { const s = await json("/ws/workflows", { method: "POST", body: JSON.stringify({ workflow: w }) }); await loadList(); await openWf(s.workflow.name); status(note, "Imported. Test-run it before you switch it on."); }
          catch (e) { save.disabled = false; status(note, err(e), true); }
        });
        const a2 = h("div", "wf-acts"); a2.append(save); box.push(a2);
        result.replaceChildren(...box);
      } catch (e) { result.replaceChildren(h("p", "mw-note warn", err(e))); }
      finally { go.disabled = false; }
    });
    body.replaceChildren(f);
  }

  async function createBlank() {
    const name = prompt("Name the workflow (lower-case-with-dashes)", "my-workflow"); if (!name || !name.trim()) return;
    try {
      const r = await json("/ws/workflows", { method: "POST", body: JSON.stringify({ workflow: { name: name.trim().toLowerCase(), trigger: { type: "manual" }, nodes: [{ id: "start", type: "trigger", params: {} }, { id: "note", type: "text", name: "First step", params: { template: "Hello from {{trigger.source}} at {{now}}" } }], edges: [{ from: "start", to: "note" }] } }) });
      await loadList(); await openWf(r.workflow.name);
    } catch (e) { status(note, err(e), true); }
  }

  // ================================================================== the editor (one workflow)
  const back = btn("All workflows", "btn-quiet mw-btn wf-back"); back.setAttribute("aria-label", "Back to all workflows");
  const titleEl = h("h3", "wf-title");
  const head = h("div", "wf-ehead"); head.append(back, titleEl);
  const meta = h("p", "mw-sub wf-meta"); meta.hidden = true;
  const approveBox = h("div", "wf-approve"); approveBox.hidden = true;
  const testBtn = btn("Test run", "btn-primary mw-btn"), run = btn("Run now"), onoff = btn("Turn on"), save = btn("Save"), credsBtn = btn("Credentials"), remove = btn("Delete");
  testBtn.title = "Steps that read run for real. Anything that would save, send, post, pay or delete shows what it would do and is not done.";
  const actions = h("div", "wf-acts wf-eacts"); actions.append(testBtn, run, onoff, save, credsBtn, remove);
  const testIn = h("details", "wf-testin"); testIn.hidden = true;
  const testArea = h("textarea", "mw-input mono"); testArea.rows = 4; testArea.spellcheck = false; testArea.setAttribute("aria-label", "Test body (JSON) for the webhook");
  testIn.append(h("summary", "", "Test body (what the webhook receives in a test run)"), testArea);
  const enote = h("p", "mw-note"); enote.hidden = true;
  const hookRow = h("div", "wf-hook"); hookRow.hidden = true;
  const addType = h("select", "mw-select wf-add"); addType.setAttribute("aria-label", "Add a step");
  const link = btn("Connect"), del = btn("Delete step"), fit = btn("Fit");
  const tools = h("div", "wf-acts wf-gtools"); tools.append(addType, link, del, fit);
  const stage = h("div", "mw-map wf-map"); stage.tabIndex = 0; stage.setAttribute("aria-label", "Workflow graph. Drag steps to move them; select one to edit it.");
  const sv = svg("svg", { class: "mw-svg" }); const defs = svg("defs"); const mk = svg("marker", { id: "wf-arrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }); mk.append(svg("path", { d: "M0,0 L10,5 L0,10 z", class: "wf-arrowhead" })); defs.append(mk);
  const g = svg("g"); sv.append(defs, g); stage.append(sv);
  const inspector = h("section", "wf-inspect"); inspector.hidden = true;
  const runsBox = h("section", "wf-runs");
  const credsBox = h("section", "wf-creds"); credsBox.hidden = true;
  const gbody = h("div", "wf-body"); gbody.append(stage, inspector);
  editorEl.append(head, meta, approveBox, actions, testIn, enote, hookRow, credsBox, runsBox, tools, gbody);
  back.addEventListener("click", () => { if (W.dirty && !confirm("This workflow has changes that are not saved. Leave it?")) return; W.cur = null; W.dirty = false; void loadList().then(() => show("mine")); });

  const byId = () => new Map((W.def?.nodes || []).map((n) => [n.id, n]));
  const apply = () => g.setAttribute("transform", `translate(${W.k.x} ${W.k.y}) scale(${W.k.k})`);
  const setDirty = (d) => { W.dirty = d; save.disabled = !d; save.textContent = d ? "Save" : "Saved"; run.disabled = d; testBtn.disabled = d; };
  const sensitiveIds = () => new Set((W.sensitive || []).map((s) => s.id));

  function draw() {
    g.replaceChildren();
    if (!W.def) return;
    const nodes = byId(), sens = sensitiveIds();
    for (const e of W.def.edges) {
      const a = nodes.get(e.from), b = nodes.get(e.to); if (!a || !b) continue;
      const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x - 2, y2 = b.y + NODE_H / 2, mx = (x1 + x2) / 2;
      g.append(svg("path", { class: `mw-edge wf-edge${e.when ? ` when-${e.when}` : ""}`, d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, "marker-end": "url(#wf-arrow)" }));
      if (e.when) { const t = svg("text", { x: mx, y: (y1 + y2) / 2 - 6, class: "wf-when", "text-anchor": "middle" }); t.textContent = e.when === "true" ? "yes" : "no"; g.append(t); }
    }
    for (const n of W.def.nodes) {
      const info = typeInfo(n.type);
      const color = GROUP_COLOR[info?.group] || "slate";
      const ng = svg("g", { class: `mw-node wf-node c-${color}${n.id === W.sel ? " sel" : ""}${sens.has(n.id) ? " sensitive" : ""}`, transform: `translate(${n.x} ${n.y})`, "data-id": n.id, tabindex: 0, role: "button" });
      ng.setAttribute("aria-label", `${n.name || n.id}, ${info?.label || n.type}${sens.has(n.id) ? ", acts outside Daebot" : ""}`);
      ng.append(svg("rect", { width: NODE_W, height: NODE_H, rx: 12 }));
      const t1 = svg("text", { x: 14, y: 26 }); const label = n.name || n.id; t1.textContent = label.length > 22 ? `${label.slice(0, 21)}…` : label;
      const t2 = svg("text", { x: 14, y: 46, class: "wf-sub" }); t2.textContent = `${info?.label || n.type}${sens.has(n.id) ? "  ⚠" : ""}`;
      ng.append(t1, t2);
      g.append(ng);
    }
    apply();
    del.disabled = !W.sel || typeInfo(byId().get(W.sel)?.type)?.type === "trigger"; link.disabled = !W.sel; link.setAttribute("aria-pressed", String(W.linking));
  }
  function fitView() {
    if (!W.def || !W.def.nodes.length) { W.k = { x: 20, y: 20, k: 1 }; apply(); return; }
    const xs = W.def.nodes.map((n) => n.x), ys = W.def.nodes.map((n) => n.y);
    const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs) + NODE_W, maxY = Math.max(...ys) + NODE_H;
    const r = stage.getBoundingClientRect(), Wd = Math.max(200, r.width), H = Math.max(200, r.height);
    const k = Math.min(1, Math.max(0.35, Math.min((Wd - 40) / (maxX - minX || 1), (H - 40) / (maxY - minY || 1))));
    W.k = { k, x: (Wd - (maxX - minX) * k) / 2 - minX * k, y: (H - (maxY - minY) * k) / 2 - minY * k };
    apply();
  }

  // ---- inspector: one step's name and settings (JSON), plus the branch of an edge from an "if"
  function inspect() {
    inspector.replaceChildren();
    const n = byId().get(W.sel);
    if (!n) { inspector.hidden = true; return; }
    inspector.hidden = false;
    const info = typeInfo(n.type);
    const hd = h("h3", "wf-ih", `${info?.label || n.type}`);
    const desc = h("p", "mw-note", info?.description || ""); desc.hidden = !info?.description;
    const nameIn = h("input", "mw-input"); nameIn.value = n.name || ""; nameIn.placeholder = "Name"; nameIn.setAttribute("aria-label", "Step name");
    const help = h("ul", "wf-params");
    for (const [k, v] of Object.entries(info?.params || {})) { const li = h("li", ""); li.append(h("code", "", k), document.createTextNode(` ${v}`)); help.append(li); }
    const area = h("textarea", "mw-editor mono wf-json"); area.value = JSON.stringify(n.params || {}, null, 2); area.setAttribute("aria-label", "Step settings (JSON)"); area.spellcheck = false;
    const msg = h("p", "mw-note"); msg.hidden = true;
    const applyBtn = btn("Apply", "btn-primary mw-btn");
    applyBtn.addEventListener("click", () => {
      let p;
      try { p = JSON.parse(area.value || "{}"); if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error("Settings must be a JSON object"); }
      catch (e) { status(msg, `Not valid: ${err(e)}`, true); return; }
      n.params = p; n.name = nameIn.value.trim().slice(0, 60) || undefined; status(msg, "Applied. Save the workflow to keep it."); setDirty(true); draw();
    });
    inspector.append(hd, desc, nameIn, help, area);
    const outs = W.def.edges.filter((e) => e.from === n.id);
    if (n.type === "if" && outs.length) {
      const box = h("div", "wf-branches");
      for (const e of outs) {
        const sel = h("select", "mw-select"); sel.setAttribute("aria-label", `Branch to ${e.to}`);
        for (const v of ["true", "false"]) { const o = h("option", "", v === "true" ? `yes → ${e.to}` : `no → ${e.to}`); o.value = v; sel.append(o); }
        sel.value = e.when || "true";
        sel.addEventListener("change", () => { e.when = sel.value; setDirty(true); draw(); });
        box.append(sel);
      }
      inspector.append(box);
    }
    const t = h("div", "wf-acts"); t.append(applyBtn); inspector.append(t, msg);
  }

  // ---- approval banner (outward steps not yet approved)
  function paintApproval() {
    approveBox.replaceChildren();
    const v = W.view_;
    if (!v || !v.needsApproval?.length) { approveBox.hidden = true; return; }
    approveBox.hidden = false;
    const p = h("p", "", "These steps act outside Daebot and will not run until you approve them. A test run shows what they would do without doing it:");
    const ul = h("ul", "");
    for (const s of v.needsApproval) ul.append(h("li", "", `${s.label}: ${s.effect} (${s.type})`));
    const yes = btn("Review and approve", "btn-primary mw-btn");
    yes.disabled = W.dirty;
    yes.addEventListener("click", async () => {
      if (W.dirty) { status(enote, "Save your changes first, then approve.", true); return; }
      const lines = v.needsApproval.map((s) => `• ${s.label}: ${s.effect} (${s.type})`).join("\n");
      if (!confirm(`Approve "${v.name}"?\n\nThese steps will be allowed to act outside Daebot every time this workflow runs:\n\n${lines}\n\nIf anyone changes them later, they stop until you approve again.`)) return;
      try { const r = await json(`/ws/workflows/wf/${encodeURIComponent(v.name)}/approve`, { method: "POST", body: JSON.stringify({ hash: W.hash }) }); W.view_ = r.workflow; await openWf(v.name); status(enote, "Approved."); }
      catch (e) { status(enote, err(e), true); }
    });
    approveBox.append(p, ul, yes);
  }

  function paintMeta() {
    const v = W.view_;
    if (!v) { meta.hidden = true; hookRow.hidden = true; return; }
    titleEl.textContent = v.name;
    const parts = [triggerWords(v.trigger, v.schedule), v.trigger.type === "manual" ? "" : v.enabled ? "On" : "Off"].filter(Boolean);
    if (v.enabled && v.nextDueAt) parts.push(`next run ${new Date(v.nextDueAt).toLocaleString()}`);
    if (v.uses?.length) parts.push(`uses ${v.uses.map((u) => needStatus(u, W.providers).label).join(", ")}`);
    if (v.credentials?.length) parts.push(`credentials ${v.credentials.join(", ")}`);
    if (v.mindDocId) parts.push("a copy is kept in your MIND");
    meta.replaceChildren();
    if (v.description) meta.append(h("span", "wf-desc", v.description), h("br"));
    meta.append(document.createTextNode(parts.join(" · ")));
    meta.hidden = false;
    onoff.hidden = v.trigger.type === "manual";
    onoff.textContent = v.enabled ? "Turn off" : "Turn on";
    testIn.hidden = v.trigger.type !== "webhook";
    if (v.trigger.type === "webhook" && !testArea.value.trim()) {
      const t = W.templates.find((x) => v.name === x.name || v.name.startsWith(`${x.name}-`));
      testArea.value = JSON.stringify(t?.sampleInput || { title: "Daebot test", text: "A sample post from a test run." }, null, 2);
    }
    hookRow.replaceChildren();
    if (v.webhookPath) {
      const url = `${location.origin}${v.webhookPath}`;
      const code = h("code", "wf-url", url);
      const copy = btn("Copy URL");
      copy.addEventListener("click", async () => { try { await writeClipboard(url); copy.textContent = "Copied"; setTimeout(() => { copy.textContent = "Copy URL"; }, 1500); } catch { /* select it instead */ } });
      hookRow.append(h("span", "mw-sub", v.enabled ? "Webhook (POST JSON):" : "Webhook (turn the workflow on first):"), code, copy);
      hookRow.hidden = false;
    } else hookRow.hidden = true;
  }

  function paintRuns(runs, openFirst) {
    runsBox.replaceChildren(h("h3", "wf-ih", "Runs"));
    if (!runs?.length) { runsBox.append(h("p", "mw-sub", "No runs yet. Test run shows what each step does without changing anything.")); return; }
    runsBox.append(runList(runs.slice(0, 8), openFirst));
  }

  async function openWf(name, openFirstRun) {
    if (W.dirty && W.cur && W.cur !== name && !confirm("This workflow has changes that are not saved. Leave it?")) return;
    try {
      const r = await json(`/ws/workflows/wf/${encodeURIComponent(name)}`);
      if (!W.providersRead) void loadProviders().then(() => { if (W.cur === name) paintMeta(); });
      W.cur = name; W.def = r.def; W.view_ = r.view; W.hash = r.approvalHash || ""; W.sensitive = r.sensitive || []; W.sel = ""; W.linking = false;
      if (!addType.options.length) addType.replaceChildren(Object.assign(h("option", "", "Add a step…"), { value: "" }), ...W.catalog.filter((t) => t.type !== "trigger").map((t) => { const o = h("option", "", t.label); o.value = t.type; return o; }));
      addType.value = "";
      testArea.value = "";
      for (const b of Object.values(tabBtns)) b.setAttribute("aria-selected", "false");
      body.hidden = true; editorEl.hidden = false;
      setDirty(false); paintMeta(); paintApproval(); paintRuns(r.runs, openFirstRun); credsBox.hidden = true;
      requestAnimationFrame(() => { draw(); fitView(); });
      inspect();
    } catch (e) { status(note, err(e), true); }
  }

  async function testRun(sample) {
    if (!W.cur) return;
    testBtn.disabled = true; testBtn.textContent = "Testing…"; status(enote, "Test run: reads run for real; saves, sends and posts are only shown. MIND steps can take up to a minute.");
    let input = null;
    if (W.view_?.trigger.type === "webhook") {
      if (sample && !testArea.value.trim()) testArea.value = JSON.stringify(sample, null, 2);
      try { input = JSON.parse(testArea.value || "null"); } catch { status(enote, "The test body is not valid JSON.", true); testBtn.disabled = false; testBtn.textContent = "Test run"; return; }
    }
    try {
      const r = await json(`/ws/workflows/wf/${encodeURIComponent(W.cur)}/run`, { method: "POST", body: JSON.stringify({ test: true, input }) });
      status(enote, r.run.status === "ok" ? "Test run passed. Open it below to see what each step did. Switch the workflow on when you are happy with it." : `${statusWord(r.run)}${r.run.error ? `: ${friendly(r.run.error)}` : ""}`, r.run.status !== "ok");
      const g2 = await json(`/ws/workflows/wf/${encodeURIComponent(W.cur)}`); W.view_ = g2.view; paintMeta(); paintRuns(g2.runs, true);
    } catch (e) { status(enote, err(e), true); }
    finally { testBtn.disabled = W.dirty; testBtn.textContent = "Test run"; }
  }

  // ---- editor actions
  addType.addEventListener("change", () => {
    const type = addType.value; addType.value = ""; if (!type || !W.def) return;
    const parent = byId().get(W.sel);
    const id = newNodeId(type, W.def.nodes);
    const kids = parent ? W.def.edges.filter((e) => e.from === parent.id).length : 0;
    const n = { id, type, params: {}, x: parent ? parent.x + NODE_W + 70 : 0, y: parent ? parent.y + kids * (NODE_H + 40) : Math.max(0, ...W.def.nodes.map((x) => x.y)) + NODE_H + 40 };
    W.def.nodes.push(n);
    if (parent) W.def.edges.push(parent.type === "if" ? { from: parent.id, to: id, when: "true" } : { from: parent.id, to: id });
    W.sel = id; setDirty(true); draw(); inspect();
  });
  link.addEventListener("click", () => { if (!W.sel) return; W.linking = !W.linking; status(enote, W.linking ? "Now tap the step this one should feed." : ""); draw(); });
  del.addEventListener("click", () => {
    if (!W.def || !W.sel) return;
    if (byId().get(W.sel)?.type === "trigger") return;
    W.def.nodes = W.def.nodes.filter((n) => n.id !== W.sel);
    W.def.edges = W.def.edges.filter((e) => e.from !== W.sel && e.to !== W.sel);
    W.sel = ""; setDirty(true); draw(); inspect();
  });
  fit.addEventListener("click", fitView);
  save.addEventListener("click", async () => {
    if (!W.cur || !W.dirty) return;
    save.disabled = true; save.textContent = "Saving…";
    try {
      const r = await json(`/ws/workflows/wf/${encodeURIComponent(W.cur)}`, { method: "PUT", body: JSON.stringify({ workflow: W.def }) });
      setDirty(false);
      status(enote, r.approvalVoided ? "Saved. Its outward steps changed, so it needs your approval again and was turned off." : "Saved.");
      await openWf(r.workflow.name);
    } catch (e) { setDirty(true); status(enote, err(e), true); }
  });
  testBtn.addEventListener("click", () => void testRun());
  run.addEventListener("click", async () => {
    if (!W.cur) return;
    if (W.view_?.needsApproval?.length) { status(enote, "Approve its outward steps first, or use Test run.", true); return; }
    run.disabled = true; run.textContent = "Running…";
    let input = null;
    if (W.view_?.trigger.type === "webhook") { try { input = JSON.parse(testArea.value || "null"); } catch { /* none */ } }
    try { const r = await json(`/ws/workflows/wf/${encodeURIComponent(W.cur)}/run`, { method: "POST", body: JSON.stringify({ input }) }); status(enote, runWords(r.run) + (r.run.error ? ` — ${r.run.error}` : ""), r.run.status !== "ok"); const g2 = await json(`/ws/workflows/wf/${encodeURIComponent(W.cur)}`); W.view_ = g2.view; paintMeta(); paintRuns(g2.runs, true); }
    catch (e) { status(enote, err(e), true); }
    finally { run.disabled = false; run.textContent = "Run now"; }
  });
  onoff.addEventListener("click", async () => {
    if (!W.view_) return;
    try { const r = await json(`/ws/workflows/wf/${encodeURIComponent(W.cur)}/enable`, { method: "POST", body: JSON.stringify({ on: !W.view_.enabled }) }); W.view_ = r.workflow; paintMeta(); status(enote, r.workflow.enabled ? `On. ${triggerWords(r.workflow.trigger, r.workflow.schedule)}.` : "Turned off."); void loadList(); }
    catch (e) { status(enote, err(e), true); }
  });
  remove.addEventListener("click", async () => {
    if (!W.cur || !confirm(`Delete the workflow "${W.cur}" and its run history?`)) return;
    try { await json(`/ws/workflows/wf/${encodeURIComponent(W.cur)}`, { method: "DELETE" }); W.cur = null; W.dirty = false; await loadList(); show("mine"); } catch (e) { status(enote, err(e), true); }
  });

  // ---- credentials: names only come back; a value is sent once and never shown again
  async function paintCreds() {
    credsBox.replaceChildren(h("h3", "wf-ih", "Credentials"));
    if (!W.credsOn) { credsBox.append(h("p", "mw-sub", "Credential storage is off on this server.")); return; }
    credsBox.append(h("p", "mw-sub", "API keys and tokens for your workflows. They are encrypted, only your workflows can use them (as {{creds.name}}), and they are never shown again or given to Daebot."));
    try {
      const r = await json("/ws/workflows/credentials");
      const ul = h("ul", "wf-credlist");
      for (const c of r.credentials || []) {
        const li = h("li", "");
        const x = btn("Remove");
        x.addEventListener("click", async () => { if (!confirm(`Remove the credential ${c.name}?`)) return; await json(`/ws/workflows/credentials/${encodeURIComponent(c.name)}`, { method: "DELETE" }).catch(() => {}); void paintCreds(); });
        li.append(h("code", "", c.name), x); ul.append(li);
      }
      const nameIn = h("input", "mw-input"); nameIn.placeholder = "name (e.g. weather_key)"; nameIn.setAttribute("aria-label", "Credential name");
      const valIn = h("input", "mw-input"); valIn.type = "password"; valIn.placeholder = "value"; valIn.autocomplete = "off"; valIn.setAttribute("aria-label", "Credential value");
      const add = btn("Save credential", "btn-primary mw-btn");
      const msg = h("p", "mw-note"); msg.hidden = true;
      add.addEventListener("click", async () => {
        const name = nameIn.value.trim().toLowerCase();
        if (!/^[a-z][a-z0-9_]{0,31}$/.test(name)) { status(msg, "Name: lower_snake_case, starting with a letter.", true); return; }
        try { await json(`/ws/workflows/credentials/${encodeURIComponent(name)}`, { method: "PUT", body: JSON.stringify({ value: valIn.value }) }); valIn.value = ""; nameIn.value = ""; void paintCreds(); }
        catch (e) { status(msg, err(e), true); }
      });
      const form = h("div", "wf-acts"); form.append(nameIn, valIn, add);
      credsBox.append(ul, form, msg);
    } catch (e) { credsBox.append(h("p", "mw-note warn", err(e))); }
  }
  credsBtn.addEventListener("click", () => { credsBox.hidden = !credsBox.hidden; credsBtn.setAttribute("aria-pressed", String(!credsBox.hidden)); if (!credsBox.hidden) void paintCreds(); });

  // ---- canvas interaction: drag steps, pan, zoom, connect
  let drag = null;
  const pt = (ev) => { const r = sv.getBoundingClientRect(); return { x: (ev.clientX - r.left - W.k.x) / W.k.k, y: (ev.clientY - r.top - W.k.y) / W.k.k }; };
  sv.addEventListener("pointerdown", (ev) => {
    const ng = ev.target.closest?.(".wf-node");
    if (ng && W.def) {
      const id = ng.getAttribute("data-id");
      if (W.linking && W.sel && id !== W.sel) {
        const to = byId().get(id);
        if (to?.type === "trigger") { status(enote, "Nothing can feed the trigger.", true); }
        else if (!W.def.edges.some((e) => e.from === W.sel && e.to === id)) { const from = byId().get(W.sel); W.def.edges.push(from?.type === "if" ? { from: W.sel, to: id, when: "true" } : { from: W.sel, to: id }); setDirty(true); status(enote, ""); }
        W.linking = false; W.sel = id; draw(); inspect(); return;
      }
      const n = byId().get(id); const p = pt(ev);
      W.sel = id; drag = { kind: "node", n, dx: p.x - n.x, dy: p.y - n.y, moved: false }; draw(); inspect();
    } else { drag = { kind: "pan", sx: ev.clientX, sy: ev.clientY, x: W.k.x, y: W.k.y, moved: false }; }
    sv.setPointerCapture(ev.pointerId);
  });
  sv.addEventListener("pointermove", (ev) => {
    if (!drag) return;
    if (drag.kind === "node") { const p = pt(ev); drag.n.x = Math.round(p.x - drag.dx); drag.n.y = Math.round(p.y - drag.dy); drag.moved = true; draw(); }
    else { W.k.x = drag.x + ev.clientX - drag.sx; W.k.y = drag.y + ev.clientY - drag.sy; drag.moved = true; apply(); }
  });
  sv.addEventListener("pointerup", () => {
    if (drag?.kind === "node" && drag.moved) setDirty(true);
    if (drag?.kind === "pan" && !drag.moved && W.sel) { W.sel = ""; draw(); inspect(); }
    drag = null;
  });
  sv.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    const r = sv.getBoundingClientRect(), cx = ev.clientX - r.left, cy = ev.clientY - r.top;
    const k = Math.min(2.5, Math.max(0.15, W.k.k * (ev.deltaY < 0 ? 1.1 : 1 / 1.1)));
    W.k.x = cx - ((cx - W.k.x) * k) / W.k.k; W.k.y = cy - ((cy - W.k.y) * k) / W.k.k; W.k.k = k; apply();
  }, { passive: false });
  stage.addEventListener("keydown", (ev) => {
    if ((ev.key === "Delete" || ev.key === "Backspace") && W.sel && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "")) { ev.preventDefault(); del.click(); }
  });

  async function refresh() {
    status(note, W.list.length ? "" : "Loading your workflows…");
    try {
      await loadList();
      if (W.cur && W.list.some((w) => w.name === W.cur)) { await openWf(W.cur); return; }
      W.cur = null;
      // First visit with nothing yet: the templates are what is useful, so the tab opens on them.
      show(W.view === "mine" && !W.list.length && !W.seen ? "mine" : W.view);
      W.seen = true;
      if (!W.providersRead) void loadProviders().then(() => { if (!W.cur && W.view === "mine" && !W.list.length) paintMine(); });
    } catch (e) { status(note, err(e), true); }
  }
  toggle.addEventListener("click", () => { pane.hidden = !pane.hidden; toggle.setAttribute("aria-expanded", String(!pane.hidden)); if (!pane.hidden) void refresh(); });
  return {
    /** Daebot changed a workflow in chat: refresh the open tab (or open it when asked). */
    noteTool(open = false) { if (!pane.hidden) { if (!W.dirty) void refresh(); } else if (open) toggle.click(); },
  };
}
