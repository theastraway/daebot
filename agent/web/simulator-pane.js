// The Workspace Simulator tab: browse every simulator on your Mac, add the current Apple devices, start one, watch it live and
// drive it (Home, rotate, screenshot, appearance, open a URL, install an app, shut down, erase), or hand it to Daebot in a new chat.
// It belongs to your Mac, not to a chat: the device list and the running devices are the same whichever chat is open. What Daebot
// did with the simulator in the open chat is a small "Recent activity in this chat" list at the end.
// Local (the Mac app, `daebot serve`): simctl on this Mac (GET/POST /simulator, GET /simulator/stream?udid=).
// daebot.live: the same routes relay to your paired Mac; with none, the tab says the Simulator runs on your Mac and links the download.
// Built with createElement/createElementNS and textContent only (CSP).

export const PANE_LABEL = "Simulator";
export const FIXTURE_BANNER = "Fixture. This picture is not a live simulator.";
export const PLATFORMS = [
  { key: "iphone", label: "iPhone" }, { key: "ipad", label: "iPad" }, { key: "watch", label: "Apple Watch" },
  { key: "tv", label: "Apple TV" }, { key: "vision", label: "Vision Pro" }, { key: "other", label: "Other" },
];
export const START_CHAT_LABEL = "Start a session with Daebot on this device";

/** Devices grouped for the list: platform (in Apple's order), then OS runtime (newest first), then name. Only platforms that have devices. */
export function groupDevices(devices) {
  const list = Array.isArray(devices) ? devices : [];
  const ver = (os) => String(os || "").replace(/^[^\d]*/, "").split(".").map((n) => Number(n) || 0);
  const cmpVer = (a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (y[i] || 0) - (x[i] || 0); if (d) return d; } return 0; };
  const out = [];
  for (const p of PLATFORMS) {
    const mine = list.filter((d) => (PLATFORMS.some((q) => q.key === d.platform) ? d.platform : "other") === p.key);
    if (!mine.length) continue;
    const byOs = new Map();
    for (const d of mine) { const k = d.os || d.runtime || ""; if (!byOs.has(k)) byOs.set(k, []); byOs.get(k).push(d); }
    const runtimes = [...byOs.entries()].sort((a, b) => cmpVer(a[0], b[0])).map(([os, ds]) => ({ os, devices: ds.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), "en", { numeric: true })) }));
    out.push({ platform: p.key, label: p.label, count: mine.length, runtimes });
  }
  return out;
}

/** Search: every word has to appear in the name, the OS or the platform label. */
export function matchesFilter(d, q) {
  const words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const label = (PLATFORMS.find((p) => p.key === d.platform) || {}).label || "";
  const hay = `${d.name || d.typeName || ""} ${d.os || ""} ${label}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The running devices (Booted), in list order. */
export function runningDevices(cat) { return (cat && Array.isArray(cat.devices) ? cat.devices : []).filter((d) => d.state === "Booted"); }

/** The opening line of a chat bound to one device. The user adds what to do and sends it; the model is whatever the picker says. */
export function startChatText(d) {
  return `Use the iOS Simulator "${d.name}" (${d.os || "simulator"}, udid ${d.udid}). It is running on my Mac; use the simulator tool with this udid for everything in this chat.\n\n`;
}

/** A tool row from the open chat → one line for "Recent activity in this chat". */
export function activityLine(item) {
  const a = (item && item.args) || {};
  const verb = { boot: "Started", shutdown: "Shut down", screenshot: "Took a screenshot of", install: "Installed an app on", launch: "Opened an app on", terminate: "Closed an app on", openurl: "Opened a URL on", tap: "Tapped", type: "Typed on", swipe: "Swiped on", describe: "Read the screen of", record: a.op === "stop" ? "Stopped recording" : "Recorded", erase: "Erased", list: "Listed the simulators", home: "Pressed Home on", rotate: "Rotated", appearance: "Changed the appearance of" }[a.action] || (a.action ? String(a.action) : "Used the simulator");
  const who = a.action === "list" || (a.action === "record" && a.op === "stop") ? "" : (a.name || (a.udid ? String(a.udid).slice(0, 8) : "the simulator"));
  const status = item && item.status === "fail" ? " (failed)" : item && item.status === "run" ? " (running)" : "";
  return `${verb}${who ? ` ${who}` : ""}${status}`;
}

const SVG = "http://www.w3.org/2000/svg";
const PATHS = {
  iphone: ["M8 2.5h8a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2z", "M11 18.5h2"],
  ipad: ["M6 2.5h12a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2z", "M11 18.5h2"],
  watch: ["M8.5 6.5h7a2.5 2.5 0 0 1 2.5 2.5v6a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 6 15V9a2.5 2.5 0 0 1 2.5-2.5z", "M9 6.5l.6-4h4.8l.6 4", "M9 17.5l.6 4h4.8l.6-4"],
  tv: ["M4.5 4.5h15a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 15V6a1.5 1.5 0 0 1 1.5-1.5z", "M8 20h8"],
  vision: ["M7 8h10a4.5 4.5 0 0 1 0 9h-2.2a2 2 0 0 1-1.6-.8L12 14.6l-1.2 1.6a2 2 0 0 1-1.6.8H7a4.5 4.5 0 0 1 0-9z"],
  other: ["M8 2.5h8a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2z"],
  home: ["M4 11.5 12 4.5l8 7", "M6.5 9.5V19.5h11V9.5"],
  rotate: ["M19.5 12a7.5 7.5 0 1 1-2.2-5.3", "M19.5 4v4.5H15"],
  camera: ["M4 8.5h3l1.8-2.5h6.4L17 8.5h3v10H4z", "M12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],
  power: ["M12 3.5v8", "M7 6.6a7.5 7.5 0 1 0 10 0"],
  app: ["M7 3.5h10a3.5 3.5 0 0 1 3.5 3.5v10a3.5 3.5 0 0 1-3.5 3.5H7A3.5 3.5 0 0 1 3.5 17V7A3.5 3.5 0 0 1 7 3.5z", "M12 8v8", "M8 12h8"],
  window: ["M4 5.5h16v13H4z", "M4 9h16"],
};

function icon(name) {
  const s = document.createElementNS(SVG, "svg");
  s.setAttribute("class", "ic sim-ic");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  if (PATHS[name]) {
    for (const d of PATHS[name]) {
      const p = document.createElementNS(SVG, "path");
      p.setAttribute("d", d); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor");
      p.setAttribute("stroke-width", "1.6"); p.setAttribute("stroke-linecap", "round"); p.setAttribute("stroke-linejoin", "round");
      s.append(p);
    }
  } else {
    const u = document.createElementNS(SVG, "use");
    u.setAttribute("href", `#i-${name}`);
    s.append(u);
  }
  return s;
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = String(text);
  return n;
}

function iconBtn(name, label, onClick) {
  const b = el("button", "icon-btn sim-ib");
  b.type = "button";
  b.setAttribute("aria-label", label);
  b.title = label;
  b.append(icon(name));
  b.addEventListener("click", onClick);
  return b;
}

function textBtn(label, onClick, cls = "sim-act") {
  const b = el("button", cls, label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

function parseSseBlock(block) {
  let event = "message";
  const data = [];
  for (const line of block.split("\n")) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) { let v = line.slice(5); if (v.startsWith(" ")) v = v.slice(1); data.push(v); }
  }
  if (!data.length) return null;
  try { return { event, data: JSON.parse(data.join("\n")) }; } catch { return null; }
}

/**
 * @param {{ json: Function, authHeaders: () => Record<string, string>, chip: HTMLElement, pane: HTMLElement, body: HTMLElement,
 *   closeBtn?: HTMLElement, onOpen?: (open: boolean) => void, chatActivity?: () => any[], onStartChat?: (device: any) => void,
 *   confirm?: (text: string) => boolean }} opts
 */
export function initSimulatorPane(opts) {
  const nop = { noteTool() {}, sync() {}, close() {} };
  if (!opts || !opts.chip || !opts.pane || !opts.body) return nop;
  const { chip, pane, body } = opts;
  let cat = null;
  let loadErr = "";
  let viewing = "";
  let filter = "";
  let platformTab = "";
  let msg = { text: "", warn: false };
  let busy = "";
  let streamCtl = null;
  let streamUdid = "";
  let lastFrame = "";
  let poll = 0;
  let gen = 0;
  let inputMode = ""; // "url" | "app"

  // The tab is there for everyone: it is how a person browses and starts simulators, not a trace of one chat.
  chip.hidden = false;

  const hosted = () => !!(cat && cat.hosted);
  const byUdid = (u) => (cat && cat.devices ? cat.devices.find((d) => d.udid === u) : undefined);

  function stopStream() { if (streamCtl) { streamCtl.abort(); streamCtl = null; } streamUdid = ""; }
  function setOpen(open) {
    const was = !pane.hidden;
    pane.hidden = !open;
    chip.setAttribute("aria-expanded", String(open));
    if (!open) { stopStream(); clearInterval(poll); poll = 0; }
    else { void load(); clearInterval(poll); poll = setInterval(() => { if (!document.hidden) void load(true); }, hosted() ? 10_000 : 5000); }
    if (open !== was && opts.onOpen) opts.onOpen(open);
  }
  let sayTimer = 0;
  function say(text, warn = false) {
    msg = { text: text || "", warn };
    paintMsg();
    // A done-message fades after a while; a problem stays until the next action.
    clearTimeout(sayTimer);
    if (text && !warn && !busy) sayTimer = setTimeout(() => { msg = { text: "", warn: false }; paintMsg(); }, 6000);
  }

  async function load(quiet) {
    const ticket = ++gen;
    try {
      const next = await opts.json("/simulator");
      if (ticket !== gen) return;
      cat = next; loadErr = "";
    } catch (e) {
      if (ticket !== gen) return;
      if (!quiet || !cat) { loadErr = /not found|404/i.test(String(e && e.message)) ? "This version of Daebot cannot browse simulators yet. Update Daebot to use this tab." : (e && e.message) || "Could not read the simulators."; }
    }
    settle();
    // A background refresh never wipes what the person is typing (a URL, an app path); the next one paints.
    const typing = document.activeElement && body.contains(document.activeElement) && document.activeElement.tagName === "INPUT" && !document.activeElement.classList.contains("sim-search-in");
    if (quiet && typing) return;
    paint();
  }

  /** Which device the live view shows: the chosen one while it runs, else the first running device. */
  function settle() {
    const run = runningDevices(cat);
    chip.dataset.live = run.length ? "1" : "";
    if (viewing && !run.some((d) => d.udid === viewing)) viewing = "";
    if (!viewing && run.length) viewing = run[0].udid;
    if (viewing && !pane.hidden) { if (streamUdid !== viewing) void follow(viewing); }
    else stopStream();
  }

  async function follow(udid) {
    stopStream();
    if (!udid || pane.hidden) return;
    const ctl = streamCtl = new AbortController();
    streamUdid = udid;
    let res;
    try { res = await fetch(`/simulator/stream?udid=${encodeURIComponent(udid)}`, { headers: opts.authHeaders(), credentials: "same-origin", signal: ctl.signal }); }
    catch { return; }
    if (!res.ok || !res.body) { if (streamCtl === ctl) streamUdid = ""; return; }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || ctl.signal.aborted) break;
        buf += dec.decode(value, { stream: true });
        let cut;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const ev = parseSseBlock(buf.slice(0, cut));
          buf = buf.slice(cut + 2);
          if (!ev || ev.data.udid !== udid) continue;
          if (ev.event === "frame") showFrame(ev.data.image);
          if (ev.event === "state" && ev.data.error) say(ev.data.error, true);
        }
      }
    } catch { /* aborted */ }
    if (streamCtl === ctl) { streamCtl = null; streamUdid = ""; }
  }

  function showFrame(b64) {
    if (!b64) return;
    lastFrame = b64;
    const img = body.querySelector(".sim-screen img");
    if (!img) return;
    img.src = `data:image/jpeg;base64,${b64}`;
    img.hidden = false;
    const wait = body.querySelector(".sim-screen .sim-wait");
    if (wait) wait.remove();
  }

  async function act(action, extra = {}, label = "") {
    if (busy) return;
    busy = `${action}:${extra.udid || extra.type || ""}`;
    say(label || "Working…");
    paint();
    try {
      const r = await opts.json("/simulator", { method: "POST", body: JSON.stringify({ action, ...extra }) });
      if (r && r.catalog) cat = r.catalog;
      if (action === "screenshot" && r && r.image) saveImage(r.image, extra.udid);
      if (action === "boot" && extra.udid) viewing = extra.udid;
      say(r && r.message ? r.message : "Done.");
    } catch (e) {
      say((e && e.message) || "That did not work.", true);
    } finally {
      busy = "";
      if (msg.text && !msg.warn) say(msg.text);
      settle();
      paint();
    }
  }

  function saveImage(dataUrl, udid) {
    const d = byUdid(udid);
    const a = document.createElement("a");
    a.href = dataUrl.startsWith("data:") ? dataUrl : `data:image/jpeg;base64,${dataUrl}`;
    a.download = `${(d ? d.name : "Simulator").replace(/[^\w .()-]+/g, "")} ${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}.jpg`;
    document.body.append(a); a.click(); a.remove();
  }

  // ---------------------------------------------------------------- painting

  let msgEl = null;
  function paintMsg() {
    if (!msgEl) return;
    msgEl.textContent = msg.text;
    msgEl.hidden = !msg.text;
    msgEl.classList.toggle("warn", !!msg.warn);
  }

  function deviceRow(d) {
    const row = el("div", "sim-row");
    row.dataset.udid = d.udid || "";
    const plat = d.platform || "other";
    const ic = el("span", "sim-row-ic"); ic.append(icon(plat)); row.append(ic);
    const txt = el("div", "sim-row-txt");
    txt.append(el("span", "sim-row-t", d.name || d.typeName || ""));
    const state = !d.udid ? "Not added" : d.state === "Booted" ? "Running" : d.state === "Shutdown" ? "Off" : d.state;
    const sub = el("span", "sim-row-s", `${d.os || ""}${d.os ? " · " : ""}${state}`);
    txt.append(sub);
    row.append(txt);
    if (d.state === "Booted") row.classList.add("on");
    if (d.available === false) { row.classList.add("off"); row.append(el("span", "sim-row-note", "Runtime missing")); return row; }
    const key = `${d.udid ? "boot" : "create"}:${d.udid || d.typeId || ""}`;
    if (!d.udid) {
      if (hosted() && cat.source === "list") return row;
      const b = textBtn(busy === key ? "Adding…" : "Add", () => { void act("create", { type: d.typeId, runtime: d.runtime }, `Adding ${d.typeName}…`); });
      b.disabled = !!busy;
      b.setAttribute("aria-label", `Add ${d.typeName} (${d.os})`);
      row.append(b);
      return row;
    }
    if (d.state === "Booted") {
      const b = textBtn(viewing === d.udid ? "Viewing" : "View", () => { viewing = d.udid; settle(); paint(); body.querySelector(".sim-live")?.scrollIntoView({ block: "nearest" }); });
      b.disabled = viewing === d.udid;
      b.setAttribute("aria-label", `View ${d.name}`);
      row.append(b);
    } else {
      const b = textBtn(busy === key ? "Starting…" : "Start", () => { void act("boot", { udid: d.udid }, `Starting ${d.name}…`); });
      b.disabled = !!busy;
      b.setAttribute("aria-label", `Start ${d.name} (${d.os})`);
      row.append(b);
    }
    return row;
  }

  function section(title, extra) {
    const s = el("section", "sim-sec");
    const h = el("h3", "sim-sec-h", title);
    if (extra) h.append(extra);
    s.append(h);
    return s;
  }

  function livePanel(d) {
    const box = el("section", "sim-live");
    const head = el("div", "sim-live-head");
    const t = el("div", "sim-live-t");
    t.append(el("span", "sim-live-name", d.name), el("span", "sim-live-os", d.os || ""));
    const live = el("span", "sim-live-dot", "Live");
    head.append(t, live);
    box.append(head);
    if (cat && cat.fixture) box.append(el("p", "sim-banner", FIXTURE_BANNER));
    const screen = el("div", `sim-screen sim-${d.platform || "iphone"}`);
    const img = document.createElement("img");
    img.alt = `${d.name} screen`;
    img.hidden = !lastFrame || streamUdid !== d.udid;
    if (lastFrame && streamUdid === d.udid) img.src = `data:image/jpeg;base64,${lastFrame}`;
    screen.append(img);
    if (img.hidden) screen.append(el("p", "sim-wait", hosted() ? "Asking your Mac for the screen…" : "Connecting to the screen…"));
    box.append(screen);

    const bar = el("div", "sim-ctl");
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", `${d.name} controls`);
    const u = d.udid;
    bar.append(
      iconBtn("home", "Home", () => { void act("home", { udid: u }, "Pressing Home…"); }),
      iconBtn("rotate", "Rotate", () => { void act("rotate", { udid: u }, "Rotating…"); }),
      iconBtn("camera", "Save a screenshot", () => { if (lastFrame && streamUdid === u) { saveImage(lastFrame, u); say("Screenshot saved to your downloads."); } else void act("screenshot", { udid: u }, "Taking a screenshot…"); }),
      iconBtn("moon", "Switch light or dark appearance", () => { void act("appearance", { udid: u }, "Switching the appearance…"); }),
      iconBtn("link", "Open a URL", () => { inputMode = inputMode === "url" ? "" : "url"; paint(); body.querySelector(".sim-input input")?.focus(); }),
      iconBtn("app", "Install an app (.app)", () => { inputMode = inputMode === "app" ? "" : "app"; paint(); body.querySelector(".sim-input input")?.focus(); }),
    );
    if (!hosted()) bar.append(iconBtn("window", "Show in the Simulator app", () => { void act("open_app", { udid: u }, "Opening the Simulator app…"); }));
    const sep = el("span", "sim-ctl-sep"); bar.append(sep);
    bar.append(iconBtn("power", "Shut down", () => { void act("shutdown", { udid: u }, `Shutting down ${d.name}…`); }));
    if (!hosted()) {
      bar.append(iconBtn("trash", "Erase all content and settings", () => {
        const ask = opts.confirm || ((s) => window.confirm(s));
        if (ask(`Erase ${d.name}? Its apps, data and settings are deleted. This cannot be undone.`)) void act("erase", { udid: u }, `Erasing ${d.name}…`);
      }));
    }
    box.append(bar);

    if (inputMode) {
      const form = el("form", "sim-input");
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "sim-field";
      inp.placeholder = inputMode === "url" ? "https://example.com or myapp://path" : "~/path/to/MyApp.app (a .app built for the simulator)";
      inp.setAttribute("aria-label", inputMode === "url" ? "URL to open" : "Path of the .app to install");
      inp.autocomplete = "off"; inp.spellcheck = false;
      const go = textBtn(inputMode === "url" ? "Open" : "Install", () => {});
      go.type = "submit";
      form.append(inp, go);
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const v = inp.value.trim();
        if (!v) return;
        const mode = inputMode; inputMode = "";
        if (mode === "url") void act("openurl", { udid: u, url: v }, "Opening the URL…");
        else void act("install", { udid: u, app: v }, "Installing the app…");
      });
      box.append(form);
    }

    if (opts.onStartChat) {
      const cta = textBtn("", () => opts.onStartChat(d), "sim-cta");
      cta.append(icon("send"), el("span", "", START_CHAT_LABEL));
      box.append(cta);
    }
    return box;
  }

  function noMacPanel() {
    const box = el("section", "sim-empty");
    const ic = el("span", "sim-empty-ic"); ic.append(icon("iphone"));
    box.append(ic, el("h3", "sim-empty-h", "The Simulator runs on your Mac"));
    box.append(el("p", "sim-empty-p", cat.note || ""));
    const a = el("a", "sim-link", "Download Daebot for Mac");
    a.href = cat.download || "/download";
    a.target = "_blank"; a.rel = "noopener";
    box.append(a);
    box.append(el("p", "sim-empty-sub", "Already have it? Open Daebot on your Mac and sign in with this MIND account, then come back here."));
    return box;
  }

  function paint() {
    const keepFocus = document.activeElement && body.contains(document.activeElement) && document.activeElement.classList.contains("sim-search-in");
    const scroll = body.scrollTop;
    body.replaceChildren();
    queueMicrotask(() => { body.scrollTop = scroll; });

    // search + refresh
    const top = el("div", "sim-top");
    const sw = el("label", "sim-search");
    sw.append(icon("search"));
    const q = document.createElement("input");
    q.type = "search"; q.className = "sim-search-in"; q.placeholder = "Search simulators"; q.value = filter;
    q.setAttribute("aria-label", "Search simulators");
    q.addEventListener("input", () => { filter = q.value; paintLists(); });
    sw.append(q);
    top.append(sw, iconBtn("refresh", "Refresh the list", () => { say(""); void load(); }));
    body.append(top);

    msgEl = el("p", "sim-msg");
    body.append(msgEl);
    paintMsg();

    if (!cat) {
      body.append(el("p", "sim-quiet", loadErr || "Reading the simulators on your Mac…"));
      return;
    }
    if (!cat.available) {
      top.hidden = !!cat.noMac;
      if (cat.noMac) body.append(noMacPanel());
      else {
        const box = el("section", "sim-empty");
        box.append(el("p", "sim-empty-p", cat.note || "The Simulator is not available."));
        if (cat.hint) box.append(el("p", "sim-empty-sub", cat.hint));
        body.append(box);
      }
      paintActivity();
      return;
    }
    if (cat.where && hosted()) body.append(el("p", "sim-where", `On ${cat.where}`));

    const d = viewing ? byUdid(viewing) : undefined;
    if (d) body.append(livePanel(d));

    const lists = el("div", "sim-lists");
    body.append(lists);
    paintLists(lists);
    paintActivity();
    if (keepFocus) { const n = body.querySelector(".sim-search-in"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }
  }

  function paintLists(target) {
    const lists = target || body.querySelector(".sim-lists");
    if (!lists || !cat || !cat.available) return;
    lists.replaceChildren();
    const devs = (cat.devices || []).filter((x) => matchesFilter(x, filter));

    const run = runningDevices(cat).filter((x) => matchesFilter(x, filter));
    if (run.length) {
      const s = section("Running");
      for (const x of run) s.append(deviceRow(x));
      lists.append(s);
    }

    const lineup = (cat.lineup || []).map((l) => {
      const dev = l.udid ? byUdid(l.udid) : undefined;
      return dev ? { ...dev, typeId: l.typeId, runtime: l.runtime } : { typeName: l.typeName, name: l.typeName, os: l.os, platform: l.platform, typeId: l.typeId, runtime: l.runtime };
    }).filter((x) => matchesFilter(x, filter));
    if (lineup.length) {
      const s = section("Current Apple devices");
      for (const x of lineup) s.append(deviceRow(x));
      lists.append(s);
    }

    const groups = groupDevices(devs);
    const s = section("All simulators");
    if (!groups.length) s.append(el("p", "sim-quiet", filter ? "No simulator matches." : "No simulators yet. Add one of the Apple devices above."));
    else {
      if (!groups.some((g) => g.platform === platformTab)) platformTab = groups[0].platform;
      if (groups.length > 1) {
        const tabs = el("div", "sim-tabs");
        tabs.setAttribute("role", "tablist");
        tabs.setAttribute("aria-label", "Platforms");
        for (const g of groups) {
          const b = el("button", "ws-tab sim-tab", g.label);
          b.type = "button"; b.setAttribute("role", "tab");
          b.setAttribute("aria-selected", String(g.platform === platformTab));
          b.append(el("span", "sim-tab-n", g.count));
          b.addEventListener("click", () => { platformTab = g.platform; paintLists(); });
          tabs.append(b);
        }
        s.append(tabs);
      }
      const g = groups.find((x) => x.platform === platformTab) || groups[0];
      for (const rt of g.runtimes) {
        s.append(el("h4", "sim-os", rt.os || "Other"));
        for (const x of rt.devices) s.append(deviceRow(x));
      }
    }
    lists.append(s);

    if (Array.isArray(cat.runtimes) && cat.runtimes.length && !filter) {
      const r = section("Installed runtimes");
      const ul = el("ul", "sim-rts");
      for (const rt of cat.runtimes) ul.append(el("li", rt.available ? "" : "off", `${rt.name}${rt.build ? ` (${rt.build})` : ""}${rt.available ? "" : " · unavailable"}`));
      r.append(ul);
      if (!cat.iosRuntime && cat.hint) r.append(el("p", "sim-empty-sub", cat.hint));
      lists.append(r);
    } else if (!cat.iosRuntime && cat.hint) {
      lists.append(el("p", "sim-empty-sub", cat.hint));
    }
  }

  function paintActivity() {
    const items = opts.chatActivity ? (opts.chatActivity() || []) : [];
    let s = body.querySelector(".sim-activity");
    if (s) s.remove();
    if (!items.length) return;
    s = section("Recent activity in this chat");
    s.classList.add("sim-activity");
    const ul = el("ul", "sim-act-list");
    for (const it of items.slice(-5).reverse()) ul.append(el("li", "", activityLine(it)));
    s.append(ul);
    body.append(s);
  }

  chip.addEventListener("click", () => setOpen(pane.hidden));
  opts.closeBtn?.addEventListener("click", () => setOpen(false));
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !pane.hidden) void load(true); });

  return {
    /** Daebot used the simulator in the open chat: refresh the devices and the activity list. */
    noteTool() { if (!pane.hidden) void load(true); else void loadQuiet(); },
    /** The open chat changed: only the activity list depends on it. */
    sync() { if (!pane.hidden) paintActivity(); },
    close() { setOpen(false); },
  };

  // Closed tab: one read so the tab's live mark knows whether something runs.
  async function loadQuiet() {
    try { cat = await opts.json("/simulator"); chip.dataset.live = runningDevices(cat).length ? "1" : ""; } catch { /* the tab reads it when opened */ }
  }
}
