# Deploying the hosted agent (daebot.live)

Hosted mode runs the agent as a public web service on Render with TLS terminated by Render.
It differs from local use on purpose:

- **No host tools.** `bash`, `read_file`, `write_file`, `edit_file`, `glob` and `grep` are not in the tool list and the kernel refuses them by name. Only `web_fetch` and the `mind_*` tools run. A prompt injection therefore cannot read the server's environment.
- **Login required.** One access code (`GATEWAY_TOKEN`). `POST /login` sets an HttpOnly, Secure, SameSite=Strict session cookie (7 days). Bearer headers and `?token=` are not accepted. 5 failed logins per IP per 10 minutes returns 429.
- **Host allowlist.** `Host` and `X-Forwarded-Host` must both be in `ALLOWED_HOSTS`. Origin must be `https://<allowed host>`. `/health` is the only route exempt (it returns `{ok:true}` and nothing else).
- **Kernel enforced** (never shadow), identity `admin` (Anthony only, behind the login), surface `web`.
- **Daily spend cap.** `DAEBOT_DAILY_USD_CAP` (default 5, UTC day, in memory, resets on restart). Over the cap, new turns get a one-line notice.

## Environment variables

Every `DAEBOT_*` setting below was called `MINDCLAW_*` before the rename. The old name is still read as a fallback (the `DAEBOT_` name wins when both are set; see `src/env-names.ts`), so set the new names and remove the old ones when convenient.

| Key | Secret | Value |
|---|---|---|
| `DAEBOT_HOSTED` | no | `1` |
| `GATEWAY_TOKEN` | yes | the login access code, 24+ characters. The service refuses to start without it. |
| `ALLOWED_HOSTS` | no | `daebot.live,www.daebot.live` (the `<service>.onrender.com` name is added automatically from `RENDER_EXTERNAL_HOSTNAME`) |
| `MIND_API_KEY` | yes | MIND key for the agent's tenant |
| `MIND_SESSION_API_KEY` | yes | key with `chat:write` for Agent Session sync (falls back to `MIND_API_KEY`) |
| `DAEBOT_MAIL_BLOCKED_DOMAINS` | no | optional, comma-separated domains no mail draft or send may be addressed to (`mind_mail` refuses them, also for replies to a message from them). Kept out of the repo on purpose. |
| `OPENROUTER_API_KEY` | yes | OpenRouter key |
| `DAEBOT_MODEL` | no | main model, read from the environment only. Built-in default `deepseek/deepseek-v4-flash`; fallback `deepseek/deepseek-v4.1-flash`. It must have an OpenRouter Zero Data Retention endpoint that supports tools (MIND is ZDR-only and the chat loop always sends tools); hosted startup logs a WARNING when it does not. `/health` reports the active model as `model` (provider `openrouter`). The service logs a warning if this is unset. |
| `DAEBOT_CHEAP_MODEL` | no | cheap model for light work |
| `DATA_DIR` | no | where chats are saved as JSON (`<DATA_DIR>/sessions/<id>.json`). `/data` on Render (the 1 GB persistent disk in `render.yaml`). Default locally: `~/.daebot/data`. |
| `DAEBOT_CONTEXT_WINDOW` | no | model context window in tokens for compaction (default 128000). At 60% (`DAEBOT_COMPACT_AT=0.6`) older turns are summarized by the cheap model; the last 8 turns and all receipt lines stay verbatim. |
| `DAEBOT_MCP_SERVERS` | no | JSON array of remote MCP servers: `[{"name":"acme","url":"https://...","headers":{"Authorization":"Bearer ..."},"classes":{"search":"read"}}]`. Streamable HTTP. Tools appear as `<name>__<tool>`. `classes` maps a tool (or `"*"`) to `read\|write\|outward\|irreversible\|public`; anything not listed is `outward`, so the danger gate asks before it runs. |
| `DAEBOT_KERNEL` | no | `1` |
| `DAEBOT_DAILY_USD_CAP` | no | `5` |
| `DAEBOT_CLIENT_NAMES` | no | optional comma list of client entity names for the owner gate |
| `NODE_VERSION` | no | `24` |
| `PORT` | auto | set by Render; the service binds `0.0.0.0:$PORT` |

Generate the access code locally and keep it in a password manager: `openssl rand -base64 24`.

## Steps

1. Merge this branch to `main` (the Blueprint reads `render.yaml` from the repo root).
2. Render dashboard: **New > Blueprint**, pick the repo, apply. It creates the `daebot` web service (starter plan, `rootDir: agent`, auto deploy off).
3. In the service **Environment** tab fill every `sync: false` key above (`MIND_API_KEY`, `MIND_SESSION_API_KEY`, `OPENROUTER_API_KEY`, `GATEWAY_TOKEN`, `DAEBOT_MODEL`, `DAEBOT_CHEAP_MODEL`). Save; Render redeploys.
4. **Settings > Custom Domains**: add `daebot.live` and `www.daebot.live`. At the DNS provider create the records Render shows (CNAME for `www`, ALIAS/ANAME or the shown A record for the apex). Wait for the certificate to show Verified.
5. Verify: `https://daebot.live/health` returns `{"ok":true,"name":"daebot-gateway","hosted":true}`. Open `https://daebot.live/`: you get the sign-in screen. A wrong code is rejected, the right code loads the app. Ask it something that needs MIND (for example "what are my priorities") and confirm a MIND receipt comes back. Ask it to run `printenv`: it must say it has no shell.
6. Check the Render logs once: the start line says `hosted gateway listening` and must not contain the access code.

## Rollback

- **Bad deploy:** Render dashboard > service > **Events/Deploys** > pick the last good deploy > **Rollback**. (Auto deploy is off, so nothing ships without a manual deploy.)
- **Emergency stop:** Settings > **Suspend Service**. The domain then serves nothing.
- **Leaked or lost access code:** change `GATEWAY_TOKEN` in Environment and redeploy. Every existing session cookie is signed with the old value and stops working immediately.
- **Spend running away:** lower `DAEBOT_DAILY_USD_CAP` and redeploy, or rotate `OPENROUTER_API_KEY` (a provider-side limit is the stronger lever).
- **Remove entirely:** delete the service, remove the two custom domains and their DNS records.

## Notes and limits

- The cost cap and login rate limiter are in memory: a restart or redeploy resets both. The cap guards one process; do not run more than one instance.
- Chats are saved on the persistent disk (`DATA_DIR=/data`, 1 GB, created by the Blueprint) after each completed turn, so a restart or redeploy keeps them and the web UI replays the saved transcript on resume (`GET /sessions/:id/history`). A session is only written once it has a first message. A disk means a single instance and in-place (not zero-downtime) deploys; if the disk is removed, chats fall back to MIND Agent Sessions only.
- Every hosted response carries `X-Robots-Tag: noindex, nofollow` and `/robots.txt` disallows everything.
- The MIND boot context is cached in memory per MIND key for 10 minutes, so new chats open fast after the first.
- Client IP for the login limiter is the right-most `X-Forwarded-For` entry (the one the platform proxy appends).

## Local check without keys

```
cd agent
DAEBOT_HOSTED=1 GATEWAY_TOKEN=$(openssl rand -hex 18) ALLOWED_HOSTS=localhost PORT=7790 \
  OPENROUTER_API_KEY=x node src/cli.ts serve --hosted
```

## Sign in with MIND (per-user tenancy)

Anyone can sign in with their own MIND account and Daebot then reads and writes THEIR MIND. The owner access code (`GATEWAY_TOKEN`) keeps working and maps to the server `MIND_API_KEY`.

- Set `DAEBOT_SECRET_KEY` (32+ random characters; `openssl rand -base64 48`). Without it only the owner code is offered. Once users are stored, hosted mode refuses to start without it. Losing the key means users must sign in again.
- One data dir: `DATA_DIR` (`/data`, the 1 GB disk in render.yaml). Saved chats are in `DATA_DIR/sessions` (each record carries its owning user id, so chats, history, resume and the boot cache are per user); users are in `DATA_DIR/users/daebot-users.json`, credentials sealed with AES-256-GCM.
- `DAEBOT_ADMINS` (MIND usernames, comma list) get the unrestricted tier; everyone else is "staff" (no outward, irreversible or public tools). Optional `DAEBOT_ALLOWED_USERS` restricts who may sign in.
- `DAEBOT_CODERS` (optional JSON) gives a staff user a coder grant: `{"username":{"repos":["owner/prefix-*"]}}`. That user's connected GitHub tools may then create branches, push files, open, update and merge pull requests and comment, but only on repositories matching their own patterns (owner literal, `*` allowed in the repo part, never a bare `*`). Every other outward tool stays blocked and the user's explicit go is still asked before each write. Unset, empty or invalid grants nothing. Needs a restart to change.
- `PORTAL_DAEBOT_TOKEN` (optional secret, the same value as on the theastraway backend, srv-d82iqpgg4nts73b1uc3g) turns on the `astra_board` tool: the owner's and admins' main Daebot can list Astra AI clients, read their projects and to-dos, and create, update, note and close to-dos on the Astra AI projects board. Every created to-do must be assumption-proof (task, repo, path, service, steps, done_when, chief_aim, deliverable, owner, working_location); the portal refuses one missing a field. Staff and public identities, bots and peer-driven turns never get the tool. `ASTRA_PORTAL_URL` (default `https://api.theastraway.com`; `https://theastraway.com` is the website, so it is mapped to the API host). Needs a restart to change.
- `DAEBOT_USER_DAILY_USD_CAP` (default 1) caps each non-admin user per UTC day, on top of `DAEBOT_DAILY_USD_CAP`. Admins and the owner login are exempt from both caps and their spend does not count toward the global one, so strangers cannot lock them out.
- **Photos** (drag and drop, paste or the attach button in the chat; `view_photo` reads them): nothing to turn on. They are stored on the data disk (`DATA_DIR/photos`, 150 MB per user, removed with the chat) and read by a vision model through the same provider as the chat, so on `DAEBOT_BILLING=mind` the cost is on the user's own MIND plan and on a self-host it uses `OPENROUTER_API_KEY`. Optional overrides: `DAEBOT_VISION_MODEL` (default `anthropic/claude-haiku-5.5`), `DAEBOT_VISION_FALLBACK` (comma list, default `openai/gpt-6-luna`), `DAEBOT_VISION_FREE_MODEL` (MIND free tier only, default `google/gemma-4-31b-it:free`).
- **MIND billing** (`DAEBOT_BILLING=mind`, default `openrouter`): every user's LLM calls go to `POST $MIND_BASE_URL/developer/v1/llm/chat/completions` with THEIR OWN MIND key (the owner login uses the server `MIND_API_KEY`), so their MIND plan and credits are the cap: both USD caps above are skipped and `OPENROUTER_API_KEY` is not needed. Explorer (tier `free`) runs on `DAEBOT_FREE_MODEL` (default `nvidia/nemotron-3-super-120b-a12b:free`); a refusal (`model_not_in_plan`, `model_not_available`, `insufficient_credits`) shows the user an upgrade link instead of trying other models. The sidebar shows a usage meter ("Plan usage · 62% left", from `credits_balance` / `credits_limit`; "Usage billed as you go" when there is no limit) and never says "credits"; `/auth/me` carries the numbers. Turn it on only after MIND's proxy is live (a 404 from it is reported as a misconfiguration); turn it off by setting `DAEBOT_BILLING=openrouter`.
- OAuth: Daebot registers itself with MIND as a public PKCE client (RFC 7591, redirect `https://daebot.live/auth/mind/callback`), so no admin action is needed. To pin a client instead, set `MIND_OAUTH_CLIENT_ID` (and optionally `MIND_OAUTH_CLIENT_SECRET`).
- Pasting a `mind_` API key is always available as the fallback; it is checked live against `GET /developer/v1/profile`.

## MIND Voice (mic, spoken answers, hands-free)

The web UI has a mic button (hold to talk, or tap to start and tap to stop), a speaker toggle that reads answers aloud, and a
hands-free conversation button. The gateway exposes `POST /voice/stt` (raw audio body, `audio/webm|mp4|ogg|wav`, up to 10 MB) and
`POST /voice/tts` (`{"text"}`, up to 3000 chars); both need the sign-in session cookie and forward to MIND's
`/developer/v1/audio/transcriptions` and `/audio/speech` with the signed-in user's OWN MIND key (the owner access-code login uses
`MIND_API_KEY`). MIND bills every call to that user's credits; Daebot adds no price and holds no voice key.

- No new Daebot env var. MIND must have `MIND_LLM_PROXY_ENABLED` on (the same flag as the LLM proxy) and an ElevenLabs key.
- Limits per user: 20 STT and 30 TTS calls a minute, 2 in flight. A user with no credits gets a clear message with the upgrade link.
- If MIND answers 404/503 the UI says voice is not switched on and stops retrying until reload.
- The CSP gained `media-src 'self' blob:` (spoken answers play from a blob URL); nothing else was loosened.

## Server-to-server agent API (MIND chat agent mode)

`POST /api/agent/turn` lets MIND's backend run a Daebot turn for an end user. Hosted mode with user sign-in enabled (`DAEBOT_SECRET_KEY`) only.

- Auth: header `X-MIND-Key: <the user's mind_ key>`, validated live against MIND (`GET /profile`). No cookie, no bearer. The turn runs in that user's own runtime and MIND, billed to their MIND usage (`DAEBOT_BILLING=mind`).
- Body: `{ "text": "...", "sessionId": "<from a previous turn, optional>", "surface": "mind-chat" }`.
- Response: `text/event-stream`, the same events as `/sessions/:id/send`. The session id is returned in the `X-Daebot-Session` header and as the first event `{"type":"session","sessionId":"..."}`. Send it back as `sessionId` to continue the conversation.
- Errors (JSON): 400 bad body, 401 missing/invalid key, 403 host/Origin/not allowed/not your session, 409 session busy, 429 rate limited (Retry-After), 502 MIND unreachable.
- Browser-safe by construction: any `Origin` header is refused (server callers send none); the Host allowlist and https rules still apply. Bad keys count against the per-IP login limiter.
- Rate limit: `DAEBOT_AGENT_API_RPM` turns per user per minute (default 30).

## Public website widget (PUBLIC_WIDGET_MODE)

A separate Render web service built from this same repo serves "Daebot for Astra AI" on theastraway.com. With `PUBLIC_WIDGET_MODE` unset (daebot.live) none of this runs: no route, prompt, tool or auth path changes.

- **Service:** Node web service, root directory `agent`, build `npm install --omit=dev --no-audit --no-fund`, start `node src/cli.ts serve`, health check `/health`, `NODE_VERSION=24`. No disk (sessions live in memory only; nothing is written).
- **Do not** set `DAEBOT_HOSTED`, `GATEWAY_TOKEN` or `DAEBOT_SECRET_KEY` on it: it has no login and no users.
- **Embed:** `<script src="https://<widget-host>/widget.js" async></script>` on theastraway.com.
- **Routes:** `GET /health`, `GET /widget.js`, `GET /widget[?o=<origin>]` (iframe chat page), `GET /api/widget/brand?o=<origin>` (public look of that site's brand), `GET /brand/daebot-avatar.png`, `POST /api/widget/turn` (SSE). Everything else is 404.

| Key | Secret | Meaning |
|---|---|---|
| `PUBLIC_WIDGET_MODE` | no | `true` turns widget mode on |
| `WIDGET_MIND_API_KEY` | yes | MIND key of the ONE tenant every visitor turn reads (read-only `mind_query` only). Required. |
| `OPENROUTER_API_KEY` | yes | LLM key (same variable the agent already reads). Required. |
| `WIDGET_MODEL` | no | model id; default is `DAEBOT_MODEL`, else the built-in default |
| `WIDGET_PERSONA_NAME` | no | default `Daebot` |
| `WIDGET_ALLOWED_ORIGINS` | no | CORS and iframe-embedding allowlist, default `https://theastraway.com,https://www.theastraway.com` |
| `WIDGET_BRANDS` | no | JSON object keyed by embedding origin, one service for several sites. Each value: `org` (required), optional `name`, `blurb`, `subjects` (array), `greeting`, `placeholder`, `footer`, `color` (`#rrggbb`, dark; white text sits on it), `fallbackUrl`, `fallbackAsk`, `extraRules` (array). A branded origin is added to the allowlist automatically; its chat page can only be framed by its own site. Unset = Astra AI for everyone, unchanged. |
| `WIDGET_RATE_LIMIT_MAX` / `WIDGET_RATE_LIMIT_WINDOW_MIN` | no | per-IP messages per window, default 20 per 10 min |
| `WIDGET_DAILY_USD_CAP` | no | daily LLM spend cap (UTC day, in memory), default 5 |
| `MIND_BASE_URL` | no | defaults to `https://mindapp.onrender.com/developer/v1` (a `m-i-n-d.ai` value is migrated to it). Hosted daebot.live sets `http://mindapp:10000/developer/v1`, MINDapp's Render private-network address (same workspace and region, Oregon), so daebot-to-MIND traffic does not count against the team's Render bandwidth. Server-side only: when you set a private address, also set `MIND_OAUTH_BASE_URL`. |
| `MIND_OAUTH_BASE_URL` | with a private `MIND_BASE_URL` | the browser-facing MIND origin for sign-in with MIND (`/oauth/mcp/*`). Defaults to the origin of `MIND_BASE_URL`, which a browser cannot reach when that is a private address. daebot.live sets `https://mindapp.onrender.com`. |
| `PORT` | auto | set by Render |

Limits: 2,000 characters per message, 12 turns of history per session, sessions expire after 30 minutes idle. Tools are an in-code allowlist (`WIDGET_TOOL_ALLOWLIST` in `src/widget/index.ts`): only `mind_query`.

## Nightly release of a client web app (one client server only)

`src/jobs/cc-release.ts` replaces the n8n workflow "CC - Nightly release 2-6 AM ET" (rules: DEPLOY_WINDOW.md in the app's repo).
It is one unref'd timer in the gateway process, like the workflow clock, and it is off unless `DAEBOT_CC_RELEASE_MODE` is set.
State and the lock live in `$DATA_DIR/cc-release/` (the persistent disk), so a restart never runs the same night twice.

| Variable | Notes |
|---|---|
| `DAEBOT_CC_RELEASE_MODE` | `off` (default), `dry_run` (reads only, logs every write it would make), `live` |
| `DAEBOT_CC_RELEASE_TARGET` | `production` (default, branch `release`) or `staging` (branch `staging`) |
| `DAEBOT_CC_RELEASE_TARGETS` | which app this is, as JSON, because this repo is public: `{"production":{"repo":"owner/name","apiUrl":"https://...","webUrl":"https://...","renderServiceId":"srv-...","vercelProjectId":"prj_...","vercelTeamId":"team_..."},"staging":{"repo":"owner/name","apiUrl":"https://...","renderServiceId":"srv-..."}}`. Without it the job does not run. Staging needs production described too |
| `DAEBOT_CC_RELEASE_GITHUB_TOKEN` | secret; contents read + write on the app's repo (moves `release`) |
| `DAEBOT_CC_RELEASE_RENDER_API_KEY` | secret; Render API key that can deploy the target service (live only) |
| `DAEBOT_CC_INTERNAL_PROVISION_KEY` | secret; CC's `INTERNAL_PROVISION_KEY` for the target API (the save-your-work notice; live only) |
| `DAEBOT_CC_RELEASE_ALERT_TO` | who gets the failure email (MIND mail, sent with this server's `MIND_API_KEY`); unset = log only |
| `VERCEL_TOKEN` | optional; with it the frontend check uses the Vercel API, without it the production page itself |
| `DAEBOT_CC_RELEASE_SCHEDULE`, `DAEBOT_CC_RELEASE_TZ` | optional; default `15 3 * * *`, `America/New_York` |
| `DAEBOT_CC_RELEASE_BRANCH`, `_SOURCE_BRANCH`, `_API_URL`, `_WEB_URL`, `_RENDER_SERVICE_ID`, `_REPO` | optional overrides of the target |

One run by hand (same settings): `node src/cli.ts cc-release` (`--dry-run` forces a read-only run).

- **Set `VERCEL_TOKEN` if you can.** Without it the frontend check watches the production page (entry asset hashes, `Last-Modified`).
  On a backend-only release the page may not change, and the job then waits out the 30 minute frontend timeout before it
  accepts that. The save-your-work notice stays up those ~30 extra minutes.
- A night cut off half way (restart between the `release` move and the Render deploy) is alerted at startup (leftover lock, or a
  claimed slot with no result). The next run sees `release` == `main` and Render behind it, and deploys it inside the window. It
  never deploys a commit older than the one Render serves.
- **Deploy risk (first rollout):** that server is live on 0cf19cc (0.3.49, Nov 17 2026) with auto-deploy off. Deploying `main`
  ships about 468 commits at once, not only this job. Deploy at night, smoke-test the gateway (the `/health` route, a chat, the
  texting line), and keep `DAEBOT_CC_RELEASE_MODE=off` on that first deploy. Turn on `dry_run` only after the gateway checks out.

## Desktop Windows signing on a Mac (`DAEBOT_WIN_SIGN=jsign`, the way releases are signed since 0.3.109)

Windows installers are signed on the M5 Mac with Azure Artifact Signing (account `astraaisigning`, certificate profile
`astra-ai-public`, publisher `CN=Astra AI, O=Astra AI, L=billings, S=Montana, C=US`) through jsign. No Windows host, no GitHub Actions, no keychain.
From `agent/desktop`:

```
DAEBOT_WIN_SIGN=jsign DAEBOT_WIN_SIGN_CMD=$HOME/.claude/scripts/azure-win-sign.sh npm run dist:win
```

`scripts/win-sign-cmd.cjs` is electron-builder's custom signer in this mode. It hands each file to `DAEBOT_WIN_SIGN_CMD <file>`
(a signer that signs in place with an RFC3161 timestamp and exits non-zero on failure). Order is electron-builder's: the app exe and
every `.exe`/`.dll`/`.node` next to it, then `scripts/sign-pty-win.mjs` (node-pty binaries, `resources/elevate.exe`, the bundled
`resources/bin/daebot-windows-<arch>.exe`), then NSIS packs the signed app, then the uninstaller and the installer are signed.
Files that are not Windows PE (the Mach-O `build/Release/pty.node` of a Mac cross-build) or already signed (Microsoft's
`d3dcompiler_47.dll`, `dxil.dll`, `conpty.dll`, `OpenConsole.exe`) are skipped, so vendor signatures stay. Without
`DAEBOT_WIN_SIGN_CMD` the config throws. No `publisherName` is set, so electron-updater does not require a signer on updates and an
unsigned build can still update an installed signed one. The signer, its service principal and the verify steps are the MIND runbook
"Windows code signing runbook for Astra AI LLC".

Check before publishing (macOS `cert.pem` lacks Microsoft's "Identity Verification Root CA 2020", so pass it; the wrapper keeps a copy
at `~/.claude/scripts/ms-identity-verification-root-2020.pem`):

```
cat /etc/ssl/cert.pem ~/.claude/scripts/ms-identity-verification-root-2020.pem > /tmp/ca.pem
osslsigncode verify -CAfile /tmp/ca.pem -TSA-CAfile /tmp/ca.pem -in dist/Daebot-Setup-<v>-x64.exe   # Signature verification: ok, Subject CN=Astra AI
```

## Desktop Windows signing on a Windows host (opt-in, `DAEBOT_WIN_SIGN=azure`)

This section is the Electron desktop installer. It is not the hosted Render service above, and it does not use the Render environment.

Windows installers are unsigned by default and build on any machine. Signing is opt-in only. From `agent/desktop`, on a Windows host:

```
DAEBOT_WIN_SIGN=azure npm run dist:win
```

`npm run dist:win` already passes `--win`. `DAEBOT_WIN_SIGN=azure` then turns on Azure Artifact Signing (formerly Trusted Signing). electron-builder installs the TrustedSigning PowerShell module itself and calls `Invoke-TrustedSigning`. Credentials come only from the environment. With `DAEBOT_WIN_SIGN=azure`, if any of these seven is unset the config throws `DAEBOT_WIN_SIGN=azure Windows build is missing: ...`; with `DAEBOT_WIN_SIGN` unset none are read and the build is never blocked:

| Variable | Meaning |
|---|---|
| `AZURE_TENANT_ID` | Entra tenant of the signing app |
| `AZURE_CLIENT_ID` | Entra app with the Artifact Signing Certificate Profile Signer role |
| `AZURE_CLIENT_SECRET` | client secret for that app |
| `DAEBOT_AZURE_ENDPOINT` | regional endpoint, for example `https://eus.codesigning.azure.net/` |
| `DAEBOT_AZURE_ACCOUNT` | Artifact Signing account name |
| `DAEBOT_AZURE_PROFILE` | certificate profile name |
| `DAEBOT_WIN_PUBLISHER` | publisher name, the exact certificate subject |

Do not commit the values. A signed Windows build must run where electron-builder can drive Windows: a Windows host or Windows CI runner (`pwsh.exe`, else `powershell.exe`). A Mac works only with a Parallels Desktop Windows 10 or 11 VM that electron-builder can list. Host `pwsh` on macOS is not a supported way to ship, even when Wine is installed: the TrustedSigning module is an Authenticode signer. Unsigned `npm run dist:win` (no `DAEBOT_WIN_SIGN`) needs none of these variables and also works cross-built from a Mac. `DAEBOT_SIGN=1` is the Mac Developer ID switch only and never affects Windows.
