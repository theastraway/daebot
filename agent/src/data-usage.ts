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

/** DATA_DIR fill as last measured, for /health. alarm = over ALARM_PCT used (cleared again below ALARM_CLEAR_PCT). */
export interface DiskStatus { usedPct: number; usedMB: number; freeMB: number; totalMB: number; alarm: boolean; alarmPct: number; at: string; alarmSince?: string }
// DAEBOT_DISK_ALARM_PCT moves the alarm line (e.g. on the sandbox, to see the alarm fire on a near-empty disk); it clears 5 points lower.
const ALARM_ENV = Number(process.env.DAEBOT_DISK_ALARM_PCT ?? "");
export const ALARM_PCT = Number.isFinite(ALARM_ENV) && ALARM_ENV > 0 && ALARM_ENV < 100 ? ALARM_ENV : 70;
export const ALARM_CLEAR_PCT = Math.max(0, ALARM_PCT - 5);
const ALARM_REPEAT_MS = 24 * 3600_000;
let lastStatus: DiskStatus | undefined;
/** The last disk status the monitor recorded (undefined until it has run once, and on servers that do not run it). */
export function diskStatus(): DiskStatus | undefined { return lastStatus; }

export interface DiskAlarm { usedPct: number; usedMB: number; freeMB: number; totalMB: number; root: string; first: boolean }
/**
 * Tracks the alarm state for one disk reading: raises it above ALARM_PCT, clears it below ALARM_CLEAR_PCT (so a disk sitting at the
 * line does not flap), and says when to notify: on the first crossing, then at most once a day while it stays high.
 */
export function createDiskAlarm(o: { alarmPct?: number; clearPct?: number; repeatMs?: number } = {}) {
  const alarmPct = o.alarmPct ?? ALARM_PCT, clearPct = o.clearPct ?? ALARM_CLEAR_PCT, repeatMs = o.repeatMs ?? ALARM_REPEAT_MS;
  let on = false, since = 0, lastNotified = 0;
  return {
    /** Updates the state from one reading. notify = send an alarm now (first = it just crossed the line). */
    observe(usedPct: number, now = Date.now()): { alarm: boolean; notify: boolean; first: boolean; since?: number } {
      if (!on && usedPct > alarmPct) { on = true; since = now; lastNotified = now; return { alarm: true, notify: true, first: true, since }; }
      if (on && usedPct < clearPct) { on = false; since = 0; return { alarm: false, notify: false, first: false }; }
      if (on && now - lastNotified >= repeatMs) { lastNotified = now; return { alarm: true, notify: true, first: false, since }; }
      return { alarm: on, notify: false, first: false, ...(on ? { since } : {}) };
    },
    /** The notification could not be delivered (MIND unreachable): try again after `retryMs`, not a day later. */
    failed(now = Date.now(), retryMs = 15 * 60_000): void { if (on) lastNotified = now - repeatMs + retryMs; },
  };
}

/** Text of the MIND entry for a disk alarm (operator-facing; no email or message is sent). */
export function alarmEntry(a: DiskAlarm, top: UsageEntry[] = [], label = "daebot.live"): { title: string; content: string } {
  const day = new Date().toISOString().slice(0, 10);
  const lines = [
    `${label} DATA_DIR ${a.root} is ${a.usedPct}% full (${mb(a.usedMB * 1048576)} used of ${mb(a.totalMB * 1048576)}, ${mb(a.freeMB * 1048576)} free), over the ${ALARM_PCT}% alarm line${a.first ? "" : " (still high; repeated daily)"}.`,
    `Measured ${new Date().toISOString()} by the data-usage monitor (agent/src/data-usage.ts). /health shows the same reading under "disk".`,
    `At 100% sign-ins fail with ENOSPC (outage Dec 12 2026, entry f6c06283). Busy threads keep only their newest transcript hot and archive the rest gzipped; cold sessions are gzipped hourly.`,
    ...(top.length ? ["Biggest paths now:", ...top.slice(0, 10).map((e) => `- ${mb(e.bytes)} ${e.path}${e.dir ? `/ (${e.files} files)` : ""}`)] : []),
    `Next step: check what grew (the data-usage log lines in Render), then free space without deleting chats, or decide on a disk resize (that is a spend decision for Anthony).`,
  ];
  return { title: `${label} disk ${a.usedPct}% full - alarm over ${ALARM_PCT}% on ${day}`, content: lines.join("\n") };
}

type Compact = (idleMs: number) => Promise<{ files: number; before: number; after: number; failed: number; inPlace?: number }>;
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
export function startDataUsageMonitor(root: string, o: { log?: (line: string) => void; everyMs?: number; delayMs?: number; compact?: Compact; checkEveryMs?: number; onAlarm?: (a: DiskAlarm, top: UsageEntry[]) => Promise<unknown> | void } = {}): () => void {
  const log = o.log ?? ((l: string) => console.error(l));
  const alarm = createDiskAlarm();
  /** A cheap statfs reading: updates /health's "disk" and raises the >70% alarm (log line + onAlarm, i.e. a MIND entry). */
  const check = async (top?: UsageEntry[]): Promise<void> => {
    const d = await diskStats(root);
    if (!d) return;
    const now = Date.now();
    const st = alarm.observe(d.usedPct, now);
    const MB = (b: number) => Math.round((b / 1048576) * 10) / 10;
    lastStatus = { usedPct: d.usedPct, usedMB: MB(d.used), freeMB: MB(d.free), totalMB: MB(d.total), alarm: st.alarm, alarmPct: ALARM_PCT, at: new Date(now).toISOString(), ...(st.since ? { alarmSince: new Date(st.since).toISOString() } : {}) };
    if (!st.notify) return;
    log(`data-usage: ALARM ${root} is ${d.usedPct}% full (over ${ALARM_PCT}%), ${mb(d.free)} free`);
    if (o.onAlarm) {
      try { await o.onAlarm({ usedPct: d.usedPct, usedMB: MB(d.used), freeMB: MB(d.free), totalMB: MB(d.total), root, first: st.first }, top ?? (await scanUsage(root, { top: 10 })).top); log("data-usage: alarm logged to MIND"); }
      catch (e) { alarm.failed(); log(`data-usage: could not log the alarm to MIND (retry in 15 min): ${String((e as Error)?.message ?? e).slice(0, 160)}`); }
    }
  };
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
        if (c.files || c.failed || boot) log(`data-usage: gzipped ${c.files} sessions idle over ${Math.round(idle / HOUR)}h: ${mb(c.before)} -> ${mb(c.after)}${c.inPlace ? ` (${c.inPlace} in place, disk was full)` : ""}${c.failed ? `, ${c.failed} failed` : ""}`);
      }
      const report = await scanUsage(root);
      for (const l of usageLines(report)) log(l);
      await check(report.top);
    } catch (e) { log(`data-usage: scan failed: ${String((e as Error)?.message ?? e).slice(0, 200)}`); }
  };
  const first = setTimeout(() => void run(true), o.delayMs ?? 3000);
  const timer = setInterval(() => void run(false), o.everyMs ?? 3600_000);
  // Between the hourly scans, a statfs every 5 minutes keeps /health current and catches a fast fill.
  const quick = setInterval(() => void check().catch(() => {}), o.checkEveryMs ?? 5 * 60_000);
  first.unref?.(); timer.unref?.(); quick.unref?.();
  return () => { clearTimeout(first); clearInterval(timer); clearInterval(quick); };
}
