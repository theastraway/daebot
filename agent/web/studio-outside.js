// Daebot Studio: outside agents as desks. A Claude Code session, a Grok session or any script posts a beat to POST /studio/agents/beat
// (src/studio/outside.ts) and gets a desk on the "Outside agents" island and a place in the Org chart under the main Daebot. A desk that
// has not beaten for five minutes goes grey. The connect snippet shows placeholders for the credential, never a real token.

import { writeClipboard } from "./msgmenu.js";
export const OUTSIDE_SLUG = "outside-agents";
export const EXT_PREFIX = "ext:";
const KIND_LABEL = { "claude-code": "Claude Code", grok: "Grok", script: "Script", agent: "Agent" };
export const kindLabel = (k) => KIND_LABEL[k] || String(k || "agent");

/** The outside agents of a view as desk-shaped bots: id "ext:<id>", grey (idle) when stale, never "needs you". */
export function outsideBots(view) {
  const list = (view && view.outside && view.outside.agents) || [];
  return list.map((a) => ({ id: EXT_PREFIX + a.id, slug: a.id, name: a.name, kind: a.kind, status: a.stale ? "idle" : a.status, stale: !!a.stale, external: true, task: a.task ? { title: a.task } : undefined, url: a.url, at: a.at, since: a.since, needs: 0 }));
}

/** The island for them, shaped like a department (the floor draws it like any other), or null when nobody is outside. */
export function outsideDept(view) {
  const o = view && view.outside;
  if (!o || !Array.isArray(o.agents) || !o.agents.length) return null;
  const used = new Set(((view && view.departments) || []).map((d) => d.palette));
  const palette = ["cyan", "teal", "indigo", "purple"].find((p) => !used.has(p)) || "indigo";
  const live = o.agents.filter((a) => !a.stale);
  return { slug: OUTSIDE_SLUG, name: "Outside agents", palette, slot: o.slot, u: o.u, v: o.v, external: true, stats: [{ key: "live", label: "Live now", value: live.length }, { key: "quiet", label: "Quiet", value: o.agents.length - live.length }], bots: o.agents.map((a) => EXT_PREFIX + a.id), counts: { working: live.filter((a) => a.status === "working").length, next: 0, done: 0, waiting: 0 }, needsYou: 0, counters: [] };
}

/** The one-line curl an outside agent runs. `info` is GET /studio/agents (auth "token" | "mind-key", beat path); the secret is a placeholder. */
export function beatSnippet(info, origin) {
  const hosted = info && info.auth === "mind-key";
  const path = (info && info.beat) || "/studio/agents/beat";
  const auth = hosted ? `-H "X-MIND-Key: $MIND_API_KEY"` : `-H "Authorization: Bearer $DAEBOT_TOKEN"`;
  const body = `{"name":"Claude Code","kind":"claude-code","status":"working","task":"What it is doing now"}`;
  return `curl -s -X POST ${origin}${path} ${auth} -H "content-type: application/json" -d '${body}'`;
}

/** The sheet for one outside desk: what it said last, when, a link, and Remove. ctx: { h, ago, json, refresh, closeSheet }. */
export function outsideSheet(ctx, a, info) {
  const { h, ago } = ctx;
  const out = [];
  const hero = h("div", "sp-hero ox-hero");
  const id = h("div", "sp-hero-id");
  id.append(h("strong", "sp-hero-name", a.name), h("span", "sp-hero-sub", `${kindLabel(a.kind)} · outside agent`));
  hero.append(h("span", `ox-mark${a.stale ? " stale" : ""}`, kindLabel(a.kind).slice(0, 1).toUpperCase()), id, h("span", `ox-state ${a.stale ? "stale" : a.status}`, a.stale ? "Quiet" : a.status === "blocked" ? "Blocked" : a.status === "working" ? "Working" : "Idle"));
  out.push(hero);
  if (a.task) out.push(h("p", "sp-purpose", a.task.title || a.task));
  const facts = h("p", "sp-hint", `Last beat ${ago(a.at)}${a.stale ? " (quiet for more than five minutes, so its desk is grey)" : ""}. On the floor since ${ago(a.since)}.`);
  out.push(facts);
  if (a.url) { const l = h("a", "sp-btn", "Open its link"); l.href = a.url; l.target = "_blank"; l.rel = "noopener noreferrer"; out.push(l); }
  const acts = h("div", "sp-actions");
  const rm = h("button", "sp-btn danger", "Remove desk"); rm.type = "button";
  const state = h("span", "sp-state", ""); state.setAttribute("role", "status");
  rm.addEventListener("click", async () => {
    rm.disabled = true;
    try { await ctx.json(`/studio/agents/${encodeURIComponent(a.slug)}`, { method: "DELETE" }); ctx.closeSheet(); ctx.refresh(); }
    catch (e) { state.textContent = (e && e.message) || "Could not remove it."; rm.disabled = false; }
  });
  acts.append(rm, state);
  out.push(acts);
  if (info) out.push(connectBox(ctx, info));
  return out;
}

/** "Connect an outside agent": the one-line curl with a copy button. Owner-only (the Studio is the owner's own page). */
export function connectBox(ctx, info, origin = location.origin) {
  const { h } = ctx;
  const box = h("div", "sp-proof ox-connect");
  box.append(h("h3", "sp-h", "Connect an outside agent"));
  const hosted = info && info.auth === "mind-key";
  box.append(h("p", "sp-hint", hosted
    ? "Any agent can sit in your office: a Claude Code or Grok session, a script. Have it run this every few minutes with your MIND API key (MIND Settings, Developer). A desk that stops beating goes grey after five minutes."
    : "Any agent can sit in your office: a Claude Code or Grok session, a script. Have it run this every few minutes with your Daebot token (the token in your Daebot link). A desk that stops beating goes grey after five minutes."));
  const code = h("pre", "ox-code"); code.textContent = beatSnippet(info, origin); code.tabIndex = 0; code.setAttribute("aria-label", "The beat command");
  const copy = h("button", "sp-btn", "Copy"); copy.type = "button";
  const state = h("span", "sp-state", ""); state.setAttribute("role", "status");
  copy.addEventListener("click", async () => {
    try { await writeClipboard(code.textContent); state.textContent = "Copied. Put your own key where it says $" + (hosted ? "MIND_API_KEY" : "DAEBOT_TOKEN") + "."; }
    catch { state.textContent = "Select the text and copy it."; }
  });
  const row = h("div", "sp-actions"); row.append(copy, state);
  box.append(code, row);
  return box;
}
