---
name: media-veo-3.1-fast
description: Veo 3.1 Fast (Google) video: fast drafts with sound; reference-guided characters; social clips.
triggers: \bveo ?3(?:\.1)? ?fast\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Veo 3.1 Fast

Model id: `veo-3.1-fast`. Tool: `video_generate`. Made by Google.

## Best at
- Veo 3.1 look and native sound at a fraction of the price: drafts, social clips, iterations.
- Reference images (up to 3) to hold a character or product, which full Veo 3.1 does not take.
- Start and end frames.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,000 characters.
- Images (start/end frames or references): up to 3.
- Images used as: first/last frames or references.
- Duration: 4, 6, 8 s (default 8).
- Aspect ratios: 16:9, 9:16, auto (default 16:9).
- Resolutions: 720p, 1080p, 4k (default 720p).
- Sound: native, always on.

## Prompting tips
- Write the prompt you would give Veo 3.1; draft here, then make the final on Veo 3.1 if the user wants more polish.
- With references, name what each one is for: "the woman in the first image wears the jacket from the second".
- Keep dialogue short and in quotes.

## Sample prompts
- Medium shot, a chef in a busy kitchen flips a pan of vegetables, flames leap up, he grins at the camera. Warm tungsten light. Audio: sizzling, clatter. He says: "Order up!"
- (reference_photos = mascot) The mascot from the reference waves hello on a sunny beach, then runs toward the camera. Bright 3D animation. Audio: waves, a cheerful whistle.

## Price
From about $0.34 per clip at the cheapest setting (Flat price per clip, by resolution). Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
