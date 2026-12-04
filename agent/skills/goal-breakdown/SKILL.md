---
name: goal-breakdown
description: Turn a goal into a MIND LIFE plan: measurable outcomes, projects and dated next tasks, checked for realism, written to MIND only after the user approves the tree.
group: goal-breakdown
triggers: \b(?:break (?:this |my |the |it )?(?:goal |project )?down|goal breakdown|set (?:a |my )?goals?|my goals? (?:for|this)|new year'?s resolutions?|okrs?|turn (?:this|my|the) (?:goal|idea) into (?:a plan|tasks)|plan (?:out )?(?:my|this|the) (?:goal|quarter|year)|how do i (?:get to|achieve|reach))\b
tools: mind_life, mind_life_write
needs: mind_query
priority: 30
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Goal breakdown

A goal becomes real when it has a finish line, a few projects that move it, and a next task the user can do this week. Build that tree,
get the user's approval, then put it in MIND LIFE where the daily plan and the weekly review will see it.

## Gather (MIND first, at most one question)
1. `mind_query` the goal's subject: what the user has said about it, past attempts, constraints (money, time, people), related decisions.
2. `mind_life` list: existing Focus, Project, Outcome and Task items. Reuse a Focus or Project that already covers this goal instead of
   creating a twin.
3. If the goal has no time frame or no measure, ask exactly one question that supplies the missing piece ("By when, and how will you know
   it worked?"). If both are missing, propose them and let the user correct.

## Method
1. **Restate the goal** in one line with a measure and a date. Check it against SMART: specific, measurable, achievable with the time the
   user has, relevant to a current Focus, time-bound. Say which test it fails, if any, and fix it.
2. **Outcomes** (2 to 4): results that, together, mean the goal is met. Each is measurable ("20 paying customers", not "grow sales").
3. **Projects** under each outcome (1 to 3 each): bodies of work with an owner and a finish date.
4. **Tasks**: for each project, only the next 3 to 5 tasks, each small enough to finish in one sitting (under 2 hours), starting with a
   verb, with a due date. Do not plan every task to the end; later tasks are planned when the earlier ones are done.
5. **Reality check**: sum the task estimates per week against the hours the user really has (ask MIND or use the calendar's free time).
   If it does not fit, move dates or cut an outcome, and say what you cut.
6. **Cadence**: propose a weekly check (a day and time) where progress is reviewed and the next tasks are added. Name the leading
   indicator to watch each week.
7. **Risks**: the two most likely reasons this stalls, each with a counter-move.

## Quality bar
- Every outcome has a number or a yes/no test. Every task has a verb, a date and fits in one sitting.
- Dates are consistent: tasks before their project's end, projects before the goal date.
- No duplicates of LIFE items that already exist; link to them instead.
- Ambitious but honest: if the goal is not reachable in the time, say so and offer a smaller version.

## Output
The tree in the chat as an indented list:
```
Goal: <measure> by <date>
  Outcome 1: <measure>
    Project: <name> (ends <date>)
      - <verb task> (due <date>, ~1h)
```
Then: weekly check day, leading indicator, two risks. For a large tree, also draw it on the canvas (`canvas_show`, kind html, id
`goal-<slug>`) as a collapsible tree with dates. End with "Want me to add this to MIND LIFE?"

## Save to MIND
Only after the user approves the tree (or edits it): create the items with `mind_life_write` (create) top-down, Focus or Outcome first,
then Projects, then Tasks, each with its due date and its parent. Report how many items were created and link the top item. Log the goal
statement, measure and weekly cadence as a MIND entry (`mind_remember`) so later reviews compare against it. Never delete or overwrite
existing LIFE items without the user's explicit yes.
