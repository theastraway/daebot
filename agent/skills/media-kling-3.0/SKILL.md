---
name: media-kling-3.0
description: Kling 3.0 (Kling) video: smooth motion; first and last frame control; optional sound.
triggers: \bkling ?3(?:\.0)?\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Kling 3.0

Model id: `kling-3.0`. Tool: `video_generate`. Made by Kling.

## Best at
- Smooth, realistic human motion and faithful image-to-video.
- First-and-last-frame control (start_photo + end_photo).
- Optional sound (audio switch), 3 to 15 s, up to 4k.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 2,500 characters.
- Images (start/end frames or references): up to 2.
- Images used as: first/last frames.
- Duration: 3 to 15 s (default 5).
- Aspect ratios: 16:9, 9:16, 1:1 (default 16:9).
- Resolutions: 720p, 1080p, 4k (default 720p).
- Sound: switchable (audio true/false).

## Prompting tips
- With a start image, describe only the motion and the camera; it keeps the look.
- Give body action step by step: "she turns toward the window, then smiles slightly".
- Name the camera move and its speed: "slow dolly in", "orbit left".
- Prompts are short here (about 2,500 characters at most).

## Sample prompts
- (start_photo = portrait) She turns her head toward the window light, blinks, and a soft smile forms; slow push in, warm afternoon light.
- Medium shot, a dancer in a flowing red dress spins in an empty marble hall, fabric trailing; camera tracks around her at waist height. Dust in the light. Sound on: footsteps, soft strings.

## Price
From about $0.085 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
