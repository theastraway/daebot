// The first spoken sentence goes to the voice the moment it is complete; the writer carries an answer limit (Sophi fix, to-do fa0798b9).
import { test } from "node:test";
import assert from "node:assert/strict";
import { openingSentence, writeForSpeech, SPEECH_MAX_TOKENS } from "../../src/voice/speech.ts";
import { createOpenRouterProvider } from "../../src/provider/openrouter.ts";
import type { Provider, StreamEvent } from "../../src/types.ts";
import { baseCfg } from "../core/helpers.ts";

const MD = "## Shipped\n\n- one `a/b.ts`\n- two\n- three https://x.y";

/** Streams `out` in pieces of `n` characters; optionally throws after `failAfter` pieces. */
class Chunked implements Provider {
  name = "chunked"; seen: any[] = []; pieces = 0;
  private out: string; private n: number; private failAfter: number;
  constructor(out: string, n: number, failAfter = Infinity) { this.out = out; this.n = n; this.failAfter = failAfter; }
  async *stream(req: any): AsyncIterable<StreamEvent> {
    this.seen.push(req);
    for (let i = 0; i < this.out.length; i += this.n) {
      if (this.pieces >= this.failAfter) throw new Error("connection dropped");
      this.pieces++;
      yield { type: "text", delta: this.out.slice(i, i + this.n) };
    }
    yield { type: "done", usage: { promptTokens: 1, completionTokens: 1, costUsd: 0 }, finishReason: "stop" };
  }
}

test("openingSentence: a finished first sentence comes out without waiting for the rest", () => {
  assert.deepEqual(openingSentence("Painting a hallway is work, Tony. Did you"), { said: "Painting a hallway is work, Tony.", rawEnd: 33 });
  assert.equal(openingSentence("Sure! It shipped this morning. The")?.said, "It shipped this morning.", "filler openers are stripped, the same as the whole reply");
  assert.equal(openingSentence("Spoken: It shipped this morning. The")?.said, "It shipped this morning.");
  assert.equal(openingSentence("Yes, it went out at 2:14. All")?.said, "Yes, it went out at 2:14.", "a time or number at the end of a sentence is an end");
});

for (const t of ["I saw Dr. Lee", "It costs 3.5 dollars", "We met at 5 p.m. and", "Well, I think... maybe", "Oh no! That", "No end here", "My friend J. Smith", "It shipped.", "She said \"come in! Then", "<think>hmm. ok</think> Yes it did. And"]) {
  test(`openingSentence waits when it is not sure yet: ${JSON.stringify(t)}`, () => {
    assert.equal(openingSentence(t), undefined);
  });
}

test("writeForSpeech: first sentence is handed over once, early, and the final words begin with it; nothing lost or said twice", async () => {
  const texts = [
    "Done, the voice fix is live on the sandbox. I put the steps in the chat. Want me to ship it?",
    "I saw Dr. Lee at 5 p.m. today. She was kind.",
    "Oh no! That is a crime with a furry suspect! Was it a full sandwich?",
    "No punctuation at all",
    "Ha. Yes, that one is done. Next?",
    "Sure! The invoice went out. It was for about twelve hundred dollars.",
  ];
  for (const text of texts) {
    const plainAll = (await writeForSpeech({ provider: new Chunked(text, 200), model: "cheap", question: "status?", answer: MD }))!.text;
    for (const n of [1, 3, 7, 200]) {
      const w = new Chunked(text, n);
      const firsts: { s: string; at: number }[] = [];
      const r = await writeForSpeech({ provider: w, model: "cheap", question: "status?", answer: MD, onFirstSentence: (s) => firsts.push({ s, at: w.pieces }) });
      assert.ok(r, `${text} / ${n}`);
      assert.ok(firsts.length <= 1, "at most once");
      assert.equal(r!.text.split(/\s+/).join(" "), plainAll.split(/\s+/).join(" "), `${JSON.stringify(text)} n=${n}: same words as without the quick start`);
      if (firsts.length) {
        assert.ok(r!.text.startsWith(firsts[0].s), "the final words begin with the sentence already being said");
        assert.equal(r!.first, firsts[0].s);
        if (n < 10) assert.ok(firsts[0].at < Math.ceil(text.length / n), "handed over before the writer finished");
      }
    }
  }
});

test("writeForSpeech sends an answer limit of 1500 tokens with reasoning off", async () => {
  const w = new Chunked("Yes. It is done now.", 5);
  await writeForSpeech({ provider: w, model: "cheap", question: "", answer: MD });
  assert.equal(SPEECH_MAX_TOKENS, 1500);
  assert.equal(w.seen[0].maxTokens, 1500);
  assert.equal(w.seen[0].noReasoning, true);
});

test("writeForSpeech: when the writer breaks after the first sentence was handed over, it finishes with what was complete (never the fallback)", async () => {
  const w = new Chunked("The deploy finished at three. Two checks failed and I am fixing them now. More words were coming here", 6, 13);
  let first = "";
  const r = await writeForSpeech({ provider: w, model: "cheap", question: "", answer: MD, onFirstSentence: (s) => { first = s; } });
  assert.equal(first, "The deploy finished at three.");
  assert.equal(r!.text, "The deploy finished at three. Two checks failed and I am fixing them now.");
});

test("openrouter provider: maxTokens becomes max_tokens in the request body; chat calls without it send none", async () => {
  const bodies: any[] = [];
  const fetchImpl = (async (_u: string, init: any) => {
    bodies.push(JSON.parse(init.body));
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as unknown as typeof fetch;
  const p = createOpenRouterProvider(baseCfg({}), fetchImpl, { backoffMs: 1 });
  for await (const _ of p.stream({ model: "x/y", messages: [{ role: "user", content: "hi" }], tools: [], pinModel: true, noReasoning: true, maxTokens: 1500 })) { /* drain */ }
  for await (const _ of p.stream({ model: "x/y", messages: [{ role: "user", content: "hi" }], tools: [], pinModel: true })) { /* drain */ }
  assert.equal(bodies[0].max_tokens, 1500);
  assert.deepEqual(bodies[0].reasoning, { enabled: false });
  assert.equal("max_tokens" in bodies[1], false);
});

test("openingSentence: a very short opener waits and goes out joined with the next sentence (TTS pads lone short lines)", () => {
  assert.equal(openingSentence("Your day's set. Lunch with Sam is at twelve thirty. The")?.said, "Your day's set. Lunch with Sam is at twelve thirty.");
  assert.equal(openingSentence("Your day's set. Lunch"), undefined, "the joined sentence is not finished yet");
  assert.equal(openingSentence("You've got three things today. The")?.said, "You've got three things today.", "30 characters goes out alone");
});
