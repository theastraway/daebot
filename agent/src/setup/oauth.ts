// "Sign in with MIND" from the terminal. Same OAuth 2.1 authorization code + PKCE flow as the desktop app (desktop/src/lib/mind-signin.mjs):
// the consent page opens in the person's browser and MIND redirects back to a one-shot listener on 127.0.0.1. The access token MIND returns
// IS a standard mind_ API key, so it is stored exactly like a pasted key.
//
// No browser on this computer (SSH, a server): the same link can be opened on any other device. After approving, that browser lands on a
// 127.0.0.1 address that does not load there; the person copies that address back into the terminal and the code in it is exchanged here.
// (MIND has no RFC 8628 device-code grant, so this copy-the-address step is the device fallback.) A pasted mind_ key is the last resort.
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";

const CALLBACK_PATH = "/callback";
export const OAUTH_ORIGIN = "https://m-i-n-d.ai";
export const DIRECT_API = "https://mindapp.onrender.com/developer/v1";

export const pkceChallenge = (verifier: string): string => createHash("sha256").update(verifier, "ascii").digest("base64url");

export interface Endpoints { authorize: string; token: string; register: string }
type Fetch = typeof fetch;

/** The OAuth server for a MIND API base: the public site when the base is MIND's own API service, else the base's own origin (self-hosted MIND, tests). */
export function oauthOrigin(mindBaseUrl: string): string {
  try {
    const o = new URL(mindBaseUrl).origin;
    return o === new URL(DIRECT_API).origin || /^https:\/\/(www\.)?m-i-n-d\.ai$/i.test(o) ? OAUTH_ORIGIN : o;
  } catch { return OAUTH_ORIGIN; }
}

export async function discover(origin: string, fetchImpl: Fetch = fetch): Promise<Endpoints> {
  let ep: Endpoints = { authorize: `${origin}/oauth/mcp/authorize`, token: `${origin}/oauth/mcp/token`, register: `${origin}/oauth/mcp/register` };
  try {
    const r = await fetchImpl(`${origin}/.well-known/oauth-authorization-server`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    if (r.ok) {
      const m = (await r.json()) as Record<string, unknown>;
      if (typeof m?.authorization_endpoint === "string" && typeof m?.token_endpoint === "string") {
        ep = { authorize: m.authorization_endpoint, token: m.token_endpoint, register: typeof m.registration_endpoint === "string" ? m.registration_endpoint : ep.register };
      }
    }
  } catch { /* the documented paths */ }
  return ep;
}

export async function registerClient(ep: Endpoints, redirectUri: string, fetchImpl: Fetch = fetch): Promise<string> {
  const r = await fetchImpl(ep.register, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      client_name: "Daebot Terminal", client_uri: "https://daebot.live", redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope: "mind:full",
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok || typeof body?.client_id !== "string") throw new Error("MIND refused Daebot's sign-in registration.");
  return body.client_id;
}

export function authorizeUrl(ep: Endpoints, o: { clientId: string; redirectUri: string; state: string; challenge: string }): string {
  const u = new URL(ep.authorize);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", o.clientId);
  u.searchParams.set("redirect_uri", o.redirectUri);
  u.searchParams.set("state", o.state);
  u.searchParams.set("code_challenge", o.challenge);
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("scope", "mind:full");
  return u.toString();
}

export async function exchangeCode(ep: Endpoints, o: { code: string; clientId: string; redirectUri: string; verifier: string }, fetchImpl: Fetch = fetch): Promise<string> {
  const r = await fetchImpl(ep.token, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: o.code, redirect_uri: o.redirectUri, client_id: o.clientId, code_verifier: o.verifier }).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok || typeof body?.access_token !== "string") throw new Error("MIND did not finish the sign-in. Try again.");
  return body.access_token;
}

/** A pasted callback address ("http://127.0.0.1:5123/callback?code=..&state=..", or just its query) -> { code } when its state matches. */
export function parsePastedCallback(text: string, state: string): { code?: string; error?: string } {
  const s = String(text ?? "").trim();
  if (!s) return {};
  let q: URLSearchParams;
  try { q = new URL(s).searchParams; } catch { q = new URLSearchParams(s.replace(/^[^?]*\?/, "")); }
  const err = q.get("error");
  if (err) return { error: err === "access_denied" ? "Sign-in was cancelled in the browser." : "MIND did not finish the sign-in. Try again." };
  if (q.get("state") !== state) return { error: "That address did not come from this sign-in. Copy the whole address from the browser's address bar." };
  const code = q.get("code");
  return code ? { code } : { error: "That address has no sign-in code in it." };
}

const page = (title: string, line: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 -apple-system,"Segoe UI",system-ui,sans-serif;background:#fbf6ee;color:#141211}main{text-align:center;max-width:360px}h1{font-size:26px;margin:0 0 8px}</style></head><body><main><h1>${title}</h1><p>${line}</p></main></body></html>`;

export interface SignInFlow {
  /** The link to open (in this computer's browser, or on any other device). */
  url: string;
  /** Resolves with the mind_ key once the browser comes back to the listener, or a pasted address is accepted. */
  key: Promise<string>;
  /** Feed an address copied from another device's browser. Resolves false (with a reason) when it cannot be used. */
  paste(text: string): Promise<{ ok: boolean; error?: string }>;
  cancel(): void;
}

/** Starts one sign-in: a loopback listener, client registration and the authorize link. The caller opens the link and waits on `key`. */
export async function startSignIn(o: { mindBaseUrl: string; fetchImpl?: Fetch; timeoutMs?: number }): Promise<SignInFlow> {
  const fetchImpl = o.fetchImpl ?? fetch;
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  let resolveKey!: (k: string) => void, rejectKey!: (e: Error) => void;
  const key = new Promise<string>((res, rej) => { resolveKey = res; rejectKey = rej; });
  key.catch(() => {}); // the caller may never await it (it switched to pasting a key)
  let settled = false;
  let ep: Endpoints, clientId: string, redirectUri: string;
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    if (u.pathname !== CALLBACK_PATH) { res.writeHead(404).end(); return; }
    const r = parsePastedCallback(u.toString(), state);
    if (r.error && u.searchParams.get("state") !== state) { res.writeHead(400, { "content-type": "text/html; charset=utf-8" }).end(page("Sign-in failed", "This link did not come from Daebot. Go back to your terminal and try again.")); return; }
    if (!r.code) { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page("Sign-in cancelled", "Go back to your terminal to try again.")); done(new Error(r.error ?? "Sign-in failed.")); return; }
    exchangeCode(ep, { code: r.code, clientId, redirectUri, verifier }, fetchImpl).then((k) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page("You're signed in", "Go back to your terminal. You can close this tab."));
      done(null, k);
    }, (e) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page("Sign-in failed", "Go back to your terminal and try again."));
      done(e as Error);
    });
  });
  const timer = setTimeout(() => done(new Error("Sign-in timed out. Try again.")), o.timeoutMs ?? 10 * 60_000);
  timer.unref?.();
  function done(e: Error | null, k?: string) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    server.close();
    (server as Server & { closeAllConnections?: () => void }).closeAllConnections?.();
    if (e) rejectKey(e); else resolveKey(k!);
  }
  await new Promise<void>((res, rej) => { server.once("error", () => rej(new Error("Could not start sign-in on this computer."))); server.listen(0, "127.0.0.1", () => res()); });
  try {
    redirectUri = `http://127.0.0.1:${(server.address() as { port: number }).port}${CALLBACK_PATH}`;
    ep = await discover(oauthOrigin(o.mindBaseUrl), fetchImpl);
    clientId = await registerClient(ep, redirectUri, fetchImpl);
  } catch (e) {
    done(new Error("cancelled"));
    throw e instanceof Error && /MIND|sign-in/i.test(e.message) ? e : new Error("Could not reach MIND to start sign-in. Check your connection.");
  }
  return {
    url: authorizeUrl(ep, { clientId, redirectUri, state, challenge: pkceChallenge(verifier) }),
    key,
    async paste(text: string) {
      if (settled) return { ok: false, error: "This sign-in already ended." };
      const r = parsePastedCallback(text, state);
      if (!r.code) return { ok: false, error: r.error ?? "Paste the whole address from the browser's address bar." };
      try { done(null, await exchangeCode(ep, { code: r.code, clientId, redirectUri, verifier }, fetchImpl)); return { ok: true }; } catch (e) { return { ok: false, error: (e as Error).message }; }
    },
    cancel() { done(new Error("Sign-in was cancelled.")); },
  };
}
