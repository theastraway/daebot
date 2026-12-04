---
name: resume-writer
description: Write or tailor a resume, cover letter or LinkedIn profile to a specific job: achievements with numbers, keywords from the posting, clean one or two page layout. Never applies without a yes.
group: resume-writer
triggers: \b(?:(?:my|a|the|your|this|her|his|new) (?:\w+ )?resume|resume (?:for|writer|review|tips|template|bullets?|summary)|résumés?|cv|cover letters?|curriculum vitae|linkedin (?:profile|headline|about|summary)|tailor (?:my|the) (?:resume|cv|application)|apply(?:ing)? (?:for|to) (?:this|a|the) (?:job|role|position)|job application)\b
tools: mind_query, read_document, web_fetch, canvas_show
needs: mind_query
priority: 32
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Resume writer

A recruiter spends seconds on a resume. It has to show, in the top third, that this person has done this job's work and got results.
Tailor it to one posting, with achievements the user can defend in an interview.

## Gather
1. The current resume (`read_document`) or `mind_query` the user's work history, projects, results, education, certifications, skills
   and past resumes.
2. The job posting: read it in full (`web_fetch` for a link). Extract the must-have skills, the outcomes the role is hired for, the
   seniority, and the exact words used for key skills.
3. Ask at most one question, for a missing number on their biggest achievement ("roughly how many clients, how much revenue?").

## Resume
- **Header**: name, city, phone, email, LinkedIn, portfolio. No photo, age or marital status (US and similar markets).
- **Summary** (2 to 3 lines): the role they are, years, the two strengths the posting wants, one headline result.
- **Experience**: reverse order; for each role 3 to 6 bullets: action verb, what they did, the result with a number ("Cut month-end close
  from 10 to 4 days by..."). The most relevant bullets first.
- **Skills**: the posting's words where the user really has the skill; tools grouped.
- **Education and certifications**: short.
- One page under ten years of experience, two pages at most. Plain layout that applicant tracking systems read: no tables or columns for
  core content, standard headings.

## Cover letter (under 300 words)
Why this company (a specific detail from their site or news), the two achievements that match the role's biggest needs, a line on how
they work, a confident close. Addressed to a person when the name is known.

## LinkedIn
A headline (role plus specialty plus proof, under 220 characters), an About section in first person, the featured items to add.

## Quality bar
- Nothing invented: every title, date, employer and number is the user's. Estimates are labeled for the user to confirm.
- Keywords match the posting only where the user has the skill; no keyword stuffing.
- Consistent tense, dates and formatting; no typos; no "responsible for".

## Output
The resume and letter on the canvas (`canvas_show`, kind html, id `resume-<company>`), printable to PDF. In the chat: the three changes
that matter most for this posting and anything to confirm.

## Save to MIND
Save the tailored version as a MIND document (`mind_remember`, type document, "Resume - <company> - <role>") and the application
(company, role, date, link) as an entry, so follow-ups and interview prep start from it.

## Applying
Submitting an application, sending the resume to anyone, or messaging a recruiter needs the user's explicit yes first.
