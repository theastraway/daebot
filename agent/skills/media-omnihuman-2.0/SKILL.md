---
name: media-omnihuman-2.0
description: OmniHuman 2.0 (ByteDance) video: talking avatar from one photo and an audio track; lip sync up to 5 minutes.
triggers: \bomnihuman\b|\btalking (?:avatar|head|photo)\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# OmniHuman 2.0

Model id: `omnihuman-2.0`. Tool: `video_generate`. Made by ByteDance.

## Best at
- A talking avatar from one photo and one audio track, with lip sync up to 5 minutes.
- Output length follows the audio.

## Inputs and limits (the live catalog wins if it differs)
- Prompt optional (up to 300 characters).
- Images (start/end frames or references): 1 to 1.
- Audio tracks: 1 to 1.
- Duration: 4 to 300 s (default 15), follows the input.
- Sound: native, always on.

## Prompting tips
- Needs exactly one start_photo (a clear, front-facing face) and one audio_urls track (the voice).
- The prompt (300 characters) only steers expression and gesture: "warm, confident, small nods".
- Only animate people who agreed to it.

## Sample prompts
- (start_photo = founder headshot, audio_urls = recorded intro) Friendly and confident, small natural nods, occasional smile.

## Price
From about $0.078 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
