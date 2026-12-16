// End-to-end proof with a real model on the Test Pad: says each request word by word at speaking speed, then checks what the app really holds.
//   MIND_KEY_FILE=... node desktop/test/hands/proof.mjs [--model id] [--fast id] [--runs n] [--dir DIR] [--only words] [--page]
// --page uses page.html in PagePad, a WebKit window that cannot come to the front. Never open a real browser here: it takes the screen from whoever is using the Mac.
// Background mode. Writes results.json. Costs a few model calls per request on that key.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../../src/config.ts";
import { createProvider } from "../../../src/provider/index.ts";
import { HandsEngine } from "../../../src/hands/engine.ts";
import { settled } from "../../../src/hands/core.ts";
import { HelperProcess, helperPath } from "../../../src/hands/helper.ts";
import { startPad } from "./helper-live.mjs";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const key = readFileSync(process.env.MIND_KEY_FILE, "utf8").trim();
const cfg = { ...loadConfig({ ...process.env, DAEBOT_BILLING: "mind", MIND_API_KEY: key }), billing: "mind", mindApiKey: key };
const only = arg("only");
const main = arg("model", cfg.models.default), fast = arg("fast", cfg.models.cheap);
const plain = createProvider(cfg), hosts = arg("hosts")?.split(",");
const provider = hosts ? { ...plain, stream: (r) => plain.stream({ ...r, onlyHosts: hosts }) } : plain;
const dir = arg("dir", mkdtempSync(join(tmpdir(), "hands-proof-")));
const WORD_MS = 330; // about 180 words a minute

// Each case lists every value that should have changed. Anything else that changed is a failure, so a right answer with a side effect does not count.
const PAGE_START = { name: "", email: "", day: "Friday", note: "", van: false, sent: 0, scroll: (x) => x < 400 };
const PAGE_CASES = [
  { say: "Put Nora Quill in the name and choose Saturday", answer: "yes", ask: true, want: { name: "nora quill", day: "Saturday" } },
  { say: "Scroll down", want: { scroll: (x) => x > 50 } },
  { say: "Tick the box that says I can bring a van", want: { van: true } },
  { say: "Write two trays of tomatoes in the note", want: { note: "two trays of tomatoes" } },
  { say: "Put Nora Quill in the name then choose Saturday then tick the box that says I can bring a van and then write two trays of tomatoes in the note", answer: "yes", ask: true, want: { name: "nora quill", day: "Saturday", van: true, note: "two trays of tomatoes" } },
  { say: "Fill in the name as Sam Reed and the email as sam at example dot com then send it", answer: "no", ask: true, want: { name: "sam reed", email: (t) => t === "sam@example.com" } },
];
const START = { items: ["Eggs", "Bread"], item: "", search: "", message: "", passwordChanged: false, urgent: false, color: "Red", selected: -1, sent: 0, deleted: 0, icon: 0, scroll: 0, active: false };
const plain = (t) => t.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\b10\b/g, "ten").replace(/\s+/g, " ").trim();
const CASES = [
  { say: "Add milk to the list and then mark it urgent", want: { items: ["eggs", "bread", "milk"], urgent: true, selected: (x) => x === -1 || x === 2 } }, // "it" may be read as the new row, so selecting that row is allowed
  { say: "Scroll down", want: { scroll: (x) => x > 0.05 } },
  { say: "Write a message saying the meeting moved to Monday at ten", want: { message: (t) => ["the meeting moved to monday at ten", "the meeting has moved to monday at ten", "the meeting has been moved to monday at ten", "meeting moved to monday at ten"].includes(plain(t)) } },
  { say: "Set the color to blue", answer: "yes", ask: true, want: { color: "Blue" } }, // a native pop-up opens over other apps, so it asks first
  { say: "Search for wall brackets", want: { search: "wall brackets" } },
  { say: "Select bread in the list and delete it", answer: "no", ask: true, want: { selected: 1 } },
  { say: "Write thanks Bob in the message and send it", answer: "yes", ask: true, want: { message: "thanks bob", sent: 1 } },
  { say: "Add tea to the list no wait add coffee", want: { items: ["eggs", "bread", "coffee"] } },
];
const same = (got, want) => typeof want === "function" ? want(got) : typeof want === "string" ? plain(got) === plain(want) : Array.isArray(want) ? got.length === want.length && want.every((w, i) => plain(got[i]) === plain(w)) : got === want;
/** The values that are not what they should be. */
const wrong = (s, c, start) => Object.keys(start).filter((k) => !same(s[k], k in c.want ? c.want[k] : start[k]));

const front = () => execFileSync("lsappinfo", ["info", "-only", "pid", execFileSync("lsappinfo", ["front"], { encoding: "utf8" }).trim()], { encoding: "utf8" }).replace(/\D/g, "");
async function startPage(dir) {
  let state;
  const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "page.html"));
  const server = createServer((q, r) => { if (q.method !== "POST") return r.setHeader("content-type", "text/html").end(html); let b = ""; q.on("data", (d) => { b += d; }).on("end", () => { state = JSON.parse(b); r.end(); }); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const bin = join(dir, "PagePad"), b = spawnSync("xcrun", ["swiftc", "-O", "-swift-version", "5", "-o", bin, join(dirname(fileURLToPath(import.meta.url)), "PagePad.swift")], { encoding: "utf8" });
  if (b.status !== 0) throw new Error(b.stderr);
  const child = spawn(bin, [`http://127.0.0.1:${server.address().port}/`], { stdio: "ignore" }), pid = child.pid;
  for (let i = 0; i < 100 && !state; i++) await sleep(100);
  if (!state || !pid) throw new Error("the test page did not open");
  await sleep(500);
  return { pid, read: async () => { await sleep(250); return { ...state, active: front() === String(pid) }; }, close: () => { child.kill(); server.close(); server.closeAllConnections(); } };
}

/** How many words make up the first complete instruction. */
const settledEnd = (w) => { for (let i = 2; i <= w.length; i++) { const s = settled(w.slice(0, i).join(" ")); if (s) return s.split(" ").length; } return w.length; };
const page = process.argv.includes("--page"), results = [];
for (let run = 0; run < Number(arg("runs", "1")); run++) {
  const queue = (page ? PAGE_CASES : CASES).filter((x) => !only || x.say.includes(only));
  for (let c; (c = queue.shift());) {
    const pad = page ? await startPage(dir) : await startPad(dir);
    const { helper } = await HelperProcess.start(helperPath(), "Hands proof");
    for (let i = 0; i < 180; i++) { // another app's test may hold the one-at-a-time lock
      try { await helper.call("run.begin", { run: "probe", mode: "show", pid: pad.pid }); await helper.call("run.end", { run: "probe" }); break; } catch (e) { if (e.code !== "busy" && !(e.code === "not_found" && i < 20)) throw e; await sleep(500); }
    }
    const log = [];
    let asked = false, firstAt;
    const engine = new HandsEngine({ helper, models: () => ({ provider, main, fast, seesImages: false, guarded: false, readOnly: false }), log: (t) => { log.push(t); if (t.first) firstAt = performance.now(); } });
    engine.on("view", (v) => { if (v?.ask && !asked) { asked = true; setTimeout(() => engine.answer(v.ask.id, c.answer ?? "no"), 200); } });
    let film;
    if (process.argv.includes("--film")) { // the fixture and the helper's own windows only, never the desktop
      const fb = spawnSync("xcrun", ["swiftc", "-O", "-swift-version", "5", "-o", join(dir, "film"), join(dirname(fileURLToPath(import.meta.url)), "Film.swift")], { encoding: "utf8" });
      if (fb.status !== 0) throw new Error(fb.stderr);
      writeFileSync(join(dir, "words.txt"), "");
      await helper.call("snapshot", { pid: pad.pid }); await sleep(4000); // let the page draw
      const hp = spawnSync("pgrep", ["-P", String(process.pid), "astra-hands"], { encoding: "utf8" }).stdout.trim();
      film = spawn(join(dir, "film"), [arg("seconds", "14"), dir, String(pad.pid), hp], { stdio: "inherit" });
      await sleep(1200);
    }
    const heard = (w) => { if (film) writeFileSync(join(dir, "words.txt"), w); };
    const words = c.say.split(" "), t0 = performance.now();
    let id, spokenAt;
    for (let i = 1; i <= words.length; i++) { heard(words.slice(0, i).join(" ")); id = engine.say(words.slice(0, i).join(" "), { final: false, mode: "background", pid: pad.pid, id, spoken: true }); await sleep(WORD_MS); }
    spokenAt = performance.now();
    engine.say(c.say, { final: true, mode: "background", pid: pad.pid, id, spoken: true });
    const v = await Promise.race([engine.idle(), sleep(60_000).then(() => engine.view())]);
    await sleep(150);
    const s = await pad.read(), oldMiss = c.say.startsWith("Add milk") && s.selected !== -1; // how the first runs scored it
    if (/Another app is already/.test(v?.message ?? "") && !log.length) { console.log("another test took the lock first; trying again"); film?.kill(); helper.close(); pad.close(); queue.unshift(c); await sleep(3000); continue; }
    const first = log.find((l) => l.first), bad = wrong(s, c, page ? PAGE_START : START);
    const one = settledEnd(words), r = { say: c.say, oldMiss, afterInstructionMs: firstAt === undefined ? null : Math.round(firstAt - t0 - (one - 1) * WORD_MS), afterKeyMs: firstAt === undefined ? null : Math.round(firstAt - t0), pass: v?.state === "finished" && !bad.length && asked === !!c.ask, wrong: bad, state: v?.state, message: v?.message, steps: v?.steps.map((x) => `${x.state}: ${x.text}`), asked, firstAfterClearMs: first?.sinceClearMs ?? null, shownMs: log.find((l) => l.kind === "shown")?.sinceClearMs ?? null, firstMoveMs: log.filter((l) => l.kind === "head" || l.first).map((l) => l.sinceClearMs).sort((a, b) => a - b)[0] ?? null, firstAfterSpeechMs: firstAt === undefined ? null : Math.round(firstAt - spokenAt), firstBeforeEndOfSpeech: firstAt === undefined ? null : firstAt < spokenAt, totalMs: Math.round(performance.now() - t0), front: s.active, log };
    results.push(r);
    console.log(`${r.pass ? "PASS" : "FAIL"}  ${c.say}\n      first move ${r.firstMoveMs} ms, first action ${r.firstAfterClearMs} ms after clear, ${r.firstAfterSpeechMs} ms from the end of speech; total ${r.totalMs} ms; ${r.state}: ${r.message};${bad.length ? ` wrong: ${bad.join(", ")};` : ""}${asked !== !!c.ask ? (asked ? " asked when it should not;" : " did not ask;") : ""} ${JSON.stringify(r.steps)}`);
    if (!r.pass || process.env.HANDS_DEBUG) console.log("      pad", JSON.stringify({ ...s, pid: undefined }), "\n      history", JSON.stringify(engine.history()));
    if (film) await new Promise((r) => film.on("exit", r));
    helper.close(); pad.close();
    await sleep(200);
  }
}
const moves = results.map((r) => r.firstMoveMs).filter((x) => x !== null).sort((a, b) => a - b);
const firsts = results.map((r) => r.firstAfterClearMs).filter((x) => x !== null).sort((a, b) => a - b);
console.log(`\n${main} / ${fast}: ${results.filter((r) => r.pass).length} of ${results.length} passed. First action after clear: median ${firsts[Math.floor(firsts.length / 2)]} ms, slowest ${firsts.at(-1)} ms. First visible move: median ${moves[Math.floor(moves.length / 2)]} ms, slowest ${moves.at(-1)} ms.`);
const spread = (k) => { const v = results.map((r) => r[k]).filter((x) => x !== null).sort((a, b) => a - b); return `median ${v[Math.floor(v.length / 2)]}, slowest ${v.at(-1)} ms`; };
console.log(`From the end of the first complete instruction: ${spread("afterInstructionMs")}. From the key press: ${spread("afterKeyMs")}. Task bubble up after the request is clear: ${spread("shownMs")}. With the old "add milk" check: ${results.filter((r) => r.pass && !r.oldMiss).length} of ${results.length}.`);
writeFileSync(join(dir, "results.json"), JSON.stringify({ main, fast, results }, null, 1));
process.exit(0);
