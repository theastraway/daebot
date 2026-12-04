---
name: codebase-explainer
description: Explain a codebase: map entry points, modules and data flow from the real files, draw the architecture on the canvas, add a glossary, and save the summary to MIND.
group: codebase-explainer
triggers: \b(?:explain (?:this |the |my )?(?:code ?base|repo(?:sitory)?|project|architecture|code)|how does (?:this|the) (?:code|repo|codebase|app|project) work|walk me through (?:the |this )?(?:code|repo|codebase)|onboard me|map (?:the |this )?(?:code|repo|codebase)|architecture (?:diagram|overview)|where is .{1,40} (?:defined|implemented|handled))\b
tools: code_map, glob, grep, read_file
needs: bash, read_file
priority: 31
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Codebase explainer

Explain a codebase from what is actually in it, not from what its folder names suggest. Read the files, follow a real request through the
code, and give the reader a map they can navigate with.

## Gather (MIND first, at most one question)
1. `mind_query` the repo: earlier summaries, architecture decisions, known problem areas. Start from what is known and check it is still true.
2. Ask one question only if the audience is unclear: "Is this for you to change it, or to understand it at a high level?" Default to an
   engineer who will change it.

## Method
1. **Shape**: `code_map` (or `glob` and `bash` with `git ls-files | head`, `wc -l`) for languages, size, top-level folders, tests, build
   files. Read `README`, `AGENTS.md` or `CONTRIBUTING.md`, and the package or build manifest (scripts, dependencies, entry points).
2. **Entry points**: find where execution starts: the CLI or `main`, server startup, route registration, the app root component, job
   schedulers, handlers. Quote file and line.
3. **Follow one request**: pick the most important flow (a page load, an API call, a job) and trace it through the files with `grep` and
   `read_file`: entry, validation, business logic, storage, response. This trace is the backbone of the explanation.
4. **Modules**: for each main folder or package, one line of what it owns, its key files, and what it depends on. Note the boundaries:
   what talks to the network, the database, the file system, third-party APIs.
5. **Data**: the main data types or tables and where they are defined; where state lives (database, cache, files, memory).
6. **How to work in it**: how to run it locally, run the tests, typecheck, and deploy, from the repo's real scripts. Explaining is read-only: running a deploy or changing the
   repo needs the user's explicit yes.
7. **Hot spots**: the largest and most changed files (`git log --format= --name-only | sort | uniq -c | sort -rn | head`), TODOs and
   FIXMEs, missing tests. Facts, not judgments.
8. **Glossary**: project-specific terms with one-line meanings and the file that defines each.

## Quality bar
- Every claim points to a file (and a line for specifics). If you did not read it, do not describe it.
- Names are exact: functions, files, env vars, commands as they appear in the code.
- Explain the why when the code or docs say it; otherwise say "reason not documented".
- Read-only: explaining never changes files.
- No secrets: env var names yes, values never.

## Output
In the chat: a five-line summary (what it is, how it runs, the main flow, where to start reading, the riskiest area). On the canvas
(`canvas_show`, kind html, id `codebase-<repo>`): an architecture diagram as inline SVG (boxes for modules, arrows for calls and data),
the traced request as a numbered sequence with file links, the module table, how-to-run commands and the glossary. For questions like
"where is X handled", answer directly with file and line, no canvas.

## Save to MIND
Save the summary, module table and glossary as a MIND document (`mind_remember`, type document, "<repo> codebase overview <date>"),
with the commit it describes, so the next session starts from it and knows when it may be stale.
