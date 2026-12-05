---
name: email-sequence
description: Write an email sequence (welcome, nurture, cold outreach, re-engagement, launch, onboarding) as drafts with timing, subject lines and one goal per email. Nothing is sent without a yes.
group: email-sequence
triggers: \b(?:email (?:sequence|series|campaign|cadence|drip|flow)s?|drip (?:campaign|emails?)|nurture (?:sequence|emails?|campaign)|welcome (?:emails?|series|sequence)|onboarding emails?|follow[- ]?up sequence|cold email sequence|re-?engagement emails?|win[- ]?back emails?|launch emails?|newsletter series|autoresponder)\b
tools: mind_query, canvas_show, mind_mail
needs: mind_query
priority: 30
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Email sequence

A sequence works when each email has one job, arrives at a sensible time, and sounds like the sender. Write the whole sequence as drafts
the user can load into their email tool, in their voice, from facts about their offer.

## Gather
1. The goal of the sequence (book a call, buy, activate, come back, renew) and the trigger (signed up, downloaded, went quiet 60 days).
2. `mind_query` the offer, prices, proof (results, testimonials the user has permission to use), the audience and past emails the user
   wrote, to match their voice. CRM fields for personalisation (`mind_crm`): first name, company, the thing they signed up for.
3. Ask one question at most, only if the goal or the offer is unclear.

## Shape by type
- **Welcome (3 to 5 emails over 10 days)**: deliver what they signed up for; the story and the one belief that matters; proof; the offer;
  a last call.
- **Cold outreach (3 to 4 touches over 2 to 3 weeks)**: a specific reason you are writing to them; one small ask; follow-ups that add
  something new each time; a polite close-the-loop. Plain text, under 120 words each.
- **Nurture (weekly or biweekly)**: one useful idea per email, a soft link to the offer.
- **Re-engagement or win-back (3 emails)**: what is new, an easy reason to return, then "should I stop emailing you?".
- **Launch (5 to 7 emails)**: announce, explain, proof, objections, deadline reminders. Real deadlines only.
- **Customer onboarding**: one action per email that gets them to the first result, triggered by what they have or have not done.

## Each email
Day and trigger; subject line plus one alternative for testing; preview text; body with one call to action; the plain-text version if the
body is styled. Personalisation fields in double braces ({{first_name}}) with a fallback. A one-line unsubscribe or opt-out footer for
marketing email.

## Quality bar
- Every claim is true and from MIND or the user: no invented results, testimonials, scarcity or deadlines.
- Short paragraphs, one idea each, read well on a phone. No spam triggers in subjects (all caps, "FREE!!!", fake "Re:").
- Marketing email follows the law the user is under (CAN-SPAM, GDPR, CASL): a real sender, an address, an unsubscribe. Cold email goes
  only to business contacts with a reason to hear from them, never to bought lists.
- The sequence stops when the reader acts (replied, bought, booked): say which event ends it.

## Output
- The full sequence on the canvas (`canvas_show`, kind html, id `sequence-<name>`): a timeline at the top, then each email as a card
  with day, subject, preview and body, ready to copy.
- In the chat: two lines on the sequence (how many emails, over how long, the goal) and the one thing to fill in.

## Save to MIND
Save the sequence as a MIND document (`mind_remember`, type document, titled like "Welcome sequence - Spring course"), so the next edit
or the results review starts from it.

## Sending
These are drafts. Sending any of them (`mind_mail` send), loading them into an email platform, or starting an automation that emails
people needs the user's explicit yes first, for that sequence and that list.
