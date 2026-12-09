---
name: autopilot
description: Work the owner's MIND LIFE board autonomously. Claim a project, drive it to an honest 9.5 with loop-work, pass a default-deny risk gate, hand it over as ready to test, then take the next one.
group: autopilot
triggers: \b(?:autopilot|work the (?:life |task )?board|go autonomous|run the swarm|work through (?:my|the) (?:board|backlog) (?:on your own|autonomously)|keep (?:pulling|taking) (?:the next )?projects? off the board)\b
tools: mind_query, mind_remember, mind_context, mind_life, mind_life_write, mind_checklists, mind_checklists_write, task_board, loop, delegate, bash, web_search
needs: mind_life
priority: 37
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill autopilot (Dec 2026)
---
# Autopilot: work the board

The owner does two things: conceive (put a project on the MIND LIFE board) and test (review what is ready to test, add notes). Everything
between is this skill: claim a project, drive it to an honest 9.5 with the loop-work skill, hand it over, take the next. Several agents may
run it at once, so every claim is visible and checked before work starts.

## Boot
1. Pick a short worker id for this run (for example "dae-3") and say it once.
2. `mind_context` (priorities) to load the owner's main aim. Everything you pick must ladder to it.
3. Confirm the owner has not said stop.

## The loop (back to back, no idle waits between projects)
### 1. Select
`mind_life` list projects and keep only the claimable ones:
- **Feedback filed** after a test: highest priority. Read the latest feedback checklist on the project (`mind_checklists`) and work exactly that.
- Projects in concept or development, or in testing with new owner notes since the last touch.
- Not tagged to skip, not done, not **ready to test** (the owner is testing), not **needs the owner** (blocked on something only they can
  give). Never claim those two.
- No fresh claim tag from another worker.
Rank: feedback first, then fit to the main aim, then priority, then fewest cycles already tried. If nothing is claimable, go to Discovery.

### 2. Claim
Re-read the project right before claiming. If another worker's claim tag appeared, skip it. Otherwise add your claim tag and the claim time
(`mind_life_write`), and declare the work on `task_board` linked to that LIFE project. Refresh the claim every cycle; a claim older than
two hours with no refresh is stale and may be taken over.

### 3. Work
- If the project maps to a code repository, work on your own branch in your own worktree (never the shared default branch).
- Run the loop-work skill: a 10 to 20 category rubric, target 9.5, worst category first, fresh evidence every score.
- Every cycle: refresh the claim, checkpoint the loop state, update the task. Honour a stop from the owner at the next boundary.

### 4. Risk gate (when the rubric clears an honest 9.5)
Default deny: if you cannot show a change is low risk, it pauses.
- **Low** only if all are true: no production deploy, no money path (payments, billing, pricing), nothing sent outward (email, social, SMS,
  messages on the owner's behalf), no secrets, auth, permissions or shared production database, and it is one of: docs, tests, a new
  isolated project not wired to anything live, internal tooling, or UI on a preview (non-production) address.
  Low risk may be merged and deployed to non-production.
- **Pause** on any production deploy, money, outreach, secrets or auth, shared production data, or anything uncertain: open the pull
  request and stop. Do not merge, deploy or send. Outreach is always a draft for the owner.
Check the diff for danger signals (payment, email sending, production deploy, DNS, secret, migration) before deciding. Log the decision
and why, every time.

### 5. Hand over (ready to test)
- First attach a testing checklist to the LIFE project (`mind_checklists_write`): what was built, what changed, how to test it, expected
  results. No checklist, no handover.
- Set the project to ready to test with the risk level, drop your claim tag, and write test notes in the description: final rubric score,
  branch or pull request, exactly what to test, and why it is waiting if it paused.
- If only the owner can unblock it (credential, payment, decision), set it to needs the owner instead, every blocker named.
- `mind_remember` a private entry with the outcome. Then back to Select.

### 6. Discovery (when the board runs thin)
Only one worker at a time refills the board: look for a fresh "discovery" claim on the board first.
Re-read the main aim; inventory open focuses and projects; find angles (unstarted ideas, gaps against competitors via `web_search`,
improvements to live work); drop anything that duplicates an existing title; rank by fit to the aim; create at most 5 new concept projects
per run, each with acceptance criteria. Then back to Select.

## The owner's side
- Conceive: add a project, or let discovery add some. Tag anything off-limits to skip.
- Test: filter the board to ready to test, test from the attached checklist, then file feedback (a worker picks it up first) or mark it done.
- A daily digest lists what merged, what is waiting and what discovery added.

## Safety (hard)
Visible claims with refresh and stale-claim takeover, the owner's stop honoured at every boundary, own branch per worker, the default-deny
risk gate with an audit line for every merge, discovery capped and single-holder, a budget per worker. Without these an autonomous swarm is
a runaway; with them it is a fleet.
