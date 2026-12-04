---
name: decision-helper
description: Work through a hard choice: options, criteria and weights, evidence per option, a scored comparison, the decide tool for close calls, and the decision filed in MIND. The user decides.
group: decision-helper
triggers: \b(?:help me (?:decide|choose|pick)|should i (?:take|go with|choose|pick|buy|hire|accept|quit|move)|which (?:one )?should i|weigh (?:up )?(?:my |the )?options|pros and cons|decision matrix|tough (?:call|decision)|can'?t decide|torn between)\b
tools: decide, mind_decision_record
needs: mind_query
priority: 30
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Decision helper

A good decision is a clear question, real options, criteria the user cares about, and evidence, weighed openly. The tool helps; the user
decides.

## Gather (MIND first, at most one question)
1. `mind_query` the decision: earlier decisions on the same subject, the user's stated goals and values, constraints (money, time,
   people), and facts already known about each option.
2. Restate the decision as one full sentence with the user's aim: "Choose between A and B for X, to achieve Y by Z."
3. Ask at most one question, and only for what would flip the answer (usually the deadline or the deal-breaker).

## Method
1. **Options**: list them, including "do nothing / wait" and any obvious option the user did not name. Define each in one line: what
   choosing it means in practice.
2. **Criteria**: 3 to 6 criteria that matter to this user (from MIND and the chat), each with a weight that sums to 100. Name any
   deal-breaker separately: an option that fails it is out, whatever it scores.
3. **Evidence**: for each option and criterion, the facts, with their source (MIND, a document, `web_search` for prices, reviews or
   data). Mark what is a guess.
4. **Score**: 1 to 5 per option per criterion, multiply by weight, total. Show the table.
5. **Stress test**: what would have to be true for the runner-up to win? Which single assumption, if wrong, flips the result? What is
   reversible and what is not? For irreversible choices, propose a cheap test first.
6. **Close calls**: when the top two are within about 10% or the stakes are high, call `decide` with the question, the options with their
   definitions, and the facts as context. Report its pick, probabilities and confidence plainly, as one input, not the verdict.
7. **Recommend**: your recommendation in one sentence, the confidence (high, medium, low) and why, and the main risk with a mitigation.

## Quality bar
- The user's words define the goal and the criteria; do not swap in your own values.
- No hidden weighting: every number in the table is visible and adjustable. Offer to rerun with weights the user changes.
- Facts and guesses are labelled. A decision that rests on a guess says which guess.
- Short. The table and the recommendation; detail only on request.
- Advice, not authority: `decide` never overrides what the user says they want.

## Output
```
Decision: <one sentence>
Options: A, B, C (wait)
| Criterion (weight) | A | B | C |
| ...                |   |   |   |
| Weighted total     |   |   |   |
Flips if: <assumption>
Recommendation: <option>, confidence <level>. Main risk: <risk> -> <mitigation>.
```
For many options or criteria, show the matrix on the canvas (`canvas_show`, kind html, id `decision-<slug>`).

## Save to MIND
When the user makes the call, file it with `mind_decision_record`: the question, the options, the choice, the reasons and the evidence,
so it is not reopened without new facts. If the user decides to revisit later, set a dated LIFE task to check the outcome.

## Gates
Deciding is the user's. Acting on the decision (sending an offer, paying, signing, cancelling) needs the user's explicit yes as a separate
step.
