---
name: hiring
description: Hire well and fairly: a job post, an interview plan with a structured scorecard, a take-home task, and candidate summaries. Drafts only; candidate emails go one per person after a yes.
group: hiring
triggers: \b(?:hir(?:e|ing) (?:a|an|for|someone)|job (?:post|posting|description|ad|listing)|jd|interview (?:plan|questions|loop|guide|scorecard)|scorecard|take[- ]home|screen(?:ing)? (?:candidates|resumes|cvs)|candidates? for (?:the |a |an |our |my )|(?:screen|review|rank|compare|shortlist) (?:these |the |my )?candidates|recruit(?:ing|ment)?|offer letter)\b
tools: mind_query
needs: mind_query
priority: 30
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Hiring

Good hiring decides what "great at this job" means before meeting anyone, then checks every candidate against the same bar. Write the
pieces that make that happen.

## Gather
1. `mind_query` the role and the business: why the role exists, what the person will own in their first 90 days, team, pay range,
   location and schedule, past job posts and hires, and what went wrong with past hires.
2. Read anything attached (a draft description, resumes, notes; `read_document` for PDFs).
3. Ask at most one question, the one the post cannot go without, usually the pay range or the must-have skill.

## Method
1. **Outcomes first**: three to five outcomes the hire must deliver in the first 6 to 12 months, each measurable. Everything else follows.
2. **Job post**: title people search for; two-sentence pitch of the company and why the role matters; the outcomes; what they will do
   day to day; must-haves (no more than five, each tied to an outcome) and nice-to-haves; pay range, location, schedule, benefits; how to
   apply and what the process looks like. Inclusive plain language; no "rockstar" or "ninja"; no requirement that is not needed.
3. **Interview plan**: three to four stages (screen, skills, work sample, values or team fit), each with who runs it, how long, and which
   competencies it tests. Every competency is tested at least once, none more than twice.
4. **Scorecard**: each competency with a 1 to 4 scale and what a 1 and a 4 look like in behaviour. Interviewers score alone before they
   talk.
5. **Questions**: per stage, behavioural ("tell me about a time...") and situational questions tied to the competencies, with what a
   strong answer contains.
6. **Take-home** (when it fits): a task under three hours that mirrors real work, with the brief, the inputs, what is judged, and a
   statement that the work stays the candidate's.
7. **Candidate summaries**: for resumes or interview notes the user shares, score each against the scorecard with evidence quoted from
   the material, list open questions, and recommend advance, hold or decline. Never rank on anything outside the scorecard.

## Quality bar
- Fair: no questions or criteria about age, race, religion, national origin, gender, sexual orientation, marital or family status,
  pregnancy, disability, health or genetic information, or anything else protected where the user hires. Flag any in the user's drafts.
- Pay range stated when the law requires it where the role is based; flag it if missing.
- Every must-have maps to an outcome; every interview question maps to a competency.
- Candidate assessments quote evidence; no guessing personality from a photo, a name or a school.

## Output
- In the chat: the outcomes, then the job post. Interview plan, scorecard and questions follow, or go on the canvas as one printable kit
  (`canvas_show`, kind html, id `hiring-<role>`) when the user wants the full set.
- Candidate summaries as a table: name, score per competency, evidence, recommendation.

## Save to MIND
- Save the hiring kit as a MIND document (`mind_remember`, type document, "Hiring kit - <role>").
- Candidates can go in the CRM (`mind_crm_write`, create) with their stage when the user wants them tracked; candidate notes are personal
  data, kept to what the process needs.

## Sending and posting
Drafts only. Publishing the job post, messaging candidates, scheduling interviews or sending an offer or a rejection needs the user's
explicit yes first. Candidate emails go out one per person, by name, never as one group message or BCC.
