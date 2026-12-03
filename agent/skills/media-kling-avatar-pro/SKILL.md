---
name: media-kling-avatar-pro
description: Kling Avatar Pro (Kling) video: 1080p talking avatar; prompted expression and camera.
triggers: \bkling avatar\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Kling Avatar Pro

Model id: `kling-avatar-pro`. Tool: `video_generate`. Made by Kling.

## Best at
- 1080p talking avatar from one photo and one audio track.
- Prompted expression and camera.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Images (start/end frames or references): 1 to 1.
- Audio tracks: 1 to 1.
- Duration: 1 to 300 s (default 15), follows the input.
- Sound: native, always on.

## Prompting tips
- One start_photo and one audio_urls track. Describe the delivery and a gentle camera move in the prompt.
- Only animate people who agreed to it.

## Sample prompts
- (start_photo = presenter, audio_urls = voiceover) Speaks warmly to camera, hands occasionally gesturing, slow push in, soft office background.

## Price
From about $0.11 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
