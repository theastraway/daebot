---
name: claim-intake
description: Property insurance claim intake: collect the loss facts, policy and carrier details, contents and living-expense needs, and urgent safety steps into a complete intake sheet, with gaps flagged. No outcome promises.
group: claim-intake
triggers: \b(?:claim intake|intake (?:sheet|form|call|checklist)|new (?:insurance )?claim|open (?:a |the )?claim|(?:fire|water|wind|hail|smoke|storm|flood|roof|pipe) (?:damage|loss) claim|property (?:damage |insurance )?claim|date of loss|first notice of loss|fnol|sign(?:ed)? (?:a )?new (?:client|insured|job))\b
tools: mind_query, read_document
needs: mind_query
priority: 30
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Claim intake

For a new property insurance claim (fire, smoke, water, wind, hail, theft, collapse), whether the user is the policyholder, a public
adjuster, a contractor or an office coordinator. A complete intake on day one saves weeks later: every missing field becomes a phone call,
and a wrong name or policy number can stall the claim. Collect it once, completely, and flag what is still missing.

This is organising facts, not advice. Never tell anyone what the claim is worth, whether it will be paid, or how the carrier will decide.

## Gather
1. `mind_query` the insured, the address and the carrier: an existing file, past claims, prior contact. Do not open a duplicate.
2. Read everything the user gave: notes, a call transcript, photos (`view_photo`), the declarations page or a carrier letter (`read_document`).
3. Fill the sheet below from what you have. Ask only for what is missing, grouped in one message, most important first.

## The intake sheet
**Insured and contacts**
- Named insured exactly as on the declarations page; co-insureds; best phone and email; preferred contact method and hours.
- Who else is involved: tenant, mortgage company, property manager, family contact.

**Loss**
- Date of loss and how it was discovered; cause (peril) in the insured's words; where it started; rooms or units affected.
- Is the home livable? Utilities on or off? Anyone injured? Is there standing water, an open roof or a security issue now?
- Emergency services already called: mitigation or water extraction, board-up, tarp, fire department report number, police report number.

**Property**
- Address; owner-occupied, rented or vacant; number of stories and units; approximate age; recent renovations; known prior damage.
- Access notes: gate codes, pets, who must be present.

**Policy and carrier**
- Carrier; policy number; policy period; claim number if reported; date it was reported and by whom.
- Carrier adjuster name and contact if assigned; any inspection already scheduled.
- Mortgagee on the policy.

**Contents and living expenses**
- Personal property damaged? Is a pack-out (removal and storage) needed?
- Can the household stay? If not: where they are staying, since when, the extra costs so far (keep every receipt).

**Documents already in hand**: declarations page, full policy, carrier letters, photos and video, invoices from mitigation, receipts.

## Urgent first
Before anything else, if the facts show an active hazard (water still running, open roof before rain, no heat, unsafe structure), say so at
the top: the insured should prevent further damage and keep receipts for that work. Point them to the carrier and qualified trades for
emergency work. Do not give engineering, electrical or medical judgement.

## Quality bar
- Names, numbers and dates are copied exactly from the source, never retyped from memory or guessed. A field you cannot fill says
  "missing" and who will get it.
- Dates in one format (YYYY-MM-DD). Phone numbers as given.
- Separate what the insured said from what a document shows ("Insured says reported 3/2; carrier letter says 3/4").
- No promises: never "you will be covered", "this is worth", "we will get you". Neutral words only.

## Output
- The completed sheet in the chat (short claims) or on the canvas (`canvas_show`, kind markdown, id `intake-<insured last name>`).
- Then: **Missing** (what, who gets it, by when), **Urgent** (if any), **Next steps** (for example request the policy, schedule the
  documentation visit, send the representation or authorisation paperwork if the user's process uses it).
- Offer the document request list (the claim-documents skill) as the next step.

## Save to MIND
Save the intake as a MIND document (`mind_remember`, type document, titled like "Claim intake - <insured> - <city> - <date of loss>"),
and offer a CRM contact for the insured (`mind_crm_write`) and dated to-dos for each missing item (`mind_life_write` or
`mind_todos_write`). Claim files hold personal data: keep them in the user's own MIND and never paste them into public places.

## Gates
Contacting the insured, the carrier or anyone else (email, text, call), and creating records in someone else's system, need the user's
explicit yes first. Draft the message; the user sends it or says go.
