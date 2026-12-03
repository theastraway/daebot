---
name: media-ltx-2.5-pro
description: LTX 2.5 Pro (Lightricks) video: spoken dialogue from quoted text; high frame rate.
triggers: \bltx\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# LTX 2.5 Pro

Model id: `ltx-2.5-pro`. Tool: `video_generate`. Made by Lightricks.

## Best at
- Spoken dialogue from quoted text, with native sound.
- High frame rate, clean motion; 6, 8 or 10 s at 720p or 1080p; a seed.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Images (start/end frames or references): up to 1.
- Duration: 6, 8, 10 s (default 10).
- Aspect ratios: 16:9, 9:16, 1:1, 3:2, 2:3 (default 16:9).
- Resolutions: 720p, 1080p (default 1080p).
- Sound: native, always on.
- Also takes: seed.

## Prompting tips
- Put the exact words in quotes and say who speaks and how.
- Keep one speaker per clip for the cleanest lip sync.

## Sample prompts
- Medium shot, a news anchor at a sleek desk looks into the camera and says calmly: "Good evening. Here is what happened today." Studio lighting, slight push in.

## Price
From about $0.081 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
