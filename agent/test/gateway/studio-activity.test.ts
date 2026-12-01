import { test } from "node:test";
import assert from "node:assert/strict";
import { startGateway } from "../../src/gateway/index.ts";
import type { AgentEvent, AgentSession, Runtime } from "../../src/types.ts";
import { auth, http, tmpStatic } from "./helpers.ts";

/** A runtime whose turn calls one tool, reports its tokens, then waits until the test lets it finish. */
function heldRuntime(release: Promise<void>): Runtime {
  return {
    async openSession(o: { surface: string; resumeId?: string }) {
      const s: AgentSession = {
        id: o.resumeId ?? "s-act", surface: o.surface, violations: () => [], close: async () => {},
        async *send() {
          // The loop's order: the model call's usage, then the tool it asked for.
          yield { type: "usage", usage: { promptTokens: 32_000, completionTokens: 100, costUsd: 0.001 }, totalCostUsd: 0.001 } as AgentEvent;
          yield { type: "toolStart", receiptId: "c1", tool: "web_fetch", args: { url: "https://acme.com/pricing?token=SECRET123#x" } } as AgentEvent;
          await release;
          yield { type: "done", finalText: "ok" } as AgentEvent;
        },
      };
      return s;
    },
    listSessions: () => [],
  } as unknown as Runtime;
}

const until = async <T>(f: () => Promise<T | undefined>, ms = 3000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) { const v = await f(); if (v !== undefined) return v; if (Date.now() > end) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 25)); }
};

test("GET /studio/live carries what each bot is doing now (one line, no query string) and its context left; it clears when the turn ends", async () => {
  let let_go!: () => void;
  const release = new Promise<void>((r) => { let_go = r; });
  const { dir } = tmpStatic();
  const gw = await startGateway({ runtime: heldRuntime(release), staticDir: dir, port: 0, token: "t".repeat(24), cfg: { contextWindow: 128_000 } } as never);
  try {
    const { sessionId } = JSON.parse((await http(gw.url, "POST", "/sessions", { headers: auth(gw.token), body: { surface: "web" } })).body);
    const sent = http(gw.url, "POST", `/sessions/${sessionId}/send`, { headers: auth(gw.token), body: { text: "check pricing" } });
    const live = async () => JSON.parse((await http(gw.url, "GET", "/studio/live", { headers: auth(gw.token) })).body);
    const act = await until(async () => { const a = (await live()).activity?.main; return a && a.contextLeft !== undefined ? a : undefined; });
    assert.equal(act.doing, "Reading acme.com/pricing");
    assert.equal(act.kind, "work");
    assert.equal(act.contextLeft, 75);
    assert.equal(act.contextWindow, 128_000);
    assert.ok(!JSON.stringify(act).includes("SECRET123"));
    const body = await live();
    assert.deepEqual(body.helpers, [], "the Live room's own fields are still there");
    let_go();
    await sent;
    await until(async () => ((await live()).activity?.main ? undefined : true));
  } finally { let_go(); await gw.close(); }
});
