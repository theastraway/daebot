---
name: media-qwen-image-3-pro
description: Qwen Image 3 Pro (Alibaba) image: Chinese and English text rendering; posters.
triggers: \bqwen\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Qwen Image 3 Pro

Model id: `qwen-image-3-pro`. Tool: `image_generate`. Made by Alibaba.

## Best at
- Chinese and English text rendering; posters.
- Negative prompt and seed supported; edits with up to 3 references.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Reference images: up to 3.
- Aspect ratios: 1:1, 3:2, 2:3, 4:3, 3:4, 16:9, 9:16, 21:9 (default 16:9).
- Resolutions: 1k, 2k (default 1k).
- Also takes: negative_prompt, seed.

## Prompting tips
- Put the exact text in quotes in the language it must appear in.
- Use negative_prompt for what keeps creeping in ("watermark, extra text").

## Sample prompts
- A Lunar New Year poster: a red lantern street at dusk, headline "新年快乐" in gold brush calligraphy at the top and "Happy New Year" small beneath, 2:3.

## Price
From about $0.036 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
