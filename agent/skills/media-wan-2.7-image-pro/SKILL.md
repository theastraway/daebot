---
name: media-wan-2.7-image-pro
description: Wan 2.7 Image Pro (Alibaba) image: 4k text-to-image; multi-image edits.
triggers: \bwan ?2\.7\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Wan 2.7 Image Pro

Model id: `wan-2.7-image-pro`. Tool: `image_generate`. Made by Alibaba.

## Best at
- Text-to-image up to 4k at one flat price per image: 1k, 2k and 4k cost the same.
- Multi-image edits and composites with up to 9 input images (swap, fuse, restyle).
- Extreme banners and strips: 8:1 and 1:8, plus 21:9.
- Readable text in many languages, signage and labels; a seed to repeat a look.

## Weak at / avoid for
- With input images: 2k max and no aspect_ratio (MIND rejects 4k or a ratio there); output follows the inputs.
- No 2:3, 3:2 or 4:5: use 3:4 for portrait posters and feeds.
- Slower than budget models; not the cheapest for quick drafts.
- No negative prompt; state exclusions in the prompt.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Reference images: up to 9.
- Aspect ratios: 1:1, 16:9, 4:3, 21:9, 3:4, 9:16, 8:1, 1:8 (default 1:1).
- Resolutions: 1k, 2k, 4k (default 2k).
- Also takes: seed.

## How it reads prompts
- One clear paragraph: subject and action, setting, composition, light, style, color, then text in quotes with its place.
- For complex scenes spell out spatial relations and counts: "exactly three boats, the red one in front, the lighthouse on the right third".
- Edits: pass photos in reference_photos and cite them by order, image 1, image 2 ...: "Put the graffiti from image 2 onto the car in image 1; keep the car's shape, angle and the street."
- Say what stays as clearly as what changes: lighting, camera angle, background, texture.
- One edit per pass with a fixed seed; then chain the next change.
- No in-prompt tags needed; plain "image 1" wording works.

## Settings recipes
- Text-to-image hero: resolution 4k (same price as 1k, about $0.067), aspect_ratio 16:9 for web/YouTube, 9:16 Stories, 3:4 posters and feeds, 1:1 square.
- Website banner or header: 8:1 at 4k; tall scroll or app strip: 1:8.
- Edit: reference_photos [p1, p2], resolution 2k, no aspect_ratio.
- Repeatable series: fix seed and change one phrase per image.

## Sample prompts
- A misty mountain monastery at sunrise, prayer flags fluttering in the foreground, warm light breaking through the clouds over the valley, wide landscape, painterly realism. (aspect_ratio 21:9, resolution 4k)
- A long panoramic website header: a calm coastline from left to right, dawn sky fading from peach to blue, a single sailboat at the far right third, generous empty sky on the left for a headline. (aspect_ratio 8:1, resolution 4k)
- (reference_photos = car photo, graffiti photo) Transfer the graffiti design from image 2 onto the side of the car in image 1. Keep the car's shape, color of the windows, camera angle, street and lighting unchanged.
- (reference_photos = food photo) Replace the herbs on top of the noodles in image 1 with sliced red chili, keeping the bowl, steam, composition, lighting and realism the same.

## Failure modes and fixes
- Problem: MIND refuses the edit. Fix: drop aspect_ratio and use 1k or 2k when you pass images.
- Problem: the edit changes too much. Fix: list what must stay unchanged; one change per pass.
- Problem: elements from several inputs blend. Fix: name each image's job (image 1 = scene, image 2 = pattern only).
- Problem: wrong count or placement. Fix: give exact numbers and positions relative to the frame.

## Pick another model when
- Pick Nano Banana 2.1 instead to edit a person while keeping their identity, or for 4k with references.
- Pick Kling Image 4.0 instead for up to 8k or the same character across a series.
- Pick Qwen Image 3 Pro instead for dense bilingual text with a negative prompt.
- Pick FLUX.2 Pro instead for product shots from a product photo.

## Price
From about $0.067 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
