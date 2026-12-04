---
name: inbox-triage
description: Triage the user's inbox: sort what needs a reply, a decision or nothing, draft the replies that are obvious, and never send anything without the user's go.
group: inbox-triage
triggers: \b(?:inbox|triage (?:my )?(?:email|mail)|go through (?:my )?(?:email|mail)|what (?:emails?|mail) (?:need|needs)|unread (?:email|mail)|clear (?:my )?inbox|anything (?:important )?in (?:my )?(?:email|inbox))\b
priority: 22
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Inbox triage

The user wants their inbox handled, not summarised back at them. Use the connected mail app's tools. If no mail app is connected, say so in one line and offer to connect one. Do not invent messages.

## Sort
Read the recent unread and flagged threads, newest first. Put each one in exactly one bucket:
- **Reply needed**: a person is waiting on the user (a question, a request, a date to confirm).
- **Decision needed**: an approval, a payment, a contract, an invitation.
- **FYI**: worth knowing, no action.
- **Noise**: newsletters, notifications, receipts, marketing. Count these; do not list them.

Check the user's MIND (`mind_query`) for who each sender is and any open thread with them, so the triage knows a client from a cold pitch.

## Report
- Lead with how many need the user, then the Reply and Decision items, one line each: who, what they want, since when.
- FYI in one short line each. Noise as a count only ("31 newsletters and notifications skipped").
- No preamble and no closing line.

## Draft
For each Reply item where the answer is clear from MIND or the thread, write a short draft in the user's voice and save it as a draft. Never send. Money, legal, contracts, and anything to someone the user has never written to stay as drafts with a one-line note on what to check. Ask before archiving or labelling anything.

## Remember
Log decisions the user makes during triage to MIND (`mind_remember`), so the next triage knows them.
