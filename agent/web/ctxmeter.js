// The auto-compact meter beside Chat | Craft: a small ring that fills as this chat's context fills, up to the point where Daebot
// compacts older turns into a summary (compactAt x the model's window). It reads the `context` the server puts on usage events
// (src/loop.ts contextFill): live while a turn runs, and from the saved history when a chat opens. Built with createElement and textContent only.

const R = 6.25, C = 2 * Math.PI * R;

/** How far this chat is toward its auto-compact point, 0-100 (capped), or null when there is nothing to show yet. */
export function compactPct(fill) {
  if (!fill || !(fill.window > 0)) return null;
  const at = fill.compactAt > 0 && fill.compactAt <= 1 ? fill.compactAt : 0.6;
  const used = Math.max(0, Number(fill.used) || 0);
  return Math.min(100, Math.round((100 * used) / (fill.window * at)));
}

const k = (n) => (n >= 1000 ? `${Math.round(n / 100) / 10}k`.replace(".0k", "k") : String(Math.round(n)));

/** The hover line: how full the chat is and when it compacts. */
export function compactTitle(fill) {
  const pct = compactPct(fill);
  if (pct === null) return "Context: nothing used yet. Daebot compacts older turns into a summary when the chat gets long.";
  const at = fill.compactAt > 0 && fill.compactAt <= 1 ? fill.compactAt : 0.6;
  const limit = fill.window * at;
  const left = Math.max(0, limit - fill.used);
  return pct >= 100
    ? `Context full: Daebot compacts older turns into a summary on the next reply (${k(fill.used)} of ${k(limit)} tokens).`
    : `Context ${pct}% toward auto-compact: ${k(fill.used)} of ${k(limit)} tokens, ${k(left)} left before older turns are summarised.`;
}

export function initCtxMeter({ mount }) {
  if (!mount) return { set() {} };
  const NS = "http://www.w3.org/2000/svg";
  const el = document.createElement("span");
  el.className = "ctx-meter is-empty";
  el.setAttribute("role", "meter");
  el.setAttribute("aria-label", "Context used before auto-compact");
  el.setAttribute("aria-valuemin", "0"); el.setAttribute("aria-valuemax", "100");
  el.tabIndex = 0;
  const svg = document.createElementNS(NS, "svg"); svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("class", "ctx-ring");
  const track = document.createElementNS(NS, "circle"); track.setAttribute("class", "ctx-track");
  const arc = document.createElementNS(NS, "circle"); arc.setAttribute("class", "ctx-arc");
  for (const c of [track, arc]) { c.setAttribute("cx", "8"); c.setAttribute("cy", "8"); c.setAttribute("r", String(R)); }
  arc.setAttribute("stroke-dasharray", `${C} ${C}`); arc.setAttribute("stroke-dashoffset", String(C));
  svg.append(track, arc);
  const num = document.createElement("span"); num.className = "ctx-num";
  el.append(svg, num);
  mount.append(el);
  function set(fill) {
    const pct = compactPct(fill);
    const p = pct ?? 0;
    arc.setAttribute("stroke-dashoffset", String(C * (1 - p / 100)));
    num.textContent = `${p}%`;
    el.setAttribute("aria-valuenow", String(p));
    el.title = compactTitle(fill);
    el.classList.toggle("is-empty", pct === null);
    el.classList.toggle("is-high", p >= 75 && p < 100);
    el.classList.toggle("is-full", p >= 100);
  }
  set(null);
  return { set };
}
