---
name: media-kling-3.0
description: Kling 3.0 (Kling) video: smooth motion; first and last frame control; optional sound.
triggers: \bkling ?3(?:\.0)?\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Kling 3.0

Model id: `kling-3.0`. Tool: `video_generate`. Made by Kling.

## Best at
- Image-to-video that keeps the look of a still: start_photo as the first frame, optional end_photo as the last.
- First-and-last-frame transitions and turntables: it lands on the end frame you give it.
- Natural human motion and expressions, 3 to 15 s, up to 4k.
- Optional native sound (audio true/false): dialogue with lip sync in Chinese, English, Japanese, Korean and Spanish, plus ambience and effects.
- Good value: about $0.08/s at 720p with sound off.

## Weak at / avoid for
- Single shot only here: one prompt drives one continuous take; it cannot cut between shots inside a clip.
- No reference images or character sheets: only frames. For identity from several photos use Kling 4.0.
- Short prompt cap (2,500 characters) and short clips (15 s max).
- Aspect ratios are only 16:9, 9:16 and 1:1; with a start frame the output follows the frame's shape.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 2,500 characters.
- Images (start/end frames or references): up to 2.
- Images used as: first/last frames.
- Duration: 3 to 15 s (default 5).
- Aspect ratios: 16:9, 9:16, 1:1 (default 16:9).
- Resolutions: 720p, 1080p, 4k (default 720p).
- Sound: switchable (audio true/false).

## How it reads prompts
- With start_photo, describe only what moves and how the camera moves; the image already fixes subject, setting and style. Repeating the look can fight the frame.
- With start_photo and end_photo, describe the path between them: "the camera orbits from the side to the front while she turns and smiles". The two stills should share lighting and framing.
- Without images, write one paragraph: subject and action, setting, camera, light and style, then sound. Natural prose, not tag lists.
- Give actions in order with time cues for longer clips: "she sets the cup down, then looks up; at the end the camera holds on her face".
- Name camera moves plainly: slow dolly in, pan left, orbit, tracking shot, pull back, handheld, static. One main move per clip.
- Dialogue (audio true): Name (delivery): "line." e.g. Mom (softly, surprised): "I didn't expect that." Name each speaker so the right mouth moves; language and accent go in the delivery note.
- Sound cues go after the visuals: "Sound: rain on glass, distant thunder." Set audio false when the user adds music or voice later.
- Text in the start frame (signs, labels) usually survives; keep the move gentle near it.

## Settings recipes
- Draft: 720p, 5 s, audio false (about $0.42). Final: 1080p, 5-10 s, audio true only when sound matters (about $0.85-1.70 for 5-10 s).
- Animate an approved still: start_photo = the still, duration 5, aspect_ratio left out (it follows the photo). Make the still in the target shape first (9:16 for Reels/TikTok/Shorts).
- Turntable or before/after: start_photo + end_photo, duration 5, audio false, one slow move.
- Text-to-video: set aspect_ratio yourself (16:9 YouTube, 9:16 vertical, 1:1 feed); the default is 16:9.
- 4k costs about $0.42/s with or without sound; use it only for a final the user asked for.

## Sample prompts
- (start_photo = portrait at a window; duration 5) The camera slowly circles to the front of her as she lifts her head and smiles warmly at the lens. Curtains stir in a light breeze. Sound off.
- (start_photo = closed laptop on a desk, end_photo = same laptop open with a glowing screen; duration 5) The lid opens smoothly as the camera pushes in slightly, light from the screen spreads across the desk.
- (audio true; duration 8; aspect_ratio 9:16) Medium shot in a cozy living room at night, a father and his young daughter on the sofa watching a film. She gasps and turns to him. Daughter (whispering, excited): "Did you see that?" Father (laughing softly): "I saw it." Static camera, warm lamp light. Sound: film audio muffled in the background.
- (duration 10; aspect_ratio 16:9) One continuous take: a cyclist in a yellow rain jacket rides through a narrow cobbled street at dawn, the camera tracks alongside at hip height, puddles splash under the tires, then the street opens onto a harbor and the camera pulls back. Soft overcast light, film look. Sound: tires on wet stone, gulls.

## Failure modes and fixes
- Problem: the result drifts from the photo. Fix: cut the descriptions of the subject; describe only motion and camera.
- Problem: the end frame is reached by a morph or jump. Fix: make the two stills closer (same light, framing, background) and name the in-between motion.
- Problem: wrong person speaks or lips do not match. Fix: name each speaker before the line, one speaker at a time, short lines (about 2-3 words per second).
- Problem: wrong shape. Fix: with a start photo, the output follows the photo; crop or regenerate the still in 9:16/16:9/1:1 first.
- Problem: limbs warp in fast action. Fix: slower action, one move per clip, 5 s instead of 15.

## Pick another model when
- Pick Kling 4.0 instead when the clip needs cuts, more than 15 s, or identity from several reference photos.
- Pick Wan 3.0 instead for longer image-to-video at lower cost.
- Pick MiniMax H3 instead for expressive acting from a still.
- Pick Veo 3.1 instead for a polished photoreal hero shot with dialogue.

## Price
From about $0.085 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
