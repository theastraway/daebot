import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanWriterOutput, fallbackSpeech, hasVisualDetail, openingSentence, plainSpeech, speechMessages, writeForSpeech, SPEECH_SYSTEM } from "../../src/voice/speech.ts";
import { loadConfig } from "../../src/config.ts";
import type { Provider, StreamEvent } from "../../src/types.ts";

const MD = "## Done ✅\n\nI fixed `agent/src/gateway/voice.ts` → now the TTS works. Commit 854228b pushed.\n\n- **Step 1**: run `npm test`\n- Step 2: see [PR #392](https://github.com/x/y/pull/392)\n- Step 3 & 4: deploy\n\n```ts\nconst a = 1;\n```\nCost is $1,200 – $1,500 for Q3/Q4.";

test("plainSpeech: never says markdown, symbols, emoji, paths, urls, code, hashes or uuids", () => {
  const t = plainSpeech(MD);
  assert.doesNotMatch(t, /[`*#|→✅\[\]{}<>\\=]|https?:|const a|854228b|agent\/src|\/Users/);
  assert.match(t, /I fixed voice to now the TTS works/);
  assert.match(t, /see PR 392/);
  assert.match(t, /Step 3 and 4: deploy/);
  assert.match(t, /\$1,200 to \$1,500 for Q3 or Q4/);
  const p = plainSpeech("Path /Users/ajc/code/daebot/agent/web/voice.js changed. id d294ae94-1111-2222-3333-444455556666 done.");
  assert.equal(p, "Path voice changed. id done.");
  assert.equal(plainSpeech(""), "");
  assert.equal(plainSpeech(undefined as unknown as string), "");
});

test("plainSpeech: capped at a sentence boundary", () => {
  const long = "Sentence number one is here. ".repeat(100);
  const cut = plainSpeech(long, 200);
  assert.ok(cut.length <= 200 && cut.endsWith("."), cut);
});

test("hasVisualDetail / fallbackSpeech: lists, code, links and tables point at the screen; plain speech does not", () => {
  assert.equal(hasVisualDetail(MD), true);
  assert.equal(hasVisualDetail("| a | b |\n|---|---|\n| 1 | 2 |"), true);
  assert.equal(hasVisualDetail("Yes, it shipped this morning."), false);
  assert.match(fallbackSpeech(MD), /The details are in the chat\.$/);
  assert.equal(fallbackSpeech("Yes, it shipped this morning."), "Yes, it shipped this morning.");
  assert.ok(fallbackSpeech("word ".repeat(400)).length <= 400);
});

test("speechMessages carries the rules, the user's words and the written answer; cleanWriterOutput strips wrappers", () => {
  const m = speechMessages("did it ship?", "Yes. **Shipped** at 3pm.", "Sam");
  assert.equal(m[0].content, SPEECH_SYSTEM);
  assert.match(m[1].content, /Sam/); assert.match(m[1].content, /did it ship\?/); assert.match(m[1].content, /Shipped/);
  assert.match(SPEECH_SYSTEM, /Never say symbols/); assert.match(SPEECH_SYSTEM, /in the chat/);
  assert.equal(cleanWriterOutput('<think>hmm</think>Spoken: "Yep, it went out at three."'), "Yep, it went out at three.");
});

class Writer implements Provider {
  name = "w"; calls = 0; seen: any[] = [];
  out: string; delayMs: number; fail: boolean;
  constructor(out: string, delayMs = 0, fail = false) { this.out = out; this.delayMs = delayMs; this.fail = fail; }
  async *stream(req: any): AsyncIterable<StreamEvent> {
    this.calls++; this.seen.push(req);
    if (this.delayMs) await new Promise((r, j) => { const t = setTimeout(r, this.delayMs); req.signal?.addEventListener("abort", () => { clearTimeout(t); j(new Error("aborted")); }); });
    if (this.fail) throw new Error("boom");
    yield { type: "text", delta: this.out };
    yield { type: "done", usage: { promptTokens: 10, completionTokens: 5, costUsd: 0.0001 }, finishReason: "stop" };
  }
}

test("writeForSpeech: the model's words, cleaned; short plain answers skip the model; failures and slowness return undefined", async () => {
  const w = new Writer('"Done, the voice fix is live. The steps are in the chat. 🎉"');
  const r = await writeForSpeech({ provider: w, model: "cheap", question: "status?", answer: MD });
  assert.equal(r?.text, "Done, the voice fix is live. The steps are in the chat.");
  assert.equal(r?.usage?.costUsd, 0.0001);
  assert.equal(w.seen[0].noReasoning, true); assert.deepEqual(w.seen[0].tools, []);
  const skip = new Writer("never");
  const s = await writeForSpeech({ provider: skip, model: "cheap", question: "", answer: "Yes, it shipped this morning." });
  assert.deepEqual(s, { text: "Yes, it shipped this morning.", skipped: true });
  assert.equal(skip.calls, 0);
  assert.equal(await writeForSpeech({ provider: new Writer("x", 0, true), model: "c", question: "", answer: MD }), undefined);
  const t0 = Date.now();
  assert.equal(await writeForSpeech({ provider: new Writer("late", 5_000), model: "c", question: "", answer: MD, timeoutMs: 80 }), undefined);
  assert.ok(Date.now() - t0 < 2_000);
  assert.equal(await writeForSpeech({ provider: new Writer("ok"), model: "c", question: "", answer: "  " }), undefined);
});

test("plainSpeech and hasVisualDetail stay linear on hostile input (they run synchronously on the gateway)", () => {
  const hostile = [
    "a" + "\n".repeat(39_000) + "a",
    "a" + " \n".repeat(19_000) + "a",
    "|" + " ".repeat(39_000) + "x",
    "**" + "a ".repeat(19_000),
    "a/".repeat(19_000) + "b",
    "- ".repeat(19_000),
    "1-".repeat(19_000) + "1",
    "_" + "x".repeat(39_000),
    "[".repeat(39_000),
    "`" + "a".repeat(39_000),
  ];
  for (const h of hostile) {
    const t0 = performance.now();
    plainSpeech(h); fallbackSpeech(h); hasVisualDetail(h);
    const ms = performance.now() - t0;
    assert.ok(ms < 400, `${JSON.stringify(h.slice(0, 12))}… took ${ms.toFixed(0)} ms`);
  }
});

test("plainSpeech keeps the meaning of ordinary prose", () => {
  assert.equal(plainSpeech("We met on 2026-11-27."), "We met on 2026-11-27.");
  assert.equal(plainSpeech("Call 555-123-4567 today."), "Call 555-123-4567 today.");
  assert.equal(plainSpeech("5 - 3 is 2."), "5 - 3 is 2.");
  assert.equal(plainSpeech("Bring snacks and/or drinks."), "Bring snacks and or drinks.");
  assert.equal(plainSpeech("Open 9-5 on weekdays."), "Open 9 to 5 on weekdays.");
  assert.equal(plainSpeech("It's a well-known, up-to-date plan."), "It's a well-known, up-to-date plan.");
  assert.equal(plainSpeech("See src/gateway/voice.ts, then ~/code/daebot."), "See voice, then daebot.");
});

test("stripSlop: assistant filler never reaches the ear; real content and real questions stay", async () => {
  const { stripSlop, plainSpeech } = await import("../../src/voice/speech.ts");
  assert.equal(stripSlop("Certainly! The deploy passed and the site is live."), "The deploy passed and the site is live.");
  assert.equal(stripSlop("Great question! You have three meetings tomorrow."), "You have three meetings tomorrow.");
  assert.equal(stripSlop("I'd be happy to help with that. Your next call is at three thirty."), "Your next call is at three thirty.");
  assert.equal(stripSlop("As an AI, I don't sleep. Your inbox is clear."), "I don't sleep. Your inbox is clear.");
  assert.equal(stripSlop("Your invoice went out at noon. Let me know if you need anything else!"), "Your invoice went out at noon.");
  assert.equal(stripSlop("Done, the reminder is set. I hope this helps!"), "Done, the reminder is set.");
  assert.equal(stripSlop("Two flights fit. Is there anything else I can help you with?"), "Two flights fit.");
  assert.equal(stripSlop("It's worth noting that the bank closes at five."), "The bank closes at five.");
  // A real ask stays: only the generic sign-off goes.
  assert.equal(stripSlop("I found two venues. Let me know which one you want."), "I found two venues. Let me know which one you want.");
  assert.equal(stripSlop("Okay"), "Okay", "a reply that is only filler is kept, never silence");
  assert.equal(stripSlop(""), "");
  // plainSpeech carries it on every spoken path.
  assert.equal(plainSpeech("**Sure!** Here's the summary: the PR merged."), "The PR merged.");
});

test("speech writer says clock times the American way (12:30 is twelve thirty, never half twelve)", () => {
  assert.match(SPEECH_SYSTEM, /12:30 is "twelve thirty"/);
  assert.match(SPEECH_SYSTEM, /Never "half twelve"/);
  assert.match(SPEECH_SYSTEM, /"ten past"/, "deepseek flash said \"ten past four\" for 16:10 until this was named");
});

test("speech writer opens with a short sentence (the voice starts on it) and never corrects itself out loud", () => {
  assert.match(SPEECH_SYSTEM, /SHORT first sentence of about six to ten words/);
  assert.match(SPEECH_SYSTEM, /Never correct yourself out loud/);
  // Six words is already past SHORTEST_OPENING (24 characters), so the asked-for opening goes to the voice on its own, not joined.
  assert.equal(openingSentence("Tomorrow you've got four things. Standup at nine thirty.")?.said, "Tomorrow you've got four things.");
});

test("the speech writer defaults to deepseek-v4-flash (first sentence ~0.75 s through MIND vs ~1.5 s on claude-haiku-5.5, Jan 2 2027; offered on MIND prod and sandbox)", () => {
  assert.equal(loadConfig({ DAEBOT_CONFIG: "/nonexistent.json" }).speechModel, "deepseek/deepseek-v4-flash");
  assert.equal(loadConfig({ DAEBOT_CONFIG: "/nonexistent.json", DAEBOT_SPEECH_MODEL: "anthropic/claude-haiku-5.5" }).speechModel, "anthropic/claude-haiku-5.5", "env override still rolls it back");
});
