// Queue "Send now" on the desktop when the session runs in MIND Cloud: one send with interrupt:true stops the cloud turn and runs the new
// message, and /abort answers only once the cloud turn has let go. (Nov 30 2026: an interrupt send only stopped a turn running on this computer.)
process.env.DAEBOT_BOTS_ENABLED = "1";
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostedRig, deskRig } from "./rig.ts";
import { parseSse } from "../gateway/helpers.ts";
import type { StreamEvent } from "../../src/types.ts";

function hangFirstTurn(provider: any) {
  let n = 0;
  provider.stream = async function* (req: { signal?: AbortSignal }): AsyncIterable<StreamEvent> {
    provider.requests.push({ model: "fake", messages: [], tools: [] });
    if (n++ === 0) {
      yield { type: "text", delta: "working in the cloud" } as StreamEvent;
      await new Promise<void>((r) => { if (req.signal?.aborted) r(); req.signal?.addEventListener("abort", () => r(), { once: true }); });
      return;
    }
    yield { type: "text", delta: "pong from the cloud" } as StreamEvent;
    yield { type: "done", usage: { promptTokens: 1, completionTokens: 1, costUsd: 0 }, finishReason: "stop" } as StreamEvent;
  };
}

test("desktop, MIND Cloud session: send with interrupt stops the running cloud turn and runs the new message", async () => {
  const hosted = await hostedRig({ script: [{ text: "unused" }] });
  hangFirstTurn(hosted.provider);
  const desk = await deskRig(hosted, hosted.keys.alice, { script: [{ text: "DESKTOP MODEL SHOULD NOT RUN" }] });
  try {
    const sid = JSON.parse((await desk.api("POST", "/sessions", { surface: "desktop", title: "cloud interrupt" })).body).sessionId;
    const first = desk.api("POST", `/sessions/${sid}/send`, { text: "a long job" });
    const t0 = Date.now();
    while (hosted.provider.requests.length === 0 && Date.now() - t0 < 10_000) await new Promise((r) => setTimeout(r, 25));
    await new Promise((r) => setTimeout(r, 200));
    const second = await desk.api("POST", `/sessions/${sid}/send`, { text: "replace it", interrupt: true });
    assert.equal(second.status, 200, second.body);
    assert.ok((parseSse(second.body) as any[]).some((e) => e.type === "text" && /pong from the cloud/.test(e.delta)), second.body);
    const firstEvs = parseSse((await first).body) as any[];
    assert.ok(firstEvs.at(-1)?.type === "done" || /aborted/i.test(firstEvs.at(-1)?.text ?? ""), JSON.stringify(firstEvs.at(-1))); // the stopped cloud turn closes
    assert.equal(desk.provider.requests.length, 0, "the computer's own model never ran");
  } finally { await desk.close(); await hosted.close(); }
});

test("desktop, MIND Cloud session: /abort answers idle once the cloud turn has let go, and the next send is accepted at once", async () => {
  const hosted = await hostedRig({ script: [{ text: "unused" }] });
  hangFirstTurn(hosted.provider);
  const desk = await deskRig(hosted, hosted.keys.alice, { script: [{ text: "DESKTOP MODEL SHOULD NOT RUN" }] });
  try {
    const sid = JSON.parse((await desk.api("POST", "/sessions", { surface: "desktop", title: "cloud abort" })).body).sessionId;
    const first = desk.api("POST", `/sessions/${sid}/send`, { text: "a long job" });
    const t0 = Date.now();
    while (hosted.provider.requests.length === 0 && Date.now() - t0 < 10_000) await new Promise((r) => setTimeout(r, 25));
    await new Promise((r) => setTimeout(r, 200));
    const ab = JSON.parse((await desk.api("POST", `/sessions/${sid}/abort`)).body);
    assert.deepEqual(ab, { aborted: true, idle: true });
    await first;
    const next = await desk.api("POST", `/sessions/${sid}/send`, { text: "next" });
    assert.equal(next.status, 200, next.body);
  } finally { await desk.close(); await hosted.close(); }
});
