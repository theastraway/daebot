---
name: media-grok-imagine-video
description: Grok Imagine Video (xAI) video: cheapest quick clips; playful motion from a still.
triggers: \bgrok imagine(?: video)?\b|\bgrok video\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Grok Imagine Video

Model id: `grok-imagine-video`. Tool: `video_generate`. Made by xAI.

## Best at
- The cheapest clips in the catalog: about $0.08 for 6 s at 480p. Ideal for idea tests and playful social loops.
- Always makes a sound track with the picture: ambience, effects, and dialogue written in the prompt is spoken.
- Animating one still as the first frame (output follows the image's shape).
- Up to 7 reference images guiding characters, products and places without fixing the first frame.
- Long single generations: any length from 6 to 30 s.

## Weak at / avoid for
- Sound cannot be turned off; the catalog's "no sound" is wrong. Mute or replace it in an editor if the user has their own audio.
- 480p by default; detail and faces are softer than Veo 3.1, Kling or Seedance. Use it for drafts and fun, not hero finals.
- No end frame: a second photo turns the job into reference mode, it is not a last frame.
- Lip sync is looser than the 1.5 generation and Veo; keep spoken lines short.
- English prompts only are documented; no negative prompt, no seed.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Images (start/end frames or references): up to 7.
- Duration: 6 to 30 s (default 6).
- Aspect ratios: 2:3, 3:2, 1:1, 16:9, 9:16 (default 2:3).
- Resolutions: 480p, 720p, 1080p (default 480p).
- Sound: native, always on.

## How it reads prompts
- Describe motion, not just looks: who moves, how, in what order, and the camera (static wide, slow zoom in, handheld follow). Short and vivid works; lead with the hook.
- One start_photo = image-to-video: the photo is frame one and sets the aspect ratio. Describe only what happens next.
- 2-7 reference_photos = reference mode: give each image one role and place, cite them as @image1, @image2 (in upload order) and also by description: "the man from @image1 wears the jacket from @image2".
- Reference mode honors aspect_ratio; keep the cast small and props still.
- Sound is always made, so direct it: "Audio: wind, a distant dog, no music." Quoted lines are spoken: she says: "Back to work."
- Keep 1 to 3 clear beats per clip; a 30 s request still needs a simple arc or it drifts.

## Settings recipes
- Idea test: 480p, duration 6 (about $0.08). The same at 720p is about $0.15; 1080p about $0.27.
- Reels, TikTok, Shorts: aspect_ratio 9:16 (the default is 2:3, so set it). YouTube: 16:9. Feed: 1:1.
- Animate a photo: start_photo only, 720p, 6-8 s. The clip takes the photo's shape.
- Reference mode at 1080p fails (one image only at 1080p): use 480p or 720p with several images.
- Long take: 20-30 s at 720p is about $0.50-0.75, cheap enough for a loop or a background clip.

## Sample prompts
- (start_photo = office worker at her desk) A hand reaches into frame and offers her a takeaway coffee. She looks up tired, takes it and says happily: "Thanks! Back to work." She stands and walks out of frame to the right. Office chatter, a printer hums.
- Static wide shot of a dollhouse-like apartment block: doors swing open one by one, each revealing a tiny room with little people living inside, a kitchen, a bedroom, an office. Soft music box melody, small footsteps.
- (reference_photos = dog photo + red scarf photo; aspect_ratio 9:16) The dog from @image1, wearing the scarf from @image2, bounds through fresh snow toward the camera and shakes off flakes. Low tracking shot. Audio: crunching snow, happy panting.
- A paper boat drifts down a rain-soaked street gutter at night, neon reflections rippling. The camera follows at water level, then rises as the boat tips over a drain. Rain patter, a passing car.

## Failure modes and fixes
- Problem: unwanted speech or music. Fix: say "no dialogue, no music, only ambience"; if it persists, the user mutes it in post.
- Problem: 1080p job with several references is rejected. Fix: 720p, or a single start_photo.
- Problem: wrong framing in image-to-video. Fix: crop the photo to the target shape first; aspect_ratio is ignored with one photo.
- Problem: references ignored or swapped. Fix: fewer images, one role each, cited by @image number and description.
- Problem: mushy faces. Fix: 720p, a closer shot, simpler motion.

## Pick another model when
- Pick PixVerse V6 Max instead when the clip must be silent or needs a seed.
- Pick Kling 3.0 instead for start and end frame control.
- Pick Seedance 2.5 Flash instead for reference-driven drafts that carry over to a Seedance 2.5 final.
- Pick Veo 3.1 Fast instead when the dialogue and lip sync must look finished.

## Price
From about $0.013 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
