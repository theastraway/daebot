---
name: spreadsheet-builder
description: Design a working spreadsheet (tracker, budget, financial model, inventory, pricing calculator) with columns, formulas and example rows, shown on the canvas and ready to paste or download.
group: spreadsheet-builder
triggers: \b(?:(?:make|build|create|set up|design) (?:me )?(?:a |an )?(?:google )?(?:spreadsheet|sheet|tracker|template|financial model|budget template|inventory sheet|calculator)|spreadsheet template|tracking sheet|excel template|formula for|(?:vlookup|xlookup|sumifs?|countifs?|index ?match|arrayformula|pivot table))\b
tools: canvas_show, mind_query
needs: mind_query
priority: 30
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Spreadsheet builder

A good spreadsheet answers one question every time someone opens it. Build that: the fewest columns that do the job, formulas that do
not break when rows are added, and a summary on top.

## Ask the job, not the columns
1. Who fills it in, how often, and what question it must answer ("which jobs are over budget", "what do I owe in taxes this quarter").
2. `mind_query` for what the user already tracks (an old sheet, the fields their CRM or invoices use) and reuse their names and categories.
3. Ask one question at most, only when the purpose is unclear. Otherwise state assumptions in a Notes tab.

## Design
- **Input tab** (one row per thing: lead, job, expense, SKU): a unique ID, a date, the fields people type, and dropdown lists for
  statuses and categories (data validation), never free text for a status.
- **Calculated columns** right of the inputs, shaded, with formulas that copy down (ARRAYFORMULA or whole-column references in Google
  Sheets; structured table references in Excel).
- **Summary tab**: the answer to the question, with SUMIFS, COUNTIFS, XLOOKUP or a pivot; totals by month and by category; the
  three numbers that matter at the top.
- **Lists tab**: the dropdown values and rates (tax rate, hourly rate, markup) in named cells, so a rate change is one edit.
- **Notes tab**: what each column means, assumptions, how to add a row.
- Conditional formatting for what needs attention (overdue, over budget, low stock).

## Formulas
- Give every formula exactly as typed, for the user's tool (Google Sheets or Excel; ask if unknown, default Google Sheets).
- Guard against blanks and errors (IF(A2="",,...), IFERROR only around lookups, never to hide a wrong sum).
- Dates as real dates, money as numbers formatted as currency, percentages as numbers.
- Test the formulas mentally on the example rows and show the expected results; the example rows must produce those numbers.

## Output
- On the canvas (`canvas_show`, kind html, id `sheet-<name>`): each tab as a table with the example rows, the formulas shown under the
  headers, and the summary with its results; plus a CSV block per tab the user can import (File, Import in Google Sheets).
- In the chat: two lines on what the sheet answers and how to start (import the CSV, then paste the formulas into row 2).
- When a Google Sheets connector is connected, offer to create the sheet there; creating or writing a file in the user's drive needs the
  user's explicit yes first.

## Quality bar
- No formula references a cell that does not exist in the layout shown. Column letters match the tables.
- Sample data is clearly sample ("Example Co"), never the user's real customers unless they gave them.
- Small enough to keep up: if a column will not be filled in, cut it.

## Save to MIND
Save the design (tabs, columns, formulas) as a `mind_remember` document titled like "Job cost tracker - spreadsheet design", so the next
change starts from it.
