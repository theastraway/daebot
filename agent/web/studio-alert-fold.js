// An island's "waiting on you" card on the office floor can be folded down to its name chip. The fold is per viewer (localStorage)
// and per island, and it remembers which items it hid: when a new item arrives on that island the card opens again by itself,
// so folding never hides something the owner has not seen. The Manager office uses this like every other island.

const KEY = "daebot.studio.alertFold.v1";

/** A stable id for one waiting item (kind, session and the task, pending ask or time it belongs to). */
export function needId(n) {
  return `${n.kind}:${n.sessionId}:${n.taskId || n.pendingId || (n.hire && n.hire.id) || n.at}`;
}

function read(store) {
  try { const raw = store && store.getItem(KEY); const v = raw ? JSON.parse(raw) : {}; return v && typeof v === "object" ? v : {}; } catch { return {}; }
}
function write(store, v) {
  try { if (store) store.setItem(KEY, JSON.stringify(v)); } catch { /* per viewer only */ }
}

/** True when the owner folded this island's card and every item now waiting was already waiting when they folded it. */
export function isFolded(store, owner, dept, needs) {
  const seen = (read(store)[`${owner}|${dept}`]) || null;
  if (!Array.isArray(seen)) return false;
  const s = new Set(seen);
  return needs.every((n) => s.has(needId(n)));
}

/** Fold (on) or unfold (off) an island's card for this viewer, remembering the items it hides. */
export function setFolded(store, owner, dept, needs, on) {
  const all = read(store);
  const k = `${owner}|${dept}`;
  if (on) all[k] = needs.map(needId); else delete all[k];
  write(store, all);
}

// The phone office's island cards fold too: a folded card keeps its name row and its "waiting on you" button only.
const ISLE_KEY = "daebot.studio.isleFold.v1";
export function isleFolded(store, owner, slug) {
  try { const v = JSON.parse((store && store.getItem(ISLE_KEY)) || "[]"); return Array.isArray(v) && v.includes(`${owner}|${slug}`); } catch { return false; }
}
export function setIsleFolded(store, owner, slug, on) {
  let v = [];
  try { const raw = JSON.parse((store && store.getItem(ISLE_KEY)) || "[]"); if (Array.isArray(raw)) v = raw; } catch { /* start fresh */ }
  const k = `${owner}|${slug}`;
  v = v.filter((x) => x !== k); if (on) v.push(k);
  try { if (store) store.setItem(ISLE_KEY, JSON.stringify(v)); } catch { /* per viewer only */ }
}
