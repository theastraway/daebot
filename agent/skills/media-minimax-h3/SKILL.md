---
name: media-minimax-h3
description: MiniMax H3 (MiniMax) video: expressive human motion; 2k output.
triggers: \b(?:minimax|hailuo)\b(?! ?h3 ?image)
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# MiniMax H3

Model id: `minimax-h3`. Tool: `video_generate`. Made by MiniMax.

## Best at
- Expressive human motion and acting: faces, gestures, dance, sport.
- 2k output by default, 4 to 15 s, start and end frames.
- This is the Hailuo line.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 7,000 characters.
- Images (start/end frames or references): up to 2.
- Images used as: first/last frames.
- Duration: 4 to 15 s (default 6).
- Aspect ratios: 21:9, 16:9, 4:3, 1:1, 3:4, 9:16 (default 16:9).
- Resolutions: 768p, 2k (default 2k).
- Sound: none.

## Prompting tips
- Lead with the performance: what the person feels and does, then the camera.
- One subject, one clear action; it rewards clarity over detail.
- No sound: plan music or voice separately.

## Sample prompts
- Close-up, a young violinist closes her eyes and sways into a long, emotional note on a dim stage; a single spotlight, slow push in.
- A golden retriever leaps off a dock into a lake in slow motion, water splashing in a wide arc; camera low at water level.

## Price
From about $0.045 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
