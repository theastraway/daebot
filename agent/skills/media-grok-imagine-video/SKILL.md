---
name: media-grok-imagine-video
description: Grok Imagine Video (xAI) video: cheapest quick clips; playful motion from a still.
triggers: \bgrok imagine(?: video)?\b|\bgrok video\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Grok Imagine Video

Model id: `grok-imagine-video`. Tool: `video_generate`. Made by xAI.

## Best at
- The cheapest quick clips; playful motion from a still.
- 6 to 30 s, 480p by default (up to 1080p), up to 7 images.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Images (start/end frames or references): up to 7.
- Duration: 6 to 30 s (default 6).
- Aspect ratios: 2:3, 3:2, 1:1, 16:9, 9:16 (default 2:3).
- Resolutions: 480p, 720p, 1080p (default 480p).
- Sound: none.

## Prompting tips
- Short, vivid prompts; lead with the hook or the joke.
- No sound: add music afterward if needed.

## Sample prompts
- (start_photo = corgi astronaut image) The corgi bounces in low gravity, ears flopping, then gives a proud salute; static wide shot.

## Price
From about $0.013 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
