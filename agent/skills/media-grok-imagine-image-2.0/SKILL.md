---
name: media-grok-imagine-image-2.0
description: Grok Imagine Image 2.0 (xAI) image: fast bold concepts; quick edits.
triggers: \bgrok imagine image\b|\bgrok image\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Grok Imagine Image 2.0

Model id: `grok-imagine-image-2.0`. Tool: `image_generate`. Made by xAI.

## Best at
- Strong photoreal stills from plain-language prompts at a low flat price (about $0.02); xAI reports top-3 arena ranks for generation and editing.
- Instruction edits of one photo, or combining up to 5 photos (subject, product, outfit, setting, style).
- Product, food and lifestyle shots where the right object, count and material matter.
- Bold concept art and stylized looks for quick iterations.

## Weak at / avoid for
- No seed, no negative prompt, no resolution or quality choice; one image per call.
- Exact typography and dense text are not its strength.
- Long avoid lists backfire: the listed objects tend to appear.
- No 4:5, 3:4 or 21:9 here; text-to-image with aspect auto falls back to 1:1.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 8,000 characters.
- Reference images: up to 5.
- Aspect ratios: 1:1, 2:3, 3:2, 16:9, 9:16, auto (default auto).

## How it reads prompts
- Subject first: one sentence naming the subject, its form, what holds it and the setting. Mood, film stock or an avoid list up front gives a stand-in subject.
- Then in this order: details and focal point (materials, count, camera angle), art direction (2-3 named props, color fields), light (source, direction, hardness, bright enough to read), color, composition (crop, what stays sharp).
- Describe one photograph in prose, 4-6 sentences for a single still. Say the thing you want to see ("brushed steel with fine horizontal grain"), not what it is not.
- Name objects exactly (plate vs bowl vs skillet) and state texture once; repeated texture words land on the wrong surface.
- Edits (reference_photos): lead with the 1-3 changes, then one sentence keeping subject, angle, crop and props. Do not paste a full new prompt; it restages the scene.
- Several references: refer to them by order and role ("the woman in the first image wearing the coat from the second"). Output shape follows the first image unless you set aspect_ratio.
- If a fix does not land, change the words and point at the part ("the strap shows creases where it bends"); repeating "more realistic" makes it worse.

## Settings recipes
- Photo series: lock aspect_ratio 3:2 for every image so the set sits together.
- Social: 9:16 for Stories and Reels covers, 1:1 for feed, 16:9 for YouTube thumbnails and slides.
- Edit keeping the original shape: reference_photos = [p1], aspect_ratio auto.
- Composite: reference_photos = [person, product, set], up to 5, aspect_ratio set to the target.
- Need a print-size file: generate here, then Topaz Image Upscale at 2 or 4.

## Sample prompts
- A pair of white leather low-top sneakers with gum rubber soles, seen from a low three-quarter angle. Laces loosely tied, soft creases at the toes, the left shoe a little ahead. Pale gray concrete against a warm off-white wall. Hard morning sun from the right, long sharp shadows, soft fill. 50mm product photo, both shoes sharp.
- A woman in her sixties with short silver hair laughs while potting a small olive tree at a wooden workbench, her hands dusted with dark soil. Terracotta pots and a steel trowel beside her. Bright warm window light from the left. 35mm photo at eye level, waist up, face in sharp focus.
- (reference_photos = [wrist photo]) Replace the metal watch strap with brown leather with cream stitching. Keep the same wrist, shirt cuff, angle and desk.
- A Greek salad in a cream ceramic bowl from a slight overhead angle: cucumber, tomato, red onion, irregular feta crumbles, wrinkled black olives in olive oil. Butter-yellow linen on terracotta, a fork on the rim. Hard summer sun with flash, bright and vivid.

## Failure modes and fixes
- Problem: a stylish picture with the wrong subject. Fix: open with the subject sentence; move mood and style words to the end.
- Problem: an edit restaged everything. Fix: list only the changes, then one keep-the-rest sentence.
- Problem: an edit barely changed anything. Fix: do not start with "keep everything"; start with the change.
- Problem: dark, murky result. Fix: ask for bright, readable light; drop "underexposed" or "crushed shadows".
- Problem: extra copies of a prop. Fix: give counts ("one spoon") and name each object once.

## Pick another model when
- Pick GPT Image 2.6 instead for exact text, layouts and infographics.
- Pick Nano Banana 2.1 instead for identity-safe photo edits that need a resolution choice.
- Pick FLUX.3 Klein instead for many seeded variations at the lowest price.
- Pick Imagen 4 Ultra instead for the finest photoreal detail with a negative prompt.

## Price
From about $0.022 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
