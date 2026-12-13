# Daebot sandbox

**https://sandbox.daebot.live** is the test copy of hosted Daebot. It runs the same code as https://daebot.live, but it deploys from the
`sandbox` branch and keeps its own data, sign-ins and secrets. Use it to try a change before it goes live.

| | Production | Sandbox |
|---|---|---|
| URL | https://daebot.live | https://sandbox.daebot.live |
| Render service | `daebot` (srv-db8k30gm7kps73bb0hn0) | `daebot-sandbox` (see the Render dashboard, same workspace) |
| Deploys from | `main` (auto) | `sandbox` (auto) |
| Data disk (`DATA_DIR=/data`) | its own | its own, never shared |
| `GATEWAY_TOKEN`, `DAEBOT_SECRET_KEY` | prod values | separate values, so sessions and stored sign-ins never cross over |
| Who can use it | any MIND account | only approved testers |

The sandbox talks to the **MIND sandbox** (https://sandbox.m-i-n-d.ai, backend `mindapp-sandbox`), not production MIND (since
2026-12-13, to-do 647dec37). Testers sign in with their MIND **sandbox** accounts, and everything a test chat saves lands in the MIND
sandbox. The MIND sandbox in turn sends its Daebot turns (onboarding popup, MIND chat agent mode) here, so a Daebot-facing MIND change can be
tested end to end with no stubs. OpenRouter is shared with production.

| Env on `daebot-sandbox` | Value |
|---|---|
| `MIND_BASE_URL` | `https://mindapp-sandbox.onrender.com/developer/v1` (every MIND call and every `X-MIND-Key` check) |
| `MIND_OAUTH_BASE_URL` | `https://mindapp-sandbox.onrender.com` (Sign in with MIND) |
| `MIND_API_KEY` | a MIND **sandbox** key of `anthonyjconti` (owner access-code login) |

On `mindapp-sandbox`: `DAEBOT_URL=https://daebot-sandbox.onrender.com` and `MCP_CONSENT_URL=https://sandbox.m-i-n-d.ai/#/connect-mcp`.
A tester needs both a MIND sandbox account (see MINDapp `SANDBOX.md`) and their MIND username in `DAEBOT_ACCESS_ALLOWLIST` here.

## Access ("testers only")

Two environment variables on the sandbox service control it. Production has neither, so it is unchanged.

- `DAEBOT_ENV=sandbox` shows a **SANDBOX** badge on every page, puts `[SANDBOX]` in the tab title, and adds `"env": "sandbox"` to `/health`.
- `DAEBOT_ACCESS_ALLOWLIST` is a comma list of MIND usernames. Only these users, the `DAEBOT_ADMINS` users and the owner access code
  (`GATEWAY_TOKEN`) can sign in. Everyone else sees "This is the Daebot sandbox. Access is limited to approved testers."
  Every page and API needs an approved sign-in, except `/health`, `/robots.txt`, the sign-in flow and the sign-in page's own files.
  Taking someone off the list locks out a session they already have after the next deploy.

To add a tester, add their MIND username to `DAEBOT_ACCESS_ALLOWLIST` in the Render dashboard (daebot-sandbox, Environment) and save.
Render redeploys the service. Hosted Daebot is never indexed (`X-Robots-Tag: noindex, nofollow`, and `robots.txt` disallows everything).

## Workflow

1. **Branch.** Start from `main`: `git switch -c feat/my-change origin/main`. Commit, then open a PR to `main`. CI runs the tests.
2. **Put it on the sandbox.** Merge your branch into `sandbox` and push. Render deploys sandbox.daebot.live in about two minutes.
   ```sh
   git fetch origin
   git switch sandbox && git reset --hard origin/sandbox
   git merge --no-ff feat/my-change
   git push origin sandbox
   ```
   Check that the new build is live: `curl -s https://sandbox.daebot.live/health` (`build` is the first 12 characters of the commit).
3. **Test it** on https://sandbox.daebot.live. Several branches can be on the sandbox at once. Tell the other testers what you put there.
4. **Go live.** When it works, merge the PR into `main` (squash). Render deploys daebot.live from `main`.
5. **Clean up.** Keep `sandbox` close to `main`. Reset it after a release, or when a test branch should come off:

## Reset the sandbox to main

```sh
git fetch origin
git push --force-with-lease origin origin/main:sandbox
```

This makes `sandbox` match `main`, removes every unmerged test change, and redeploys the sandbox. Its data disk is kept. To wipe the sandbox
data as well, open Render (daebot-sandbox, Shell) and remove the contents of `/data`, then restart the service. Everyone has to sign in again.

## Rules

- Never point the sandbox at production data: no shared disk, never copy `GATEWAY_TOKEN` or `DAEBOT_SECRET_KEY` from `daebot`, and never
  point `MIND_BASE_URL` back at production MIND.
- `sandbox` is disposable. Do not open PRs from it and do not merge it into `main`. Merge your feature branch instead.
- Things that write outside Daebot (MIND memories, emails, posts) are real on the sandbox too.
