---
name: media-wan-3.0
description: Wan 3.0 (Alibaba) video: long takes up to 30 s; multimodal references; value at 1080p.
triggers: \bwan ?3(?:\.0)?\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Wan 3.0

Model id: `wan-3.0`. Tool: `video_generate`. Made by Alibaba.

## Best at
- Long takes up to 30 s at good value, 1080p by default.
- Multimodal references: images, videos and audio clips in one job.
- Frames or references; sound on or off; a seed to repeat a look.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,000 characters.
- Images (start/end frames or references): up to 10.
- Videos: up to 5.
- Audio tracks: up to 5.
- Images used as: first/last frames or references.
- Duration: 2 to 30 s (default 5).
- Aspect ratios: auto, 16:9, 4:3, 1:1, 3:4, 9:16 (default auto).
- Resolutions: 480p, 720p, 1080p (default 1080p).
- Sound: switchable (audio true/false).
- Also takes: seed.

## Prompting tips
- For long takes, describe the arc (beginning, middle, end) so the clip does not stall.
- Use an audio clip in audio_urls to drive the mood or the speech when you have one.
- Draft at 480p; finals at 1080p.

## Sample prompts
- A paper lantern festival on a river at night, lanterns drifting past as the camera floats slowly downstream for the whole take. Warm glow, reflections. Sound: soft crowd murmur, water, a bamboo flute.

## Price
From about $0.045 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
