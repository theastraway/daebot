---
name: feature
description: Add a feature. Analyze the real outcome, design, architect, research proven examples, decide, build, test, verify on the real surface, then present.
triggers: (?:^|\s)/feature\b|\b(?:add (?:a |the |this )?(?:new )?feature|build (?:a |the |this )?(?:new )?feature|feature request|(?:i want|can you make) (?:it|the app|my app|the site) (?:to )?(?:also )?(?:do|have|support|show)|add (?:an? )?\w+ (?:button|page|screen|tab|view|panel|setting|option|export|import|filter) to)\b
tools: bash, read_file, edit_file, write_file, grep, glob, browser, web_search, mind_query, mind_remember, decide
needs: bash, mind_query
priority: 32
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill feature (Dec 2026)
---
# Add-a-feature checklist

People use an agent in four modes on software: start a new project, add a feature, debug, update. This is the add-a-feature checklist. It
turns a vague but bold idea into a verified, presented feature with a link in hand, not a pile of edits and "it should work". The usual
failure modes (a false "done", the wrong screen, ignored design, an untested crash) each get their own gated step. Build-protocol and
ship-pr-safely still govern how the code change itself is made and shipped.

## Phase 0: ground and isolate
- **MIND first.** `mind_context` and `mind_query` the app, the feature area and prior art. If MIND and the code disagree, say so and
  reconcile. Never rediscover what already exists.
- **Isolate.** A worktree or branch off the latest main, with a name unique to this session (not a bare date).
- **Track it.** If the user tracks work in MIND, add the feature as an outcome under its project.

## Phase 1: analyze (what should this actually be?)
- Restate the **ultimate outcome**, not the literal words. "Add export" usually means "users get their data out fast, in a format they will
  use, without leaving the app".
- Name the **exact surface** it lives on: the real screen and component. Prefer an inline component over a new route unless told
  otherwise. If it is genuinely ambiguous, ask one question now; it is cheaper than building twice.
- List what it touches: data model, API, auth, downstream agents or workflows.

## Phase 2: design
- If it renders UI, write a short build spec per section: layout, states (empty, loading, error), motion, colour, type, mobile.
- Match the existing app's design language: read the surrounding components first. No generic icon packs or stock pills where the app has
  its own motifs.
- Make any images or assets up front as one cohesive set, using the real brand mark as a reference.

## Phase 3: architect
- The smallest diff that fully solves it. Root cause, not workaround. Production-additive: do not refactor working code without a yes.
- Name the files, the steps and the data shape. A full-stack feature usually runs backend, API, any MCP or tool surface, frontend, docs.
- Put a risky production path behind a flag that is off on deploy.

## Phase 4: research (how do the best do it?)
- Find two or three products that demonstrably have the result you want. Note what works. Weight sources by results, not volume, and be
  able to say "I am using X, from Y, and Y produced Z".

## Phase 5: decide
- Where there is a real fork (scope, approach, where it lives), make one ranked decision with the reason, not a menu handed back to the
  user. Use `decide` or record the decision in MIND.
- Write the one-paragraph spec the build will be judged against. That is the contract.

## Phase 6: build
- Build the whole feature in one pass with every state wired, matching the surrounding style. Self-test the plumbing as you go: the user
  tests finished products, not pieces.

## Phase 7: test
- Add or extend automated tests and run the suite (the first passing test is not the end). Run the scan skill; block on criticals.

## Phase 8: verify on the real surface (blocking)
- Run or deploy it, then use it as a signed-in user would: go to the exact surface, do the action, capture a screenshot, plus a
  phone-width view for UI.
- For data or sends, read the row back or confirm delivery. A 200 is not proof and compiling is not proof. If anything is off, fix and
  verify again.

## Phase 9: present
- A short report: what was built (one or two lines), where it lives and how to reach it, the verification evidence, the link, what is next.
  No step-by-step recap.
- Open a PR with what and why, the evidence and the rollback. Pushing or merging to main waits for the user's yes.
- `mind_remember` the outcome. If tracked in MIND, tick the checklist items that verifiably cleared and set the project status honestly
  (ready to test, waiting on feedback, or blocked on something only the user can do). Never close it with open outcomes.

## Done means
A screenshot-proven feature on the right surface, green tests, a clean scan, a short report with the link, and the outcome logged to MIND.

Related: new-project, update, debug (the other three modes), build-protocol, ship-pr-safely, scan, verification.
