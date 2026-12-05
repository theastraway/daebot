---
name: proposal-writer
description: Write a proposal, quote, estimate or statement of work from the user's MIND and the client's ask: scope, options, price, terms. Shown on the canvas, saved to MIND, never sent without a yes.
group: proposal-writer
triggers: \b(?:proposals?|(?:a|the|my|price) quotes? (?:for|to)|quote (?:for|me)|quotation|bid (?:for|on)|statement of work|sow|scope of work|engagement letter|pitch (?:doc|document)|rfps?|write (?:up )?(?:a |an )?(?:offer|estimate) for)\b
tools: canvas_show, mind_query
needs: mind_query
priority: 30
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Proposal writer

A proposal wins work when the client reads their own problem in the first paragraph and a price they can say yes to on the last page. Write
that, from facts, not filler.

## Gather (one message, not an interview)
1. `mind_query` the client and the deal: who they are, what they asked for and in what words, past work with them, prices quoted before,
   any CRM record (`mind_crm`). Reuse the user's own past proposals as the template when MIND has one.
2. If the user attached an RFP, brief or email, read it in full (`read_document` for a PDF). Pull out every requirement and deadline.
3. Ask at most one question, and only for what changes the price: scope size, deadline, or budget. Otherwise state the assumption in the
   document and move on.

## Write
Sections, in this order:
1. **The situation**: the client's problem in their words, and what it costs them today. Two to four sentences.
2. **What we will do**: the outcome first, then the deliverables as a list. Each deliverable is something the client can check off.
3. **How**: phases with dates or durations. Name what the client must provide and when.
4. **Options**: two or three tiers when the scope allows (for example Essential, Recommended, Complete), the recommended one marked.
   Each tier says what is in and what is out.
5. **Price**: a table, line items with quantity, rate and total; taxes and expenses stated; payment schedule (for example 50% to start,
   50% on delivery); how long the quote is valid (30 days unless the user says otherwise).
6. **Not included**: the things people assume are in and are not. This is where scope creep is stopped.
7. **Terms and next step**: acceptance (sign, reply or pay the deposit), start date, the user's contact line.

## Quality bar
- Every number traces to the user's rates in MIND, their last similar quote, or a figure they gave in this chat. Never invent a price: if
  there is no basis, leave the cell as "[rate to confirm]" and say so in the reply.
- Arithmetic is checked: line totals, subtotal, tax, grand total. Recompute before showing.
- The client's name, company and project are spelled exactly as in their own messages.
- No promises the user has not made: no guaranteed results, no dates the user cannot control, no legal or warranty language they did not supply.
- Plain words, short sentences. Cut "leverage", "synergy", "best-in-class".

## Output
- The proposal as a styled html page on the canvas (`canvas_show`, kind html, a stable id like `proposal-<client>`), printable to PDF:
  title block with the client, date and quote number; the sections above; the price table with right-aligned figures.
- In the chat: one line on what is on the canvas, the total, and any assumption or "[to confirm]" the user must check.
- Revisions reuse the same canvas id.

## Save to MIND
Save the final text as a MIND document (`mind_remember`, type document, titled like "Proposal for <client> - <project>"), and log the
quoted total and date on the client's CRM record when one exists (`mind_crm_write`, log_activity), so the next quote starts from it.

## Sending
Writing it is the job; sending it is the user's call. Emailing the proposal (`mind_mail` send), sharing a link, or requesting a signature
needs the user's explicit yes first, every time. Offer: "Want me to draft the cover email?"
