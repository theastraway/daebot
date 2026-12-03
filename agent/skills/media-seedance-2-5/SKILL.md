---
name: media-seedance-2-5
description: Seedance 2.5 (ByteDance) video: multi-shot clips, strong motion, long takes and character consistency from references.
triggers: \bseedance\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text, from the model makers' public docs and hands-on prompting practice)
---
# Seedance 2.5

Model id: `seedance-2.5`. Tool: `video_generate`.

## Best at
- Multi-shot clips in one generation, with cuts that keep the same character, wardrobe and setting.
- Strong, fluid motion: dance, sport, chases, crowds, fast camera work.
- Reference-driven work: several reference images (character, outfit, product, location) steer one clip.
- Longer takes than most models (the catalog lists the allowed durations, up to about 30 s), with generated sound.

## Inputs and limits (check the catalog for the live values)
- Durations from about 4-5 s up to long takes; longer costs more and can drift.
- Mostly 480p and 720p output; wide set of aspect ratios (16:9, 9:16, 1:1, 4:3, 3:4, 21:9).
- Start image, and many reference images.

## Prompting tips
- For multi-shot, write numbered shots: "Shot 1 (wide): ... Shot 2 (close-up): ... Shot 3 (tracking): ..." and repeat the key character description in each shot.
- Tie references to roles in the prompt: "the woman from reference 1 wears the jacket from reference 2".
- Name motion precisely: "spins twice and lands in a crouch", "camera whips right to follow".
- Keep style words consistent across shots so the cut feels like one film.
- Draft at 480p and 5 s to check motion before a long final.

## Sample prompts
- Shot 1 (wide, golden hour): a teenage skateboarder in a yellow hoodie rolls down an empty parking garage ramp. Shot 2 (low tracking): the board pops, he lands a kickflip, sparks of light on the concrete. Shot 3 (close-up): he grins and catches his breath. Handheld energy, film grain. Audio: wheels on concrete, a clean landing clack, echo.
- (reference_photos = mascot sheet) The fox mascot from reference 1 waves to the camera, then runs across a sunny meadow and leaps into a pile of leaves. 3D animated, bright saturated colors, playful.

## Price
From about $0.08 per second at 720p (the tool states the live estimate). A 30 s take passes $1: ask first.
