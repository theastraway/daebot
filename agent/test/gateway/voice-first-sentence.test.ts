// /voice/tts rewrite mode: the writer's first sentence is voiced the moment it is complete; the rest follows in the same audio stream.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { createVoiceHandler, id3Length, isMp3 } from "../../src/gateway/voice.ts";

const P = { id: "u", username: "u", owner: false, tier: "staff" } as any;
const WRITTEN = "## Shipped\n\n- one `a/b.ts`\n- two\n- three https://x.y";

function call(h: ReturnType<typeof createVoiceHandler>, body: unknown) {
  const buf = Buffer.from(JSON.stringify(body));
  const req: any = Object.assign(Readable.from([buf]), { method: "POST", headers: { "content-type": "application/json" } });
  const out: { status?: number; headers?: any; chunks: string[]; firstWriteAt?: number } = { chunks: [] };
  const res: any = {
    headersSent: false, destroyed: false, once() {}, off() {},
    writeHead(s: number, hd: any) { out.status = s; out.headers = hd; this.headersSent = true; },
    write(c: Uint8Array) { out.firstWriteAt ??= Date.now(); out.chunks.push(Buffer.from(c).toString()); return true; },
    end(c?: any) { if (c) out.chunks.push(Buffer.from(c).toString()); },
  };
  return h(req, res, "/voice/tts", new URLSearchParams(), P).then(() => out);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("first sentence is voiced before the writer finishes; the rest is appended; words are never said twice", async () => {
  const inputs: string[] = [];
  let writerDoneAt = 0;
  const h = createVoiceHandler({
    baseUrl: "http://x/developer/v1", keyFor: () => "k",
    spoken: async (_p, _c, _t, _s, onFirst) => {
      await sleep(10);
      onFirst?.("The fix is live.");
      await sleep(150); // the writer is still going
      writerDoneAt = Date.now();
      return { text: "The fix is live. The steps are in the chat.", rewritten: true, first: "The fix is live." };
    },
    fetchImpl: (async (_u: string, init: any) => { const b = JSON.parse(init.body); inputs.push(b.input); return new Response(`[${b.input}]`, { status: 200 }); }) as unknown as typeof fetch,
  });
  const out = await call(h, { text: WRITTEN, rewrite: true });
  assert.equal(out.status, 200);
  assert.deepEqual(inputs, ["The fix is live.", "The steps are in the chat."]);
  assert.equal(out.chunks.join(""), "[The fix is live.][The steps are in the chat.]");
  assert.ok(out.firstWriteAt! < writerDoneAt, "audio started before the writer was done");
  assert.equal(decodeURIComponent(out.headers["x-daebot-spoken"]), "The fix is live.");
  assert.equal(out.headers["x-daebot-spoken-more"], "1");
  assert.equal(out.headers["x-daebot-rewritten"], "1");
});

test("a one-sentence reply is voiced once", async () => {
  const inputs: string[] = [];
  const h = createVoiceHandler({
    baseUrl: "http://x/developer/v1", keyFor: () => "k",
    spoken: async (_p, _c, _t, _s, onFirst) => { onFirst?.("The fix is live."); return { text: "The fix is live.", rewritten: true, first: "The fix is live." }; },
    fetchImpl: (async (_u: string, init: any) => { inputs.push(JSON.parse(init.body).input); return new Response("A", { status: 200 }); }) as unknown as typeof fetch,
  });
  const out = await call(h, { text: WRITTEN, rewrite: true });
  assert.deepEqual(inputs, ["The fix is live."]);
  assert.equal(out.chunks.join(""), "A");
});

test("if the quick start fails, the whole reply is voiced in one piece (nothing was played yet)", async () => {
  const inputs: string[] = [];
  const h = createVoiceHandler({
    baseUrl: "http://x/developer/v1", keyFor: () => "k",
    spoken: async (_p, _c, _t, _s, onFirst) => { onFirst?.("The fix is live."); await sleep(20); return { text: "The fix is live. The steps are in the chat.", rewritten: true }; },
    fetchImpl: (async (_u: string, init: any) => {
      const b = JSON.parse(init.body); inputs.push(b.input);
      return inputs.length === 1 ? new Response("busy", { status: 503 }) : new Response("ALL", { status: 200 });
    }) as unknown as typeof fetch,
  });
  const out = await call(h, { text: WRITTEN, rewrite: true });
  assert.equal(out.status, 200);
  assert.deepEqual(inputs, ["The fix is live.", "The fix is live. The steps are in the chat."]);
  assert.equal(out.chunks.join(""), "ALL");
  assert.equal(decodeURIComponent(out.headers["x-daebot-spoken"]), "The fix is live. The steps are in the chat.");
  assert.equal(out.headers["x-daebot-spoken-more"], undefined);
});

test("a non-mp3 voice (pcm, ulaw) is never split: no quick start callback", async () => {
  let got: unknown = "unset";
  const h = createVoiceHandler({
    baseUrl: "http://x/developer/v1", keyFor: () => "k",
    voiceOf: () => ({ outputFormat: "pcm_16000" }) as any,
    spoken: async (_p, _c, _t, _s, onFirst) => { got = onFirst; return { text: "One. Two three four.", rewritten: true }; },
    fetchImpl: (async () => new Response("X", { status: 200 })) as unknown as typeof fetch,
  });
  await call(h, { text: WRITTEN, rewrite: true, bot: "main" });
  assert.equal(got, undefined);
  assert.equal(isMp3(undefined), true);
  assert.equal(isMp3({ outputFormat: "mp3_44100_128" } as any), true);
  assert.equal(isMp3({ outputFormat: "ulaw_8000" } as any), false);
});

/** An mp3 body the way ElevenLabs sends it: an ID3 tag, then frames; delivered in small chunks so the tag is split. */
function id3Mp3(frames: string, chunk = 4): Response {
  const tag = Buffer.concat([Buffer.from("ID3"), Buffer.from([4, 0, 0, 0, 0, 0, 22]), Buffer.alloc(22, 0x20)]); // 10 + 22 bytes
  const all = Buffer.concat([tag, Buffer.from(frames)]);
  const parts: Buffer[] = [];
  for (let i = 0; i < all.length; i += chunk) parts.push(all.subarray(i, i + chunk));
  return new Response(new ReadableStream({ start(c) { for (const p of parts) c.enqueue(new Uint8Array(p)); c.close(); } }), { status: 200 });
}

test("the second mp3 part loses its ID3 tag (mid-stream it stops decoders); the first keeps it", async () => {
  let n = 0;
  const h = createVoiceHandler({
    baseUrl: "http://x/developer/v1", keyFor: () => "k",
    spoken: async (_p, _c, _t, _s, onFirst) => { onFirst?.("The fix is live."); await sleep(20); return { text: "The fix is live. The steps are in the chat.", rewritten: true }; },
    fetchImpl: (async (_u: string, init: any) => { void init; return id3Mp3(++n === 1 ? "FRAMES-ONE" : "FRAMES-TWO"); }) as unknown as typeof fetch,
  });
  const out = await call(h, { text: WRITTEN, rewrite: true });
  const all = out.chunks.join("");
  assert.ok(all.startsWith("ID3"), "the stream still begins with the first part's tag");
  assert.ok(all.endsWith("FRAMES-ONEFRAMES-TWO"), JSON.stringify(all.slice(-30)));
  assert.equal(all.split("ID3").length - 1, 1, "exactly one ID3 tag in the whole stream");
});

test("id3Length: tag size from the header; 0 without a tag; undefined until 10 bytes are in", () => {
  assert.equal(id3Length(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 22])), 32);
  assert.equal(id3Length(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 1, 0])), 138);
  assert.equal(id3Length(new Uint8Array([0xff, 0xfb, 0x90])), 0);
  assert.equal(id3Length(new Uint8Array([0x49, 0x44])), undefined);
  assert.equal(id3Length(new Uint8Array([0x49, 0x41])), 0);
});
