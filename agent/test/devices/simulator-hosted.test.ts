// iOS Simulator for web users: which Mac a job goes to, waiting for its answer, and the honest "needs the Mac app" state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHostedSimulatorTool, devicesFromList, feedSimJob, hostedSimRouterFor, MSG_WEB_NO_HOST, runOnHost, setHostedSimulator, simHostFor } from "../../src/devices/simulator-hosted.ts";
import type { SimHost } from "../../src/devices/simulator-hosted.ts";
import { hostedSimStatus } from "../../src/gateway/simulator.ts";

const mac = (id: string, online = true) => ({ id, name: `Mac ${id}`, os: "mac", kind: "desktop", online });

function hub(devs: Record<string, ReturnType<typeof mac>[]>) {
  const jobs: { owner: string; job: Record<string, unknown>; id: string }[] = [];
  return {
    jobs,
    devices: (owner: string) => devs[owner] ?? [],
    enqueue: (owner: string, job: Record<string, unknown>) => { const id = `j${jobs.length + 1}`; jobs.push({ owner, job, id }); return { ...job, id, owner } as never; },
  };
}

test("the user's own Mac wins; only admins fall back to the shared build host", () => {
  const h = hub({ u1: [mac("m1")], owner: [mac("shared")] }) as never;
  assert.equal(simHostFor(h, { userId: "u1", admin: false, sharedOwner: "owner" })?.mac.id, "m1");
  assert.equal(simHostFor(h, { userId: "u2", admin: false, sharedOwner: "owner" }), undefined, "a non-admin never reaches the shared Mac");
  const s = simHostFor(h, { userId: "u2", admin: true, sharedOwner: "owner" });
  assert.equal(s?.shared, true);
  assert.equal(simHostFor(h, { userId: "u2", admin: true }), undefined);
});

test("a job is enqueued for the host Mac and its screenshot comes back in the same call", async () => {
  const h = hub({ u1: [mac("m1")] });
  const host: SimHost = { owner: "u1", mac: { id: "m1", name: "Mac m1", online: true }, shared: false };
  const p = runOnHost(h as never, host, { sessionId: "s1", action: "screenshot", args: { name: "iPhone 16" } }, { timeoutMs: 2000 });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.jobs.length, 1);
  assert.deepEqual((h.jobs[0].job as { simulator: unknown }).simulator, { action: "screenshot", args: { name: "iPhone 16" } });
  const img = "data:image/jpeg;base64,AAAA";
  assert.ok(feedSimJob(h.jobs[0].id, [{ type: "toolEnd", receiptId: "sim", tool: "simulator", ok: true, preview: "saved", images: [img] }, { type: "notice", level: "info", text: "Screenshot taken" }], true));
  const r = await p;
  assert.equal(r.ok, true);
  assert.deepEqual(r.images, [img]);
  assert.match(r.output, /Screenshot taken/);
  assert.equal(feedSimJob("unknown", [], true), false);
});

test("erase is never sent from the web; install never runs on the shared host; an offline Mac is said plainly", async () => {
  const h = hub({});
  const own: SimHost = { owner: "u", mac: { id: "m", name: "Studio", online: true }, shared: false };
  assert.match((await runOnHost(h as never, own, { sessionId: "s", action: "erase", args: {} })).output, /never sent from the web/);
  assert.match((await runOnHost(h as never, { ...own, shared: true }, { sessionId: "s", action: "install", args: {} })).output, /own Mac/);
  assert.match((await runOnHost(h as never, { ...own, mac: { ...own.mac, online: false } }, { sessionId: "s", action: "boot", args: {} })).output, /Studio.*offline/);
  assert.equal(h.jobs.length, 0);
});

test("with no Mac, the tool and the tab say it needs the Daebot Mac app", async () => {
  setHostedSimulator(undefined);
  const tool = createHostedSimulatorTool(hostedSimRouterFor({ userId: "u", admin: false }));
  const r = await tool.run({ action: "list" }, { cwd: "/", sessionId: "s" } as never);
  assert.equal(r.ok, false);
  assert.equal(r.output, MSG_WEB_NO_HOST);
  const st = await hostedSimStatus("s", { host: () => undefined } as never);
  assert.equal(st.available, false);
  assert.equal(st.hosted, true);
  assert.match(String(st.note), /Mac app/);
});

test("devices parse from the Mac's list output", () => {
  const out = devicesFromList("12345678-1234-1234-1234-123456789ABC  Booted  iPhone 16 Pro  iOS-18-2\nnoise\n");
  assert.deepEqual(out, [{ udid: "12345678-1234-1234-1234-123456789ABC", state: "Booted", name: "iPhone 16 Pro", runtime: "iOS-18-2" }]);
});
