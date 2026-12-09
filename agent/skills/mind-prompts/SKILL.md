---
name: mind-prompts
description: Write a prompt from a proven one. For a video, image, motion graphic, 3D scene, commercial or another agent: start from a proven prompt in MIND Prompts and fill it with real context from MIND.
group: mind-prompts
triggers: \b(?:mind prompts?|prompt library|find (?:me )?a (?:good |proven )?prompt|write (?:me )?(?:a |the )?prompt|(?:video|image|motion|3d|kling|veo|wan|seedance|sora|midjourney|flux) prompt|prompt for (?:a |an |the )?(?:video|image|ad|commercial|agent|model)|how did they make (?:that|this)|pro look)\b
tools: mind_query, mind_remember, web_fetch, skill_load, image_generate, video_generate
needs: mind_query
priority: 30
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill mind-prompts (Dec 2026)
---
# MIND Prompts: start from a prompt that already worked

Law 1 applies to prompts too. Do not write one from scratch. Start from a prompt that already produced the result the user wants, and
fill it with their real context. Section 1 finds the proven prompt; section 2 gathers the context.

MIND Prompts is a public library of credited prompts on MIND (the Prompts page of the MIND web app). It holds a large collection of
credited video prompts (motion graphics, 3D scenes, explainers, games and interactive pieces), official model example prompts, and MIND's
own guides and templates. Each item carries a title, a category, tags, the prompt text, the creator's credit, the source post and a poster.

For a specific model, the matching `media-<model>` skill (load it with `skill_load`) has that model's limits and prompt length; this
skill is about where the prompt starts and what goes into it.

## 1. Find the proven prompt

1. Search the library for the outcome, not the topic: "product launch motion graphic", "3D product turntable", "explainer with kinetic
   type". Use `mind_query` with the library's words (category names, the effect, the model) when the owner's MIND has the library
   indexed, or open the Prompts page with `web_fetch` when it is reachable.
2. Pick two or three matches. Open each and read its source post to confirm the result exists and still looks good.
3. Name the one you are modeling: *"I am using <title>, by <creator>, which produced <the result at its source>."*

No library match? Find a proven public example of the same effect (the model maker's official examples first), and say it is the model.

## 2. Build a context pack before you write

A proven prompt with the wrong facts is still the wrong prompt. Collect these first; run the queries in parallel:

1. **Goal.** Restate what the user actually wants: outcome, audience, platform, length.
2. **Brand and product facts.** `mind_query` with search terms only, for example "brand colors logo voice tagline product features".
   Use real assets only: the real logo file, never a generated mark.
3. **Past rules for this kind of work.** `mind_query` for the user's guidelines and lessons on this medium (social media guidelines,
   past commercial notes, model-specific lessons).
4. **What already exists.** An earlier version of this asset or prompt in MIND or the user's files. Build on it.
5. **Gaps.** List what is still unknown. Run one narrower query per gap. Ask the user only what MIND does not hold, in one line.

The pack is enough when every slot of the model prompt (subject, product, brand, style, length, platform, voice) is filled from a
source, not from your head.

## 3. Write the prompt

- Keep the model prompt's structure: its order, level of detail, camera and motion language. Swap in the user's facts.
- Match the length to the target model. Most video models want roughly 100 words in their own example style; a full build brief (code,
  3D, an agent) can be long.
- Note the source (title and creator). Credit the creator wherever anything is published.
- For a prompt you write for another agent, pass the context pack inline. The agent knows only what you give it: the goal, the facts,
  the rules, and what has already been ruled out.

## 4. After the run

- Compare the output with the model's source result and with the brief. Say plainly where it falls short.
- Log what worked and what failed with `mind_remember` (an entry tagged `mind-prompts`, naming the model prompt), and add any new rule
  to the user's playbook for that medium.
- If a prompt you wrote beats the library, tell the user it is a candidate for their collection. Do not publish it yourself.

## Checklist
- [ ] I can name the proven prompt I am modeling and the result it produced.
- [ ] Every slot is filled from MIND or the user, not invented.
- [ ] Length and style fit the target model.
- [ ] The creator is credited and the outcome is logged.
