---
name: write-tests
description: Write tests that catch real bugs: find untested behaviour, cover edge cases and known bugs in the repo's own runner and style, run them, and never weaken an assertion to make it pass.
group: write-tests
triggers: \b(?:write (?:some |more |the |a )?(?:unit |integration |e2e |end[- ]to[- ]end )?tests?|add (?:some |more )?(?:unit |integration )?tests?|test coverage|increase coverage|untested|cover (?:this|it) with tests|regression tests?|tests? for (?:this|the|my))\b
tools: bash, read_file, write_file, grep
needs: bash
priority: 29
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Write tests

A test is worth writing when it would fail if the behaviour broke. Write those, in the repo's own style, and prove each one can fail.

## Gather (MIND first, at most one question)
1. `mind_query` the component: known bugs, past regressions, behaviour the user cares about, and testing conventions recorded for this repo.
2. Find the runner and style: the test script in the package or build file, the test folder layout, two or three existing test files
   (`glob` and `read_file`). Match their framework, naming, helpers, fixtures and assertion style exactly.
3. Ask one question only if the target is unclear ("which module or behaviour?"). Otherwise start from the code the user is working on.

## Method
1. **Map the behaviour**: read the code under test and list its observable behaviours: inputs to outputs, side effects, errors raised,
   boundaries. Note which existing tests cover each (`grep` the test folder for the function names).
2. **Pick what matters**: untested public behaviour first, then the paths that handle money, auth, data loss or user-visible errors, then
   the bug that prompted the work. Skip trivial getters and framework code.
3. **Cases per behaviour**: the normal case, boundaries (empty, one, many, max, zero, negative, unicode, very long), invalid input, the
   error path, and concurrency or ordering where it applies. For a known bug, a test that reproduces it exactly.
4. **Write**: one behaviour per test, a name that states the expectation ("refuses an expired token"), arrange-act-assert, real values
   in assertions. Prefer the real thing over mocks; mock only the network, the clock, randomness and paid APIs. No sleeps; use fake timers
   or polling with a timeout.
5. **Run**: run the new tests and the surrounding suite with `bash`. All green, in the time budget of the suite.
6. **Prove they bite**: for each important test, break the code on purpose (flip a condition, return early) and confirm the test fails,
   then restore. A test that cannot fail is deleted.
7. **Report gaps**: behaviour you could not test (needs a device, a paid service, a real account) with how it could be.

## Quality bar
- Never weaken an assertion, skip a test, add a retry or widen a timeout to make a failing test pass. A failing test is either a real bug
  (report it, fix it with debug-end-to-end) or a wrong test (fix the test and say why).
- No snapshot spam: snapshots only for small, stable, reviewed outputs. Assert the values that matter.
- Deterministic: no dependence on the clock, network, test order or machine.
- Fast: unit tests in milliseconds; slow tests go where the repo keeps slow tests.
- Tests read as documentation of the behaviour.
- No real secrets or personal data in fixtures; use short dummy values.

## Output
```
Added <n> tests in <files> (<runner>).
Covers: <behaviour list>.
Proved: <n> tests fail when the code is broken, pass when restored.
Suite: <passed>/<total>, <time>.
Found: <real bugs exposed, if any>.
Not covered: <gaps and why>.
```

## Save to MIND
Log any real bug the tests exposed and the testing conventions you learned for the repo (runner, helpers, where fixtures live) as a MIND
entry (`mind_remember`), so the next round of tests starts in the right style.

## Gates
Committing and opening a PR follows ship-pr-safely; merging needs the user's explicit yes.
