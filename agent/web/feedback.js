// Feedback about Daebot: Settings > Feedback opens the form, and now and then one line under the top bar asks (the server decides when: gateway/feedback.ts).
// DOM text is set with textContent only.

const ASK_DELAY_MS = 20_000; // never the first thing a person sees

export function initFeedback({ json, notify, where = () => "", doc = document, win = window }) {
  const $ = (id) => doc.getElementById(id);
  const modal = $("fb-modal"), form = $("fb-form"), text = $("fb-text"), kind = $("fb-kind"), send = $("fb-send"), err = $("fb-err"), bar = $("ask-bar");
  if (!modal || !form) return { open: () => {}, refresh: async () => {} };
  let from = null, shown = false;

  function open() { from = doc.activeElement; err.textContent = ""; bar.hidden = true; modal.hidden = false; shown = true; text.focus(); }
  function close() { modal.hidden = true; shown = false; if (from && from.focus) from.focus(); }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (send.disabled) return;
    err.textContent = "";
    if (text.value.trim().length < 3) { err.textContent = "Write a few words first."; text.focus(); return; }
    send.disabled = true;
    try {
      const r = await json("/api/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: text.value, kind: kind.value, where: where() }) });
      if (!r || r.error || r.ok !== true) throw new Error((r && r.error) || "");
      text.value = ""; close(); notify("Thank you. Your feedback was sent.");
    } catch (x) { err.textContent = (x && x.message) || "That did not send. Your text is still here; try again in a moment."; }
    finally { send.disabled = false; }
  });
  $("fb-close").addEventListener("click", close);
  $("am-feedback").addEventListener("click", open);
  modal.addEventListener("mousedown", (e) => { if (e.target === modal) close(); });
  doc.addEventListener("keydown", (e) => { if (shown && e.key === "Escape") { e.preventDefault(); close(); } });
  $("ask-open").addEventListener("click", open);
  $("ask-x").addEventListener("click", () => {
    bar.hidden = true;
    json("/api/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ later: true }) }).catch(() => {});
  });

  /** One line at a time: an Evie approval matters more than this question. */
  async function refresh() {
    try { const r = await json("/api/feedback"); const evie = $("evie-bar"); bar.hidden = !(r && r.ask === true) || shown || !!(evie && !evie.hidden); }
    catch { bar.hidden = true; }
  }
  win.setTimeout(() => { void refresh(); }, ASK_DELAY_MS);
  return { open, refresh };
}
