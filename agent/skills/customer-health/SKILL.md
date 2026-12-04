---
name: customer-health
description: Review customer health and churn risk: score accounts from usage, support, billing and contact signals, name who is at risk and why, and draft a save plan per account.
group: customer-health
triggers: \b(?:customer health|health scores?|churn(?: risk| analysis| review| rate)?|at[- ]risk (?:customers|accounts|clients)|renewals? (?:review|risk|coming up)|retention (?:review|analysis|rate)|net revenue retention|nrr|who (?:might|is going to|will) (?:cancel|churn|leave)|qbr|customer success review)\b
tools: mind_query, mind_crm, canvas_show
needs: mind_query
priority: 30
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Customer health

Customers rarely leave by surprise; the signals were in the data for months. Find the accounts showing them, say plainly why, and give the
account owner one concrete next step for each.

## Gather
1. The customer list with revenue and renewal dates: CRM records (`mind_crm`), an attached export (`read_document`), or a sheet.
2. Signals, from whatever exists (`mind_query` for notes, emails, tickets, meeting notes; connectors for usage or billing):
   - **Usage**: logins, active users vs seats, key feature use, trend over 90 days.
   - **Support**: ticket count and severity, open escalations, satisfaction scores.
   - **Billing**: late payments, failed charges, downgrades, discount asks.
   - **Relationship**: champion left or went quiet, no meeting in 90 days, exec sponsor changes, negative words in recent emails.
   - **Value**: whether they hit the outcome they bought for.
3. Ask one question at most, only if renewal dates or revenue are nowhere.

## Score
Per account, each signal green, amber or red with the fact behind it; overall: healthy, watch, at risk. Weight what predicts churn for
this business (usage drop and champion loss usually first). Revenue at risk = annual value of at-risk accounts renewing in the next 180
days. Rank by revenue at risk times urgency (days to renewal).

## Save plans (at-risk and watch accounts)
For each: the cause in one sentence; the one next step with an owner and a date (exec call, training session, success plan review,
fix the open ticket, a check-in from the founder); what to offer only if the user has offered it before (a pause, a plan change). Draft
the outreach email for the top accounts, in the account owner's voice.

## Portfolio view
Counts and revenue by health; gross and net revenue retention for the period if the data allows; the top three churn reasons across
accounts and the product or process fix each one points to.

## Quality bar
- Every red flag cites its fact (date, number, quote); no account is called at risk on a hunch.
- Never assume a quiet customer is unhappy without a second signal.
- Customer data stays internal; nothing is shared outside the company.

## Output
The scored table and save plans on the canvas (`canvas_show`, kind html, id `customer-health`); in the chat, revenue at risk, the number
of at-risk accounts and the top account to call this week.

## Save to MIND
Log each at-risk account's health and next step on its CRM record (`mind_crm_write`, log_activity) and save the review as a MIND entry
(`mind_remember`, "Customer health review - <month>") for the next comparison.

## Outreach
Sending any email, booking a call, or offering a discount or credit needs the user's explicit yes first, per account.
