---
name: sop-writer
description: Turn how the user does something into a standard operating procedure: purpose, roles, numbered steps with checks, tools, exceptions and a one-page checklist someone new can follow.
group: sop-writer
triggers: \b(?:sops?|standard operating procedures?|(?:write|document|create) (?:a |the |our )?(?:process|procedure|playbook|runbook|how[- ]to guide|work instructions?|checklist for)|process (?:doc|documentation|map)|step[- ]by[- ]step (?:guide|instructions) for|so (?:anyone|someone else|my team|a new hire) can do (?:it|this))\b
tools: mind_query, canvas_show, mind_checklists_write
needs: mind_query
priority: 31
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# SOP writer

An SOP is good when someone who has never done the task gets it right the first time, and the person who wrote it stops getting
interrupted. Write the steps as they are really done, with the checks that catch the usual mistakes.

## Gather
1. `mind_query` for how the task is done today: notes, past emails, chat threads, an older SOP, recordings or transcripts the user saved.
   The user's own words beat a generic process.
2. If the user describes it in chat, take it as given; if a step is vague ("then you set it up"), ask once for the specifics of that one
   step, otherwise mark it [to confirm].
3. Know the trigger (what starts the process), the result (what done looks like) and who does it.

## Structure
1. **Title, owner, version, last reviewed date.**
2. **Purpose**: one sentence on why the process exists and what goes wrong without it.
3. **Scope**: when it applies and when it does not.
4. **Roles**: who does each part (role names, not people, plus the current person in brackets).
5. **Before you start**: access, tools, templates and information needed.
6. **Steps**: numbered, one action each, starting with a verb ("Open", "Check", "Send"). Exact field names, buttons and file paths.
   Decision points as "If X, go to step 9; otherwise continue". Time each step should take when it matters.
7. **Checks**: after the steps that commonly go wrong, a "Check:" line saying what correct looks like.
8. **Exceptions and escalation**: the known edge cases and who to ask.
9. **Done when**: the observable end state.
10. **One-page checklist**: the steps compressed to checkboxes for daily use.

## Quality bar
- A new person could follow it without having to ask anyone: no "as usual", no undefined acronyms, no skipped clicks.
- Every system name, field and link comes from MIND or the user; unknowns are [to confirm], never invented.
- Steps that send, pay or delete say who approves them.

## Sharing
Publishing the SOP to the team or a shared drive needs the user's explicit yes first.
- Short: if a step needs a paragraph, split it.

## Output
The SOP on the canvas (`canvas_show`, kind html, id `sop-<process>`), printable; the checklist at the end. In the chat: one line on what
the SOP covers and the [to confirm] items.

## Save to MIND
Save it as a MIND document (`mind_remember`, type document, "SOP - <process>") so the team and future Daebot sessions follow the same
steps. Offer to make the checklist a reusable MIND checklist (`mind_checklists_write`), created on the user's yes.
