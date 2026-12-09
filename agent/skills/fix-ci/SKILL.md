---
name: fix-ci
description: Resolve a failing CI run or red test suite end to end. Pull the real failure, reproduce it locally, fix the root cause, rerun until green, and open a PR with the evidence.
triggers: (?:^|\s)/fix-ci\b|\b(?:ci (?:is |went )?(?:red|failing|broken)|(?:fix|make) (?:the )?(?:ci|build|checks?|pipeline|tests?) (?:pass|green)|fix (?:the )?failing (?:tests?|checks?|build|job)|(?:github )?actions? (?:run )?(?:failed|failing)|the build is broken|tests? (?:are|is) failing)\b
tools: bash, read_file, edit_file, grep
needs: bash
priority: 29
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill fix-ci (Dec 2026)
---
# Fix CI

When CI is red or tests fail, fix it. No "how should I approach this": read the logs, find the cause, fix the cause, prove it green. This
is debug-end-to-end applied to a failing pipeline; ship-pr-safely covers getting the fix merged.

## The loop
1. **Get the failure.** `gh run list` and `gh run view <id> --log-failed` for the failing job, or run the suite locally to capture it.
   Name the exact failing step and quote the first real error (later errors are often consequences).
2. **Reproduce locally** on the same branch and the same versions (runtime, lockfile, env vars the job sets). If it will not reproduce,
   that is the finding: flaky or environment-specific. Say so and stabilise it; do not paper over it.
3. **Root cause.** Read the error and the code. Fix the cause, not the symptom. Do not delete or skip a test to go green: if a test is
   genuinely wrong, fix the test and say why; if it caught a real bug, fix the bug.
4. **Fix** on its own branch (a unique name, never main). Smallest correct diff.
5. **Rerun** the failing job or suite locally until green, then the full suite, then run the scan skill on the diff.
6. **PR.** Push and open a PR: which job failed, the quoted error, the root cause, the fix, and the green run as evidence. Watch the CI run
   on the PR until it is green.
7. **Remember.** `mind_remember` the cause and the fix with the error text verbatim, so the next red run is one `mind_query` away.

## Guardrails
- Never `--no-verify`, never force-push main, never turn a check off or mark it optional to get a pass.
- Quote the real failing output in the PR. Green by deletion is not green.
- Flaky and not fixable in one pass: stabilise what you can (retries only with a reason, fixed seeds, explicit waits), and report the rest
  with the evidence and a proposed next step.
- A failure caused by a missing secret or a third-party outage is reported as that, with proof, not "fixed".

Related: debug-end-to-end, debug, scan, ship-pr-safely, write-tests.
