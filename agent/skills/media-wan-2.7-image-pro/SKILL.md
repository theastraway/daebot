---
name: media-wan-2.7-image-pro
description: Wan 2.7 Image Pro (Alibaba) image: 4k text-to-image; multi-image edits.
triggers: \bwan ?2\.7\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Wan 2.7 Image Pro

Model id: `wan-2.7-image-pro`. Tool: `image_generate`. Made by Alibaba.

## Best at
- 4k text-to-image and multi-image edits (up to 9 references); a seed.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Reference images: up to 9.
- Aspect ratios: 1:1, 16:9, 4:3, 21:9, 3:4, 9:16, 8:1, 1:8 (default 1:1).
- Resolutions: 1k, 2k, 4k (default 2k).
- Also takes: seed.

## Prompting tips
- Good value at 2k-4k for scenes and edits; describe composition and light clearly.

## Sample prompts
- A misty mountain monastery at sunrise, prayer flags in the foreground, warm light breaking through clouds, wide landscape, 21:9.

## Price
From about $0.067 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
