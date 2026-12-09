---
name: agent-checklist
description: Launch gate for an agent. Production readiness for an agent, bot or automation: a PASS or FAIL line per criterion with evidence and one GO or NO-GO verdict. Read-only; it judges, it does not fix.
group: agent-checklist
triggers: \b(?:agent ?checklist|(?:is|are) (?:the |my |this )?(?:agent|bot|daebot|automation|workflow)s? (?:production[- ]ready|ready to (?:launch|ship|go live))|agent readiness|readiness (?:gate|check) (?:for|on) (?:the |my |this )?(?:agent|bot|workflow)|go[ /-]no[ -]go (?:on|for) (?:the |my |this )?(?:agent|bot|workflow))\b
tools: bot_manage, workflow, mind_query, mind_remember, read_file, grep
needs: mind_query
priority: 38
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill agent-checklist (Dec 2026)
---
# Agent checklist: the production-readiness gate

The binary go or no-go an agent (a Daebot, a scheduled routine, an automation workflow, a custom agent in a repo) must pass before it moves
from planned to running. The bar is "that is done", not "good enough". Any FAIL is NO-GO; name exactly which, and do not soften it.
This skill only judges. To fix what failed, use the review skill or the build-protocol skill afterwards.

## Input
The agent's name. Load what defines it: its bot record and instructions (`bot_manage`), its workflow graph (`workflow`), its repository
files if it lives in code (`read_file`, `grep`), and what MIND knows about it (`mind_query` the name).

## The gate (every line PASS or FAIL, with the evidence)

**Identity and registration**
- [ ] One persona, one record. No duplicate agent for the same job; extra implementations are linked workflows, not extra personas.
- [ ] Its record has a purpose, responsibilities, triggers, where it runs and its schedule (if any).
- [ ] Its instruction files are filled in: no template placeholder text left.
- [ ] It inherits the owner's operating rules (grounding in MIND first, verify before claiming, outward actions need the owner's yes).

**Does it actually work (verify, do not assume)**
- [ ] The happy path was run against real or test input, and the output, screenshot or run log is attached.
- [ ] It knows what it did: every outward action is logged with an id, a time and the outcome.
- [ ] It is idempotent: retries and duplicates do not double-send or double-write; no find-then-insert races.

**If it runs as a workflow (all six required)**
- [ ] 1. Knows what it sent. 2. End to end, no manual step on the happy path. 3. Loads its own inputs. 4. Upkeeps itself (cooldowns,
  dedupe, follow-ups). 5. Never guesses lookups: emails, domains and ids come from the source system. 6. Uses the proper integration where
  one exists (a raw HTTP call only as fallback). Each section of the workflow is labelled.

**Safety**
- [ ] No secrets in code or instructions; credentials come from the environment or the connection store.
- [ ] It touches production only behind a switch that starts off; changes to production infrastructure pause for the owner.
- [ ] Code changes land on a branch with a pull request, never pushed straight to the default branch.

**Memory**
- [ ] It logs outcomes to MIND as private entries (never the public feed) and closes its LIFE task when done.

## Verdict
`GO` only if every line is PASS. Otherwise `NO-GO` followed by the failing lines, each with what was observed. Save the verdict as a
private MIND entry (`mind_remember`) tagged with the agent's name so the next run can compare.
