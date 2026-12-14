// Setup's model choice rules, kept pure so test/setup.test.mjs can run them (the page itself is DOM only).

/**
 * The model selected when the model step opens.
 * - A model saved earlier stays selected when it is in the list and allowed, and ALSO when it is missing from the list right now (MIND
 *   unreachable, Ollama stopped): a temporary outage must never reset someone's choice. The page then shows it as "Your current model".
 * - A saved model the plan no longer allows is not kept selected (its row is disabled); the default is shown selected instead, visibly.
 * - Otherwise: Daebot's default, then the first allowed Recommended model, then the first allowed row.
 * @param {{ saved?: string, def?: string, recommended?: string[], rows: { id: string, allowed?: boolean }[] }} o
 */
export function initialModel({ saved = "", def = "", recommended = [], rows = [] }) {
  const row = (id) => rows.find((r) => r.id === id);
  const ok = (id) => !!id && row(id) !== undefined && row(id).allowed !== false;
  if (saved && (ok(saved) || row(saved) === undefined)) return saved;
  return [def, ...recommended].find(ok) || rows.find((r) => r.allowed !== false)?.id || "";
}

/** What setup saves: no model when the choice is Daebot's default (so a later change to the default reaches this computer), else the id. */
export function modelToSave(chosen, def) {
  return chosen && chosen !== def ? chosen : null;
}

/** The ids in visible order with repeats removed (a model shows in Recommended and again under its company); arrows step over repeats. */
export function stepTarget(ids, currentIndex, key) {
  const cur = ids[currentIndex];
  if (key === "Home") return ids.findIndex((x) => x !== undefined);
  if (key === "End") return ids.length - 1;
  const dir = key === "ArrowDown" || key === "ArrowRight" ? 1 : key === "ArrowUp" || key === "ArrowLeft" ? -1 : 0;
  if (!dir) return -1;
  for (let i = currentIndex + dir; i >= 0 && i < ids.length; i += dir) if (ids[i] !== cur) return i;
  return currentIndex;
}
