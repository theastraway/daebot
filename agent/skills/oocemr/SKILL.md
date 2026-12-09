---
name: oocemr
description: OOC/EMR decision protocol. Outcomes, Options, Consequences, then Evaluate, Mitigate, Resolve (after Tony Robbins), written up as a decision filed in MIND with a LIFE follow-up.
group: oocemr
triggers: \b(?:ooc ?/? ?emr|oocemr|tony robbins decision|outcomes,? options,? consequences|evaluate,? mitigate,? resolve|run (?:the )?decision protocol)\b
tools: mind_query, mind_context, mind_decision_record, mind_life_write, decide
needs: mind_query
priority: 30
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill oocemr (Dec 2026); the OOC/EMR framework is Tony Robbins's
---
# OOC/EMR decision protocol

A structured way to make a decision where reasonable people could disagree and the wrong call hurts: pricing, product scope,
architecture, hiring, partners, vendors, fundraising, positioning, major rewrites. It forces the trade-offs into the open before the
decision, not after, and leaves an audit trail.

Boundary: `decision-helper` is the everyday choice ("which laptop", "should I take this job") with weighted criteria. Use OOC/EMR when
the user names it, or for a business decision tied to their Chief Aim where the wrong call costs more than a day or carries money or
reputation. Skip it for trivial, reversible choices.

## O: Outcomes

What do we really want? Rank by importance.

- **The top outcome is the user's current Chief Aim** (see `the-laws`). If unclear, `mind_context` priorities or `mind_query` "Chief
  Aim"; if still unclear, ask.
- The others ladder to it or are hard constraints (margin, brand, ethics, compliance).
- Aim for 4 to 7. Fewer is under-specified; more cannot be ranked.

## O: Options

Generate every viable option, and always include: the status quo, the obvious option, its opposite, a hybrid, and a low-cost,
high-upside wild card. At least four; five or six is better. Two options is a false binary.

## C: Consequences

For each option, concrete upsides and downsides. Cite evidence: costs, customer feedback, prior outcomes from `mind_query`. Name the
second-order effects (what does this make harder later?). Do not soften the downsides of the favourite.

## E: Evaluate

Score each option 0 to 3 against each outcome (3 strong fit, 0 poor fit) and total them. Highest total wins, with judgment: a near tie
may mean a hybrid; a surprising score may mean an outcome was mis-weighted, so revisit before resolving. When the call is close, the
`decide` tool can give a calibrated second opinion; it advises, the user decides.

## M: Mitigate

For the winner, pair every known downside with a specific countermeasure. If one cannot be mitigated, say so: the decision accepts it in
exchange for the upside.

## R: Resolve

The decision in one sentence, a sequenced action plan with dates, a named owner per action, and any open questions the user still owes.

## The document

```markdown
# Decision - <topic>
Framework: OOC/EMR · Opened: YYYY-MM-DD · Owner: <name> · Status: open
Ladders to Chief Aim: <current Chief Aim>

## Context            one paragraph on what triggered it
## Outcomes           numbered, ranked; 1 is the Chief Aim
## Options            A to F, a short paragraph each
## Consequences       upsides and downsides per option
## Evaluate           table: rows outcomes, columns options, totals; the winner
## Mitigate           winner's downsides -> countermeasures
## Resolve            decision sentence; action plan with dates and owners
## Open questions     what the user still has to decide
```

## Filing it

1. With the user's go, file the document with `mind_decision_record` (it is stored privately as "Decision - <subject> - <date>").
2. Create the first resolve action in LIFE with `mind_life_write`, with its due date and a pointer to the decision.
3. Report both so the user can audit them.

## Failure patterns

- Going straight to "I think we should X" without the outcomes and options.
- Two options where there should be five.
- Consequences that list only upsides for the favourite.
- Scoring that ignores the Chief Aim outcome.
- Mitigations that wave at the downside instead of naming a countermeasure.
- A resolve with no dates and no owner: that is a wish, not a decision.
- Not filing it, so the reasoning is lost when conditions change.
