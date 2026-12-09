---
name: loop-work
description: Drive a whole project to excellent unattended. Identify it, define the loop, build a 20+ category rubric, then work, score on fresh evidence, fix the weakest and re-score until every category clears the bar.
group: loop-work
triggers: \b(?:loop[- ]work|loop on (?:this|it|the project)|auto[- ]?loop|keep working (?:on (?:it|this) )?until (?:it'?s|it is) (?:done|great|excellent)|work on this project|boil (?:this|the) (?:project|ocean)|make (?:this|it) (?:whole project )?(?:great|excellent),? i'?ll check back|drive (?:this|it) to (?:a )?(?:9|nine|done))\b
tools: loop, mind_query, mind_remember, mind_context, mind_checklists, mind_checklists_write, mind_life, mind_life_write, task_board, read_file, write_file, bash, delegate
needs: mind_query
priority: 35
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill loop-work (Dec 2026)
---
# Loop work: the self-rating project loop

For open-ended asks like "work on this project, make it excellent, I'll check back". You figure out what the project is, write down what
"done and excellent" means for it as a rubric of 20 or more categories, then loop: do work, score every category against evidence
gathered this cycle, attack the weakest, re-score, until the whole board clears the bar or the cycle ceiling is hit.

Daebot's `loop` tool runs one goal to 9/10 with a helper and a separate grader. Use it for a single bounded goal. This skill is the
project-wide version: it owns the identity, the rubric and the checkpoints, and it may call `loop` (or `delegate`) for individual punch-list
items.

## The non-negotiable mechanics
1. **Checkpoint every cycle.** Before and after each cycle, write the full loop state (see "The loop folder"). The loop lives in files, not
   in the conversation, so a compaction or a restart loses nothing. A loop that does not checkpoint is not running this skill.
2. **Score on evidence, never memory.** Every score is backed by something observed this cycle: a test run, a fresh screenshot, a re-read
   file, a live request. No evidence for the excellent anchor means the category is capped at 6 and goes on the punch list.
3. **The score follows the weakest category, not the average.** One category at 3 means not done, even if 25 others are at 10.
4. **Guardrails before autonomy.** Declare a cycle ceiling (default 12) and an exit condition up front. Stop at either. Never run silently forever.
5. **Compact early.** At each cycle boundary, if the conversation is getting heavy, write a handoff and let it compact. The checkpoint makes
   that free; degraded context makes degraded work.

## Phase 0: identify the project
Do not ask what the project is; work it out, then confirm in one line.
- Read the ground: the folder, git status and recent log, the language and framework files, the README, failing tests, open TODOs,
  uncommitted changes.
- `mind_context`, then `mind_query` the project name. Reuse what MIND already knows; if MIND and the code disagree, say so and reconcile.
- Write a Project Identity in 3 to 4 sentences: what this is, what state it is in, what done and excellent looks like, and the real outcome
  it serves (the goal behind the literal task).

## Phase 1: define the loop
Four explicit lines: **Objective** (the outcome), **Iteration unit** (what one cycle does, usually "fix the lowest category, re-score the
board"), **Exit condition** (default: every category at or above its target, 9 by default, and an honest overall of 9 or more),
**Guardrails** (cycle ceiling, any time or token budget, and the kill switch: the user says stop, or a STOP file exists in the loop folder).

## Phase 2: build the rubric (20+ categories, project-specific)
If the project's MIND LIFE item has a checklist (`mind_checklists`), make one category per checklist item: the checklist defines what done
is. Then add quality categories on top. Each category gets: name, what it measures, weight (1 nice, 2 important, 3 load-bearing), target,
score 1 to 10, and the evidence behind the score. Weights decide attack order; they never let a hole be averaged away.

Universal base set to start from (drop what does not apply, never go below 20, then add a project-type pack):
- Delivery: outcome completeness, correctness, verification depth, fit to the real goal, self-containment (nothing half-wired).
- Robustness: edge cases, failure modes (fails safe and legibly), data integrity (writes read back), idempotency (re-run equals run once).
- Evidence: test presence and design, test execution (green this cycle), observability (key actions logged), reproducibility.
- Craft: readability, convention fit with this codebase, no loose ends (dead code, debug cruft), performance, dependency hygiene.
- Safety and polish: security (no secrets in code, input validated), permissions and blast radius, documentation, user-facing copy, accessibility
  where there is a UI, rollback path.
Project-type packs: web UI (visual polish, responsive layout, load time, empty and error states), API (contract stability, auth, rate
limits, error shape), data pipeline (schema checks, backfill safety, late data), content or docs (accuracy, voice, structure, sources),
automation (schedule, retries, alerting, dedupe).

For each category write a 9-10 anchor (what excellent demonstrably looks like) and a 1-3 anchor (what failing looks like), so scores do
not drift between cycles.

## Phase 3: the loop
Each cycle:
1. Re-orient: read the state file, even if you think you remember.
2. Work: the single highest-leverage thing. First cycle, get a working baseline; later, attack the lowest categories, weight 3 first.
3. Score the whole board, category by category, each with fresh evidence recorded next to it.
4. Punch list: every category under target, weakest first.
5. When a checklist-derived category clears its target with evidence, tick that checklist item (`mind_checklists_write`). Never tick an item
   whose category has not cleared.
6. Checkpoint: rewrite the state file, append one line to the log, and keep the `task_board` task current.
7. Exit check: all categories at target and overall 9 or more, go to Phase 4. Ceiling hit, stop and report honestly. Stop signal, stop.

Handoff block to write before any compaction:
```
LOOP HANDOFF: <project>, cycle <n>/<ceiling>, overall <x.x>/10
Resume: read the state file, then do its NEXT ACTION.
Open punch list (worst first): <top 3 categories and scores>
Branches, PRs, ids in flight: <any>
```

## Phase 4: complete
- Final scorecard (every category, score, evidence) in the final file. Overall under 9 with cycles left means keep going.
- The only legitimate exit under 9 is a named blocker only the owner can clear (a credential, a payment, a decision). Name each one.
- Hand off, do not just stop: attach a testing checklist to the LIFE project (what changed, how to test it, expected results), move the
  task to ready to test, and `mind_remember` (private entry) the outcome with the final board.
- Report the finished product: what was built, the final board, the ids. Not a recap of steps.

## The loop folder
Kept in the project root, ignored by git:
- IDENTITY (Phase 0), LOOP (Phase 1), RUBRIC (Phase 2)
- STATE: rewritten every cycle, the board, the punch list and the NEXT ACTION
- LOG: append only, one row per cycle (number, time, top fix, overall)
- FINAL: the closing scorecard and verdict
- STOP: if it exists, halt at the next boundary
After any compaction, the first thing you read is STATE, then RUBRIC.

## Stuck detection
- **Blocked category** (needs something only the owner holds): mark it BLOCKED with the reason, exclude it from the exit gate, name it at the end.
- **Oscillation** (fixing one category keeps breaking another): after two cycles of no net gain, stop optimising locally, re-read the
  identity, question the weights, and report the tension instead of burning cycles.
- **Ceiling hit**: write FINAL with the real score and open punch list. Never raise scores to escape.
- **Unclear project**: ask one sharp question; do not guess the whole project.

## Which tool when
- One bounded fix or feature that ends in one reviewable change: the build-protocol skill.
- Grade one finished thing once: the `loop` tool or the verification skill.
- Drive a whole project to excellent over many cycles: this skill.
- Many loops across many projects: the loop-manager skill.
