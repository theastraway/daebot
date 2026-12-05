// The hosted browser without a second service: DAEBOT_BROWSER=embedded starts agent/browser-service as a child process
// of this gateway, on loopback, with a random token made at start. The gateway then reaches it exactly as it would reach
// the daebot-browser private service (browser/remote.ts reads DAEBOT_BROWSER_URL and DAEBOT_BROWSER_TOKEN).
//
// The child gets a minimal environment: no MIND, OpenRouter, gateway or encryption secrets ever reach Chromium's process
// tree. Its limits are small by default (one session, one renderer, a free-memory floor) because it shares the
// gateway's container. A crash restarts it with a back-off; the gateway keeps serving either way.
//
// Chromium is installed at build time by scripts/browser-install.mjs (npm postinstall, only when DAEBOT_BROWSER=embedded).

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** agent/browser-service, next to agent/src. */
export const SERVICE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "browser-service");
/** Where the build put Chromium (inside the deployed tree, so it survives from build to runtime). */
export const BROWSERS_DIR = join(SERVICE_DIR, ".ms-playwright");

export function embeddedWanted(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.DAEBOT_BROWSER ?? "").trim().toLowerCase() === "embedded" && !(env.DAEBOT_BROWSER_URL ?? "").trim();
}

/** Missing pieces, or [] when the child can start. */
export function embeddedMissing(dir = SERVICE_DIR): string[] {
  const out: string[] = [];
  if (!existsSync(join(dir, "src", "server.ts"))) out.push("browser-service/src");
  if (!existsSync(join(dir, "node_modules", "playwright-core"))) out.push("browser-service/node_modules/playwright-core");
  return out;
}

/** The only variables the child sees. Limits default small: it shares this container. */
export function childEnv(env: NodeJS.ProcessEnv, port: number, token: string): NodeJS.ProcessEnv {
  const pass = (k: string, d?: string) => { const v = env[k]; return v !== undefined && v !== "" ? v : d; };
  const out: NodeJS.ProcessEnv = {
    PATH: env.PATH ?? "/usr/bin:/bin",
    HOME: env.HOME ?? "/tmp",
    TMPDIR: env.TMPDIR,
    LANG: env.LANG ?? "en_US.UTF-8",
    NODE_ENV: "production",
    PORT: String(port),
    BROWSER_BIND: "127.0.0.1",
    BROWSER_SERVICE_TOKEN: token,
    PLAYWRIGHT_BROWSERS_PATH: pass("PLAYWRIGHT_BROWSERS_PATH", existsSync(BROWSERS_DIR) ? BROWSERS_DIR : undefined),
    BROWSER_MAX_SESSIONS: pass("BROWSER_MAX_SESSIONS", "1"),
    BROWSER_IDLE_MINUTES: pass("BROWSER_IDLE_MINUTES", "5"),
    BROWSER_MAX_SESSION_MINUTES: pass("BROWSER_MAX_SESSION_MINUTES", "30"),
    BROWSER_MAX_RSS_MB: pass("BROWSER_MAX_RSS_MB", "320"),
    BROWSER_MAX_TABS: pass("BROWSER_MAX_TABS", "3"),
    BROWSER_VIEWPORT_W: pass("BROWSER_VIEWPORT_W", "1024"),
    BROWSER_VIEWPORT_H: pass("BROWSER_VIEWPORT_H", "720"),
    BROWSER_RENDERER_LIMIT: pass("BROWSER_RENDERER_LIMIT", "1"),
    BROWSER_JS_HEAP_MB: pass("BROWSER_JS_HEAP_MB", "160"),
    BROWSER_MIN_FREE_MB: pass("BROWSER_MIN_FREE_MB", "220"),
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      const port = typeof a === "object" && a ? a.port : 0;
      s.close(() => resolve(port));
    });
  });
}

export interface EmbeddedBrowser { url: string; stop(): void }

/**
 * Starts the child and points this process's DAEBOT_BROWSER_URL / DAEBOT_BROWSER_TOKEN at it. Returns undefined (and logs
 * why) when embedded mode is off or the build did not install the service.
 */
export async function startEmbeddedBrowser(o: { env?: NodeJS.ProcessEnv; log?: (line: string) => void; dir?: string } = {}): Promise<EmbeddedBrowser | undefined> {
  const env = o.env ?? process.env;
  const log = o.log ?? ((l: string) => process.stderr.write(`${l}\n`));
  const dir = o.dir ?? SERVICE_DIR;
  if (!embeddedWanted(env)) return undefined;
  const missing = embeddedMissing(dir);
  if (missing.length) { log(`hosted browser: embedded mode is on but ${missing.join(", ")} is missing (the build did not install it). The Browser tab says it is unavailable.`); return undefined; }
  const port = await freePort();
  const token = randomBytes(32).toString("base64url");
  const url = `http://127.0.0.1:${port}`;
  let child: ChildProcess | undefined;
  let stopped = false;
  let restarts = 0;
  let startedAt = 0;
  const run = () => {
    if (stopped) return;
    startedAt = Date.now();
    child = spawn(process.execPath, [join(dir, "src", "server.ts")], { cwd: dir, env: childEnv(env, port, token), stdio: ["ignore", "pipe", "pipe"] });
    const relay = (b: Buffer) => { for (const line of b.toString("utf8").split("\n")) if (line.trim()) log(`hosted browser: ${line.slice(0, 400)}`); };
    child.stdout?.on("data", relay);
    child.stderr?.on("data", relay);
    child.on("exit", (code, signal) => {
      child = undefined;
      if (stopped) return;
      // A child that ran for a while gets a fresh back-off.
      if (Date.now() - startedAt > 120_000) restarts = 0;
      const wait = Math.min(60_000, 1000 * 2 ** Math.min(6, restarts++));
      log(`hosted browser: exited (${signal ?? code}); restarting in ${Math.round(wait / 1000)} s`);
      setTimeout(run, wait).unref();
    });
  };
  run();
  env.DAEBOT_BROWSER_URL = url;
  env.DAEBOT_BROWSER_TOKEN = token;
  const stop = () => { stopped = true; try { child?.kill("SIGTERM"); } catch { /* gone */ } };
  process.once("exit", stop);
  log(`hosted browser: embedded service starting on loopback port ${port}`);
  return { url, stop };
}
