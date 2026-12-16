import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import cases from "../src/hands/shared/cases.json" with { type: "json" };
import { CommandReader, clauseDone, compare, decide, describeScreen, isClear, matchInstant, parseCommand, runsEarly, settled, parts, direct } from "../src/hands/core.ts";
import type { Command, Control } from "../src/hands/core.ts";
import { HandsEngine, plainError } from "../src/hands/engine.ts";
import type { HandsMode, Timing } from "../src/hands/engine.ts";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONSENT_VERSION, HandsService } from "../src/hands/service.ts";
// @ts-ignore plain browser module
import { CONSENT, taskLine } from "../web/hands.js";
import { HandsFailure } from "../src/hands/helper.ts";
import type { HandsHelper } from "../src/hands/helper.ts";
import type { Provider } from "../src/types.ts";

test("shared cases: parse", () => { for (const c of cases.parse) assert.deepEqual(parseCommand(c.in) ?? null, c.out, c.in); });
test("shared cases: stream", () => {
  for (const c of cases.stream) {
    const r = new CommandReader(); const got: string[] = []; const after: number[] = [];
    for (const x of c.chunks) { got.push(...r.push(x).map((y) => y.do)); after.push(got.length); }
    got.push(...r.end().map((y) => y.do));
    assert.deepEqual(got, c.out, c.about);
    if (c.chunks.length > 1) assert.deepEqual([0, ...after.slice(0, -1), got.length].slice(-c.after.length)[0], 0);
  }
});
test("shared cases: instant", () => { for (const c of cases.instant as { say: string; final: boolean; apps?: string[]; out: unknown }[]) assert.deepEqual(matchInstant(c.say, c.final, (n) => (c.apps ?? []).includes(n)) ?? null, c.out, c.say); });
test("shared cases: clear", () => { for (const c of cases.clear) assert.equal(isClear(c.say), c.out, c.say); });
test("shared cases: change", () => { for (const c of cases.change) assert.equal(compare(c.was, c.now), c.out, c.now); });
test("shared cases: clause", () => { for (const c of cases.clause) assert.equal(clauseDone(c.was, c.now), c.out, c.now); });
test("shared cases: settled", () => { for (const c of cases.settled) assert.equal(settled(c.say) ?? null, c.out, c.say); });
test("shared cases: direct", () => {
  const els = [["e1", "TextField", "New item"], ["e2", "Button", "Add item"], ["e3", "CheckBox", "Urgent"]].map(([ref, role, label]) => ({ ref, role, label, ...(role === "CheckBox" ? { value: "0" } : {}), x: 0, y: 0, w: 1, h: 1 }));
  for (const c of cases.direct) assert.deepEqual(direct(c.say, els) ?? null, c.out, c.say);
});
test("a lost connection is said in plain words", () => {
  assert.match(plainError(Object.assign(new Error("fetch failed"), { cause: new Error("getaddrinfo ENOTFOUND example.com") })), /could not reach the internet/);
  assert.equal(plainError(new Error("The spending limit is reached, so this cannot run now.")), "The spending limit is reached, so this cannot run now.");
});
test("shared cases: early", () => { for (const c of cases.early as any[]) assert.equal(runsEarly(c.cmd, c.el ? { ref: "e1", x: 0, y: 0, w: 1, h: 1, ...c.el } : undefined, c.say), c.out, `${c.say} ${JSON.stringify(c.el)}`); });
test("shared cases: decide", () => {
  for (const c of cases.decide as any[]) {
    const el = c.el ? { ref: "e1", x: 0, y: 0, w: 1, h: 1, ...c.el } as Control : c.el;
    assert.equal(decide({ ...c, cmd: c.cmd as Command, el }).do, c.out, c.about);
  }
});
test("a password value is never described", () => {
  const s = describeScreen({ pid: 1, app: "A", window: "W", elements: [{ ref: "e1", role: "TextField", label: "Password", value: "hunter2", secure: true, x: 0, y: 0, w: 1, h: 1 }] });
  assert.ok(!s.includes("hunter2"));
});

// ---- engine, with a fake helper and a fake model ----

const CONTROLS: Control[] = [
  { ref: "e1", role: "TextField", label: "New item", x: 1, y: 1, w: 1, h: 1 }, { ref: "e2", role: "Button", label: "Add", x: 1, y: 1, w: 1, h: 1 },
  { ref: "e3", role: "Button", label: "Send", x: 1, y: 1, w: 1, h: 1 },
];
class FakeHelper extends EventEmitter implements HandsHelper {
  acts: Record<string, any>[] = []; ops: string[] = []; onAct?: (a: Record<string, any>) => void; mode = "";
  async call(op: string, f: Record<string, any> = {}): Promise<Record<string, any>> {
    this.ops.push(op);
    if (op === "run.begin") { this.mode = f.mode; return { pid: 7 }; }
    if (op === "snapshot") return { pid: 7, app: "Pad", window: `Pad ${this.acts.length}`, elements: CONTROLS };
    if (op === "act") { this.acts.push(f); this.onAct?.(f); return this.mode === "show" ? { shown: true } : { done: true, how: "press" }; }
    return {};
  }
  close(): void {}
}
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Each planner call streams the next script, with a pause between lines. Small-model checks answer yes. */
function model(scripts: string[][], gap = 5, o: { judge?: string; seen?: string[] } = {}): Provider {
  let i = 0;
  return { name: "fake", async *stream(req) {
    if (req.model === "fast") { yield { type: "text", delta: o.judge ?? "yes" }; return; }
    o.seen?.push(req.messages[1].content);
    for (const line of scripts[Math.min(i++, scripts.length - 1)]) { await tick(gap); if (req.signal?.aborted) return; yield { type: "text", delta: line + "\n" }; }
  } };
}
function setup(scripts: string[][], o: { gap?: number; judge?: string; guarded?: boolean; readOnly?: boolean; seen?: string[] } = {}) {
  const helper = new FakeHelper(), log: Timing[] = [], provider = model(scripts, o.gap, o);
  const engine = new HandsEngine({ helper, models: () => ({ provider, main: "main", fast: "fast", seesImages: false, guarded: o.guarded ?? false, readOnly: o.readOnly ?? false }), log: (t) => log.push(t), isApp: (n) => n === "safari" });
  return { helper, log, engine };
}
const go = (e: HandsEngine, text: string, mode: HandsMode = "background") => e.say(text, { final: true, mode, pid: 7 });
const ADD = ['{"do":"type","ref":"e1","text":"milk"}', '{"do":"click","ref":"e2"}', '{"do":"done","text":"Added milk."}'];

test("a typed request runs its commands and finishes", async () => {
  const { engine, helper } = setup([ADD]);
  go(engine, "add milk to the list");
  const v = await engine.idle();
  assert.equal(v?.state, "finished"); assert.equal(v?.message, "Added milk.");
  assert.deepEqual(helper.acts.map((a) => a.kind), ["type", "click"]);
});
test("the first command runs before the model has finished its reply", async () => {
  const { engine, helper, log } = setup([ADD], { gap: 60 });
  const t0 = Date.now(); let first = 0; helper.onAct = () => { first ||= Date.now() - t0; };
  go(engine, "add milk to the list"); await engine.idle();
  assert.ok(first < 120, `first act at ${first} ms`); assert.ok(Date.now() - t0 > 170);
  assert.ok(log.some((l) => l.first && typeof l.sinceClearMs === "number"));
});
test("it acts on a partial transcript, and done waits for the end", async () => {
  const { engine, helper } = setup([['{"do":"click","ref":"e1"}', '{"do":"type","ref":"e1","text":"milk"}', '{"do":"look"}'], ['{"do":"click","ref":"e2"}', '{"do":"done"}']]);
  const id = engine.say("add milk to the", { final: false, mode: "background", pid: 7 });
  await tick(30); assert.equal(helper.acts.length, 0);
  engine.say("add milk to the list", { final: false, mode: "background", pid: 7, id });
  await tick(400); assert.equal(helper.acts.length, 1, "acted while the user was still talking");
  engine.say("add milk to the list and press add", { final: true, mode: "background", pid: 7, id });
  assert.equal((await engine.idle())?.state, "finished"); assert.deepEqual(helper.acts.map((a) => a.kind), ["click", "type", "click"]);
});
test("half a sentence is never typed", async () => {
  const seen: string[] = [];
  const { engine, helper } = setup([['{"do":"type","ref":"e1","text":"the meeting"}', '{"do":"look"}'], ['{"do":"type","ref":"e1","text":"the meeting moved"}', '{"do":"done"}']], { seen });
  const id = engine.say("write the meeting", { final: false, mode: "background", pid: 7 });
  await tick(450); assert.equal(helper.acts.length, 0);
  engine.say("write the meeting moved", { final: true, mode: "background", pid: 7, id });
  await engine.idle(); assert.deepEqual(helper.acts.map((a) => a.text), ["the meeting moved"]);
});
test("a correction cancels the plan before anything runs", async () => {
  const seen: string[] = [];
  const { engine, helper } = setup([ADD, ['{"do":"click","ref":"e2"}', '{"do":"done"}']], { seen });
  const id = engine.say("add milk", { final: false, mode: "background", pid: 7 });
  await tick(60);
  engine.say("add milk no wait just press add", { final: true, mode: "background", pid: 7, id });
  await engine.idle();
  assert.deepEqual(helper.acts.map((a) => a.kind), ["click"]); assert.match(seen.at(-1)!, /no wait/);
});
test("instant commands make no model call", async () => {
  const seen: string[] = []; const { engine, helper } = setup([ADD], { seen });
  go(engine, "Scroll down."); assert.equal((await engine.idle())?.state, "finished");
  assert.deepEqual(helper.acts.map((a) => [a.kind, a.dir]), [["scroll", "down"]]); assert.equal(seen.length, 0);
});
const SEND = [['{"do":"click","ref":"e3"}', '{"do":"done"}']];
async function asked(e: HandsEngine) { for (let i = 0; i < 100 && !e.view()?.ask; i++) await tick(5); return e.view()!.ask!; }
test("send asks first; no means no", async () => {
  const { engine, helper } = setup(SEND);
  go(engine, "send it"); const a = await asked(engine);
  assert.match(a.text, /Send/); assert.equal(helper.acts.length, 0);
  engine.answer(a.id, "no"); await engine.idle(); assert.equal(helper.acts.length, 0);
});
test("send runs after a yes, and only with confirmed", async () => {
  const { engine, helper } = setup(SEND);
  go(engine, "send it"); engine.answer((await asked(engine)).id, "yes"); await engine.idle();
  assert.deepEqual(helper.acts.map((a) => a.confirmed), [true]);
});
test("send never runs, or asks, while the user is still talking", async () => {
  const { engine, helper } = setup(SEND);
  engine.say("send the note", { final: false, mode: "background", pid: 7 });
  await tick(450); assert.equal(helper.acts.length, 0); assert.equal(engine.view()?.ask, undefined); await engine.stop();
});
test("a helper needs_confirm becomes a question", async () => {
  const { engine, helper } = setup([['{"do":"press","keys":"return"}', '{"do":"done"}']]);
  helper.onAct = (a) => { if (!a.confirmed) throw new HandsFailure("needs_confirm", "Pressing Return here may send."); };
  go(engine, "press it"); engine.answer((await asked(engine)).id, "yes");
  assert.equal((await engine.idle())?.state, "finished"); assert.equal(helper.acts.length, 2);
});
test("show only never asks and never claims it was done", async () => {
  const seen: string[] = []; const { engine, helper } = setup([['{"do":"click","ref":"e3"}', '{"do":"look"}'], ['{"do":"done"}']], { seen });
  go(engine, "send it", "show"); const v = await engine.idle();
  assert.equal(helper.ops.includes("run.begin"), true); assert.equal(v?.steps[0].state, "shown"); assert.match(seen[1], /not done/);
});
test("stop and Esc end the run and the model call", async () => {
  for (const how of ["stop", "esc"]) {
    const { engine, helper } = setup([ADD], { gap: 80 });
    go(engine, "add milk to the list"); await tick(100);
    if (how === "stop") await engine.stop(); else helper.emit("event", { ev: "stopped", reason: "esc" });
    const n = helper.acts.length; await engine.idle(); await tick(150);
    assert.equal(engine.view()?.state, "stopped"); assert.equal(helper.acts.length, n);
  }
});
test("each finished part of a long sentence is done while the user is still talking", async () => {
  const seen: string[] = [];
  const { engine, helper } = setup([['{"do":"type","ref":"e1","text":"milk"}', '{"do":"look"}'], ['{"do":"type","ref":"e1","text":"milk"}', '{"do":"look"}'], ['{"do":"click","ref":"e2"}', '{"do":"done"}']], { seen });
  let id: string | undefined;
  for (const w of ["put milk", "put milk in the", "put milk in the item", "put milk in the item then", "put milk in the item then press", "put milk in the item then press the add"]) { id = engine.say(w, { final: false, mode: "background", pid: 7, id }); await tick(90); }
  assert.deepEqual(helper.acts.map((x) => x.kind), ["type"]); assert.ok(seen.some((x) => x.startsWith("Request: put milk in the item\n")));
  engine.say("put milk in the item then press the add button", { final: true, mode: "background", pid: 7, id });
  assert.equal((await engine.idle())?.state, "finished"); assert.deepEqual(helper.acts.map((x) => x.kind), ["type", "click"]);
});
test("a simple first part runs at once, without the model, while the user talks on", async () => {
  const seen: string[] = [];
  const { engine, helper } = setup([['{"do":"click","ref":"e2"}', '{"do":"done"}']], { seen });
  let id: string | undefined;
  for (const w of ["scroll", "scroll down", "scroll down and", "scroll down and press", "scroll down and press the"]) { id = engine.say(w, { final: false, mode: "background", pid: 7, id }); await tick(60); }
  assert.deepEqual(helper.acts.map((x) => x.kind), ["scroll"]); assert.equal(seen.length, 0);
  engine.say("scroll down and press the add button", { final: true, mode: "background", pid: 7, id });
  assert.equal((await engine.idle())?.state, "finished"); assert.deepEqual(helper.acts.map((x) => x.kind), ["scroll", "click"]);
});
test("a part that names its control outright needs no model; anything unsure does", () => {
  const els = [["TextField", "Your name"], ["PopUpButton", "Day"], ["CheckBox", "I can bring a van"], ["TextArea", "Note"], ["Button", "Send"], ["Row", "Bread"], ["TextField", "Search"]].map(([role, label], i) => ({ ref: `e${i}`, role, label })) as Control[];
  const run = (say: string) => parts(say).map((p) => { const c = direct(p, els); return c ? `${c.do} ${c.ref} ${c.text ?? ""}`.trim() : "model"; });
  assert.deepEqual(run("Put Nora Quill in the name then choose Saturday then tick the box that says I can bring a van and then write two trays in the note"), ["type e0 Nora Quill", "choose e1 Saturday", "click e2", "type e3 two trays"]);
  assert.deepEqual(run("Select bread in the list and delete it"), ["click e5", "model"]);
  assert.deepEqual(run("search for wall brackets"), ["type e6 wall brackets"]);
  for (const say of ["write a message saying hello in the note", "put it in the note", "click the second one", "write thanks in the note and send it", "choose the cheapest"]) assert.deepEqual(run(say), ["model"], say);
  assert.equal(direct("tick I can bring a van", els.map((e) => ({ ...e, value: e.role === "CheckBox" ? 1 : undefined })) as Control[]), undefined, "already ticked");
});
test("what the model already typed is not typed again by the quick path", async () => {
  const { engine, helper } = setup([['{"do":"type","ref":"e1","text":"oat milk"}', '{"do":"look"}'], ['{"do":"done"}']]);
  const id = engine.say("put oat milk in the new item", { final: false, mode: "background", pid: 7 });
  await tick(700);
  engine.say("put oat milk in the new item", { final: true, mode: "background", pid: 7, id });
  assert.equal((await engine.idle())?.state, "finished"); assert.equal(helper.acts.filter((x) => x.kind === "type").length, 1);
});
test("a menu that would open over other work asks first, once", async () => {
  const { engine, helper } = setup([['{"do":"click","ref":"e2"}', '{"do":"done"}']]);
  helper.onAct = (f) => { if (!f.cover) throw new HandsFailure("covers", "This opens a small menu."); };
  let asks = 0; engine.on("view", (v) => { if (v?.ask) { asks++; engine.answer(v.ask.id, "yes"); } });
  go(engine, "please do the add thing"); assert.equal((await engine.idle())?.state, "finished");
  assert.equal(asks, 1); assert.equal(helper.acts.at(-1)?.cover, true);
});
test("once the words name the control outright, a slow model is not waited for", async () => {
  const { engine, helper } = setup([['{"do":"look"}']], { gap: 1500 });
  const id = engine.say("put oat milk", { final: false, mode: "background", pid: 7 });
  await tick(60); const t0 = Date.now();
  engine.say("put oat milk in the new item", { final: true, mode: "background", pid: 7, id });
  assert.equal((await engine.idle())?.state, "finished"); assert.deepEqual(helper.acts.map((x) => x.kind), ["type"]); assert.ok(Date.now() - t0 < 900, `${Date.now() - t0} ms`);
});
test("a sentence is split only where a part is complete", () => {
  for (const [say, want] of [["put milk in the item then", "put milk in the item"], ["open Mail and then search for Nora and", "open Mail"], ["open mail and search for", "open mail"], ["write we will call and book", undefined], ["tell her we meet then eat", undefined], ["scroll down", undefined]] as const) assert.equal(settled(say), want, say);
});
test("words said after a stop do not start the request again", async () => {
  const { engine, helper } = setup([ADD]);
  const id = engine.say("add milk to", { final: false, mode: "background", pid: 7 });
  await engine.stop();
  engine.say("add milk to the list", { final: false, mode: "background", pid: 7, id });
  engine.say("add milk to the list", { final: true, mode: "background", pid: 7, id });
  await tick(60);
  assert.equal(engine.view()?.state, "stopped"); assert.equal(helper.acts.length, 0);
});
test("a plan that comes back a second time is not run again", async () => {
  const { engine, helper } = setup([[...ADD.slice(0, 2), '{"do":"look"}'], ADD]);
  go(engine, "add milk to the list");
  assert.equal((await engine.idle())?.state, "finished"); assert.deepEqual(helper.acts.map((x) => x.kind), ["type", "click"]);
});
test("a pause holds the next step until resume", async () => {
  const { engine, helper } = setup([ADD], { gap: 40 });
  helper.onAct = (a) => { if (a.kind === "type") helper.emit("event", { ev: "paused", reason: "mouse" }); };
  go(engine, "add milk to the list"); await tick(250);
  assert.equal(engine.view()?.state, "paused"); assert.equal(helper.acts.length, 1);
  await engine.resume(); assert.equal((await engine.idle())?.state, "finished"); assert.equal(helper.acts.length, 2);
});
test("speech that was not for Daebot does nothing", async () => {
  const { engine, helper } = setup([ADD], { judge: "no" });
  engine.say("yeah he called me about dinner", { final: true, mode: "background", pid: 7, spoken: true });
  await engine.idle(); assert.equal(helper.acts.length, 0);
});
test("guarded and read-only rules still apply", async () => {
  const g = setup([['{"do":"click","see":"the add button"}', '{"do":"done"}'], ['{"do":"done"}']], { guarded: true });
  go(g.engine, "add it"); await g.engine.idle(); assert.equal(g.helper.acts.length, 0);
  const r = setup([ADD, ['{"do":"done"}']], { readOnly: true });
  go(r.engine, "add milk"); await r.engine.idle(); assert.equal(r.helper.acts.length, 0);
});
test("timings hold no words from the request or the screen", async () => {
  const { engine, log } = setup([ADD]); go(engine, "add milk to the list"); await engine.idle();
  assert.ok(log.length > 2); assert.ok(!/milk|item|Pad/i.test(JSON.stringify(log)));
});

function service(scripts: string[][]) {
  const helper = new FakeHelper(), dir = mkdtempSync(join(tmpdir(), "hands-")), provider = model(scripts);
  let starts = 0;
  const perms = { accessibility: true, screenRecording: true, microphone: true, speech: true };
  const make = () => new HandsService({ dir, models: () => ({ provider, main: "main", fast: "fast", seesImages: false, guarded: false, readOnly: false }), start: async () => { starts++; return { helper, perms }; } });
  return { s: make(), make, helper, dir, starts: () => starts };
}
test("Hands is off until the user agrees, and starts nothing before that", async () => {
  const { s, starts, make, dir } = service([ADD]);
  assert.equal(s.state().settings.on, false); assert.equal(s.state().settings.mode, "show");
  await assert.rejects(s.say("add milk", { final: true }), /off/);
  await assert.rejects(s.set({ on: true }), /agree/); await assert.rejects(s.set({ on: true, consent: CONSENT_VERSION - 1 }), /agree/);
  assert.equal(starts(), 0);
  await s.set({ on: true, consent: CONSENT_VERSION, mode: "background" });
  assert.equal(starts(), 1); assert.equal(make().state().settings.on, true);
  await s.say("add milk to the list", { final: true, pid: 7 }); await tick(700);
  assert.equal(s.state().task?.state, "finished"); assert.ok(!readFileSync(join(dir, "hands-timings.jsonl"), "utf8").includes("milk"));
  await s.set({ on: false }); await assert.rejects(s.say("add milk", { final: true }), /off/);
});
test("hold to talk sends the words as they come and ends when the keys are let go", async () => {
  const { s, helper } = service([ADD]);
  await s.set({ on: true, consent: CONSENT_VERSION, mode: "background" });
  const ev = (e: object) => helper.emit("event", e);
  ev({ ev: "hold", down: true }); assert.equal(s.state().listening, true); assert.ok(helper.ops.includes("listen.start"));
  ev({ ev: "speech", text: "add milk to the", final: false }); ev({ ev: "speech", text: "add milk to the list", final: false });
  ev({ ev: "hold", down: false }); await tick(1300);
  assert.equal(s.state().listening, false); assert.equal(s.state().task?.say, "add milk to the list"); assert.equal(s.state().task?.state, "finished");
});
test("the consent page says what is sent, where, and what is not", () => {
  const all = CONSENT.flat().join(" "); for (const w of ["contents of the controls", "picture", "MIND", "Passwords", "on this Mac", "Esc twice"]) assert.ok(all.includes(w), w);
  assert.equal(taskLine({ state: "paused", steps: [] }), "Paused because you used the app.");
});
