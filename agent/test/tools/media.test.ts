// Media studio: the catalog client, video_generate (submit, poll, success, failure, 402, abort, the price gate), image_generate's catalog path,
// and the white label (no hosting vendor named in any tool text, tool message or media skill).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PhotoStore } from "../../src/photos.ts";
import { cleanText, createVideoGenerateTool, FALLBACK_MODELS, MediaClient, parseJob, parseModel, CATALOG_TTL_MS } from "../../src/tools/media.ts";
import { createImageGenerateTool } from "../../src/tools/image.ts";
import { hostedToolAllowed } from "../../src/hosted.ts";
import { computeFocus } from "../../src/focus.ts";
import { loadSkills } from "../../src/skills/index.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const ctx = { cwd: "/", sessionId: "sess-1" };
const BASE = "https://mind.test/developer/v1";
const EP = { base: BASE, headers: () => ({ "X-API-Key": "mind_user" }) };
const noSleep = async () => {};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const store = () => new PhotoStore({ dir: mkdtempSync(join(tmpdir(), "media-")), owner: "owner" });
const CATALOG = { models: [
  { id: "veo-3.1", name: "Veo 3.1", maker: "Google DeepMind", kind: "video", modes: ["text-to-video"], inputs: { durations: [4, 6, 8] }, price: { unit: "second", usd_from: 0.4, credits_from: 40 }, best_for: ["cinematic"], extra_field: { ignored: true } },
  { id: "hailuo-h3", name: "Hailuo H3", maker: "MiniMax", kind: "video", modes: ["text-to-video"], inputs: {}, price: { unit: "second", usd_from: 0.05 }, best_for: ["cheap drafts"] },
  { id: "nano-banana-2.1", name: "Nano Banana 2.1", maker: "Google DeepMind", kind: "image", modes: ["edit"], inputs: { max_reference_images: 14 }, price: { unit: "image", usd_from: 0.03 }, best_for: ["edits"] },
  { id: "bad id with spaces", kind: "video" },
  { id: "x", kind: "audio" },
] };

/** A fake MIND media API. `script` is the list of job states returned by successive polls. */
function fakeMind(o: { script?: unknown[]; submit?: () => Response; seen?: { url: string; init: any }[]; output?: Response } = {}) {
  let poll = 0;
  return (async (url: string, init: any = {}) => {
    o.seen?.push({ url, init });
    if (url.endsWith("/media/models")) return json(CATALOG);
    if (url.endsWith("/media/generate")) return o.submit ? o.submit() : json({ job_id: "job_abc", status: "queued", model: JSON.parse(init.body).model, estimate_usd: 0.25, estimate_credits: 25 }, 202);
    if (url.includes("/media/jobs/")) {
      const s = o.script ?? [{ status: "succeeded" }];
      const st = s[Math.min(poll++, s.length - 1)] as any;
      return json({ job_id: "job_abc", model: "hailuo-h3", kind: "video", outputs: [], ...st });
    }
    if (url.startsWith("https://cdn.test/")) return o.output ?? new Response(Buffer.from(PNG, "base64"), { headers: { "content-type": "image/png" } });
    return new Response("no", { status: 404 });
  }) as unknown as typeof fetch;
}

test("parseModel / parseJob are tolerant: extra fields ignored, junk dropped, statuses normalised", () => {
  assert.equal(parseModel(CATALOG.models[0])!.price.credits_from, 40);
  assert.equal(parseModel(CATALOG.models[3]), undefined);
  assert.equal(parseModel(CATALOG.models[4]), undefined);
  assert.equal(parseJob({ job_id: "j", status: "completed", outputs: [{ url: "https://x/y.mp4", mime: "video/mp4; codecs=avc1" }, { url: "javascript:1" }] })!.outputs.length, 1);
  assert.equal(parseJob({ job_id: "j", status: "processing" })!.status, "running");
  assert.equal(parseJob({}), undefined);
  assert.match(parseJob({ job_id: "j", status: "failed", error: "upstream kie.ai said no at https://api.kie.ai/x" })!.error!, /^upstream the studio said no at \[link\]$/);
});

test("MediaClient: live catalog cached ~10 minutes, shipped list when MIND is unreachable", async () => {
  let now = 0, calls = 0;
  const ok = new MediaClient({ endpoint: () => EP, now: () => now, fetchImpl: (async (u: string) => { calls++; return fakeMind()(u); }) as any });
  assert.deepEqual((await ok.models()).map((m) => m.id), ["veo-3.1", "hailuo-h3", "nano-banana-2.1"]);
  await ok.models();
  assert.equal(calls, 1);
  now += CATALOG_TTL_MS + 1;
  await ok.models();
  assert.equal(calls, 2);
  const down = new MediaClient({ endpoint: () => EP, fetchImpl: (async () => { throw new Error("ECONNREFUSED"); }) as any });
  assert.equal((await down.models()).length, FALLBACK_MODELS.length);
  const signedOut = new MediaClient({ endpoint: () => undefined });
  assert.equal((await signedOut.models()).length, FALLBACK_MODELS.length);
});

test("video_generate: submits with the user's key, polls with backoff, and puts a player line from the chat's own route in the reply, with the cost", async () => {
  const seen: { url: string; init: any }[] = [];
  const media = new MediaClient({ endpoint: () => EP, fetchImpl: fakeMind({ seen, script: [{ status: "queued" }, { status: "running" }, { status: "succeeded", outputs: [{ url: "https://cdn.test/v.mp4", mime: "video/mp4" }], cost_usd: 0.3, credits_charged: 30 }] }) });
  const s = store();
  const add = await s.add("sess-1", [{ name: "me.png", mime: "image/png", kind: "photo", data: Buffer.from(PNG, "base64"), width: 1, height: 1 }]);
  assert.equal(add.ok, true);
  const sleeps: number[] = [];
  const tool = createVideoGenerateTool({ media, store: s, sleep: async (ms) => { sleeps.push(ms); } });
  const r = await tool.run({ model: "hailuo-h3", prompt: "A paper boat drifts across a pond at dawn, slow dolly in", start_photo: "p1", duration: 6, aspect_ratio: "16:9", audio: true }, ctx);
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /Hailuo H3 made the video/);
  assert.match(r.output, /Cost: \$0\.30 \/ 30 MIND credits/);
  assert.match(r.output, /!\[A paper boat drifts across a pond at dawn, slow dolly in\]\(\/sessions\/sess-1\/videos\/job_abc\)/);
  assert.doesNotMatch(r.output, /cdn\.test/, "the storage URL is never shown");
  assert.deepEqual(sleeps, [2000, 3000, 5000]);
  const sub = seen.find((x) => x.url === `${BASE}/media/generate`)!;
  assert.equal(sub.init.headers["X-API-Key"], "mind_user");
  const body = JSON.parse(sub.init.body);
  assert.equal(body.model, "hailuo-h3");
  assert.equal(body.duration, 6);
  assert.equal(body.audio, true);
  assert.match(body.image_urls[0], /^data:image\/png;base64,/);
  assert.equal(r.meta?.costUsd, 0.3);
  assert.equal(r.meta?.credits, 30);
});

test("video_generate: a job over $1 is not started until the user confirmed", async () => {
  const seen: { url: string; init: any }[] = [];
  const media = new MediaClient({ endpoint: () => EP, fetchImpl: fakeMind({ seen, script: [{ status: "succeeded", outputs: [{ url: "https://cdn.test/v.mp4", mime: "video/mp4" }], cost_usd: 3.2 }] }) });
  const tool = createVideoGenerateTool({ media, sleep: noSleep });
  const r = await tool.run({ model: "veo-3.1", prompt: "a lighthouse in a storm", duration: 8 }, ctx);
  assert.equal(r.ok, false);
  assert.match(r.output, /not started.*Veo 3\.1.*about \$3\.20.*confirmed: true/);
  assert.equal(seen.filter((x) => x.url.endsWith("/media/generate")).length, 0);
  const go = await tool.run({ model: "veo-3.1", prompt: "a lighthouse in a storm", duration: 8, confirmed: true }, ctx);
  assert.equal(go.ok, true, go.output);
});

test("video_generate: failure, 402 (message passed on), 400, unknown model, signed out", async () => {
  const failed = await createVideoGenerateTool({ media: new MediaClient({ endpoint: () => EP, fetchImpl: fakeMind({ script: [{ status: "failed", error: "content policy: faces of real people" }] }) }), sleep: noSleep })
    .run({ model: "hailuo-h3", prompt: "x" }, ctx);
  assert.equal(failed.ok, false);
  assert.match(failed.output, /Hailuo H3 could not make it: content policy/);

  const broke = await createVideoGenerateTool({ media: new MediaClient({ endpoint: () => EP, fetchImpl: fakeMind({ submit: () => json({ error: "insufficient_credits", message: "This clip needs 40 credits; you have 12." }, 402) }) }), sleep: noSleep })
    .run({ model: "hailuo-h3", prompt: "x" }, ctx);
  assert.equal(broke.ok, false);
  assert.match(broke.output, /This clip needs 40 credits; you have 12\./);

  const bad = await createVideoGenerateTool({ media: new MediaClient({ endpoint: () => EP, fetchImpl: fakeMind({ submit: () => json({ detail: "duration must be 6 or 10" }, 400) }) }), sleep: noSleep })
    .run({ model: "hailuo-h3", prompt: "x", duration: 7 }, ctx);
  assert.match(bad.output, /duration must be 6 or 10/);

  const off = await createVideoGenerateTool({ media: new MediaClient({ endpoint: () => EP, fetchImpl: fakeMind({ submit: () => json({}, 503) }) }), sleep: noSleep })
    .run({ model: "hailuo-h3", prompt: "x" }, ctx);
  assert.match(off.output, /switched off/);

  const unknown = await createVideoGenerateTool({ media: new MediaClient({ endpoint: () => EP, fetchImpl: fakeMind() }), sleep: noSleep }).run({ model: "nano-banana-2.1", prompt: "x" }, ctx);
  assert.match(unknown.output, /not a video model.*veo-3\.1, hailuo-h3/);

  const out = await createVideoGenerateTool({ media: new MediaClient({ endpoint: () => undefined }), sleep: noSleep }).run({ model: "veo-3.1", prompt: "x" }, ctx);
  assert.match(out.output, /sign in with MIND/);
});

test("video_generate: stopping the turn stops the wait, and a job that runs past the deadline is reported", async () => {
  const ac = new AbortController();
  const media = new MediaClient({ endpoint: () => EP, fetchImpl: fakeMind({ script: [{ status: "running" }] }) });
  let polls = 0;
  const r = await createVideoGenerateTool({ media, sleep: async () => { if (++polls === 3) ac.abort(); } }).run({ model: "hailuo-h3", prompt: "x" }, { ...ctx, signal: ac.signal });
  assert.equal(r.ok, false);
  assert.match(r.output, /stopped waiting for Hailuo H3 job job_abc/);

  let t = 0;
  const slow = new MediaClient({ endpoint: () => EP, now: () => t, fetchImpl: fakeMind({ script: [{ status: "running" }] }) });
  const late = await createVideoGenerateTool({ media: slow, deadlineMs: 60_000, sleep: async (ms) => { t += ms; } }).run({ model: "hailuo-h3", prompt: "x" }, ctx);
  assert.match(late.output, /still working on job job_abc/);
});

test("MediaClient.output: the key goes to MIND's own origin only, never to a storage host", async () => {
  const mk = (url: string) => new MediaClient({ endpoint: () => EP, fetchImpl: (async () => json({ job_id: "j1", status: "succeeded", outputs: [{ url, mime: "video/mp4" }] })) as any });
  assert.deepEqual((await mk("https://cdn.test/v.mp4").output("j1"))!.headers, {});
  assert.equal((await mk("https://mind.test/developer/v1/media/files/v.mp4").output("j1"))!.headers["X-API-Key"], "mind_user");
  assert.equal(await mk("https://cdn.test/v.mp4").output("../../etc"), undefined);
});

test("image_generate with a catalog model: made on the media API, stored as a chat photo; no model keeps the default path", async () => {
  const seen: { url: string; init: any }[] = [];
  const media = new MediaClient({ endpoint: () => EP, fetchImpl: fakeMind({ seen, script: [{ status: "succeeded", model: "nano-banana-2.1", kind: "image", outputs: [{ url: "https://cdn.test/i.png", mime: "image/png" }], cost_usd: 0.039, credits_charged: 4 }] }) });
  const s = store();
  const LLM = { url: "https://mind.test/llm/chat/completions", via: "mind" as const, headers: () => ({ "X-API-Key": "mind_user" }) };
  const tool = createImageGenerateTool({ store: s, endpoint: () => LLM, media, sleep: noSleep, fetchImpl: fakeMind({ seen }) });
  const r = await tool.run({ prompt: "A red paper boat", model: "nano-banana-2.1", aspect_ratio: "4:5", resolution: "2K" }, ctx);
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /saved it to this chat as photo p1 \(1x1\)/);
  assert.match(r.output, /\(\/sessions\/sess-1\/photos\/p1\)/);
  assert.equal(r.meta?.costUsd, 0.039);
  const body = JSON.parse(seen.find((x) => x.url.endsWith("/media/generate"))!.init.body);
  assert.deepEqual([body.model, body.aspect_ratio, body.resolution], ["nano-banana-2.1", "4:5", "2K"]);
  assert.equal(s.list("sess-1").length, 1);
  const wrongKind = await tool.run({ prompt: "x", model: "veo-3.1" }, ctx);
  assert.match(wrongKind.output, /not a image model/);
});

test("video_generate is offered on hosted sessions and with media words in the message", () => {
  assert.equal(hostedToolAllowed("video_generate"), true);
  const tool = createVideoGenerateTool({ media: new MediaClient({ endpoint: () => EP }) });
  assert.equal(tool.class, "read");
  assert.ok(computeFocus([tool], "make me a 10 second video of a dog surfing", []).toolNames.has("video_generate"));
  assert.ok(computeFocus([tool], "can Veo animate this", []).toolNames.has("video_generate"));
});

// ---------------------------------------------------------------- white label
const VENDOR = /kie|openrouter|\bfal\b|redpanda/i;
const here = dirname(fileURLToPath(import.meta.url));
const skillsDir = join(here, "..", "..", "skills");

test("white label: no media skill, tool description or tool message names a hosting vendor", async () => {
  const dirs = readdirSync(skillsDir).filter((d) => d.startsWith("media-"));
  assert.ok(dirs.includes("media-studio"), "media-studio skill exists");
  assert.ok(dirs.length >= 10, `one skill per model (found ${dirs.length})`);
  for (const d of dirs) {
    const f = join(skillsDir, d, "SKILL.md");
    assert.ok(existsSync(f), f);
    const text = readFileSync(f, "utf8");
    assert.doesNotMatch(text, VENDOR, `${d}/SKILL.md names a vendor`);
  }
  // Every media skill loads cleanly within the size cap.
  const loaded = loadSkills({}, true);
  assert.deepEqual(loaded.problems, []);
  for (const d of dirs) assert.ok(loaded.skills.some((s) => s.name === d), `${d} loads`);

  const media = new MediaClient({ endpoint: () => EP, fetchImpl: fakeMind({ script: [{ status: "failed", error: "fal.ai upstream error via openrouter (kie task 123)" }] }) });
  const video = createVideoGenerateTool({ media, sleep: noSleep });
  const image = createImageGenerateTool({ store: store(), endpoint: () => undefined, media, sleep: noSleep });
  for (const t of [video, image]) assert.doesNotMatch(JSON.stringify(t.spec), VENDOR, `${t.spec.name} spec`);
  const outputs = [
    await video.run({ model: "hailuo-h3", prompt: "x" }, ctx),
    await video.run({ model: "nope", prompt: "x" }, ctx),
    await image.run({ prompt: "x" }, ctx),
    await image.run({ prompt: "x", model: "nano-banana-2.1" }, ctx),
  ];
  for (const r of outputs) assert.doesNotMatch(r.output, VENDOR, r.output);
  assert.equal(cleanText("Redpanda queue at https://queue.fal.run/abc"), "the studio queue at [link]");
  for (const m of FALLBACK_MODELS) assert.doesNotMatch(JSON.stringify(m), VENDOR);
});
