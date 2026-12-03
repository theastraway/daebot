---
name: media-nano-banana-2-1
description: Nano Banana 2.1 (Google DeepMind) images: photo edits by instruction, many reference images, character consistency, up to 4K.
triggers: \bnano ?banana\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text, from the model makers' public docs and hands-on prompting practice)
---
# Nano Banana 2.1

Model id: `nano-banana-2.1`. Tool: `image_generate`.

## Best at
- Editing a photo by plain instruction: remove or add objects, change clothes, relight, change season or time of day, restyle.
- Many reference images in one call (up to about 14): keep a face, a mascot, a product or an outfit consistent across a series.
- Blending several photos into one scene ("put the person from p1 in the kitchen from p2 holding the mug from p3").
- Clean, photoreal results and high resolution (1K, 2K, 4K).
- Good at short text in images; for long or dense text, GPT Image 2.6 is safer.

## Inputs and limits (check the catalog for the live values)
- `reference_photos` (chat photo ids) and `reference_image_urls`.
- `resolution`: 1K, 2K, 4K. Wide range of aspect ratios incl. 4:5, 3:2, 21:9.

## Prompting tips
- For edits, say exactly what changes and what stays: "Keep her face, hair and pose unchanged. Replace the background with a sunlit Paris street."
- Refer to images by order: "the person in the first image", "the logo from the second image".
- For a consistent character series, reuse the same references and a fixed description each time, and change only the scene.
- Ask for one change at a time when a big edit drifts; chain edits (each result is a new chat photo you can pass back).

## Sample prompts
- (reference_photos: ["p1"]) Keep the room, furniture and camera angle exactly. Change it to a cozy winter evening: warm lamps on, snow falling outside the window, a knitted blanket on the sofa.
- (reference_photos: ["p1", "p2"]) The woman from the first image holds the coffee bag from the second image at a sunny cafe table, smiling at the camera. Natural light, 50mm photo, product label readable.

## Price
From about three to four cents per image at standard resolution; 4K costs more. The tool reports the cost.
