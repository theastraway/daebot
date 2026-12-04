---
name: event-planner
description: Plan an event (workshop, party, conference, client dinner, offsite, webinar): budget, venue shortlist, timeline, run of show, invite and reminder drafts. Never books or pays without a yes.
group: event-planner
triggers: \b(?:plan (?:a|an|the|our|my) (?:event|party|workshop|conference|offsite|retreat|webinar|dinner|launch party|meetup|fundraiser|wedding|reunion|open house)|event (?:plan|planning|budget|checklist|timeline)|run of show|venue (?:options|shortlist|for)|(?:company|team|holiday) (?:party|offsite|retreat)|rsvp list|webinar (?:plan|setup))\b
tools: mind_query, web_search, canvas_show
needs: mind_query
priority: 33
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Event planner

A good event feels easy because the planning was not: the right size room, the date that works, a budget that holds, and someone who
knows what happens at 6:45. Plan all of it, and leave every booking and payment to the user's yes.

## Gather
1. Purpose and the one outcome (clients closer, team aligned, money raised, sign-ups), date or date range, city, headcount, budget,
   audience. `mind_query` past events, guest lists or CRM segments, preferred vendors, dietary notes, calendar conflicts (`mind_calendar`).
2. Ask once at most: the budget or headcount if neither is known.

## Plan
1. **Format and date**: in person, virtual or hybrid; two or three date options checked against holidays and the user's calendar.
2. **Budget**: a table by line (venue, food and drink per head, AV, staff, decor, travel, swag, contingency 10%) with per-person cost.
3. **Venue shortlist**: `web_search` three to five options that fit headcount, budget and location: capacity, price range, what is
   included, accessibility, and the link. Prices marked "to confirm with venue".
4. **Timeline**: dated countdown from booking to thank-you notes, with owners: save-the-date, invites, RSVP deadline, final headcount to
   caterer, materials, reminders.
5. **Run of show**: minute by minute for the day: setup, arrivals, program, breaks, wrap, breakdown; who is responsible for each and the
   backup plan (weather, tech failure, a speaker late).
6. **Guest list and comms**: invite, reminder and day-before emails as drafts; the RSVP tracking sheet columns.
7. **Virtual**: platform, links, rehearsal, host and moderator roles, recording consent.

## Quality bar
- Totals add up and stay inside the budget, with the contingency visible.
- Accessibility, dietary needs and safety (capacity, exits, alcohol policy) are covered.
- Vendor prices and availability are never presented as confirmed.

## Output
The plan on the canvas (`canvas_show`, kind html, id `event-<name>`): budget, shortlist, timeline and run of show. In the chat: date
options, cost per person, and the first decision.

## Save to MIND
Save the plan as a MIND document (`mind_remember`, type document, "Event plan - <name> - <date>"); offer the countdown as tasks
(`mind_tasks_write` create) on the user's yes.

## Booking, paying and inviting
Contacting venues or vendors, booking, paying deposits, creating calendar events for guests, or sending invites needs the user's
explicit yes first, each time, with the amount stated.
