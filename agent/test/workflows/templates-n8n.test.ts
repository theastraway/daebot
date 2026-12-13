// Workspace > Workflows, Dec 13 2026: rich templates with "Use this" inputs, test runs that never act outside Daebot, compact lists,
// {{today}}, mind_query steps that have MIND write the answer, failure alerts, and Import from n8n.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseWorkflow, sensitiveNodes, type WorkflowDef } from "../../src/workflows/model.ts";
import { runWorkflow, todayIn, answers } from "../../src/workflows/engine.ts";
import { WorkflowHub } from "../../src/workflows/store.ts";
import { WorkflowService, CAPS, triggerWords, usesOf } from "../../src/workflows/service.ts";
import { TEMPLATES, TEMPLATE_META, applyInputs, templateNamed } from "../../src/workflows/templates.ts";
import { fromN8n, scheduleCron, expr } from "../../src/workflows/n8n.ts";
import { createWorkflowsApi } from "../../src/gateway/workflows.ts";
import type { MindClient } from "../../src/types.ts";

const SECRET = "x".repeat(40);

function fakeMind() {
  const calls: { kind: string; args: any; opts?: any }[] = [];
  const mind: MindClient = {
    context: async () => "",
    query: async (q, o) => { calls.push({ kind: "query", args: q, opts: o }); return `written: ${q.slice(0, 30)}`; },
    remember: async (a) => { calls.push({ kind: "remember", args: a }); return JSON.stringify({ id: "doc-1" }); },
    call: async (tool, args) => {
      calls.push({ kind: tool, args });
      if (tool === "mind_email") return JSON.stringify({ messages: [{ from_name: "Ann", from_email: "ann@x.com", subject: "Contract", preview: "Can you sign" }, { from_name: "Bo", from_email: "bo@y.com", subject: "Lunch", preview: "Friday?" }] });
      if (tool === "mind_life" && args.action === "calendar") return JSON.stringify({ events: [{ title: "Call with Ann", start_time: "2026-12-14T10:00", end_time: "2026-12-14T10:30" }] });
      if (tool === "mind_life") return JSON.stringify({ items: [{ title: "Ship workflows", priority: "high" }], total: 1 });
      if (tool === "mind_crm") return JSON.stringify({ contacts: [{ name: "Cy", company: "Z", email: "c@z.com", stage: "new" }], total: 1 });
      if (tool === "mind_automate") return JSON.stringify([{ id: "a1", display_name: "Morning AI task", enabled: true, interval: "daily", last_status: "success" }]);
      return JSON.stringify({ ok: true });
    },
    rest: async (r) => { calls.push({ kind: "rest", args: r }); return { id: "n1" }; },
  } as MindClient;
  return { mind, calls };
}

const svcOf = (mind?: MindClient) => new WorkflowService({ hub: new WorkflowHub({ dir: mkdtempSync(join(tmpdir(), "wft-")), secretKey: SECRET }), owner: "u_test", mind: () => mind, caps: async () => CAPS.unlimited });

test("every template has its card metadata, parses, and its inputs exist", () => {
  assert.ok(TEMPLATES.length >= 11);
  for (const t of TEMPLATES) {
    const m = TEMPLATE_META[t.name];
    assert.ok(m, `${t.name} has metadata`);
    assert.ok(parseWorkflow(t).ok, t.name);
    for (const inp of m.inputs) if (inp.target !== "trigger.time") assert.ok(t.nodes.some((n) => n.id === inp.target.split(".")[0]), `${t.name}: input ${inp.key} targets a node`);
    if (t.trigger.type === "webhook") assert.ok(m.sampleInput, `${t.name} has a sample body for a test run`);
  }
  for (const n of ["daily-briefing", "meeting-prep", "lead-follow-up", "social-post-draft", "webhook-to-crm", "weekly-mind-digest"]) assert.ok(templateNamed(n), n);
});

test("applyInputs: a time moves the schedule, a url and phrase land in their steps, bad values are refused in words", () => {
  const brief = applyInputs(templateNamed("daily-briefing")!, { time: "06:45" });
  assert.ok(brief.ok); assert.equal(brief.ok && brief.workflow.trigger.cron, "45 6 * * 1-5");
  const w = applyInputs(templateNamed("url-watch")!, { url: "https://status.example.org/", phrase: "outage" });
  assert.ok(w.ok);
  if (w.ok) { assert.equal(w.workflow.nodes.find((n) => n.id === "fetch")!.params.url, "https://status.example.org/"); assert.equal(w.workflow.nodes.find((n) => n.id === "match")!.params.right, "outage"); }
  assert.equal(templateNamed("url-watch")!.nodes.find((n) => n.id === "fetch")!.params.url, "https://example.com/", "the template itself is untouched");
  const bad = applyInputs(templateNamed("url-watch")!, { url: "http://x" });
  assert.ok(!bad.ok && /https/.test(bad.error));
  assert.ok(!applyInputs(templateNamed("daily-briefing")!, { time: "25:00" }).ok);
});

test("daily-briefing runs end to end: compact lists, {{today}}, and MIND writes the briefing with instructions", async () => {
  const { mind, calls } = fakeMind();
  const t = templateNamed("daily-briefing")!;
  const r = await runWorkflow(t, { mind, now: () => Date.parse("2026-12-14T12:30:00Z") }, { source: "manual", approved: false });
  assert.equal(r.status, "ok", r.error);
  const cal = calls.find((c) => c.kind === "mind_life" && c.args.action === "calendar")!;
  assert.deepEqual(cal.args, { start_date: "2026-12-14", end_date: "2026-12-14", action: "calendar" });
  const q = calls.find((c) => c.kind === "query")!;
  assert.match(q.args, /- Ann <ann@x\.com>: Contract — Can you sign/);
  assert.match(q.args, /Call with Ann/);
  assert.match(q.args, /Ship workflows \(priority high\)/);
  assert.equal(q.opts.answer, true);
  assert.match(q.opts.instructions, /morning briefing/);
  const saved = calls.find((c) => c.kind === "remember")!;
  assert.equal(saved.args.title, "Daily briefing 2026-12-14");
  assert.equal(r.steps.find((s) => s.id === "brief")!.name, "Write the briefing");
});

test("text list: max, empty text, and a list nested in an object", async () => {
  const def = { name: "l", trigger: { type: "manual" }, nodes: [{ id: "s", type: "trigger", params: {} }, { id: "a", type: "set", params: { fields: { rows: [{ n: 1 }, { n: 2 }, { n: 3 }], none: [] } } }, { id: "b", type: "text", params: { list: "{{a.rows}}", item: "#{{item.n}}", max: 2 } }, { id: "c", type: "text", params: { list: "{{a.none}}", empty: "nothing" } }, { id: "d", type: "text", params: { list: "{{a}}", item: "{{item.n}}" } }], edges: [{ from: "s", to: "a" }, { from: "a", to: "b" }, { from: "a", to: "c" }, { from: "a", to: "d" }] } as WorkflowDef;
  assert.ok(parseWorkflow(def).ok);
  const r = await runWorkflow(def, {}, { source: "manual", approved: true });
  assert.equal(r.status, "ok", r.error);
  assert.match(r.steps.find((s) => s.id === "b")!.preview!, /"text":"#1\\n#2"/);
  assert.match(r.steps.find((s) => s.id === "c")!.preview!, /nothing/);
  assert.match(r.steps.find((s) => s.id === "d")!.preview!, /1\\n2\\n3/);
  assert.ok(!parseWorkflow({ ...def, nodes: [...def.nodes, { id: "e", type: "text", params: {} }], edges: [...def.edges, { from: "a", to: "e" }] }).ok, "a text step needs template or list");
});

test("a test run never does an outward step: the post is shown, not made, and needs no approval", async () => {
  const { mind, calls } = fakeMind();
  const t = templateNamed("social-post-draft")!;
  assert.equal(sensitiveNodes(t).length, 1);
  const blocked = await runWorkflow(t, { mind }, { source: "manual", approved: false });
  assert.equal(blocked.status, "blocked");
  const r = await runWorkflow(t, { mind }, { source: "test", approved: false, dryRun: true });
  assert.equal(r.status, "ok", r.error);
  assert.equal(r.dryRun, true);
  const post = r.steps.find((s) => s.id === "post")!;
  assert.equal(post.dry, true);
  assert.match(post.preview!, /Test run: not done\. It would post/);
  assert.match(r.steps.find((s) => s.id === "save")!.preview!, /Test run: not done\. It would save this in your MIND/);
  assert.match(post.preview!, /written: What have I worked on/);
  assert.ok(!calls.some((c) => c.kind === "mind_social"), "nothing was posted");
  assert.ok(!calls.some((c) => c.kind === "remember"), "a test run saves nothing either");
  assert.ok(calls.some((c) => c.kind === "query"), "reads (MIND writing the draft) run for real");
});

test("answers(): instructions mean MIND writes; answer:false keeps retrieval; {{today}} follows the trigger's time zone", () => {
  assert.equal(answers({ id: "q", type: "mind_query", params: { query: "x", instructions: "write" } }), true);
  assert.equal(answers({ id: "q", type: "mind_query", params: { query: "x", instructions: "write", answer: false } }), false);
  assert.equal(answers({ id: "q", type: "mind_query", params: { query: "x" } }), false);
  assert.equal(answers({ id: "q", type: "mind_query", params: { query: "x", answer: true } }), true);
  assert.equal(todayIn("America/New_York", Date.parse("2026-12-14T03:00:00Z")), "2026-12-13");
  assert.equal(todayIn("Europe/Berlin", Date.parse("2026-12-14T03:00:00Z")), "2026-12-14");
});

test("service: Use this with inputs, plain-words schedule, uses, test runs, and a failure alert to the user's MIND", async () => {
  const { mind, calls } = fakeMind();
  const svc = svcOf(mind);
  const r = await svc.saveFromTemplate("daily-briefing", { name: "my-brief", inputs: { time: "07:00" } });
  assert.ok(r.ok, !r.ok ? r.errors.join() : "");
  const v = svc.get("my-brief")!.view;
  assert.equal(v.schedule, "every weekday at 7:00 AM New York");
  assert.deepEqual(v.uses.sort(), ["calendar", "email", "life", "mind"]);
  assert.equal(triggerWords({ type: "webhook" }), "when its webhook URL is called");
  assert.deepEqual(usesOf(templateNamed("url-watch")!).sort(), ["mind", "web"]);
  const tr = await svc.run("my-brief", { source: "manual", test: true });
  assert.equal(tr.source, "test"); assert.equal(tr.dryRun, true); assert.equal(tr.status, "ok");
  assert.equal(svc.get("my-brief")!.view.lastRun?.test, true);
  const tpl = svc.templates().find((t) => t.name === "daily-briefing")!;
  assert.equal(tpl.title, "Daily briefing"); assert.ok(tpl.needs.includes("email")); assert.equal(tpl.inputs[0].kind, "time"); assert.ok(tpl.steps.includes("Write the briefing"));
  // A scheduled run that fails posts ONE notification to the user's own MIND.
  const failing = { ...mind, call: async () => { throw new Error("mailbox not connected"); } } as MindClient;
  const svc2 = svcOf(failing);
  await svc2.saveFromTemplate("email-triage-digest", {});
  const fr = await svc2.run("email-triage-digest", { source: "schedule" });
  assert.equal(fr.status, "error");
  await new Promise((res) => setTimeout(res, 10));
  const note = calls.find((c) => c.kind === "rest" && c.args.path === "/notifications");
  assert.ok(note, "a notification was posted");
  assert.match(note!.args.body.title, /email-triage-digest failed/);
  assert.match(note!.args.body.dedupe_key, /^daebot-wf-fail:u_test:email-triage-digest:\d{4}-\d{2}-\d{2}$/);
  const before = calls.filter((c) => c.kind === "rest").length;
  await svc2.run("email-triage-digest", { source: "manual" });
  await new Promise((res) => setTimeout(res, 10));
  assert.equal(calls.filter((c) => c.kind === "rest").length, before, "a run by hand that fails shows in the tab, no notification");
  assert.deepEqual((await svc.mindAutomations()).map((a) => [a.id, a.name, a.enabled]), [["a1", "Morning AI task", true]]);
});

test("Import from n8n: schedule, http, if, set and wait carry over; code and Slack are listed plainly", () => {
  const n8n = {
    name: "Morning status check",
    nodes: [
      { name: "Every morning", type: "n8n-nodes-base.scheduleTrigger", parameters: { rule: { interval: [{ field: "days", triggerAtHour: 8, triggerAtMinute: 15 }] } }, position: [0, 0] },
      { name: "Get status", type: "n8n-nodes-base.httpRequest", parameters: { url: "https://status.example.com/api.json", method: "GET" }, position: [200, 0] },
      { name: "Is it down?", type: "n8n-nodes-base.if", parameters: { conditions: { conditions: [{ leftValue: "={{ $json.status }}", rightValue: "down", operator: { operation: "equals" } }] } }, position: [400, 0] },
      { name: "Shape", type: "n8n-nodes-base.set", parameters: { assignments: { assignments: [{ name: "msg", value: "=Down at {{ $now }}: {{ $('Get status').item.json.detail }}" }] } }, position: [600, 0] },
      { name: "Pause", type: "n8n-nodes-base.wait", parameters: { amount: 2, unit: "seconds" }, position: [800, 0] },
      { name: "Tell Slack", type: "n8n-nodes-base.slack", parameters: {}, position: [1000, 0] },
      { name: "Code", type: "n8n-nodes-base.code", parameters: { jsCode: "return items" }, position: [600, 200] },
      { name: "Note", type: "n8n-nodes-base.stickyNote", parameters: {}, position: [0, 400] },
    ],
    connections: {
      "Every morning": { main: [[{ node: "Get status", type: "main", index: 0 }]] },
      "Get status": { main: [[{ node: "Is it down?", type: "main", index: 0 }]] },
      "Is it down?": { main: [[{ node: "Shape", type: "main", index: 0 }], [{ node: "Code", type: "main", index: 0 }]] },
      "Shape": { main: [[{ node: "Pause", type: "main", index: 0 }]] },
      "Pause": { main: [[{ node: "Tell Slack", type: "main", index: 0 }]] },
    },
    settings: { timezone: "Europe/London" },
  };
  const r = fromN8n(JSON.stringify(n8n));
  assert.ok(r.ok, (r.errors ?? []).join("; "));
  const w = r.workflow!;
  assert.equal(w.name, "morning-status-check");
  assert.deepEqual(w.trigger, { type: "schedule", cron: "15 8 * * *", tz: "Europe/London" });
  const by = (id: string) => w.nodes.find((n) => n.id === id)!;
  assert.equal(by("get_status").type, "http_request");
  assert.deepEqual(by("is_it_down").params, { left: "{{get_status.status}}", op: "equals", right: "down" });
  assert.equal((by("shape").params.fields as any).msg, "Down at {{now}}: {{get_status.detail}}");
  assert.equal(by("pause").params.seconds, 2);
  assert.ok(w.edges.some((e) => e.from === "is_it_down" && e.to === "shape" && e.when === "true"));
  assert.ok(w.edges.some((e) => e.from === "is_it_down" && e.to === "code" && e.when === "false"));
  assert.deepEqual(r.unsupported.map((u) => u.name).sort(), ["Code", "Tell Slack"]);
  assert.equal(by("tell_slack").type, "text");
  assert.ok(!w.nodes.some((n) => /note/i.test(n.id)), "sticky notes are dropped");
});

test("n8n: no trigger means a manual start; bad JSON and non-workflows are refused in words; cron and expressions", () => {
  const r = fromN8n({ nodes: [{ name: "Fetch", type: "n8n-nodes-base.httpRequest", parameters: { url: "https://a.example/x" } }], connections: {} });
  assert.ok(r.ok); assert.equal(r.workflow!.trigger.type, "manual"); assert.ok(r.workflow!.edges.some((e) => e.from === "start" && e.to === "fetch"));
  assert.match(fromN8n("not json").errors![0], /not JSON/);
  assert.match(fromN8n({ hello: 1 }).errors![0], /n8n workflow/);
  assert.equal(scheduleCron("scheduleTrigger", { rule: { interval: [{ field: "cronExpression", expression: "0 30 9 * * 1-5" }] } }), "30 9 * * 1-5");
  assert.equal(scheduleCron("scheduleTrigger", { rule: { interval: [{ field: "weeks", triggerAtDay: [1, 3], triggerAtHour: 9 }] } }), "0 9 * * 1,3");
  assert.equal(scheduleCron("cron", { triggerTimes: { item: [{ mode: "everyDay", hour: 6, minute: 5 }] } }), "5 6 * * *");
  assert.equal(expr("={{ $json.items.length }}", "a", new Map()).value, "{{a.items.length}}");
  assert.equal(expr("={{ $items().map(x => x) }}", "a", new Map()).lossy, true);
  const hook = fromN8n({ nodes: [{ name: "Hook", type: "n8n-nodes-base.webhook", parameters: {} }, { name: "Echo", type: "n8n-nodes-base.set", parameters: { values: { string: [{ name: "t", value: "={{ $json.body.title }}" }] } } }], connections: { Hook: { main: [[{ node: "Echo" }]] } } });
  assert.ok(hook.ok); assert.equal(hook.workflow!.trigger.type, "webhook"); assert.equal((hook.workflow!.nodes[1].params.fields as any).t, "{{hook.body.title}}");
});

test("gateway: from_template with inputs, test runs, all runs, import-n8n (not saved) and MIND automations", async () => {
  const { mind } = fakeMind();
  const svc = svcOf(mind);
  const api = createWorkflowsApi({ service: svc, readJson: async (req: any) => req.body ?? {}, sendJson: (res: any, status, body) => { res.status = status; res.body = body; } });
  const call = async (method: string, path: string, body?: unknown) => { const req: any = { method, url: path, body }; const res: any = { on() {}, writableEnded: false }; await api.handle(req, res, path.split("?")[0], method); return res; };
  let r = await call("POST", "/ws/workflows", { from_template: "url-watch", name: "status-watch", inputs: { url: "https://status.example.org/", phrase: "down" } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.workflow.schedule, "every hour, on the hour");
  r = await call("POST", "/ws/workflows", { from_template: "url-watch", inputs: { url: "ftp://x" } });
  assert.equal(r.status, 400);
  r = await call("POST", "/ws/workflows", { from_template: "webhook-to-crm" });
  assert.equal(r.status, 201);
  r = await call("POST", "/ws/workflows/wf/webhook-to-crm/run", { test: true, input: TEMPLATE_META["webhook-to-crm"].sampleInput });
  assert.equal(r.body.run.status, "ok", JSON.stringify(r.body.run));
  assert.equal(r.body.run.source, "test");
  r = await call("GET", "/ws/workflows/runs?limit=5");
  assert.equal(r.body.runs.length, 1);
  r = await call("POST", "/ws/workflows/import-n8n", { n8n: { name: "x", nodes: [{ name: "Go", type: "n8n-nodes-base.manualTrigger" }], connections: {} } });
  assert.equal(r.status, 400, "a lone trigger has no steps: refused in words");
  r = await call("POST", "/ws/workflows/import-n8n", { n8n: { name: "Ping", nodes: [{ name: "Go", type: "n8n-nodes-base.manualTrigger" }, { name: "Ping", type: "n8n-nodes-base.httpRequest", parameters: { url: "https://a.example/" } }], connections: { Go: { main: [[{ node: "Ping" }]] } } } });
  assert.equal(r.status, 200); assert.equal(r.body.workflow.name, "ping");
  assert.equal(svc.list().length, 2, "import does not save");
  r = await call("GET", "/ws/workflows/mind-automations");
  assert.equal(r.body.automations[0].name, "Morning AI task");
  r = await call("GET", "/ws/workflows");
  assert.ok(r.body.templates.find((t: any) => t.name === "webhook-to-crm").sampleInput);
});
