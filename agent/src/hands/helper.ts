// Starts astra-hands and talks to it: JSON lines over its stdin and stdout, with a token made for this launch. Contract: desktop/native/hands/README.md.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export class HandsFailure extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

export interface Perms { accessibility: boolean; screenRecording: boolean; microphone: boolean; speech: boolean }

/** What the engine needs from a helper. Tests pass a fake. */
export interface HandsHelper {
  call(op: string, fields?: Record<string, unknown>): Promise<Record<string, any>>;
  on(event: "event", fn: (e: Record<string, any>) => void): unknown;
  close(): void;
}

/** Beside the gateway binary in the packaged app, or desktop/build/bin in a checkout. */
export function helperPath(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  return [env.DAEBOT_HANDS_HELPER, join(dirname(process.execPath), "astra-hands"), join(here, "..", "..", "desktop", "build", "bin", "astra-hands")].find((p): p is string => !!p && existsSync(p));
}

const CALL_TIMEOUT_MS = 20_000;

export class HelperProcess extends EventEmitter implements HandsHelper {
  private child: ChildProcess;
  private next = 1;
  private waiting = new Map<number, { ok: (v: Record<string, any>) => void; no: (e: Error) => void; timer: NodeJS.Timeout }>();
  private buf = "";
  dead = false;

  private constructor(path: string, token: string) {
    super();
    // Only what the helper needs: no API key or token of ours reaches it.
    this.child = spawn(path, ["serve"], { stdio: ["pipe", "pipe", "ignore"], env: { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, LANG: process.env.LANG, PATH: "/usr/bin:/bin", HANDS_TOKEN: token } });
    this.child.stdout!.setEncoding("utf8");
    this.child.stdout!.on("data", (d: string) => this.read(d));
    this.child.stdin!.on("error", () => {});
    this.child.on("error", () => this.die());
    this.child.on("exit", () => this.die());
  }

  static async start(path: string, app: string): Promise<{ helper: HelperProcess; perms: Perms }> {
    const token = randomBytes(24).toString("hex");
    const helper = new HelperProcess(path, token);
    const hello = await helper.call("hello", { v: 1, token, app });
    return { helper, perms: hello.perms as Perms };
  }

  call(op: string, fields: Record<string, unknown> = {}): Promise<Record<string, any>> {
    if (this.dead) return Promise.reject(new HandsFailure("gone", "The Mac helper stopped."));
    const id = this.next++;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => { this.waiting.delete(id); no(new HandsFailure("failed", "The Mac helper did not answer.")); }, CALL_TIMEOUT_MS);
      this.waiting.set(id, { ok, no, timer });
      this.child.stdin!.write(JSON.stringify({ ...fields, id, op }) + "\n");
    });
  }

  private read(d: string): void {
    this.buf += d;
    const lines = this.buf.split("\n");
    this.buf = lines.pop() ?? "";
    for (const l of lines) {
      let m: Record<string, any>;
      try { m = JSON.parse(l); } catch { continue; }
      if (m.ev) { this.emit("event", m); continue; }
      const w = this.waiting.get(m.id);
      if (!w) continue;
      this.waiting.delete(m.id);
      clearTimeout(w.timer);
      if (m.ok) w.ok(m.result ?? {}); else w.no(new HandsFailure(String(m.code ?? "failed"), String(m.error ?? "It failed.")));
    }
  }

  private die(): void {
    if (this.dead) return;
    this.dead = true;
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.no(new HandsFailure("gone", "The Mac helper stopped.")); }
    this.waiting.clear();
    this.emit("event", { ev: "gone" });
  }
  close(): void { this.child.stdin?.end(); setTimeout(() => this.child.kill(), 500).unref(); }
}
