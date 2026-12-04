---
name: media-nano-banana-2.1
description: Nano Banana 2.1 (Google) image: photo edits that keep identity; multi-image composition; text in images.
triggers: \bnano ?banana(?: ?2(?:\.1)?)?\b(?! ?pro)
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Nano Banana 2.1

Model id: `nano-banana-2.1`. Tool: `image_generate`. Made by Google.

## Best at
- Instruction edits on a photo that keep the rest intact: swap clothes, background, light, season or weather, add or remove one object; the edit matches the original light and perspective.
- Composites from up to 10 reference photos: a product placed in a new scene, a person dressed in garments from other photos. Google rates it for up to 4 consistent people and 10 objects in one job.
- Cheap volume: about $0.02 at 1k, $0.03 at 2k, $0.05 at 4k. Many edit rounds cost less than one premium image.
- Text, infographics and in-image translation (signs, labels, menus) while keeping the design; better than earlier Flash image models.
- Extreme shapes: 1:4, 4:1, 1:8, 8:1 for web strips and skyscraper ads, plus every common ratio.

## Weak at / avoid for
- Small text blurs at 1k. Fine print and dense labels need 2k or 4k, or GPT Image 2.6 at quality high.
- Reads loose prompts creatively: it may fill space you left for a headline or reinterpret a vague edit. Say what stays empty and what stays unchanged.
- Identity over many images is good, not perfect; check faces at full size.
- No negative_prompt, seed or quality switch, and no live web lookups here: it cannot know today's weather, scores or prices.
- Not pixel-identical: an edit re-renders the whole frame.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,000 characters.
- Reference images: up to 10.
- Aspect ratios: 1:1, 2:3, 3:2, 1:4, 4:1, 3:4, 4:3, 4:5, 5:4, 1:8, 8:1, 9:16, 16:9, 21:9, auto (default auto).
- Resolutions: 1k, 2k, 4k (default 1k).

## How it reads prompts
- Full sentences, not keyword lists. New image: subject and action, setting, composition (shot size, angle), light, style or medium, then exact text. Open with a verb: Create, Change, Replace, Combine.
- Edits: one change, then the keep list. "Change only the sofa to a brown leather chesterfield. Keep the room, light, camera angle and everything else exactly the same."
- Photos go in reference_photos (p1, p2...). Cite them by order with a role: "the woman in image 1", "the jacket from image 2", "use image 3 only for the color palette". No @ tags.
- Text: quote every word, give font style, size and position, add "no other text". For long copy, settle the wording in chat first, then ask for the image.
- Say what you want, not what to avoid: "an empty street at dawn" beats "no cars".
- Camera and light words work: wide-angle, macro, low angle, f/1.8 shallow depth of field, three-point softbox, golden-hour backlight, grainy 1980s color film. Name materials: "navy tweed", not "jacket".
- Iterate: each result is a new chat photo. Pass it back with one more change and repeat the keep list. For a series, reuse the same reference set every time.
- Set aspect_ratio whenever the format matters; auto lets the model pick.

## Settings recipes
- Quick edit or concept: resolution 1k (about $0.02).
- Social final at 2k (about $0.03): 9:16 Stories and Reels covers, 4:5 Instagram feed, 1:1 square, 16:9 YouTube thumbnails and slides.
- Print, hero banner or small text: 4k (about $0.05).
- Web strips: 8:1 or 4:1 at 2k; skyscraper ad 1:4. Keep any text short and large.
- Product video: composite the product at 2k with reference_photos, get the user's OK, then animate the still with start_photo in a video model.

## Sample prompts
- (reference_photos [p1]) Using the living-room photo, change only the blue sofa into a vintage brown leather chesterfield. Keep the walls, rug, plants, window light and camera angle exactly the same.
- (reference_photos [p1 = woman, p2 = dress]) Dress the woman from image 1 in the blue floral dress from image 2. Keep her face, hair, pose and the background unchanged; fit the folds and shadows to her pose.
- A kawaii-style sticker of a happy red panda in a tiny bamboo hat, thick white die-cut border, bold clean outlines, soft cel shading, plain white background.
- A minimalist composition: one red maple leaf in the bottom-right of the frame on a vast off-white background, soft light from the top left, the left half left empty for a headline. 16:9.
- (aspect_ratio 8:1, resolution 2k) A long web banner of a turquoise coastline seen from above, white sand curving left to right, one small sailboat near the right edge, "Summer Sale" in bold white sans-serif on the left third, no other text.

## Failure modes and fixes
- Problem: the edit changed more than asked (face, colors, framing). Fix: start with "Change only...", list what must stay, and repeat the list on every follow-up.
- Problem: small labels misspelled or smeared. Fix: 2k or 4k, fewer and shorter lines in quotes, or move the job to GPT Image 2.6.
- Problem: the space planned for text got filled. Fix: "the left third stays empty, plain background, nothing in it".
- Problem: the wrong item was swapped in a multi-photo composite. Fix: fewer references, each named by order and role, main subject first.
- Problem: a character drifts across a series. Fix: reuse the same references (or the best earlier result) and restate hair, outfit and colors.

## Pick another model when
- Pick GPT Image 2.6 instead when exact copy, dense layouts, slides or UI must be right first time.
- Pick Nano Banana Pro instead when a face must match its reference closely or one hero image will be inspected at full size.
- Pick Imagen 4 Ultra or Seedream 5.5 instead for a plain photoreal still with no references.
- Pick FLUX.3 Klein instead for the cheapest many-variation drafts with a fixed seed.

## Price
From about $0.022 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
