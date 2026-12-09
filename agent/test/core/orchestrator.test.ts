import { test } from "node:test";
import assert from "node:assert/strict";
import { createAgentSession, FAIL_SAME_BLOCK } from "../../src/loop.ts";
import { cleanAside, mergeSide, writeAside } from "../../src/orchestrator.ts";
import type { Tool } from "../../src/types.ts";
import { FakeKernel, FakeProvider, FakeSync, baseCfg, call, collect } from "./helpers.ts";

function session(rounds: ConstructorParameters<typeof FakeProvider>[0], tools: Tool[]) {
  const provider = new FakeProvider(rounds);
  const s = createAgentSession({
    id: "s1", surface: "headless", provider, kernel: new FakeKernel(), tools, sync: new FakeSync(),
    cfg: baseCfg(), cwd: process.cwd(), systemPrompt: "SYS", bootContext: "BOOT",
  });
  return { provider, s };
}

test("mergeSide: side events reach the reader while the turn is still waiting on a tool", async () => {
  const box = { q: [] as string[], wake: undefined as undefined | (() => void), closed: false };
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  async function* turn() { yield "a"; await gate; yield "b"; }
  const out: string[] = [];
  const run = (async () => { for await (const v of mergeSide(turn(), box)) { out.push(v); if (v === "aside") release(); } })();
  await new Promise((r) => setTimeout(r, 10));
  box.q.push("aside"); box.wake?.();
  await run;
  assert.deepEqual(out, ["a", "aside", "b"]);
  assert.equal(box.closed, true);
});

test("cleanAside strips markdown, receipts and quotes", () => {
  assert.equal(cleanAside('"**On it** - checking MIND✓c3 your calendar #c4 now."'), "On it - checking your calendar now.");
});

test("writeAside: a failing provider is no aside, never a thrown error", async () => {
  const p = new FakeProvider([() => { throw new Error("down"); }]);
  assert.equal(await writeAside({ provider: p, model: "m", botName: "Dae", events: [], kind: "ack", message: "hi" } as any), undefined);
});

test("loop guard: the same failure FAIL_SAME_BLOCK times switches the tool off for the rest of the turn", async () => {
  let runs = 0;
  const bad: Tool = { class: "read", spec: { name: "canvas_show", description: "x", parameters: { type: "object", properties: {} } }, async run() { runs++; return { ok: false, output: "content is required" }; } };
  const rounds = Array.from({ length: FAIL_SAME_BLOCK + 2 }, (_, i) => ({ calls: [call(`k${i}`, "canvas_show", { n: i })] }));
  const { s, provider } = session([...rounds, { text: "That did not work: the canvas needs content." }], [bad]);
  const ev = await collect(s.send("show it"));
  assert.equal(runs, FAIL_SAME_BLOCK, "calls after the block never reach the tool");
  assert.equal(ev.at(-1)?.type, "done");
  const all = provider.requests.at(-1)!.messages.map((m) => m.content).join("\n");
  assert.match(all, /switched off for the rest of this turn/);
});

test("steer: a message sent mid-turn reaches the model at its next step", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const slow: Tool = { class: "read", spec: { name: "mind_query", description: "x", parameters: { type: "object", properties: {} } }, async run() { await gate; return { ok: true, output: "found" }; } };
  const { s, provider } = session([{ calls: [call("a", "mind_query", { q: 1 })] }, { text: "Here it is, and yes, tomorrow works." }], [slow]);
  const run = collect(s.send("find the doc"));
  await new Promise((r) => setTimeout(r, 20));
  s.steer!("also, does tomorrow work?");
  release();
  const ev = await run;
  assert.equal(ev.at(-1)?.type, "done");
  const msgs = provider.requests[1].messages.filter((m) => m.role === "user").map((m) => m.content);
  assert.ok(msgs.some((m) => /New message from the user while you were working[\s\S]*does tomorrow work/.test(m)));
});
