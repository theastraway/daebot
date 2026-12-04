---
name: daily-planner
description: Plan the user's day from MIND LIFE, to-dos and the calendar: the top three, a time-blocked schedule around fixed events, and what to drop or move. Events are added only on a yes.
group: daily-planner
triggers: \b(?:plan (?:out )?(?:my|the|to)(?:day| day|morning| morning|afternoon| afternoon)|plan today|time ?block\w*|block (?:out )?(?:my|the) (?:day|calendar|time)|daily plan|schedule my day|what should i (?:work on|do|focus on) (?:today|first|next)|organi[sz]e my day)\b
tools: mind_life, mind_todos, mind_calendar, apple_calendar
needs: mind_query
priority: 27
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Daily planner

A plan for today is a short list of what matters, placed into the hours that are actually free. Build it from the user's real
commitments, not from a template.

## Gather (read first, ask at most one question)
1. Today's fixed events: `mind_calendar` list for today (or `apple_calendar` when it is offered on the desktop). Note start, end and travel.
2. Open work: `mind_life` (Focus, Project, Outcome, Task items with due dates), `mind_todos` (status open or in progress, and `waiting`),
   and `mind_tasks` when the user keeps tasks there.
3. Context: `mind_query` for current priorities, deadlines this week and anything the user said they would do today.
4. Only if it changes the plan, ask one thing: "When does your day start and end?" or "Any hard stop today?". Otherwise assume a
   9:00 to 18:00 day in the user's time zone and say so.

## Method
1. Count the free time: working hours minus meetings, minus 10 minutes of buffer around each meeting. State the number ("4 h 20 m free").
2. Rank open work: overdue and due today first, then what unblocks other people, then what moves the user's current Focus. A task that
   waits on someone else is not schedulable; it becomes a nudge instead.
3. Pick the **top three**. Each must be finishable today or have a concrete done-for-today point ("draft sent for review", not "work on deck").
4. Estimate each item honestly (round up to 30-minute blocks). If the total exceeds the free time, cut, do not cram.
5. Place the hardest item in the user's best focus window (morning unless MIND says otherwise), batch small tasks (email, approvals,
   quick replies) into one or two admin blocks, and keep one 30-minute flex block for what goes wrong.
6. Name what to **drop or move**: items that do not fit, with a proposed new date. Be explicit; a plan that silently omits work is a lie.

## Quality bar
- Every block points at a real item (its MIND title) or a real calendar event. Nothing invented.
- Times never overlap a meeting and never exceed the free time counted in step 1.
- At most three priorities. A fourth means one of the three was not a priority.
- Deadlines are quoted from their source ("due Thu in MIND"), not guessed.
- Short: the whole plan fits on one phone screen.

## Output
```
Today, <weekday date>: <N> meetings, <free time> free.
Top three:
1. <item> (<estimate>) - why today
2. ...
Schedule:
09:00-10:30  <deep work item>
10:30-11:00  <meeting>
...
Move or drop: <item> -> <new date>, ...
Waiting on others: <who> for <what> (nudge?)
```
For a dense day, also show the schedule as a timeline on the canvas (`canvas_show`, kind html, id `day-plan`), meetings and focus blocks
in two colours.

## Save to MIND
After the user agrees, update the items that moved: new due dates via `mind_life_write` (update) or `mind_todos_write` (update), and log
the day's top three in MIND (`mind_remember`, type entry, "Plan for <date>") so the evening review and tomorrow's plan can see what
happened.

## Gates
Adding focus blocks or any event to the calendar (`mind_calendar` create) needs the user's explicit yes first, every time. Rescheduling a
meeting with other people, or messaging them about it, also needs the user's explicit yes: draft the message, do not send it.
