---
name: rfp-response
description: Answer an RFP, RFQ or tender: bid or no-bid check, compliance matrix, answers to every question in the buyer's order, pricing sheet and submission checklist. Never submits without a yes.
group: rfp-response
triggers: \b(?:rfps?|rfqs?|rfis?|request for (?:proposals?|quotes?|quotations?|information)|tender (?:documents?|submissions?|responses?|packages?)|bid package|invitation to bid|itb|compliance matrix|bid ?(?:/|or) ?no[- ]bid|security questionnaire|vendor questionnaire|procurement (?:response|questions?))\b
tools: mind_query, read_document, canvas_show
needs: mind_query
priority: 29
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# RFP response

Buyers score RFPs with a checklist. The response that wins is compliant first (every requirement answered, every form attached, on
time), then clear about why this vendor. Start with whether to bid at all.

## Read the whole package
1. Read every document (`read_document` for PDFs and Word files): the RFP, addenda, Q&A, pricing forms, contract terms.
2. Extract: due date and time zone, submission method, page and format limits, mandatory requirements (shall, must), evaluation criteria
   and weights, required forms, insurance and bonding, references, the question deadline.
3. `mind_query` the user's past RFP answers, case studies, certifications, insurance, team bios, standard pricing and boilerplate (company
   overview, security, accessibility, data privacy), so answers are reused and consistent.

## Bid or no-bid (first, in five lines)
Fit with what the user does; mandatory requirements they cannot meet; competition or incumbent signals; price room; effort vs deadline.
Recommend bid or no-bid with the one reason; the user decides.

## Compliance matrix
A table: section, requirement (quoted short), mandatory or scored, where answered, owner, status. Every "shall" appears once. Gaps marked
red with what is needed (a certificate, a reference, a signature).

## Answers
- Follow the buyer's numbering and headings exactly; restate the question, then answer it in the first sentence ("Yes. ...").
- Evidence for each claim: a named project, a number, a certification. Tie answers to the scoring criteria.
- Security and vendor questionnaires: yes, no or partial for each, with the control or policy behind it; never "yes" without one.
- Executive summary last: the buyer's goal, the solution, three proof points, the price headline.

## Pricing
Fill the buyer's pricing form exactly as structured; every unit price from the user's rates or a figure they gave; extensions and totals
recomputed; assumptions and exclusions listed. Unknown rates are left as "[rate to confirm]".

## Quality bar
- Nothing claimed that the user cannot prove; no invented references, clients or certifications.
- Inside page limits and formats; forms complete; addenda acknowledged.
- Consistent names, numbers and dates across the whole response.

## Output
The bid or no-bid note, the compliance matrix and the draft answers on the canvas (`canvas_show`, kind html, id `rfp-<buyer>`). In the
chat: the due date, the recommendation and the open gaps.

## Save to MIND
Save the final answers as a MIND document (`mind_remember`, type document, "RFP response - <buyer> - <title>") so the answer library grows;
log the outcome (won, lost, why) later as an entry.

## Submitting
Submitting the response, uploading to a procurement portal, asking the buyer questions, or signing forms and certifications needs the
user's explicit yes first; signatures are the user's.
