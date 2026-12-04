---
name: follow-ups
description: Find the follow-ups the user owes and the ones owed to them (promises in chats, emails and MIND), and turn each into a dated to-do, a nudge draft or a routine.
group: follow-ups
triggers: \b(?:follow[- ]?ups?|who (?:do i|should i) (?:owe|chase|ping|nudge)|what am i waiting on|waiting (?:on|for) (?:a )?(?:reply|response)|chase (?:up)?|nudge|remind me to (?:follow|check back)|loose ends|dropped (?:the )?ball)\b
tools: mind_query
needs: mind_query
priority: 24
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Follow-ups

Nothing should fall through the cracks. Find the open loops and close each one with a concrete next step.

## Find the loops
1. `mind_query` for promises and open threads: "I'll send", "let me check", "by Friday", decisions waiting on someone, to-dos with no update in a week.
2. The user's recent Daebot chats (search them) for commitments made in conversation.
3. Sent mail, if a mail app is connected: threads where the user asked something and got no reply after three working days.

Two lists, never mixed:
- **You owe**: things the user promised someone.
- **Owed to you**: things someone promised the user.

Every item names the person, what was promised, when, and where (the chat, email or MIND record). If you cannot point to where it was said, leave it out.

## Close each loop
Offer one of these per item, with the obvious one pre-picked:
- A **to-do** in MIND with a due date.
- A **nudge draft**, short and friendly, in the user's voice. Never sent without the user's go.
- A **routine** that checks back on a date ("check whether Dana replied on Monday at 9").
- **Drop it**, when it no longer matters. Log that in MIND so it is not raised again.

Keep the whole thing short: the two lists, then "Want me to set these up?". Do what the user picks; nothing outward goes out without their go.
