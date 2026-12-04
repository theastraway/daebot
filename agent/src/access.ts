// Deployment label and tester-only access, for non-production copies of hosted Daebot (sandbox.daebot.live).
//
//   DAEBOT_ENV               optional label for this deployment, e.g. "sandbox" or "staging". Shown as a banner on every page and in /health.
//                            Unset (or "production"/"prod") = production: nothing changes.
//   DAEBOT_ACCESS_ALLOWLIST  optional comma list of MIND usernames. When set, ONLY these users (plus DAEBOT_ADMINS and the owner access-code
//                            login) may use the deployment: sign-in refuses everyone else, and every page and API except /health, the
//                            sign-in flow and the sign-in page's own assets needs a signed-in allowlisted user. Unset = no extra gate.
//
// Everything here is pure and env-driven so it can be unit tested without a network.
import type { Principal } from "./auth/users.ts";

const PROD_LABELS = new Set(["production", "prod", "live", "main"]);

/** The deployment label (lowercase, [a-z0-9-], at most 20 chars), or undefined for production. */
export function deploymentEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const v = (env.DAEBOT_ENV ?? "").trim().toLowerCase();
  if (!v || PROD_LABELS.has(v) || !/^[a-z0-9][a-z0-9-]{0,19}$/.test(v)) return undefined;
  return v;
}

export interface AccessGate {
  /** Lowercased MIND usernames allowed in (DAEBOT_ACCESS_ALLOWLIST plus DAEBOT_ADMINS). */
  readonly users: ReadonlySet<string>;
  /** May this MIND username use the deployment? */
  allowsUsername(username: string): boolean;
  /** May this signed-in principal use the deployment? The owner access-code login always may. */
  allows(p: Principal): boolean;
}

const split = (v: string | undefined): string[] => (v ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

/** The tester gate, or undefined when DAEBOT_ACCESS_ALLOWLIST is unset or empty (production behaviour). */
export function accessGateFromEnv(env: NodeJS.ProcessEnv = process.env): AccessGate | undefined {
  const listed = split(env.DAEBOT_ACCESS_ALLOWLIST);
  if (listed.length === 0) return undefined;
  const users = new Set([...listed, ...split(env.DAEBOT_ADMINS)]);
  const allowsUsername = (u: string) => users.has(u.trim().toLowerCase());
  return { users, allowsUsername, allows: (p) => p.owner || allowsUsername(p.username) };
}

/** Reachable by anyone while the gate is on: liveness, robots, the sign-in flow (including signing out), and the banner stylesheet. */
const OPEN_PATHS = new Set([
  "/health", "/robots.txt", "/env-banner.css",
  "/login", "/auth/methods", "/auth/key", "/auth/mind/start", "/auth/mind/callback", "/auth/app/exchange",
  "/logout", "/auth/accounts", "/auth/switch",
]);
export function accessOpenPath(path: string): boolean {
  return OPEN_PATHS.has(path);
}

/**
 * Routes that authenticate themselves without the session cookie (a MIND key header, a webhook secret, a short-lived ticket, a
 * Lax OAuth cookie). With no session they are left to their own check; the key-authenticated ones also apply the gate to the
 * key's MIND username (mayUse), and the secrets and tickets can only have been minted by an allowlisted user.
 */
export function accessSelfAuthPath(path: string): boolean {
  return path.startsWith("/api/agent/") || path.startsWith("/api/sync/") || path.startsWith("/api/shared/") || path === "/api/studio/agents/beat" ||
    path.startsWith("/auth/provision") || path.startsWith("/hooks/") || path.startsWith("/canvas/view/") || path === "/mcp/oauth/callback" || path.startsWith("/voice-agent/");
}

export const ACCESS_DENIED_MESSAGE = "This is the Daebot sandbox. Access is limited to approved testers.";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const label = (envName: string | undefined) => (envName ?? "sandbox").toUpperCase();

/** The page a signed-in user who is not on the allowlist sees (no script: the CSP allows none inline). */
export function accessDeniedPage(envName: string | undefined, username?: string): string {
  const who = username ? `<p>You are signed in as <b>${esc(username)}</b>, which is not on the tester list.</p>` : "";
  const name = envName && envName !== "sandbox" ? `This is the Daebot ${esc(envName)} environment. Access is limited to approved testers.` : ACCESS_DENIED_MESSAGE;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="robots" content="noindex,nofollow"><title>${label(envName)} · Daebot</title><link rel="stylesheet" href="/env-banner.css"></head>` +
    `<body class="env-denied"><div class="daebot-env-banner">${label(envName)}</div><main class="env-denied-card"><h1>Testers only</h1><p>${name}</p>${who}` +
    `<p>Need access? Ask the Daebot owner to add your MIND username. The live app is at <a href="https://daebot.live">daebot.live</a>.</p>` +
    `<p><a href="/login?add=1">Sign in with a different MIND account</a></p></main></body></html>`;
}

/** Stylesheet for the banner and the denied page (served from this origin, so style-src 'self' allows it). */
export const ENV_BANNER_CSS =
  ".daebot-env-banner{position:fixed;top:6px;left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;" +
  "background:#f59e0b;color:#111;font:700 11px/1 system-ui,-apple-system,sans-serif;letter-spacing:.12em;padding:5px 12px;border-radius:999px;" +
  "box-shadow:0 1px 6px rgba(0,0,0,.35)}\n" +
  "body.env-denied{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1115;color:#e8e8ea;font:15px/1.5 system-ui,-apple-system,sans-serif}\n" +
  ".env-denied-card{max-width:440px;margin:24px;padding:28px;border:1px solid #2a2d35;border-radius:14px;background:#161920}\n" +
  ".env-denied-card h1{margin:0 0 8px;font-size:22px}.env-denied-card a{color:#f59e0b}\n";

/** Adds the banner, its stylesheet and a title prefix to an HTML page. Pages without a <body> are returned unchanged. */
export function injectEnvBanner(html: string, envName: string): string {
  if (!/<body[^>]*>/i.test(html)) return html;
  const tag = label(envName);
  let out = html.replace(/<title>/i, `<title>[${tag}] `);
  const link = `<link rel="stylesheet" href="/env-banner.css">`;
  out = /<\/head>/i.test(out) ? out.replace(/<\/head>/i, `${link}</head>`) : out;
  return out.replace(/<body([^>]*)>/i, `<body$1><div class="daebot-env-banner" role="status" aria-label="${tag} environment">${tag}</div>`);
}
