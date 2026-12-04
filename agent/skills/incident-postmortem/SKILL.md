---
name: incident-postmortem
description: Write a blameless incident postmortem: timeline from the evidence, impact in numbers, root cause and contributing factors, what went well, and action items with owners and dates.
group: incident-postmortem
triggers: \b(?:post[- ]?mortems?|incident (?:report|review|write[- ]?up|retro)|root cause analysis|rca|after[- ]action (?:review|report)|outage (?:report|review|write[- ]?up)|what went wrong (?:with|during|on)|5 whys|five whys|blameless review|retro on the (?:outage|incident))\b
tools: mind_query, read_document, canvas_show
needs: mind_query
priority: 30
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Incident postmortem

A postmortem exists so the same failure does not happen twice. It is blameless (systems and decisions, not people), built from evidence,
and judged by its action items: specific, owned, dated, and actually done.

## Gather evidence
1. `mind_query` the incident: chat threads, alerts, deploy notes, tickets, customer reports, earlier incidents on the same system.
2. Read what the user attaches: logs, dashboards, status-page posts, chat exports (`read_document`). For code systems, the deploys and
   pull requests in the window.
3. Ask at most one question, only for a fact the timeline cannot do without (when it was detected, or when it was fixed).

## Write (this order)
1. **Summary**: three sentences: what broke, for whom, for how long, and the fix.
2. **Impact**: duration (start, detection, mitigation, resolution, all with time zone), users or customers affected, requests or orders
   failed, revenue or SLA effect, data lost or exposed (say "none found" only if checked).
3. **Timeline**: timestamped lines from evidence, each with its source. Mark the gaps (time to detect, time to respond, time to fix).
4. **Root cause**: the technical cause, then why it was possible (five whys, stopping at a cause the team can change). Name the trigger
   separately from the cause.
5. **Contributing factors**: missing alert, unclear runbook, risky deploy, capacity, a dependency.
6. **What went well and where we got lucky**.
7. **Action items**: each one prevent, detect or mitigate; a single owner; a due date; a ticket or task link. Prefer fixes that make the
   failure impossible or loud over "be more careful".
8. **Customer communication** (if customers were hit): what was said, and a draft follow-up if one is owed.

## Quality bar
- Blameless: name roles and systems, not people's mistakes; no "should have".
- Every time and number traces to a log, alert or message; unknowns say unknown.
- Root cause is specific enough that the action items obviously address it.
- Security or data incidents: note who must be told and by when (regulators, customers) as items for the user and their counsel.

## Output
The postmortem on the canvas (`canvas_show`, kind html, id `postmortem-<date>-<service>`), with the timeline as a table. In the chat:
duration, impact and the top action item.

## Save to MIND
Save it as a MIND document (`mind_remember`, type document, "Postmortem - <service> - <date>") and, with the user's yes, create the action
items as tasks (`mind_tasks_write` create) with owners and dates, so the next incident review can check they were done.

## Sharing
Posting the postmortem to a channel, a status page or customers needs the user's explicit yes first.
