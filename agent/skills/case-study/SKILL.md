---
name: case-study
description: Write a customer case study from a real project: the client's situation, what was done, measurable results and a quote, as a one-page story plus short versions for social and sales.
group: case-study
triggers: \b(?:case stud(?:y|ies)|customer (?:story|success story|spotlight|testimonial)|client (?:story|success story|win write[- ]?up)|success stor(?:y|ies)|before and after story|testimonial page)\b
tools: mind_query, canvas_show
needs: mind_query
priority: 33
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Case study

A case study sells when a prospect sees themselves in the "before" and believes the "after". That takes a specific client, real numbers
and the client's own words, told in one page.

## Gather
1. `mind_query` the project: the client, their situation and goal when they came, what was delivered and when, the results (with dates and
   numbers), emails or notes where the client said something good, the invoice total if it shows scale.
2. Permission: check MIND for whether the client agreed to be named. Without it, write it anonymized ("a 40-person dental practice in
   Ohio") and say so.
3. Ask once at most: for the one missing result number, or a quote if MIND has none.

## Shape (one page)
- **Headline**: the result with the number ("How Lakeview Dental cut no-shows 38% in 90 days").
- **At a glance**: client, industry, size, service, time frame, three result numbers.
- **The challenge**: their situation in their terms; what it was costing them; what they had tried.
- **The approach**: what was done, in three to five steps, with the one decision that made the difference.
- **The results**: numbers with the before and after and the time frame; one qualitative result.
- **In their words**: a quote, attributed by name and title (approved), or [quote to approve].
- **Call to action**: who this is for and how to get the same result.

## Short versions
A 3-sentence version for proposals and the website card; a LinkedIn post (under 1,300 characters); a one-line stat for ads.

## Quality bar
- Every number traces to MIND or the user, with its time frame; no rounding up, no invented quotes.
- Named clients only with permission on record; otherwise anonymized throughout, including details that would identify them.
- The client is the hero, not the vendor.

## Output
The case study on the canvas (`canvas_show`, kind html, id `case-<client>`), styled as a printable one-pager with the short versions
below. In the chat: the headline and what needs the client's approval.

## Save to MIND
Save it as a MIND document (`mind_remember`, type document, "Case study - <client>") and note the permission status on the client's CRM
record (`mind_crm_write`, log_activity), so sales can reuse it safely.

## Publishing
Publishing it, posting the social version, or sending the draft to the client for approval needs the user's explicit yes first.
