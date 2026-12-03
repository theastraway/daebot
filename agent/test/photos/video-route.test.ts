// GET /sessions/:id/videos/:job: a clip video_generate made, streamed through the chat's own origin (Range passed on), 404 for a job the
// owner's runtime cannot read, 401 without the token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startGateway } from "../../src/gateway/index.ts";
import type { Runtime } from "../../src/types.ts";
import { PhotoStore } from "../../src/photos.ts";
import { signPhotoToken } from "../../src/tools/media-links.ts";
import { auth, fakeRuntime, http, tmpStatic } from "../gateway/helpers.ts";

const CLIP = Buffer.from("not really an mp4, but bytes all the same");

test("video route: streams the owner's finished job, passes Range, 404 for anything else, 401 without auth", async () => {
  const seenRange: (string | undefined)[] = [];
  const up = createServer((req, res) => {
    seenRange.push(req.headers.range);
    if (req.headers.range === "bytes=0-3") { res.writeHead(206, { "content-type": "video/mp4", "content-range": `bytes 0-3/${CLIP.length}`, "content-length": "4" }); res.end(CLIP.subarray(0, 4)); return; }
    res.writeHead(200, { "content-type": "video/mp4", "content-length": String(CLIP.length) });
    res.end(CLIP);
  });
  await new Promise<void>((r) => up.listen(0, "127.0.0.1", () => r()));
  const upUrl = `http://127.0.0.1:${(up.address() as any).port}/clip.mp4`;
  const asked: [string, number | undefined][] = [];
  const base = fakeRuntime();
  const runtime: Runtime = { ...base, async mediaOutput(job, i) { asked.push([job, i]); return job === "job_ok" ? { url: upUrl, mime: "video/mp4", headers: {} } : undefined; } };
  const gw = await startGateway({ runtime, port: 0, staticDir: tmpStatic().dir, tokenPath: join(mkdtempSync(join(tmpdir(), "vid-")), "tok") });
  try {
    const A = auth(gw.token);
    const sid = JSON.parse((await http(gw.url, "POST", "/sessions", { headers: A, body: { surface: "web" } })).body).sessionId as string;
    const full = await fetch(`${gw.url}/sessions/${sid}/videos/job_ok`, { headers: A });
    assert.equal(full.status, 200);
    assert.equal(full.headers.get("content-type"), "video/mp4");
    assert.equal(full.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), CLIP);
    const part = await fetch(`${gw.url}/sessions/${sid}/videos/job_ok`, { headers: { ...A, range: "bytes=0-3" } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("content-range"), `bytes 0-3/${CLIP.length}`);
    assert.equal((await part.arrayBuffer()).byteLength, 4);
    assert.equal((await fetch(`${gw.url}/sessions/${sid}/videos/job_other`, { headers: A })).status, 404);
    await fetch(`${gw.url}/sessions/${sid}/videos/job_ok/1`, { headers: A }).then((r) => r.arrayBuffer());
    assert.deepEqual(asked.at(-1), ["job_ok", 1]);
    assert.equal((await fetch(`${gw.url}/sessions/${sid}/videos/job_ok`)).status, 401);
    assert.deepEqual(seenRange.slice(0, 2), [undefined, "bytes=0-3"]);
  } finally {
    await gw.close();
    up.close();
  }
});

test("media-in route: a signed link opens exactly one chat photo until it expires; nothing else", async () => {
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const photos = new PhotoStore({ dir: mkdtempSync(join(tmpdir(), "mi-")), owner: "owner" });
  await photos.add("s1", [{ name: "a.png", mime: "image/png", kind: "photo", data: PNG, width: 1, height: 1 }]);
  const prev = process.env.DAEBOT_SECRET_KEY;
  const secret = "z".repeat(40);
  process.env.DAEBOT_SECRET_KEY = secret;
  const gw = await startGateway({ runtime: { ...fakeRuntime(), photos }, port: 0, staticDir: tmpStatic().dir, tokenPath: join(mkdtempSync(join(tmpdir(), "mi-")), "tok") });
  try {
    const tok = (pid: string, exp = Date.now() + 60_000, s = secret) => signPhotoToken(s, { owner: "owner", sid: "s1", pid, exp });
    const okRes = await fetch(`${gw.url}/media-in/${tok("p1")}`);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await okRes.arrayBuffer()), PNG);
    assert.equal((await fetch(`${gw.url}/media-in/${tok("p2")}`)).status, 404, "no such photo");
    assert.equal((await fetch(`${gw.url}/media-in/${tok("p1", Date.now() - 1)}`)).status, 404, "expired");
    assert.equal((await fetch(`${gw.url}/media-in/${tok("p1", undefined, "w".repeat(40))}`)).status, 404, "wrong key");
    assert.equal((await fetch(`${gw.url}/media-in/garbage`)).status, 404);
  } finally {
    await gw.close();
    if (prev === undefined) delete process.env.DAEBOT_SECRET_KEY; else process.env.DAEBOT_SECRET_KEY = prev;
  }
});
