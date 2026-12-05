// Container memory, read without any dependency (the gateway's tests import this without Playwright).
import { readFileSync } from "node:fs";

/** Free memory in this container (cgroup v2, then v1), in MB, or undefined where there is no limit to read. */
export function cgroupFreeMb(read: (p: string) => string = (p) => readFileSync(p, "utf8")): number | undefined {
  const pairs: [string, string][] = [["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory.current"], ["/sys/fs/cgroup/memory/memory.limit_in_bytes", "/sys/fs/cgroup/memory/memory.usage_in_bytes"]];
  for (const [maxP, curP] of pairs) {
    try {
      const max = Number(read(maxP).trim());
      const cur = Number(read(curP).trim());
      // "max" (no limit) or a huge v1 sentinel: nothing to guard.
      if (!Number.isFinite(max) || !Number.isFinite(cur) || max <= 0 || max > 2 ** 50) return undefined;
      return Math.round((max - cur) / (1024 * 1024));
    } catch { /* try the next layout */ }
  }
  return undefined;
}
