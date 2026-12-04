// One voice control in the header instead of three look-alike buttons. The main button starts a live voice chat (the voice agent,
// web/voiceagent.js); the arrow beside it opens a small menu with every voice mode: Voice chat, Hands-free (talk, it answers aloud, no
// buttons) and Read answers aloud (a toggle). Each item drives the mode's own existing button (now hidden), so nothing about how the
// modes work changes, and each shows whether it is on. Built with createElement and textContent only.

/** The voice modes in the menu: the id of the button that runs each one, and one line on what it does. */
export const VOICE_MODES = [
  { id: "btn-vchat", label: "Voice chat", hint: "Talk live with Daebot, like a call" },
  { id: "btn-convo", label: "Hands-free", hint: "Speak, it answers aloud, then listens again" },
  { id: "btn-speak", label: "Read answers aloud", hint: "Typed chats, spoken replies", toggle: true },
];

/** Whether a mode's button says it is on. */
export const isOn = (btn) => !!btn && btn.getAttribute("aria-pressed") === "true";

export function initVoiceMenu({ $, h }) {
  const caret = $("btn-voice-more");
  const menu = $("voice-menu");
  if (!caret || !menu) return null;
  const modes = VOICE_MODES.map((m) => ({ ...m, btn: $(m.id) })).filter((m) => m.btn);
  const close = () => { menu.hidden = true; caret.setAttribute("aria-expanded", "false"); };
  function paint() {
    menu.replaceChildren();
    for (const m of modes) {
      if (m.btn.hidden) continue; // a mode this account or device does not have
      const it = h("button", "vm-item"); it.type = "button"; it.setAttribute("role", m.toggle ? "menuitemcheckbox" : "menuitem");
      if (m.toggle) it.setAttribute("aria-checked", String(isOn(m.btn)));
      const on = isOn(m.btn);
      const txt = h("span", "vm-text"); txt.append(h("span", "vm-label", m.label), h("span", "vm-hint", m.hint));
      it.append(txt, h("span", `vm-state${on ? " on" : ""}`, on ? (m.toggle ? "On" : "Live") : m.toggle ? "Off" : ""));
      it.addEventListener("click", () => { close(); m.btn.click(); });
      menu.append(it);
    }
  }
  caret.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!menu.hidden) return close();
    paint(); menu.hidden = false; caret.setAttribute("aria-expanded", "true");
    const first = menu.querySelector(".vm-item"); if (first) first.focus();
  });
  document.addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target) && e.target !== caret) close(); });
  menu.addEventListener("keydown", (e) => {
    const items = [...menu.querySelectorAll(".vm-item")], i = items.indexOf(document.activeElement);
    if (e.key === "Escape") { e.stopPropagation(); close(); caret.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  });
  // The caret lights up while any mode is on, so a running hands-free or spoken-answers mode is never invisible.
  const lit = () => caret.classList.toggle("on", modes.some((m) => m.id !== "btn-vchat" && isOn(m.btn)));
  const mo = new MutationObserver(() => { lit(); if (!menu.hidden) paint(); });
  for (const m of modes) mo.observe(m.btn, { attributes: true, attributeFilter: ["aria-pressed"] });
  lit();
  return { close };
}
