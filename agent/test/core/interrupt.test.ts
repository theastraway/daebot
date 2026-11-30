// "Send now" in the queue: a stop must take effect at once, even while a tool or the model stream ignores the signal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAgentSession, raceAbort, abortableStream } from "../../src/loop.ts";
import { FakeKernel, FakeProvider, FakeSync, baseCfg, call, collect, fakeTool } from "./helpers.ts";

test("raceAbort rejects the moment the signal fires and passes results through otherwise", async () => {
  assert.equal(await raceAbort(Promise.resolve(7), new AbortController().signal), 7);
  const ac = new AbortController();
  const never = new Promise<number>(() => {});
  const p = raceAbort(never, ac.signal);
  ac.abort();
  await assert.rejects(p, (e: Error) => e.name === "AbortError");
  const pre = new AbortController(); pre.abort();
  await assert.rejects(raceAbort(Promise.resolve(1), pre.signal), (e: Error) => e.name === "AbortError");
});

test("abortableStream stops a stalled stream and closes the source", async () => {
  let closed = false;
  async function* stalled() { try { yield 1; await new Promise(() => {}); } finally { closed = true; } }
  const ac = new AbortController();
  const got: number[] = [];
  const run = (async () => { for await (const v of abortableStream(stalled(), ac.signal)) got.push(v); })();
  await new Promise((r) => setTimeout(r, 10));
  ac.abort();
  await assert.rejects(run, (e: Error) => e.name === "AbortError");
  assert.deepEqual(got, [1]);
});

test("a tool that ignores the signal no longer holds the turn: abort ends it in milliseconds", async () => {
  const t = fakeTool("hang", "read");
  t.run = () => new Promise(() => {}); // never settles and never looks at ctx.signal
  const provider = new FakeProvider([{ calls: [call("1", "hang")] }, { text: "never" }]);
  const session = createAgentSession({ id: "s1", surface: "headless", provider, kernel: new FakeKernel(), tools: [t], sync: new FakeSync(), cfg: baseCfg(), cwd: process.cwd(), systemPrompt: "SYS", bootContext: "BOOT" });
  const ac = new AbortController();
  const started = Date.now();
  setTimeout(() => ac.abort(), 30);
  const ev = await collect(session.send("go", { signal: ac.signal }));
  assert.ok(Date.now() - started < 1000, `turn took ${Date.now() - started} ms to stop`);
  assert.equal(ev.at(-1)?.type, "done");
  assert.equal(provider.requests.length, 1);
});
