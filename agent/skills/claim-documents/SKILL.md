---
name: claim-documents
description: Build the document request list for a property insurance claim: what to get from the insured, the carrier and vendors, why each matters, who owns it, with a tracker and polite request drafts.
group: claim-documents
triggers: \b(?:document (?:request|requests|list|checklist)|request (?:list|letter)|what documents (?:do|should|we|i)|documents? (?:we|i) need (?:for|from)|proof of loss|claim (?:file|documents|paperwork|checklist)|missing documents|certified (?:copy of the )?policy|receipts? for (?:the )?(?:claim|hotel|living))\b
tools: mind_query, read_document
needs: mind_query
priority: 31
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Claim documents

A claim is only as strong as its file. Build one list of every document the claim needs, tailored to this loss, with who provides each
one and why, then track it to complete. Organising only: never predict what the carrier will pay.

## Gather
1. `mind_query` the claim: the intake, what is already on file, what has been requested and when, any carrier letter asking for items.
2. Read carrier letters and the policy if attached (`read_document`): a carrier's own list of requested items, a deadline, or a proof of
   loss due date goes to the top of the list, quoted exactly with its date.
3. Note the peril and coverages in play (dwelling, other structures, contents, living expenses), since the list depends on them.

## The list
Pick what applies; drop what does not. Every row: item, why it matters (one line), who provides it, status, date requested, due.

**Policy and claim**
- Declarations page for the policy period of the loss; the full certified policy with all endorsements (request from the carrier in writing).
- Claim acknowledgement, claim number, every carrier letter and email, any reservation of rights, the carrier's estimate and payment letters.
- Proof of loss form if the carrier sent one, with its deadline.

**Loss and cause**
- Photos and video of every affected area, before cleanup where possible; dated.
- Fire department, police or incident report numbers and copies.
- Mitigation, extraction, board-up and tarp invoices, with their moisture logs and photos.
- Plumber, roofer or engineer reports on cause, if any.

**Building**
- Measurements or a floor plan; prior photos of the property in good condition (listing photos, phone photos).
- Receipts for recent upgrades or renovations; contractor estimates for repair.

**Contents**
- A room-by-room inventory: item, quantity, age, where bought, condition, replacement cost if known.
- Receipts, bank or card statements, order history from online stores, photos of items in the home, manuals and boxes.
- Disposal list: what was thrown out, with photos before disposal.

**Living expenses (if the home is not livable)**
- Hotel or rental agreements and receipts; mileage log; extra food costs above normal; storage, pet boarding, laundry.
- Normal monthly costs for comparison (so only the extra is claimed).

**Ownership and money**
- Deed or lease; mortgage statement with the lender name and loan number (lenders are often named on payments).
- W-9 or tax forms only if the user's process needs them.

## Method
1. Build the list for this claim; mark what is already on file from MIND.
2. Group requests by who provides them: the insured, the carrier, each vendor.
3. Draft one request per recipient: short, specific, a list of items, a clear date, how to send (upload link or email the user gives).
   Requests to the carrier for the policy and claim file are in writing and dated.
4. Set a follow-up date for every open item.

## Quality bar
- Every item has a reason a non-expert understands. No jargon without a gloss.
- Carrier deadlines quoted exactly with the source letter and date; never estimated.
- No item requested twice; check MIND for what is already in hand.
- Neutral tone in every draft; no promises about outcome or timing.

## Output
A tracker table on the canvas (`canvas_show`, id `docs-<insured last name>`): item, why, from whom, status, requested, due. Then the request
drafts, one per recipient, in the chat or on the canvas.

## Save to MIND
Save the tracker as a MIND document (`mind_remember`, type document, "Claim documents - <insured> - <date of loss>") and update it in place
on later passes (supersede the old version). Offer dated follow-up to-dos (`mind_life_write` or `mind_todos_write`) for open items.

## Gates
Sending any request (email, text, portal message) needs the user's explicit yes first, every time, and goes one recipient at a time.
Reply drafts can be saved in the user's mailbox with `mind_mail` save_draft; nothing is sent from here without that yes.
