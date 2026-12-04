// The main Daebot's own instructions (its DAEBOT.md), editable in the web app like every bot's: GET/PUT /settings/daebot/instructions.
// Opened from the header's "Daebot ▾" button on a plain session. "More settings" goes on to the account menu's Settings.
// Built with textContent only; the text is sent as typed and capped at the same 8 KB the server enforces.

export const MAIN_INSTR_MAX_BYTES = 8 * 1024;
const bytesOf = (s) => new TextEncoder().encode(String(s || "")).length;

/** The count line under the editor, and whether Save may run. */
export function instrState(text, baseline) {
  const n = bytesOf(text);
  return { label: `${n.toLocaleString("en-US")} / ${MAIN_INSTR_MAX_BYTES.toLocaleString("en-US")} bytes`, over: n > MAIN_INSTR_MAX_BYTES, dirty: text !== baseline };
}

export function initMainInstructions({ $, json, onMoreSettings }) {
  const modal = $("main-instr-modal"), text = $("mi-text"), count = $("mi-count"), stateEl = $("mi-state");
  const save = $("mi-save"), revert = $("mi-revert"), close = $("mi-close"), more = $("mi-more");
  if (!modal || !text) return null;
  let baseline = "";
  const paint = () => {
    const s = instrState(text.value, baseline);
    count.textContent = s.label; count.classList.toggle("warn", s.over);
    save.disabled = !s.dirty || s.over; revert.disabled = !s.dirty;
  };
  const hide = () => { modal.hidden = true; };
  async function open() {
    modal.hidden = false; text.disabled = true; stateEl.textContent = "Loading…"; stateEl.classList.remove("warn");
    try { const r = await json("/settings/daebot/instructions"); baseline = String((r && r.text) || ""); text.value = baseline; stateEl.textContent = ""; }
    catch (e) {
      // A deployment without saved settings (no instructions store): go straight on to the account settings instead of a dead editor.
      if (/not enabled|not found|404/i.test(String((e && e.message) || ""))) { hide(); onMoreSettings?.(); return; }
      stateEl.textContent = `Could not load: ${(e && e.message) || "error"}`; stateEl.classList.add("warn");
    }
    text.disabled = false; paint(); text.focus();
  }
  text.addEventListener("input", paint);
  revert.addEventListener("click", () => { text.value = baseline; paint(); });
  save.addEventListener("click", async () => {
    const v = text.value; save.disabled = true; stateEl.textContent = "Saving…"; stateEl.classList.remove("warn");
    try { await json("/settings/daebot/instructions", { method: "PUT", body: JSON.stringify({ text: v }) }); baseline = v; stateEl.textContent = "Saved. New turns follow it."; }
    catch (e) { stateEl.textContent = `Not saved: ${(e && e.message) || "error"}`; stateEl.classList.add("warn"); }
    paint();
  });
  close.addEventListener("click", hide);
  more.addEventListener("click", () => { hide(); onMoreSettings?.(); });
  modal.addEventListener("click", (e) => { if (e.target === modal) hide(); });
  modal.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); hide(); } });
  return { open, close: hide };
}
