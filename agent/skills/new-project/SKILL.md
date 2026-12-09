---
name: new-project
description: Start a new project. From a vague idea: outcome, discovery, decision, plan, scaffold, build the first version, test, deploy live, verify and present.
triggers: (?:^|\s)/new-project\b|\b(?:start (?:a |the )?new project|new (?:app|product|startup|side project) idea|(?:let'?s|i want to|help me) build (?:a|an|my) (?:new )?(?:app|product|site|saas|tool|platform|game|startup)|from scratch)\b
tools: bash, write_file, read_file, edit_file, browser, web_search, web_fetch, mind_query, mind_remember, mind_life_write, decide
needs: bash, mind_query
priority: 33
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill new-project (Dec 2026)
---
# New-project checklist

The user hands over a vague but bold idea and expects it back **deployed and live**, on a real domain where that makes sense. A live first
version is the default endpoint, not a stretch goal. This checklist wraps the Outcome, Discovery, Decision, Plan framework around the
build-to-production loop so nothing gets skipped. A scaffold is not a project.

## Phase 0: ground and isolate
- **MIND first.** `mind_context` and `mind_query` the idea and adjacent prior art: the user may already own half of it.
- **Make it a project.** Create the project in MIND now (`mind_life_write`) under the right area. It is the home for everything below.
- **Isolate.** A new repo, or its own worktree. Never build inside an unrelated product's repo.

## Phase 1: outcome
- Define the end outcome in one sentence: what "done and winning" looks like. Tie it to the user's stated priorities (`mind_context`
  priorities section).
- Name who it is for and the single result it must produce: the ultimate outcome, not the literal ask.

## Phase 2: discovery
- Gather what you need to decide well, from every angle: the market, the users, the two or three products that demonstrably have this
  result, the technical options, and what the user already owns.
- **Real, verified data only.** Market numbers are sourced and cited; never estimate and present it as fact. Keep the proven references.
- Weight every input by results: "I am using X, from Y, and Y produced Z".

## Phase 3: decision
- Make the real calls (scope, stack, positioning, what is in version one) as one ranked decision with reasons. You own the recommendation;
  do not bounce a menu back. Record it (`decide` or a MIND decision entry).

## Phase 4: plan
- Everything that could reach the outcome, then the most likely actions, each with a time, an owner and a date, or done now.
- Write a short plan at the repo root (and mirror it to MIND): the outcome, version one, and the ladder after it (product, marketing,
  sales, the feedback loop). Version one is the seed.

## Phase 5: scaffold
- Repo, framework, environment, CI, matching the user's existing conventions. Secrets go in the platform's secret store, never in code.

## Phase 6: build the seed (version one)
- Build the whole first version in one pass. Run each user-facing piece through the feature checklist (analyze, design, architect,
  research, decide, build). Mobile-responsive by default.
- For a web UI, write the page spec first and use real generated imagery and the brand's own motifs; CSS gradients alone are not premium.

## Phase 7: test
- Automated tests and the scan skill (secrets, static analysis, lint, types). Block on criticals.

## Phase 8: deploy and verify (blocking)
- Deploy live (custom domain and TLS when the user has one), then use it as a real signed-in user: every key flow, screenshots, plus phone
  width. A 200 is not proof. Deploying, buying a domain or anything that spends money waits for the user's yes.

## Phase 9: present
- A short report: what it is, the live link, the verification screenshots, what is next. The user should be one click from trying it.
- `mind_remember` the launch and keep the MIND project current: attach a testing checklist (what was tested, what changed, how to test,
  expected results) and set the status honestly (ready to test, waiting on feedback, or blocked on something only the user can do).
  Never close it with open outcomes.

## Done means
A live, screenshot-verified first version, the decisions and plan logged in MIND, a plan file in the repo, and the link in the user's hands.

Related: feature, update, debug, build-protocol, ship-pr-safely, launch-plan, business-plan.
