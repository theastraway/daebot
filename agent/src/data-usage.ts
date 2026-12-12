// What fills DATA_DIR (/data on Render, a 1 GB disk). Hosted servers log it on boot and every hour, prefixed "data-usage:", so the Render
// logs show the biggest paths and the free space without a shell on the box. Read-only, except pruneStaleTmp(), which removes the
// half-written "*.tmp" files an atomic write leaves behind when the disk is full (they were never renamed into place, so no data is lost).
import { lstat, readdir, statfs, unlink } from "node:fs/promises";
import { join, relative } from "node:path";

export interface UsageEntry { path: string; bytes: number; files: number; dir: boolean }
export interface DiskStats { total: number; free: number; used: number; usedPct: number }
export interface UsageReport { root: string; bytes: number; files: number; top: UsageEntry[]; disk?: DiskStats; truncated: boolean }

/** Bytes a file really takes on disk (du), falling back to its length. */
function onDisk(st: { blocks?: number; size: number }): number { return typeof st.blocks === "number" && st.blocks > 0 ? st.blocks * 512 : st.size; }

/**
 * Walks `root` (never following symlinks) and returns the `top` biggest paths: folders up to `depth` levels deep and single files at any
 * depth, biggest first. Stops after `maxEntries` paths (truncated: true) so a huge tree cannot stall the server.
 */
export async function scanUsage(root: string, o: { top?: number; depth?: number; maxEntries?: number } = {}): Promise<UsageReport> {
  const topN = o.top ?? 30, maxDepth = o.depth ?? 3, maxEntries = o.maxEntries ?? 200_000;
  const dirs: UsageEntry[] = [];
  const files: UsageEntry[] = [];
  let seen = 0, truncated = false;
  async function walk(p: string, depth: number): Promise<{ bytes: number; files: number }> {
    let names: string[] = [];
    try { names = await readdir(p); } catch { return { bytes: 0, files: 0 }; }
    let bytes = 0, count = 0;
    for (const n of names) {
      if (++seen > maxEntries) { truncated = true; break; }
      const c = join(p, n);
      let st;
      try { st = await lstat(c); } catch { continue; }
      if (st.isDirectory()) {
        const sub = await walk(c, depth + 1);
        bytes += sub.bytes + onDisk(st); count += sub.files;
        if (depth + 1 <= maxDepth) dirs.push({ path: relative(root, c), bytes: sub.bytes + onDisk(st), files: sub.files, dir: true });
      } else {
        const b = onDisk(st);
        bytes += b; count++;
        files.push({ path: relative(root, c), bytes: b, files: 1, dir: false });
        if (files.length > topN * 4) { files.sort((a, b) => b.bytes - a.bytes); files.length = topN; }
      }
    }
    return { bytes, files: count };
  }
  const total = await walk(root, 0);
  const top = [...dirs, ...files].sort((a, b) => b.bytes - a.bytes).slice(0, topN);
  return { root, bytes: total.bytes, files: total.files, top, disk: await diskStats(root), truncated };
}

export async function diskStats(root: string): Promise<DiskStats | undefined> {
  try {
    const s = await statfs(root);
    const total = s.blocks * s.bsize, free = s.bavail * s.bsize, used = total - s.bfree * s.bsize;
    return { total, free, used, usedPct: total > 0 ? Math.round((used / total) * 1000) / 10 : 0 };
  } catch { return undefined; }
}

export const mb = (b: number): string => `${(b / 1048576).toFixed(1)}MB`;

/** The log lines for one report: the df line (with a WARNING above `warnPct`), then one line per top path. */
export function usageLines(r: UsageReport, warnPct = 85): string[] {
  const out: string[] = [];
  const d = r.disk;
  if (d) out.push(`data-usage: df ${r.root} total=${mb(d.total)} used=${mb(d.used)} free=${mb(d.free)} (${d.usedPct}% used)`);
  if (d && d.usedPct > warnPct) out.push(`data-usage: WARNING ${r.root} is ${d.usedPct}% full (over ${warnPct}%); free space before it fills`);
  out.push(`data-usage: tree ${r.root} ${mb(r.bytes)} in ${r.files} files${r.truncated ? " (scan truncated)" : ""}`);
  r.top.forEach((e, i) => out.push(`data-usage: #${i + 1} ${mb(e.bytes)} ${e.dir ? `${e.path}/ (${e.files} files)` : e.path}`));
  return out;
}

/** Removes "*.tmp" files older than `minAgeMs` anywhere under root: leftovers of atomic writes that failed (ENOSPC, crash). Idempotent. */
export async function pruneStaleTmp(root: string, o: { minAgeMs?: number; now?: number } = {}): Promise<{ removed: number; bytes: number }> {
  const minAge = o.minAgeMs ?? 10 * 60_000, now = o.now ?? Date.now();
  let removed = 0, bytes = 0;
  async function walk(p: string): Promise<void> {
    let names: string[] = [];
    try { names = await readdir(p); } catch { return; }
    for (const n of names) {
      const c = join(p, n);
      let st;
      try { st = await lstat(c); } catch { continue; }
      if (st.isDirectory()) { await walk(c); continue; }
      if (!st.isFile() || !n.endsWith(".tmp") || now - st.mtimeMs < minAge) continue;
      try { await unlink(c); removed++; bytes += onDisk(st); } catch { /* next boot tries again */ }
    }
  }
  await walk(root);
  return { removed, bytes };
}

<<<<<<< HEAD
type Compact = (idleMs: number) => Promise<{ files: number; before: number; after: number; failed: number }>;
=======
type Compact = (idleMs: number) => Promise<{ files: number; before: number; after: number; failed: number; inPlace?: number }>;
>>>>>>> fix/compact-inplace-bootstrap
const HOUR = 3600_000;
/** How long a session must sit unwritten before it is gzipped: the fuller the disk, the sooner. */
export function compactIdleFor(usedPct: number | undefined): number {
  if (usedPct === undefined || usedPct > 85) return HOUR;
  return usedPct > 60 ? 24 * HOUR : 7 * 24 * HOUR;
}

/**
 * Hosted boot: prune stale tmp files, gzip cold sessions (`compact`, the session store's compactCold), and log the usage report; then the
 * compaction and report again every `everyMs` (default 1 hour). This is the cap on DATA_DIR: transcripts are the only thing that grows
 * without a limit, and gzip keeps them about a tenth of their size. Never throws.
 */
export function startDataUsageMonitor(root: string, o: { log?: (line: string) => void; everyMs?: number; delayMs?: number; compact?: Compact } = {}): () => void {
  const log = o.log ?? ((l: string) => console.error(l));
  const run = async (boot: boolean): Promise<void> => {
    try {
      if (boot) {
        const t = await pruneStaleTmp(root);
        log(`data-usage: boot prune of stale *.tmp files removed ${t.removed} (${mb(t.bytes)})`);
      }
      if (o.compact) {
        const pct = (await diskStats(root))?.usedPct;
        const idle = compactIdleFor(pct);
        const c = await o.compact(idle);
<<<<<<< HEAD
        if (c.files || c.failed || boot) log(`data-usage: gzipped ${c.files} sessions idle over ${Math.round(idle / HOUR)}h: ${mb(c.before)} -> ${mb(c.after)}${c.failed ? `, ${c.failed} failed` : ""}`);
=======
        if (c.files || c.failed || boot) log(`data-usage: gzipped ${c.files} sessions idle over ${Math.round(idle / HOUR)}h: ${mb(c.before)} -> ${mb(c.after)}${c.inPlace ? ` (${c.inPlace} in place, disk was full)` : ""}${c.failed ? `, ${c.failed} failed` : ""}`);
>>>>>>> fix/compact-inplace-bootstrap
      }
      for (const l of usageLines(await scanUsage(root))) log(l);
    } catch (e) { log(`data-usage: scan failed: ${String((e as Error)?.message ?? e).slice(0, 200)}`); }
  };
  const first = setTimeout(() => void run(true), o.delayMs ?? 3000);
  const timer = setInterval(() => void run(false), o.everyMs ?? 3600_000);
  first.unref?.(); timer.unref?.();
  return () => { clearTimeout(first); clearInterval(timer); };
}
