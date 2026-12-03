---
name: media-seedance-2.5
description: Seedance 2.5 (ByteDance) video: multi-shot storytelling; multimodal references (image, video, audio); up to 30 s and 4k.
triggers: \bseedance\b(?! ?2(?:\.5)? ?flash)
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Seedance 2.5

Model id: `seedance-2.5`. Tool: `video_generate`. Made by ByteDance.

## Best at
- Multi-shot storytelling in one clip, with cuts that keep the same character, wardrobe and setting.
- Multimodal references: up to 30 images, 10 videos and 10 audio clips steer one job.
- Long takes (4 to 30 s), strong fluid motion, up to 4k.
- Sound on or off (audio switch).

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,480 characters.
- Images (start/end frames or references): up to 30.
- Videos: up to 10.
- Audio tracks: up to 10.
- Images used as: first/last frames or references.
- Duration: 4 to 30 s (default 5).
- Aspect ratios: 16:9, 9:16, 1:1, 4:3, 3:4, 21:9, auto (default auto).
- Resolutions: 480p, 720p, 1080p, 4k (default 720p).
- Sound: switchable (audio true/false).

## Prompting tips
- For multi-shot, number the shots: "Shot 1 (wide): ... Shot 2 (close-up): ..." and repeat the key character description in each.
- Tie references to roles: "the dancer from image 1 in the outfit from image 2, moving like the clip in video 1".
- Name motion precisely: "spins twice and lands in a crouch", "camera whips right to follow".
- Draft on Seedance 2.5 Flash at 480p and 5 s before a long or 4k final.

## Sample prompts
- Shot 1 (wide, golden hour): a skateboarder in a yellow hoodie rolls down an empty parking ramp. Shot 2 (low tracking): he pops a kickflip and lands it. Shot 3 (close-up): he grins, catching his breath. Handheld energy, film grain. Sound: wheels on concrete, a clean landing clack.
- (reference_photos = product + model) The model from image 1 lifts the perfume bottle from image 2 toward the light, slow push in, soft studio haze, luxury commercial look.

## Price
From about $0.16 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
