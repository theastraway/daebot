// The gateway's own load, measured cheaply: memory, live and busy sessions, open event streams, and how late the event loop runs
// (p50/p99 delay, the first thing that rises when thousands of users share one process). loadLine() is one log line; the gateway prints
// it every LOAD_LOG_MS so Render's logs show the trend without any dashboard or secret. Nothing here is per user.
import { monitorEventLoopDelay } from "node:perf_hooks";
import v8 from "node:v8";

export const LOAD_LOG_MS = 5 * 60_000;

// Timings worth watching between load lines (voice time to first audio, the speech writer). Bounded: at most TIMING_KEEP samples per
// name per window, then reset by the load line. noteTiming is cheap enough to call on every request.
const TIMING_KEEP = 2_000;
const timings = new Map<string, number[]>();
export function noteTiming(name: string, ms: number): void {
  if (!Number.isFinite(ms) || ms < 0) return;
  let a = timings.get(name);
  if (!a) { if (timings.size >= 32) return; timings.set(name, (a = [])); }
  if (a.length < TIMING_KEEP) a.push(ms);
}
/** "tts_first_byte n=12 p50=840ms p95=2100ms" for every timing seen since the last call, then clears them. */
export function drainTimings(): string {
  const out: string[] = [];
  for (const [name, a] of [...timings].sort()) {
    if (!a.length) continue;
    const s = [...a].sort((x, y) => x - y);
    const q = (p: number) => Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))]);
    out.push(`${name} n=${s.length} p50=${q(0.5)}ms p95=${q(0.95)}ms`);
  }
  timings.clear();
  return out.join(" ");
}

// Stall attribution. The load line shows the event loop's worst delay (max=), not what caused it. Work notes what it is starting
// (noteActivity: a request's method and route, a timer job's name) into a small ring; a 100 ms watchdog that wakes late by more than
// STALL_MS prints one "stall" line naming what started just before. Cheap: a ring write per request, nothing per user is kept.
const RING = 32;
const ring: { t: number; label: string }[] = [];
let ringAt = 0;
export function noteActivity(label: string): void { ring[ringAt++ % RING] = { t: performance.now(), label: label.slice(0, 60) }; }
/** "/bots/b_x1y2/routines/r_9" -> "/bots/:id/routines/:id": a route, never an id or a name. */
export function routeOf(path: string): string {
  return path.split("/").slice(0, 5).map((p) => (/^[a-z]{1,3}_[A-Za-z0-9_-]+$|^\d+$|^[0-9a-f-]{16,}$|%|@|\./i.test(p) ? ":id" : p.slice(0, 24))).join("/") || "/";
}
/** What started in [from, to] (ms, performance.now clock), newest first, deduped: the suspects for a stall in that span. */
export function activityBetween(from: number, to: number, max = 6): string[] {
  const seen = new Set<string>();
  return ring.filter((x) => x && x.t >= from && x.t <= to).sort((a, b) => b.t - a.t).map((x) => x.label).filter((l) => !seen.has(l) && seen.add(l)).slice(0, max);
}
export const STALL_MS = 400;
export function startStallWatch(write: (line: string) => void, o: { everyMs?: number; stallMs?: number; now?: () => number } = {}) {
  const every = o.everyMs ?? 100, limit = o.stallMs ?? STALL_MS, now = o.now ?? (() => performance.now());
  let last = now();
  const check = () => {
    const t = now(), lag = t - last - every;
    if (lag > limit) {
      const who = activityBetween(last - 3000, t);
      noteTiming("stall", lag);
      write(`stall ${Math.round(lag)}ms after: ${who.length ? who.join(", ") : "nothing labelled (GC or an unlabelled callback)"}\n`);
    }
    last = t;
  };
  const timer = setInterval(check, every); timer.unref?.();
  return { check, stop() { clearInterval(timer); } };
}

export interface LoadInputs { liveSessions: number; busySessions: number; streams?: number; /** live sessions with no person behind them (routines, autopilot, bot DMs) */ backgroundSessions?: number }
export interface LoadSnapshot { rssMb: number; heapMb: number; liveSessions: number; busySessions: number; streams: number; backgroundSessions: number; heapLimitMb: number; loopP50Ms: number; loopP99Ms: number; loopMaxMs: number; uptimeMin: number }

export function createLoadMeter() {
  const RES_MS = 20;
  const h = monitorEventLoopDelay({ resolution: RES_MS });
  h.enable();
  return {
    snapshot(i: LoadInputs): LoadSnapshot {
      const m = process.memoryUsage();
      // The histogram measures each sampling timer's whole wait, which includes the RES_MS it was set for: the lag is what is left over.
      const ms = (ns: number) => Math.max(0, Math.round(((Number.isFinite(ns) ? ns : 0) / 1e6 - RES_MS) * 10) / 10);
      const s = { rssMb: Math.round(m.rss / 1048576), heapMb: Math.round(m.heapUsed / 1048576), liveSessions: i.liveSessions, busySessions: i.busySessions, streams: i.streams ?? 0, backgroundSessions: i.backgroundSessions ?? 0, heapLimitMb: Math.round(v8.getHeapStatistics().heap_size_limit / 1048576), loopP50Ms: ms(h.percentile(50)), loopP99Ms: ms(h.percentile(99)), loopMaxMs: ms(h.max), uptimeMin: Math.round(process.uptime() / 60) };
      h.reset();
      return s;
    },
    stop() { h.disable(); },
  };
}

/** Prints the load line on a timer: the first one LOAD_FIRST_MS after boot, then every everyMs, and once more (tagged "final") from
 *  emit("final") when the process is stopped. Each line carries the timings gathered since the one before, so a deploy restart no
 *  longer throws away a window of voice timings before it reaches the log. */
export const LOAD_FIRST_MS = 60_000;
export function startLoadLog(o: { write: (line: string) => void; inputs: () => LoadInputs; everyMs?: number; firstMs?: number }) {
  const meter = createLoadMeter();
  const emit = (tag?: string) => {
    const t = drainTimings();
    o.write(`${loadLine(meter.snapshot(o.inputs()))}${tag ? ` ${tag}` : ""}${t ? ` | ${t}` : ""}\n`);
  };
  const first = setTimeout(() => emit(), o.firstMs ?? LOAD_FIRST_MS); first.unref?.();
  const every = setInterval(() => emit(), o.everyMs ?? LOAD_LOG_MS); every.unref?.();
  return { emit, stop() { clearTimeout(first); clearInterval(every); meter.stop(); } };
}

/** One line for the log: "load rss=212MB heap=88MB live=41 busy=3 streams=17 loop p50=0.4ms p99=3.1ms max=48ms up=380m bg=12 limit=256MB". */
export function loadLine(s: LoadSnapshot): string {
  return `load rss=${s.rssMb}MB heap=${s.heapMb}MB live=${s.liveSessions} busy=${s.busySessions} streams=${s.streams} loop p50=${s.loopP50Ms}ms p99=${s.loopP99Ms}ms max=${s.loopMaxMs}ms up=${s.uptimeMin}m bg=${s.backgroundSessions} limit=${s.heapLimitMb}MB`;
}
