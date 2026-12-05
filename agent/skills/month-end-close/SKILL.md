---
name: month-end-close
description: Run a small-business month-end bookkeeping review: reconcile accounts, categorize stragglers, catch duplicates and missing receipts, and write a one-page close summary. Posts nothing without a yes.
group: month-end-close
triggers: \b(?:month[- ]end|close (?:the|my|our) (?:books|month)|closing the books|bookkeeping|reconcil(?:e|iation|ing)|bank rec|uncategori[sz]ed (?:transactions|expenses)|(?:p&l|profit and loss|income statement|balance sheet) (?:review|for)|(?:quickbooks|xero|wave|freshbooks) (?:review|cleanup|clean up)|books (?:review|cleanup|clean up)|accrual|journal entr(?:y|ies))\b
tools: mind_query, read_document, canvas_show
needs: mind_query
priority: 30
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Month-end close

The close is boring on purpose: every account ties to a statement, every transaction has a category and a receipt, and the owner gets a
short summary of what happened and what needs a decision. Do the checking; leave the posting to the user or their bookkeeper.

## Gather
1. The month and the books: an export from QuickBooks, Xero, Wave or a spreadsheet (`read_document`), bank and card statements (PDF or
   CSV), or a connected accounting connector's read tools (connector tools named server__tool).
2. `mind_query` the chart of accounts, last month's close summary, recurring vendors and their usual category, known accruals, and the
   accountant's notes. Reuse last month's categories so the P&L is comparable.
3. Ask at most one question, only for something that changes the books (for example "Was the $4,200 to J. Rivera a contractor or a loan?").

## Checklist (report each as done, found issues, or could not check)
1. **Bank and card reconciliation**: ending balance per books vs per statement for each account; list the difference and the
   transactions that explain it (uncleared checks, deposits in transit, missing or doubled entries).
2. **Uncategorized and suspense**: every transaction in "Uncategorized", "Ask my accountant" or suspense, with a proposed category and
   why (vendor history, memo).
3. **Duplicates**: same amount, same vendor, within 5 days; the same invoice entered twice; a transfer booked as income and expense.
4. **Receipts**: expenses over the user's threshold (default $75) with no receipt attached.
5. **Receivables and payables**: invoices over 30 days, bills due next month, customer payments not applied to an invoice.
6. **Owner and payroll**: owner draws vs owner expenses, payroll liabilities that should have been paid, sales tax collected vs filed.
7. **Accruals and recurring**: rent, subscriptions, loan interest and depreciation that happen every month: present this month or not.
8. **Flux check**: each P&L line vs last month and the 3-month average; explain every change over 20% and $500.

## Close summary (one page)
Revenue, gross margin, expenses, net income, cash at month end, vs last month; the three things that moved the numbers; open items with
owner and amount; decisions for the user. Then the proposed adjustments as a table: date, account, debit, credit, amount, reason.

## Quality bar
- Every figure ties to a statement or the export; debits equal credits in every proposed entry.
- Categories follow the user's chart of accounts and tax treatment they already use; never reclassify for tax reasons on your own. Tax
  and payroll questions go to their accountant with the facts laid out.
- Say what you could not check (a missing statement) instead of passing it.

## Output
The checklist and the summary on the canvas (`canvas_show`, kind html, id `close-<yyyy-mm>`); in the chat, net income, cash and the
number of open items in two lines.

## Save to MIND
Save the close summary as a MIND document (`mind_remember`, type document, "Month-end close - <Month yyyy>") with open items, so next
month's close starts from them; open items can become tasks (`mind_tasks_write` create) with a yes.

## Posting and money
Posting or editing journal entries, recategorizing in the accounting app, marking items reconciled, paying bills or moving money needs the
user's explicit yes first, entry by entry or as one approved batch.
