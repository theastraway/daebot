---
name: report-writer
description: Write a one-pager, report, brief or memo from the user's MIND, attached files and research: answer first, evidence after. Shown on the canvas and saved to MIND.
group: report-writer
triggers: \b(?:write (?:me )?(?:up )?(?:a |an |the )?(?:report|brief|memo|summary|white ?paper|one[- ]pager|exec(?:utive)? summary|post[- ]mortem|case study)|(?:status|board|investor|client|research|incident) report|memo (?:to|for|on|about)|briefing (?:doc|note)|write[- ]?up (?:of|on|for))\b
tools: canvas_show, mind_remember
needs: mind_query, canvas_show
priority: 30
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Report writer

A report is read by someone busy. They should get the answer from the first five lines and the proof from the rest. Write that, from facts
the user can check.

## Gather (one message, not an interview)
1. `mind_query` the subject: what is already known, decided, measured or promised. MIND is the baseline; cite it, do not re-research it.
2. Read everything the user attached in full: `read_document` for a PDF, `view_photo` for an image, the pasted text as given.
3. When the subject needs outside facts (a market, a competitor, a regulation), use `web_search` and `web_fetch` and cite each claim.
4. Ask at most one question, and only when the reader or the decision is unclear ("Who is this for: the team or the client?"). Otherwise
   pick the obvious reader, say who you assumed, and write.

## Method
1. Write the one-sentence answer first: what the reader should know or do. If you cannot write it, you do not have a report yet; find the gap.
2. Pick the shape by purpose:
   - **One-pager**: headline, three to five key points, one table or figure, the ask. Fits one printed page.
   - **Report**: summary, findings by section, recommendation, appendix with data and sources.
   - **Memo**: to / from / date / subject, the decision or request in the first line, background, options, recommendation.
   - **Brief**: what it is, why now, what we know, what we do not, what to do next.
3. Draft each section from the gathered facts. Every number names its source (MIND record, file and page, or link).
4. Cut: remove any sentence the reader would not miss. Short paragraphs, plain words, active voice.
5. Re-read as the reader: is the first line the answer? Is every claim backed? Is the ask clear?

## Quality bar
- Never invent a figure, a quote or a source. A missing number is shown as missing ("No Q3 revenue in MIND yet").
- Single-sourced or uncertain claims are marked as such.
- Names, dates and amounts match the source exactly; arithmetic is recomputed.
- Headings say something ("Churn doubled in October"), not just label ("Churn").
- No filler openers ("In today's fast-paced world"), no closing summaries that repeat the summary.

## Output
- The document on the canvas with `canvas_show`: kind html for a styled, printable page (title block with date and author, clear type
  scale, tables with right-aligned figures, sources at the end) or kind markdown when the user wants to copy and edit it. Use a stable id
  like `report-<topic>` and reuse it for revisions.
- In the chat: one line on what is on the canvas plus the headline finding, and any gap the user must fill.

## Save to MIND
Save the final text as a MIND document (`mind_remember`, type document) with a plain title ("Q4 pipeline report", "Memo on vendor
switch"), and say in the reply that it is saved. Record any decision the report leads to with `mind_decision_record` only when the user
makes it.

## Sending
Writing is the job; distribution is the user's call. Emailing the report, sharing a link or posting it anywhere needs the user's explicit
yes first, every time. Offer: "Want me to draft the cover email?"
