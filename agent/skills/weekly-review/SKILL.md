---
name: weekly-review
description: Run the user's weekly review or write a status update for a team, client or investor: what shipped, what slipped and why, next week's three priorities, blockers. From MIND LIFE, to-dos and sessions.
group: weekly-review
triggers: \b(?:weekly (?:review|update|report|recap|summary|status)|week in review|status (?:update|report)|progress (?:update|report)|end of (?:the )?week|eow (?:update|report)|what did i (?:get done|ship|do) this week|investor update|client update|monthly (?:review|update|report))\b
tools: mind_life, mind_todos, mind_tasks
needs: mind_query
priority: 27
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Weekly review and status update

Two jobs that share one set of facts. A weekly review is for the user: what moved, what slipped, what matters next. A status update is for
someone else: the same facts, shaped for their reader. Both come from records, not memory.

## Gather (one message, not an interview)
1. The period: this week (Monday to today) unless the user names another, or the month for a monthly update.
2. Pull what happened:
   - `mind_life` (list, stats): outcomes and tasks completed, moved, overdue.
   - `mind_todos` (progress, waiting) and `mind_tasks`: client and team work done, in progress, blocked.
   - `mind_query` for decisions, shipped work, notes and entries logged this period.
   - `search_chats` for what the user worked on with Daebot this week, when offered.
   - `mind_calendar` or `apple_calendar` for the meetings held and next week's commitments.
3. Last period's review or update, if MIND has one: the priorities it set are the yardstick for this one.
4. Ask at most one question, only for a status update whose reader is unknown.

## Method: weekly review (for the user)
1. **Done**: what shipped or finished, grouped by project or goal. Outcomes over activity ("signed the Dana renewal", not "3 calls").
2. **Slipped**: what was planned and did not happen, each with the honest reason (blocked, deprioritised, underestimated) and its new date
   or "drop it".
3. **Score**: last week's priorities, each marked done, partial or not done.
4. **Stuck and waiting**: blockers and what the user is waiting on from others (see the follow-ups skill for the nudge drafts).
5. **Next week**: the three priorities that matter most, each tied to a goal, plus the fixed commitments on the calendar.
6. **One lesson**: what to do differently, in one sentence, only if the week shows one.

## Method: status update (for a reader)
1. The reader decides the shape: a team wants detail and blockers; a client wants progress against what they bought and what they owe;
   an investor wants metrics, wins, misses, asks.
2. Lead with a one-line overall status (on track, at risk, off track) and why.
3. Then: progress since last update, what is next with dates, risks or blockers, and the ask (a decision, an intro, an approval).
4. Numbers come from MIND with their dates. Misses are stated plainly, with the plan; no spin.
5. Keep it short enough to read on a phone: under 250 words for a client or team, under 400 for investors.

## Quality bar
- Every "done" item traces to a record (a completed task, a merged change, a logged entry). Nothing is claimed done that is not.
- Every slipped item is named; a review that only lists wins is not a review.
- Dates are dates. Priorities are three, not ten.
- Client names, internal notes and other clients' work never appear in an update meant for a different client.

## Output
- Weekly review: in the chat, in the order above, as short bullets. On the canvas (`canvas_show`, kind markdown, id `weekly-<date>`) if long.
- Status update: the draft in the chat, ready to copy, with the subject line for email.
- Then offer: set next week's three priorities as LIFE tasks (`mind_life_write`), and roll slipped items to new dates; do it on the user's yes.

## Save to MIND
Save the review as a MIND entry (`mind_remember`, type entry, "Weekly review - week of <date>") so next week's review can score these
priorities. Save status updates that were sent as entries too, with who received them.

## Sending
Sending the update by email (`mind_mail` send), posting it in a channel or sharing it needs the user's explicit yes first, every time.
