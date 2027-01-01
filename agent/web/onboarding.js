// First-run setup for a new Daebot user (the iPhone app first; any browser with ?welcome=1). Shown once per MIND account on this
// device, right after sign-in, before the first chat:
//   1. welcome   what Daebot does for you while you are away
//   2. found     what Daebot already found in your MIND: your account and plan, your connected apps, what needs you today
//   3. memory    where your memory lives: MIND Cloud, or your own Postgres (GET /bridges, the Connections "Your database" form)
//   4. ai        which AI runs Daebot: MIND Cloud models, or your own provider key (GET /byo-llm, the Connections "Your AI" form)
//   5. data      how Daebot uses your data, in plain words (native <details> rows, no script)
//   6. apps      your connected apps with a check, and up to three more to connect (POST /apps/integrations/:p/connect)
//   7. ready     on the iPhone, Apple Calendar on this phone; then Start, which opens the first chat with one request that reads
//                your MIND and your apps and comes back with what your work looks like and three things Daebot can take off your plate.
// Nothing here saves a choice by itself: "MIND Cloud" is the default and needs no call; the bring-your-own forms are the same forms
// (and the same routes) as Account > LLM & database. DOM is built with createElement + textContent only. Pure helpers are exported.

//
// A new account (MIND says so: GET /apps/setup `needed`) gets the short version on every device, NEW_STEPS: what Daebot does, interests
// (interests.js), your data, your apps, Start. Memory and AI keep their recommended defaults and stay in Settings.

import { MIN_PICKS, broadPicks, paintInterests, paintMore, pickedLabels, setupBody } from "./interests.js";

export const DONE_KEY = "daebot:onboarded:"; // + lowercased MIND username
export const STEPS = Object.freeze(["welcome", "found", "memory", "ai", "data", "apps", "ready"]);
export const NEW_STEPS = Object.freeze(["welcome", "interests", "more", "data", "apps", "ready"]);
/** The MIND apps suggested on the apps step, in this order, when they are not connected yet. */
export const SUGGESTED_APPS = Object.freeze(["google", "microsoft", "github", "dropbox", "slack", "notion"]);

/** Should the setup show now? ?welcome=1 forces it, ?welcome=0 hides it; otherwise once per account, in the iPhone app. */
export function shouldOnboard({ username, iosApp, search = "", storage } = {}) {
  let q = null;
  try { q = new URLSearchParams(search).get("welcome"); } catch { q = null; }
  if (q === "0") return false;
  if (!username || typeof username !== "string") return false;
  if (q === "1") return true;
  try { if (storage && storage.getItem(DONE_KEY + username.toLowerCase())) return false; } catch { /* storage off: show it */ }
  return !!iosApp;
}

export function markOnboarded(storage, username, when = Date.now()) {
  if (!username) return;
  try { storage.setItem(DONE_KEY + String(username).toLowerCase(), String(when)); } catch { /* private mode */ }
}

/** The MIND apps the user has connected, as names: ["Google", "GitHub"]. */
export function connectedApps(integrations) {
  const list = integrations && Array.isArray(integrations.providers) ? integrations.providers : Array.isArray(integrations) ? integrations : [];
  return list.filter((p) => p && p.connected && typeof p.name === "string").map((p) => p.name.slice(0, 40));
}

/** Up to `n` apps to suggest: not connected, connectable, in SUGGESTED_APPS order first, then the rest in MIND's order. */
export function suggestApps(integrations, n = 3) {
  const list = (integrations && Array.isArray(integrations.providers) ? integrations.providers : Array.isArray(integrations) ? integrations : [])
    .filter((p) => p && !p.connected && p.configured !== false && typeof p.provider === "string" && typeof p.name === "string");
  const rank = (p) => { const i = SUGGESTED_APPS.indexOf(p.provider); return i < 0 ? SUGGESTED_APPS.length : i; };
  return list.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).slice(0, n).map(({ p }) => p);
}

/** The "found in your MIND" rows: { title, detail, ok }. `me` is /auth/me, `apps` the connected names, `brief` the /home/brief answer. */
export function foundRows({ me, apps, brief } = {}) {
  const rows = [];
  const user = me && typeof me.username === "string" ? me.username : "";
  const plan = me && typeof me.tierName === "string" && me.tierName ? me.tierName : "";
  rows.push({ title: "Your MIND", detail: user ? `@${user}${plan ? ` · ${plan} plan` : ""}` : "Signed in", ok: !!user });
  const a = Array.isArray(apps) ? apps : [];
  rows.push({
    title: "Connected apps",
    detail: a.length ? (a.length <= 3 ? a.join(", ") : `${a.slice(0, 3).join(", ")} +${a.length - 3}`) : "None yet. You can connect them in a moment.",
    ok: a.length > 0,
  });
  const line = brief && typeof brief.line === "string" ? brief.line.trim() : "";
  rows.push({ title: "What needs you", detail: line ? line.slice(0, 200) : "Daebot reads your to-dos and priorities once you start.", ok: !!line });
  return rows;
}

/** The found step's subtitle: a MIND with apps or a brief already knows the work; a new one says where Daebot starts. */
export function foundSub(rows) {
  const known = Array.isArray(rows) && rows.slice(1).some((r) => r && r.ok);
  return known ? "Daebot starts from your MIND, so it already knows your work." : "Daebot starts from your MIND. Yours is new, so it starts here and learns as you go.";
}

/** One line for the memory step's MIND Cloud card, from GET /bridges. */
export function memoryState(bridges) {
  if (!bridges || bridges.signed_out) return { mode: "cloud", line: "" };
  const db = bridges.db || {};
  if (db.mode === "own" && db.configured) return { mode: "own", line: `Connected: ${db.host || "your server"}${db.database ? `/${db.database}` : ""}.` };
  return { mode: "cloud", line: "" };
}

/** The AI step's current state, from GET /byo-llm. */
export function aiState(st) {
  if (!st || st.signed_out || !st.feature_enabled) return { mode: "cloud", byoAvailable: !!(st && st.feature_enabled) };
  return { mode: st.configured ? "own" : "cloud", byoAvailable: true, provider: st.provider || "", last4: st.key_last4 || "" };
}

/** The first request Daebot runs: it reads MIND and the connected apps and answers with a picture of the work plus three offers.
 *  The answer belongs in the chat, so no word here may wake a deliverable skill (output: canvas): "this week's email" woke the newsletter
 *  skill and the whole first answer was moved to the canvas (live on daebot.live Dec 15 2026; test/skills/onboarding-first-answer.test.ts). */
export function firstPrompt({ apps = [], likes = [], now = "" } = {}) {
  if (likes.length && !apps.length) { // a brand-new MIND has nothing to read yet: start from what they just picked
    return [
      `This is our first day working together. Things I enjoy in my own time (interests, not my job): ${likes.slice(0, 8).join(", ")}.${now ? ` My clock says ${now}.` : ""}`,
      "Tell me, here in the chat, in two or three short sentences, how you can help me with those.",
      "After that, list three things you can do for me today, each tied to one of my interests, each with one line on why I would like it.",
      "Do not send, post or pay for anything; ask me first.",
    ].join(" ");
  }
  const where = apps.length ? `my MIND and my connected apps (${apps.slice(0, 5).join(", ")})` : "my MIND";
  return [
    `This is our first day working together. Look through ${where}: my priorities, open to-dos, recent notes, and if you can, my email and calendar for the week.`,
    "Then tell me, here in the chat, in two or three short sentences, what my work looks like right now.",
    "After that, list three things you can take off my plate today, each with one line on why now.",
    "Do not send, post or pay for anything; ask me first.",
  ].join(" ");
}

/** The native answer to Calendar "request" (DaebotCalendar.swift: { access: "granted" | "denied" | ... }). */
export function calendarGranted(r) { return !!r && (r.access === "granted" || r.access === "writeOnly"); }

// ---------------------------------------------------------------- the screen

const COPY = {
  welcome: { title: "Your MIND, working for you", sub: "Daebot reads your MIND and the apps you connect, gets work done while you are away, and checks with you before anything leaves your hands." },
  found: { title: "Here is what Daebot found", sub: "Daebot starts from your MIND, so it already knows your work." },
  interests: { title: "What are you into?", sub: `Tap ${MIN_PICKS} or more. Daebot uses these to help you from day one.` },
  more: { title: "Tell us a little more", sub: "So you get the right things, not everything." },
  memory: { title: "Where your memory lives", sub: "Your memories, to-dos and notes. You can change this any time in Account > LLM & database." },
  ai: { title: "Which AI runs Daebot", sub: "Use MIND's models on your plan, or bring your own provider and pay it directly." },
  data: { title: "How Daebot uses your data", sub: "Plain words, no surprises." },
  apps: { title: "Connect your apps", sub: "The more Daebot can see, the more it can take off your plate." },
  ready: { title: "You are set", sub: "Daebot will look through your MIND and your apps now and come back with three things it can do for you today." },
};

const DATA_ROWS = [
  ["Works from your MIND", "Daebot reads your memories, to-dos and connected apps with your own MIND key. Nothing is shared with other accounts."],
  ["Asks before it sends anything", "Drafting and research run on their own. Sending email, posting, paying or deleting waits for your OK."],
  ["Learns how you work", "Lessons and preferences are saved to your own MIND, where you can read, edit or delete them."],
  ["You stay in control", "Switch an app off, change your AI or your database, or pause routines from Settings at any time."],
];

const WELCOME_CHIPS = ["Drafted a reply, waiting for your OK", "Prepped your 2 PM", "Updated three to-dos", "Summarized your inbox"];

/**
 * createOnboarding({ h, json, storage, username, iosApp, connectApp, mountForm, calendar, onFinish, doc })
 *   h(tag, cls, text)          element builder (createElement + textContent)
 *   json(url, init)            fetch JSON from the gateway (throws on HTTP errors)
 *   connectApp(entry, ctl)     apps.mind.handlers.onConnect
 *   mountForm(kind, host)      connections.mount: "llm" | "db" paints that form into host
 *   calendar                   deviceCalendar() or null
 *   onFinish(prompt|null)      called once at the end; a prompt means "start the first chat with it"
 */
export function createOnboarding(o) {
  const { h, json, storage, username, connectApp, mountForm, calendar, onFinish } = o;
  const doc = o.doc || document;
  const fresh = o.setup && o.setup.needed === true; // a new account: the short version, saved to MIND
  const picks = { ids: [], custom: [], details: {} };
  let list = null; // interests.json
  let note = null, saving = false, savedPicks = false;
  const steps = () => (fresh ? NEW_STEPS.filter((s) => (s !== "interests" && s !== "more") || (!(o.setup.interests || []).length && (s === "interests" || (list && broadPicks(list.interests, picks).length)))) : STEPS);
  const saveSetup = (b) => json("/apps/setup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  let step = 0, root = null, body = null, dots = null, back = null, primary = null, skip = null;
  const data = { me: null, integrations: null, brief: null, bridges: null, byo: null, memory: "cloud", ai: "cloud" };
  const loads = {};
  const load = (k, url) => (loads[k] ||= json(url).then((v) => { data[k] = v; return v; }, () => null));

  function el(tag, cls, text) { return h(tag, cls, text); }
  function btn(cls, text, fn) { const b = el("button", cls, text); b.type = "button"; b.addEventListener("click", fn); return b; }

  function choice(name, value, title, detail, checked, onPick) {
    const lab = el("label", `ob-choice${checked ? " on" : ""}`);
    const r = el("input", "ob-radio"); r.type = "radio"; r.name = name; r.value = value; r.checked = checked;
    const txt = el("span", "ob-choice-txt"); txt.append(el("span", "ob-choice-title", title), el("span", "ob-choice-detail", detail));
    lab.append(r, txt);
    r.addEventListener("change", () => { if (r.checked) onPick(value); });
    return lab;
  }

  const countPicks = () => {
    if (!note) return;
    const n = picks.ids.length + picks.custom.length, here = steps()[step] === "interests";
    primary.disabled = saving || (here && !!list && n < MIN_PICKS);
    note.textContent = !here || !n ? "" : n < MIN_PICKS ? `Pick ${MIN_PICKS - n} more` : `${n} picked`;
  };

  const paint = {
    async interests(box) {
      if (!list) { try { list = await json("/interests.json"); } catch { box.append(el("p", "ob-cap", "This did not load. You can go on, and tell Daebot in the chat what you like.")); return; } }
      if (root && steps()[step] === "interests") { paintInterests({ h, box, data: list, picks, onChange: countPicks }); countPicks(); }
    },
    more(box) { paintMore({ h, box, data: list, picks }); },
    welcome(box) {
      const hero = el("img", "ob-hero"); hero.src = "/brand/daebot-head.webp"; hero.alt = ""; hero.setAttribute("aria-hidden", "true");
      box.append(hero);
      const stack = el("div", "ob-chips");
      WELCOME_CHIPS.forEach((t, i) => { const c = el("div", `ob-chip${i === 0 ? " wait" : " done"}`); c.append(el("span", "ob-chip-dot"), el("span", "ob-chip-txt", t)); stack.append(c); });
      box.append(stack);
      void load("me", "/auth/me"); void load("integrations", "/apps/integrations"); void load("brief", "/home/brief?bot=main");
    },
    async found(box) {
      const list = el("div", "ob-found");
      box.append(list);
      const fill = () => {
        list.replaceChildren();
        for (const r of foundRows({ me: data.me, apps: connectedApps(data.integrations), brief: data.brief })) {
          const row = el("div", `ob-found-row${r.ok ? " ok" : ""}`);
          const t = el("div", "ob-found-txt"); t.append(el("div", "ob-found-title", r.title), el("div", "ob-found-detail", r.detail));
          row.append(t, el("span", "ob-found-mark", r.ok ? "Found" : ""));
          list.append(row);
        }
      };
      fill();
      list.classList.add("loading");
      const subEl = box.parentElement && box.parentElement.querySelector ? box.parentElement.querySelector(".ob-sub") : null;
      await Promise.all([load("me", "/auth/me"), load("integrations", "/apps/integrations"), load("brief", "/home/brief?bot=main")]);
      if (list.isConnected !== false) { list.classList.remove("loading"); fill(); if (subEl) subEl.textContent = foundSub(foundRows({ me: data.me, apps: connectedApps(data.integrations), brief: data.brief })); }
    },
    async memory(box) {
      const b = await load("bridges", "/bridges");
      const st = memoryState(b);
      if (!loads.memoryPicked) data.memory = st.mode;
      const form = el("div", "ob-form"); form.hidden = data.memory !== "own";
      const pick = (v) => { data.memory = v; loads.memoryPicked = true; group.querySelectorAll?.(".ob-choice").forEach((c) => c.classList.toggle("on", c.querySelector("input").value === v)); form.hidden = v !== "own"; if (v === "own" && !form.childElementCount) mountForm("db", form); };
      const group = el("div", "ob-choices"); group.setAttribute("role", "radiogroup");
      group.append(
        choice("ob-memory", "cloud", "MIND Cloud", "Recommended. Backed up, and the same MIND on every device. Nothing to set up.", data.memory === "cloud", pick),
        choice("ob-memory", "own", "Your own database", st.mode === "own" ? st.line : "Keep your MIND data on your own Postgres server. MIND for Mac can also keep everything on your Mac.", data.memory === "own", pick),
      );
      box.append(group, form);
      if (data.memory === "own") mountForm("db", form);
    },
    async ai(box) {
      const s = await load("byo", "/byo-llm");
      const st = aiState(s);
      if (!loads.aiPicked) data.ai = st.mode;
      const form = el("div", "ob-form"); form.hidden = data.ai !== "own";
      const pick = (v) => { data.ai = v; loads.aiPicked = true; group.querySelectorAll?.(".ob-choice").forEach((c) => c.classList.toggle("on", c.querySelector("input").value === v)); form.hidden = v !== "own"; if (v === "own" && !form.childElementCount) mountForm("llm", form); };
      const group = el("div", "ob-choices"); group.setAttribute("role", "radiogroup");
      const ownDetail = st.mode === "own" ? `Running on your ${st.provider || "provider"} key${st.last4 ? ` (…${st.last4})` : ""}.` : "OpenRouter, OpenAI, Anthropic, Gemini, xAI, Groq, or any OpenAI-compatible server. Your provider bills you.";
      group.append(
        choice("ob-ai", "cloud", "MIND Cloud models", "Recommended. Top models picked for each job, billed to your MIND plan. Nothing to set up.", data.ai === "cloud", pick),
        choice("ob-ai", "own", "Your own key", ownDetail, data.ai === "own", pick),
      );
      box.append(group, form);
      if (data.ai === "own") mountForm("llm", form);
    },
    data(box) {
      const list = el("div", "ob-acc");
      for (const [t, d] of DATA_ROWS) { const r = el("div", "ob-acc-row"); r.append(el("p", "ob-acc-sum", t), el("p", "ob-acc-body", d)); list.append(r); }
      box.append(list);
    },
    async apps(box) {
      const i = await load("integrations", "/apps/integrations");
      const have = connectedApps(i);
      if (root && steps()[step] === "apps") primary.textContent = have.length ? "Next" : "Not now";
      const chips = el("div", "ob-have");
      if (have.length) { box.append(el("p", "ob-cap", "Already connected in MIND")); for (const n of have) chips.append(el("span", "ob-have-chip", `${n} ✓`)); box.append(chips); }
      const more = suggestApps(i, 3);
      if (more.length) box.append(el("p", "ob-cap", have.length ? "Connect more" : "Connect your first app"));
      for (const p of more) {
        const row = el("div", "ob-app");
        const t = el("div", "ob-app-txt"); t.append(el("div", "ob-app-name", p.name), el("div", "ob-app-blurb", /caldav/i.test(p.blurb || "") ? "See and update your iCloud calendar." : (p.blurb || "").slice(0, 90)));
        const say = el("div", "ob-app-say"); say.setAttribute("role", "status");
        const b = btn("ob-app-btn", "Connect", async () => {
          let failed = false;
          await connectApp({ id: p.provider, name: p.name, auth: p.auth, provider: p.provider }, { busy: (on) => { b.disabled = on; }, say: (txt) => { failed = true; say.textContent = txt; } });
          if (!failed) say.textContent = `Finish ${p.name} sign-in, then come back here. It shows as connected when you do.`;
        });
        t.append(say); row.append(t, b); box.append(row);
      }
      if (!have.length && !more.length) box.append(el("p", "ob-cap", "Apps could not be loaded right now. You can connect them later from Apps in the sidebar."));
    },
    ready(box) {
      if (fresh && list && picks.ids.length + picks.custom.length) {
        const g = el("div", "ob-mine");
        const mine = [...picks.custom.map((c) => ({ icon: "sparkles", label: c })), ...list.interests.filter((i) => picks.ids.includes(i.id))];
        for (const i of mine.slice(0, 9)) { const t = el("div", "ob-mine-one"), im = el("img", "ob-ico"); im.src = `/interest-icons/${i.icon}.svg`; im.alt = ""; t.append(im, el("span", "ob-tile-name", i.label)); g.append(t); }
        box.append(g);
      }
      if (!calendar) return;
      const row = el("div", "ob-app");
      const t = el("div", "ob-app-txt"); t.append(el("div", "ob-app-name", "Apple Calendar on this iPhone"), el("div", "ob-app-blurb", "Let Daebot read and add events on this phone. iOS asks you first."));
      const say = el("div", "ob-app-say"); say.setAttribute("role", "status"); t.append(say);
      const b = btn("ob-app-btn", "Allow", async () => {
        b.disabled = true;
        try { const r = await calendar.call("request", {}); say.textContent = calendarGranted(r) ? "Calendar is on." : "Calendar stays off. You can turn it on in iOS Settings."; }
        catch (e) { say.textContent = e && e.message ? e.message : "Calendar could not be turned on."; }
      });
      row.append(t, b); box.append(row);
    },
  };

  function render() {
    const name = steps()[step];
    root.dataset.step = name;
    const row = fresh && !(o.setup.interests || []).length ? NEW_STEPS : steps(), at = row.indexOf(name); // the extra question never changes the number of dots
    dots.replaceChildren(...row.map((_, i) => el("span", `ob-dot${i === at ? " on" : i < at ? " past" : ""}`)));
    back.classList.toggle("off", step === 0); // keeps its grid column (a [hidden] button would collapse it and squeeze the dots)
    back.disabled = step === 0;
    const c = name === "ready" && fresh ? { title: "You are set", sub: "Daebot starts with what you just picked and comes back with three things it can do for you today." } : COPY[name];
    const box = el("div", "ob-step");
    box.append(el("h1", "ob-title", c.title), el("p", "ob-sub", c.sub));
    const pane = el("div", "ob-pane"); box.append(pane);
    body.replaceChildren(box);
    body.scrollTop = 0;
    primary.textContent = name === "ready" ? "Start" : name === "welcome" ? "Get started" : name === "apps" && !connectedApps(data.integrations).length ? "Not now" : "Next";
    skip.classList.toggle("off", name === "ready"); skip.disabled = name === "ready"; // nothing is left to skip
    countPicks();
    void paint[name](pane);
  }

  function finish(withPrompt) {
    markOnboarded(storage, username);
    if (fresh && !savedPicks) void saveSetup({ action: "skip" }).catch(() => { /* asked again next time */ });
    if (root) root.remove();
    root = null;
    if (doc.removeEventListener) doc.removeEventListener("visibilitychange", onVisible);
    onFinish && onFinish(withPrompt ? firstPrompt({ now: new Date().toLocaleString("en-US", { weekday: "long", hour: "numeric", minute: "2-digit" }), apps: connectedApps(data.integrations), likes: list ? pickedLabels(list.interests, picks) : (fresh && o.setup.interests) || [] }) : null);
  }

  // Back from a connect tab or Safari: read the apps again so a new connection shows up with its check.
  const onVisible = () => { if (root && !doc.hidden && steps()[step] === "apps") { delete loads.integrations; render(); } };

  async function next() {
    if (saving) return;
    const now = steps()[step], last = now === "more" || (now === "interests" && !steps().includes("more"));
    if (fresh && last && list && picks.ids.length + picks.custom.length) { // saved as soon as the picks are done, so closing the app later loses nothing
      saving = true; primary.disabled = true; primary.textContent = "Saving";
      try { await saveSetup(setupBody(list.interests, picks)); savedPicks = true; }
      catch (e) { saving = false; primary.disabled = false; primary.textContent = "Try again"; note.textContent = "Your picks did not save. Check your connection."; return; }
      saving = false;
    }
    if (step >= steps().length - 1) return finish(true);
    step++; render();
  }

  return {
    open() {
      if (root) return;
      root = el("div", "ob"); root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", "Set up Daebot");
      const top = el("div", "ob-top");
      back = btn("ob-back", "‹", () => { if (step > 0) { step--; render(); } }); back.setAttribute("aria-label", "Back");
      dots = el("div", "ob-dots");
      skip = btn("ob-skip", "Skip", () => finish(false));
      top.append(back, dots, skip);
      body = el("div", "ob-body");
      const foot = el("div", "ob-foot");
      primary = btn("ob-primary", "Next", next);
      note = el("p", "ob-note"); note.setAttribute("role", "status");
      foot.append(note, primary);
      root.append(top, body, foot);
      doc.body.append(root);
      if (doc.addEventListener) doc.addEventListener("visibilitychange", onVisible);
      render();
    },
    step: () => steps()[step],
    go(i) { step = Math.max(0, Math.min(steps().length - 1, i)); if (root) render(); },
    isOpen: () => !!root,
  };
}
