// media_workflow: graph validation (cycles, missing inputs, unknown models, types), execution order, output wiring through the real
// image_generate and video_generate tools against a fake MIND media API (no money is spent), variations and picks, failure mid-graph,
// stop, the $1 confirm gate on the summed estimate, saved workflows and templates, progress notices, focus, and the white label.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PhotoStore } from "../../src/photos.ts";
import { createVideoGenerateTool, FALLBACK_MODELS, MediaClient } from "../../src/tools/media.ts";
import { MediaLinks } from "../../src/tools/media-links.ts";
import { createImageGenerateTool } from "../../src/tools/image.ts";
import { createMediaWorkflowTool } from "../../src/tools/media-workflow.ts";
import { parseWorkflow, planMermaid, planText, planWorkflow, type Workflow } from "../../src/tools/media-workflow-graph.ts";
import { TEMPLATES } from "../../src/tools/media-workflow-templates.ts";
import { WorkflowStore } from "../../src/tools/media-workflow-store.ts";
import { hostedToolAllowed } from "../../src/hosted.ts";
import { computeFocus } from "../../src/focus.ts";
import { loadSkills } from "../../src/skills/index.ts";
import { actionLine as activityLine } from "../../src/studio/activity.ts";
import { createAgentSession } from "../../src/loop.ts";
import type { Tool } from "../../src/types.ts";
import { FakeKernel, FakeProvider, FakeSync, baseCfg, call, collect } from "../core/helpers.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const BASE = "https://mind.test/developer/v1";
const EP = { base: BASE, headers: () => ({ "X-API-Key": "mind_user" }) };
const noSleep = async () => {};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const signed = (job: string, n = 0) => `${BASE}/media/jobs/${job}/file/${n}?exp=${Math.floor(Date.now() / 1000) + 30 * 86400}&sig=abc`;
const VENDOR = /kie|openrouter|\bfal\b|redpanda/i;
const kindOf = (id: string) => FALLBACK_MODELS.find((m) => m.id === id)?.kind ?? "image";

/** A fake MIND media API: every job succeeds at once with one output, except models listed in failModels. Records every submitted body. */
function fakeMind(o: { failModels?: string[]; onDone?: (job: string) => void } = {}) {
  const bodies: Record<string, any>[] = [];
  const jobs = new Map<string, string>();
  const f = (async (url: string, init: any = {}) => {
    if (url.endsWith("/media/models")) return json({ models: FALLBACK_MODELS });
    if (url.endsWith("/media/generate")) {
      const body = JSON.parse(init.body);
      bodies.push(body);
      const id = `mj_${bodies.length}`;
      jobs.set(id, body.model);
      return json({ job_id: id, status: "queued", model: body.model, estimate_usd: 0.05 }, 202);
    }
    if (url.includes("/file/")) return new Response(Buffer.from(PNG, "base64"), { headers: { "content-type": "image/png" } });
    if (url.includes("/media/jobs/")) {
      const id = url.split("/media/jobs/")[1];
      const model = jobs.get(id) ?? "nano-banana-2.1";
      const kind = kindOf(model);
      if (o.failModels?.includes(model)) return json({ job_id: id, status: "failed", model, kind, outputs: [], error: "content policy: the upstream fal worker refused" });
      o.onDone?.(id);
      return json({ job_id: id, status: "succeeded", model, kind, outputs: [{ url: signed(id), mime: kind === "image" ? "image/png" : "video/mp4" }], cost_usd: kind === "image" ? 0.02 : 0.3 });
    }
    return new Response("no", { status: 404 });
  }) as unknown as typeof fetch;
  return { f, bodies };
}

async function rig(o: { failModels?: string[]; onDone?: (job: string) => void; file?: string; signedIn?: boolean } = {}) {
  const fake = fakeMind(o);
  const media = new MediaClient({ endpoint: () => (o.signedIn === false ? undefined : EP), fetchImpl: fake.f });
  const photos = new PhotoStore({ dir: mkdtempSync(join(tmpdir(), "wf-")), owner: "owner" });
  const add = await photos.add("sess-1", [{ name: "product.png", mime: "image/png", kind: "photo", data: Buffer.from(PNG, "base64"), width: 1, height: 1 }]);
  assert.equal(add.ok, true);
  const links = new MediaLinks();
  const image = createImageGenerateTool({ store: photos, endpoint: () => undefined, media, links, fetchImpl: fake.f, sleep: noSleep });
  const video = createVideoGenerateTool({ media, store: photos, links, sleep: noSleep });
  const store = new WorkflowStore({ file: o.file });
  const tool = createMediaWorkflowTool({ media, store, image, video });
  const notices: string[] = [];
  const ctx = { cwd: "/", sessionId: "sess-1", notice: (t: string) => { notices.push(t); } };
  return { tool, store, bodies: fake.bodies, notices, ctx, media };
}

const models = FALLBACK_MODELS;
const wf = (nodes: any[], inputs?: any[]): Workflow => { const p = parseWorkflow({ nodes, ...(inputs ? { inputs } : {}) }); assert.ok(p.ok, JSON.stringify(p)); return (p as any).workflow; };
const errorsOf = (w: Workflow, bound?: string[]) => { const r = planWorkflow(w, models, bound ? { bound: new Set(bound) } : {}); return r.ok ? [] : r.errors; };

// ---------------------------------------------------------------- validation

test("validation: cycles, unknown references, unknown models, missing and undeclared inputs, wrong types", () => {
  assert.match(errorsOf(wf([
    { id: "a", kind: "image", model: "nano-banana-2.1", prompt: "x", references: ["b"] },
    { id: "b", kind: "image", model: "nano-banana-2.1", prompt: "y", references: ["a"] },
  ])).join(), /cycle through a -> b/);
  assert.match(errorsOf(wf([{ id: "a", kind: "image", model: "nano-banana-2.1", prompt: "x", references: ["a"] }])).join(), /takes its own output/);
  assert.match(errorsOf(wf([{ id: "a", kind: "image", model: "nano-banana-2.1", prompt: "x", references: ["ghost"] }])).join(), /"ghost" is not a node/);
  assert.match(errorsOf(wf([{ id: "a", kind: "video", model: "sora-9", prompt: "x" }])).join(), /sora-9 is not a video model in the catalog \(choose one of: veo-3\.1/);
  assert.match(errorsOf(wf([{ id: "a", kind: "image", model: "veo-3.1", prompt: "x" }])).join(), /veo-3\.1 is not an image model/);
  assert.match(errorsOf(wf([{ id: "a", kind: "image", model: "nano-banana-2.1", prompt: "{{brand}}", references: ["$photo"] }])).join(), /\$photo, which is not a declared input.*\{\{brand\}\}, which is not a declared input/);
  // A required input that is not bound at run time.
  const needs = wf([{ id: "a", kind: "image", model: "nano-banana-2.1", prompt: "x", references: ["$photo"] }], [{ name: "photo", type: "image" }]);
  assert.deepEqual(errorsOf(needs), [], "a plan counts every input as given");
  assert.match(errorsOf(needs, []).join(), /needs input \$photo \(image\)/);
  // An optional one is simply dropped.
  assert.deepEqual(errorsOf(wf([{ id: "a", kind: "image", model: "nano-banana-2.1", prompt: "x", references: ["$photo"] }], [{ name: "photo", type: "image", required: false }]), []), []);
  // Types: text in a media slot, a video where an image goes, an image node with a start frame, frames vs references per model.
  assert.match(errorsOf(wf([{ id: "a", kind: "video", model: "kling-3.0", prompt: "x", start: "$t" }], [{ name: "t", type: "text" }])).join(), /start takes media, but \$t is text/);
  assert.match(errorsOf(wf([{ id: "v", kind: "video", model: "kling-3.0", prompt: "x" }, { id: "w", kind: "video", model: "kling-3.0", prompt: "y", start: "v" }])).join(), /start needs an image, but v is an video/);
  assert.match(errorsOf(wf([{ id: "a", kind: "image", model: "nano-banana-2.1", prompt: "x", start: "p1" }])).join(), /an image node takes references only/);
  assert.match(errorsOf(wf([{ id: "a", kind: "video", model: "kling-4.0", prompt: "x", start: "p1" }])).join(), /takes images only as references/);
  assert.match(errorsOf(wf([{ id: "a", kind: "video", model: "veo-3.1", prompt: "x", references: ["p1"] }])).join(), /takes images only as first\/last frames/);
  assert.match(errorsOf(wf([{ id: "a", kind: "image", model: "ideogram-v3", prompt: "x", references: ["p1"] }])).join(), /Ideogram V3 does not take images/);
  assert.match(errorsOf(wf([{ id: "a", kind: "video", model: "omnihuman-2.0", prompt: "x", start: "p1" }])).join(), /needs a voice or audio track/);
  assert.match(errorsOf(wf([{ id: "a", kind: "upscale", model: "topaz-video-upscale", from: "p1" }])).join(), /upscales videos, but its source is an image/);
  assert.match(errorsOf(wf([{ id: "a", kind: "image", model: "topaz-image-upscale", references: ["p1"] }])).join(), /is an upscaler; use kind "upscale"/);
  assert.match(errorsOf(wf([{ id: "a", kind: "pick" }])).join(), /a pick needs from/);
  // Shape errors.
  assert.equal(parseWorkflow({ nodes: [] }).ok, false);
  const bad = parseWorkflow({ nodes: [{ id: "A b", kind: "image" }, { id: "p3", kind: "image" }, { id: "x", kind: "sound" }, { id: "y", kind: "image", n: 9 }] });
  assert.equal(bad.ok, false);
  assert.equal((bad as any).errors.length, 4);
});

test("validation: fan-out counts, variation limits and the per-run generation cap", () => {
  // 3 variations feeding a start frame fan the clip out 3 times (and the estimate with it); references take all 3 at once.
  const fan = planWorkflow(wf([
    { id: "s", kind: "image", model: "nano-banana-2.1", prompt: "x", n: 3 },
    { id: "v", kind: "video", model: "kling-3.0", prompt: "y", start: "s", params: { duration: 5 } },
    { id: "r", kind: "image", model: "nano-banana-2.1", prompt: "z", references: ["s"] },
  ]), models);
  assert.ok(fan.ok);
  const by = Object.fromEntries((fan as any).plan.order.map((p: any) => [p.node.id, p]));
  assert.deepEqual([by.s.count, by.v.count, by.v.fan, by.r.count], [3, 3, 3, 1]);
  assert.ok(Math.abs(by.v.estimateUsd - 3 * 5 * 0.0846) < 1e-9);
  assert.match(errorsOf(wf([
    { id: "a", kind: "image", model: "nano-banana-2.1", prompt: "x", n: 2 },
    { id: "b", kind: "image", model: "nano-banana-2.1", prompt: "x", n: 3 },
    { id: "v", kind: "video", model: "kling-3.0", prompt: "y", start: "a", end: "b" },
  ])).join(), /fan out over different numbers/);
  assert.match(errorsOf(wf([
    { id: "a", kind: "image", model: "nano-banana-2.1", prompt: "x", n: 4 },
    { id: "b", kind: "upscale", model: "topaz-image-upscale", from: "a", n: 3 },
  ])).join(), /makes 12 outputs/);
  const many = Array.from({ length: 7 }, (_, i) => ({ id: `n${i}`, kind: "image", model: "flux-3-klein", prompt: "x", n: 4 }));
  assert.match(errorsOf(wf(many)).join(), /28 paid generations; at most 24/);
});

test("execution order: topological, ties in declaration order, whatever order the nodes were written in", () => {
  const r = planWorkflow(wf([
    { id: "clip", kind: "video", model: "kling-3.0", prompt: "x", start: "pick" },
    { id: "pick", kind: "pick", from: "stills" },
    { id: "logo", kind: "image", model: "ideogram-v3", prompt: "x" },
    { id: "stills", kind: "image", model: "nano-banana-2.1", prompt: "x", n: 2, references: ["logo"] },
    { id: "alt", kind: "image", model: "flux-3-klein", prompt: "x" },
  ]), models);
  assert.ok(r.ok);
  // Ready nodes run in declaration order: once logo is done, stills (declared before alt) is ready and goes first, then its pick and clip.
  assert.deepEqual((r as any).plan.order.map((p: any) => p.node.id), ["logo", "stills", "pick", "clip", "alt"]);
});

test("templates: 10 built-ins, all valid against the shipped catalog, estimates as the skill states them", () => {
  assert.deepEqual(TEMPLATES.map((t) => t.name), ["product-ad", "social-short", "brand-kit", "talking-avatar", "thumbnail-set", "ugc-ad", "turntable", "lookbook", "packshot-set", "first-last-frame"]);
  const skill = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "skills", "media-workflows", "SKILL.md"), "utf8");
  for (const t of TEMPLATES) {
    const p = parseWorkflow(t);
    assert.ok(p.ok, `${t.name}: ${JSON.stringify(p)}`);
    const r = planWorkflow((p as any).workflow, models);
    assert.ok(r.ok, `${t.name}: ${JSON.stringify(r)}`);
    const plan = (r as any).plan;
    assert.ok(skill.includes(`**${t.name}**`), `the skill describes ${t.name}`);
    const stated = new RegExp(`\\*\\*${t.name}\\*\\*[^\\n]*About \\$(\\d+\\.\\d+)`).exec(skill);
    if (stated) assert.ok(Math.abs(Number(stated[1]) - plan.totalUsd) < 0.02, `${t.name}: skill says $${stated[1]}, plan says ${plan.totalUsd}`);
    // Every template that pays for motion gates it behind a pick of the still, or starts from a still the user gave.
    assert.match(planText(plan), new RegExp(`Total: about \\$`));
    assert.match(planMermaid(plan), /^flowchart LR/);
  }
});

// ---------------------------------------------------------------- running

test("plan: steps, per-node and total estimate, mermaid, missing inputs listed; nothing is submitted", async () => {
  const { tool, bodies } = await rig();
  const r = await tool.run({ action: "plan", name: "product-ad" }, { cwd: "/", sessionId: "sess-1" });
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /1\. packshot \(clean packshot\): image Nano Banana 2\.1 1:1 <- refs \$product_photo - about \$0\.022/);
  assert.match(r.output, /3\. hero \(pick the hero still\): pick \(you choose\) <- from scene/);
  assert.match(r.output, /4\. animate .*video Kling 3\.0 5s 9:16 <- start hero - about \$0\.42/);
  assert.match(r.output, /Total: about \$0\.7\d or more/);
  assert.match(r.output, /To run it, the user must give: \$product_photo .*\$product/);
  assert.match(r.output, /```mermaid\nflowchart LR\n/);
  assert.equal(bodies.length, 0);
});

test("run: outputs wire into the next node, variations fan out, a user pick pauses, resume finishes; progress notices; cost in meta", async () => {
  const { tool, bodies, notices, ctx, store } = await rig();
  const inputs = { product_photo: "p1", product: "a ceramic pour-over coffee set" };
  const r1 = await tool.run({ action: "run", name: "product-ad", inputs }, ctx);
  assert.equal(r1.ok, true, r1.output);
  assert.match(r1.output, /paused at hero \(pick the hero still\) for the user's choice \(run (wf_[0-9a-f]+)\)/);
  const runId = /run (wf_[0-9a-f]+)/.exec(r1.output)![1];
  assert.equal(bodies.length, 4, "packshot + 3 scene variations, no video yet");
  // packshot: the chat photo goes in as data (MIND uploads it); the prompt carries the text input; default setting filled in.
  assert.equal(bodies[0].model, "nano-banana-2.1");
  assert.ok(bodies[0].image_urls[0].startsWith("data:image/png;base64,"));
  assert.match(bodies[0].prompt, /packshot of a ceramic pour-over coffee set exactly/);
  // scene x3: each references the packshot by the signed link it came from (no re-upload), in 9:16, with the default setting.
  for (const b of bodies.slice(1, 4)) {
    assert.equal(b.image_urls[0].split("?")[0], `${BASE}/media/jobs/mj_1/file/0`);
    assert.equal(b.aspect_ratio, "9:16");
    assert.match(b.prompt, /sunlit marble kitchen counter/);
  }
  // The options are shown with the chat's own photo lines, never a media URL.
  assert.match(r1.output, /1\. p3 .*\n2\. p4 .*\n3\. p5 /);
  assert.match(r1.output, /!\[[^\]]*\]\(\/sessions\/sess-1\/photos\/p4\)/);
  assert.doesNotMatch(r1.output, /mind\.test|sig=/);
  assert.equal(store.run(runId)!.status, "paused");
  assert.ok(notices.some((n) => /step 1\/5 packshot/.test(n)) && notices.some((n) => /step 2\/5 scene .*3 outputs/.test(n)) && notices.some((n) => /waiting for your pick at hero/.test(n)));
  assert.ok(Math.abs((r1.meta as any).costUsd - 0.08) < 1e-9, "4 images at $0.02");

  const bad = await tool.run({ action: "resume", run_id: runId, picks: { hero: 7 } }, ctx);
  assert.match(bad.output, /must be a number from 1 to 3/);
  const r2 = await tool.run({ action: "resume", run_id: runId, picks: { hero: 2 } }, ctx);
  assert.equal(r2.ok, true, r2.output);
  assert.equal(bodies.length, 6);
  // animate starts from the picked still (the 2nd scene = job mj_3) as a first frame; the upscale takes the clip.
  assert.equal(bodies[4].model, "kling-3.0");
  assert.equal(bodies[4].image_mode, "frames");
  assert.equal(bodies[4].image_urls[0].split("?")[0], `${BASE}/media/jobs/mj_3/file/0`);
  assert.equal(bodies[4].duration, 5);
  assert.equal(bodies[5].model, "topaz-video-upscale");
  assert.equal(bodies[5].video_urls[0].split("?")[0], `${BASE}/media/jobs/mj_5/file/0`);
  assert.equal(bodies[5].upscale_factor, "2");
  assert.match(r2.output, /Product ad finished/);
  assert.match(r2.output, /- hero: picked p4/);
  assert.match(r2.output, /Final: final -> mj_6/);
  assert.match(r2.output, /!\[[^\]]*\]\(\/sessions\/sess-1\/videos\/mj_6\)/);
  assert.match(r2.output, /Cost: about \$0\.68 in total/);
  assert.equal(store.run(runId)!.status, "done");
  const done = await tool.run({ action: "resume", run_id: runId }, ctx);
  assert.match(done.output, /already finished/);
});

test("run: a failing step stops the graph, reports what finished, keeps it; resume retries only the failed step", async () => {
  const fails = ["kling-3.0"];
  const { tool, bodies, ctx, store } = await rig({ failModels: fails });
  const r = await tool.run({ action: "run", name: "turntable", inputs: { subject_photo: "p1", subject: "a walnut armchair" } }, ctx);
  assert.equal(r.ok, false);
  assert.match(r.output, /failed at orbit \(Kling 3\.0\) in run (wf_\w+)/);
  assert.match(r.output, /- front: Nano Banana 2\.1 -> p2\n- back: Nano Banana 2\.1 -> p3/);
  assert.match(r.output, /Failed jobs are not charged/);
  assert.doesNotMatch(r.output, VENDOR, "upstream text is white-labelled");
  const runId = /run (wf_\w+)/.exec(r.output)![1];
  assert.deepEqual([store.run(runId)!.status, store.run(runId)!.at], ["failed", "orbit"]);
  assert.equal(bodies.length, 3);
  // The orbit used both stills as first and last frames.
  assert.deepEqual(bodies[2].image_urls.map((u: string) => u.split("?")[0]), [`${BASE}/media/jobs/mj_1/file/0`, `${BASE}/media/jobs/mj_2/file/0`]);
  fails.length = 0;
  const again = await tool.run({ action: "resume" }, ctx); // the chat's latest open run
  assert.equal(again.ok, true, again.output);
  assert.equal(bodies.length, 4, "only the failed step ran again");
  assert.match(again.output, /Final: orbit -> mj_4/);
});

test("run: stopping the turn stops before the next step and says what finished", async () => {
  const ac = new AbortController();
  const { tool, bodies, store } = await rig({ onDone: () => ac.abort() });
  const r = await tool.run({ action: "run", name: "turntable", inputs: { subject_photo: "p1", subject: "a lamp" } }, { cwd: "/", sessionId: "sess-1", signal: ac.signal });
  assert.equal(r.ok, false);
  assert.equal(bodies.length, 1, "nothing after the stop is submitted");
  assert.match(r.output, /stopped/);
  const id = /run (wf_\w+)/.exec(r.output)![1];
  assert.equal(store.run(id)!.status, "stopped");
});

test("cost gate: a summed estimate over $1 is refused until confirmed; under $1 runs; each step's own gate is satisfied by the graph's", async () => {
  const { tool, bodies, ctx } = await rig();
  const inputs = { portrait: "p1", voice: "https://cdn.example.com/voice.mp3" };
  const no = await tool.run({ action: "run", name: "talking-avatar", inputs }, ctx);
  assert.equal(no.ok, false);
  assert.match(no.output, /not started\. The whole workflow is estimated at about \$1\.2\d or more, over the \$1 line/);
  assert.equal((no.meta as any).contract.status, "needs_confirmation");
  assert.equal(bodies.length, 0, "nothing is spent before the yes");
  const yes = await tool.run({ action: "run", name: "talking-avatar", inputs, confirmed: true }, ctx);
  assert.equal(yes.ok, true, yes.output);
  assert.equal(bodies.length, 2);
  assert.deepEqual([bodies[1].model, bodies[1].audio_urls, bodies[1].image_urls[0].split("?")[0]], ["omnihuman-2.0", ["https://cdn.example.com/voice.mp3"], `${BASE}/media/jobs/mj_1/file/0`]);
  // A single Veo 3.1 clip ($1.40) inside a graph: the graph gate asks once; with confirmed the step's own $1 gate does not ask again.
  const veo = { nodes: [{ id: "hero", kind: "video", model: "veo-3.1", prompt: "a lighthouse at dusk" }] };
  assert.match((await tool.run({ action: "run", workflow: veo }, ctx)).output, /about \$1\.40 or more, over the \$1 line/);
  const ran = await tool.run({ action: "run", workflow: veo, confirmed: true }, ctx);
  assert.equal(ran.ok, true, ran.output);
  // Missing inputs: asked for by name, nothing spent; wrong input kinds refused.
  const n = bodies.length;
  assert.match((await tool.run({ action: "run", name: "product-ad", inputs: { product: "mug" } }, ctx)).output, /Missing inputs: \$product_photo/);
  assert.match((await tool.run({ action: "run", name: "product-ad", inputs: { product_photo: "hello", product: "mug" } }, ctx)).output, /needs a chat photo id/);
  assert.match((await tool.run({ action: "run", name: "product-ad", inputs: { nope: "x" } }, ctx)).output, /nope is not an input/);
  assert.equal(bodies.length, n);
  // Signed out: nothing runs.
  const out = await rig({ signedIn: false });
  assert.match((await out.tool.run({ action: "run", name: "brand-kit", inputs: { brand: "Oakline", business: "a bakery" } }, out.ctx)).output, /sign in with MIND/);
});

test("saved workflows: save validates, persists per owner, runs by name with new inputs, lists with templates, deletes; templates cannot be deleted", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "wf-store-")), "media-workflows", "owner.json");
  const a = await rig({ file });
  const mine = {
    title: "Two-format still", description: "a hero still in 9:16 and 16:9",
    inputs: [{ name: "subject", type: "text" }, { name: "photo", type: "image", required: false }],
    nodes: [
      { id: "tall", kind: "image", model: "flux-3-klein", prompt: "{{subject}}, vertical poster", references: ["$photo"], params: { aspect_ratio: "9:16" } },
      { id: "wide", kind: "image", model: "nano-banana-2.1", prompt: "The same image reframed wide", references: ["tall"], params: { aspect_ratio: "16:9" } },
    ],
  };
  assert.match((await a.tool.run({ action: "save", name: "Bad Name", workflow: mine }, a.ctx)).output, /lower-case-with-dashes/);
  assert.match((await a.tool.run({ action: "save", name: "broken", workflow: { nodes: [{ id: "x", kind: "image", model: "nope", prompt: "y" }] } }, a.ctx)).output, /not valid:\n- node x: nope is not an image model/);
  const s = await a.tool.run({ action: "save", name: "two-format", workflow: mine }, a.ctx);
  assert.equal(s.ok, true, s.output);
  assert.match(s.output, /Saved the workflow two-format/);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  // A new process reads it back.
  const b = await rig({ file });
  const l = await b.tool.run({ action: "list" }, b.ctx);
  assert.match(l.output, /Saved workflows:\n- two-format: Two-format still \(inputs: subject, photo\?\)/);
  assert.match(l.output, /Built-in templates:\n- product-ad: /);
  const r = await b.tool.run({ action: "run", name: "two-format", inputs: { subject: "a red bicycle" } }, b.ctx);
  assert.equal(r.ok, true, r.output);
  assert.equal(b.bodies[0].prompt, "a red bicycle, vertical poster");
  assert.equal(b.bodies[0].image_urls, undefined, "the unbound optional photo is dropped");
  assert.equal(b.bodies[1].image_urls[0].split("?")[0], `${BASE}/media/jobs/mj_1/file/0`);
  assert.match((await b.tool.run({ action: "delete", name: "product-ad" }, b.ctx)).output, /built-in template and cannot be deleted/);
  assert.match((await b.tool.run({ action: "delete", name: "two-format" }, b.ctx)).output, /Deleted/);
  assert.match((await b.tool.run({ action: "run", name: "two-format", inputs: { subject: "x" } }, b.ctx)).output, /no saved workflow or template named two-format/);
  assert.equal(new WorkflowStore({ file }).list().length, 0);
});

// ---------------------------------------------------------------- wiring, focus, white label

test("registered like the media tools: hosted-allowed, focus group photos, the skill loads on workflow asks, an activity line", async () => {
  const { tool } = await rig();
  assert.equal(hostedToolAllowed("media_workflow"), true);
  assert.equal(tool.class, "read");
  for (const m of ["run my product-ad workflow on this photo", "design a content pipeline for our launch", "make me a brand kit for my bakery", "save this as my thumbnail workflow"]) {
    const f = computeFocus([tool], m, [], loadSkills({}, true).skills);
    assert.ok(f.toolNames.has("media_workflow"), m);
    assert.ok(f.skills.has("media-workflows"), `skill on: ${m}`);
  }
  const off = computeFocus([tool], "set up an n8n workflow for invoices", [], loadSkills({}, true).skills);
  assert.equal(off.toolNames.has("media_workflow"), false);
  assert.equal(off.skills.has("media-workflows"), false);
  assert.equal(activityLine("media_workflow", {}), "Running a media workflow");
  const loaded = loadSkills({}, true);
  assert.deepEqual(loaded.problems, []);
  const studio = loaded.skills.find((x) => x.name === "media-studio")!;
  const flows = loaded.skills.find((x) => x.name === "media-workflows")!;
  assert.ok(studio.body.length + flows.body.length <= 20_000, "both media skills fit one turn's skill budget");
});

test("white label: the workflow skill, templates, tool spec and every tool message name no hosting vendor", async () => {
  const skill = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "skills", "media-workflows", "SKILL.md"), "utf8");
  assert.doesNotMatch(skill, VENDOR);
  assert.doesNotMatch(JSON.stringify(TEMPLATES), VENDOR);
  const { tool, ctx } = await rig({ failModels: ["nano-banana-2.1"] });
  assert.doesNotMatch(JSON.stringify(tool.spec), VENDOR);
  const outs = [
    await tool.run({ action: "list" }, ctx),
    await tool.run({ action: "plan", name: "ugc-ad" }, ctx),
    await tool.run({ action: "run", name: "brand-kit", inputs: { brand: "Oakline", business: "a bakery" } }, ctx),
    await tool.run({ action: "run", name: "turntable", inputs: { subject_photo: "p1", subject: "a chair" } }, ctx),
    await tool.run({ action: "run", workflow: { nodes: [{ id: "a", kind: "video", model: "nope", prompt: "x" }] } }, ctx),
  ];
  for (const r of outs) assert.doesNotMatch(r.output, VENDOR, r.output);
  assert.match(outs[3].output, /failed at front/);
});

test("the turn loop shows a tool's step notices while it runs, before its toolEnd (one line each, blank ones dropped)", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const tool: Tool = {
    class: "read",
    spec: { name: "steps", description: "steps", parameters: { type: "object", properties: {} } },
    async run(_a, ctx) {
      ctx.notice?.("Product ad: step 1/5 packshot\non Nano Banana 2.1");
      ctx.notice?.("   ");
      setTimeout(() => { ctx.notice?.("Product ad: step 2/5 scene"); release(); }, 20);
      await gate;
      return { ok: true, output: "done" };
    },
  };
  const s = createAgentSession({ id: "s1", surface: "headless", provider: new FakeProvider([{ calls: [call("c1", "steps", {})] }, { text: "fin" }]), kernel: new FakeKernel(), tools: [tool], sync: new FakeSync(), cfg: baseCfg(), cwd: process.cwd(), systemPrompt: "SYS", bootContext: "BOOT" });
  const ev = await collect(s.send("go"));
  const seq = ev.filter((e) => e.type === "toolStart" || e.type === "notice" || e.type === "toolEnd").map((e) => (e.type === "notice" ? `notice:${(e as any).text}` : e.type));
  assert.deepEqual(seq, ["toolStart", "notice:Product ad: step 1/5 packshot on Nano Banana 2.1", "notice:Product ad: step 2/5 scene", "toolEnd"]);
});

test("plan prices a lookbook without generating, and its figures pass the receipt gate (invented ones do not)", async () => {
  const { receiptGate } = await import("../../src/kernel/receipt.ts");
  const { tool, bodies, ctx } = await rig();
  const lookbook = {
    nodes: [
      { id: "face", kind: "image", label: "face anchor", model: "nano-banana-2.1", n: 3, prompt: "Model portrait, natural light" },
      { id: "pick_face", kind: "pick", from: "face", mode: "user" },
      ...[1, 2, 3, 4].map((i) => ({ id: `look${i}`, kind: "image", label: `linen look ${i}`, model: "nano-banana-pro", references: ["pick_face"], prompt: `Linen shirt look ${i}, coastal light`, params: { aspect_ratio: "4:5" } })),
    ],
  };
  const r = await tool.run({ action: "plan", workflow: lookbook }, ctx);
  assert.equal(r.ok, true, r.output);
  assert.equal(bodies.length, 0, "a plan spends nothing");
  assert.match(r.output, /face \(face anchor\): image Nano Banana 2\.1 x3 - about \$0\.067 \(\$0\.022 each\)/);
  assert.match(r.output, /Total: about \$0\.47 or more/);
  assert.ok(!VENDOR.test(r.output));
  const call = { receiptId: "c1", call: { id: "t1", name: "media_workflow", args: { action: "plan" } }, tool: "media_workflow", class: "read" as const, receipt: "surface" as const, result: r, at: 0 };
  const state = (calls: any[]) => ({ sessionId: "s1", booted: true, turnIndex: 1, userMessage: "I sell linen shirts. Make me a lookbook... just show me the plan and cost first, don't generate yet.", userMessageIndex: 1, calls, allCalls: calls, confirmations: [], shadow: false });
  const draft = "Here is the lookbook plan:\n1. Face anchor: 3 drafts on Nano Banana 2.1, $0.022 each ($0.067).\n2. Four looks on Nano Banana Pro, $0.10 each.\nTotal: $0.47. Say go and I'll generate it.";
  assert.equal(receiptGate.preAnswer!(state([call]) as any, draft), undefined);
  assert.equal(receiptGate.preAnswer!(state([]) as any, draft)?.action, "block", "without the plan call the figures are unsourced");
  assert.equal(receiptGate.preAnswer!(state([call]) as any, draft.replace("$0.47", "$0.14"))?.action, "block", "an invented total blocks");
});
