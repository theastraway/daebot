// How a chat photo becomes a URL MIND's media API can read (it takes http(s) URLs only, never inline bytes).
//
// 1. Images a catalog model made in this chat came from a signed MIND link (valid 30 days). That link is remembered per chat photo, so the image can
//    go straight back as a reference or a start frame, from any surface.
// 2. On a server the internet can reach (hosted daebot.live), any chat photo gets a short-lived signed link to GET /media-in/<token>, which serves
//    only that one photo of that one owner's chat until it expires. The token is an HMAC with a key derived from DAEBOT_SECRET_KEY.
// Neither link is ever shown to the user.
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { PhotoLinks } from "./media.ts";

const LINK_TTL_MS = 2 * 60 * 60_000;
const b64u = (b: Buffer | string): string => Buffer.from(b).toString("base64url");

function keyOf(secret: string): Buffer { return createHmac("sha256", secret).update("daebot-media-photo-link-v1").digest(); }

export interface PhotoLinkClaim { owner: string; sid: string; pid: string; exp: number }

/** A signed path segment for one photo. */
export function signPhotoToken(secret: string, c: PhotoLinkClaim): string {
  const body = b64u(JSON.stringify([c.owner, c.sid, c.pid, c.exp]));
  return `${body}.${b64u(createHmac("sha256", keyOf(secret)).update(body).digest())}`;
}

/** The claim of a valid, unexpired token; undefined for anything else. */
export function verifyPhotoToken(secret: string, token: string, now = Date.now()): PhotoLinkClaim | undefined {
  const m = /^([A-Za-z0-9_-]{8,2000})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m || !secret) return undefined;
  const want = createHmac("sha256", keyOf(secret)).update(m[1]).digest();
  const got = Buffer.from(m[2], "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return undefined;
  try {
    const [owner, sid, pid, exp] = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
    if (typeof owner !== "string" || typeof sid !== "string" || typeof pid !== "string" || typeof exp !== "number" || exp < now) return undefined;
    return { owner, sid, pid, exp };
  } catch { return undefined; }
}

/** A signed MIND URL carries exp=<unix seconds>; undefined when it has none. */
const expOf = (url: string): number | undefined => { try { const e = Number(new URL(url).searchParams.get("exp")); return Number.isFinite(e) && e > 0 ? e * 1000 : undefined; } catch { return undefined; } };

/** Per owner: which chat photo came from which MIND link, plus the public signer when this server has a public origin. */
export class MediaLinks implements PhotoLinks {
  private map: Record<string, string> = {};
  private file?: string;
  private owner: string;
  private secret?: string;
  private publicBase?: string;
  private now: () => number;

  constructor(o: { owner: string; file?: string; secret?: string; publicBase?: string; now?: () => number }) {
    this.owner = o.owner;
    this.file = o.file;
    this.secret = o.secret || undefined;
    this.publicBase = o.publicBase?.replace(/\/+$/, "") || undefined;
    this.now = o.now ?? Date.now;
    if (this.file) { try { const j = JSON.parse(readFileSync(this.file, "utf8")); if (j && typeof j === "object") this.map = j; } catch { /* none yet */ } }
  }

  sourceOf(sessionId: string, photoId: string): string | undefined {
    const u = this.map[`${sessionId}\u0000${photoId}`];
    if (!u) return undefined;
    const exp = expOf(u);
    return exp !== undefined && exp - this.now() < 60 * 60_000 ? undefined : u; // an hour of slack for the job to start
  }

  async remember(sessionId: string, photoId: string, url: string): Promise<void> {
    if (!/^https:\/\//i.test(url)) return;
    this.map[`${sessionId}\u0000${photoId}`] = url;
    const now = this.now();
    for (const [k, v] of Object.entries(this.map)) { const e = expOf(v); if (e !== undefined && e < now) delete this.map[k]; }
    if (!this.file) return;
    try {
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(this.map), { mode: 0o600 });
      await rename(tmp, this.file);
    } catch { /* the in-memory copy still serves this process */ }
  }

  publicLink(sessionId: string, photoId: string): string | undefined {
    if (!this.secret || !this.publicBase) return undefined;
    return `${this.publicBase}/media-in/${signPhotoToken(this.secret, { owner: this.owner, sid: sessionId, pid: photoId, exp: this.now() + LINK_TTL_MS })}`;
  }
}

/** This server's public origin, when it has one: DAEBOT_PUBLIC_URL, else the first allowed host of a hosted deployment. Never localhost. */
export function publicBaseFrom(env: Record<string, string | undefined>, hosted: boolean): string | undefined {
  const explicit = (env.DAEBOT_PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
  if (/^https:\/\//i.test(explicit)) return explicit;
  if (!hosted) return undefined;
  const host = (env.ALLOWED_HOSTS ?? env.RENDER_EXTERNAL_HOSTNAME ?? "").split(",")[0]?.trim().toLowerCase();
  return host && host !== "localhost" && !/^127\./.test(host) ? `https://${host}` : undefined;
}
