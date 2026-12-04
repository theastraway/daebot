---
name: document-review
description: Review and redline a document (draft, policy, essay, proposal, email, spec): tracked-change style edits on the canvas, comments ranked by severity, and a clean revised version.
group: document-review
triggers: \b(?:redline|red[- ]line|proof ?read|copy ?edit|line ?edit|tracked changes|mark ?up (?:this|the|my)|review (?:this|the|my) (?:doc|document|draft|essay|letter|policy|proposal|copy|writing|text|email|post|article|resume|cv)|edit (?:this|my) (?:draft|doc|document|essay|letter)|tighten (?:this|it) up|feedback on (?:this|my) (?:draft|doc|writing))\b
tools: read_document, canvas_show
needs: mind_query, canvas_show
priority: 29
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Document review

The user wants the document better, and wants to see exactly what changed and why. Show the edits as tracked changes, rank the comments,
and hand back a clean version. Keep the author's voice.

## Gather (one message, not an interview)
1. Read the whole document before commenting: `read_document` for a PDF, `read_file` for a file on the desktop, the pasted text as given,
   `view_photo` for a scan or screenshot.
2. Know the reader and the goal: who reads it and what should they do after. `mind_query` the context (the client, the project, the
   user's style and past documents). Ask at most one question, and only if the goal is unclear; otherwise state it in the summary.
3. Know the depth asked for: a proofread (spelling, grammar, consistency), a line edit (clarity, flow, length), or a structural edit
   (argument, order, what is missing). Default to a line edit plus structural comments.

## Method
1. First pass, whole document: does it achieve its goal for its reader? Is the main point in the first paragraph? What is missing,
   repeated or in the wrong order? These become the top comments.
2. Second pass, paragraph by paragraph: cut filler, fix unclear sentences, make claims specific, replace jargon, fix grammar and spelling.
3. Check facts that can be checked: names, dates, numbers, arithmetic, internal consistency (the same figure stated two ways), links.
   Flag anything you cannot verify rather than changing it.
4. Rank every comment:
   - **Must fix**: errors of fact, numbers that do not add up, statements that could mislead or create liability, broken logic.
   - **Should fix**: clarity, structure, length, a weak opening or ending.
   - **Consider**: style and word choice.
5. Produce the clean version with all Must and Should edits applied.

## Quality bar
- Keep the author's voice and meaning. Do not rewrite a sentence that is already clear just to sound different.
- Every structural comment says what to do, not just what is wrong.
- Never change a number, name, quote or legal term silently; flag it as a comment instead.
- Do not add claims, facts or promises that were not in the original.
- For contracts and legal terms, the contract-review skill applies on top of this one.

## Output
- On the canvas (`canvas_show`, kind html, stable id like `review-<doc>`): the redline, with deletions as struck-through red text in del
  elements and insertions as underlined green text in ins elements, comments as numbered margin notes (or inline callouts on a phone),
  colour-coded by severity. Then a tab or section with the clean version, ready to copy.
- In the chat: a three-line summary (the verdict, the top two Must fix items, the count of edits by severity).
- On the desktop, when asked, `write_file` the clean version next to the original with a suffix (for example `-revised`); never overwrite
  the original.

## Save to MIND
When the document matters (a client deliverable, a policy, a proposal), save the clean version as a MIND document (`mind_remember`, type
document) and note recurring issues in the user's writing as an entry, so the next review can check for them first.

## Gates
Sending the revised document, replacing the original file or sharing it needs the user's explicit yes first.
