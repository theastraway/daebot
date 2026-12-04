---
name: pricing-analysis
description: Work out what to charge: costs and margins, customer value, competitor anchors, tiers and a scenario table, with every step of the math shown and the close calls put to decide.
group: pricing-analysis
triggers: \b(?:pric(?:e|ing) (?:analysis|strategy|model|page|tiers?|change|increase)|what (?:should|do) i charge|how much (?:should|to) (?:i |we )?charge|raise (?:my |our )?prices?|unit economics|(?:profit |gross |net |our |my )margins?|markup|break[- ]?even|cost[- ]plus|value[- ]based pricing)\b
tools: decide, mind_query
needs: mind_query
priority: 30
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Pricing analysis

Price is a decision with three inputs: what it costs, what it is worth to the buyer, and what the buyer can get elsewhere. Work out all
three, show the math, and recommend one number.

## Gather
1. `mind_query` the offer: what is sold, current price and history, costs (materials, labour hours, software, fees, overhead), volumes,
   win and loss reasons, customer feedback on price. Use the user's own figures over industry averages.
2. Attached sheets or invoices: read them (`read_document` for PDFs; `read_file` or `bash` for a CSV on the desktop).
3. Competitor prices: reuse a recent competitive analysis in MIND; otherwise `web_search` and `web_fetch` three to six public price pages,
   dated.
4. Ask at most one question, the one that moves the answer most (usually the true cost per unit, or the target margin).

## Method
1. **Cost floor**: unit cost = direct costs + a share of overhead (say the allocation rule). Break-even price at the current volume. Price
   at the target margin: price = cost / (1 - margin). Note gross versus net margin.
2. **Value ceiling**: what the outcome is worth to the buyer (hours saved times their rate, revenue gained, risk avoided). State each
   assumption; price usually lands at 10 to 30% of value delivered.
3. **Market anchors**: low, middle and high competitor prices for a comparable offer, with what each includes.
4. **Structure**: per unit, per hour, per project, subscription, or usage. Pick the one that tracks the value the buyer feels. Propose two
   or three tiers when buyers differ (what each tier adds, the anchor tier, the one most should pick).
5. **Scenarios**: a table for the current price and two to three candidates: price, expected volume (state the assumption on volume
   change), revenue, gross margin, contribution, break-even volume.
6. **Close call**: when two candidates are within reach of each other, use `decide` with the options and the facts, report its pick and
   confidence, and keep the reasoning visible. Record a real pricing decision with `mind_decision_record` when the user makes it.

## Quality bar
- All math shown in the reply or the table, checked twice; units and currency on every number.
- Assumptions listed separately and labelled; nothing presented as data that is a guess.
- Competitor prices carry a link and the date seen.
- A recommendation names one price (or one tier set) and the condition that would change it.
- No legal or tax advice; flag where a price change affects existing contracts.

## Output
- In the chat: the recommendation in one line, then floor, value and market in three lines, then the scenario table.
- For tiers or several products, a canvas page (`canvas_show`, kind html, id `pricing-<offer>`) with the scenario table, a simple
  margin chart drawn from the numbers, and a draft pricing table as a customer would see it.

## Save to MIND
Save the analysis and its assumptions as a MIND document (`mind_remember`, type document, "Pricing analysis - <offer> - <date>"). When the
user decides, record it (`mind_decision_record`) so later quotes use the new price.

## Gates
Changing live prices on a store or site, emailing customers about a price change, or changing a subscription needs the user's explicit yes
first. Drafting the announcement is fine.
