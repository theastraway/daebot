---
name: onboarding-plan
description: Build a new-hire onboarding plan: before day one, the first week hour by hour, 30/60/90-day goals, accounts and equipment checklist, buddy and check-ins, and the welcome email draft.
group: onboarding-plan
triggers: \b(?:(?:employee |staff |hire |hr )?onboarding (?:plan|checklist|schedule|program)|onboard(?:ing)? (?:a |the |our |my )?(?:new )?(?:hire|employee|team ?member|staff|contractor|rep|engineer|designer|assistant)|new[- ]hire (?:plan|checklist|onboarding|orientation)|first (?:day|week) (?:plan|schedule|for (?:the |our |my )?new)|30[- /]60[- /]90|starts? (?:on )?monday and|orientation (?:plan|schedule|checklist)|welcome (?:packet|kit) for)\b
tools: mind_query, canvas_show, mind_tasks_write
needs: mind_query
priority: 30
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Onboarding plan

The first two weeks decide whether a new hire becomes productive or quietly starts looking. A good plan means their laptop works on day
one, they know who to ask, and they finish something real in the first week.

## Gather
1. The role, start date, manager, location or remote, and what "good at 90 days" looks like. `mind_query` the job post, the hiring
   scorecard, the team, the tools the company uses, existing SOPs and any past onboarding doc to reuse.
2. Ask at most one question, only if the 90-day outcome is unknown.

## The plan
- **Before day one (manager and ops)**: offer paperwork and payroll forms done; accounts created (email, chat, the tools of the role,
  password manager) with least access needed; equipment shipped and tested; calendar holds for week one; buddy picked and told;
  welcome email sent the week before with time, place or link, what to bring, who they will meet.
- **Day one**: hour by hour. Welcome by the manager; setup with IT or a checklist; company story and how work flows; meet the buddy; lunch
  or a virtual coffee; one small first task; end-of-day check-in.
- **Week one**: who to meet (name, why, 30 minutes each); the core tools with a practice task; read the three docs that matter; ship one
  small real piece of work by Friday; manager check-in Friday with what went well and what was confusing.
- **30 days (learn)**: knows the product, customers and process; owns a small area; feedback both ways.
- **60 days (contribute)**: delivers regular work with light review; one improvement suggested.
- **90 days (own)**: meets the role's core metrics; the 90-day review against the scorecard.
- **Check-ins**: weekly one-on-ones, buddy coffee weekly for a month, a 30-day survey.
- **Compliance**: I-9 or local right-to-work, tax forms, policy acknowledgements, required training, as the user's country requires.

## Quality bar
- Every name, tool and doc in the plan comes from MIND or the user; placeholders are marked [to fill].
- Goals are observable ("handles 15 tickets a day with 90% satisfaction"), not "gets up to speed".
- Access follows least privilege; admin rights and financial access only when the role needs them.
- Employment-law details are reminders to check with HR or payroll, not legal advice.

## Output
The plan on the canvas (`canvas_show`, kind html, id `onboarding-<name>`): a checklist per phase with owners and dates, the day-one
schedule, the 30/60/90 goals; the welcome email draft at the end. In the chat: the start date and the three things to do this week.

## Save to MIND
Save the plan as a MIND document (`mind_remember`, type document, "Onboarding plan - <name> - <role>"). Offer to create the pre-start
tasks with owners and dates (`mind_tasks_write` create) and the check-ins as reminders, created on the user's yes.

## Sending
Sending the welcome email, inviting the hire to accounts or calendars, or sharing documents with them needs the user's explicit yes first.
