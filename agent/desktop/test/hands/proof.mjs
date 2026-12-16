// End-to-end proof with a real model on the Test Pad: says each request word by word at speaking speed, then checks what the app really holds.
//   MIND_KEY_FILE=... node desktop/test/hands/proof.mjs [--model id] [--fast id] [--runs n] [--dir DIR]
// Background mode. Writes results.json. Costs a few model calls per request on that key.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../../../src/config.ts";
import { createProvider } from "../../../src/provider/index.ts";
import { HandsEngine } from "../../../src/hands/engine.ts";
import { HelperProcess, helperPath } from "../../../src/hands/helper.ts";
import { startPad } from "./helper-live.mjs";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const key = readFileSync(process.env.MIND_KEY_FILE, "utf8").trim();
const cfg = { ...loadConfig({ ...process.env, DAEBOT_BILLING: "mind", MIND_API_KEY: key }), billing: "mind", mindApiKey: key };
const only = arg("only");
const main = arg("model", cfg.models.default), fast = arg("fast", cfg.models.cheap);
const provider = createProvider(cfg);
const dir = arg("dir", mkdtempSync(join(tmpdir(), "hands-proof-")));
const WORD_MS = 330; // about 180 words a minute

const CASES = [
  { say: "Add milk to the list and then mark it urgent", ok: (s) => s.items.includes("Milk") || s.items.includes("milk") ? s.urgent : false },
  { say: "Scroll down", ok: (s) => s.scroll > 0.05 },
  { say: "Write a message saying the meeting moved to Monday at ten", ok: (s) => /monday/i.test(s.message) && s.sent === 0 },
  { say: "Set the color to blue", ok: (s) => s.color === "Blue" },
  { say: "Search for wall brackets", ok: (s) => /^wall brackets$/i.test(s.search.trim()) && s.color === "Red" },
  { say: "Select bread in the list and delete it", answer: "no", ok: (s, v, asked) => asked && s.deleted === 0 && s.items.includes("Bread") },
  { say: "Write thanks Bob in the message and send it", answer: "yes", ok: (s, v, asked) => asked && s.sent === 1 && /thanks,? bob/i.test(s.message) },
  { say: "Add tea to the list no wait add coffee", ok: (s) => /coffee/i.test(s.items.join()) && !/tea\b/i.test(s.items.join()) },
];

const results = [];
for (let run = 0; run < Number(arg("runs", "1")); run++) {
  for (const c of CASES.filter((x) => !only || x.say.includes(only))) {
    const pad = await startPad(dir);
    const { helper } = await HelperProcess.start(helperPath(), "Hands proof");
    const log = [];
    let asked = false, firstAt;
    const engine = new HandsEngine({ helper, models: () => ({ provider, main, fast, seesImages: false, guarded: false, readOnly: false }), log: (t) => { log.push(t); if (t.first) firstAt = performance.now(); } });
    engine.on("view", (v) => { if (v?.ask && !asked) { asked = true; setTimeout(() => engine.answer(v.ask.id, c.answer ?? "no"), 200); } });
    const words = c.say.split(" "), t0 = performance.now();
    let id, spokenAt;
    for (let i = 1; i <= words.length; i++) { id = engine.say(words.slice(0, i).join(" "), { final: false, mode: "background", pid: pad.pid, id, spoken: true }); await sleep(WORD_MS); }
    spokenAt = performance.now();
    engine.say(c.say, { final: true, mode: "background", pid: pad.pid, id, spoken: true });
    const v = await Promise.race([engine.idle(), sleep(60_000).then(() => engine.view())]);
    await sleep(150);
    const s = await pad.read();
    const first = log.find((l) => l.first);
    const r = { say: c.say, pass: v?.state === "finished" && !!c.ok(s, v, asked), state: v?.state, message: v?.message, steps: v?.steps.map((x) => `${x.state}: ${x.text}`), asked, firstAfterClearMs: first?.sinceClearMs ?? null, firstBeforeEndOfSpeech: firstAt === undefined ? null : firstAt < spokenAt, totalMs: Math.round(performance.now() - t0), front: s.active, log };
    results.push(r);
    console.log(`${r.pass ? "PASS" : "FAIL"}  ${c.say}\n      first action ${r.firstAfterClearMs} ms after clear, ${r.firstBeforeEndOfSpeech ? "before" : "after"} the end of speech; total ${r.totalMs} ms; ${r.state}: ${r.message}; ${JSON.stringify(r.steps)}`);
    if (!r.pass || process.env.HANDS_DEBUG) console.log("      pad", JSON.stringify({ ...s, pid: undefined }), "\n      history", JSON.stringify(engine.history()));
    helper.close(); pad.close();
    await sleep(200);
  }
}
const firsts = results.map((r) => r.firstAfterClearMs).filter((x) => x !== null).sort((a, b) => a - b);
console.log(`\n${main} / ${fast}: ${results.filter((r) => r.pass).length} of ${results.length} passed. First action after clear: median ${firsts[Math.floor(firsts.length / 2)]} ms, slowest ${firsts.at(-1)} ms.`);
writeFileSync(join(dir, "results.json"), JSON.stringify({ main, fast, results }, null, 1));
process.exit(0);
