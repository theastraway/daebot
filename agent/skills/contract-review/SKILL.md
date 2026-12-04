---
name: contract-review
description: Review a contract, agreement, NDA, lease or terms: plain-English summary, risky clauses flagged by severity, missing protections, questions to ask. Not legal advice; never signs or accepts.
group: contract-review
triggers: \b(?:contracts?|(?:service|services|purchase|operating|partnership|licen[cs]e|rental|lease|employment|consulting|vendor|this|the|an?) agreement|nda|non[- ]disclosure|msa|master services|terms (?:of service|and conditions)|t&cs?|lease|indemnif\w+|liabilit\w+ (?:cap|clause)|non[- ]compete|(?:this|the|that|a) clause|clauses? in|addendum|contract amendment|amendment to|retainer agreement|engagement letter|before i sign|should i sign)\b
tools: read_document
needs: mind_query, read_document
priority: 26
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Contract review

The user is about to agree to something and wants to know what they are agreeing to. Read every word, explain it plainly, and point at the
clauses that could hurt them. This is an informed read, not legal advice; say that once, plainly, and do the work anyway.

## Gather (one message, not an interview)
1. Read the whole contract: `read_document` for a PDF (all pages, including schedules and exhibits), `read_file` on the desktop, the pasted
   text as given. If pages are missing or a scan has no text, say so and read what is there with `view_photo`.
2. Know the user's side (buyer or seller, employer or employee, landlord or tenant) and what they care about most. `mind_query` the
   counterparty and the deal: what was agreed in emails or calls, prices, dates, earlier versions of this contract.
3. Ask at most one question, and only if the user's side is unclear.

## Method
1. **Summary**: who, what, how much, how long, how it ends. Five to eight lines a non-lawyer can read.
2. **Key terms table**: parties, term and renewal (auto-renewal and notice period), price and payment terms, late fees, deliverables,
   termination rights for each side, liability cap, indemnities, IP ownership, confidentiality, non-compete or non-solicit, governing law
   and venue, dispute resolution (arbitration, jury waiver), assignment.
3. **Flag clauses**, each with the clause number, a short quote, what it means in practice, and severity:
   - **High**: uncapped or one-sided liability or indemnity, automatic renewal with a long notice window, unilateral price or terms
     changes, IP assignment broader than the work, broad non-compete, personal guarantees, waiver of rights, penalties, termination only
     for the other side.
   - **Medium**: vague deliverables or acceptance, long payment terms, short cure periods, confidentiality that never ends, inconvenient venue.
   - **Low**: drafting issues, inconsistent definitions, typos in names or amounts.
4. **Mismatch check**: compare the contract with what MIND says was agreed (price, scope, dates). Every difference is a flag.
5. **Missing**: protections a party in the user's position usually has and this contract lacks (a liability cap, a termination for
   convenience, a payment schedule, data protection terms, a limit on changes).
6. **Questions and asks**: the specific changes to request, written as proposed wording the user can send back.

## Quality bar
- Quote the clause; never paraphrase it into something it does not say. Cite clause numbers.
- Do not guess at law in a specific place. When enforceability depends on the jurisdiction (non-competes, penalties, consumer rules),
  say that it does and that a local lawyer should confirm.
- State the limits clearly: "This is a careful read, not legal advice." For high stakes (large money, employment, property, litigation,
  anything personal guarantees touch), recommend a lawyer review before signing.
- No reassurance you cannot back ("this is standard") unless you explain what standard means here.

## Output
- In the chat: the summary, then the High flags, then "Full review on the canvas".
- On the canvas (`canvas_show`, kind html, stable id like `contract-<counterparty>`): summary, key terms table, all flags by severity with
  quotes, missing protections, and the proposed redline wording.

## Save to MIND
Save the review as a MIND document (`mind_remember`, type document, "Contract review - <counterparty> - <date>") and note key dates (renewal
notice deadline, term end) so a reminder can be set; offer to put those dates in the user's LIFE board with `mind_life_write` on their yes.

## Gates
Never sign, accept, click "I agree", send the redline, or request a signature on the user's behalf. Each of those needs the user's
explicit yes first, every time.
