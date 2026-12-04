---
name: performance-review
description: Write a fair performance review, self-review or feedback note from real evidence: results against goals, strengths, growth areas with examples, a rating rationale and next-period goals.
group: performance-review
triggers: \b(?:performance (?:review|evaluation|appraisal|improvement plan)s?|self[- ](?:review|assessment|evaluation)|annual review|mid[- ]year review|review (?:for|of) (?:my|our) (?:employee|report|team member|assistant|engineer|rep)|peer (?:review|feedback) for|360 feedback|write (?:some )?feedback for)\b
tools: mind_query, canvas_show
needs: mind_query
priority: 32
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Performance review

A review should hold no surprises and be useful: what the person achieved, the evidence, what to keep doing, what to change, and what
next period looks like. Built from facts gathered over the period, not from the last two weeks.

## Gather
1. Who is reviewed, by whom, the period, the company's format and rating scale. `mind_query` the person's goals for the period, wins,
   shipped work, metrics, customer or peer praise, issues noted at the time, one-on-one notes, and last review.
2. For a self-review: the user's own work in MIND (projects, results, feedback received) over the period.
3. Ask once at most: the rating scale or the goals, if neither is in MIND.

## Write
1. **Summary**: two or three sentences: overall performance against expectations and the headline contribution.
2. **Results against goals**: each goal, met or not, the evidence (numbers, dates, named projects).
3. **Strengths**: two or three, each with a specific example and its effect on the team or business.
4. **Growth areas**: one or two, each with a specific example, the impact, and what better looks like; framed as behavior, never as
   personality.
5. **Rating and rationale**: on the company's scale, tied to the evidence above.
6. **Next period**: three goals that are specific and measurable, plus the support the manager will give.
For a performance improvement plan: the gap with examples, the expected standard, measurable targets, support offered, check-in dates,
and the time frame, reviewed with HR.

## Quality bar
- Every statement has an example or number from MIND or the user; no vague praise ("great attitude") or vague criticism.
- Fair and consistent: the same standard as the role's level; no comments on age, health, family, or other protected traits; leave out
  anything about medical leave or accommodations.
- Balanced: growth areas sized to their real impact.
- Employment decisions (pay, promotion, termination) are the user's with HR; the review supports them with facts.

## Output
The review on the canvas (`canvas_show`, kind html, id `review-<name>-<period>`), in the company's format if MIND has it. In the chat: the
rating and the one point to discuss live.

## Save to MIND
Save it as a private MIND document (`mind_remember`, type document, "Performance review - <name> - <period>") with the next-period goals,
so the next review and one-on-ones start from them.

## Sharing
Sending the review to the employee, filing it in an HR system or sharing it with anyone needs the user's explicit yes first.
