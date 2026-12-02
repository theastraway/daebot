// Daebot Studio: the floor feels alive and cost-aware. A speech bubble over each working bot says what it is doing right now (the
// gateway's activity line, studio/activity.ts), with a thin bar for how much of its context window is left when the provider reported
// token counts; a thin bar under a bot's name tag and a line on its island card show spend against its cap (GET /spend-caps, MIND's
// caps by bot slug), only when a cap or spend exists; and a soft generated chime (WebAudio, no files) when a bot finishes a task or
// starts needing you, only with the Studio's bell on. studio.js keeps only small hooks; the drawing and the pure helpers live here.
import { money, spendLine, barFor } from "./spendcaps.js";

/** The bubble line of a bot: its live activity, "Waiting on you" when it is blocked, else nothing. */
export function bubbleText(bot) {
  if (!bot) return "";
  if (bot.activity && bot.activity.kind === "need") return "Waiting on you";
  if (bot.status === "blocked") return "Waiting on you";
  if (bot.activity && typeof bot.activity.doing === "string" && bot.activity.doing.trim()) return bot.activity.doing.trim();
  return "";
}

/** Text, font size and width of a bubble in island units: clipped to fit `room` (and never past 30 characters). */
export function bubbleFit(text, scale, room) {
  const f = Math.max(9, Math.min(12, 11 * scale));
  const cw = f * 0.56;
  const max = Math.max(10, Math.min(30, Math.floor((Math.max(room * 1.5, 120) - f) / cw)));
  const s = String(text || "");
  const t = s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
  return { text: t, f, w: Math.round(t.length * cw + f * 1.4), h: Math.round(f * 1.9) };
}

/** Tone of the context-left bar: plenty, low (a quarter or less), nearly full (a tenth or less). null when unknown. */
export function contextTone(left) {
  if (typeof left !== "number" || !Number.isFinite(left)) return null;
  return left <= 10 ? "empty" : left <= 25 ? "low" : "ok";
}

/** "38% context left (79k of 128k tokens)" for tooltips and the bot sheet. */
export function contextText(a) {
  if (!a || typeof a.contextLeft !== "number") return "";
  const k = (n) => `${Math.round(n / 1000)}k`;
  return `${a.contextLeft}% context left${a.contextUsed && a.contextWindow ? ` (${k(a.contextUsed)} of ${k(a.contextWindow)} tokens)` : ""}`;
}

/** A bot's spend view from GET /spend-caps (keyed by slug), only when it has a cap or has spent something. The main Daebot has none of its own. */
export function botSpend(caps, bot) {
  if (!caps || !caps.bots || !bot || bot.id === "main") return null;
  const v = caps.bots[bot.slug];
  if (!v || (!v.cap && !(Number(v.spentUsd) > 0))) return null;
  return v;
}

/** An island's rollup: total spent, and against the sum of its caps when every capped bot shares one period. null with nothing to show. */
export function islandSpend(views) {
  const vs = (views || []).filter(Boolean);
  if (!vs.length) return null;
  const spent = vs.reduce((n, v) => n + (Number(v.spentUsd) || 0), 0);
  const capped = vs.filter((v) => v.cap && v.cap.usd > 0);
  const periods = new Set(capped.map((v) => v.cap.period));
  const reached = capped.filter((v) => v.reached).length;
  if (!capped.length || periods.size !== 1) return { spent, cap: null, period: null, pct: null, tone: reached ? "empty" : null, reached };
  const cap = capped.reduce((n, v) => n + v.cap.usd, 0);
  const used = capped.reduce((n, v) => n + (Number(v.spentUsd) || 0), 0);
  const pct = Math.max(0, Math.min(100, Math.round((100 * used) / cap)));
  const tone = reached || pct >= 100 ? "empty" : capped.some((v) => v.alert) || pct >= 80 ? "low" : "ok";
  return { spent, cap, period: [...periods][0], pct, tone, reached };
}

/** "$21.75 of $30 weekly" or "$0.84 spent". */
export function islandSpendText(r) {
  if (!r) return "";
  return r.cap ? `${money(round2(r.spent))} of ${money(round2(r.cap))} ${r.period}` : `${money(round2(r.spent))} spent`;
}
const round2 = (n) => Math.round(n * 100) / 100;

/** Tasks that became ready to test since the last view (what the "finished" chime is for). */
export function finishedSince(prev, next) {
  if (!prev || !next) return [];
  const before = new Map((prev.tasks || []).map((t) => [`${t.sessionId}/${t.id}`, t.status]));
  return (next.tasks || []).filter((t) => t.status === "ready_to_test" && before.has(`${t.sessionId}/${t.id}`) && before.get(`${t.sessionId}/${t.id}`) !== "ready_to_test");
}

/** The notes of a chime: rising for a finished task, a gentle two-note call when a bot needs you. Hz and start offsets in seconds. */
export function chimeNotes(kind) {
  return kind === "need" ? [{ hz: 784, at: 0 }, { hz: 659.25, at: 0.16 }] : [{ hz: 523.25, at: 0 }, { hz: 659.25, at: 0.1 }, { hz: 783.99, at: 0.2 }];
}

let audio = null;
/** Creates (or wakes) the audio context. Call it from a click (the bell) so the browser lets it play later. */
export function unlockAudio(Ctx = globalThis.AudioContext || globalThis.webkitAudioContext) {
  if (!Ctx) return null;
  try { audio = audio || new Ctx(); if (audio.state === "suspended" && audio.resume) void audio.resume(); } catch { audio = null; }
  return audio;
}

/** A soft generated chime: sine tones with a short attack and a fast fade. Returns false when the page cannot play sound. */
export function playChime(kind, Ctx) {
  const ac = unlockAudio(Ctx);
  if (!ac || ac.state === "suspended") return false;
  const t0 = ac.currentTime + 0.02;
  for (const n of chimeNotes(kind)) {
    const osc = ac.createOscillator(), g = ac.createGain();
    osc.type = "sine"; osc.frequency.value = n.hz;
    g.gain.setValueAtTime(0.0001, t0 + n.at);
    g.gain.exponentialRampToValueAtTime(0.05, t0 + n.at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + 0.55);
    osc.connect(g); g.connect(ac.destination);
    osc.start(t0 + n.at); osc.stop(t0 + n.at + 0.6);
  }
  return true;
}

/**
 * The live layer of one island: a bubble over every bot with a line (and its context bar), and a spend bar under each name tag
 * with a cap. spots: [{ b, s }] desk places (studio.js deskGrid), scale/room as deskGrid gave them. S/T: studio.js's SVG builders.
 */
export function liveLayer(S, T, spots, scale, room, caps, safeColor) {
  const g = S("g", { class: "oc-live", "aria-hidden": "true" });
  for (const { b, s } of spots) {
    const sv = botSpend(caps, b), bar = barFor(sv);
    if (bar) {
      const w = Math.round(30 * scale + 8), y = s.y + 4 + 22 * scale + Math.max(7.5, Math.min(11, 10.5 * scale)) * 0.85 + 2;
      const sg = S("g", { class: `oc-spend t-${bar.tone}`, transform: `translate(${s.x - w / 2} ${y.toFixed(1)})` });
      sg.append(S("rect", { class: "oc-spend-track", width: w, height: 3, rx: 1.5 }));
      sg.append(S("rect", { class: "oc-spend-fill", width: Math.max(1.5, (w * bar.pct) / 100).toFixed(1), height: 3, rx: 1.5 }));
      g.append(sg);
    }
  }
  for (const { b, s } of spots) {
    const line = bubbleText(b);
    if (!line) continue;
    const fit = bubbleFit(line, scale, room);
    const need = line === "Waiting on you";
    const by = s.y + 4 - 54 * scale - fit.h; // above the "needs you" mark
    const bg = S("g", { class: `oc-bubble${need ? " need" : ""}`, transform: `translate(${s.x} ${by.toFixed(1)})` });
    bg.append(S("rect", { class: "oc-bubble-box", x: -fit.w / 2, y: 0, width: fit.w, height: fit.h, rx: fit.h / 2 }));
    bg.append(S("path", { class: "oc-bubble-tail", d: `M-3.5,${fit.h - 0.6} L0,${fit.h + 4.5} L3.5,${fit.h - 0.6} Z` }));
    // Working: a dot in the bot's colour. Waiting on you: the "!" mark (the bubble replaces the desk's own "!" badge).
    if (need) bg.append(T(-fit.w / 2 + fit.f * 0.75, fit.h / 2 + fit.f * 0.36, "oc-bubble-mark", "!", { "text-anchor": "middle", "font-size": fit.f.toFixed(1) }));
    else { const dot = S("circle", { class: "oc-bubble-dot", cx: -fit.w / 2 + fit.f * 0.75, cy: fit.h / 2, r: fit.f * 0.22 }); dot.style.fill = safeColor(b.color); bg.append(dot); }
    bg.append(T(fit.f * 0.2, fit.h / 2 + fit.f * 0.34, "oc-bubble-text", fit.text, { "text-anchor": "middle", "font-size": fit.f.toFixed(1) }));
    const a = b.activity, tone = a ? contextTone(a.contextLeft) : null;
    if (tone && !need) {
      const w = fit.w - fit.h, x = -w / 2;
      bg.append(S("rect", { class: "oc-ctx-track", x, y: fit.h - 2.6, width: w, height: 1.6, rx: 0.8 }));
      bg.append(S("rect", { class: `oc-ctx-fill t-${tone}`, x, y: fit.h - 2.6, width: Math.max(1, (w * a.contextLeft) / 100).toFixed(1), height: 1.6, rx: 0.8 }));
    }
    g.append(bg);
  }
  return g;
}

/** The island card's spend line and bar (null when no bot on it has a cap or spend). */
export function islandSpendRow(h, views) {
  const r = islandSpend(views);
  if (!r) return null;
  const row = h("div", `oc-spendrow${r.tone ? ` t-${r.tone}` : ""}`);
  row.append(h("span", "oc-spendrow-label", "Spend"), h("b", "", islandSpendText(r)));
  row.title = `Spend on this island: ${islandSpendText(r)}${r.reached ? ` · ${r.reached} ${r.reached === 1 ? "bot is" : "bots are"} at its cap` : ""}`;
  if (r.cap) { const track = h("div", `cap-bar t-${r.tone}`); const fill = h("i"); fill.style.width = `${r.pct}%`; track.append(fill); row.append(track); }
  return row;
}

/** The bot sheet's "Right now" (activity and context) and "Spend" blocks. */
export function sheetBits(h, bot, spend, locale) {
  const out = [];
  const line = bubbleText(bot);
  if (line && bot.status !== "idle") {
    const box = h("div", "sp-live");
    box.append(h("h3", "sp-h", "Right now"), h("p", "sp-live-line", line));
    const a = bot.activity, tone = a ? contextTone(a.contextLeft) : null;
    if (tone) {
      const track = h("div", `cap-bar sp-ctx t-${tone}`); const fill = h("i"); fill.style.width = `${a.contextLeft}%`; track.append(fill);
      track.setAttribute("role", "img"); track.setAttribute("aria-label", contextText(a));
      box.append(track, h("p", "sp-live-fine", contextText(a)));
    }
    out.push(box);
  }
  if (spend) {
    const box = h("div", "sp-spend");
    box.append(h("h3", "sp-h", "Spend"), h("p", "sp-live-line", spendLine(spend, locale)));
    const bar = barFor(spend);
    if (bar) { const track = h("div", `cap-bar t-${bar.tone}`); const fill = h("i"); fill.style.width = `${bar.pct}%`; track.append(fill); box.append(track); }
    out.push(box);
  }
  return out;
}
