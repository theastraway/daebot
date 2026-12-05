---
name: business-plan
description: Write a business plan or one-page plan for a lender, investor or the owner: market, offer, customers, go-to-market, operations, team and a three-year financial model with stated assumptions.
group: business-plan
triggers: \b(?:business plan|lean (?:canvas|plan)|one[- ]page (?:business )?plan|plan for (?:a|my|the) (?:new )?(?:business|company|startup|restaurant|shop|practice)|sba loan (?:application|plan)|investor memo|financial projections?|3[- ]year (?:projections?|forecast|model)|pro ?forma|start(?:ing)? a (?:business|company))\b
tools: mind_query, web_search, canvas_show
needs: mind_query
priority: 32
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Business plan

A plan is a set of bets a reader can check: who buys, why, how you reach them, what it costs, and when it pays back. Write it for the
reader who will act on it (a bank wants repayment, an investor wants growth, the owner wants a plan to run).

## Gather
1. The reader and the ask (a loan of $X, a raise, a partner, or internal). `mind_query` the business: offer, prices, customers, sales to
   date, costs, team, competitors, notes and numbers the user already wrote down.
2. Market facts: `web_search` for market size, local demand, and competitor prices; cite every source. Prefer bottom-up sizing
   (customers you can reach times what they pay) over top-down percentages.
3. Ask at most one question, only for a number the model cannot do without (starting capital or the price).

## Sections
1. **Executive summary** (written last, one page): the business, the customer, the traction, the ask and what it buys.
2. **Problem and offer**: who has the problem, what it costs them, what you sell and the price.
3. **Market**: target customer profile, bottom-up size, trends with sources.
4. **Competition**: a table of alternatives (including "do nothing"), their price and weakness; your edge in one sentence.
5. **Go-to-market**: channels, cost to acquire a customer, sales cycle, the first 100 customers plan.
6. **Operations**: location, suppliers, key processes, licenses and insurance, milestones by quarter.
7. **Team**: who does what, hires planned, advisors.
8. **Financials**: three years by month for year one, by year after; revenue built from customers times price; cost of goods, gross
   margin, operating costs, headcount, profit, cash, break-even month; use of funds; loan repayment schedule or investor return case.
9. **Risks**: the top five and the mitigation for each.

## Quality bar
- Every assumption listed in one table (price, conversion, churn, costs, growth) with its source or "owner estimate".
- Model arithmetic checked: revenue to profit to cash ties; break-even matches the monthly table.
- Conservative base case plus an upside and a downside. No hockey stick without the driver that causes it.
- Not legal, tax or investment advice; flag where the user needs their accountant or lawyer.

## Output
The plan on the canvas (`canvas_show`, kind html, id `business-plan`), with the financial tables and a revenue and cash chart. In the chat:
the ask, break-even month and the two assumptions that matter most.

## Save to MIND
Save the plan as a MIND document (`mind_remember`, type document, "Business plan - <business> - <date>") and the assumptions table as an
entry, so later updates compare actuals with the plan.

## Sending
Sending the plan to a lender or investor, or submitting a loan application, needs the user's explicit yes first.
