// Daebot Studio, the Projects room: one board for Workspace > Project > To-do, read and written straight on the signed-in user's MIND through
// the gateway's /work API (src/gateway/work.ts). These are the very rows MIND's Life board, the mind_todos tool and the Astra AI client portal
// show, so a card moved here is moved everywhere, and a change made anywhere else shows here on the next poll (every 10 seconds while open).
// Left: the workspace switcher and the projects with their rollup. Right: filters (All, Needs you, Running now, Bots), a search, and the kanban
// (Open, In progress, Blocked, Done). A card opens the detail panel: fields, the checklist (spec.steps), the thread (comment, ask, decide,
// reply), and "Give to a bot", which hands the to-do to a Daebot bot as a task in its own thread; the bot's report lands back on the card.
// Everything is built with createElement and textContent: no innerHTML. Pure helpers are exported for tests.

export const WORK_MS = 10000;
export const COLUMNS = [["open", "Open"], ["in_progress", "In progress"], ["blocked", "Blocked"], ["done", "Done"]];
export const WORK_FILTERS = [["all", "All"], ["needs", "Needs you"], ["running", "Running now"], ["bots", "With bots"]];
export const PRIORITY_LABEL = { none: "No priority", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };
export const PORTAL_LABEL = { requested: "Requested", scoped: "Scoped", in_progress: "In progress", in_review: "In review", feedback: "Feedback", complete: "Complete", on_hold: "On hold", declined: "Declined" };
export const DONE_SHOWN = 25;
const NEEDS_STATES = ["needs_anthony", "needs_owner", "needs_you", "waiting_on_owner"];

/** A to-do that waits on the owner: an unanswered question or decision, or a worker that parked itself for the owner. */
export const needsYou = (t) => !!t && t.status !== "done" && (!!t.waiting || (!!t.dispatch && NEEDS_STATES.includes(t.dispatch.state)));
/** A to-do a parallel worker is running right now (spec.dispatch_state running). */
export const runningNow = (t) => !!t && t.status !== "done" && !!t.dispatch && t.dispatch.state === "running";
export const withBot = (t) => !!t && !!t.assignee && !!t.assignee.bot;

/** The board's cards under a filter and a search. */
export function filterTodos(todos, f, q, projectId) {
  let list = Array.isArray(todos) ? todos.filter((t) => t && typeof t.title === "string") : [];
  if (projectId) list = list.filter((t) => t.projectId === projectId);
  if (f === "needs") list = list.filter(needsYou);
  else if (f === "running") list = list.filter(runningNow);
  else if (f === "bots") list = list.filter(withBot);
  const s = String(q || "").trim().toLowerCase();
  if (s) list = list.filter((t) => `${t.title}\n${t.description}\n${t.projectTitle}\n${(t.tags || []).join(" ")}\n${t.assignee ? t.assignee.label : ""}`.toLowerCase().includes(s));
  return list;
}

/** Counts for the filter pills (within the chosen project). */
export function filterCounts(todos, projectId) {
  const list = filterTodos(todos, "all", "", projectId);
  return { all: list.length, needs: list.filter(needsYou).length, running: list.filter(runningNow).length, bots: list.filter(withBot).length };
}

const PRI_RANK = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };
/** Cards per column: needs-you and running first, then priority, then due date, then MIND's own position. Done: newest first. */
export function columnsOf(list) {
  const out = { open: [], in_progress: [], blocked: [], done: [] };
  for (const t of list) (out[t.status] || out.open).push(t);
  const rank = (t) => [needsYou(t) ? 0 : 1, runningNow(t) ? 0 : 1, PRI_RANK[t.priority] ?? 4, t.due || "9999-99-99", t.position || 0];
  const cmp = (a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) { if (x[i] < y[i]) return -1; if (x[i] > y[i]) return 1; } return 0; };
  for (const k of ["open", "in_progress", "blocked"]) out[k].sort(cmp);
  out.done.sort((a, b) => String(b.completedAt || b.updatedAt || "").localeCompare(String(a.completedAt || a.updatedAt || "")));
  return out;
}

/** "3/6" for a checklist, "" when there is none. */
export const stepsText = (steps) => (Array.isArray(steps) && steps.length ? `${steps.filter((s) => s.done).length}/${steps.length}` : "");
/** Percent done of a project rollup (server percent when given). */
export function progressPct(p) {
  if (!p) return 0;
  if (typeof p.percent === "number" && p.percent > 0) return Math.max(0, Math.min(100, Math.round(p.percent)));
  return p.total ? Math.round((100 * (p.done || 0)) / p.total) : 0;
}
/** A project's rollup from the to-dos on the board (the same counts MIND's /projects/{id}/progress gives). */
export function rollup(todos, projectId) {
  const r = { total: 0, open: 0, in_progress: 0, blocked: 0, done: 0, waiting_on_reply: 0, percent: 0 };
  for (const t of Array.isArray(todos) ? todos : []) {
    if (!t || t.projectId !== projectId) continue;
    r.total++; r[t.status in r ? t.status : "open"]++;
    if (t.waiting && t.status !== "done") r.waiting_on_reply++;
  }
  r.percent = r.total ? Math.round((100 * r.done) / r.total) : 0;
  return r;
}
/** Due label and whether it is late (date strings compared as YYYY-MM-DD in local time). */
export function dueInfo(due, today) {
  if (!due) return null;
  const d = String(due).slice(0, 10);
  const t = today || new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return { text: d === t ? "Due today" : `Due ${d}`, late: d < t, today: d === t };
}
/** Who a card is with, as a short label. */
export function assigneeText(a, bots) {
  if (!a || !a.id || a.type === "unassigned") return "";
  if (a.bot) { const b = (bots || []).find((x) => x.slug === a.bot); return b ? b.name : a.bot; }
  return a.label || a.id;
}
/** Sort the workspace list: client portal workspaces, then the rest, by name. */
export function sortWorkspaces(ws) {
  return (Array.isArray(ws) ? ws.slice() : []).sort((a, b) => (a.client === b.client ? String(a.name).localeCompare(String(b.name)) : a.client ? -1 : 1));
}
/** The workspace picker's groups. A MIND you hold that has no projects yet is folded away until asked for; the open one always shows. */
export function workspaceGroups(ws, open, showEmpty) {
  const all = Array.isArray(ws) ? ws : [];
  const held = all.filter((w) => w.mind && !w.client);
  const empty = (w) => w.projects === 0;
  const name = (w) => { const own = w.name === `${w.mind}'s MIND`; return own || !w.mind || w.client ? w.name : `${w.mind}: ${w.name}`; };
  const row = (w) => ({ id: w.id, name: name(w) });
  const by = (a, b) => a.name.localeCompare(b.name);
  const shown = held.filter((w) => showEmpty || !empty(w) || w.id === open);
  const groups = [["Client portal (Astra AI)", all.filter((w) => w.client).map(row)], ["Your workspaces", all.filter((w) => !w.client && !w.mind).map(row)], ["Your other MINDs", shown.map(row).sort(by)]];
  return { groups: groups.filter(([, rows]) => rows.length), folded: held.length - shown.length };
}
/** Tags typed as "a, b, c". */
export const parseTags = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 20);
/** Decision options typed one per line or comma separated. */
export const parseOptions = (s) => String(s || "").split(/\n|,/).map((x) => x.trim()).filter(Boolean).slice(0, 8);

const WS_KEY = "daebot.studio.work.ws";
const SHOW_EMPTY = "*empty*";
const enc = encodeURIComponent;

/** The goal chip on a project card: "Goal · Reach $10k MRR". */
export const goalChipText = (g) => (g && g.title ? `Goal · ${g.title}` : "");

export function initProjects({ json, h, ago, app, goals }) {
  // Goals (web/studio-goals.js): the Studio passes its goals and the link call; without them the board works as before.
  const goalList = () => (goals && typeof goals.list === "function" ? goals.list() : []);
  const goalOf = (pid) => goalList().find((g) => Array.isArray(g.projects) && g.projects.some((x) => x.id === pid));
  const st = { open: false, ws: "", workspaces: [], me: "", bots: [], botTurns: false, projects: [], todos: [], project: "", filter: "all", q: "", at: 0, timer: 0, loading: false, error: "", detail: null, thread: [], threadFor: "", busy: false, showAllDone: false, drag: "" };
  try { st.ws = localStorage.getItem(WS_KEY) || ""; } catch { /* per-viewer only */ }
  const post = (path, body, method = "POST") => json(path, { method, body: JSON.stringify(body || {}) });

  const el = h("div", "pj-wrap");
  // ---- head ----
  const head = h("div", "pj-head");
  const tbox = h("div", "pj-titlebox");
  tbox.append(h("h2", "pj-title", "Projects"), h("p", "pj-sub", "Your MIND workspaces, projects and to-dos. The same cards MIND and the Astra AI portal show: a change here shows there, and back."));
  const wsLabel = h("label", "pj-ws"); wsLabel.append(h("span", "pj-lbl", "Workspace"));
  const wsSel = h("select", "pj-select"); wsSel.setAttribute("aria-label", "Workspace");
  wsLabel.append(wsSel);
  const sync = h("span", "pj-sync", ""); sync.setAttribute("role", "status"); sync.setAttribute("aria-live", "polite");
  const refreshBtn = h("button", "pj-btn ghost", "Refresh"); refreshBtn.type = "button";
  const headRight = h("div", "pj-head-right"); headRight.append(wsLabel, sync, refreshBtn);
  head.append(tbox, headRight);
  const note = h("p", "pj-note", ""); note.hidden = true; note.setAttribute("role", "alert");

  // ---- projects column ----
  const side = h("aside", "pj-side"); side.setAttribute("aria-label", "Projects");
  const sideHead = h("div", "pj-side-head"); sideHead.append(h("strong", "pj-h", "PROJECTS"));
  const newProjBtn = h("button", "pj-btn small", "+ Project"); newProjBtn.type = "button"; sideHead.append(newProjBtn);
  const projForm = h("form", "pj-newproj"); projForm.hidden = true;
  const projTitle = h("input", "pj-input"); projTitle.type = "text"; projTitle.placeholder = "Project name"; projTitle.maxLength = 300; projTitle.setAttribute("aria-label", "New project name");
  const projAdd = h("button", "pj-btn", "Add"); projAdd.type = "submit";
  projForm.append(projTitle, projAdd);
  const projList = h("ul", "pj-projects");
  side.append(sideHead, projForm, projList);

  // ---- board ----
  const main = h("section", "pj-main"); main.setAttribute("aria-label", "To-dos");
  const bar = h("div", "pj-bar");
  const pills = h("div", "pj-pills"); pills.setAttribute("role", "group"); pills.setAttribute("aria-label", "Filter to-dos");
  for (const [key, label] of WORK_FILTERS) {
    const b = h("button", "pj-pill"); b.type = "button"; b.dataset.key = key; b.setAttribute("aria-pressed", String(key === st.filter));
    b.append(h("span", "", label), h("b", "", "0"));
    b.addEventListener("click", () => { st.filter = key; paint(); });
    pills.append(b);
  }
  const search = h("input", "pj-input pj-search"); search.type = "search"; search.placeholder = "Search to-dos"; search.setAttribute("aria-label", "Search to-dos");
  search.addEventListener("input", () => { st.q = search.value; paintBoard(); });
  const newTodoBtn = h("button", "pj-btn", "+ To-do"); newTodoBtn.type = "button";
  bar.append(pills, search, newTodoBtn);
  const todoForm = h("form", "pj-newtodo"); todoForm.hidden = true; todoForm.setAttribute("aria-label", "New to-do");
  const todoTitle = h("input", "pj-input"); todoTitle.type = "text"; todoTitle.placeholder = "What needs doing?"; todoTitle.maxLength = 300; todoTitle.setAttribute("aria-label", "To-do title");
  const todoProj = h("select", "pj-select"); todoProj.setAttribute("aria-label", "Project");
  const todoPri = h("select", "pj-select"); todoPri.setAttribute("aria-label", "Priority");
  for (const [k, v] of Object.entries(PRIORITY_LABEL)) { const o = h("option", "", v); o.value = k; todoPri.append(o); }
  const todoDue = h("input", "pj-input"); todoDue.type = "date"; todoDue.setAttribute("aria-label", "Due date");
  const todoAdd = h("button", "pj-btn", "Add"); todoAdd.type = "submit";
  todoForm.append(todoTitle, todoProj, todoPri, todoDue, todoAdd);
  const running = h("div", "pj-running"); running.hidden = true; running.setAttribute("aria-label", "Workers running now");
  const board = h("div", "pj-board");
  main.append(bar, todoForm, running, board);

  // ---- detail panel ----
  const panel = h("div", "pj-panel"); panel.hidden = true; panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "false"); panel.setAttribute("aria-label", "To-do");
  const body = h("div", "pj-body"); body.append(side, main, panel);
  el.append(head, note, body);

  // ---- events ----
  wsSel.addEventListener("change", () => { if (wsSel.value === SHOW_EMPTY) { st.showEmpty = true; paintWorkspaces(); return; } st.ws = wsSel.value; st.project = ""; st.projects = []; st.todos = []; st.todosFor = ""; closeDetail(); try { localStorage.setItem(WS_KEY, st.ws); } catch { /* ok */ } paint(); void load(true); });
  refreshBtn.addEventListener("click", () => void load(true));
  newProjBtn.addEventListener("click", () => { projForm.hidden = !projForm.hidden; if (!projForm.hidden) projTitle.focus(); });
  projForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = projTitle.value.trim();
    if (!title || !st.ws) return;
    projAdd.disabled = true;
    try { const r = await post("/work/projects", { workspace_id: st.ws, title }); projTitle.value = ""; projForm.hidden = true; if (r && r.project && r.project.id) st.project = r.project.id; await load(true); }
    catch (err) { flash(err); }
    finally { projAdd.disabled = false; }
  });
  newTodoBtn.addEventListener("click", () => { todoForm.hidden = !todoForm.hidden; if (!todoForm.hidden) { fillProjectSelect(todoProj, st.project); todoTitle.focus(); } });
  todoForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = todoTitle.value.trim();
    if (!title) { todoTitle.focus(); return; }
    if (!todoProj.value) { flash(new Error("Pick a project first (add one on the left if the workspace has none).")); return; }
    todoAdd.disabled = true;
    try {
      await post("/work/todos", { project_id: todoProj.value, workspace_id: st.ws, title, priority: todoPri.value, ...(todoDue.value ? { due_date: todoDue.value } : {}) });
      todoTitle.value = ""; todoDue.value = ""; todoPri.value = "none"; todoForm.hidden = true;
      await loadTodos();
    } catch (err) { flash(err); }
    finally { todoAdd.disabled = false; }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && st.open && !panel.hidden) closeDetail(); });

  function flash(err) { note.textContent = (err && err.message) || String(err); note.hidden = false; setTimeout(() => { if (note.textContent === ((err && err.message) || String(err))) note.hidden = true; }, 8000); }
  function fillProjectSelect(sel, pick) {
    sel.replaceChildren();
    const ph = h("option", "", st.projects.length ? "Project…" : "No projects yet"); ph.value = ""; sel.append(ph);
    for (const p of st.projects) { const o = h("option", "", p.title); o.value = p.id; sel.append(o); }
    sel.value = pick && st.projects.some((p) => p.id === pick) ? pick : st.projects.length === 1 ? st.projects[0].id : "";
  }

  // ---- loading ----
  async function loadWorkspaces() {
    const r = await json("/work/workspaces");
    st.workspaces = sortWorkspaces(r.workspaces || []);
    st.me = r.me || ""; st.bots = Array.isArray(r.bots) ? r.bots : []; st.botTurns = !!r.botTurns;
    if (!st.ws || !st.workspaces.some((w) => w.id === st.ws)) {
      const first = st.workspaces.find((w) => w.client) || st.workspaces[0];
      st.ws = first ? first.id : "";
    }
    paintWorkspaces();
  }
  async function loadProjects() {
    if (!st.ws) { st.projects = []; return; }
    const r = await json(`/work/workspaces/${enc(st.ws)}/projects`);
    st.projects = Array.isArray(r.projects) ? r.projects : [];
    if (st.project && !st.projects.some((p) => p.id === st.project)) st.project = "";
  }
  async function loadTodos() {
    if (!st.ws) { st.todos = []; paint(); return; }
    const r = await json(`/work/todos?workspace_id=${enc(st.ws)}`);
    st.todos = Array.isArray(r.todos) ? r.todos : [];
    st.todosFor = st.ws; st.at = Date.now();
    if (st.detail) { const t = st.todos.find((x) => x.id === st.detail.id); if (t && t.updatedAt !== st.detail.updatedAt && !st.busy) { st.detail = t; paintDetail(); void loadThread(); } }
    paint();
  }
  async function load(full) {
    if (st.loading) return;
    st.loading = true; sync.textContent = "Syncing…";
    try {
      if (full || !st.workspaces.length) await loadWorkspaces();
      // The project list changes rarely: every sixth poll (a minute), or when asked. Rollups come from the to-dos themselves.
      if (full || !st.projects.length || (st.tick = (st.tick || 0) + 1) % 6 === 0) await loadProjects();
      await loadTodos();
      st.error = ""; note.hidden = true;
    } catch (e) {
      st.error = (e && e.message) || "Could not reach MIND.";
      note.textContent = `Could not load your projects from MIND: ${st.error}`; note.hidden = false;
    } finally { st.loading = false; paintSync(); }
  }
  function paintSync() { sync.textContent = st.error ? "Not synced" : st.at ? `Synced with MIND ${ago(st.at)}` : ""; }

  // ---- painting ----
  function paintWorkspaces() {
    wsSel.replaceChildren();
    const { groups, folded } = workspaceGroups(st.workspaces, st.ws, st.showEmpty);
    for (const [label, ws] of groups) {
      const g = h("optgroup"); g.label = label;
      for (const w of ws) { const o = h("option", "", w.name); o.value = w.id; g.append(o); }
      wsSel.append(g);
    }
    if (folded) { const o = h("option", "", `Show ${folded} more with no projects`); o.value = SHOW_EMPTY; wsSel.append(o); }
    wsSel.value = st.ws;
    if (!st.workspaces.length) { const o = h("option", "", "No workspaces"); o.value = ""; wsSel.append(o); }
  }
  function paint() { paintProjects(); paintPills(); paintRunning(); paintBoard(); paintSync(); }
  function paintPills() {
    const c = filterCounts(st.todos, st.project);
    for (const b of pills.children) { b.setAttribute("aria-pressed", String(b.dataset.key === st.filter)); b.lastChild.textContent = String(c[b.dataset.key] ?? 0); b.classList.toggle("hot", b.dataset.key === "needs" && c.needs > 0); }
  }
  function paintProjects() {
    projList.replaceChildren();
    const ws = st.workspaces.find((w) => w.id === st.ws);
    const all = h("li"); const allBtn = h("button", "pj-proj"); allBtn.type = "button"; allBtn.setAttribute("aria-pressed", String(!st.project));
    allBtn.append(h("span", "pj-proj-name", "All projects"), h("span", "pj-proj-meta", `${st.todos.length} to-do${st.todos.length === 1 ? "" : "s"}${ws && ws.client ? " · client portal" : ""}`));
    allBtn.addEventListener("click", () => { st.project = ""; paint(); });
    all.append(allBtn); projList.append(all);
    if (!st.projects.length) projList.append(h("li", "pj-empty", st.ws ? "No projects in this workspace yet." : "Pick a workspace."));
    for (const p of st.projects) {
      const li = h("li");
      const b = h("button", "pj-proj"); b.type = "button"; b.setAttribute("aria-pressed", String(st.project === p.id));
      const pr = st.todosFor === st.ws ? rollup(st.todos, p.id) : p.progress;
      const pct = progressPct(pr);
      const top = h("span", "pj-proj-top"); top.append(h("span", "pj-proj-name", p.title), h("span", `pj-stage ${p.portalStatus}`, PORTAL_LABEL[p.portalStatus] || p.portalStatus));
      const g = goalOf(p.id);
      const meter = h("span", "pj-meter"); meter.setAttribute("role", "img"); meter.setAttribute("aria-label", `${pct}% done`); const fill = h("i"); fill.style.width = `${pct}%`; meter.append(fill);
      const counts = h("span", "pj-proj-meta", pr ? [`${pct}%`, `${pr.open} open`, `${pr.in_progress} in progress`, pr.blocked ? `${pr.blocked} blocked` : "", `${pr.done} done`, pr.waiting_on_reply ? `${pr.waiting_on_reply} waiting on reply` : ""].filter(Boolean).join(" · ") : "progress unavailable");
      b.append(top, meter, counts);
      if (g) b.append(h("span", "pj-goal", goalChipText(g)));
      b.addEventListener("click", () => { st.project = st.project === p.id ? "" : p.id; paint(); });
      li.append(b);
      if (st.project === p.id) li.append(projectEditor(p));
      projList.append(li);
    }
  }
  function projectEditor(p) {
    const box = h("div", "pj-projedit");
    const sel = h("select", "pj-select"); sel.setAttribute("aria-label", "Client stage");
    for (const [k, v] of Object.entries(PORTAL_LABEL)) { const o = h("option", "", v); o.value = k; sel.append(o); }
    sel.value = p.portalStatus;
    sel.addEventListener("change", async () => { try { await post(`/work/projects/${enc(p.id)}`, { portal_status: sel.value }, "PATCH"); p.portalStatus = sel.value; paintProjects(); } catch (e) { flash(e); sel.value = p.portalStatus; } });
    const ren = h("button", "pj-btn ghost small", "Rename"); ren.type = "button";
    ren.addEventListener("click", async () => {
      const t = prompt("Project name", p.title);
      if (!t || !t.trim() || t.trim() === p.title) return;
      try { await post(`/work/projects/${enc(p.id)}`, { title: t.trim() }, "PATCH"); p.title = t.trim(); paintProjects(); } catch (e) { flash(e); }
    });
    const lbl = h("label", "pj-mini"); lbl.append(h("span", "pj-lbl", "Client stage"), sel);
    box.append(lbl, ren);
    if (goals && typeof goals.link === "function") {
      const gs = h("select", "pj-select"); gs.setAttribute("aria-label", "Goal this project serves");
      const none = h("option", "", goalList().length ? "No goal" : "No goals yet"); none.value = ""; gs.append(none);
      for (const g of goalList()) { const o = h("option", "", g.title); o.value = g.id; gs.append(o); }
      const cur = goalOf(p.id); gs.value = cur ? cur.id : "";
      gs.addEventListener("change", async () => { gs.disabled = true; try { await goals.link(gs.value, { id: p.id, name: p.title }); } catch (e) { flash(e); gs.value = cur ? cur.id : ""; } finally { gs.disabled = false; } });
      const gl = h("label", "pj-mini"); gl.append(h("span", "pj-lbl", "Goal"), gs);
      box.append(gl);
      if (!goalList().length && typeof goals.open === "function") { const add = h("button", "pj-btn ghost small", "Set goals"); add.type = "button"; add.addEventListener("click", () => goals.open()); box.append(add); }
    }
    return box;
  }
  function paintRunning() {
    const list = filterTodos(st.todos, "running", "", st.project);
    running.hidden = !(st.filter === "running" || st.filter === "all") || !list.length;
    running.replaceChildren();
    if (running.hidden) return;
    running.append(h("strong", "pj-h", `RUNNING NOW · ${list.length}`));
    const row = h("div", "pj-run-row");
    for (const t of list) {
      const b = h("button", "pj-run"); b.type = "button";
      const since = t.dispatch && t.dispatch.startedAt ? Date.parse(t.dispatch.startedAt) : NaN;
      b.append(h("i", "pj-dot run"), h("span", "pj-run-title", t.title), h("span", "pj-run-meta", [t.dispatch && t.dispatch.host ? `on ${t.dispatch.host}` : "worker", Number.isFinite(since) ? `started ${ago(since)}` : "", stepsText(t.steps) ? `steps ${stepsText(t.steps)}` : "", t.updatedAt ? `updated ${ago(Date.parse(t.updatedAt))}` : ""].filter(Boolean).join(" · ")));
      b.addEventListener("click", () => openDetail(t));
      row.append(b);
    }
    running.append(row);
  }
  function card(t) {
    const li = h("li", "pj-card-li");
    const b = h("button", `pj-card${needsYou(t) ? " needs" : ""}${runningNow(t) ? " running" : ""}`); b.type = "button";
    b.draggable = true; b.dataset.id = t.id;
    b.addEventListener("dragstart", (e) => { st.drag = t.id; try { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; } catch { /* ok */ } });
    b.addEventListener("dragend", () => { st.drag = ""; });
    const top = h("span", "pj-card-top");
    if (t.priority && t.priority !== "none") top.append(h("span", `pj-pri ${t.priority}`, PRIORITY_LABEL[t.priority]));
    if (needsYou(t)) top.append(h("span", "pj-badge needs", "Needs you"));
    if (runningNow(t)) top.append(h("span", "pj-badge run", "Running"));
    if (t.externalRef && t.externalRef.system === "astra_portal") top.append(h("span", "pj-badge portal", "Portal"));
    b.append(top, h("span", "pj-card-title", t.title));
    const meta = h("span", "pj-card-meta");
    if (!st.project && t.projectTitle) meta.append(h("span", "pj-chip", t.projectTitle));
    const due = dueInfo(t.due);
    if (due) meta.append(h("span", `pj-chip${due.late && t.status !== "done" ? " late" : ""}`, due.text));
    if (stepsText(t.steps)) meta.append(h("span", "pj-chip", `☑ ${stepsText(t.steps)}`));
    const who = assigneeText(t.assignee, st.bots);
    if (who) { const c = h("span", `pj-chip who${t.assignee.bot ? " bot" : ""}`, who); if (t.assignee.bot) { const bot = st.bots.find((x) => x.slug === t.assignee.bot); if (bot && /^#[0-9a-f]{6}$/i.test(bot.color)) c.style.setProperty("--bot", bot.color); } meta.append(c); }
    for (const tag of (t.tags || []).slice(0, 3)) meta.append(h("span", "pj-chip tag", tag));
    if (meta.childNodes.length) b.append(meta);
    b.setAttribute("aria-label", `${t.title}. ${COLUMNS.find((c) => c[0] === t.status)?.[1] || t.status}${needsYou(t) ? ". Needs you" : ""}${runningNow(t) ? ". Running now" : ""}`);
    b.addEventListener("click", () => openDetail(t));
    li.append(b);
    return li;
  }
  function paintBoard() {
    paintPills();
    const list = filterTodos(st.todos, st.filter, st.q, st.project);
    const cols = columnsOf(list);
    board.replaceChildren();
    if (!st.ws) { board.append(h("p", "pj-empty big", "No MIND workspace yet. Create one in MIND, or sign in with the account that has your projects.")); return; }
    for (const [key, label] of COLUMNS) {
      const col = h("section", `pj-col ${key}`); col.setAttribute("aria-label", `${label}: ${cols[key].length}`);
      const ch = h("header", "pj-col-head"); ch.append(h("i", `pj-dot ${key}`), h("strong", "", label), h("span", "pj-count", String(cols[key].length)));
      const ul = h("ul", "pj-cards");
      const items = key === "done" && !st.showAllDone ? cols[key].slice(0, DONE_SHOWN) : cols[key];
      for (const t of items) ul.append(card(t));
      if (!cols[key].length) ul.append(h("li", "pj-empty", st.filter === "needs" ? "Nothing waiting on you." : st.filter === "running" ? "No worker running." : "No to-dos."));
      col.append(ch, ul);
      if (key === "done" && cols.done.length > DONE_SHOWN) {
        const more = h("button", "pj-btn ghost small", st.showAllDone ? "Show fewer" : `Show all ${cols.done.length}`); more.type = "button";
        more.addEventListener("click", () => { st.showAllDone = !st.showAllDone; paintBoard(); });
        col.append(more);
      }
      col.addEventListener("dragover", (e) => { if (st.drag) { e.preventDefault(); col.classList.add("drop"); } });
      col.addEventListener("dragleave", () => col.classList.remove("drop"));
      col.addEventListener("drop", (e) => { e.preventDefault(); col.classList.remove("drop"); const id = st.drag || (e.dataTransfer && e.dataTransfer.getData("text/plain")); st.drag = ""; const t = st.todos.find((x) => x.id === id); if (t && t.status !== key) void move(t, key); });
      board.append(col);
    }
  }

  // ---- writes ----
  async function move(t, status) {
    const was = t.status;
    t.status = status; paint(); // optimistic: the next read is MIND's answer either way
    const verb = status === "in_progress" ? "start" : status === "done" ? "complete" : status === "blocked" ? "block" : "reopen";
    try { const r = await post(`/work/todos/${enc(t.id)}/${verb}`, {}); if (r && r.todo) replace(r.todo); }
    catch (e) { t.status = was; paint(); flash(e); }
  }
  function replace(nt) {
    const i = st.todos.findIndex((x) => x.id === nt.id);
    if (i >= 0) st.todos[i] = nt; else st.todos.push(nt);
    if (st.detail && st.detail.id === nt.id) { st.detail = nt; paintDetail(); }
    paint();
  }
  async function patch(t, body) {
    st.busy = true;
    try { const r = await post(`/work/todos/${enc(t.id)}`, body, "PATCH"); if (r && r.todo) replace(r.todo); return true; }
    catch (e) { flash(e); return false; }
    finally { st.busy = false; }
  }

  // ---- detail ----
  let opener = null;
  function openDetail(t) {
    opener = document.activeElement;
    st.detail = t; st.thread = []; st.threadFor = ""; panel.hidden = false; el.classList.add("detail-on"); paintDetail(); void loadThread();
    const c = panel.querySelector(".pj-panel-head button"); if (c) c.focus({ preventScroll: true });
  }
  function closeDetail() {
    const was = !panel.hidden;
    st.detail = null; panel.hidden = true; el.classList.remove("detail-on");
    if (was && opener && opener.isConnected && typeof opener.focus === "function") opener.focus({ preventScroll: true });
    opener = null;
  }
  async function loadThread() {
    const t = st.detail; if (!t) return;
    try { const r = await json(`/work/todos/${enc(t.id)}/comments`); if (st.detail && st.detail.id === t.id) { st.thread = r.comments || []; st.threadFor = t.id; paintThread(); } }
    catch { /* the thread shows what it has */ }
  }
  let threadBox = null;
  function field(label, input) { const l = h("label", "pj-field"); l.append(h("span", "pj-lbl", label), input); return l; }
  function paintDetail() {
    const t = st.detail; if (!t) return;
    panel.replaceChildren();
    const ph = h("header", "pj-panel-head");
    const close = h("button", "pj-btn ghost small", "Close"); close.type = "button"; close.addEventListener("click", closeDetail);
    const crumbs = h("span", "pj-crumbs", [st.workspaces.find((w) => w.id === t.workspaceId)?.name, t.projectTitle].filter(Boolean).join(" › "));
    ph.append(crumbs, close);
    const title = h("input", "pj-input pj-dtitle"); title.type = "text"; title.value = t.title; title.maxLength = 300; title.setAttribute("aria-label", "Title");
    title.addEventListener("change", () => { const v = title.value.trim(); if (v && v !== t.title) void patch(t, { title: v }); else title.value = t.title; });

    const acts = h("div", "pj-acts");
    const act = (label, status, cls) => { const b = h("button", `pj-btn ${cls || ""}`, label); b.type = "button"; b.addEventListener("click", () => void move(t, status)); return b; };
    if (t.status !== "in_progress" && t.status !== "done") acts.append(act("Start", "in_progress"));
    if (t.status !== "done") acts.append(act("Complete", "done", "ok"));
    if (t.status === "done") acts.append(act("Reopen", "open"));
    if (t.status !== "blocked" && t.status !== "done") acts.append(act("Blocked", "blocked", "ghost"));
    if (t.status === "blocked") acts.append(act("Unblock", "open", "ghost"));

    const grid = h("div", "pj-grid");
    const pri = h("select", "pj-select"); for (const [k, v] of Object.entries(PRIORITY_LABEL)) { const o = h("option", "", v); o.value = k; pri.append(o); } pri.value = t.priority || "none";
    pri.addEventListener("change", () => void patch(t, { priority: pri.value }));
    const due = h("input", "pj-input"); due.type = "date"; due.value = t.due ? String(t.due).slice(0, 10) : "";
    due.addEventListener("change", () => void patch(t, { due_date: due.value }));
    const who = h("select", "pj-select");
    const opt = (v, label) => { const o = h("option", "", label); o.value = v; who.append(o); };
    opt("", "Unassigned"); if (st.me) opt(`user:${st.me}`, `Me (${st.me})`);
    if (t.assignee && t.assignee.id && !t.assignee.bot && t.assignee.id !== st.me) opt(`${t.assignee.type || "user"}:${t.assignee.id}`, t.assignee.label || t.assignee.id);
    for (const b of st.bots) opt(`bot:${b.slug}`, `Bot: ${b.name}`);
    who.value = !t.assignee || !t.assignee.id ? "" : t.assignee.bot ? `bot:${t.assignee.bot}` : `${t.assignee.id === st.me ? "user" : t.assignee.type || "user"}:${t.assignee.id}`;
    who.addEventListener("change", async () => {
      const v = who.value;
      if (v.startsWith("bot:")) { await giveToBot(t, v.slice(4)); return; }
      if (!v) { void patch(t, { assignee_type: "unassigned", assignee_id: "" }); return; }
      const i = v.indexOf(":"); void patch(t, { assignee_type: v.slice(0, i), assignee_id: v.slice(i + 1) });
    });
    const tags = h("input", "pj-input"); tags.type = "text"; tags.value = (t.tags || []).join(", "); tags.placeholder = "client, label";
    tags.addEventListener("change", () => void patch(t, { tags: parseTags(tags.value) }));
    grid.append(field("Priority", pri), field("Due", due), field("Assignee", who), field("Labels", tags));

    const desc = h("textarea", "pj-input pj-desc"); desc.value = t.description; desc.rows = 6; desc.maxLength = 20000; desc.setAttribute("aria-label", "Description");
    desc.addEventListener("change", () => { if (desc.value !== t.description) void patch(t, { description: desc.value }); });

    const meta = h("p", "pj-meta", [t.status === "done" && t.completedAt ? `Completed ${ago(Date.parse(t.completedAt))}` : "", t.createdBy ? `Created by ${t.createdBy}` : "", t.updatedAt ? `updated ${ago(Date.parse(t.updatedAt))}` : "", t.externalRef && t.externalRef.system ? `linked to ${t.externalRef.system === "astra_portal" ? "the Astra AI portal" : t.externalRef.system}` : ""].filter(Boolean).join(" · "));

    // the worker strip (spec.dispatch_state)
    const parts = [ph, title, acts];
    if (t.dispatch && t.dispatch.state) {
      const since = t.dispatch.startedAt ? Date.parse(t.dispatch.startedAt) : NaN;
      const w = h("div", `pj-worker ${t.dispatch.state}`);
      w.append(h("i", `pj-dot ${t.dispatch.state === "running" ? "run" : "blocked"}`), h("span", "", [`Worker ${t.dispatch.state.replace(/_/g, " ")}`, t.dispatch.host ? `on ${t.dispatch.host}` : "", Number.isFinite(since) ? `since ${ago(since)}` : ""].filter(Boolean).join(" · ")));
      parts.push(w);
    }
    parts.push(grid, field("Description", desc));

    // checklist
    const ck = h("section", "pj-check"); ck.append(h("strong", "pj-h", `CHECKLIST ${stepsText(t.steps)}`));
    const ul = h("ul", "pj-steps");
    t.steps.forEach((s, i) => {
      const li = h("li"); const lab = h("label", `pj-step${s.done ? " done" : ""}`);
      const cb = h("input"); cb.type = "checkbox"; cb.checked = s.done;
      cb.addEventListener("change", async () => {
        cb.disabled = true; st.busy = true;
        try { const r = await post(`/work/todos/${enc(t.id)}/steps/${i}`, { done: cb.checked }); if (r && r.todo) replace(r.todo); }
        catch (e) { cb.checked = !cb.checked; flash(e); }
        finally { cb.disabled = false; st.busy = false; }
      });
      lab.append(cb, h("span", "", s.text)); li.append(lab); ul.append(li);
    });
    const addStep = h("form", "pj-addstep");
    const stepIn = h("input", "pj-input"); stepIn.type = "text"; stepIn.placeholder = "Add a step"; stepIn.maxLength = 500; stepIn.setAttribute("aria-label", "New checklist step");
    const stepBtn = h("button", "pj-btn small", "Add"); stepBtn.type = "submit";
    addStep.append(stepIn, stepBtn);
    addStep.addEventListener("submit", async (e) => { e.preventDefault(); const v = stepIn.value.trim(); if (!v) return; stepBtn.disabled = true; try { const r = await post(`/work/todos/${enc(t.id)}/steps`, { text: v }); if (r && r.todo) replace(r.todo); } catch (err) { flash(err); } finally { stepBtn.disabled = false; } });
    ck.append(ul, addStep);

    // give to a bot
    const botBox = h("section", "pj-botbox");
    if (st.bots.length) {
      botBox.append(h("strong", "pj-h", "GIVE TO A BOT"));
      const row = h("div", "pj-botrow");
      const sel = h("select", "pj-select"); sel.setAttribute("aria-label", "Bot");
      for (const b of st.bots) { const o = h("option", "", b.name); o.value = b.slug; sel.append(o); }
      if (t.assignee && t.assignee.bot) sel.value = t.assignee.bot;
      const go = h("button", "pj-btn", t.assignee && t.assignee.bot ? "Send again" : "Give it"); go.type = "button";
      go.addEventListener("click", () => void giveToBot(t, sel.value));
      row.append(sel, go);
      botBox.append(row, h("p", "pj-hint", st.botTurns ? "The bot gets this to-do as a task in its own thread and posts its report on this card." : "The card is assigned to the bot in MIND."));
    }

    // thread
    const th = h("section", "pj-thread"); th.append(h("strong", "pj-h", "THREAD"));
    threadBox = h("ul", "pj-comments"); th.append(threadBox);
    const form = h("form", "pj-compose");
    const kind = h("select", "pj-select"); kind.setAttribute("aria-label", "Kind");
    for (const [k, v] of [["comment", "Comment"], ["question", "Ask"], ["decision", "Decision"]]) { const o = h("option", "", v); o.value = k; kind.append(o); }
    const txt = h("textarea", "pj-input"); txt.rows = 2; txt.placeholder = "Write a comment…"; txt.maxLength = 8000; txt.setAttribute("aria-label", "Comment");
    const optsIn = h("input", "pj-input"); optsIn.type = "text"; optsIn.placeholder = "Options, comma separated"; optsIn.hidden = true; optsIn.setAttribute("aria-label", "Decision options");
    kind.addEventListener("change", () => { optsIn.hidden = kind.value !== "decision"; txt.placeholder = kind.value === "question" ? "Ask a question…" : kind.value === "decision" ? "What needs deciding?" : "Write a comment…"; });
    const send = h("button", "pj-btn", "Post"); send.type = "submit";
    const row = h("div", "pj-compose-row"); row.append(kind, send);
    form.append(txt, optsIn, row);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const b = txt.value.trim(); if (!b) { txt.focus(); return; }
      send.disabled = true;
      try { await post(`/work/todos/${enc(t.id)}/comments`, { kind: kind.value, body: b, ...(kind.value === "decision" ? { options: parseOptions(optsIn.value) } : {}) }); txt.value = ""; optsIn.value = ""; await loadThread(); void loadTodos(); }
      catch (err) { flash(err); }
      finally { send.disabled = false; }
    });
    th.append(form);

    parts.push(ck);
    if (st.bots.length) parts.push(botBox);
    parts.push(th, meta);
    panel.append(...parts);
    paintThread();
  }
  async function giveToBot(t, slug) {
    if (!slug) return;
    st.busy = true;
    try {
      const r = await post(`/work/todos/${enc(t.id)}/assign-bot`, { bot: slug });
      if (r && r.todo) replace(r.todo);
      const bot = st.bots.find((b) => b.slug === slug);
      note.textContent = r && r.started ? `${bot ? bot.name : slug} has the to-do and reports back on the card.` : `Assigned to ${bot ? bot.name : slug} in MIND.`;
      note.hidden = false; setTimeout(() => { note.hidden = true; }, 6000);
      await loadThread();
    } catch (e) { flash(e); }
    finally { st.busy = false; }
  }
  function paintThread() {
    if (!threadBox || !st.detail) return;
    threadBox.replaceChildren();
    if (st.threadFor !== st.detail.id) { threadBox.append(h("li", "pj-empty", "Loading the thread…")); return; }
    if (!st.thread.length) { threadBox.append(h("li", "pj-empty", "No comments yet.")); return; }
    const replies = new Map();
    for (const c of st.thread) if (c.replyTo) { const a = replies.get(c.replyTo) || []; a.push(c); replies.set(c.replyTo, a); }
    for (const c of st.thread) {
      if (c.replyTo && st.thread.some((x) => x.id === c.replyTo)) continue;
      threadBox.append(comment(c, replies.get(c.id) || []));
    }
  }
  function comment(c, reps) {
    const li = h("li", `pj-cmt ${c.kind}${c.needsReply && !c.resolved ? " open" : ""}`);
    const top = h("div", "pj-cmt-top");
    top.append(h("strong", "", c.author || "someone"), h("span", `pj-kind ${c.kind}`, c.kind === "question" ? "Question" : c.kind === "decision" ? "Decision" : c.kind === "progress" ? "Progress" : c.kind === "result" ? "Result" : "Comment"));
    if (c.createdAt) top.append(h("span", "pj-time", ago(Date.parse(c.createdAt))));
    if (c.resolved) top.append(h("span", "pj-badge ok", c.resolution ? `Resolved: ${c.resolution}` : "Resolved"));
    li.append(top, h("p", "pj-cmt-body", c.body));
    for (const r of reps) { const rp = h("div", "pj-reply"); rp.append(h("strong", "", r.author || "reply"), h("span", "", ` ${r.body}`)); li.append(rp); }
    const t = st.detail;
    if ((c.kind === "question" || c.kind === "decision") && !c.resolved && t) {
      if (c.kind === "decision" && c.options.length) {
        const row = h("div", "pj-opts");
        for (const o of c.options) {
          const b = h("button", "pj-btn small", o); b.type = "button";
          b.addEventListener("click", async () => { b.disabled = true; try { await post(`/work/todos/${enc(t.id)}/comments/${enc(c.id)}/reply`, { choice: o }); await loadThread(); void loadTodos(); } catch (e) { flash(e); b.disabled = false; } });
          row.append(b);
        }
        li.append(row);
      }
      const f = h("form", "pj-replyform");
      const inp = h("input", "pj-input"); inp.type = "text"; inp.placeholder = c.kind === "decision" ? "Or answer in words…" : "Answer…"; inp.maxLength = 8000; inp.setAttribute("aria-label", "Reply");
      const go = h("button", "pj-btn small", "Reply"); go.type = "submit";
      f.append(inp, go);
      f.addEventListener("submit", async (e) => { e.preventDefault(); const v = inp.value.trim(); if (!v) return; go.disabled = true; try { await post(`/work/todos/${enc(t.id)}/comments/${enc(c.id)}/reply`, { body: v, resolution: v }); await loadThread(); void loadTodos(); } catch (err) { flash(err); go.disabled = false; } });
      li.append(f);
    }
    return li;
  }

  function tick() { if (st.open && document.visibilityState !== "hidden" && !st.busy) void load(false); }
  function show(on) {
    if (!!on === st.open) return;
    st.open = !!on;
    clearInterval(st.timer); st.timer = 0;
    if (st.open) { void load(!st.workspaces.length); st.timer = setInterval(tick, WORK_MS); }
  }
  document.addEventListener("visibilitychange", () => { if (st.open && document.visibilityState === "visible") void load(false); });
  void app;
  return { el, show, refresh: () => load(true), isOpen: () => st.open, repaint: () => { if (st.open) paintProjects(); } };
}
