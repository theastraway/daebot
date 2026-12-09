---
name: loop-manager
description: Manage the whole portfolio of work loops. Census every loop, diagnose each (improving, cleared, stalled, dead, blocked, runaway), act on it, and learn which rubrics and cadences clear work fastest.
group: loop-manager
triggers: \b(?:loop[- ]manager|manage (?:the|my|all (?:the|my)?) ?loops|census (?:the|my) loops|what loops are (?:running|active)|portfolio of loops|sweep (?:the|my) loops|which loops are (?:stuck|stalled))\b
tools: loop, mind_query, mind_remember, mind_life, mind_life_write, mind_checklists, task_board, delegate
needs: mind_query
priority: 36
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill loop-manager (Dec 2026)
---
# Loop manager: the portfolio of loops

The loop-work skill runs one project's loop. This skill owns all of them: which loops should exist, which deserve more cycles, which are
done, which are dead. Its policy (which rubric, which cadence, when to cut losses) is learned from the logged results of past loops, not
fixed. The owner sets the direction of the portfolio; this skill runs it.

## The control surface
- **The register of loops**: the task board (`task_board`) plus the loop entries in MIND. One record per loop: status (draft, running,
  paused, complete, killed, blocked), score, target, cycles used, cadence, blockers, last activity.
- **The lab**: every loop's cycle-by-cycle scores, logged to MIND as private entries tagged `loop-work` and the project name. This is the
  manager's training data. `mind_query` it before deciding anything.
- **Hard guardrails** (never exceeded, never worked around):
  - an active-loop ceiling (default 5): no new loop past it;
  - a daily budget: stop starting and advancing loops when it is spent;
  - a global stop: when the owner says stop, no new loops and every loop halts at its next boundary;
  - each loop's own cycle ceiling.
  A manager that starts loops without ceilings is a runaway process, not a portfolio.

## One sweep
### 1. Census
Read every loop and its lab history: what is active, each score trajectory, what is stalled or blocked, budget left. Also read the MIND
LIFE board (`mind_life`) for lifecycle states:
- **Feedback filed** after a test: this is portfolio work. Start or resume a loop on the latest feedback checklist (`mind_checklists`).
- **Ready to test** and **needs the owner**: hands off. Report them; never start, resume, tune or advance a loop on them.

### 2. Diagnose each active loop (from evidence: score history, last activity, the lab)
- **Improving**: score trending up, under its ceiling. Let it run.
- **Cleared**: every category at target. Complete it and harvest what worked into the lab.
- **Stalled**: three or more cycles with no net gain. Find out why (wrong weights, a blocked category), then re-scope or pause it and tell
  the owner. Do not spend budget on a flat loop.
- **Dead**: no activity past its cadence, or the project is obsolete. Kill it; keep its lab data (killing is not deleting what was learned).
- **Blocked**: needs a credential, a payment or a decision only the owner holds. Mark it blocked with the reason named and surface it.
- **Runaway**: over its cycle or budget ceiling. Halt and report.

### 3. Act
- **Start** a loop when a project needs one and there is room under the ceiling. Pick feedback-filed items first, then the owner's
  backlog. Start from the best-scoring past rubric for that project type in the lab, or derive it from the project's checklist. Hand it to
  loop-work (or the `loop` tool for a single bounded goal).
- **Pause, resume, complete, kill, block**: each with a one-line reason logged.
- **Tune**: change a loop's cadence or rubric weights when the lab shows what moves the score fastest for that project type.

### 4. Learn
After acting, update the policy and save it to MIND (`mind_remember`, private entry tagged `loop-manager` and `policy`):
- which rubrics cleared fastest for which project types (the default rubric for the next loop of that type);
- which cadence gave the most gain per unit of budget;
- which projects chronically stall (they need a different approach, not more cycles).
The next sweep reads the policy first, so the manager's judgment compounds.

### 5. Report
A portfolio dashboard, not a step recap: counts by status, the biggest movers, what changed this sweep and why, budget spent, and the
items waiting on the owner (ready to test, blocked) named, never touched. Log the sweep to MIND as a private entry.

## Running it on a schedule
A sweep can run by hand, or on a schedule as a routine or workflow (`workflow`). Anything that changes production, money or outward
messages pauses for the owner's approval; the manager may draft and prepare, never send or deploy on its own.

## Relationship to the other loop skills
loop-work runs one loop to excellent and logs every cycle to the lab. loop-manager reads the lab and decides which loops exist and what each
needs. The autopilot skill turns the LIFE board into a work source that feeds this portfolio. Run, log, manage, run: that closed cycle is
the self-improving system.
