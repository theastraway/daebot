---
name: debug-end-to-end
description: Debug a failing thing end to end: reproduce it, read the real logs, bisect, keep a hypothesis log, make the minimal fix with a regression test, and verify on the surface where it failed.
group: debug-end-to-end
triggers: \b(?:debug\w*|(?:it'?s|is|keeps?) (?:broken|crashing|failing|hanging)|doesn'?t work|not working|stopped working|stack ?trace|traceback|exception|500 error|error \d{3}|why (?:does|is) (?:it|this|the) (?:fail|crash|break)|root ?cause|repro(?:duce)?)\b
tools: bash, read_file, grep
needs: bash
priority: 28
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Debug end to end

A bug is fixed when the thing works again on the surface where it failed, and a test keeps it fixed. Diagnosis alone is not the job when
the user owns the code: find it, fix it, prove it. This skill is the method; build-protocol, verification and review still apply to the
change itself.

## Gather (MIND first, at most one question)
1. `mind_query` the symptom and the component: known issues, past incidents with the same error, recent changes and deploys, how this
   system is run and where its logs live. A bug someone already solved is a lookup, not a hunt.
2. `search_chats` for earlier sessions about the same error.
3. Collect the evidence that exists: the exact error text, the stack trace, the time it happened, the request or input, the version or
   commit running. Ask the user only for what you cannot get yourself (usually "what did you do right before it failed?").

## Method
1. **Reproduce first.** Run the failing command, test, request or flow with `bash` (or `browser` / `simulator` for a UI). Write down the
   exact steps and the exact output. No repro means no fix yet: add logging or narrow the input until it reproduces.
2. **Read the real logs**: the service's logs, the test output in full, the browser console, the server response body. Quote the first
   error, not the last; later errors are often consequences.
3. **Hypothesis log**: keep a short numbered list in the chat: hypothesis, the test that would disprove it, the result. One variable at a
   time. Never change two things and rerun.
4. **Narrow**: shrink the failing input; `git log` and `git diff` around the time it broke; `git bisect run` with the repro when a known
   good commit exists; compare a working environment with the failing one (versions, env vars, config, data).
5. **Root cause**: say it in one sentence that explains every symptom seen. If one symptom does not fit, the cause is not found yet.
6. **Minimal fix**: the smallest change that removes the cause, not the symptom. No refactors, renames or drive-by changes in the same
   diff. Run change-impact on what the fix touches.
7. **Regression test**: a test that fails before the fix and passes after. Run it both ways and show both results.
8. **Verify for real**: rerun the original repro, the full relevant test suite, and the flow on the surface where the user saw it (the
   deployed site, the app, the device). Use the verification skill's standard.
9. **Damage**: if the bug wrote bad data or sent wrong output, list what was affected and propose the repair.

## Quality bar
- Every claim about the cause is backed by output you saw in this session, quoted.
- The fix is proven by a before-and-after run, not by reading the code.
- Silent failures count: a swallowed error, an empty catch, a default that hides a problem are bugs too.
- If the bug is in code the user does not own (a dependency, a vendor API), deliver a workaround plus a minimal upstream bug report.

## Output
```
Symptom: <exact error>, reproduced with <command>.
Cause: <one sentence>, evidence <log line / test>.
Fix: <file:line, what changed>.
Proof: regression test <name> red before, green after; full suite <n> passed; verified on <surface>.
Left: <anything not done>.
```

## Save to MIND
Log the incident (`mind_remember`, type entry, "<component> bug - <symptom>"): the error text verbatim (searchable), the root cause, the
fix commit or PR, and how it was verified. Future debugging starts with `mind_query` on that text.

## Gates
Deploying the fix, merging, restarting a production service, or changing production data needs the user's explicit yes (or a standing
order recorded in MIND), and follows ship-pr-safely.
