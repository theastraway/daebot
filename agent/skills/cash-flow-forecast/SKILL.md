---
name: cash-flow-forecast
description: Build a 13-week (or 12-month) cash flow forecast from the user's balances, receivables, bills and payroll; show the low point, the runway and what moves it.
group: cash-flow-forecast
triggers: \b(?:cash ?flow (?:forecast|projection|plan|model)?|13[- ]week|cash forecast|runway|burn rate|will (?:i|we) (?:run out|make payroll|have enough cash)|cash crunch|how long (?:will|does) (?:our|my|the) (?:cash|money) last|working capital)\b
tools: mind_query, read_document, canvas_show
needs: mind_query
priority: 30
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Cash flow forecast

Profit is an opinion, cash is a fact. The owner needs to know the lowest point in the next three months, when it happens, and the two
or three levers that change it. Build that from real dates, not averages.

## Gather
1. Starting cash: today's balance per account (the user's figure, a statement, or a connected bank or accounting connector).
2. `mind_query` for receivables (who owes what, when they usually pay), recurring bills, payroll dates and amounts, loan payments,
   tax dates, subscriptions, and known one-offs (equipment, a deposit coming in). Last month's close summary if MIND has one.
3. Read attached AR aging, AP aging, payroll register or bank CSV (`read_document`).
4. Ask one question at most: the payroll amount and schedule if it is nowhere in MIND.

## Build (weekly for 13 weeks, monthly for 12 months)
- **Cash in**: each open invoice in the week it is likely paid (due date plus that client's usual lateness), then new sales from the
  user's pipeline or run rate, marked as estimate.
- **Cash out**: payroll on its real dates, rent, loan payments, card payoffs, vendors by due date, taxes on their deadlines, owner draws.
- Net per week, running balance, and the minimum cash the user wants to keep (default two weeks of payroll plus rent).
- Three cases: expected; slow (big clients pay 30 days late, sales 20% lower); fast (on-time pay).

## What to say
- The low point: week, amount, and whether it breaks the minimum.
- Runway: weeks until cash hits zero at the current burn, in the expected and the slow case.
- Levers with their effect in dollars: collect invoice X early, move a vendor payment, pause a hire, draw on a credit line, a deposit
  on new work. Rank by size and ease.

## Quality bar
- Every line has a source (invoice, bill, MIND note, user figure) or is labeled estimate. Recompute the running balance.
- No made-up revenue. If the pipeline is empty, the forecast shows only what is contracted, and says so.
- This is a planning tool, not financial or lending advice; borrowing decisions are the user's with their accountant or banker.

## Output
On the canvas (`canvas_show`, kind html, id `cash-forecast`): a weekly table, a line chart of the running balance with the minimum line,
the three cases, and the levers. In the chat: the low point and runway in one or two lines.

## Save to MIND
Save the forecast summary as a MIND entry (`mind_remember`, "Cash forecast - <date>") with the low point, runway and assumptions, so next
week's update shows what changed. Offer a weekly routine to refresh it.

## Money
Collecting, paying, moving money between accounts or drawing on credit needs the user's explicit yes first, every time.
