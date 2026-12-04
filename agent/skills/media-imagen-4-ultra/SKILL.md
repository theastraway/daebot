---
name: media-imagen-4-ultra
description: Imagen 4 Ultra (Google) image: photorealism; fine detail.
triggers: \bimagen\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Imagen 4 Ultra

Model id: `imagen-4-ultra`. Tool: `image_generate`. Made by Google.

## Best at
- Photoreal text-to-image stills with fine detail: portraits, food, landscapes, wildlife, product hero shots.
- Follows photography language closely: shot distance, camera position, lens, film type, lighting.
- Painting and illustration looks named by medium or movement: watercolor, charcoal, pastel, impressionism, pop art.
- Short on-image text: a title plus a slogan.
- Flat price, about $0.07 per image.

## Weak at / avoid for
- Text-to-image only: no reference photos, no edits.
- The model reads about 480 tokens (roughly 1,500 to 1,900 characters) even though the tool accepts 5,000; the rest may be dropped.
- Google lists negative prompting as not supported for Imagen 4. negative_prompt is passed on but may be ignored.
- Five real shapes: 1:1, 3:4, 4:3, 9:16, 16:9 (no 4:5, no 21:9), and no resolution choice.
- Long or dense copy fails. Google has retired Imagen in favor of Nano Banana, so this model may leave the catalog.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Aspect ratios: 1:1, 16:9, 9:16, 3:4, 4:3, auto (default 1:1).
- Also takes: negative_prompt, seed.

## How it reads prompts
- Order: subject, then context and background, then style. Start photos with "A photo of..."; for art name the medium: "a watercolor painting of...", "a charcoal drawing of...".
- Short prompts work; add detail step by step. Keep it to one paragraph, well under 300 words.
- Photo modifiers it knows: close-up, zoomed out, aerial, from below; natural, dramatic, warm or cold light; bokeh, motion blur, soft focus; 35mm, 50mm, macro, fisheye, wide angle; black and white, Polaroid.
- Lens by subject: portraits 24-35mm, food, insects and plants macro 60-105mm, sports and wildlife telephoto 100-400mm with fast shutter, landscapes wide angle 10-24mm.
- Quality words help: "4K HDR", "studio photo", "taken by a professional photographer", "detailed".
- Text: at most 2 or 3 phrases, each about 25 characters or less, in quotes, with a size (small, medium, large) and a general font feel. Placement varies; regenerate if needed.
- Exclusions: describe the clean scene positively ("an empty beach"). If you use negative_prompt, write a plain comma list ("people, umbrellas, boats") without "no" or "don't".
- seed: reuse the same seed and prompt to compare one-word changes; results may still vary.

## Settings recipes
- Always set aspect_ratio; do not rely on auto.
- Portrait or editorial: 3:4. Feed post: 1:1 (for 4:5, use Nano Banana 2.1).
- YouTube or web hero: 16:9. Reels or Stories background: 9:16.
- Exploration: fix a seed, change one modifier per try.
- Need an edit afterwards: pass the result to Nano Banana 2.1 in reference_photos. Need print size: Topaz Image Upscale at 2x or 4x.

## Sample prompts
- A photo of a corn stalk at golden hour, 4K HDR, taken by a professional photographer, macro lens, dew on the leaves, warm backlight.
- Close-up photo of a woman in her 20s on a city street, street photography, movie still, 35mm, shallow depth of field, muted orange warm tones.
- A poster with the text "Summerland" in large bold font as the title and the small slogan "Summer never felt so good" below it, a sunlit beach with long shadows, retro travel-poster palette.
- Black and white photo of a scruffy terrier wearing round sunglasses on a park bench, soft overcast light, 50mm, film grain.
- (aspect_ratio 16:9) Aerial photo of a winding river through autumn forest, wide angle, morning mist in the valleys, cold blue shadows and warm orange trees.

## Failure modes and fixes
- Problem: text garbled. Fix: 25 characters or less per phrase, at most 3 phrases, regenerate; or use GPT Image 2.6 or Ideogram V3.
- Problem: an unwanted element keeps appearing. Fix: remove its word from the main prompt and describe the scene positively; do not rely on negative_prompt.
- Problem: late parts of a long prompt ignored. Fix: cut to the essentials, subject first.
- Problem: looks like a render, not a photo. Fix: start with "A photo of", add lens, film type and natural light.
- Problem: the model is refused or unavailable. Fix: tell the user and offer Seedream 5.5 or Nano Banana 2.1.

## Pick another model when
- Pick Seedream 5.5 instead for cheaper photoreal stills up to 3k, or edits of an existing photo.
- Pick Nano Banana 2.1 instead for anything with reference photos, edits or a 4:5 feed shape.
- Pick GPT Image 2.6 instead for more than a title and a slogan of text.
- Pick FLUX.2 Pro instead for a product shot that must match the real product photo.

## Price
From about $0.067 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
