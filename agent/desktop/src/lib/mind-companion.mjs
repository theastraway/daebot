// Daebot brings MIND for Mac along (MIND to-do 2ee1c65f). The work itself lives in the CLI (agent/src/setup/mind-companion.ts: registry,
// sha256, signature, team, Gatekeeper, once-only rules, ~/.daebot/logs/mind-companion.log); the packaged app does not ship the agent
// TypeScript, so on launch it runs its bundled CLI: `daebot mind-companion --json`. The app never waits on it and only shows one small
// note when MIND was installed. Mac only; nothing runs in the smoke test or a dev run (no bundled binary).
import { execFile as nodeExecFile } from "node:child_process";

export const MIND_COMPANION_TIMEOUT_MS = 40 * 60 * 1000; // a 500 MB download on a slow line

/** Parses the CLI's last JSON line. */
export function parseResult(stdout) {
  const lines = String(stdout ?? "").trim().split("\n").reverse();
  for (const l of lines) {
    try { const j = JSON.parse(l); if (j && typeof j.status === "string") return j; } catch { /* not JSON */ }
  }
  return { status: "failed", detail: "no answer from the daebot command" };
}

/** The note for a result, or null (only a fresh install is worth a word). */
export function noteFor(result) {
  return result?.status === "installed" ? { title: "Installed MIND", body: "MIND for Mac is in Applications, signed in with this Daebot account when you open it." } : null;
}

/**
 * @param {object} o
 * @param {string|null} o.binary bundled CLI (null in dev and the smoke test: nothing runs)
 * @param {string} [o.platform]
 * @param {Record<string,string|undefined>} [o.env]
 * @param {(msg: string) => void} [o.log]
 * @param {typeof nodeExecFile} [o.execFile]
 * @returns {Promise<{status: string, detail?: string, version?: string}>} never rejects
 */
export function runMindCompanion({ binary, platform = process.platform, env = process.env, log = () => {}, execFile = nodeExecFile }) {
  if (platform !== "darwin") return Promise.resolve({ status: "not-mac" });
  if (!binary) return Promise.resolve({ status: "disabled", detail: "no bundled daebot command" });
  return new Promise((resolve) => {
    try {
      execFile(binary, ["mind-companion", "--json"], { env, timeout: MIND_COMPANION_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (err, stdout) => {
        const r = parseResult(stdout);
        if (err && r.status !== "failed") log(`mind-companion exited with ${err.code ?? err.message}`);
        if (r.status === "failed") log(`MIND for Mac was not installed: ${r.detail ?? ""}`);
        resolve(r);
      });
    } catch (e) {
      log(`mind-companion did not start: ${String(e?.message ?? e)}`);
      resolve({ status: "failed", detail: String(e?.message ?? e) });
    }
  });
}
