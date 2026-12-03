---
name: media-kling-3-0
description: Kling 3.0 (Kuaishou) video: realistic human motion, faithful image-to-video, product shots and controlled camera moves.
triggers: \bkling\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text, from the model makers' public docs and hands-on prompting practice)
---
# Kling 3.0

Model id: `kling-3.0`. Tool: `video_generate`.

## Best at
- Realistic human bodies and faces in motion: walking, dancing, hands, expressions.
- Image-to-video that stays faithful to the start frame (product, portrait, artwork).
- Product turntables and commercial gloss.
- Controlled camera language: dolly, orbit, crane, tracking.
- First-and-last-frame transitions and reference images for consistency; sound in the same pass.

## Inputs and limits (check the catalog for the live values)
- About 5 to 15 seconds per clip.
- 720p standard and 1080p pro output; 16:9, 9:16, 1:1.
- A start image, an optional end frame, a few reference images.

## Prompting tips
- With a start image, describe the motion and the camera only; Kling keeps the look.
- Give the body action step by step: "she turns her head toward the window, then smiles slightly".
- Name the camera move and its speed: "slow 180-degree orbit around the sneaker".
- Use `negative_prompt` for recurring artifacts: "blurry hands, extra fingers, warped text".
- Keep text off-screen; add any typography in an edit afterward.

## Sample prompts
- (start_photo = sneaker on white) The sneaker rotates slowly on a turntable while a soft light sweep moves across it; slow 180-degree orbit, clean white studio, commercial look. Audio: subtle whoosh.
- Medium shot, a dancer in a flowing red dress spins in an empty marble hall, fabric trailing; camera tracks around her at waist height. Warm window light, dust in the air. Audio: footsteps, reverb, soft strings.

## Price
From about $0.10 per second at 720p; 1080p costs more. The tool states the live estimate; over $1, ask first.
