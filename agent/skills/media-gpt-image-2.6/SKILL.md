---
name: media-gpt-image-2.6
description: GPT Image 2.6 (OpenAI) image: following long, exact instructions; typography and layouts; transparent backgrounds.
triggers: \bgpt[- ]?image\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# GPT Image 2.6

Model id: `gpt-image-2.6`. Tool: `image_generate`. Made by OpenAI.

## Best at
- Following long, exact instructions with many elements in set places.
- Typography and layouts: posters, menus, UI, slides, infographics.
- Transparent backgrounds; edits with up to 16 references.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 32,000 characters.
- Reference images: up to 16.
- Aspect ratios: auto, 1:1, 3:2, 2:3, 4:3, 3:4, 5:4, 4:5, 16:9, 9:16, 2:1, 1:2, 21:9, 9:21, 3:1, 1:3 (default auto).
- Resolutions: 1k, 2k, 4k (default 1k).
- Quality: low, medium, high, xhigh, max, auto.

## Prompting tips
- Put every word that must appear in quotes and say where and how it looks.
- List layout like a design brief: grid, sections, icons, colors.
- quality: low for concepts, medium or high for finals, xhigh/max only when small text must be perfect (costs more).
- Ask for "transparent background" for stickers, icons and logos.

## Sample prompts
- A one-page infographic titled "How to brew pour-over" with four numbered steps: "1 Heat water", "2 Rinse filter", "3 Bloom", "4 Slow pour". Flat vector icons, navy and coral, lots of white space, 2:3.
- A cafe chalkboard menu reading "Today's Specials": "Oat Latte $4.50", "Cardamom Bun $3.75". Hand-drawn chalk lettering, small doodled leaves.

## Price
From about $0.034 per image at the cheapest setting (Usage-priced by the model; the estimate assumes a typical image at the chosen quality). Failed jobs are free. The tool states the live estimate.
