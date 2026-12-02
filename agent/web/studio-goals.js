// Daebot Studio: the Goals room and the Deliverables shelf. Goals are the top of the goal → project → task trail: the owner sets a few company
// goals (a title, an optional measurable target, an optional target date) and links Projects-room projects to them; each goal shows how far its
// projects have come (done / all of the bots' tasks and the projects' MIND to-dos) and what is blocked or waiting on the owner. The shelf (in the
// Today room) is finished work waiting for the owner: tasks a bot marked ready to test, with Approve (accepted, LIFE completed) and Send back
// (reopened, the owner's note goes into the bot's thread). Goals live in the studio store (GET /studio .goals, POST /studio/goals ...).
// Built with createElement and textContent only; pure helpers are exported for tests.

/** The goal a project serves, if any. */
export function goalOfProject(goals, projectId) {
  return (Array.isArray(goals) ? goals : []).find((g) => Array.isArray(g.projects) && g.projects.some((p) => p.id === projectId));
}

/** "by 2027-03-31", "due today", "late: was due 2026-11-01", or "". `today` is YYYY-MM-DD. */
export function targetText(g, today) {
  if (!g || !g.target) return "";
  const t = today || new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (g.target === t) return "due today";
  if (g.target < t && (g.pct || 0) < 100) return `late: was due ${g.target}`;
  return `by ${g.target}`;
}

/** One line of a goal's progress: "12 of 30 done · 3 blocked · 2 waiting on you". */
export function goalLine(g) {
  if (!g || !g.total) return "Nothing filed under it yet";
  return [`${g.done} of ${g.total} done`, g.working ? `${g.working} in progress` : "", g.blocked ? `${g.blocked} blocked` : "", g.waiting ? `${g.waiting} waiting on you` : ""].filter(Boolean).join(" · ");
}

/** The whole office's progress across goals (each task counted once per goal it serves). */
export function goalsSummary(goals) {
  const list = Array.isArray(goals) ? goals : [];
  const total = list.reduce((n, g) => n + (g.total || 0), 0), done = list.reduce((n, g) => n + (g.done || 0), 0);
  return { goals: list.length, total, done, pct: total ? Math.round((100 * done) / total) : 0, late: list.filter((g) => g.late).length, waiting: list.reduce((n, g) => n + (g.waiting || 0), 0) };
}

/** The shelf: finished, not yet approved tasks (the view's own list when it has one). */
export function shelfItems(view) {
  if (!view) return [];
  if (Array.isArray(view.deliverables)) return view.deliverables;
  return (view.tasks || []).filter((t) => t.status === "ready_to_test" && !t.accepted && !t.peer);
}

/** After a link change: the view's goals (with their progress) carrying the projects the server now lists, so the chip moves at once; new links count on the next load. */
export function mergeLinked(viewGoals, raw) {
  if (!Array.isArray(raw)) return viewGoals || [];
  const old = new Map((viewGoals || []).map((g) => [g.id, g]));
  const zero = { total: 0, done: 0, working: 0, blocked: 0, waiting: 0 };
  return raw.map((r) => {
    const g = old.get(r.id) || { ...zero, pct: 0, late: false, needs: [] };
    const had = new Map((g.projects || []).map((p) => [p.id, p]));
    return { ...g, id: r.id, title: r.title, target: r.target, measure: r.measure, projects: (r.projects || []).map((p) => had.get(p.id) || { ...p, ...zero }) };
  });
}

/** What a sent-back task tells its bot, in its own thread. */
export function sendBackText(t, note) {
  const n = String(note || "").trim();
  return `Sent back from my Deliverables shelf: "${t.title}" is not done yet.${n ? `\n\nWhat to change: ${n}` : ""}\n\nPick it up again, fix it, and mark the task ready to test when it is.`;
}

function meter(h, pct, label) {
  const m = h("span", "gl-meter"); m.setAttribute("role", "progressbar"); m.setAttribute("aria-valuemin", "0"); m.setAttribute("aria-valuemax", "100"); m.setAttribute("aria-valuenow", String(pct)); m.setAttribute("aria-label", label);
  const fill = h("i"); fill.style.width = `${Math.max(0, Math.min(100, pct))}%`; m.append(fill);
  return m;
}

/** The Goals room. ctx: { h, view, openSession(sessionId), onEdit(goal|null), onRemove(goal), goProjects() }. */
export function roomGoals(ctx) {
  const { h, view } = ctx;
  const goals = Array.isArray(view.goals) ? view.goals : [];
  const sum = goalsSummary(goals);
  const wrap = h("div", "gl-room");
  const head = h("div", "gl-head");
  const tb = h("div", "gl-titlebox");
  tb.append(h("h2", "gl-h", "Goals"), h("p", "gl-sub", goals.length ? `${sum.goals} ${sum.goals === 1 ? "goal" : "goals"} · ${sum.pct}% of the work under them done${sum.waiting ? ` · ${sum.waiting} waiting on you` : ""}${sum.late ? ` · ${sum.late} late` : ""}` : "What the company is working toward. Every project serves a goal; every task rolls up to one."));
  const add = h("button", "sp-btn primary", "Add a goal"); add.type = "button"; add.addEventListener("click", () => ctx.onEdit(null));
  head.append(tb, add);
  wrap.append(head);
  if (!goals.length) {
    const e = h("div", "gl-empty");
    e.append(h("strong", "", "No goals yet."), h("p", "", "Set two or three, each with a number and a date (\"Reach $10k MRR by March 31\"). Then link the projects that serve them in the Projects room. Your bots read them with studio_goals and plan against them."));
    const b = h("button", "sp-btn primary", "Add your first goal"); b.type = "button"; b.addEventListener("click", () => ctx.onEdit(null));
    e.append(b); wrap.append(e);
    return wrap;
  }
  const list = h("ul", "gl-list"); list.setAttribute("aria-label", "Company goals");
  for (const g of goals) {
    const li = h("li", `gl-card${g.late ? " late" : ""}`);
    const top = h("div", "gl-top");
    const name = h("div", "gl-name");
    name.append(h("h3", "gl-title", g.title));
    const chips = h("div", "gl-chips");
    if (g.measure) chips.append(h("span", "gl-chip", `Target: ${g.measure}`));
    const tt = targetText(g);
    if (tt) chips.append(h("span", `gl-chip${g.late ? " late" : ""}`, tt));
    if (chips.childNodes.length) name.append(chips);
    const acts = h("div", "gl-acts");
    const edit = h("button", "sp-btn ghost", "Edit"); edit.type = "button"; edit.setAttribute("aria-label", `Edit goal ${g.title}`); edit.addEventListener("click", () => ctx.onEdit(g));
    const rm = h("button", "sp-btn ghost danger", "Remove"); rm.type = "button"; rm.setAttribute("aria-label", `Remove goal ${g.title}`); rm.addEventListener("click", () => ctx.onRemove(g));
    acts.append(edit, rm);
    top.append(name, acts);
    li.append(top);
    const prog = h("div", "gl-prog");
    prog.append(h("b", "gl-pct", `${g.pct}%`), meter(h, g.pct, `${g.title}: ${g.pct}% done`), h("span", "gl-line", goalLine(g)));
    li.append(prog);
    const ps = h("ul", "gl-projects"); ps.setAttribute("aria-label", `Projects serving ${g.title}`);
    if (!g.projects.length) {
      const p = h("li", "gl-noproj"); p.append(h("span", "", "No project linked yet."));
      const go = h("button", "sp-btn ghost", "Link one in Projects"); go.type = "button"; go.addEventListener("click", () => ctx.goProjects()); p.append(go);
      ps.append(p);
    }
    for (const p of g.projects) {
      const pct = p.total ? Math.round((100 * p.done) / p.total) : 0;
      const row = h("li", "gl-proj");
      row.append(h("span", "gl-proj-name", p.name), meter(h, pct, `${p.name}: ${pct}% done`), h("span", "gl-proj-n", p.total ? `${p.done}/${p.total}${p.blocked ? ` · ${p.blocked} blocked` : ""}${p.waiting ? ` · ${p.waiting} waiting` : ""}` : "no tasks yet"));
      ps.append(row);
    }
    li.append(ps);
    if (g.needs && g.needs.length) {
      const nb = h("div", "gl-needs");
      nb.append(h("span", "gl-needs-h", "Waiting on you"));
      for (const n of g.needs) { const b = h("button", "gl-need", n.title); b.type = "button"; b.addEventListener("click", () => ctx.openSession(n.sessionId)); nb.append(b); }
      li.append(nb);
    }
    list.append(li);
  }
  wrap.append(list);
  return wrap;
}

/** The add / edit goal form (shown in the Studio's sheet). onSave({title, measure, target}) returns a promise; a rejection shows its message. */
export function goalForm(h, goal, onSave) {
  const f = h("form", "gl-form"); f.setAttribute("aria-label", goal ? "Edit goal" : "New goal");
  const field = (label, input, hint) => { const l = h("label", "gl-field"); l.append(h("span", "sp-h", label), input); if (hint) l.append(h("span", "gl-hint", hint)); return l; };
  const title = h("input", "gl-input"); title.type = "text"; title.maxLength = 120; title.required = true; title.placeholder = "Reach $10k MRR"; title.value = goal ? goal.title : "";
  const measure = h("input", "gl-input"); measure.type = "text"; measure.maxLength = 80; measure.placeholder = "$10,000 MRR, 50 customers, 4.8★"; measure.value = (goal && goal.measure) || "";
  const target = h("input", "gl-input"); target.type = "date"; target.value = (goal && goal.target) || "";
  const err = h("p", "gl-err"); err.hidden = true; err.setAttribute("role", "alert");
  const save = h("button", "sp-btn primary", goal ? "Save goal" : "Add goal"); save.type = "submit";
  f.append(field("Goal", title), field("Measurable target (optional)", measure, "The number that says it is done."), field("Target date (optional)", target), err, save);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!title.value.trim()) { title.focus(); return; }
    save.disabled = true; err.hidden = true;
    Promise.resolve().then(() => onSave({ title: title.value.trim(), measure: measure.value.trim(), target: target.value })).catch((x) => { err.textContent = (x && x.message) || String(x); err.hidden = false; }).finally(() => { save.disabled = false; });
  });
  setTimeout(() => title.focus(), 0);
  return f;
}

/** The send-back note (shown in the Studio's sheet). onSend(note) returns a promise. */
export function sendBackForm(h, t, onSend) {
  const f = h("form", "gl-form"); f.setAttribute("aria-label", `Send back ${t.title}`);
  f.append(h("p", "gl-hint", `${t.botName} gets your note in the thread "${t.sessionTitle || t.title}" and the task goes back to in progress.`));
  const l = h("label", "gl-field"); const note = h("textarea", "gl-input gl-note"); note.rows = 4; note.maxLength = 2000; note.required = true; note.placeholder = "What is missing or wrong?";
  l.append(h("span", "sp-h", "What to change"), note);
  const err = h("p", "gl-err"); err.hidden = true; err.setAttribute("role", "alert");
  const go = h("button", "sp-btn primary", "Send back"); go.type = "submit";
  f.append(l, err, go);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!note.value.trim()) { note.focus(); return; }
    go.disabled = true; err.hidden = true;
    Promise.resolve().then(() => onSend(note.value.trim())).catch((x) => { err.textContent = (x && x.message) || String(x); err.hidden = false; }).finally(() => { go.disabled = false; });
  });
  setTimeout(() => note.focus(), 0);
  return f;
}

/** The Deliverables shelf (top of the Today room). ctx: { h, ago, view, openSession(sessionId), approve(t), sendBack(t) }. */
/** A small icon button: "done" (a check) or "trash", with its own label for screen readers and a tooltip. */
export function closeBtn(kind, title) {
  const b = document.createElement("button"); b.type = "button";
  b.className = `sp-btn ghost gl-close ${kind}`;
  const label = kind === "done" ? `Mark ${title} done` : `Trash ${title}`;
  b.setAttribute("aria-label", label); b.title = kind === "done" ? "Mark done (no review)" : "Trash (you can undo)";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("class", "ic"); svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use"); use.setAttribute("href", kind === "done" ? "#i-check" : "#i-trash");
  svg.append(use); b.append(svg);
  return b;
}

export function deliverablesShelf(ctx) {
  const { h, ago } = ctx;
  const items = shelfItems(ctx.view);
  const box = h("section", "gl-shelf"); box.setAttribute("aria-label", "Deliverables");
  const head = h("div", "gl-shelf-head");
  head.append(h("h3", "sp-h", `Deliverables · ${items.length}`), h("span", "gl-hint", items.length ? "Finished work waiting for you: approve it, send it back with a note, mark it done or trash it." : "Nothing waiting. Finished work lands here for your OK."));
  box.append(head);
  if (!items.length) return box;
  const list = h("ul", "gl-shelf-list");
  for (const t of items) {
    const li = h("li", "gl-item");
    const main = h("div", "gl-item-main");
    const open = h("button", "gl-item-title", t.title); open.type = "button"; open.setAttribute("aria-label", `Open ${t.title}`); open.addEventListener("click", () => ctx.openSession(t.sessionId));
    main.append(open, h("span", "gl-item-meta", [t.botName, t.project, t.updatedAt ? `finished ${ago(t.updatedAt)}` : ""].filter(Boolean).join(" · ")));
    const acts = h("div", "gl-item-acts");
    const state = h("span", "gl-state"); state.setAttribute("role", "status");
    const ok = h("button", "sp-btn primary", "Approve"); ok.type = "button"; ok.setAttribute("aria-label", `Approve ${t.title}`);
    const back = h("button", "sp-btn", "Send back"); back.type = "button"; back.setAttribute("aria-label", `Send back ${t.title}`);
    ok.addEventListener("click", async () => {
      ok.disabled = true; back.disabled = true; state.textContent = "Approving…";
      try { await ctx.approve(t); state.textContent = "Approved"; li.classList.add("done"); }
      catch (e) { state.textContent = (e && e.message) || "Not saved"; ok.disabled = false; back.disabled = false; }
    });
    back.addEventListener("click", () => ctx.sendBack(t));
    const all = [ok, back];
    if (ctx.done) {
      const dn = closeBtn("done", t.title); all.push(dn);
      dn.addEventListener("click", async () => {
        for (const b of all) b.disabled = true; state.textContent = "Marking done…";
        try { await ctx.done(t); state.textContent = "Done"; li.classList.add("done"); }
        catch (e) { state.textContent = (e && e.message) || "Not saved"; for (const b of all) b.disabled = false; }
      });
      acts.append(state, dn);
    } else acts.append(state);
    if (ctx.trash) {
      const tr = closeBtn("trash", t.title); all.push(tr);
      tr.addEventListener("click", async () => {
        for (const b of all) b.disabled = true; state.textContent = "Trashing…";
        try { await ctx.trash(t); li.classList.add("gone"); }
        catch (e) { state.textContent = (e && e.message) || "Not saved"; for (const b of all) b.disabled = false; }
      });
      acts.append(tr);
    }
    acts.append(back, ok);
    li.append(main, acts);
    list.append(li);
  }
  box.append(list);
  return box;
}
