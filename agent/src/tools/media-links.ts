// Which chat photo came from which signed MIND link.
//
// An image a catalog model made in this chat was downloaded from a signed MIND output link (valid 30 days). The link is remembered per chat photo,
// so the image can go straight back to MIND as a reference or a start frame without uploading its bytes again. Any other chat photo is sent as a
// data: URL (tools/media.ts photoUrls). The link is never shown to the user.
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { PhotoLinks } from "./media.ts";

/** A signed MIND URL carries exp=<unix seconds>; undefined when it has none. */
const expOf = (url: string): number | undefined => { try { const e = Number(new URL(url).searchParams.get("exp")); return Number.isFinite(e) && e > 0 ? e * 1000 : undefined; } catch { return undefined; } };

/** Per owner: chat photo -> the MIND link it came from. Persisted to a small JSON file when given one. */
export class MediaLinks implements PhotoLinks {
  private map: Record<string, string> = {};
  private file?: string;
  private now: () => number;

  constructor(o: { file?: string; now?: () => number } = {}) {
    this.file = o.file;
    this.now = o.now ?? Date.now;
    if (this.file) { try { const j = JSON.parse(readFileSync(this.file, "utf8")); if (j && typeof j === "object") this.map = j; } catch { /* none yet */ } }
  }

  /** The link, while it has at least an hour left (time for the job to start); undefined otherwise, so the bytes are sent instead. */
  sourceOf(sessionId: string, photoId: string): string | undefined {
    const u = this.map[`${sessionId}\u0000${photoId}`];
    if (!u) return undefined;
    const exp = expOf(u);
    return exp !== undefined && exp - this.now() < 60 * 60_000 ? undefined : u;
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
}
