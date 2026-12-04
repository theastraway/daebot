---
name: media-flux-3-klein
description: FLUX.3 Klein (Black Forest Labs) image: cheapest high-quality images; fast iteration.
triggers: \bflux ?\.?3\b|\bklein\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# FLUX.3 Klein

Model id: `flux-3-klein`. Tool: `image_generate`. Made by Black Forest Labs.

## Best at
- The cheapest good stills: about $0.009 at 1k, so drafts, A/B options and volume jobs cost almost nothing.
- Native 4k output (not upscaled) at a few cents.
- Instruction edits on a photo: recolor, swap an object, change a sign's words, remove something, restyle.
- Combining a product or person with a scene or style from other photos (up to 10 accepted; 1-4 works best).
- Seeded iteration: same seed plus one changed clause keeps most of the layout.

## Weak at / avoid for
- A compact model: fine detail, hands and eyes are less reliable than FLUX.2 Pro or Imagen 4 Ultra at close range.
- A built-in prompt rewriter is always on: it fills gaps with its own choices, so vague prompts drift and invent details.
- No negative prompt.
- Long copy and small print; keep text to headlines, labels and buttons.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Reference images: up to 10.
- Aspect ratios: 1:1, 4:3, 3:4, 3:2, 2:3, 16:9, 9:16, 21:9, 9:21, auto (default auto).
- Resolutions: 1k, 2k, 4k (default 1k).
- Also takes: seed.

## How it reads prompts
- Write a full scene caption, in this order: framing (shot, angle, where the subject sits), subject with action, background, light. End with a style line: medium, lens, depth of field, palette.
- Short prompts still run but get the model's defaults. Three or four words leads to generic results and invented label text.
- No negative prompt: state absences as facts: "a plain unlabeled bottle", "an empty street", "no other text on the screen".
- Text: exact words in quotes, with position and size: huge condensed capitals "DINNER, SORTED." in the upper third. Any sign, tag or screen you do not quote fills with fake lettering, so quote it or call it blank.
- Edits: name the target, the change and what stays: "change only the backpack to dark green, keep everything else unchanged". Hex works: "to #E01075".
- References: reference_photos are image 1, image 2 ... in order. Give each a role: "the man from image 1, same face and beard, walking down the lane from image 2". An unmentioned image has unpredictable influence.
- Style transfer: name the traits to copy ("bold flat shapes, no outlines, the palette of image 1") so it copies the treatment, not the subject.
- Fix the seed, change one clause at a time, then raise resolution for the keeper.

## Settings recipes
- Exploration: resolution 1k, a fixed seed (e.g. 1234); try seed 1235, 1236 only when the user wants options.
- Final for social or web: 2k (about $0.014). Print or large display: 4k (about $0.036).
- Aspect: 9:16 Stories/Reels, 16:9 YouTube or web, 3:4 or 1:1 feed (no 4:5), 21:9 banners, 9:21 tall phone wallpapers.
- Photo edit: reference_photos [p1], aspect_ratio auto (keeps the photo's shape), resolution 1k or 2k.
- Text-only with aspect auto gives 1:1; set aspect_ratio for any other shape.

## Sample prompts
- Wide side-on shot at court level, a tennis player on the left third of the frame lunging for a low backhand, open clay court to the right, empty stands behind, late afternoon sun raking across the court. Sports photography, 200mm, frozen motion, warm orange palette.
- Close product shot, centered: a frosted glass dropper bottle with a matte white cap and a plain unlabeled body, filled with pale pink serum, on wet grey slate with a few water drops, soft diffused overhead light. Clean beauty editorial, 100mm macro, shallow depth of field.
- (reference_photos = storefront photo) Change the shop name on the awning to "Hollin & Pell" in the same gold serif letters; keep the chalkboard sign, windows and everything else unchanged.
- Isometric illustration of a tiny coffee shop on a floating island, a single path of stepping stones, soft pastel palette, clean vector shapes, gentle shadows, plain cream background, no text.

## Failure modes and fixes
- Problem: the result adds things you did not ask for. Fix: the rewriter filled a gap; describe framing, background and light yourself so nothing is left open.
- Problem: fake words on signs, labels or screens. Fix: quote the exact words or say the surface is blank; add "no other text".
- Problem: edit changes more than asked. Fix: "change only the ...; keep everything else unchanged", and name what must stay.
- Problem: the same product looks different across scenes. Fix: one packshot as the only reference and the identical product description in every prompt.
- Problem: product looks pasted onto the scene. Fix: ask for a shadow and light that match the scene from the scene image.
- Problem: output shape follows the wrong photo. Fix: put the photo whose shape you want first, or set aspect_ratio.

## Pick another model when
- Pick FLUX.2 Pro instead for the commercial hero shot after the Klein draft, or brand-locked hex and JSON prompts.
- Pick Nano Banana 2.1 instead to keep a real person's identity through several edits.
- Pick MiniMax H3 Image instead for cheap text-only stills when you need 4:5 or 5:4.
- Pick GPT Image 2.6 instead when spelled text and dense layout must be exact.

## Price
From about $0.009 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
