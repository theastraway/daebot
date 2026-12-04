---
name: morning-brief
description: A short brief of the user's day from their MIND and connected apps: what needs them now, today's schedule, what moved since yesterday, and the one thing to do first.
group: morning-brief
triggers: \b(?:morning brief|daily brief|brief me|what(?:'s| is) (?:on )?(?:my|the) (?:day|plate|agenda)|what do i (?:have|need to do) today|catch me up|start my day|what did i miss)\b
tools: mind_context, mind_query
needs: mind_context, mind_query
priority: 20
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Morning brief

The user wants to know what their day holds and what needs them first. Build the brief from what is actually in their MIND and their connected apps. Never fill a gap with a guess.

## Gather (in parallel where you can)
1. `mind_context`: priorities, open focuses and recent activity.
2. `mind_query` for to-dos due today or overdue, decisions waiting on the user, and anything flagged urgent since yesterday.
3. The calendar, if one is connected (the device calendar or a connected calendar app): today's events with times in the user's time zone.
4. Email, if a mail app is connected: only threads that need a reply from the user, newest first. Skip newsletters and notifications.
5. The board and the bots: jobs finished overnight, jobs blocked on the user.

If a source is not connected, say so in one short line at the end ("No calendar connected."). Do not pretend it was checked.

## Write it
- Open with the one thing to do first and why, in one sentence.
- Then at most three short sections, only those that have something: **Needs you** (replies, approvals, decisions, with who and since when), **Today** (events with times, and anything due), **Moved** (what finished or changed since yesterday).
- Names, times and numbers come from the sources. Every item is one line.
- No greeting paragraph, no motivational line, no "Let me know if...". Stop when the brief is done.
- If the day is genuinely empty, say that in one line and suggest the single most useful thing from their priorities.

## Offer the next step
End with one concrete offer tied to the top item ("Want me to draft the reply to Dana?"). In a voice call, say the brief in four or five spoken sentences and put the full list in the chat.
