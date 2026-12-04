---
name: ship-pr-safely
description: Ship a code change safely: own worktree from origin/main, tests, a clear PR, sandbox first when the repo has one, then merge only on a yes and verify production.
group: ship-pr-safely
triggers: \b(?:ship (?:it|this|the (?:fix|change|feature|pr))|open (?:a |the )?pr|pull request|merge (?:it|this|the pr)|squash[- ]merge|release (?:it|this)|deploy (?:it|this|to (?:prod|production|sandbox|staging))|push (?:it )?to (?:prod|production|main)|sandbox first|go live)\b
tools: bash
needs: bash
priority: 27
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Ship a PR safely

Shipping is a sequence, not a push. Each step proves the one before it, and production moves last. Build-protocol covers making the change;
verification and review cover checking it. This skill covers getting it live without breaking anything or anyone else's work.

## Gather (MIND first, at most one question)
1. `mind_query` the repo and its release rules: deploy windows, who approves merges, sandbox or staging, standing orders ("merge when
   green"). A rule in MIND outranks a habit.
2. Read the repo's own rules: `AGENTS.md`, `CONTRIBUTING.md`, `SANDBOX.md`, `RELEASE.md`, the CI config. Follow them exactly.
3. `git status` and `git worktree list`: other people and agents may be working here. Never touch a worktree or branch that is not yours.

## Method
1. **Branch**: `git fetch origin`, then a new worktree on a new branch from `origin/main` (`git worktree add <path> -b <branch> origin/main`).
   Never work on `main` directly.
2. **Change and test**: run the repo's real test and typecheck commands; all green before a PR. A flaky test is reported, not skipped.
3. **Commit**: conventional-commits style, small and focused. Never commit secrets, `.env` files or build output; scan the diff before
   committing. Never use `--no-verify` or skip hooks; fix what a hook reports.
4. **PR**: push the branch and open the PR to `main` with what changed, why, how it was tested, and the risk. Wait for CI.
5. **Sandbox first**: if the repo has a `SANDBOX.md` (or a staging environment in MIND), follow it before merging:
   - merge the branch into `sandbox` with `--no-ff` and push;
   - poll the sandbox health endpoint until it reports your commit (in the background, with a timeout; do not stare at it);
   - verify the change there as a real user: the flow you changed, phone and desktop sizes for UI, the health check;
   - note what you checked, for the PR.
6. **Merge**: squash-merge to `main` only with the user's explicit yes or a standing order recorded in MIND. If a policy or tool blocks
   the merge, say so in the first line and leave the PR open with the link; never call the work shipped while the PR is open.
7. **Verify production**: wait for the deploy, confirm the health or version endpoint shows the new build, and rerun the key check on
   production.
8. **Clean up**: merge `main` back into `sandbox` (or reset sandbox to main if the repo says so), remove your worktree when done.

## Quality bar
- Never force-push `main` or any shared branch. Never rewrite published history. Never delete another branch.
- Never bypass branch protection, required reviews or CI.
- One PR per concern; split a large change into 2 or 3 reviewable PRs.
- "Shipped" means merged, deployed and verified on production with evidence. Anything less is reported as the step it reached.

## Output
```
PR <link>: <title> (CI green)
Sandbox: build <sha> live, verified <what>.
Production: merged <sha>, /health shows <build>, verified <what>.
Left: <anything open>.
```

## Save to MIND
Log the release (`mind_remember`, type entry): repo, PR numbers and links, the commit, what was verified on the sandbox and on production,
and any follow-up. Update the to-do it closes (`mind_todos_write` complete) when there is one.

## Gates
Merging to `main`, deploying to production, publishing a release, and deleting branches or worktrees that are not yours each need the
user's explicit yes (or a standing order in MIND). Pushing a feature branch and opening a PR do not.
