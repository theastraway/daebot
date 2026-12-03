---
name: media-seedance-2.5-flash
description: Seedance 2.5 Flash (ByteDance) video: fast, lower-cost Seedance; drafts and iterations.
triggers: \bseedance ?2?(?:\.5)? ?flash\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Seedance 2.5 Flash

Model id: `seedance-2.5-flash`. Tool: `video_generate`. Made by ByteDance.

## Best at
- Faster, cheaper Seedance for drafts and iterations, with the same reference-driven control.
- Up to 10 images, 5 videos, 5 audio clips; 480p or 720p; 4 to 30 s.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,480 characters.
- Images (start/end frames or references): up to 10.
- Videos: up to 5.
- Audio tracks: up to 5.
- Images used as: first/last frames or references.
- Duration: 4 to 30 s (default 5).
- Aspect ratios: 16:9, 9:16, 1:1, 4:3, 3:4, 21:9, auto (default auto).
- Resolutions: 480p, 720p (default 720p).
- Sound: switchable (audio true/false).

## Prompting tips
- Prompt it exactly like Seedance 2.5 so a draft carries over to the final.
- Use it to test motion and timing; move to Seedance 2.5 for 1080p or 4k.

## Sample prompts
- A paper airplane glides through a sunlit office, weaves between desks and lands on a laptop keyboard. Camera follows at desk height. Sound: soft whoosh, keyboard clack.

## Price
From about $0.10 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
