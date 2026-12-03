---
name: media-grok-imagine-image-2.0
description: Grok Imagine Image 2.0 (xAI) image: fast bold concepts; quick edits.
triggers: \bgrok imagine image\b|\bgrok image\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Grok Imagine Image 2.0

Model id: `grok-imagine-image-2.0`. Tool: `image_generate`. Made by xAI.

## Best at
- Fast, bold concepts and quick edits (up to 5 references).

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 8,000 characters.
- Reference images: up to 5.
- Aspect ratios: 1:1, 2:3, 3:2, 16:9, 9:16, auto (default auto).

## Prompting tips
- Short, vivid prompts; name the style outright.
- For exact text use GPT Image 2.6; for photoreal finals Seedream 5.5 or Imagen 4 Ultra.

## Sample prompts
- A corgi in a tiny astronaut suit planting a flag on the moon, glossy 3D toy style, bright studio light.

## Price
From about $0.022 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
