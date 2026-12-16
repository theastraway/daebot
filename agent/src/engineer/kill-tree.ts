// Stops a child and everything it started. POSIX: the child leads its own process group. Windows has no groups: taskkill /T walks the tree
// (killing only claude.exe would leave its shells and servers running, and they can hold the output pipes open forever).
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";

export function killTree(child: Pick<ChildProcess, "pid" | "kill"> & Partial<Pick<ChildProcess, "exitCode" | "signalCode">>, sig: NodeJS.Signals, platform: string = process.platform, run: (cmd: string, args: string[]) => void = taskkill): void {
  try {
    if (platform === "win32" && (child.exitCode != null || child.signalCode != null)) return; // it ended: Windows may have given its pid to another program
    if (child.pid && platform === "win32") run("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
    else if (child.pid) process.kill(-child.pid, sig);
    else child.kill(sig);
  } catch { /* already gone */ }
}

function taskkill(cmd: string, args: string[]): void {
  spawn(cmd, args, { stdio: "ignore", windowsHide: true }).on("error", () => { /* already gone */ });
}
