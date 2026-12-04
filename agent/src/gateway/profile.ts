// One sampling CPU profile per process, taken in-process (node:inspector) a minute after boot, so the hosted log names the functions
// that cost the event loop its time (the stall lines only say what started around a stall). The profiler samples on its own thread;
// the window is bounded and runs once. DAEBOT_BOOT_PROFILE=0 turns it off. Nothing about users is logged: function names and files only.
import { Session } from "node:inspector/promises";

interface ProfileNode { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; hitCount?: number; children?: number[] }
interface Profile { nodes: ProfileNode[]; startTime: number; endTime: number; samples?: number[] }

/** Self time per function, biggest first: "12.3% 1840ms tick routines/runner.ts:141". Only our own code and node internals named, idle dropped. */
export function topSelf(p: Profile, n = 12): string[] {
  const total = Math.max(1, (p.endTime - p.startTime) / 1000); // ms
  const samples = p.samples?.length || p.nodes.reduce((s, x) => s + (x.hitCount ?? 0), 0) || 1;
  const msPer = total / samples;
  const by = new Map<string, number>();
  const parent = new Map<number, ProfileNode>();
  const byId = new Map<number, ProfileNode>();
  for (const node of p.nodes) { byId.set(node.id, node); }
  for (const node of p.nodes) for (const c of node.children ?? []) { const ch = byId.get(c); if (ch) parent.set(ch.id, node); }
  const name = (f: ProfileNode["callFrame"]) => {
    const file = f.url.replace(/^file:\/\/.*?\/src\//, "").replace(/^node:/, "node:");
    return `${f.functionName || "(anonymous)"}${file ? ` ${file}:${f.lineNumber + 1}` : ""}`;
  };
  // Who called it: the nearest callers in our own code (src/...), so a hot fs read names the route or job that asked for it.
  const callers = (n: ProfileNode): string => {
    const out: string[] = [];
    for (let q = parent.get(n.id); q && out.length < 3; q = parent.get(q.id)) {
      const f = q.callFrame;
      if (f.functionName === "(root)") break;
      if (/\/src\//.test(f.url) && f.functionName) out.push(name(f));
    }
    return out.length ? ` <- ${out.join(" <- ")}` : "";
  };
  for (const node of p.nodes) {
    const hits = node.hitCount ?? 0;
    if (!hits) continue;
    const f = node.callFrame;
    if (f.functionName === "(idle)" || f.functionName === "(program)") continue;
    const key = `${name(f)}${callers(node)}`.trim();
    by.set(key, (by.get(key) ?? 0) + hits);
  }
  return [...by].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, h]) => `${((h / samples) * 100).toFixed(1)}% ${Math.round(h * msPer)}ms ${k}`);
}

export function startBootProfile(write: (line: string) => void, o: { delayMs?: number; durationMs?: number } = {}): { stop(): void } {
  let session: Session | undefined;
  let done = false;
  const finish = async () => {
    if (!session || done) return;
    done = true;
    try {
      const { profile } = await session.post("Profiler.stop") as { profile: Profile };
      const secs = Math.round((profile.endTime - profile.startTime) / 1e6);
      write(`profile ${secs}s cpu top: ${topSelf(profile).join(" | ")}\n`);
    } catch { /* a profile is a nice-to-have */ }
    try { session.disconnect(); } catch { /* already gone */ }
  };
  const begin = setTimeout(async () => {
    try {
      session = new Session();
      session.connect();
      await session.post("Profiler.enable");
      await session.post("Profiler.setSamplingInterval", { interval: 2000 }); // 2 ms: cheap, still resolves a 400 ms stall well
      await session.post("Profiler.start");
      const end = setTimeout(() => void finish(), o.durationMs ?? 180_000); end.unref?.();
    } catch { session = undefined; }
  }, o.delayMs ?? 60_000);
  begin.unref?.();
  return { stop() { clearTimeout(begin); void finish(); } };
}
