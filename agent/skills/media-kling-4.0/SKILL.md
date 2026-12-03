---
name: media-kling-4.0
description: Kling 4.0 (Kling) video: character and product consistency from references; up to 30 s; 4k.
triggers: \bkling ?4(?:\.0)?\b(?! ?image)
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Kling 4.0

Model id: `kling-4.0`. Tool: `video_generate`. Made by Kling.

## Best at
- Character and product consistency from up to 10 reference images and 5 reference videos.
- Long clips (3 to 30 s) up to 4k, with native sound.
- Commercial work where the product must look exactly like the photos.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 8,000 characters.
- Images (start/end frames or references): up to 10.
- Videos: up to 5.
- Images used as: references.
- Duration: 3 to 30 s (default 5).
- Aspect ratios: auto, 16:9, 9:16, 1:1, 21:9, 4:3, 3:4.
- Resolutions: 720p, 1080p, 4k (default 720p).
- Sound: native, always on.

## Prompting tips
- It works from references, not a start frame: pass product or character photos as reference_photos.
- Say which reference is which in the prompt, and describe the action and camera in plain steps.
- Keep text and logos simple; add exact typography in an edit afterward.

## Sample prompts
- (reference_photos = sneaker shots) The sneaker from the references rotates on a glossy black turntable while a light sweep crosses it; slow 180-degree orbit, studio haze, premium ad look. Sound: subtle whoosh.

## Price
From about $0.16 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
