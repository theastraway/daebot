// Hands: tell Daebot what to do in your other apps. The menu item, the consent page, settings, and a typed request. Desktop app on a Mac only.
// The work itself, the companion and the task bubble are drawn by the Mac helper, so this page can be closed while it works.

export const HANDS_NAME = "Hands";
export const MODE_TEXT = {
  show: ["Show only", "Points at what it would do. Changes nothing."],
  background: ["In the background", "Works in one app while you use another. Your pointer stays yours."],
  full: ["Full control", "Uses the pointer and keyboard in the app in front. Touch either one and it pauses."],
  guide: ["Guide me", "Explains each step and points. You do it yourself."],
};
export const CONSENT = [
  ["What is sent", "Your request, the name of the app and window, and the names and contents of the controls you can see in that window. That can include private text, such as an open email. If a control cannot be found by name, a picture of that one window is sent too."],
  ["Where it goes", "To the AI model you use in Daebot, the same way your chats go. Through MIND, only to companies that agree not to keep it or train on it. If you use your own AI key, that company's rules apply."],
  ["What is never sent", "Passwords. Password boxes are not read and are covered in pictures. Other windows and Terminal are left alone."],
  ["Your voice", "Turned into words on this Mac. The sound is not sent."],
  ["It asks first", "Before it sends, deletes, buys or posts. Press Esc twice to stop it at any time."],
];

/** One line about the current task. Pure so it is unit tested. */
export function taskLine(t) {
  if (!t) return "";
  const last = t.steps?.at(-1)?.text;
  if (t.state === "asking") return t.ask?.text ?? "Waiting for your answer.";
  if (t.state === "paused") return "Paused because you used the app.";
  if (t.state === "working" || t.state === "listening") return last ?? "Working it out.";
  return t.message ?? "";
}

export function initHands({ h, json, item, notify }) {
  if (!item || !window.daebotDesktop) return;
  let modal, state, timer;
  const send = async (path, body, method = "POST") => { state = await json(path, { method, body: JSON.stringify(body ?? {}) }); draw(); };
  const tryTo = (p) => p.catch((e) => notify?.(e.message));
  const button = (cls, text, fn) => { const b = h("button", cls, text); b.type = "button"; b.addEventListener("click", fn); return b; };

  function close() { clearInterval(timer); modal?.remove(); modal = undefined; }
  async function open() {
    if (modal) return;
    modal = h("div", "gate-token modal");
    modal.addEventListener("click", (e) => { if (e.target === modal) close(); });
    modal.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    document.body.append(modal);
    await refresh();
    timer = setInterval(refresh, 500);
  }
  let shown = "";
  async function refresh() {
    try { const s = await json("/hands/state"); const now = JSON.stringify(s); if (now !== shown) { shown = now; state = s; draw(); } } catch { /* the gateway is restarting */ }
  }

  function draw() {
    if (!modal || !state) return;
    const typed = modal.querySelector("textarea"), text = typed?.value ?? "", had = typed && document.activeElement === typed;
    const c = h("div", "token-card bot-card apps-card hands-card"); c.setAttribute("role", "dialog"); c.setAttribute("aria-modal", "true"); c.setAttribute("aria-label", HANDS_NAME);
    c.append(...(state.settings.on ? panel(text) : consent()));
    modal.replaceChildren(c);
    if (had) { const n = modal.querySelector("textarea"); n?.focus(); n?.setSelectionRange(n.value.length, n.value.length); }
  }

  function consent() {
    const list = h("dl", "hands-consent");
    for (const [t, d] of CONSENT) list.append(h("dt", "", t), h("dd", "", d));
    const row = h("div", "screen-actions");
    row.append(button("btn-primary", "Agree and turn on", () => tryTo(send("/hands/settings", { on: true, consent: state.consentVersion }, "PUT"))), button("btn-quiet", "Not now", close));
    return [h("h2", "", HANDS_NAME), h("p", "", "Say or type what you want done, and Daebot does it in your other apps while you are still talking."), list, row];
  }

  function panel(text) {
    const s = state.settings, t = state.task, p = state.perms ?? {}, out = [h("h2", "", HANDS_NAME)];
    if (!p.accessibility) out.push(ask("Daebot needs Accessibility permission to read and press controls.", "accessibility"));
    const form = h("form", "hands-form"), box = h("textarea"); box.rows = 2; box.value = text; box.placeholder = "Open Notes and start a list called Weekend"; box.setAttribute("aria-label", "What to do");
    const go = h("button", "btn-primary", "Do it"); go.type = "submit";
    const run = () => { const v = box.value.trim(); if (v) { box.value = ""; void tryTo(send("/hands/say", { text: v, final: true })); } };
    box.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); run(); } });
    form.addEventListener("submit", (e) => { e.preventDefault(); run(); });
    form.append(box, go); out.push(form);
    if (t) {
      const live = ["working", "listening", "paused", "asking"].includes(t.state), b = h("div", "hands-task"); b.setAttribute("role", "status");
      b.append(h("b", "", t.say || "Listening"), h("p", "", taskLine(t)));
      const row = h("div", "screen-actions");
      if (t.state === "asking" && t.ask?.kind === "confirm") row.append(button("btn-primary", "Yes", () => tryTo(send("/hands/answer", { id: t.ask.id, value: "yes" }))), button("btn-quiet", "No", () => tryTo(send("/hands/answer", { id: t.ask.id, value: "no" }))));
      if (t.state === "asking" && t.ask?.kind === "question") { const i = h("input"); i.setAttribute("aria-label", "Your answer"); row.append(i, button("btn-primary", "Answer", () => tryTo(send("/hands/answer", { id: t.ask.id, value: i.value })))); }
      if (t.state === "paused") row.append(button("btn-primary", "Carry on", () => tryTo(send("/hands/resume"))));
      if (live) row.append(button("btn-quiet", "Stop", () => tryTo(send("/hands/stop"))));
      b.append(row); out.push(b);
    }
    if (state.note) out.push(h("p", "apps-note", state.note));
    const modes = h("fieldset", "hands-modes"); modes.append(h("legend", "", "How it works"));
    for (const [id, [name, what]] of Object.entries(MODE_TEXT)) {
      const l = h("label"), r = h("input"); r.type = "radio"; r.name = "hands-mode"; r.checked = s.mode === id;
      r.addEventListener("change", () => tryTo(send("/hands/settings", { mode: id }, "PUT")));
      const w = h("span"); w.append(h("b", "", name), h("small", "", what)); l.append(r, w); modes.append(l);
    }
    out.push(modes);
    const talk = h("label", "hands-check"), k = h("input"); k.type = "checkbox"; k.checked = s.talk; k.addEventListener("change", () => tryTo(send("/hands/settings", { talk: k.checked }, "PUT")));
    talk.append(k, h("span", "", "Hold Control and Option together to talk")); out.push(talk);
    if (s.talk && !p.microphone) out.push(ask("To talk, Daebot needs the microphone.", "microphone"));
    if (s.talk && !p.speech) out.push(ask("To turn your voice into words on this Mac, Daebot needs Speech Recognition.", "speech"));
    const row = h("div", "screen-actions"); row.append(button("btn-quiet", "Turn off", () => tryTo(send("/hands/settings", { on: false }, "PUT"))), button("btn-quiet", "Close", close));
    out.push(row);
    return out;
  }
  function ask(text, which) { const d = h("div", "hands-perm"); d.append(h("p", "", text), button("btn-quiet", "Allow", () => tryTo(send("/hands/permissions", { ask: which })))); return d; }

  item.addEventListener("click", () => { void open(); });
  json("/hands/state").then((s) => { item.hidden = !s.available; }).catch(() => {});
}
