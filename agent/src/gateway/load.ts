// The gateway's own load, measured cheaply: memory, live and busy sessions, open event streams, and how late the event loop runs
// (p50/p99 delay, the first thing that rises when thousands of users share one process). loadLine() is one log line; the gateway prints
// it every LOAD_LOG_MS so Render's logs show the trend without any dashboard or secret. Nothing here is per user.
import { monitorEventLoopDelay } from "node:perf_hooks";

export const LOAD_LOG_MS = 5 * 60_000;

export interface LoadInputs { liveSessions: number; busySessions: number; streams?: number }
export interface LoadSnapshot { rssMb: number; heapMb: number; liveSessions: number; busySessions: number; streams: number; loopP50Ms: number; loopP99Ms: number; uptimeMin: number }

export function createLoadMeter() {
  const h = monitorEventLoopDelay({ resolution: 20 });
  h.enable();
  return {
    snapshot(i: LoadInputs): LoadSnapshot {
      const m = process.memoryUsage();
      const ms = (ns: number) => Math.round((Number.isFinite(ns) ? ns : 0) / 1e5) / 10;
      const s = { rssMb: Math.round(m.rss / 1048576), heapMb: Math.round(m.heapUsed / 1048576), liveSessions: i.liveSessions, busySessions: i.busySessions, streams: i.streams ?? 0, loopP50Ms: ms(h.percentile(50)), loopP99Ms: ms(h.percentile(99)), uptimeMin: Math.round(process.uptime() / 60) };
      h.reset();
      return s;
    },
    stop() { h.disable(); },
  };
}

/** One line for the log: "load rss=212MB heap=88MB live=41 busy=3 streams=17 loop p50=10.2ms p99=24.6ms up=380m". */
export function loadLine(s: LoadSnapshot): string {
  return `load rss=${s.rssMb}MB heap=${s.heapMb}MB live=${s.liveSessions} busy=${s.busySessions} streams=${s.streams} loop p50=${s.loopP50Ms}ms p99=${s.loopP99Ms}ms up=${s.uptimeMin}m`;
}
