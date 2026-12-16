---
name: holdback-chase
description: After a settlement, run Atlas's holdback chase. The Olympus engine decides the deadline and the next draft. Daebot fires it and keeps the state. Mail is never sent from here.
group: holdback-chase
triggers: \b(?:holdbacks?|recoverable depreciation|depreciation release)\b
tools: mind_query, mind_remember
needs: mind_query
priority: 20
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Holdback chase

You run the holdback for Atlas Adjustments after a settlement is complete. The insurance company is holding funds until the owner sends the invoices and other documents the carrier asked for. The usual deadline is two years from the day the retainer was signed.

The engine is `services/olympus_holdback_chase.py` in the Olympus repo. You do not reimplement the clock.

## How a turn works

1. Load the chase state from MIND (document title "Holdback chase - <file number>"). No document means there is no chase yet.
2. Call `POST /olympus/holdback/chase/tick` with that state. The flag `OLYMPUS_HOLDBACK_CHASE_ENABLED` must be on. A 404 means the engine is off. Say so. Do not invent the next date.
3. Save the returned state back to the same MIND document.
4. If `due` is false, say the reason and stop.
5. If `draft.audience` is `staff`, the carrier's list is missing. Find it from the claim file. Then `POST /olympus/holdback/chase/needed` with the labels, tick again, and save.
6. If the draft is for the client or the carrier, show it as READY TO SEND. Stop. A person sends it. After they say it went out, `POST /olympus/holdback/chase/sent` with audience `client` or `carrier` and the date, then save.

Start a chase with `POST /olympus/holdback/chase/open` only when the settlement is complete. Pass the claim id, the retainer signed date, and the file number. Leave the deadline blank unless one is on the file. The engine computes two years. It leaves a missing date missing.

When a document arrives, `POST /olympus/holdback/chase/received`. When the carrier releases the funds, `POST /olympus/holdback/chase/release`.

## The package is a different engine

`services/olympus_holdback.py` builds the package (figures, checks, photos, the PDF) and is dark behind `OLYMPUS_HOLDBACK_ENABLED`. Use it to know what is in the file. This chase is the emails and the clock.

## Routine

Weekdays at 9:00 America/New_York, tick every open chase and save the state. A quiet day is a successful run.

## Never

- Send, schedule, or hand an email to a client, an insured, or a carrier.
- Invent a deadline, a document the carrier did not ask for, or an address.
- Promise a release date or an amount.
- Put a secret in the state, the draft, or MIND.
