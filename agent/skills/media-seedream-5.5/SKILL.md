---
name: media-seedream-5.5
description: Seedream 5.5 (ByteDance) image: photoreal scenes at low cost; up to 3k.
triggers: \bseedream\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Seedream 5.5

Model id: `seedream-5.5`. Tool: `image_generate`. Made by ByteDance.

## Best at
- Photoreal people, products, food and interiors at low cost: about $0.02 at 1k/1.5k, $0.035 at 2k, $0.08 at 3k.
- Edits that leave the rest of the photo alone: recolor, remove clutter, relight, new background, in several rounds.
- Composing one image from up to 10 photos (model, garment, bag, location) by naming each image's role.
- Posters, covers and labels with short quoted text set where you say.
- 3k is about 8 MP (3840x2160 at 16:9), big enough for most print and hero banners.

## Weak at / avoid for
- Dense or long text and exact layouts: GPT Image 2.6 is more reliable.
- No seed, no negative_prompt, one image per call (no sets in one job).
- Transparent background cannot be forced, only asked for in the prompt.
- Text-to-image with aspect_ratio auto comes out square: set the ratio. 3k with reference photos needs a fixed ratio.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Reference images: up to 10.
- Aspect ratios: 1:1, 4:3, 3:4, 16:9, 9:16, 2:3, 3:2, 21:9, auto (default auto).
- Resolutions: 1k, 1.5k, 2k, 3k (default 2k).

## How it reads prompts
- Write a brief in sentences, not tags: deliverable first ("A product hero photo for a skincare shop"), then subject in materials and parts, setting, light with direction, lens and framing, mood. Under about 600 words.
- Plan the layout in words: "product on the right third, plain backdrop on the left for a headline".
- Text: every line in double quotes with position, type style and color, top to bottom; end with "no other text".
- Exclusions go in plain words at the end: "no text, no logos, no extra people".
- Edits (reference_photos [p1]): what changes, then a keep list: "Change only the coat to deep cobalt. Keep her face, pose, the street, framing and light exactly as they are."
- Several photos: cite by order, "the woman from image 1 wears the coat from image 2 and carries the bag from image 3 on the steps of image 4", and name what to keep from each.
- Hard-to-describe edit target: draw an arrow or box on the photo first and say "the object in the red box".

## Settings recipes
- Concept or chat image: 1k (about $0.02). Final for web and social: 2k (about $0.035). Print or 4K banner: 3k with a fixed ratio (about $0.08).
- Instagram feed: 3:4 or 1:1. Stories and Reels covers: 9:16. YouTube thumbnail or web hero: 16:9. Book cover or poster: 2:3. Banner: 21:9.
- Start frame for a video: make the still here at 2k in the video's ratio, get the OK, then animate it.
- Edits: leave aspect_ratio auto to keep the photo's shape; each reference adds about $0.008.
- Cut-out request: "isolated on a transparent background, no surface, no shadow"; check the result, it is not guaranteed.

## Sample prompts
- A product hero photo for a skincare shop. An amber glass serum bottle with a black dropper cap on a wet black stone slab, fine water droplets on the glass, a single green leaf behind it. Soft top light with a bright rim from behind, macro lens, shallow depth of field. Label reads "LUMA 02" in thin white capitals. No other text.
- A wide 16:9 website hero for a travel site. A turquoise lagoon from a low drone angle, white beach curving along the left, a row of overwater cabins on the right, one wooden boat in the shallows. Late-morning sun, crisp shadows. Open calm water across the left half left empty for a headline.
- (reference_photos [p1 model, p2 coat, p3 bag]; 2:3; 2k) The woman from image 1 wears the coat from image 2, belted, and carries the bag from image 3 on her left shoulder, walking down pale stone steps. Keep her face and hair from image 1, the cut and buttons of the coat, the shape and clasp of the bag. Soft overcast daylight, editorial fashion photo.
- (reference_photos [p1 restaurant photo]) Remove the crumpled napkin, the phone and the crumbs; fill those spots with the same oak table. Keep the burger, fries, plate, framing and light exactly as they are.

## Failure modes and fixes
- Problem: square image when the user wanted wide. Fix: always set aspect_ratio for text-to-image.
- Problem: an edit redraws things it should not. Fix: start with "Change only ..." and list what stays (face, pose, background, framing, light).
- Problem: invented logos or extra words. Fix: end with "no other text, no logos".
- Problem: wrong item from a multi-photo set. Fix: one item per photo, cite each by number and say what to take from it.
- Problem: 3k refused on an edit. Fix: set aspect_ratio to the photo's ratio instead of auto.

## Pick another model when
- Pick GPT Image 2.6 instead for dense or exact text, layouts and a guaranteed transparent background.
- Pick Nano Banana 2.1 instead for identity-keeping edits in very wide or tall shapes or at 4k.
- Pick Imagen 4 Ultra instead for the finest photoreal detail from text alone.
- Pick Kling Image 4.0 instead for 8k print or one character across many images.

## Price
From about $0.020 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
