---
name: cognition
description: Thinking verbs over the user's MIND graph. Recall, reminisce, think, critically think, hypothesize, imagine, dream, plan, prioritize, reflect, learn, feel, plus morning and evening routines.
group: cognition
triggers: \b(?:cognition|reminisce|hypothesi[sz]e|critically think|think critically about|steelman|imagine (?:a |what|if|the)|dream up|reflect on (?:my|the|this|today|this week)|what do you (?:recall|remember) about|read the room|how am i feeling|prioriti[sz]e (?:my|these|everything)|run (?:my|your) (?:morning|evening) routine|evening (?:routine|close-?out))\b
tools: mind_query, mind_remember, mind_context, mind_sense, mind_kg, mind_life, mind_life_write, list_sessions, read_session, decide, mind_decision_record
needs: mind_query
priority: 32
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill cognition (Dec 2026)
---
# Cognition: the thinking verbs

Each verb is a retrieval shape (how to pull from MIND), a reasoning frame (how to think over it), an output and a write-back (what gets
saved). Retrieval runs on `mind_query`; verbs marked (sense) also read `mind_sense`. Write-backs are private MIND entries tagged
`cognition` and the verb, never the public feed.

If the user keeps their own template for a verb in MIND, it wins: `mind_query` "cognition verb template <verb>" first.

## Memory verbs
**recall <subject>**: precise facts. Narrow `mind_query`. Exact and cited, no speculation; tag every claim Certain, Likely or Guessing. No write-back.

**reminisce <period, person or project>** (sense): episodic memory. `mind_query` the subject plus `mind_sense` timeline for the same window.
Rebuild the arc in order: what happened, how it felt, what changed, what was won or lost. Output a narrative timeline, the emotional arc and
what deserves reinforcing. Write back only if it surfaces a forgotten open loop.

**curate <fact>**: knowledge hygiene. Find the stale or wrong record, mark it superseded (never silently delete), save the correction.

## Analytic verbs
**think <subject>**: five steps over broad retrieval: (1) patterns in what came back, (2) emotional weight (sense), (3) contrasts,
contradictions and surprises, (4) consequences at 30, 90 and 365 days, (5) second-order effects. Output under those five headings.

**critically think <claim or plan>**: the adversarial pass. Query the claim, then run a second query hunting disconfirming evidence ("what
contradicts X", "when has X failed"). Steelman the opposite; list what would change the conclusion. Do not conclude if the disconfirming
query was skipped. Output: verdict, strongest counter-case, falsifiers.

**hypothesize <question>**: 3 to 5 testable hypotheses from MIND evidence. Each: the statement, the supporting evidence, a confidence, and
the cheapest test that could disprove it. Rank by impact times testability. Write back so the tests can be tracked.

**analyze <topic>**: exhaust the graph: broad query, then one per key entity (`mind_kg` for neighbours). Structured synthesis with references.

## Generative verbs
**imagine <subject>** (sense): loosened retrieval on purpose. Pull the subject's neighbourhood, then two or three unrelated high-weight
areas of the user's graph (`mind_sense` kg_weights) and bridge them to the subject by analogy. Suspend feasibility until the end; produce
several genuinely different futures or designs, each naming which seeds inspired it, then one feasibility line each. Write back tagged imagination.

**dream**: offline imagine. Recombine the week's highest-weight entities into unexpected pairings and write a dream log entry.

**design <thing>**: imagine, constrained by requirements and the user's standards (query their design or agent standards first). Output a spec.

## Planning verbs
**plan <outcome>**: outcome (tied to the user's main aim), discovery (a query per angle), decision (the decision protocol if non-trivial),
plan (possible actions, likely actions, durations, owners, dates). Write back as LIFE project and tasks (`mind_life_write`) after the user agrees.

**prioritize [scope]**: rank open items from `mind_life` and the priorities in `mind_context`, using distance to the main aim, urgency,
how much each unblocks, and emotional weight (sense). Ranked list with one line of why each. Offer to reorder in LIFE.

**decide <fork>**: run the decision protocol (the decision-helper or oocemr skill); `decide` when judgment is close; file the result with
`mind_decision_record`.

## Self verbs
**reflect [window]** (sense): the mirror pointed at the agent. Read recent sessions (`list_sessions`, `read_session`) and saved lessons.
Find contradictions between stated rules and actual behaviour, repeated failures, drift from the main aim. Output honest findings and
concrete proposed changes. Save as "Lesson - Failure - <behavior>" (or "Lesson - Behavior" or "Lesson - Win"). Proposals only: the user
approves rule changes.

**learn <lesson>**: check for an existing note first (`mind_query`), then save it with the why, linked to its entities. Classify it as
situational or as a standing rule to propose. Never store a lesson without its reason.

**feel** (sense): read the room. `mind_sense` state, spikes and summary. Turn the signals into an adjustment for this session (pace,
length, depth of checking, tone) in two or three lines.

## Routines
**morning**: reminisce yesterday, analyze each active LIFE project (status, blocker, next action), prioritize today, propose the day plan.
One brief. Write back an entry and any LIFE updates the user agrees to.

**evening**: reflect on today, learn anything new, make sure each outcome is logged, close or update LIFE items. One close-out.

**standup <project>**: recall the project's state, its blockers, the next three actions. Fast.

## Rules
- Every verb starts from MIND, never from recollection.
- Every output says which queries it ran.
- Write-backs are private entries or documents, never feed posts.
- If a result is thin, sharpen the query and run it again before concluding. The graph is rarely the bottleneck; the query is.
