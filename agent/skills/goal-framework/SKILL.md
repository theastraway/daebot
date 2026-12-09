---
name: goal-framework
description: Form one clear chief aim. The DDD/DAR method (Desire, Definite, Deadline, then Decision, Alignment, Rhythm), before goal-breakdown turns the aim into a LIFE plan.
group: goal-framework
triggers: \b(?:goal framework|ddd/?dar|chief aim|definite (?:chief )?purpose|what should my goal be|my goals? (?:is|are) stuck|quarterly reset|annual planning|set (?:my|a) (?:big|life|year) goal)\b
tools: mind_query, mind_remember, mind_life, mind_life_write, mind_checklists_write
needs: mind_query
priority: 31
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill goal-framework (Dec 2026)
---
# Goal framework: DDD/DAR

A method for forming the aim itself. It runs before planning: this skill decides WHAT the user is going after and makes it hold;
the goal-breakdown skill then turns that aim into a LIFE project, outcomes and tasks.

Source caveat: the method is adapted from a personal-development course (SPMC "Nuggets of Gold" lessons) that sits in law-of-attraction
material. Only the practical mechanics are kept here: clarity, written commitment, alignment checks and rhythm. Paraphrase; never present
the metaphysical claims as fact.

Start every run with `mind_query` on the user's existing goals, focuses and past goal reviews, and `mind_life` for active projects.
Never restart from zero if an aim already exists; review it instead.

## Core ideas
- **One aim.** One chief aim at a time. Several "top goals" means none. Everything else is supporting or parked.
- **Dream vs target.** A dream is 2 to 5 years out and pulls. A target is 6 to 12 months out and the user must KNOW they can hit it.
  If they cannot say "I know I can do this", it is a dream: keep it, and pick a nearer target that moves toward it.
- **Three lists.** I AM (who they are becoming), "the kind of person that..." (habits and standards), I HAVE (tangible results).
- **Eight life domains** to scan so nothing important is missing: health, wealth, work, relationships, family, growth, contribution, fun.

## Phase 1: Desire (what do you actually want)
1. Reframe the verb: ask "what would you love to have, be, do?", not "what should you do".
2. Timed prompts: three minutes per domain, write without editing.
3. A short inventory that converges: what do you want more of, less of, to stop, to start, to finally finish, to never worry about again,
   who do you want to become. Keep asking until the same answers repeat.
4. Root each want in its feeling: "what would having this give you?" Three rounds of why.
5. Audits: fears that would come with getting it, competing intentions, whether the user feels worthy of it. Note them, do not argue.
6. Rank and cut to one chief aim plus at most two supporting goals.

## Phase 2: Definite (make it exact)
Checklist, every box must pass:
- one aim; specific; measurable; tangible (you would know the day it is true); written; the user's own, not borrowed.
Wording rules:
| Avoid | Write instead |
|---|---|
| "stop being broke" (lack framing) | "earn 15,000 a month" (positive end state) |
| "try to", "hope to" | "I have", "I am" |
| vague ("grow the business") | a number and a date |
Permission ladder: move the statement from wish → want → will → I am. Use the strongest form that feels at least 80% true; if it does not,
lower the claim rather than force it.

## Phase 3: Deadline
Set a date that passes a knowingness test: the user can picture that date arriving with it done. They do not need to know HOW yet;
the plan comes after the aim.

## Phase 4: Decision
Write it as a dated decision: "On <date> I decided <aim> by <deadline>." Decide once and stop re-deciding. Suggest keeping it private.
Save it with `mind_remember` (private entry, tagged goal) so later sessions find it.

## Phase 5: Alignment (when it is stuck)
Common reasons an aim does not move: it is not really wanted, it is not definite, a hidden counter-intention, the self-image does
not fit it, repeated negative self-talk, a feared failure scenario, money or time pressure, the people around the user pulling the other
way. Run whichever audits apply, name the conflict plainly, and adjust either the aim or the environment.

## Phase 6: Rhythm
- Compress the three lists to one card; read it morning and night.
- One action toward the aim every day, however small.
- Build the plan only now (hand off to goal-breakdown).
- Review activity (did I do the actions) separately from results (did the numbers move).
- Fixed review blocks: 7, 14, 21, 30 and 90 days. Keep a short reflection log.
- At each 90-day reset, redo Phase 1 fresh without rereading old answers, then compare.

## Mapping into LIFE
With the user's agreement (`mind_life_write`): the dream becomes the Focus, the chief aim the Project, measurable milestones its Outcomes,
daily actions its Tasks. The daily rhythm can become a checklist (`mind_checklists_write`). Long builds toward the aim can run as a loop.

## Anti-patterns
- Several chief aims at once. Planning before the aim is definite. Lack-framed wording. A deadline nobody believes.
- Re-deciding every week. Judging the aim by one bad week of results instead of the activity record.
- Pushing the user toward an aim they did not choose. The aim is theirs.

## Write-back
End every run with a private MIND entry: the chief aim, its deadline, the decision date, open alignment issues and the next review date.
