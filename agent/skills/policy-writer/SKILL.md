---
name: policy-writer
description: Draft a workplace or business policy (remote work, PTO, expenses, AI use, social media, refunds, privacy notice) in plain language: purpose, who it covers, the rules, exceptions and how it is enforced.
group: policy-writer
triggers: \b(?:(?:write|draft|create|update) (?:a |an |the |our )?(?:[a-z]+ )?polic(?:y|ies)|(?:remote work|pto|time off|vacation|expense|travel|ai use|acceptable use|social media|refund|return|cancellation|privacy|data retention|code of conduct|anti[- ]harassment|bring your own device|byod|password|security) polic(?:y|ies)|employee handbook|handbook (?:section|policy))\b
tools: mind_query, web_search, canvas_show
needs: mind_query
priority: 32
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Policy writer

A policy people follow is short, specific and fair: it says what to do, not just what is forbidden, and what happens in the cases that
always come up. Write it in plain language, fitted to the user's company, and flag what a lawyer should check.

## Gather
1. The policy, the company (size, states or countries where people work, industry) and the problem prompting it. `mind_query` existing
   policies and the handbook (to match format and avoid contradictions), past incidents or questions, and the owner's stated rules.
2. Legal floor: `web_search` the current rules for the user's locations where they set minimums (for example paid sick leave, final pay,
   expense reimbursement, privacy notices), and cite them. Note that laws change and differ by place.
3. Ask once at most, for the user's own decision on the key rule (for example how many PTO days, carryover or not).

## Structure
1. **Purpose**: why the policy exists, in two sentences.
2. **Scope**: who it covers (employees, contractors, locations) and what it covers.
3. **The policy**: the rules as short numbered statements, each concrete ("Submit receipts within 30 days in the expense app"), with
   amounts, limits and deadlines.
4. **How to**: the steps to request, report or comply, and who approves.
5. **Exceptions**: the common edge cases and who can grant an exception.
6. **Responsibilities**: employee, manager, HR or owner.
7. **Enforcement**: what happens on a breach, proportionate and consistent with other policies.
8. **Related policies, effective date, owner, review date.**
For customer-facing policies (refunds, cancellations, privacy notice): what the customer gets, the time limits, how to ask, and the
contact; written for the customer.

## Quality bar
- Plain words, short sentences, no legalese; a person can find their answer in under a minute.
- Never below a legal minimum you found; where unsure, flag it for counsel instead of guessing.
- Consistent with the user's other policies; contradictions called out.
- This is a draft for the user and their lawyer or HR advisor, not legal advice; say so once at the end.

## Output
The policy on the canvas (`canvas_show`, kind html, id `policy-<name>`), printable, with a "Check with counsel" box listing the legal
points. In the chat: the key rules in two lines and what needs a decision.

## Save to MIND
Save the final policy as a MIND document (`mind_remember`, type document, "<Name> policy - <company> - v1") so later questions and
updates use it.

## Publishing
Publishing the policy to staff or customers, posting it on a website, or asking people to sign it needs the user's explicit yes first.
