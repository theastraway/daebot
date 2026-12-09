---
name: claude-md-watcher
description: Audit agent instruction files for drift. Checks AGENTS.md, CLAUDE.md and a Daebot's DAEBOT.md for bloat, duplication, stale rules and conflicts with MIND; changes only on the owner's yes.
triggers: \b(?:claude[ .-]?md|agents[ .-]?md|daebot[ .-]?md|(?:review|audit|clean up|trim|optimi[sz]e) (?:my |the |our )?(?:agent )?(?:instructions?|instruction files?|system prompt|rules file)|(?:is|are) (?:my |the )?(?:instructions?|rules file|system prompt) too (?:big|long))\b
tools: read_file, edit_file, grep, glob, bot_manage, mind_query, mind_remember
needs: read_file
priority: 35
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill claude-md-watcher (Dec 2026)
---
# Instruction-file watcher

Files like AGENTS.md, CLAUDE.md and a Daebot's DAEBOT.md are loaded on every turn. Every byte in them costs tokens on every prompt, and every
stale or contradictory rule quietly changes behaviour. This skill keeps them lean, current and consistent. It audits, reports and proposes
a diff; it does not apply changes until the owner agrees, because these files are the owner's own operating rules.

## When to run
- The owner asks for a review of their instructions.
- On a schedule (weekly is a good default), set up as a routine.
- After a large edit, as a sanity pass.
- When a file crosses about 20 KB or 400 lines.

## Inputs
1. The file under review: the repo's AGENTS.md or CLAUDE.md, a user-level one if the tool has it, or a bot's instructions
   (`bot_manage` read_instructions).
2. Any twin at another level (user and project, parent and child folder): duplication between levels is a common source of drift.
3. The skills the agent loads, to find rules that duplicate skill content.
4. Saved memories or lessons, and `mind_query` "recent corrections" and "feedback" for the last 30 days.

## The audit
1. **Size and structure.** Lines, bytes, sections, and the change since the last audit (look it up in MIND). Healthy is roughly 10 to 20 KB;
   above 20 KB the always-on file is degrading.
2. **Duplication.** A rule in the file and in a skill: propose removing it from the file. A rule in the file and in saved memories: propose
   one home. Two sections saying the same thing: propose a merge. The same rule at two levels: propose one.
3. **Drift.** Contradictions inside the file, between levels, or with the owner's canonical rules in MIND. The canonical copy wins; say
   which one you used.
4. **Staleness.** Rules with a date or version that is old; hostnames, paths, repos, services or environment variables that no longer
   exist (check them); tools that were renamed.
5. **Promote or demote.** Promote to a skill: long, rarely needed, single-topic blocks. Keep inline: always-on rules (identity, filters,
   safety, brand). Move to memory: one-off lessons from a single incident.
6. **Coverage.** Corrections the owner made recently that exist only in a chat and nowhere durable. These are usually the highest-value
   finding.
7. **Skill inventory.** Each skill has a name, a description that says when it applies, and is still used; flag orphans.

## Output
```
# Instruction audit: <file>, <date>
Health: <lines>, <KB> (change since last), <sections>. Verdict: healthy / growing / over the cap.
Duplication (high): <rule> also in <skill or level>: remove from <where>.
Drift (high): <contradiction>, canonical says <x>.
Missing persistence (high): correction on <topic>, <date>, not captured.
Promotion candidates (medium): <section> (<n> lines) -> new skill <name>.
Staleness: <rule> points at <thing>, which no longer exists.
Proposed diff: <unified diff>
```

## After the audit
- `mind_remember` the report (type entry, tagged instruction-audit) so the next audit can compare.
- If anything high needs action, add a task in MIND for the owner to review the diff.
- Apply the diff only on the owner's yes, then re-read the file to confirm it parses and nothing load-bearing was lost.

## Do not
- Apply a diff the owner has not agreed to.
- Trim hard-won rules to save lines: if a rule was added after an incident, confirm before pruning it.
- Move always-on filters (identity, safety, brand, the owner's core laws) into an on-demand skill.
- Skip the coverage check; it is the finding that matters most most weeks.

Related: review, new-agent, review-agent.
