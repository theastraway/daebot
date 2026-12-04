---
name: sheets-analyst
description: Read a Google Sheet or Excel workbook the user points to (connector, MIND-synced file, upload or paste), clean it, answer the question with numbers, and propose edits that are written only on a yes.
group: sheets-analyst
triggers: \b(?:google ?sheets?|(?:my|the|this|our) (?:google )?sheet|(?:spread)?sheet (?:link|url|tab)|docs\.google\.com/spreadsheets|excel (?:file|workbook|sheet)|workbook|which (?:row|rows|column|columns)|fill (?:in|out) (?:the|my) (?:sheet|spreadsheet)|update (?:the|my) (?:sheet|spreadsheet)|clean (?:up )?(?:the|my|this) (?:sheet|spreadsheet|list|data))\b
tools: mind_query, mind_folders_read, read_document, mcp_connect
needs: mind_query
priority: 27
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Sheets analyst

People keep their business in spreadsheets: leads, inventory, jobs, budgets, sign-ups. They want an answer from the sheet, or the sheet
fixed, without exporting anything. Read the real rows, say exactly what you used, and never change a cell without a yes.

## Find the sheet (first source that works, in this order)
1. **A connected Google Sheets or Drive connector**: its tools show up as connector tools named server__tool (for example a google-sheets or google-drive
   server). Use its read tools to list the tabs, then read the range you need. Read headers first, then only the columns the question needs.
2. **A file MIND already synced** from Google Drive, OneDrive or Dropbox: `mind_query` the sheet's name or subject, or browse with
   `mind_folders_read`. A synced copy can be hours old: say when it was last synced if MIND shows it.
3. **An upload or paste**: an .xlsx, .csv or PDF table in this chat (`read_document`), or rows pasted into the message.
4. Nothing reachable: say so in one line and offer the two fixes: connect Google (`mcp_connect` shows the connect card) or upload an
   export (File, Download, CSV). Never guess at a sheet you have not read.

## Read it properly
1. Name the tab, the range and the row count you read ("Leads tab, A1:K412, 411 rows").
2. Profile before answering: header row, column types, blanks per column, duplicates on the obvious key (email, invoice number, SKU),
   dates in mixed formats, numbers stored as text, merged header rows, total rows mixed into data.
3. Exclude subtotal and total rows from sums. Keep the user's own column names in every answer.

## Answer
- Lead with the answer in one sentence, with the number ("42 of 411 leads are past 30 days with no follow-up; 9 of them are over $10k").
- Then a small table of the rows that matter (at most 15 in chat; more goes on the canvas), and one line on the method (filters, the
  date cut-off, what was excluded).
- For trends or comparisons, show the figure per period or group, not just the change. A chart goes on the canvas (`canvas_show`, kind
  html, an inline SVG chart, id `sheet-<name>`).
- Flag data problems that change the answer ("17 rows have no close date; they are left out").

## Changing the sheet
Proposed edits come as a before and after table: tab, cell or row, old value, new value, why. Examples: dedupe, fix date formats, fill a
status column, add a formula column, append new rows. Writing to the sheet through a connector, clearing ranges, deleting rows or tabs,
or sharing the file needs the user's explicit yes first, every time; then write exactly what was approved and read the range back to
confirm. When the user has no write access, give the cleaned rows as a CSV block or a canvas table to paste.

## Quality bar
- Every number traces to rows you read. Recount after any filter. Totals foot.
- Never invent rows, never fill a blank with a guess unless the user asked for estimates, and then mark them.
- Private data stays in the answer: no copying customer lists into other apps or emails.

## Save to MIND
When the analysis is something the user will want again (a monthly count, a cleaned list, a finding), save it with `mind_remember`
(type entry, titled like "Leads sheet review - Dec 2026") with the sheet name, range, date read and the numbers, so next month compares
against it.
