---
name: web-app
description: Build a small working web app, tool or calculator: a single self-contained file on the canvas, or a small project on the desktop that is run and tested before it is called done.
group: web-app
triggers: \b(?:(?:build|make|code|create) (?:me )?(?:a |an )(?:small |simple |little |quick )?(?:[a-z]+ )?(?:web ?app|app|calculator|tracker|converter|generator|widget|game|timer|quiz|crud app)|web ?app|single[- ]page app|prototype (?:an? )?app|internal tool)\b
tools: canvas_show, bash, write_file
needs: canvas_show, bash
priority: 30
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Web app

The user wants a thing that works, not a description of one. Build the smallest app that does the job well, run it, and show it.

## Decide where it lives
- **Canvas** (default, any surface): one self-contained HTML file with inline CSS and JavaScript, state in memory or localStorage.
  The canvas cannot call APIs, load scripts or fetch anything, so this suits calculators, trackers, converters, planners, quizzes,
  games, form builders and mockups of bigger apps.
- **Desktop project** (when `bash` is offered and the app needs a server, a database, an API key, files on disk or a framework the user
  named): a folder with a small, standard stack. Prefer no build step (plain HTML plus a tiny Node or Python server) unless the user
  asked for a framework. Changes to an existing repo follow the build-protocol skill: branch, test, review, and no merge without a yes.

## Gather (one message, not an interview)
1. `mind_query` for context: the user's business rules, numbers, names and any earlier version of this tool.
2. Write the job in one sentence and the three to five things the user must be able to do. Ask at most one question, only if a rule that
   changes the result is unknown (a tax rate, a pricing formula). Otherwise state the assumption in the app's footer and in the reply.

## Method
1. Sketch the screens and the data shape in a few lines before coding.
2. Build the core flow first, end to end, then the edges: empty states, invalid input, very long text, zero and negative numbers.
3. Keep logic in small pure functions (the calculation, the validation) separate from rendering, so it can be tested.
4. Make it usable: labels on every input, keyboard-friendly, visible focus, errors next to the field, works at 360 px and on a laptop,
   light and dark.
5. **Test it**:
   - Canvas app: include a hidden self-check (a few assertions of the core functions run on load, logged to the console) and walk
     through the main flow in your head with real numbers; state the cases you checked.
   - Desktop project: run it with `bash` (start long-lived servers with `process`), call it, and fix what fails. When `browser` is
     offered, open it there and click through the main flow. Write a few unit tests for the core logic and run them.
6. Name what it does not do yet.

## Quality bar
- It runs. Nothing is called done that was not run or checked.
- Calculations are verified against at least two hand-worked examples, shown in the reply.
- No secrets in the code: keys go in environment variables, and you never print them.
- No external tracking, ads or CDNs unless the user asks.
- Code is readable: clear names, short functions, a short comment only where the why is not obvious.

## Output
- Canvas: `canvas_show` with kind html and a stable id like `app-<name>`; reuse the id for every revision.
- Desktop: the folder path, the one command to run it, and the URL it serves on.
- In the chat: one line on what it does, the cases you tested, and what is not built yet.

## Save to MIND
Save a short entry (`mind_remember`, type entry) with what was built, where it lives (canvas id or folder path), how to run it and the
assumptions it makes, so the next session can extend it instead of starting over.

## Gates
Deploying it, publishing it, pushing to a shared repo, deleting files, or connecting it to anything that sends, posts or charges money
needs the user's explicit yes first.
