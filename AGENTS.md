# Daebot: rules for agents working in this repo

Read `RELEASE.md` before any desktop or CLI release and `SANDBOX.md` before any change. Ground every task in MIND first (`mind_context`, then `mind_query`).

## Sandbox first (every change, every agent)

No change reaches production until it has run on the sandbox. Full rule: the MIND document "Sandbox Protocol - test in the sandbox before production - MIND and Daebot" (00 Agent Standard); steps: `SANDBOX.md`.

1. Branch from `origin/main` in your own worktree; build and test; open the PR to `main`, but do not merge it yet.
2. Merge your branch into `sandbox` and push. It auto-deploys to the sandbox (https://daebot-sandbox.onrender.com, later https://sandbox.daebot.live; /health shows env sandbox).
3. Verify there as a real user (Playwright at phone 390 and desktop 1440, the flow you changed, plus the sandbox health check).
4. Only then squash-merge to `main`, verify production, and log it in MIND with what you checked on the sandbox.
5. Merge `main` back into `sandbox` after the squash-merge.

Exception: an outage hotfix Anthony ordered or a docs-only change; merge it to `sandbox` right after. A PR that skipped the sandbox is not "shipped": say so first. Never point a sandbox at production data, and never remove its access gate, SANDBOX marker or noindex.