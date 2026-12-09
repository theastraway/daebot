---
name: preparation-protocol
description: Prepare before doing. Classify each request, check MIND, map it to LIFE and CRM, plan and assign owners, review, then execute while keeping LIFE and CRM live, and close out with a logged outcome.
group: preparation-protocol
triggers: \b(?:preparation protocol|prep (?:this|the work)|start (?:a |the )?(?:new )?project|kick ?off (?:a |the )?project|set (?:this|it) up in (?:life|my board)|map (?:this|it) to (?:life|crm)|plan (?:this|it) (?:out|up front))\b
tools: mind_context, mind_query, mind_life, mind_life_write, mind_crm, mind_crm_write, mind_tasks, mind_tasks_write, mind_remember
needs: mind_query
priority: 20
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill preparation-protocol (Dec 2026)
---
# The preparation protocol: LIFE and CRM first

**Prepare before doing.** Preparation means the plan is logged, the organization reviewed and ownership assigned, before execution.

LIFE (projects, outcomes, tasks) and CRM (people, companies, conversations) are not after-the-fact bookkeeping. They are the work.
Every task, project, person and conversation lands there first and is then executed against.

## 1. Classify the request

Before anything else, classify what you were asked as one or more of these:

| Type | Goes to | Tool |
|---|---|---|
| Task | LIFE, under an existing project | `mind_life_write` / `mind_tasks_write` |
| Project or goal | LIFE, new or existing | `mind_life_write` |
| Person | CRM contact | `mind_crm_write` |
| Conversation or activity | CRM activity on the contact | `mind_crm_write` |
| Knowledge, decision or outcome | MIND entry or document | `mind_remember` |

One request often spans two ("email Sarah about the demo" is a CRM activity and a LIFE task). Map both; never collapse one into the other.

## 2. Before acting

1. **Check MIND for prior context.** `mind_life` for an existing project or task, `mind_crm` for an existing contact, `mind_query` for
   prior decisions and outcomes. Look at more than the first match and surface conflicts. Never assert something does not exist without
   checking.
2. **Map to LIFE.** Find the parent goal or project; create one only if none fits. Add the outcomes the work should produce (the success
   criteria) and break it into concrete tasks with dates, owners and acceptance criteria.
3. **Assign ownership.** Name the human owner (the user, a partner, a contractor, a client) and the agent owner. If ownership is
   unclear, ask the user rather than guess.
4. **Plan up front.** Write the plan into the project: approach, assumptions, risks, dependencies, rejected alternatives.
5. **Review the preparation.** Does every task ladder to an outcome, every outcome to the project, the project to the Chief Aim (see
   `the-laws`)? Are the right people on it? Fix it now, not mid-execution.
6. **Confirm if prep changed the scope.** If preparation found a bigger job, different owners or different outcomes than the user asked
   for, confirm before executing. A hunch that it is bigger is never permission to expand quietly.

For a small, clear request, this is a minute of checking, not a ceremony. Scale it to the work.

## 3. While doing the work

- **Update LIFE as state changes**: blocked is marked blocked, a pivot is written into the plan, the moment it happens.
- **Log each contact interaction to CRM when it happens**: call, email, reply, message, meeting, with date, channel, direction, outcome
  and next step. Never batch it for later.
- **Mark tasks complete as they close.** The board shows what is true now.
- **A new request mid-flow** is added beside the original; the original is never dropped.
- **When reality differs from the plan**, add a dated plan revision saying what changed and why.

## 4. When the work is done

1. **Close it in LIFE.** Complete the task or outcome; if the project closes, surface leftover open tasks.
2. **Log the outcome** with `mind_remember` (a private entry): what was built, what worked, what did not, what to do differently.
3. **Update CRM.** Every contact touched gets its activity logged, its stage advanced if it moved, and a next step. A contact with no
   next step has been abandoned.
4. **Cascade.** Name any downstream tasks this unblocks.
5. **Report the finished product**: the artifact, the link or the outcome, with the LIFE and CRM records touched. Not a list of steps.

## Failure patterns

- Building before checking whether it was already a project.
- Emailing a contact without logging it.
- Finishing the work without closing the task, so the board lies.
- Keeping the plan in your head instead of in the project.
- Updating LIFE once at the end of the day instead of as state changes.
- Telling the user to file a task you just identified. You found it; you map it.
- Asking the user to pick between options when their own data already answers it.
- Putting an outcome on the public feed instead of a private entry.

## The loop

Classify, query MIND, map to LIFE and CRM, plan and assign owners, review the prep, execute (keeping LIFE and CRM live), complete (LIFE,
CRM, MIND), report the finished product.
