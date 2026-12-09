---
name: explain-it-commercial
description: Explain-it-like analogy ad. A narrated vertical explainer where one everyday analogy carries the product idea, narration and visuals reveal together, and each edit round becomes a saved rule.
group: media-workflows
triggers: \b(?:explain it like|explain(?:er)? (?:reel|commercial|ad|video|short)|analogy (?:ad|commercial|video|reel)|narrated (?:reel|explainer|commercial)|explain (?:my |our |the )?(?:product|app|service) (?:like|as if|with an analogy))\b
tools: image_generate, video_generate, media_workflow, canvas_show, mind_query, mind_remember
needs: video_generate
priority: 43
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill explain-it-commercial (Dec 2026); rules from eight edit rounds of a real explainer series
---
# "Explain it like..." commercial

A 30-60 s vertical (9:16) narrated explainer: one everyday analogy (a chef cooking spaghetti, a librarian, a pit crew) explains what the
product does. A narrator voice carries it; visuals reveal as each line lands; it ends on the product's address and tagline. For dialogue
ads with characters use ai-live-action-commercial; for campaigns in general use production-master.

## 1. Load the playbook first
- `mind_query` "Explain it like commercial playbook" and the brand's approved lines. A series keeps one playbook in MIND: the pipeline, voice
  settings, the last approved script, and every edit the user made with the rule it taught. Read it in full; the newest MIND version wins.
- No playbook yet: start one (step 6) and use the rules below as its first entries.
- Copy the last approved episode as the template for the next one: same voice, pacing, end card and finish.

## 2. Script
- One analogy, followed all the way through. Each line maps one product truth onto one step of the analogy. No invented features.
- 6-10 short lines. The narration never repeats on-screen text: if a word is on screen, the voice says something else.
- No filler openers ("So", "Well", "Okay so"). No gag punchlines; the analogy carries the smile.
- Spell brand names phonetically for the voice when the TTS mispronounces them (write the sound, not the spelling).
- End on the product address and tagline, spoken and on screen.
Gate: the user approves the script.

## 3. Voice and timing
- One narrator voice from a current top TTS model, fixed settings from the playbook.
- Transcribe the final voice track with word timestamps. Every reveal is keyed to the word that names it.

## 4. Visuals
- Stills or short clips per line (`image_generate`, `video_generate`), one consistent look line across every shot.
- Visuals reveal with their line: the last reveal of a scene lands within about 1.5 s of that scene's last word. Nothing appears before
  its line and nothing lags far behind.
- On-screen text is generated or composited cleanly and spelled exactly; zoom in and check it.
- Price any paid step first (`media_workflow` action "plan") and get a yes.

## 5. Check every version
- Run speech-to-text on the full mix (voice plus music) every version: the words must come back exactly as scripted, and music must not mask a line.
- Watch the whole cut once at full size: reveals on their words, no repeated text, end card correct.
- Show it in the chat; never post without the user's explicit go for that post.

## 6. Learn from every round
After each round of edits, append to the playbook in MIND (`mind_remember`, update the playbook document) the edit the user made and the
rule it teaches ("Narration repeated the caption -> never voice on-screen words"). The next episode starts from the updated rules, so the
user never gives the same note twice.

## Hard rules
- Narration never repeats on-screen text.
- No filler openers, no gag punchlines.
- Reveals land with their line (within ~1.5 s of a scene's last word).
- Speech-to-text check on the full mix every version.
- End on the product address and tagline.
- Post only on the user's word.
