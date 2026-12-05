import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorkflowsApi, createWorkflowHooks } from "../../src/gateway/workflows.ts";
import { WorkflowHub } from "../../src/workflows/store.ts";
import { WorkflowService, CAPS } from "../../src/workflows/service.ts";
import { createWorkflowTool } from "../../src/tools/workflow.ts";
import { hostedToolAllowed } from "../../src/hosted.ts";
import type { MindClient } from "../../src/types.ts";

const SECRET = "z".repeat(40);
const mind = (calls: unknown[]): MindClient => ({
  context: async () => "", query: async (q) => { calls.push(q); return "ok"; },
  remember: async (a) => { calls.push(a); return "{\"id\":\"d1\"}"; }, call: async (t, a) => { calls.push([t, a]); return "{}"; },
});
function rig() {
  const hub = new WorkflowHub({ dir: mkdtempSync(join(tmpdir(), "wfg-")), secretKey: SECRET });
  const calls: Record<string, unknown[]> = { a: [], b: [] };
  const svc = { a: new WorkflowService({ hub, owner: "u_aaaaaaaaaaaaaaaaaaaaaaaa", mind: () => mind(calls.a), caps: async () => CAPS.standard }), b: new WorkflowService({ hub, owner: "u_bbbbbbbbbbbbbbbbbbbbbbbb", mind: () => mind(calls.b), caps: async () => CAPS.standard }) };
  const call = async (who: "a" | "b", method: string, path: string, body?: unknown) => {
    const api = createWorkflowsApi({ service: svc[who], readJson: async () => (body ?? {}) as Record<string, unknown>, sendJson: (res: any, s, b) => { res.status = s; res.body = b; } });
    const res: any = { on() {}, writableEnded: false };
    const handled = await api.handle({} as any, res, path, method);
    return { handled, status: res.status as number, body: res.body as any };
  };
  return { hub, svc, call, calls };
}

test("routes: create from a template, read it as a graph, run it, see the run — on the caller's own workspace only", async () => {
  const { call, calls } = rig();
  const c = await call("a", "POST", "/ws/workflows", { from_template: "weekly-report-to-mind", name: "my-report" });
  assert.equal(c.status, 201);
  const g = await call("a", "GET", "/ws/workflows/wf/my-report");
  assert.equal(g.status, 200);
  assert.ok(g.body.def.nodes.every((n: any) => Number.isFinite(n.x) && Number.isFinite(n.y)), "laid out for the canvas");
  const r = await call("a", "POST", "/ws/workflows/wf/my-report/run", {});
  assert.equal(r.body.run.status, "ok");
  assert.ok(calls.a.length >= 2);
  // B: nothing there, cannot read, run, approve, enable or delete A's.
  assert.equal((await call("b", "GET", "/ws/workflows")).body.workflows.length, 0);
  for (const [m, p] of [["GET", "/ws/workflows/wf/my-report"], ["POST", "/ws/workflows/wf/my-report/run"], ["POST", "/ws/workflows/wf/my-report/approve"], ["POST", "/ws/workflows/wf/my-report/enable"]] as const) {
    const x = await call("b", m, p, { hash: "", on: true });
    assert.ok([400, 404, 409].includes(x.status), `${m} ${p} -> ${x.status}`);
  }
  assert.equal((await call("b", "DELETE", "/ws/workflows/wf/my-report")).status, 404);
  assert.equal(calls.b.length, 0);
  assert.equal((await call("a", "GET", "/ws/workflows")).body.workflows.length, 1, "A's workflow is still there");
});

test("routes: credentials are write-only (names come back, values never do)", async () => {
  const { call } = rig();
  assert.equal((await call("a", "PUT", "/ws/workflows/credentials/api_key", { value: "VERY-SECRET-9" })).status, 200);
  const l = await call("a", "GET", "/ws/workflows/credentials");
  assert.deepEqual(l.body.credentials.map((c: any) => c.name), ["api_key"]);
  assert.doesNotMatch(JSON.stringify(l.body), /VERY-SECRET-9/);
  assert.deepEqual((await call("b", "GET", "/ws/workflows/credentials")).body.credentials, []);
  assert.equal((await call("a", "PUT", "/ws/workflows/credentials/Bad-Name", { value: "x" })).status, 404);
});

test("webhook: right secret + enabled starts the owner's run; unknown id, wrong secret and disabled all look the same", async () => {
  const { hub, svc, calls } = rig();
  const s = await svc.a.save({ name: "inbox-hook", trigger: { type: "webhook" }, nodes: [{ id: "h", type: "trigger" }, { id: "save", type: "mind_remember", params: { title: "{{h.body.title}}", content: "{{h.body}}" } }], edges: [{ from: "h", to: "save" }] });
  assert.ok(s.ok);
  const [, , , id, secret] = s.ok ? s.view.webhookPath!.split("/") : [];
  const sent: { status: number; body: any }[] = [];
  const hook = createWorkflowHooks({
    hub: () => hub, serviceFor: (o) => (o === svc.a.owner ? svc.a : o === svc.b.owner ? svc.b : undefined),
    readBody: async () => Buffer.from(JSON.stringify({ title: "From Zapier", x: 1 })),
    sendJson: (_r, status, body) => { sent.push({ status, body }); }, clientIp: () => "1.2.3.4",
  });
  const res: any = { setHeader() {} };
  const post = { method: "POST", headers: {} } as any;
  await hook(post, res, id, secret);
  assert.equal(sent.at(-1)!.status, 404, "disabled: not found");
  await svc.a.setEnabled("inbox-hook", true);
  await hook(post, res, id, "wrong-secret-wrong-secret");
  assert.equal(sent.at(-1)!.status, 404);
  await hook(post, res, "wf_000000000000", secret);
  assert.equal(sent.at(-1)!.status, 404);
  await hook({ method: "GET", headers: {} } as any, res, id, secret);
  assert.equal(sent.at(-1)!.status, 405);
  await hook(post, res, id, secret);
  assert.equal(sent.at(-1)!.status, 202);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal((calls.a[0] as any).title, "From Zapier");
  assert.equal(calls.b.length, 0);
});

test("tool: hosted-allowed, read actions are reads, it can build and run but has no way to approve or store a credential", async () => {
  assert.equal(hostedToolAllowed("workflow"), true);
  const { svc, calls } = rig();
  const tool = createWorkflowTool({ service: () => svc.a });
  assert.equal(tool.classFor!({ action: "list" }), "read");
  assert.equal(tool.classFor!({ action: "save" }), "write");
  const props = Object.keys((tool.spec.parameters as any).properties);
  assert.ok(!props.includes("approve") && !props.includes("value") && !props.includes("hash"));
  assert.ok(!((tool.spec.parameters as any).properties.action.enum as string[]).some((a) => /approve|credential_set|set_credential/.test(a)));
  const ctx = { cwd: "/", sessionId: "s1" } as any;
  const saved = await tool.run({ action: "save", workflow: { name: "mailer", trigger: { type: "manual" }, nodes: [{ id: "s", type: "trigger" }, { id: "m", type: "mind_email", params: { action: "send", args: { to: "x@y.z" } } }], edges: [{ from: "s", to: "m" }] } }, ctx);
  assert.equal(saved.ok, true);
  assert.match(saved.output, /approve them in Workspace > Workflows/);
  const ran = await tool.run({ action: "run", name: "mailer" }, ctx);
  assert.match(ran.output, /BLOCKED/);
  assert.equal(calls.a.length, 0, "the send never ran");
  const en = await tool.run({ action: "enable", name: "mailer" }, ctx);
  assert.equal(en.ok, false);
  const t = await tool.run({ action: "save", from_template: "email-triage-digest" }, ctx);
  assert.equal(t.ok, true, t.output);
  const l = await tool.run({ action: "list" }, ctx);
  assert.match(l.output, /email-triage-digest/);
  assert.match(l.output, /WAITING FOR USER APPROVAL/);
});
