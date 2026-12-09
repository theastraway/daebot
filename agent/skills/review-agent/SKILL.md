---
name: review-agent
description: Audit an existing agent or Daebot. Checks drift, quality, liveness, readiness and security, ranks findings with evidence, applies safe fixes and escalates the rest. For reviewing code or a plan use review.
triggers: (?:^|\s)/review-?agent\b|\b(?:(?:review|audit|check up on|health ?check) (?:the |my |our )?[\w-]+ (?:agent|bot|daebot)|is (?:the |my )?[\w-]+ (?:agent|bot) (?:healthy|working|still running|broken)|agent audit)\b
tools: bot_manage, bot_talk, mind_query, mind_remember, read_session, list_sessions
needs: bot_manage
priority: 33
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill review-agent (Dec 2026)
---
# Review an agent

A deep review of a real agent: what it is supposed to be against what it actually is, then close the gaps. For agents already running that
have drifted, gone quiet or were never finished. Boundary: the review skill judges a diff, plan or single action; this skill judges a whole
agent over time. New-agent builds one from scratch.

## Load the facts
- `bot_manage` get the agent: settings, instructions, routines, threads. `bot_manage` list_routines for schedules and triggers.
- Its recent threads and runs (`list_sessions`, `read_session`): what it actually did lately, what failed, what it asked.
- `mind_query` "<agent> recent activity, standing instructions, incidents" for history and the owner's past corrections.
- If it has an outside runtime (a server, a workflow), check it is reachable and when it last ran.

## Review dimensions
Find, rank by severity and cite evidence for each.
1. **Drift from its definition.** Do the instructions still match its purpose and the owner's current rules? Stale rules, contradictions,
   placeholder text, references to tools or accounts that no longer exist.
2. **One agent per persona.** Is there a duplicate for the same persona? Flag for consolidation; do not create another.
3. **Liveness.** Last run against its schedule; routines that never fire, fire too often, or fail. Quiet or failing: find why.
4. **Readiness.** Does it report clearly, log outcomes to MIND, ask where it should, and handle empty or bad input?
5. **Security.** Secrets inside instructions, authority broader than its job, outward actions (email, posts, payments, deletions) that
   happen with no confirmation step, unofficial integrations where an official one exists.
6. **Correctness.** Does it deliver the owner's ultimate outcome, not just the literal task? Dead paths, swallowed errors, steps that report
   success while failing, actions it took but did not log.

## Output and repair
- A ranked table: severity, what, evidence (a quote from a thread, a routine setting, a log), fix.
- Apply the safe, additive fixes directly: `bot_manage` patch_instructions for a precise wording fix, update for settings, routine edits
  for a broken schedule. Production-additive: flag, do not rewrite, working instructions.
- Escalate with the change and the rollback, rather than applying: consolidating duplicate agents, deleting anything, widening its
  authority, connecting live outside channels.
- After a fix, dry-run it (`bot_talk` or a test thread) and confirm the behaviour changed.
- `mind_remember` the audit (findings, what was fixed, what waits on the owner).

Related: new-agent, review, verification.
