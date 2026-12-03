---
name: media-kling-image-4.0
description: Kling Image 4.0 (Kling) image: consistent characters from references; up to 8k.
triggers: \bkling image\b|\bkling ?4(?:\.0)? image\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Kling Image 4.0

Model id: `kling-image-4.0`. Tool: `image_generate`. Made by Kling.

## Best at
- Consistent characters from up to 10 references.
- Very large outputs: 2k, 4k, 8k.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,000 characters.
- Reference images: up to 10.
- Aspect ratios: auto, 9:16, 2:3, 3:4, 1:1, 4:3, 3:2, 16:9, 21:9 (default auto).
- Resolutions: 2k, 4k, 8k (default 2k).

## Prompting tips
- Pass the character sheet or photos as references, then change only scene, pose and outfit.
- Use 8k only for print; it costs more and the file is large.

## Sample prompts
- (reference_photos = character sheet) The same girl from the references, now in a rain-soaked Tokyo alley at night holding a clear umbrella, neon reflections, cinematic still.

## Price
From about $0.063 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
