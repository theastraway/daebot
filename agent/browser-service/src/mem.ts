// Container memory, read without any dependency (the gateway's tests import this without Playwright).
import { readdirSync, readFileSync } from "node:fs";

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

/** Proportional set size of one process (smaps_rollup), in bytes. Chromium's processes share most of their pages, so
 *  summing RSS counts the shared libraries once per process and badly overstates the tree; PSS splits shared pages. */
function pssBytes(pid: number, procDir: string): number | undefined {
  try {
    const m = /^Pss:\s+(\d+)\s+kB/m.exec(readFileSync(`${procDir}/${pid}/smaps_rollup`, "utf8"));
    return m ? Number(m[1]) * 1024 : undefined;
  } catch { return undefined; }
}

/** Memory of a process and all its descendants, in MB (Linux /proc): PSS where readable, else RSS. 0 where /proc is not available. */
export function treeRssMb(rootPid: number | undefined, procDir = "/proc"): number {
  if (!rootPid) return 0;
  let entries: string[];
  try { entries = readdirSync(procDir); } catch { return 0; }
  const parent = new Map<number, number>();
  const rss = new Map<number, number>();
  for (const e of entries) {
    if (!/^\d+$/.test(e)) continue;
    try {
      const stat = readFileSync(`${procDir}/${e}/stat`, "utf8");
      const close = stat.lastIndexOf(")");
      const fields = stat.slice(close + 2).split(" ");
      parent.set(Number(e), Number(fields[1]));
      rss.set(Number(e), Number(fields[21]) * 4096);
    } catch { /* the process exited */ }
  }
  let total = 0;
  const stack = [rootPid];
  const seen = new Set<number>();
  while (stack.length) {
    const p = stack.pop()!;
    if (seen.has(p)) continue;
    seen.add(p);
    total += pssBytes(p, procDir) ?? rss.get(p) ?? 0;
    for (const [c, pp] of parent) if (pp === p) stack.push(c);
  }
  return Math.round(total / (1024 * 1024));
}
