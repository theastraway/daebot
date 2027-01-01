/**
 * Why a draft PR's build failed, in the build's own words (Jan 1 2027, to-do d3756ff9).
 *
 * wick-and-edge #19 and #20 failed the repo's brand-guard prebuild test (the brand name hardcoded in content/articles.ts). The only reason
 * the lane saw was Vercel's commit status, "Deployment has failed", so the writer bot made the same mistake again. Now the lane reads the
 * failing build's log and hands the first error lines to the writer (the revision comment, the board item's spec, the next work prompt):
 *   1. the Vercel build log (REST events API) with a read token for the deployment's Vercel team (gateway env, never company config), or
 *   2. the company's own MIND Vercel connection (get_deployment_build_logs), when it has one, or
 *   3. the repo's own pre-build checks (package.json "prebuild"), so the writer at least knows which guard tests the build runs.
 * Read-only: nothing here writes anywhere, and a token never appears in a line it returns.
 */

/** Error lines handed to the writer, and the note's size cap (it rides in a 4,000-character MIND comment and the work prompt). */
export const BUILD_LOG_LINES = 12;
export const BUILD_LOG_MAX = 1500;
/** How long one build log read may take before the lane gives up on it (the PR is closed either way). */
export const BUILD_LOG_TIMEOUT_MS = 20_000;

/** A Vercel deployment from its GitHub status target_url: https://vercel.com/<team>/<project>/<id>. */
export function vercelDeployment(targetUrl: unknown): { team: string; project: string; id: string } | undefined {
  const m = /^https:\/\/vercel\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/([A-Za-z0-9]{8,})\/?(?:[?#].*)?$/.exec(String(targetUrl ?? "").trim());
  if (!m) return undefined;
  return { team: m[1], project: m[2], id: m[3].startsWith("dpl_") ? m[3] : `dpl_${m[3]}` };
}

/**
 * The read token for a Vercel team: AUTOPILOT_VERCEL_TOKENS (JSON {"<team slug>": "<token>"}, one per company team) first, then
 * AUTOPILOT_VERCEL_TOKEN (one token that can read every company team). Undefined: no token, the lane falls back.
 */
export function vercelTokenFor(team: string, env: Record<string, string | undefined> = process.env): string | undefined {
  try {
    const map = JSON.parse(env.AUTOPILOT_VERCEL_TOKENS ?? "{}") as Record<string, unknown>;
    const t = map && typeof map === "object" ? map[team] : undefined;
    if (typeof t === "string" && t.trim()) return t.trim();
  } catch { /* unreadable map: the single token, if any */ }
  const one = (env.AUTOPILOT_VERCEL_TOKEN ?? "").trim();
  return one || undefined;
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
/** A line that says what broke: a failed test, an assertion, a compiler or bundler error, the file:line it points at, the exit. */
const ERROR_LINE = /\bFAIL\b|\bERR!|\bAssertionError\b|\b(?:Type|Syntax|Reference|Range)Error\b|\bType error\b|\bFailed to compile\b|\bModule not found\b|\bCannot find (?:module|name)\b|\berror TS\d+|\bError:|^\s*[×✗✕]\s|\bexited with \d+|\bBuild (?:failed|error)\b|^\s*\.{0,2}\/?[\w@./-]+\.(?:tsx?|jsx?|mjs|cjs|css|json|mdx?):\d+(?::\d+)?\b/;
/** Noise that matches the words above but says nothing (warnings, npm notices, Vercel's own footer). */
const NOISE = /^\s*(?:npm (?:warn|notice)|warn(?:ing)?\b|⚠)|Learn More:|vercel\.link|Error: Command "(?:npm|pnpm|yarn|bun)(?: run)? (?:install|ci)"/i;

/** The text lines of a build log: an array of Vercel events ({ text } or { payload: { text } }), or plain text. ANSI colors removed. */
export function logLines(log: unknown): string[] {
  const raw: string[] = [];
  if (Array.isArray(log)) {
    for (const e of log) {
      const t = typeof e === "string" ? e : (e as { text?: unknown; payload?: { text?: unknown } } | null)?.text ?? (e as { payload?: { text?: unknown } } | null)?.payload?.text;
      if (typeof t === "string") raw.push(...t.split(/\r?\n/));
    }
  } else if (typeof log === "string") raw.push(...log.split(/\r?\n/));
  return raw.map((l) => l.replace(ANSI, "").replace(/\s+$/, "")).filter((l) => l.trim() !== "");
}

/** The first distinct error lines of a failed build (at most `max`, each at most 220 characters). Empty: the log names no error. */
export function buildErrorLines(log: unknown, max = BUILD_LOG_LINES): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const l of logLines(log)) {
    if (!ERROR_LINE.test(l) || NOISE.test(l)) continue;
    const v = l.trim().replace(/\s+/g, " ").slice(0, 220);
    if (seen.has(v)) continue;
    seen.add(v);
    out.push(v);
    if (out.length >= max) break;
  }
  return out;
}

/** The repo's pre-build command from its package.json text ("vitest run src/lib/brand-guard.test.ts ..."), or undefined. */
export function prebuildOf(pkgText: string): string | undefined {
  try {
    const j = JSON.parse(pkgText) as { scripts?: Record<string, unknown> };
    const p = j?.scripts?.prebuild;
    return typeof p === "string" && p.trim() ? p.trim().replace(/\s+/g, " ").slice(0, 300) : undefined;
  } catch { return undefined; }
}

/** Removes every secret from a line (a token must never reach a comment or a prompt). */
export function scrub(line: string, secrets: (string | undefined)[]): string {
  let out = line;
  for (const s of secrets) if (s && s.length >= 8) out = out.split(s).join("[secret]");
  return out;
}

/** The Vercel build log's error lines through the REST events API. Undefined: not readable (no access, timeout, not JSON). */
export async function vercelLogLines(fetchImpl: typeof fetch, dep: { team: string; id: string }, token: string, signal?: AbortSignal, max = BUILD_LOG_LINES): Promise<string[] | undefined> {
  const url = `https://api.vercel.com/v3/deployments/${encodeURIComponent(dep.id)}/events?builds=1&limit=-1&slug=${encodeURIComponent(dep.team)}`;
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  signal?.addEventListener("abort", stop, { once: true });
  const t = setTimeout(stop, BUILD_LOG_TIMEOUT_MS);
  try {
    const r = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: ctl.signal });
    if (!r.ok) return undefined;
    const j = await r.json() as unknown;
    if (!Array.isArray(j)) return undefined;
    return buildErrorLines(j, max).map((l) => scrub(l, [token]));
  } catch { return undefined; }
  finally { clearTimeout(t); signal?.removeEventListener("abort", stop); }
}

/** The note the writer gets: where the lines came from, then the lines. Empty lines: "". */
export function buildLogNote(lines: string[], source: string): string {
  if (!lines.length) return "";
  let body = "";
  for (const l of lines) { if (body.length + l.length + 3 > BUILD_LOG_MAX) break; body += `\n> ${l}`; }
  return `. The build log (${source}) says:${body}\nFix exactly that.`;
}

/** The fallback note when the log could not be read: the repo's own pre-build checks, which the writer can read on the default branch. */
export function guardNote(prebuild: string | undefined, base: string): string {
  if (!prebuild) return "";
  return `. The build log could not be read; the repo runs its own checks before every build (package.json prebuild: ${prebuild}). Read those test files on ${base} and make the change pass them (for example a brand name or a claim those guards forbid in content).`.slice(0, BUILD_LOG_MAX);
}
