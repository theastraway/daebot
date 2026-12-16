// Live check of astra-hands on the Test Pad fixture. Run on a Mac whose terminal already has Accessibility and Screen Recording:
//   node desktop/test/hands/helper-live.mjs [folder for the fixture binary and pictures]
// Background mode only: it never moves the pointer and never brings an app forward. Prints one line per check.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HelperProcess, helperPath } from "../../../src/hands/helper.ts";

const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function startPad(dir) {
  const bin = join(dir, "TestPad"), state = join(dir, "pad.json");
  const b = spawnSync("xcrun", ["swiftc", "-O", "-swift-version", "5", "-o", bin, join(here, "TestPad.swift")], { encoding: "utf8" });
  if (b.status !== 0) throw new Error(b.stderr);
  rmSync(state, { force: true }); // a file left by the last run would look like a ready app
  const child = spawn(bin, [state], { stdio: "ignore" });
  for (let i = 0; i < 50 && !existsSync(state); i++) await sleep(100);
  await sleep(300);
  return { pid: child.pid, read: async () => { await sleep(180); return JSON.parse(readFileSync(state, "utf8")); }, close: () => child.kill() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? mkdtempSync(join(tmpdir(), "hands-live-"));
  const pad = await startPad(dir);
  const { helper, perms } = await HelperProcess.start(helperPath(), "Hands test");
  const events = []; helper.on("event", (e) => events.push(e));
  let bad = 0;
  const check = (name, ok, more = "") => { if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${more ? `  ${more}` : ""}`); };
  const code = async (p) => { try { await p; return "ok"; } catch (e) { return e.code; } };
  try {
    console.log("permissions", JSON.stringify(perms));
    check("no run, no input", (await code(helper.call("act", { kind: "scroll", dir: "down" }))) === "no_run");
    let t = performance.now();
    let s = await helper.call("snapshot", { pid: pad.pid });
    console.log(`snapshot ${s.elements.length} controls in ${Math.round(performance.now() - t)} ms`);
    const el = (label, role) => { const e = s.elements.find((x) => x.label === label && (!role || x.role === role)); if (!e) throw new Error(`no control ${label}: ${JSON.stringify(s.elements.map((x) => [x.role, x.label]))}`); return e; };
    check("password value is never in the list", !JSON.stringify(s).includes("correct horse") && el("Password").secure === true);

    for (let i = 0; i < 120 && (await code(helper.call("run.begin", { run: "show", mode: "show", pid: pad.pid }))) === "busy"; i++) await sleep(500); // another test may hold the lock
    const shown = await helper.call("act", { run: "show", kind: "click", ref: el("Add").ref, text: "Click Add" });
    check("show only never acts", shown.shown === true);
    await helper.call("run.end", { run: "show" });

    await helper.call("run.begin", { run: "r1", mode: "background", pid: pad.pid });
    const act = async (f) => { const a = performance.now(); const r = await helper.call("act", { run: "r1", ...f }); return { ...r, ms: Math.round(performance.now() - a) }; };
    let r = await act({ kind: "type", ref: el("New item").ref, text: "Milk" });
    check("type in a field", (await pad.read()).item === "Milk", JSON.stringify(r));
    r = await act({ kind: "click", ref: el("Add").ref });
    check("click a button", (await pad.read()).items.at(-1) === "Milk", JSON.stringify(r));
    r = await act({ kind: "click", ref: el("Urgent").ref });
    check("tick a checkbox", (await pad.read()).urgent === true, JSON.stringify(r));
    r = await act({ kind: "type", ref: el("Message").ref, text: "Hello there\nSecond line" });
    check("type two lines in a text area without pressing Return", (await pad.read()).message === "Hello there\nSecond line", JSON.stringify(r));
    r = await act({ kind: "type", ref: el("Message").ref, text: "Replaced", replace: true });
    check("replace text", (await pad.read()).message === "Replaced", JSON.stringify(r));
    r = await act({ kind: "scroll", dir: "down", amount: 1, ref: s.elements.find((x) => /Line 1 of/.test(String(x.value)) || /Line 1 of/.test(x.label))?.ref });
    const down = (await pad.read()).scroll;
    check("scroll down", down > 0.01, `${down} ${JSON.stringify(r)}`);
    r = await act({ kind: "scroll", dir: "bottom" });
    check("scroll to the bottom", (await pad.read()).scroll > 0.98, JSON.stringify(r));
    s = await helper.call("snapshot", { pid: pad.pid });
    r = await act({ kind: "click", ref: el("Bread").ref });
    check("select a row", (await pad.read()).selected === 1, JSON.stringify(r));
    check("Send needs a yes", (await code(act({ kind: "click", ref: el("Send").ref }))) === "needs_confirm" && (await pad.read()).sent === 0);
    check("Delete needs a yes", (await code(act({ kind: "click", ref: el("Delete item").ref }))) === "needs_confirm" && (await pad.read()).deleted === 0);
    check("a button with no name needs a yes", (await code(act({ kind: "click", ref: s.elements.find((x) => x.role === "Button" && !x.label).ref }))) === "needs_confirm");
    check("Return in a message box needs a yes", (await code((async () => { await act({ kind: "click", ref: el("Message").ref }); await act({ kind: "press", keys: "return" }); })())) === "needs_confirm");
    check("typing in a password field is refused", (await code(act({ kind: "type", ref: el("Password").ref, text: "x", confirmed: true }))) === "secure_field" && !(await pad.read()).passwordChanged);
    check("terminals are refused", (await code(act({ kind: "open", app: "Terminal" }))) === "terminal");
    await act({ kind: "click", ref: el("Send").ref, confirmed: true });
    check("Send after a yes", (await pad.read()).sent === 1);
    await act({ kind: "press", keys: "cmd+n" }).then((x) => { r = x; });
    const color = (await helper.call("snapshot", { pid: pad.pid })).elements.find((x) => x.role === "PopUpButton");
    for (const want of ["Blue", "Green", "Red"]) {
      await act({ kind: "click", ref: color.ref, cover: true }); // a pop-up opens over the app in front, so it must be allowed
      const list = (await helper.call("snapshot", { pid: pad.pid })).elements;
      const choice = list.find((x) => x.role === "MenuItem" && x.label === want);
      if (choice) await act({ kind: "click", ref: choice.ref });
      check(`pop-up menu: choose ${want}`, (await pad.read()).color === want, `${list.length} controls`);
    }
    check("shortcut through the menu", (await pad.read()).items.length === 0, JSON.stringify(r));
    await act({ kind: "type", ref: el("New item").ref, text: "again" });
    const b = el("Add");
    r = await act({ kind: "right_click", x: b.x, y: b.y });
    check("event click does not raise an error", r.done === true, JSON.stringify(r));

    t = performance.now();
    const g = await helper.call("grab", { pid: pad.pid });
    writeFileSync(join(dir, "pad.jpg"), Buffer.from(g.jpeg, "base64"));
    check("picture of the window, password covered", g.masked === 1, `${g.width}x${g.height} in ${Math.round(performance.now() - t)} ms, ${join(dir, "pad.jpg")}`);

    const second = (await HelperProcess.start(helperPath(), "Hands test 2")).helper;
    check("a second app is told busy", (await code(second.call("run.begin", { run: "x", mode: "background", pid: pad.pid }))) === "busy");
    await helper.call("stop");
    check("after stop nothing runs", (await code(act({ kind: "click", ref: el("Add").ref }))) === "stopped" && events.some((e) => e.ev === "stopped"));
    check("the lock is free after stop", (await code(second.call("run.begin", { run: "x", mode: "background", pid: pad.pid }))) === "ok");
    second.close();
    console.log("NOT CHECKED  Esc twice: key presses sent to one app do not reach the system-wide watcher. It needs a person at the keyboard.");
    check("the fixture never came to the front", (await pad.read()).active === false);
  } finally { helper.close(); pad.close(); }
  console.log(bad ? `${bad} failed` : "all passed");
  process.exit(bad ? 1 : 0);
}
