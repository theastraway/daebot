---
name: budget-review
description: Review spending or a budget from an attached statement, CSV or numbers: categorize, totals, trends, recurring subscriptions and concrete savings moves, with the math shown.
group: budget-review
triggers: \b(?:budget(?:ing)?|my spending|where (?:does|did) my money go|spending (?:review|report|breakdown)|bank statements?|credit card statements?|categori[sz]e (?:my )?(?:transactions|expenses|spending)|subscriptions? (?:audit|review|i pay)|cut (?:my )?(?:costs|expenses|spending)|save (?:more )?money|monthly expenses|cash ?flow)\b
tools: read_document, read_file, bash
needs: mind_query
priority: 32
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Budget review

Money questions need exact numbers. Read every transaction, put each in one category, add them up, and show the arithmetic so the user
can trust every figure.

## Gather (MIND first, at most one question)
1. `mind_query` for the user's budget targets, income, known fixed costs, past reviews and categories they already use. Reuse their
   categories when they have them.
2. The data: an attached PDF statement (`read_document`, every page), a CSV or spreadsheet file on the desktop (`read_file`, or `bash` with
   a short script for large files), or numbers pasted in the chat. If nothing is attached, ask for it once, naming the easiest export
   ("download last month's statement as CSV or PDF").
3. One question at most, and only when needed: the period, or whether the account is personal or business.

## Method
1. **Parse**: list every transaction with date, merchant, amount and sign. Check the count and the total against the statement's own
   totals or opening and closing balance. If they do not match, say by how much and find the gap before going on.
2. **Clean**: drop transfers between the user's own accounts and card payments (they are not spending), and pair refunds with their
   purchases.
3. **Categorize**: housing, utilities, groceries, dining, transport, health, insurance, subscriptions, shopping, travel, fees and interest,
   income, other. Every transaction gets exactly one category; list the ones you were unsure of.
4. **Totals**: per category, its share of spending, and versus the budget target when MIND has one. Use `bash` (python or awk) for anything
   beyond a few dozen rows so the sums are computed, not estimated.
5. **Trends**: with two or more periods, the change per category in amount and percent; call out anything up more than 20%.
6. **Recurring**: every subscription and repeating charge with its amount, frequency and yearly cost; flag duplicates, price increases
   and ones not used (ask, do not assume).
7. **Fees**: bank fees, interest, foreign transaction and late fees, with the total. These are usually the easiest money to save.
8. **Moves**: 3 to 5 concrete savings moves, each with the yearly amount it saves and the one action it takes ("cancel X, saves $180 a
   year").

## Quality bar
- Totals reconcile to the statement to the cent, or the difference is shown and explained.
- Every figure in the summary can be traced to rows; show the formula for any derived number (yearly cost = monthly x 12).
- No guesses about what a merchant is; unknown merchants are listed for the user to label.
- This is a spending review, not investment, tax or legal advice. For those questions, say so and suggest a qualified professional.
- Account numbers are never repeated in full; use the last four digits at most.

## Output
In the chat: total in and out, net, the top three categories, the biggest change, and the savings moves with amounts. On the canvas
(`canvas_show`, kind html, id `budget-<period>`): a category table, a bar chart drawn as inline SVG, the recurring charges table and the
uncategorized list.

## Save to MIND
Save the period summary (totals per category, savings moves, decisions the user made) as a MIND entry (`mind_remember`, "Budget review
<period>"), never the raw statement or account numbers. Next time, compare against it.

## Gates
Cancelling a subscription, moving money, paying a bill or contacting a bank needs the user's explicit yes first, and payment or login
details are always typed by the user.
