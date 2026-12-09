// The Workspace's Workflows tab: the signed-in user's own automation workflows (n8n-style graphs) through /ws/workflows (gateway/workflows.ts).
// See each workflow as a graph, move and connect nodes, edit a node's settings, add or remove nodes, run it, see its runs, switch it on,
// and approve the steps that act outside Daebot (send, post, pay, delete). Credentials are typed here, sent once, and never shown again.
// The approval is the user's own click on the exact steps shown (the server checks the hash of what was reviewed), never Daebot's.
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

/** A plain-words line for a trigger. */
export function triggerWords(t) {
  if (!t || t.type === "manual") return "Runs when you press Run";
  if (t.type === "webhook") return "Runs when its webhook URL is called";
  return `On a schedule: ${t.cron} (${t.tz || "America/New_York"})`;
}

/** The status line of a run. */
export function runWords(r) {
  if (!r) return "";
  const ms = Math.max(0, (r.finishedAt || 0) - (r.startedAt || 0));
  return `${r.status === "ok" ? "Succeeded" : r.status === "blocked" ? "Waiting for your approval" : r.status === "timeout" ? "Timed out" : r.status === "stopped" ? "Stopped" : "Failed"} · ${new Date(r.startedAt).toLocaleString()} · ${ms} ms · ${r.source}`;
}

export function initWorkflows({ $, h, json }) {
  const pane = $("workflows-pane"), toggle = $("btn-workflows");
  if (!pane || !toggle) return null;
  toggle.hidden = false;
  const err = (e) => (e && e.message) || "Something went wrong";
  const btn = (label, cls = "btn-quiet mw-btn") => { const b = h("button", cls, label); b.type = "button"; return b; };
  const status = (el, text, warn = false) => { el.textContent = text || ""; el.classList.toggle("warn", !!warn); el.hidden = !text; };

  const W = { list: [], catalog: [], templates: [], caps: null, usage: null, cur: null, def: null, view: null, hash: "", sensitive: [], dirty: false, sel: "", linking: false, k: { x: 20, y: 20, k: 1 } };
  const typeInfo = (t) => W.catalog.find((x) => x.type === t);

  // ---- layout
  const pick = h("select", "mw-select"); pick.setAttribute("aria-label", "Your workflows");
  const tplPick = h("select", "mw-select wf-tpl"); tplPick.setAttribute("aria-label", "New workflow from a template");
  const credsBtn = btn("Credentials");
  const bar = h("div", "mw-bar"); bar.append(pick, tplPick, credsBtn);
  const meta = h("p", "mw-note wf-meta"); meta.hidden = true;
  const approveBox = h("div", "wf-approve"); approveBox.hidden = true;
  const addType = h("select", "mw-select wf-add"); addType.setAttribute("aria-label", "Add a node");
  const link = btn("Connect"), del = btn("Delete node"), fit = btn("Fit"), save = btn("Save", "btn-primary mw-btn"), run = btn("Run"), onoff = btn("Turn on"), remove = btn("Delete workflow");
  const tools = h("div", "mw-tools"); tools.append(addType, link, del, fit, save, run, onoff, remove);
  const note = h("p", "mw-note"); note.hidden = true;
  const hookRow = h("div", "wf-hook"); hookRow.hidden = true;
  const stage = h("div", "mw-map wf-map"); stage.tabIndex = 0; stage.setAttribute("aria-label", "Workflow graph. Drag nodes to move them; select one to edit it.");
  const sv = svg("svg", { class: "mw-svg" }); const defs = svg("defs"); const mk = svg("marker", { id: "wf-arrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }); mk.append(svg("path", { d: "M0,0 L10,5 L0,10 z", class: "wf-arrowhead" })); defs.append(mk);
  const g = svg("g"); sv.append(defs, g); stage.append(sv);
  const inspector = h("section", "wf-inspect"); inspector.hidden = true;
  const runsBox = h("section", "wf-runs");
  const credsBox = h("section", "wf-creds"); credsBox.hidden = true;
  const body = h("div", "wf-body"); body.append(stage, inspector);
  pane.append(bar, meta, approveBox, tools, note, hookRow, body, runsBox, credsBox);

  const byId = () => new Map((W.def?.nodes || []).map((n) => [n.id, n]));
  const apply = () => g.setAttribute("transform", `translate(${W.k.x} ${W.k.y}) scale(${W.k.k})`);
  const setDirty = (d) => { W.dirty = d; save.disabled = !d; save.textContent = d ? "Save" : "Saved"; run.disabled = d; };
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
    const k = Math.min(1, Math.max(0.5, Math.min((Wd - 40) / (maxX - minX || 1), (H - 40) / (maxY - minY || 1))));
    W.k = { k, x: (Wd - (maxX - minX) * k) / 2 - minX * k, y: (H - (maxY - minY) * k) / 2 - minY * k };
    apply();
  }

  // ---- inspector: one node's name and settings (JSON), plus the branch of an edge from an "if"
  function inspect() {
    inspector.replaceChildren();
    const n = byId().get(W.sel);
    if (!n) { inspector.hidden = true; return; }
    inspector.hidden = false;
    const info = typeInfo(n.type);
    const head = h("h3", "wf-ih", `${info?.label || n.type}`);
    const desc = h("p", "mw-note", info?.description || ""); desc.hidden = !info?.description;
    const nameIn = h("input", "mw-input"); nameIn.value = n.name || ""; nameIn.placeholder = "Name"; nameIn.setAttribute("aria-label", "Node name");
    const help = h("ul", "wf-params");
    for (const [k, v] of Object.entries(info?.params || {})) { const li = h("li", ""); li.append(h("code", "", k), document.createTextNode(` ${v}`)); help.append(li); }
    const area = h("textarea", "mw-editor mono wf-json"); area.value = JSON.stringify(n.params || {}, null, 2); area.setAttribute("aria-label", "Node settings (JSON)"); area.spellcheck = false;
    const msg = h("p", "mw-note"); msg.hidden = true;
    const applyBtn = btn("Apply", "btn-primary mw-btn");
    applyBtn.addEventListener("click", () => {
      let p;
      try { p = JSON.parse(area.value || "{}"); if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error("Settings must be a JSON object"); }
      catch (e) { status(msg, `Not valid: ${err(e)}`, true); return; }
      n.params = p; n.name = nameIn.value.trim().slice(0, 60) || undefined; status(msg, "Applied. Save the workflow to keep it."); setDirty(true); draw();
    });
    inspector.append(head, desc, nameIn, help, area);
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
    const t = h("div", "mw-tools"); t.append(applyBtn); inspector.append(t, msg);
  }

  // ---- approval banner (sensitive steps not yet approved)
  function paintApproval() {
    approveBox.replaceChildren();
    const v = W.view;
    if (!v || !v.needsApproval?.length) { approveBox.hidden = true; return; }
    approveBox.hidden = false;
    const p = h("p", "", "These steps act outside Daebot and will not run until you approve them:");
    const ul = h("ul", "");
    for (const s of v.needsApproval) ul.append(h("li", "", `${s.label} — ${s.effect} (${s.type})`));
    const yes = btn("Review and approve", "btn-primary mw-btn");
    yes.disabled = W.dirty;
    yes.addEventListener("click", async () => {
      if (W.dirty) { status(note, "Save your changes first, then approve.", true); return; }
      const lines = v.needsApproval.map((s) => `• ${s.label}: ${s.effect} (${s.type})`).join("\n");
      if (!confirm(`Approve "${v.name}"?\n\nThese steps will be allowed to act outside Daebot every time this workflow runs:\n\n${lines}\n\nIf anyone changes them later, they stop until you approve again.`)) return;
      try { const r = await json(`/ws/workflows/wf/${encodeURIComponent(v.name)}/approve`, { method: "POST", body: JSON.stringify({ hash: W.hash }) }); W.view = r.workflow; await openWf(v.name); status(note, "Approved."); }
      catch (e) { status(note, err(e), true); }
    });
    approveBox.append(p, ul, yes);
  }

  function paintMeta() {
    const v = W.view;
    if (!v) { meta.hidden = true; hookRow.hidden = true; return; }
    const parts = [triggerWords(v.trigger), v.enabled ? "ON" : "Off"];
    if (v.nextDueAt) parts.push(`next ${new Date(v.nextDueAt).toLocaleString()}`);
    if (v.credentials?.length) parts.push(`uses ${v.credentials.join(", ")}`);
    if (v.mindDocId) parts.push("saved in your MIND");
    status(meta, parts.join(" · "));
    onoff.hidden = v.trigger.type === "manual";
    onoff.textContent = v.enabled ? "Turn off" : "Turn on";
    hookRow.replaceChildren();
    if (v.webhookPath) {
      const url = `${location.origin}${v.webhookPath}`;
      const code = h("code", "wf-url", url);
      const copy = btn("Copy URL");
      copy.addEventListener("click", async () => { try { await writeClipboard(url); copy.textContent = "Copied"; setTimeout(() => { copy.textContent = "Copy URL"; }, 1500); } catch { /* select it instead */ } });
      hookRow.append(h("span", "mw-note", v.enabled ? "Webhook (POST JSON):" : "Webhook (turn the workflow on first):"), code, copy);
      hookRow.hidden = false;
    } else hookRow.hidden = true;
  }

  function paintRuns(runs) {
    runsBox.replaceChildren();
    runsBox.append(h("h3", "wf-ih", "Runs"));
    if (!runs?.length) { runsBox.append(h("p", "mw-note", "No runs yet. Press Run to test it.")); return; }
    const ul = h("ul", "wf-runlist");
    for (const r of runs) {
      const li = h("li", `wf-run s-${r.status}`);
      const top = h("button", "wf-run-h", runWords(r)); top.type = "button"; top.setAttribute("aria-expanded", "false");
      const det = h("div", "wf-run-d"); det.hidden = true;
      if (r.error) det.append(h("p", "wf-err", r.error));
      for (const s of r.steps || []) {
        const row = h("div", `wf-step s-${s.status}`);
        row.append(h("span", "wf-step-n", `${s.status === "ok" ? "✓" : s.status === "skipped" ? "·" : "✗"} ${s.id}`), h("span", "wf-step-t", `${s.type} · ${s.ms} ms`));
        if (s.error || s.preview) row.append(h("pre", "wf-step-p", (s.error || s.preview).slice(0, 1200)));
        det.append(row);
      }
      top.addEventListener("click", () => { det.hidden = !det.hidden; top.setAttribute("aria-expanded", String(!det.hidden)); });
      li.append(top, det); ul.append(li);
    }
    runsBox.append(ul);
  }

  async function loadList(keep) {
    status(note, "Loading your workflows…");
    try {
      const r = await json("/ws/workflows");
      W.list = r.workflows || []; W.catalog = r.nodeTypes || []; W.templates = r.templates || []; W.caps = r.caps; W.usage = r.usage; W.credsOn = r.credentialsEnabled;
      tplPick.replaceChildren(h("option", "", "New from template…"), ...W.templates.map((t) => { const o = h("option", "", t.name); o.value = t.name; o.title = t.description; return o; }), (() => { const o = h("option", "", "Blank workflow"); o.value = "__blank"; return o; })());
      tplPick.firstChild.value = "";
      addType.replaceChildren(h("option", "", "Add node…"), ...W.catalog.filter((t) => t.type !== "trigger").map((t) => { const o = h("option", "", t.label); o.value = t.type; return o; }));
      addType.firstChild.value = "";
      pick.replaceChildren(...W.list.map((w) => { const o = h("option", "", `${w.name}${w.enabled ? " · on" : ""}${w.needsApproval.length ? " · needs approval" : ""}`); o.value = w.name; return o; }));
      pick.hidden = !W.list.length;
      const capLine = W.caps ? `${W.list.length} of ${W.caps.maxWorkflows} workflows · ${W.usage?.runs ?? 0} of ${W.caps.runsPerDay} runs today` : "";
      if (!W.list.length) {
        W.cur = null; W.def = null; W.view = null; draw(); tools.hidden = true; body.hidden = true; runsBox.hidden = true; paintMeta(); paintApproval(); inspector.hidden = true;
        status(note, `No workflows yet. Start from a template above, or ask Daebot: "every weekday at 8, triage my inbox into a digest in MIND". ${capLine}`);
        return;
      }
      tools.hidden = false; body.hidden = false; runsBox.hidden = false; status(note, capLine);
      await openWf(keep && W.list.some((w) => w.name === keep) ? keep : (W.cur && W.list.some((w) => w.name === W.cur) ? W.cur : W.list[0].name));
    } catch (e) { status(note, err(e), true); }
  }
  async function openWf(name) {
    if (W.dirty && W.cur && W.cur !== name && !confirm("This workflow has changes that are not saved. Leave it?")) { pick.value = W.cur; return; }
    try {
      const r = await json(`/ws/workflows/wf/${encodeURIComponent(name)}`);
      W.cur = name; W.def = r.def; W.view = r.view; W.hash = r.approvalHash || ""; W.sensitive = r.sensitive || []; W.sel = ""; W.linking = false;
      pick.value = name; setDirty(false); draw(); fitView(); inspect(); paintMeta(); paintApproval(); paintRuns(r.runs);
    } catch (e) { status(note, err(e), true); }
  }

  // ---- actions
  pick.addEventListener("change", () => void openWf(pick.value));
  tplPick.addEventListener("change", async () => {
    const t = tplPick.value; tplPick.value = ""; if (!t) return;
    const suggested = t === "__blank" ? "my-workflow" : t;
    const name = prompt("Name the workflow (lower-case-with-dashes)", suggested); if (!name || !name.trim()) return;
    const body = t === "__blank"
      ? { workflow: { name: name.trim().toLowerCase(), trigger: { type: "manual" }, nodes: [{ id: "start", type: "trigger", params: {} }], edges: [] } }
      : { from_template: t, name: name.trim().toLowerCase() };
    try { const r = await json("/ws/workflows", { method: "POST", body: JSON.stringify(body) }); await loadList(r.workflow.name); } catch (e) { status(note, err(e), true); }
  });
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
  link.addEventListener("click", () => { if (!W.sel) return; W.linking = !W.linking; status(note, W.linking ? "Now tap the node this one should feed." : ""); draw(); });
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
      status(note, r.approvalVoided ? "Saved. Its outward steps changed, so it needs your approval again and was turned off." : "Saved.");
      await openWf(r.workflow.name);
    } catch (e) { setDirty(true); status(note, err(e), true); }
  });
  run.addEventListener("click", async () => {
    if (!W.cur) return;
    run.disabled = true; run.textContent = "Running…";
    try { const r = await json(`/ws/workflows/wf/${encodeURIComponent(W.cur)}/run`, { method: "POST", body: "{}" }); status(note, runWords(r.run) + (r.run.error ? ` — ${r.run.error}` : ""), r.run.status !== "ok"); await openWf(W.cur); }
    catch (e) { status(note, err(e), true); }
    finally { run.disabled = false; run.textContent = "Run"; }
  });
  onoff.addEventListener("click", async () => {
    if (!W.view) return;
    try { const r = await json(`/ws/workflows/wf/${encodeURIComponent(W.cur)}/enable`, { method: "POST", body: JSON.stringify({ on: !W.view.enabled }) }); W.view = r.workflow; paintMeta(); status(note, r.workflow.enabled ? "Turned on." : "Turned off."); await loadList(W.cur); }
    catch (e) { status(note, err(e), true); }
  });
  remove.addEventListener("click", async () => {
    if (!W.cur || !confirm(`Delete the workflow "${W.cur}" and its run history?`)) return;
    try { await json(`/ws/workflows/wf/${encodeURIComponent(W.cur)}`, { method: "DELETE" }); W.cur = null; W.dirty = false; await loadList(); } catch (e) { status(note, err(e), true); }
  });

  // ---- credentials: names only come back; a value is sent once and never shown again
  async function paintCreds() {
    credsBox.replaceChildren(h("h3", "wf-ih", "Credentials"));
    if (!W.credsOn) { credsBox.append(h("p", "mw-note", "Credential storage is off on this server.")); return; }
    credsBox.append(h("p", "mw-note", "API keys and tokens for your workflows. They are encrypted, only your workflows can use them (as {{creds.name}}), and they are never shown again or given to Daebot."));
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
      const form = h("div", "mw-tools"); form.append(nameIn, valIn, add);
      credsBox.append(ul, form, msg);
    } catch (e) { credsBox.append(h("p", "mw-note warn", err(e))); }
  }
  credsBtn.addEventListener("click", () => { credsBox.hidden = !credsBox.hidden; credsBtn.setAttribute("aria-pressed", String(!credsBox.hidden)); if (!credsBox.hidden) void paintCreds(); });

  // ---- canvas interaction: drag nodes, pan, zoom, connect
  let drag = null;
  const pt = (ev) => { const r = sv.getBoundingClientRect(); return { x: (ev.clientX - r.left - W.k.x) / W.k.k, y: (ev.clientY - r.top - W.k.y) / W.k.k }; };
  sv.addEventListener("pointerdown", (ev) => {
    const ng = ev.target.closest?.(".wf-node");
    if (ng && W.def) {
      const id = ng.getAttribute("data-id");
      if (W.linking && W.sel && id !== W.sel) {
        const to = byId().get(id);
        if (to?.type === "trigger") { status(note, "Nothing can feed the trigger.", true); }
        else if (!W.def.edges.some((e) => e.from === W.sel && e.to === id)) { const from = byId().get(W.sel); W.def.edges.push(from?.type === "if" ? { from: W.sel, to: id, when: "true" } : { from: W.sel, to: id }); setDirty(true); status(note, ""); }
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

  toggle.addEventListener("click", () => { pane.hidden = !pane.hidden; toggle.setAttribute("aria-expanded", String(!pane.hidden)); if (!pane.hidden) void loadList(W.cur); });
  return {
    /** Daebot changed a workflow in chat: refresh the open tab (or open it when asked). */
    noteTool(open = false) { if (!pane.hidden) void loadList(W.cur); else if (open) toggle.click(); },
  };
}
