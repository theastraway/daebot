---
name: debug
description: Bug-report checklist. Believe the report, gather raw evidence before any theory, prove the cause, fix at the root, confirm recovery, report and log it.
triggers: (?:^|\s)/debug\b|\b(?:debug checklist|fix the bug (?:in|on|with)|(?:isn'?t|is not|ain'?t) working|why is (?:the |my |our )?[\w-]+ (?:doing|showing|returning|sending)|something'?s (?:wrong|off) with)\b
tools: bash, read_file, grep, browser, mind_query, mind_remember
needs: bash, mind_query
priority: 30
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill debug (Dec 2026)
---
# Debug checklist

The outer loop for a bug report, from "it is broken" to "here is the proof it works again". The technical method inside it (repro,
hypothesis log, bisect, regression test) is the debug-end-to-end skill; this checklist adds the parts that go wrong around it: guessing
before looking, fixing the symptom, destructive changes in production, and calling it fixed before seeing it work. Run it top to bottom.

The common failure it prevents: a confident early diagnosis ("probably caching", "probably out of credits", "probably the other service")
that nobody checked. The best debugging comes from reading raw signals until the cause is forced.

## Phase 0: ground and isolate
- **Believe the report.** The user's observation of their own running product outranks your assumptions. Do not open with "it is
  probably your browser / cache / CDN". If they say a cause is ruled out, it is ruled out.
- **MIND first.** `mind_query` the system, the component and the symptom: known bugs, past incidents with the same error, recent deploys.
- **Isolate.** Work in its own branch or worktree off the latest main before touching code.

## Phase 1: reproduce
- Reproduce the failure on the same surface the user sees, signed in as they would be (`browser` for a web app, the device or simulator
  for mobile). Capture the broken state: the exact error, a screenshot, the response body.
- If it will not reproduce, that is not a fix. Get the exact steps, inputs and time, or add logging until it reproduces.

## Phase 2: evidence (no hypothesis yet)
- Pull the hard data: service logs, raw headers and response bodies, error tracker traces, workflow execution records, database rows,
  queue or consumer state, metrics. Read the actual bytes, not a summary of them.
- Distrust success statuses. Automation steps set to continue on error, retries that swallow 4xx/5xx, and paginated APIs that truncate all
  report "success" while failing. Check that your own tooling read what you think it read.

## Phase 3: root cause (prove it)
- Form one hypothesis, then run the **cheapest query that could prove it wrong** first. A confident story is not proof.
- State the root cause in one sentence only when the evidence forces it and it explains every symptom you saw.

## Phase 4: fix at the root
- The smallest fix at the cause, not the symptom. Production-additive: no refactors or renames of working code inside a bug fix.
  Put a risky path behind a flag.
- **Pause before anything irreversible in production** (cancel, block, delete, refund, disable, bulk update): state the exact change and
  the rollback, and get the user's yes first. A systemic fix usually beats hand-editing one bad record.

## Phase 5: test and regression
- Add a test that fails on the bug and passes on the fix; run it both ways. Run the scan skill and the neighbouring tests so nothing
  adjacent broke.

## Phase 6: confirm recovery (blocking)
- After the fix is deployed, re-run the original reproduction on the real surface and capture the now-working state (and a phone-width
  view for UI). For data or sends, read the row back or confirm delivery. A green log line is not recovery; the working surface is.
- If the bug wrote bad data or sent wrong output, list what was affected and propose the repair.

## Phase 7: report and compound
- Report to the user: the symptom, the proven root cause with its evidence, the fix, the proof of recovery, and the link to try it.
- Log it with `mind_remember` (type entry, "<component> bug - <symptom>"): the error text verbatim so it is searchable, the cause, the fix
  commit or PR, how it was verified. Next time this class of bug is one query away.
- If the work is tracked as a project or task in MIND, tick its checklist items as they verifiably clear and set its status honestly:
  ready for the user to test, waiting on their feedback, or blocked on something only they can do (named). Never close it with open items.

## Done means
The failure reproduced, the cause proven with raw evidence, a minimal fix with a regression test, recovery shown on the real surface, the
root cause logged to MIND and the link in the user's hands. "Should be fixed" is not fixed.

Related: debug-end-to-end (the technical method), fix-ci (red CI specifically), scan, ship, verification.
