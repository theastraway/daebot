---
name: calendar
description: Read and plan the user's calendar: what is next, free time, conflicts, prep for a meeting from MIND, and new events proposed for the user's yes before anything is booked.
group: calendar
triggers: \b(?:calendar|schedule (?:a|my|the)|what(?:'s| is) next|my (?:day|week|afternoon|morning)|free (?:time|slot)|am i free|when am i free|book (?:a|time)|move (?:my|the) (?:meeting|call)|reschedule|meeting prep|prep (?:me )?for)\b
tools: apple_calendar
priority: 23
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Calendar

Use the calendar the user has connected: the device calendar (`apple_calendar`, inside the Daebot apps) or a connected calendar app. If none is connected, say so in one line and offer to connect one. Never guess an event.

## Reading
- Times are in the user's own time zone; say "3:30 this afternoon", not an ISO timestamp.
- "What's next": the next event, how long until it, where or which link, and who is in it.
- A day or week: events in order, one line each, then the free blocks of 30 minutes or more during working hours.
- Point out conflicts and back-to-backs with no break.

## Meeting prep
For "prep me for X", pull the people and the history from MIND (`mind_query` on each attendee and the topic): who they are, the last decision or open thread with them, and what the user promised. Give three lines to know and one question worth asking. Offer to put a fuller brief on the canvas.

## Changing the calendar
Creating, moving or cancelling an event, and inviting anyone, changes other people's days. Propose the exact change first (title, day, start and end time, attendees), wait for the user's yes, then do it and confirm what changed. Never invite or email anyone without that yes.
