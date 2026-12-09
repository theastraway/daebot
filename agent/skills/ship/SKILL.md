---
name: ship
description: Build loop, plan to PR. One feature or fix: MIND first, plan, isolate, build, test, scan, verify on the real surface, PR with evidence, remember. ship-pr-safely covers merge and deploy.
triggers: (?:^|\s)/ship\b|\b(?:build and (?:pr|ship)|implement [\w -]{1,40} end to end|take (?:it|this) (?:all the way|from plan) to (?:a )?pr|plan,? build,? (?:and )?(?:test|ship))
tools: bash, read_file, edit_file, write_file, grep, glob, browser, mind_query, mind_remember
needs: bash
priority: 29
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill ship (Dec 2026)
---
# Ship: plan, build, verify, PR

Turns "build X" into a reviewable, verified PR, not a pile of edits. The implement, review, fix cycle run with discipline so mistakes are
caught before they land. Boundary: this skill ends at an open PR with evidence. Getting it merged, through a sandbox and into production, is
ship-pr-safely. Build-protocol is the general method this loop applies.

## The loop (in order)
1. **MIND first.** `mind_context` and `mind_query` the topic. Reuse prior art. If MIND and the code disagree, say so and reconcile.
2. **Plan.** Restate the ultimate outcome, list the files and steps, name the risks. Anything with three or more steps or an architectural
   choice gets the plan agreed before editing.
3. **Isolate and branch.** Its own worktree off the latest main (`git worktree add ... origin/main`) on a branch named uniquely for this
   session, never a bare date: parallel agents on the same topic collide otherwise. Never push to main.
4. **Build.** The smallest diff that fully solves it. Root cause, not workaround. Production-additive: no renames or refactors of working
   code without a yes. Match the surrounding style.
5. **Test.** Add or extend tests and run them. The first passing test is not the end.
6. **Scan.** Run the scan skill (secrets, static analysis, lint, types). Block on criticals.
7. **Verify (blocking).** Done means proven on the real surface a signed-in user sees, never a bare 200 or an unauthenticated route. For
   UI, drive the real app (`browser`), go to the exact screen, do the action, capture a screenshot plus phone width. For data or sends, read
   the row back or confirm delivery. If the user says it is broken, believe them and look at their surface first.
8. **PR.** Push the branch and open a PR: what and why, root cause, the verification evidence, risk and rollback. Put a risky production
   path behind a flag that ships dark.
9. **Remember.** `mind_remember` the outcome: what worked, what you would do differently. If the work is tracked in MIND, tick what this
   change verifiably completed.

## Done means
A merge-ready PR, green tests, a clean scan, and the real-surface screenshot or receipt in the PR body, logged to MIND. Report the finished
product (PR link and evidence), not a recap of steps. "I believe it works" is not done.

Related: build-protocol, ship-pr-safely, scan, fix-ci, review, verification.
