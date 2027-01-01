// Official test accounts only (GET /apps/tester says who): the tester edition of Daebot in the corner, which collects feedback while
// they use the app, and "Wipe, reset and log out" in Settings. MIND stores every message before it answers. Their words only ever go in as textContent.

const WIDE = 1600; // longest side of an attached picture

async function shrink(file, doc) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, WIDE / Math.max(bmp.width, bmp.height));
  const c = doc.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.8);
}

/** Forgets everything this browser kept for the account, so the next sign-in starts like a new person's. */
export function forgetHere(win = window) {
  for (const k of ["localStorage", "sessionStorage"]) { try { win[k].clear(); } catch { /* storage off */ } }
}

export function initTester({ h, json, me, where, signOut, doc = document, win = window }) {
  const post = (url, body) => json(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const button = (cls, text, fn, label) => { const b = h("button", cls, text); b.type = "button"; if (label) b.setAttribute("aria-label", label); b.addEventListener("click", fn); return b; };

  // ---- the corner helper
  const root = h("div", "tst"); root.id = "tester";
  const mascot = () => { const m = h("m-bot", "tst-bot"); m.setAttribute("playful", ""); return m; };
  const opener = button("tst-open", "", () => toggle(true), "Tell Daebot what you think"); opener.append(mascot(), h("span", "tst-open-text", "Give feedback"));
  const panel = h("div", "tst-panel"); panel.hidden = true; panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", "Daebot, tester edition");
  const head = h("div", "tst-head"), title = h("div", "tst-title");
  title.append(h("b", "", "Daebot, tester edition"), h("small", "", "Everything here goes to the team"));
  head.append(mascot(), title, button("tst-x", "×", () => toggle(false), "Close"));
  const log = h("div", "tst-log"); log.setAttribute("aria-live", "polite");
  const note = h("p", "tst-note"); note.setAttribute("role", "alert");
  const pic = h("div", "tst-pic"); pic.hidden = true;
  const row = h("div", "tst-row");
  const file = h("input", ""); file.type = "file"; file.accept = "image/*"; file.hidden = true;
  const text = h("textarea", "tst-text"); text.rows = 1; text.maxLength = 4000; text.placeholder = "What do you think?"; text.setAttribute("aria-label", "Your feedback");
  const send = button("tst-send", "Send", () => void submit());
  const attach = button("tst-add", "", () => file.click(), "Attach a picture");
  attach.innerHTML = '<svg class="ic" width="20" height="20" aria-hidden="true"><use href="#i-image"/></svg>';
  row.append(file, attach, text, send);
  const foot = h("div", "tst-foot"); foot.append(pic, note, row);
  panel.append(head, log, foot); root.append(opener, panel); doc.body.append(root);

  let image = "", busy = false, loaded = null;
  const bubble = (cls, t) => { const p = h("p", `tst-msg ${cls}`, t); log.append(p); log.scrollTop = log.scrollHeight; return p; };
  const mine = (t, withPic) => bubble("me", t ? `${t}${withPic ? "\n(picture attached)" : ""}` : "(picture attached)");
  function setPic(v) {
    image = v; pic.hidden = !v; pic.replaceChildren();
    if (v) { const i = h("img", ""); i.src = v; i.alt = "Attached picture"; pic.append(i, button("tst-rm", "Remove", () => setPic(""))); }
  }
  async function toggle(on) {
    panel.hidden = !on; opener.hidden = on;
    if (!on) return opener.focus();
    text.focus();
    loaded ||= history();
  }
  async function history() {
    bubble("bot", me.hello || "Tell me what you like, what is confusing and what broke.");
    try { for (const i of (await json("/apps/tester/feedback")).items || []) { mine(i.text, i.picture); if (i.reply) bubble("bot", i.reply); } } catch { /* the thread starts empty */ }
  }
  async function submit() {
    const say = text.value.trim(), shot = image;
    if (busy || (say.length < 2 && !shot)) return;
    busy = true; send.disabled = true; await loaded; note.textContent = ""; text.value = ""; setPic("");
    const sent = mine(say, !!shot), wait = bubble("bot wait", "Saving");
    try {
      const r = await post("/apps/tester/feedback", { text: say, page: where().slice(0, 300), screen: `${win.innerWidth}x${win.innerHeight}`, agent: win.navigator.userAgent.slice(0, 400), ...(shot ? { image: shot } : {}) });
      if (!r || r.ok !== true) throw new Error(r && r.error);
      wait.classList.remove("wait"); wait.textContent = r.reply; log.scrollTop = log.scrollHeight;
    } catch (e) { // nothing they typed is lost: it goes back in the box
      sent.remove(); wait.remove(); if (!text.value) text.value = say; if (!image && shot) setPic(shot);
      note.textContent = (e && e.message) || "That did not send. Try again.";
    } finally { busy = false; send.disabled = false; text.focus(); }
  }
  file.addEventListener("change", async () => {
    const f = file.files && file.files[0]; file.value = "";
    if (!f) return;
    try { setPic(await shrink(f, doc)); note.textContent = ""; } catch { note.textContent = "That picture could not be read. Use a JPG or PNG."; }
  });
  text.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void submit(); } });
  // Typing here never triggers the app's own keyboard shortcuts.
  root.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") void toggle(false); });

  // ---- Settings > Official tester
  const list = doc.getElementById("am-settings-list");
  if (list) {
    const box = h("div", "tst-set"); box.id = "am-tester";
    const say = h("p", "", "Start over as a brand new user. You sign in again with the same username and password.");
    const err = h("p", "tst-note"); err.setAttribute("role", "alert");
    const acts = h("div", "tst-acts");
    const idle = () => { acts.replaceChildren(button("tst-wipe", "Wipe, reset and log out", ask)); };
    function ask() {
      say.textContent = `This erases everything in ${me.username} in MIND and Daebot: chats, files, picks and connected accounts. Your feedback is kept. It cannot be undone.`;
      const go = button("tst-wipe solid", "Erase it all", async () => {
        go.disabled = true; no.disabled = true; go.textContent = "Erasing"; err.textContent = "";
        try {
          const r = await post("/apps/tester/reset", { confirm: "RESET" });
          if (!r || r.ok !== true) throw new Error(r && r.error);
          forgetHere(win); await signOut();
        } catch (e) { err.textContent = (e && e.message) || "The reset did not go through. Try again."; go.disabled = false; no.disabled = false; go.textContent = "Erase it all"; }
      });
      const no = button("tst-no", "Cancel", idle);
      acts.replaceChildren(no, go);
    }
    box.addEventListener("click", (e) => e.stopPropagation()); // swapping the buttons would read as a click outside the menu and close it
    idle();
    box.append(h("b", "", "Official tester"), say, acts, err);
    list.prepend(box);
  }
  return { open: () => toggle(true) };
}
