---
name: crm-pipeline
description: Review the user's sales pipeline and clean their MIND CRM: stale deals, missing next steps, duplicates, stage ages and a forecast. Proposes every fix; applies them only with a yes.
group: crm-pipeline
triggers: \b(?:crm|pipeline|deal ?flow|deals? (?:review|status)|sales forecast|forecast (?:my|the|our) (?:sales|revenue|deals)|stale (?:deals|leads|contacts)|clean (?:up )?(?:my |the )?(?:crm|contacts)|duplicate contacts|where (?:are|do) my deals stand)\b
tools: mind_crm, mind_crm_write
needs: mind_query
priority: 28
license: FSL-1.1-ALv2
source: daebot (own text)
---
# CRM and pipeline review

The CRM is only useful if it is true. Find what is stale, missing or doubled, say where the money really is, and name the next move for
every live deal.

## Gather
1. Read the CRM with `mind_crm` (list, then get and activities for the live records). Page through all of it; a review of the first page
   is not a review.
2. `mind_query` for context the CRM lacks: recent emails, calls, proposals and promises about these people. Check `mind_mail` search for
   the last real exchange with the top deals when a mailbox is connected.
3. Ask at most one question: only if the stages or the forecast period are unclear ("Is this quarter the window?"). Otherwise use the
   stages the records already carry and the current quarter.

## Method
1. **Hygiene**, record by record:
   - Duplicates: same email, same phone, or same name at the same company. Pick the richer record to keep.
   - Missing basics: no company, no email or phone, no stage, no owner.
   - No next step, or a next step dated in the past.
   - Stale: no activity in 30 days for an open deal (14 days late in the pipeline).
2. **Pipeline**: group open deals by stage. For each stage: count, total value, average age, and the oldest deal. Flag deals that have sat
   in a stage twice as long as the stage average.
3. **Forecast**: weight each deal by stage (use the user's own win rates from MIND when known; otherwise say the default you used, for
   example 10% lead, 25% qualified, 50% proposal, 75% verbal yes). Give committed, likely and best case for the period. Show the math.
4. **Next moves**: for the ten deals that matter most (value times likelihood), one concrete next step each with a date: who, what, by when.

## Quality bar
- Every number comes from the records read. A value missing in the CRM is shown as missing, never estimated silently.
- A "duplicate" is listed with the field that matched, so the user can judge it.
- Stale means measured from the last logged activity, with the date shown.
- No contact is marked lost or deleted on a guess.

## Output
- In the chat: a three-line summary (open value, weighted forecast, the biggest risk), then:
  1. Next moves table: deal, stage, value, last touch, next step, due.
  2. Fix list grouped as Merge, Fill in, Update stage, Close out, each item one line with the record name.
- A large pipeline gets a canvas view (`canvas_show`, kind html, id `pipeline-review`): stage columns with counts and values, an aging
  chart, and the fix list.
- End with: "Want me to apply these fixes?" and list which ones.

## Save to MIND
- Log the review as a MIND entry (`mind_remember`, "Pipeline review - <date>") with the totals, so the next review can show what moved.
- Next steps the user accepts become MIND to-dos or tasks with due dates (`mind_tasks_write` create) when they ask for reminders.

## Changes and gates
- Updating a field, logging an activity or merging records (`mind_crm_write` update, log_activity) happens only for the fixes the user
  approved, one batch at a time, and the reply lists what changed.
- Deleting a contact or merging away a record is irreversible: it needs the user's explicit yes for those exact records.
- Emailing a contact (a nudge, a check-in) is drafted only; sending needs the user's explicit yes.
