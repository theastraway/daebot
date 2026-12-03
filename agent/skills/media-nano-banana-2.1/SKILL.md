---
name: media-nano-banana-2.1
description: Nano Banana 2.1 (Google) image: photo edits that keep identity; multi-image composition; text in images.
triggers: \bnano ?banana(?: ?2(?:\.1)?)?\b(?! ?pro)
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Nano Banana 2.1

Model id: `nano-banana-2.1`. Tool: `image_generate`. Made by Google.

## Best at
- Photo edits by instruction that keep identity: change clothes, background, light, season.
- Composing several photos into one scene (up to 10 references).
- Text in images; very wide aspect range (up to 8:1 and 1:8), 1k to 4k.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,000 characters.
- Reference images: up to 10.
- Aspect ratios: 1:1, 2:3, 3:2, 1:4, 4:1, 3:4, 4:3, 4:5, 5:4, 1:8, 8:1, 9:16, 16:9, 21:9, auto (default auto).
- Resolutions: 1k, 2k, 4k (default 1k).

## Prompting tips
- For edits, say what changes and what stays: "Keep her face, hair and pose. Replace the background with a sunlit Paris street."
- Refer to images by order: "the person in the first image", "the logo from the second".
- For a series, reuse the same references and change only the scene. Chain edits: each result is a new chat photo.

## Sample prompts
- (reference_photos [p1]) Keep the room, furniture and camera angle exactly. Make it a cozy winter evening: warm lamps on, snow outside the window.
- (reference_photos [p1, p2]) The woman from the first image holds the coffee bag from the second at a sunny cafe table, smiling; natural light, label readable.

## Price
From about $0.022 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
