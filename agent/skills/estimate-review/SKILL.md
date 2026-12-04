---
name: estimate-review
description: Review a property damage repair estimate line by line against the damage, photos and scope: missing items, quantities, pricing questions, depreciation, tax and overhead, with a neutral question list. Not a valuation.
group: estimate-review
triggers: \b(?:estimate review|review (?:the |this |my |their )?(?:carrier'?s? |adjuster'?s? |insurance |repair |contractor'?s? )?estimate|(?:carrier|adjuster|insurance) estimate|scope (?:of loss|sheet|review)|missing (?:items|scope|line items)|(?:claim |estimate )supplements?|supplement(?:al)? (?:for|to) (?:the |this )?(?:claim|estimate)|recoverable depreciation|depreciation (?:holdback|on (?:the |this )?(?:estimate|claim))|overhead and profit|o ?& ?p|acv|rcv)\b
tools: read_document, mind_query
needs: mind_query, read_document
priority: 30
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Estimate review

For a line-item repair estimate on a property claim (the carrier's, a contractor's, or the user's own draft). The job is to find what
the estimate missed, miscounted or did not explain, and turn that into clear, neutral questions and a supplement list the user can stand
behind. It is a checklist review, not an appraisal: never state what the claim is worth or what the carrier owes.

## Gather
1. The estimate itself (`read_document`, every page; summary pages and the line items both matter). If it is a scanned PDF with no text,
   read the page photos with `view_photo`.
2. The evidence: photos, the intake, the documentation visit notes, measurements, mitigation invoices. `mind_query` the claim for them.
3. The policy basics if known: coverages, deductible, whether it pays replacement cost or actual cash value, any limits in the endorsements.

## Method
1. **Header check**: insured name, address, claim and policy numbers, date of loss, price list date and region. A wrong region or an old
   price list is the first question.
2. **Room by room**: list every affected room or area from the photos and notes. For each, is it in the estimate? A missing room is the
   biggest single gap.
3. **Within each room**, walk the sequence of a real repair and check each step is present: protect and mask; remove and dispose of
   damaged material; clean, dry, treat (antimicrobial, odour or soot cleaning as the peril needs); replace; prime and paint whole surfaces
   to a natural break; trim, doors, fixtures, outlets detach and reset; floor transitions; final clean.
4. **Quantities**: compare square and linear footage with the measurements; check waste factors on flooring, tile and roofing; check
   ceiling heights; walls counted as whole planes, not patches.
5. **Trades and general items**: permits, dumpster or haul-off, equipment (air movers, dehumidifiers) with days that match the drying
   log, contents manipulation, temporary power or protection, supervision, cleanup.
6. **Codes and matching**: items an inspector may require on repair (for example code upgrades) and continuous surfaces that cannot be
   matched; flag as questions, citing the photo or note, never as conclusions about coverage.
7. **Money lines**: sales tax on materials, overhead and profit where several trades are involved, depreciation per line (rate and age
   basis shown?), recoverable versus non-recoverable, deductible applied once, prior payments credited. Check the arithmetic of the
   summary page.
8. **Contents and living expenses**: note whether they are handled in this estimate or separately; do not mix them in.

## Quality bar
- Every finding cites evidence: a photo, a measurement, a note, or a page and line of the estimate. No evidence, no finding.
- Separate **missing** (not in the estimate at all), **under-scoped** (present but short), **pricing or method questions**, and
  **arithmetic errors**. An error in the user's favour is listed too.
- Neutral, factual language: "Line 14 replaces 120 SF of drywall; the measurements show 312 SF of wall in the room" rather than
  "the carrier underpaid".
- Never invent unit prices. If a price looks off, ask for its basis rather than supplying a number.

## Output
On the canvas (`canvas_show`, id `estimate-review-<insured last name>`):
1. Summary: rooms covered versus affected, count of findings by type, arithmetic check result.
2. Findings table: room, finding, type, evidence, suggested line or question.
3. Supplement list: items to add or adjust, grouped by room, ready for the user to price in their own estimating tool.
4. Questions for the carrier or estimator, numbered, neutral.
In the chat: three lines, the biggest gaps first.

## Save to MIND
Save the review as a MIND document (`mind_remember`, type document, "Estimate review - <insured> - <estimate date>") so the next revision
is compared against it. On a revised estimate, show what changed since the last review.

## Gates
Sending the review, the supplement or the questions to a carrier, an insured or anyone else needs the user's explicit yes first. Never
promise a result, an amount or a timeline to anyone.
