---
name: survey-builder
description: Design a survey or feedback form that gets honest answers (goal, unbiased questions, scales, logic, length) and analyze the responses into themes, numbers and decisions.
group: survey-builder
triggers: \b(?:(?:build|create|design|make|write|draft|run) (?:a |an |the |our )?(?:\w+ ){0,2}?(?:survey|questionnaire)s?|survey (?:questions|results|responses|for (?:our|my|the) (?:customers|clients|team|staff|members|users|guests))|questionnaires?|feedback form|(?:nps|csat|ces) (?:survey|score|results)|net promoter|customer feedback (?:survey|form|results)|employee (?:survey|engagement survey|pulse)|poll (?:my|our) (?:customers|team|users|members)|survey (?:results|responses)|analy[sz]e (?:the |these )?(?:survey|feedback) (?:results|responses))\b
tools: mind_query, read_document, canvas_show
needs: mind_query
priority: 32
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Survey builder

A survey is worth sending only if its answers will change a decision. Design it around that decision, keep it short enough to finish,
and word every question so it does not lead.

## Design
1. The decision the results will inform and who answers (customers, staff, members, event guests). `mind_query` earlier surveys and
   results so questions stay comparable over time.
2. Length: 5 to 10 questions, under 4 minutes. Every question maps to the decision; cut the rest.
3. Question rules: one idea per question; neutral wording ("How satisfied are you with..." not "How much did you love..."); balanced
   scales (five points, labeled ends, a neutral middle); "Not applicable" where it applies; behavior questions ("In the last month, how
   often...") over predictions; one or two open questions, near the end.
4. Standard measures when they fit: NPS (0 to 10 "how likely to recommend" plus "why"), CSAT (1 to 5), CES (effort). Use the standard
   wording so it compares with benchmarks.
5. Logic: skip questions that do not apply; follow-up only on low scores.
6. Intro: why, how long, anonymous or not (be truthful), what happens with the answers. Thank-you screen with the next step.
7. Employee surveys: anonymous with a minimum group size of five for any breakdown.

## Output for design
The survey on the canvas (`canvas_show`, kind html, id `survey-<name>`): each question with type, options and logic, ready to build in
Google Forms, Typeform or MIND Forms. In the chat: question count, minutes, and the decision it serves.

## Analyze responses
1. Read the export (`read_document` for CSV or XLSX). Count responses and response rate; note who is missing.
2. Scores: averages and distributions, NPS as promoters minus detractors, by segment when the groups have at least ten answers.
3. Open answers: code each into themes, count them, quote two or three representative lines per theme (anonymized).
4. Results: the three findings that matter, with numbers; what changed since last time; the decision they point to and one action each.
Results go on the canvas (`canvas_show`, id `survey-results-<name>`) with simple bar charts.

## Quality bar
- No leading or double-barreled questions; scales balanced; percentages computed on the right base and add up.
- Small groups never broken out in a way that identifies a person.
- Themes come from the answers, not from what the user hoped to hear.

## Save to MIND
Save the survey and the results summary as MIND documents (`mind_remember`, "Survey - <name> - <date>", "Survey results - <name> -
<date>") so the next round compares.

## Sending
Sending the survey to a list, posting it, or emailing reminders needs the user's explicit yes first.
