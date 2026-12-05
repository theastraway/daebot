// Media studio: the catalog client, video_generate (submit, poll, success, failure, 402, abort, the price gate), image_generate's catalog path,
// chat photos as inputs (signed links), and the white label (no hosting vendor named in any tool text, tool message or media skill).
import { test } from "node:test";
import { groupsForMessage, activeSkills } from "../../src/focus.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PhotoStore } from "../../src/photos.ts";
import { cleanText, createVideoGenerateTool, FALLBACK_MODELS, MediaClient, parseJob, parseModel, CATALOG_TTL_MS } from "../../src/tools/media.ts";
import { MediaLinks } from "../../src/tools/media-links.ts";
import { createImageGenerateTool } from "../../src/tools/image.ts";
import { hostedToolAllowed } from "../../src/hosted.ts";
import { computeFocus } from "../../src/focus.ts";
import { loadSkills, skillsPrompt, SKILLS_TURN_BUDGET } from "../../src/skills/index.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const ctx = { cwd: "/", sessionId: "sess-1" };
const BASE = "https://mind.test/developer/v1";
const EP = { base: BASE, headers: () => ({ "X-API-Key": "mind_user" }) };
const noSleep = async () => {};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const store = () => new PhotoStore({ dir: mkdtempSync(join(tmpdir(), "media-")), owner: "owner" });
const signed = (job: string, n = 0) => `${BASE}/media/jobs/${job}/file/${n}?exp=${Math.floor(Date.now() / 1000) + 30 * 86400}&sig=abc`;
// The real catalog shape (MINDapp PR 3134): price.from_usd / from_credits, inputs with ranges, value lists and switches.
const CATALOG = { models: [
  { id: "veo-3.1", name: "Veo 3.1", maker: "Google", kind: "video", modes: ["text", "image"], best_for: ["cinematic shots"], inputs: { prompt: { required: true, max_length: 20000 }, image_urls: { min: 0, max: 2 }, aspect_ratios: ["16:9", "9:16", "auto"], resolutions: ["720p", "1080p", "4k"], durations: { values: [4, 6, 8], unit: "seconds" }, default_duration: 8, audio: false, native_audio: true, negative_prompt: false, seed: false, image_modes: ["frames"] }, price: { unit: "clip", from_usd: 1.4, from_credits: 140, billing: "Billed on actual usage when the job succeeds. Failed jobs are free." }, future_field: { ignored: true } },
  { id: "minimax-h3", name: "MiniMax H3", maker: "MiniMax", kind: "video", modes: ["text", "image"], best_for: ["expressive human motion"], inputs: { prompt: { required: true, max_length: 7000 }, image_urls: { min: 0, max: 2 }, aspect_ratios: ["16:9", "9:16"], resolutions: ["768p", "2k"], durations: { min: 4, max: 15, unit: "seconds" }, default_duration: 6, audio: false, native_audio: false, negative_prompt: false, seed: false, image_modes: ["frames"] }, price: { unit: "second", from_usd: 0.0448, from_credits: 4.48 } },
  { id: "kling-4.0", name: "Kling 4.0", maker: "Kling", kind: "video", modes: ["text", "reference"], best_for: ["consistency"], inputs: { prompt: { required: true, max_length: 8000 }, image_urls: { min: 0, max: 10 }, durations: { min: 3, max: 30 }, default_duration: 5, native_audio: true, image_modes: ["reference"] }, price: { unit: "second", from_usd: 0.16 } },
  { id: "topaz-video-upscale", name: "Topaz Video Upscale", maker: "Topaz Labs", kind: "video", modes: ["upscale"], best_for: ["sharpen"], inputs: { video_urls: { min: 1, max: 1 }, durations: { min: 1, max: 60 }, default_duration: 10, upscale_factors: ["1", "2", "4"] }, price: { unit: "second", from_usd: 0.0448 } },
  { id: "nano-banana-2.1", name: "Nano Banana 2.1", maker: "Google", kind: "image", modes: ["text", "edit", "reference"], best_for: ["edits"], inputs: { prompt: { required: true, max_length: 20000 }, image_urls: { min: 0, max: 10 }, aspect_ratios: ["1:1", "4:5", "auto"], resolutions: ["1k", "2k", "4k"] }, price: { unit: "image", from_usd: 0.0224 } },
  { id: "bad id with spaces", kind: "video" },
  { id: "x", kind: "audio" },
] };

/** A fake MIND media API. `script` is the list of job states returned by successive polls. */
function fakeMind(o: { script?: unknown[]; submit?: () => Response; seen?: { url: string; init: any }[]; output?: Response } = {}) {
  let poll = 0;
  return (async (url: string, init: any = {}) => {
    o.seen?.push({ url, init });
    if (url.endsWith("/media/models")) return json(CATALOG);
    if (url.endsWith("/media/generate")) return o.submit ? o.submit() : json({ job_id: "mj_abc", status: "queued", model: JSON.parse(init.body).model, kind: "video", estimate_usd: 0.27, estimate_credits: 27 }, 202);
    if (url.includes("/file/")) return o.output ?? new Response(Buffer.from(PNG, "base64"), { headers: { "content-type": "image/png" } });
    if (url.includes("/media/jobs/")) {
      const s = o.script ?? [{ status: "succeeded" }];
      const st = s[Math.min(poll++, s.length - 1)] as any;
      return json({ job_id: url.split("/media/jobs/")[1], model: "minimax-h3", kind: "video", outputs: [], created_at: "2026-12-03T00:00:00Z", ...st });
    }
    return new Response("no", { status: 404 });
  }) as unknown as typeof fetch;
}
const media = (f: typeof fetch, now?: () => number) => new MediaClient({ endpoint: () => EP, fetchImpl: f, ...(now ? { now } : {}) });
async function withPhoto(): Promise<PhotoStore> {
  const s = store();
  const add = await s.add("sess-1", [{ name: "me.png", mime: "image/png", kind: "photo", data: Buffer.from(PNG, "base64"), width: 1, height: 1 }]);
  assert.equal(add.ok, true);
  return s;
}

test("parseModel / parseJob are tolerant: real price shape, extra fields ignored, junk dropped, statuses normalised", () => {
  const m = parseModel(CATALOG.models[0])!;
  assert.deepEqual([m.price.from_usd, m.price.from_credits, m.price.unit], [1.4, 140, "clip"]);
  assert.equal(parseModel({ ...CATALOG.models[1], price: { unit: "second", usd_from: 0.05 } })!.price.from_usd, 0.05, "older usd_from still reads");
  assert.equal(parseModel(CATALOG.models[5]), undefined);
  assert.equal(parseModel(CATALOG.models[6]), undefined);
  const j = parseJob({ job_id: "mj_1", status: "succeeded", outputs: [{ url: signed("mj_1"), mime: null }, { url: "javascript:1" }], estimate_usd: 0.3, completed_at: "x" })!;
  assert.equal(j.outputs.length, 1);
  assert.equal(j.estimate_usd, 0.3);
  assert.equal(parseJob({ job_id: "j", status: "processing" })!.status, "running");
  assert.equal(parseJob({}), undefined);
  assert.match(parseJob({ job_id: "j", status: "failed", error: "upstream kie.ai said no at https://api.kie.ai/x" })!.error!, /^upstream the studio said no at \[link\]$/);
});

test("MediaClient: live catalog cached ~10 minutes, shipped list when MIND is unreachable", async () => {
  let now = 0, calls = 0;
  const live = new MediaClient({ endpoint: () => EP, now: () => now, fetchImpl: (async (u: string) => { calls++; return fakeMind()(u); }) as any });
  assert.deepEqual((await live.models()).map((m) => m.id), ["veo-3.1", "minimax-h3", "kling-4.0", "topaz-video-upscale", "nano-banana-2.1"]);
  await live.models();
  assert.equal(calls, 1);
  now += CATALOG_TTL_MS + 1;
  await live.models();
  assert.equal(calls, 2);
  const down = new MediaClient({ endpoint: () => EP, fetchImpl: (async () => { throw new Error("ECONNREFUSED"); }) as any });
  assert.equal((await down.models()).length, FALLBACK_MODELS.length);
  assert.equal((await new MediaClient({ endpoint: () => undefined }).models()).length, FALLBACK_MODELS.length);
});

test("the shipped list is exactly MIND's public ids", () => {
  assert.deepEqual(FALLBACK_MODELS.map((m) => m.id).sort(), [
    "veo-3.1", "veo-3.1-fast", "seedance-2.5", "seedance-2.5-flash", "kling-4.0", "kling-3.0", "wan-3.0", "minimax-h3", "pixverse-v6-max", "ltx-2.5-pro",
    "gemini-omni-flash-1.2", "grok-imagine-video", "omnihuman-2.0", "kling-avatar-pro", "topaz-video-upscale",
    "nano-banana-2.1", "gpt-image-2.6", "nano-banana-pro", "seedream-5.5", "kling-image-4.0", "grok-imagine-image-2.0", "flux-2-pro", "flux-3-klein",
    "qwen-image-3-pro", "wan-2.7-image-pro", "minimax-h3-image", "ideogram-v3", "imagen-4-ultra", "topaz-image-upscale",
  ].sort());
  for (const m of FALLBACK_MODELS) assert.ok(parseModel(m), m.id);
});

test("video_generate: frames from a chat photo, only the fields the model takes, backoff, a player line from the chat's own route, the cost", async () => {
  const seen: { url: string; init: any }[] = [];
  const s = await withPhoto();
  const links = new MediaLinks();
  const sleeps: number[] = [];
  const tool = createVideoGenerateTool({ media: media(fakeMind({ seen, script: [{ status: "queued" }, { status: "running" }, { status: "succeeded", outputs: [{ url: signed("mj_abc"), mime: "video/mp4" }], cost_usd: 0.3, credits_charged: 30 }] })), store: s, links, sleep: async (ms) => { sleeps.push(ms); } });
  const r = await tool.run({ model: "minimax-h3", prompt: "A paper boat drifts across a pond at dawn, slow dolly in", start_photo: "p1", duration: 6, aspect_ratio: "16:9", audio: true, seed: 7 }, ctx);
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /MiniMax H3 made the video \(job mj_abc/);
  assert.match(r.output, /Cost: \$0\.30 \/ 30 MIND credits/);
  assert.match(r.output, /MiniMax H3 does not take audio, seed, so they were left out/);
  assert.match(r.output, /!\[A paper boat drifts across a pond at dawn, slow dolly in\]\(\/sessions\/sess-1\/videos\/mj_abc\)/);
  assert.doesNotMatch(r.output, /mind\.test|sig=|data:/, "no media URL is shown");
  assert.deepEqual(sleeps, [2000, 3000, 5000]);
  const sub = seen.find((x) => x.url === `${BASE}/media/generate`)!;
  assert.equal(sub.init.headers["X-API-Key"], "mind_user");
  const body = JSON.parse(sub.init.body);
  assert.deepEqual(Object.keys(body).sort(), ["aspect_ratio", "duration", "image_mode", "image_urls", "model", "prompt"]);
  assert.equal(body.image_mode, "frames");
  assert.equal(body.image_urls[0], `data:image/png;base64,${PNG}`, "a chat photo goes in as a data: URL (MIND uploads it)");
  assert.equal(r.meta?.costUsd, 0.3);
});

test("video_generate: references get image_mode reference; a model that takes only frames refuses references; upscale takes an earlier clip", async () => {
  const s = await withPhoto();
  const links = new MediaLinks();
  const seen: { url: string; init: any }[] = [];
  const f = fakeMind({ seen, script: [{ status: "succeeded", outputs: [{ url: signed("mj_prev"), mime: "video/mp4" }] }] });
  const tool = createVideoGenerateTool({ media: media(f), store: s, links, sleep: noSleep });
  const ok = await tool.run({ model: "kling-4.0", prompt: "the product spins", reference_photos: ["p1"] }, ctx);
  assert.equal(ok.ok, true, ok.output);
  assert.equal(JSON.parse(seen.filter((x) => x.url.endsWith("/generate"))[0].init.body).image_mode, "reference");
  const no = await tool.run({ model: "minimax-h3", prompt: "x", reference_photos: ["p1"] }, ctx);
  assert.match(no.output, /takes images only as frames/);
  const both = await tool.run({ model: "kling-4.0", prompt: "x", start_photo: "p1", reference_photos: ["p1"] }, ctx);
  assert.match(both.output, /either start\/end frames or reference images/);
  const up = await tool.run({ model: "topaz-video-upscale", source_videos: ["mj_prev"], upscale_factor: "2" }, ctx);
  assert.equal(up.ok, true, up.output);
  const ub = JSON.parse(seen.filter((x) => x.url.endsWith("/generate")).at(-1)!.init.body);
  assert.deepEqual([ub.video_urls[0].startsWith(`${BASE}/media/jobs/mj_prev/file/0`), ub.upscale_factor, ub.prompt], [true, "2", undefined]);
  const needs = await tool.run({ model: "topaz-video-upscale" }, ctx);
  assert.match(needs.output, /needs 1 source video/);
});

test("video_generate: a chat photo goes in as a data: URL on every surface; a missing photo is refused", async () => {
  const s = await withPhoto();
  const seen: { url: string; init: any }[] = [];
  const r = await createVideoGenerateTool({ media: media(fakeMind({ seen, script: [{ status: "succeeded", outputs: [{ url: signed("mj_abc"), mime: "video/mp4" }] }] })), store: s, sleep: noSleep }).run({ model: "minimax-h3", prompt: "x", start_photo: "p1" }, ctx);
  assert.equal(r.ok, true, r.output);
  assert.match(JSON.parse(seen.find((x) => x.url.endsWith("/generate"))!.init.body).image_urls[0], /^data:image\/png;base64,/);
  const none = await createVideoGenerateTool({ media: media(fakeMind()), store: s, sleep: noSleep }).run({ model: "minimax-h3", prompt: "x", start_photo: "p9" }, ctx);
  assert.match(none.output, /there is no photo p9/);
});

test("video_generate: a job over $1 is not started until the user confirmed, and cheaper options are offered", async () => {
  const seen: { url: string; init: any }[] = [];
  const m = media(fakeMind({ seen, script: [{ status: "succeeded", outputs: [{ url: signed("mj_abc"), mime: "video/mp4" }], cost_usd: 1.4 }] }));
  await m.models();
  const tool = createVideoGenerateTool({ media: m, sleep: noSleep });
  const r = await tool.run({ model: "veo-3.1", prompt: "a lighthouse in a storm" }, ctx);
  assert.equal(r.ok, false);
  assert.match(r.output, /not started.*Veo 3\.1.*about \$1\.40 or more.*cheaper options: MiniMax H3.*confirmed: true/);
  assert.equal(seen.filter((x) => x.url.endsWith("/media/generate")).length, 0);
  assert.equal((await tool.run({ model: "veo-3.1", prompt: "a lighthouse in a storm", confirmed: true }, ctx)).ok, true);
  const long = await tool.run({ model: "minimax-h3", prompt: "x", duration: 15 }, ctx);
  assert.equal(long.ok, true, "15 s x $0.0448 stays under the line");
});

test("video_generate: failure, 402 with MIND's message and its checkout link, 400, 429, 503, unknown model, signed out", async () => {
  const run = (f: typeof fetch, args: Record<string, unknown>) => createVideoGenerateTool({ media: media(f), sleep: noSleep }).run(args, ctx);
  const failed = await run(fakeMind({ script: [{ status: "failed", error: "content policy: faces of real people" }] }), { model: "minimax-h3", prompt: "x" });
  assert.match(failed.output, /MiniMax H3 could not make it: content policy.*Failed jobs are not charged/);
  const broke = await run(fakeMind({ submit: () => json({ error: "insufficient_credits", message: "This clip needs 40 credits; you have 12." }, 402) }), { model: "minimax-h3", prompt: "x" });
  assert.match(broke.output, /This clip needs 40 credits; you have 12\./);
  const payg = await run(fakeMind({ submit: () => json({ error: "payg_required", message: "Turn on pay-as-you-go to use video.", checkout_url: "https://m-i-n-d.ai/billing/checkout?x=1" }, 402) }), { model: "minimax-h3", prompt: "x" });
  assert.match(payg.output, /Turn on pay-as-you-go to use video\. Upgrade here: https:\/\/m-i-n-d\.ai\/billing\/checkout\?x=1/);
  const foreign = await run(fakeMind({ submit: () => json({ error: "payg_required", message: "Pay first.", checkout_url: "https://evil.test/pay" }, 402) }), { model: "minimax-h3", prompt: "x" });
  assert.doesNotMatch(foreign.output, /evil/);
  const bad = await run(fakeMind({ submit: () => json({ error: "invalid_request", message: "MiniMax H3: duration must be 4 to 15 seconds." }, 400) }), { model: "minimax-h3", prompt: "x", duration: 20 });
  assert.match(bad.output, /duration must be 4 to 15 seconds/);
  const inline = await run(fakeMind({ submit: () => json({ error: "invalid_request", message: "image_urls[0]: inline file is not a supported image." }, 400) }), { model: "minimax-h3", prompt: "x" });
  assert.match(inline.output, /inline file is not a supported image/);
  const upl = await run(fakeMind({ submit: () => json({ error: "input_upload_failed", message: "" }, 502) }), { model: "minimax-h3", prompt: "x" });
  assert.match(upl.output, /could not take in the attached file/);
  const busy = await run(fakeMind({ submit: () => json({ error: "rate_limited", message: "Too many media jobs. Try again in a minute." }, 429) }), { model: "minimax-h3", prompt: "x" });
  assert.match(busy.output, /Too many media jobs/);
  const off = await run(fakeMind({ submit: () => json({ error: "media_disabled", message: "x" }, 503) }), { model: "minimax-h3", prompt: "x" });
  assert.match(off.output, /switched off/);
  const unknown = await run(fakeMind(), { model: "nano-banana-2.1", prompt: "x" });
  assert.match(unknown.output, /not a video model.*veo-3\.1, minimax-h3/);
  const out = await createVideoGenerateTool({ media: new MediaClient({ endpoint: () => undefined }), sleep: noSleep }).run({ model: "veo-3.1", prompt: "x" }, ctx);
  assert.match(out.output, /sign in with MIND/);
});

test("video_generate: stopping the turn stops the wait, and a job that runs past the deadline is reported", async () => {
  const ac = new AbortController();
  let polls = 0;
  const r = await createVideoGenerateTool({ media: media(fakeMind({ script: [{ status: "running" }] })), sleep: async () => { if (++polls === 3) ac.abort(); } }).run({ model: "minimax-h3", prompt: "x" }, { ...ctx, signal: ac.signal });
  assert.equal(r.ok, false);
  assert.match(r.output, /stopped waiting for MiniMax H3 job mj_abc/);
  let t = 0;
  const late = await createVideoGenerateTool({ media: media(fakeMind({ script: [{ status: "running" }] }), () => t), deadlineMs: 60_000, sleep: async (ms) => { t += ms; } }).run({ model: "minimax-h3", prompt: "x" }, ctx);
  assert.match(late.output, /still working on job mj_abc/);
});

test("MediaClient.output: the signed MIND link, no auth header, only for this key's finished jobs", async () => {
  const done = (async () => json({ job_id: "mj_1", status: "succeeded", kind: "video", outputs: [{ url: signed("mj_1"), mime: null }] })) as any;
  const o = await new MediaClient({ endpoint: () => EP, fetchImpl: done }).output("mj_1");
  assert.deepEqual([o!.headers, o!.mime], [{}, "video/mp4"]);
  assert.equal(await new MediaClient({ endpoint: () => EP, fetchImpl: done }).output("../../etc"), undefined);
  const theirs = (async () => json({ error: "not_found", message: "No such job." }, 404)) as any;
  assert.equal(await new MediaClient({ endpoint: () => EP, fetchImpl: theirs }).output("mj_2"), undefined);
});

test("image_generate with a catalog model: made on the media API, stored as a chat photo, its MIND link remembered for reuse; no model keeps the default path", async () => {
  const seen: { url: string; init: any }[] = [];
  const out = signed("mj_img");
  const f = fakeMind({ seen, script: [{ status: "succeeded", kind: "image", outputs: [{ url: out, mime: "image/png" }], cost_usd: 0.039, credits_charged: 4 }] });
  const s = store();
  const links = new MediaLinks({ file: join(mkdtempSync(join(tmpdir(), "links-")), "l.json") });
  const LLM = { url: "https://mind.test/llm/chat/completions", via: "mind" as const, headers: () => ({ "X-API-Key": "mind_user" }) };
  const tool = createImageGenerateTool({ store: s, endpoint: () => LLM, media: media(f), links, sleep: noSleep, fetchImpl: f });
  const r = await tool.run({ prompt: "A red paper boat", model: "nano-banana-2.1", aspect_ratio: "4:5", resolution: "2k" }, ctx);
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /Generated an image with Nano Banana 2\.1 and saved it to this chat as photo p1 \(1x1\)/);
  assert.match(r.output, /\(\/sessions\/sess-1\/photos\/p1\)/);
  assert.equal(r.meta?.costUsd, 0.039);
  const body = JSON.parse(seen.find((x) => x.url.endsWith("/media/generate"))!.init.body);
  assert.deepEqual([body.model, body.aspect_ratio, body.resolution], ["nano-banana-2.1", "4:5", "2k"]);
  assert.ok(!seen.find((x) => x.url.includes("/file/"))!.init?.headers, "the signed file URL is fetched without the key");
  assert.equal(links.sourceOf("sess-1", "p1"), out);
  assert.equal(new MediaLinks({ file: (links as any).file }).sourceOf("sess-1", "p1"), out, "kept across restarts");
  // The photo goes straight back as a reference by its MIND link (no re-upload of its bytes).
  await tool.run({ prompt: "Make it night", model: "nano-banana-2.1", reference_photos: ["p1"] }, ctx);
  assert.deepEqual(JSON.parse(seen.filter((x) => x.url.endsWith("/media/generate")).at(-1)!.init.body).image_urls, [out]);
  assert.match((await tool.run({ prompt: "x", model: "veo-3.1" }, ctx)).output, /not a image model/);
});

test("expiry: a remembered MIND link near its end is not reused, and an expired output is reported plainly", async () => {
  let now = Date.now();
  const links = new MediaLinks({ now: () => now });
  await links.remember("s", "p1", signed("mj_1"));
  assert.ok(links.sourceOf("s", "p1"));
  now += 30 * 86400_000;
  assert.equal(links.sourceOf("s", "p1"), undefined, "the bytes are sent instead");
  const old = (async () => json({ job_id: "mj_1", status: "succeeded", kind: "video", outputs: [{ url: signed("mj_1"), mime: "video/mp4", expires_at: "2026-01-01T00:00:00Z" }] })) as any;
  assert.equal((await new MediaClient({ endpoint: () => EP, fetchImpl: old }).output("mj_1"))!.expired, true);
  const up = await createVideoGenerateTool({ media: new MediaClient({ endpoint: () => EP, fetchImpl: old }), sleep: noSleep }).run({ model: "topaz-video-upscale", source_videos: ["mj_1"] }, ctx);
  assert.match(up.output, /has expired/);
});

test("video_generate is offered on hosted sessions and with media words in the message", () => {
  assert.equal(hostedToolAllowed("video_generate"), true);
  const tool = createVideoGenerateTool({ media: new MediaClient({ endpoint: () => EP }) });
  assert.equal(tool.class, "read");
  assert.ok(computeFocus([tool], "make me a 10 second video of a dog surfing", []).toolNames.has("video_generate"));
  assert.ok(computeFocus([tool], "can Veo animate this", []).toolNames.has("video_generate"));
});

// ---------------------------------------------------------------- skills and white label
const VENDOR = /kie|openrouter|\bfal\b|redpanda/i;
const here = dirname(fileURLToPath(import.meta.url));
const skillsDir = join(here, "..", "..", "skills");

test("one skill per catalog model, named media-<id>, each loading cleanly and naming its model", () => {
  const dirs = readdirSync(skillsDir).filter((d) => d.startsWith("media-"));
  assert.deepEqual(dirs.filter((d) => d !== "media-studio" && d !== "media-workflows").sort(), FALLBACK_MODELS.map((m) => `media-${m.id}`).sort());
  const loaded = loadSkills({}, true);
  assert.deepEqual(loaded.problems, []);
  for (const m of FALLBACK_MODELS) {
    const s = loaded.skills.find((x) => x.name === `media-${m.id}`);
    assert.ok(s, m.id);
    assert.match(s!.body, new RegExp(`Model id: \`${m.id.replace(/\./g, "\\.")}\``));
    assert.ok(s!.triggers!.test(`use ${m.name}`) || s!.triggers!.test(m.name.toLowerCase()), `${m.id} trigger fires on its name`);
  }
  const studio = loaded.skills.find((x) => x.name === "media-studio")!;
  assert.ok(studio.body.length < 16_000);
  for (const m of FALLBACK_MODELS) assert.ok(studio.body.includes(m.name), `media-studio mentions ${m.name}`);
});

test("production-master: loads, white-labelled, fits one turn next to media-studio, names real routing models", () => {
  const loaded = loadSkills({}, true);
  const pm = loaded.skills.find((x) => x.name === "production-master")!;
  const studio = loaded.skills.find((x) => x.name === "media-studio")!;
  assert.ok(pm, "production-master loads");
  assert.ok(!VENDOR.test(pm.body + pm.description), "no provider names");
  assert.ok(pm.triggers!.test("make a lookbook for my brand") && pm.triggers!.test("product packshots") && pm.triggers!.test("keep a consistent character"));
  for (const id of ["nano-banana-pro", "nano-banana-2.1", "kling-3.0", "kling-4.0", "topaz-image-upscale", "veo-3.1-fast", "omnihuman-2.0"]) {
    const m = FALLBACK_MODELS.find((x) => x.id === id);
    assert.ok(m && pm.body.includes(m.name), `routes to ${id}`);
  }
  const p = skillsPrompt([studio, pm], { active: new Set(["media-studio", "production-master"]), budget: SKILLS_TURN_BUDGET });
  assert.deepEqual(p.on.map((x) => x.name).sort(), ["media-studio", "production-master"]);
});

test("every model skill is a full playbook and fits one turn next to media-studio", () => {
  const loaded = loadSkills({}, true);
  const studio = loaded.skills.find((x) => x.name === "media-studio")!;
  const sections = ["## Best at", "## Weak at / avoid for", "## Inputs and limits", "## How it reads prompts", "## Settings recipes", "## Sample prompts", "## Failure modes and fixes", "## Pick another model when", "## Price"];
  for (const m of FALLBACK_MODELS) {
    const s = loaded.skills.find((x) => x.name === `media-${m.id}`)!;
    for (const h of sections) assert.ok(s.body.includes(h), `media-${m.id} has ${h}`);
    assert.ok(s.body.length <= 6_500, `media-${m.id} is ${s.body.length} chars (cap 6,500, gen-media-skills.py MAX_BODY)`);
    // A turn that names the model loads media-studio and the model skill in full.
    const p = skillsPrompt([studio, s], { active: new Set(["media-studio", s.name]), budget: SKILLS_TURN_BUDGET });
    assert.deepEqual(p.on.map((x) => x.name).sort(), ["media-studio", s.name].sort(), `media-studio + media-${m.id} fit SKILLS_TURN_BUDGET`);
  }
});

test("white label: no media skill, tool description or tool message names a hosting vendor", async () => {
  for (const d of readdirSync(skillsDir).filter((x) => x.startsWith("media-"))) {
    const f = join(skillsDir, d, "SKILL.md");
    assert.ok(existsSync(f), f);
    assert.doesNotMatch(readFileSync(f, "utf8"), VENDOR, `${d}/SKILL.md names a vendor`);
  }
  const m = media(fakeMind({ script: [{ status: "failed", error: "fal.ai upstream error via openrouter (kie task 123)" }] }));
  const video = createVideoGenerateTool({ media: m, sleep: noSleep });
  const image = createImageGenerateTool({ store: store(), endpoint: () => undefined, media: m, sleep: noSleep });
  for (const t of [video, image]) assert.doesNotMatch(JSON.stringify(t.spec), VENDOR, `${t.spec.name} spec`);
  const outputs = [
    await video.run({ model: "minimax-h3", prompt: "x" }, ctx),
    await video.run({ model: "nope", prompt: "x" }, ctx),
    await image.run({ prompt: "x" }, ctx),
    await image.run({ prompt: "x", model: "nano-banana-2.1" }, ctx),
  ];
  for (const r of outputs) assert.doesNotMatch(r.output, VENDOR, r.output);
  assert.equal(cleanText("Redpanda queue at https://queue.fal.run/abc"), "the studio queue at [link]");
  for (const x of FALLBACK_MODELS) assert.doesNotMatch(JSON.stringify(x), VENDOR);
});

test("production briefs switch on the media tools and production-master (sandbox miss, Dec 5 2026)", () => {
  const loaded = loadSkills({}, true).skills;
  const tools = new Set(["image_generate", "video_generate", "media_workflow", "skill_load"]);
  for (const msg of [
    "I sell linen shirts. Make me a lookbook: 5 looks on one consistent model in a Mediterranean town. Just show me the plan and cost first, don't generate yet.",
    "I need e-commerce packshots of my serum",
    "plan a fashion campaign for my brand",
    "make a headshot of me for LinkedIn",
  ]) {
    assert.ok(groupsForMessage(msg).has("photos" as any), `photos tools on for: ${msg}`);
    const on = activeSkills(loaded as any, { message: msg, groups: groupsForMessage(msg) as any, recent: new Set(), toolNames: tools });
    if (!/headshot/.test(msg)) assert.ok(on.has("production-master"), `production-master on for: ${msg}`);
  }
  const email = activeSkills(loaded as any, { message: "draft an email campaign for our newsletter", groups: new Set(), recent: new Set(), toolNames: tools });
  assert.ok(!email.has("production-master"), "an email campaign does not load production-master");
});
