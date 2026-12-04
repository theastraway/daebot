---
name: media-kling-image-4.0
description: Kling Image 4.0 (Kling) image: consistent characters from references; up to 8k.
triggers: \bkling image\b|\bkling ?4(?:\.0)? image\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Kling Image 4.0

Model id: `kling-image-4.0`. Tool: `image_generate`. Made by Kling.

## Best at
- Photoreal stills with natural skin, fabric and light, and very large output: 2k, 4k, and 8k for print.
- Multi-reference composition: up to 10 reference photos (person, garment, product, place, style), each cited by tag.
- Consistent characters across a series when the same portrait is passed as @image_1 every time.
- Long, exact on-image text and layouts (posters, product pages, signage): quoted text renders in English, Chinese, Japanese, Korean, Spanish and Portuguese.
- Matching color grading or typography from a reference image.

## Weak at / avoid for
- One image per call here (no batch or series mode); run a prompt a few times and keep the best.
- Pricier than everyday models (about $0.06 at 2k, $0.10 at 4k, $0.16 at 8k); not the pick for quick drafts.
- Asking for a "poster" invites invented credits, dates and web addresses unless you rule them out.
- References with busy backgrounds leak into the result.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,000 characters.
- Reference images: up to 10.
- Aspect ratios: auto, 9:16, 2:3, 3:4, 1:1, 4:3, 3:2, 16:9, 21:9 (default auto).
- Resolutions: 2k, 4k, 8k (default 2k).

## How it reads prompts
- Cite references as @image_1, @image_2 ... in the order of reference_photos, exactly that spelling (lowercase, underscore). A tag with no matching photo (or @Image1) is rejected. With no tag, MIND appends "References: @image_1 ..." and roles are guessed.
- Give each reference one job, then end with a keep list: "Keep the lamp's shape, brass finish and walnut base exactly as in @image_1." Two or three references usually beat ten.
- Write a full brief, not a line: subject and action, place, light, lens and camera height, then palette, contrast and grain. A short prompt gives a generic postcard look.
- For busy scenes, place things left to right with a color each, then the person, then the light.
- Text: put every word that should appear in quotes, say font feel, size and position, and add "no other text".
- A portrait reference also carries its pose: describe the new pose you want.
- For a wide format, also say it in words ("ultrawide view") besides aspect_ratio.

## Settings recipes
- Default: resolution 2k, aspect_ratio set for the destination (4:5 is not offered: use 3:4 for portrait feed, 9:16 Stories, 16:9 YouTube thumbnails, 1:1 feed).
- Character sheet: plain wall, even light, full outfit visible, 3:4, 2k. Reuse it as @image_1 in every later scene with the same trait list.
- Product in scene: clean product photo on a plain background as @image_1, scene described in words, 4k for an ad.
- Print or billboard: 8k (JPEG output, large file). For screens 2k is enough.
- aspect_ratio auto follows the prompt and references; set it explicitly when the platform matters.

## Sample prompts
- Wide still from an independent film: a salt works on a flat coast in the last minute of dusk, a woman in a faded blue work jacket rakes salt into a low white ridge, wind in her hair. Muted palette, low sun from the left, 35mm lens at eye level, soft grain, no text anywhere.
- (reference_photos = desk lamp product photo) Place the lamp from @image_1 on an oak study desk beside an open notebook at night, warm pool of light, a window with city lights behind, shot at 50mm. Keep the lamp's shape, brass finish and base exactly as in @image_1.
- (reference_photos = courier character sheet; aspect_ratio 3:4) The courier from @image_1 waits at a tram stop at night in the rain, leaning on the pole and looking down the street. Keep her face, short black bob, orange jacket and grey bag as in @image_1. Neon reflections on wet asphalt, 85mm.
- Minimal concert poster, 2:3: a single paper crane in mid-flight over a deep indigo field. Title at the top in bold condensed sans: "NIGHT FLIGHT". Below it, smaller: "Live at the Harbor Hall, June 14". No other text, no credits, no logos.

## Failure modes and fixes
- Problem: job rejected at once. Fix: a tag with no photo behind it (@image_3 with two photos, @Image1, a handle with @). Match tags to reference_photos order.
- Problem: invented small text on posters. Fix: list every allowed line in quotes and add "no other text, no credits, no dates, no web addresses".
- Problem: character drifts between images. Fix: same portrait as @image_1 and the same trait wording every time.
- Problem: wrong details taken from a reference. Fix: one role per reference and a keep list per image.
- Problem: bland, washed-out look. Fix: name the light, lens and a few concrete objects.

## Pick another model when
- Pick Nano Banana 2.1 instead to edit a photo by instruction while keeping everything else.
- Pick GPT Image 2.6 instead for dense UI, infographics or a transparent background.
- Pick Ideogram V3 instead for logos and typographic marks.
- Pick Seedream 5.5 instead for cheaper photoreal stills when 2k is enough.

## Price
From about $0.063 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
