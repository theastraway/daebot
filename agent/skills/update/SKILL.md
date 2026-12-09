---
name: update
description: Change a working feature. Do exactly what was asked, stay production-additive, regression-check what depends on it, and verify on the real surface.
triggers: (?:^|\s)/update\b|\b(?:(?:change|tweak|adjust|rework|update) (?:the|my|our|how the) [\w -]{1,30}(?:feature|page|screen|button|flow|form|setting|behavior|behaviour|layout|copy|email|logic)|make (?:it|the [\w-]+) (?:do|show|say|use) [\w -]{1,30} instead)\b
tools: bash, read_file, edit_file, grep, glob, browser, mind_query, mind_remember
needs: bash, mind_query
priority: 32
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill update (Dec 2026)
---
# Update-a-feature checklist

The riskiest mode: you are touching code that already works and that other things depend on. The failure is not "it does not build"; it is
"I fixed X and quietly broke Y". This checklist makes the smallest correct change and proves the neighbourhood is still intact.

## Phase 0: ground and isolate
- **MIND first.** `mind_query` the feature and how it is wired: who calls it, what depends on it, past changes and incidents.
- **Isolate.** A worktree or branch off the latest main, named uniquely for this session.

## Phase 1: scope (exactly what changes)
- Do **exactly what was asked**, first and literally. A per-request instruction outranks your defaults and old habits. If a "better" idea
  tempts you, note it separately; do not substitute it.
- Pin the exact surface or surfaces. A plural request means two or more: handle all of them, not the first match.
- If the request conflicts with what the data says, state the facts inline and proceed on the clearest reading; do not hand back a menu of
  destructive options.

## Phase 2: protect (what could this break?)
- **Production-additive.** Change only the target. No renames, refactors or "normalising" of working code without a yes. A request to
  review for consistency means flag, not fix.
- List the regression surface: callers, shared state, other screens using the same component, downstream agents and workflows.
- Smallest diff that fully does it. Trust "it was working this morning": look for the recent change, not a redesign.

## Phase 3: build
- Make the change, matching the surrounding style. Put a risky production path behind a flag.

## Phase 4: regression test
- Prove the change works **and** the dependents from Phase 2 still work. Run and extend tests; run the scan skill. A change that passes its
  own test but breaks a neighbour is not done.

## Phase 5: verify on the real surface (blocking)
- After deploy, check the updated behaviour as a signed-in user would, and spot-check that the surrounding feature still renders and works.
  Screenshot it (plus phone width for UI). For data changes, read the row back.

## Phase 6: present
- Report: what changed, where, before and after evidence, the link to try it.
- A PR with what and why, the regression evidence and the rollback. Merging to main waits for the user's yes.
- `mind_remember` the outcome. If the work is tracked in MIND, tick what verifiably cleared and set its status honestly; never close a
  project with open outcomes.

## Done means
The exact requested change is live, the surrounding behaviour is proven intact on the real surface, the user has the link, and it is logged
to MIND. "I changed it" without proving the neighbours survived is not done.

Related: feature, debug, new-project, change-impact, scan, ship-pr-safely.
