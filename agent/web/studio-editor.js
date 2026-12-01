// Daebot Studio: "Edit office" and the character picker. The editor makes the layout moves the Studio Builder already supports
// (src/studio/layout.ts applyEdit: rename, color, move, move_bot) something you can see and do by hand: rename an island, recolour it
// from the palette, move it earlier or later around the ring, and move a bot to another island by dragging its chip or with a select.
// Every change goes to POST /studio/layout and is kept by every rebuild (each edit locks what it set). The character picker in the bot
// sheet changes a bot's face (web/faces.js), PATCH /bots/:id {face} (the main Daebot: PATCH /settings/daebot {face}).
import { FACES, faceSvg } from "./faces.js";

export const PALETTE_KEYS = ["green", "teal", "pink", "purple", "indigo", "yellow", "orange", "cyan"];
export const MANAGER = "manager-office";

/** Islands in ring order (by slot), the Manager office first. */
export function ringOrder(depts) {
  return [...(depts || [])].filter((d) => !d.external).sort((a, b) => a.slot - b.slot);
}

/** The slot an island moves to when it steps one place earlier (-1) or later (+1) on the ring; undefined at either end or for the Manager office. */
export function stepSlot(depts, slug, dir) {
  const ring = ringOrder(depts).filter((d) => d.slug !== MANAGER);
  const i = ring.findIndex((d) => d.slug === slug);
  if (i < 0) return undefined;
  const j = i + (dir < 0 ? -1 : 1);
  return j >= 0 && j < ring.length ? ring[j].slot : undefined;
}

/**
 * The editor panel. ctx: { h, palOf(key) -> [top, left, right, glow], botsById(id), edit(body) -> Promise, done() }.
 * paint(view) redraws it from the current view; the caller places `el`.
 */
export function createOfficeEditor(ctx) {
  const { h } = ctx;
  const el = h("section", "oe-panel"); el.setAttribute("aria-label", "Edit office");
  const status = h("p", "oe-status", ""); status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
  let dragBot = null;
  const run = async (body, okText) => {
    status.textContent = "Saving…"; status.className = "oe-status";
    try { await ctx.edit(body); status.textContent = okText; status.className = "oe-status ok"; }
    catch (e) { status.textContent = `Not saved: ${(e && e.message) || e}`; status.className = "oe-status err"; }
  };
  function paint(view) {
    const depts = ringOrder(view && view.departments);
    const head = h("div", "oe-head");
    head.append(h("h2", "oe-title", "Edit office"));
    const done = h("button", "sp-btn primary", "Done"); done.type = "button"; done.addEventListener("click", () => ctx.done());
    head.append(done);
    const hint = h("p", "sp-hint", "Rename and recolour islands, move them around the ring, and drag a bot to another island (or pick one from its menu). Changes save as you make them, and Rebuild office keeps them.");
    const list = h("ol", "oe-list");
    for (const d of depts) {
      const li = h("li", "oe-isle"); li.dataset.slug = d.slug;
      li.style.setProperty("--isl", ctx.palOf(d.palette)[3]);
      const row = h("div", "oe-row");
      const name = h("input", "oe-name"); name.type = "text"; name.value = d.name; name.maxLength = 28; name.setAttribute("aria-label", `Name of the ${d.name} island`);
      const commit = () => { const n = name.value.trim(); if (!n || n === d.name) { name.value = d.name; return; } void run({ op: "rename", island: d.slug, name: n }, `Renamed to ${n}.`); };
      name.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); name.blur(); } else if (e.key === "Escape") { name.value = d.name; name.blur(); } });
      name.addEventListener("change", commit);
      row.append(name);
      if (d.slug !== MANAGER) {
        const up = h("button", "oe-step", "←"), down = h("button", "oe-step", "→");
        up.type = down.type = "button";
        const prev = stepSlot(depts, d.slug, -1), next = stepSlot(depts, d.slug, 1);
        up.setAttribute("aria-label", `Move ${d.name} one place earlier on the ring`); up.title = "Earlier on the ring"; up.disabled = prev === undefined;
        down.setAttribute("aria-label", `Move ${d.name} one place later on the ring`); down.title = "Later on the ring"; down.disabled = next === undefined;
        up.addEventListener("click", () => void run({ op: "move", island: d.slug, to: prev }, `${d.name} moved earlier.`));
        down.addEventListener("click", () => void run({ op: "move", island: d.slug, to: next }, `${d.name} moved later.`));
        row.append(up, down);
      }
      li.append(row);
      const sw = h("div", "oe-swatches"); sw.setAttribute("role", "radiogroup"); sw.setAttribute("aria-label", `Colour of ${d.name}`);
      for (const k of PALETTE_KEYS) {
        const b = h("button", "oe-swatch"); b.type = "button"; b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(d.palette === k)); b.setAttribute("aria-label", k); b.title = k;
        b.style.setProperty("--sw", ctx.palOf(k)[0]);
        b.addEventListener("click", () => { if (d.palette !== k) void run({ op: "color", island: d.slug, color: k }, `${d.name} is ${k} now.`); });
        sw.append(b);
      }
      li.append(sw);
      const bots = h("ul", "oe-bots"); bots.setAttribute("aria-label", `Bots on ${d.name}`);
      for (const id of d.bots || []) {
        const b = ctx.botsById(id);
        if (!b || b.id === "main") { if (b) bots.append(h("li", "oe-bot fixed", `${b.name} (main)`)); continue; }
        const chip = h("li", "oe-bot"); chip.draggable = true;
        chip.addEventListener("dragstart", (e) => { dragBot = b; chip.classList.add("dragging"); if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", b.name); } });
        chip.addEventListener("dragend", () => { dragBot = null; chip.classList.remove("dragging"); for (const x of el.querySelectorAll(".oe-over")) x.classList.remove("oe-over"); });
        chip.append(h("span", "oe-grip", "⠿"), h("span", "oe-bot-name", b.name));
        const sel = h("select", "oe-move"); sel.setAttribute("aria-label", `Move ${b.name} to another island`);
        const first = h("option", "", "Move to…"); first.value = ""; sel.append(first);
        for (const o of depts) if (o.slug !== d.slug) { const op = h("option", "", o.name); op.value = o.slug; sel.append(op); }
        sel.addEventListener("change", () => { const to = depts.find((x) => x.slug === sel.value); if (to) void run({ op: "move_bot", bot: b.id, island: to.slug }, `${b.name} sits on ${to.name} now.`); });
        chip.append(sel);
        bots.append(chip);
      }
      if (!(d.bots || []).length) bots.append(h("li", "oe-bot empty", "No desks yet: drop a bot here"));
      li.append(bots);
      li.addEventListener("dragover", (e) => { if (!dragBot || (d.bots || []).includes(dragBot.id)) return; e.preventDefault(); li.classList.add("oe-over"); });
      li.addEventListener("dragleave", () => li.classList.remove("oe-over"));
      li.addEventListener("drop", (e) => { e.preventDefault(); li.classList.remove("oe-over"); const b = dragBot; dragBot = null; if (b && !(d.bots || []).includes(b.id)) void run({ op: "move_bot", bot: b.id, island: d.slug }, `${b.name} sits on ${d.name} now.`); });
      list.append(li);
    }
    const keep = status.textContent ? status : null;
    el.replaceChildren(head, hint, keep || status, list);
  }
  return { el, paint };
}

/** The character picker for a bot's sheet: a radiogroup of the faces, the current one checked. onPick(faceId) saves it. */
export function facePicker(h, bot, onPick) {
  const box = h("div", "fp-box");
  box.append(h("h3", "sp-h", "Character"));
  const grid = h("div", "fp-grid"); grid.setAttribute("role", "radiogroup"); grid.setAttribute("aria-label", `${bot.name}'s character`);
  const state = h("p", "sp-hint fp-state", ""); state.setAttribute("role", "status");
  let cur = bot.face || "";
  const buttons = [];
  const paint = () => { for (const b of buttons) { const on = b.dataset.face === cur; b.setAttribute("aria-checked", String(on)); b.tabIndex = on || (!cur && b === buttons[0]) ? 0 : -1; } };
  const pick = async (id) => {
    if (id === cur) return;
    const was = cur; cur = id; paint(); state.textContent = "Saving…";
    try { await onPick(id); const f = FACES.find((x) => x.id === id); state.textContent = f ? `${f.name}: ${f.blurb}` : ""; }
    catch (e) { cur = was; paint(); state.textContent = `Not saved: ${(e && e.message) || e}`; }
  };
  FACES.forEach((f, i) => {
    const b = h("button", "fp-opt"); b.type = "button"; b.dataset.face = f.id; b.setAttribute("role", "radio"); b.setAttribute("aria-label", `${f.name}: ${f.blurb}`); b.title = `${f.name}: ${f.blurb}`;
    b.style.color = bot.color || "";
    const svg = faceSvg(f.id); if (svg) b.append(svg);
    b.append(h("span", "fp-name", f.name));
    b.addEventListener("click", () => void pick(f.id));
    b.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const n = buttons[(i + d + buttons.length) % buttons.length];
      n.focus(); void pick(n.dataset.face);
    });
    buttons.push(b); grid.append(b);
  });
  paint();
  box.append(grid, state);
  return box;
}
