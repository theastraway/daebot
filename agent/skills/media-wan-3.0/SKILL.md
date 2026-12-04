---
name: media-wan-3.0
description: Wan 3.0 (Alibaba) video: long takes up to 30 s; multimodal references; value at 1080p.
triggers: \bwan ?3(?:\.0)?\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Wan 3.0

Model id: `wan-3.0`. Tool: `video_generate`. Made by Alibaba.

## Best at
- One continuous pass up to 30 s at 1080p: faces, products and light hold steady for the whole clip.
- All-purpose references in one job: up to 10 images, 5 videos and 5 audio clips, each given a role in the prompt (look, motion, camera, voice).
- Native sound made with the picture: dialogue with lip sync, effects, ambience, music. Switch it off with audio false.
- Timed multi-shot stories in one clip (Shot 1 [0-4s] ...), or one locked continuous take.
- Edit or extend an earlier clip: pass it in source_videos and say "Edit Video 1: ..." or "Extend Video 1 ...".
- Low cost per second at 480p for drafts; a seed to repeat a look.

## Weak at / avoid for
- Tops out at 1080p and has no 21:9; no 4k.
- On-screen spelling and fine sound texture are still uneven: keep text short, or bake it into a start frame.
- Crowded scenes drift: more than a few key people or objects per shot loses detail.
- Very fast repeated actions (juggling, rapid punches) are not controlled precisely.
- Frames and references cannot mix: start_photo/end_photo jobs take no reference_photos, videos or audio.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,000 characters.
- Images (start/end frames or references): up to 10.
- Videos: up to 5.
- Audio tracks: up to 5.
- Images used as: first/last frames or references.
- Duration: 2 to 30 s (default 5).
- Aspect ratios: auto, 16:9, 4:3, 1:1, 3:4, 9:16 (default auto).
- Resolutions: 480p, 720p, 1080p (default 1080p).
- Sound: switchable (audio true/false).
- Also takes: seed.

## How it reads prompts
- Order: one-line overview (theme, mood) -> reference roles -> shots with timestamps -> dialogue -> sound and music -> style -> a short "Avoid:" list. Skip what you do not need.
- Name references by type and order: Image 1, Image 2 (reference_photos order), Video 1 (source_videos / video_urls order), Audio 1 (audio_urls order). Give each a job: "Image 1 is the woman (appearance only). Video 1 sets the camera move only. Voice timbre follows Audio 1."
- Multi-shot: "Shot 1 [0-4s]: ..." with ranges that run end to end, 2-5 s each; mark "hard cut" or "dissolve". For no cuts, put "One continuous shot" on the first line.
- Camera in film terms: push in, pull out, orbit, handheld follow, whip pan, crane, tracking, 24mm wide, 85mm telephoto. One move per shot; write "fixed shot" for a locked camera or it may drift.
- Dialogue: speaker + verb + colon + quoted line (she whispers: "Not yet.") and add "lip sync". Write "No dialogue" and "No background music" when you want none, or it may add them.
- With start_photo: describe only what happens after the frame (motion, plot, camera), not the look. With end_photo too, describe the transition between them.
- No negative_prompt param: put exclusions in the prompt ("Avoid: subtitles, watermark, extra fingers"). Exact text in quotes, short, with its place.

## Settings recipes
- Draft: resolution 480p, duration 5 (about $0.22). Final: same prompt and seed at 1080p (about $0.18/s, 8 s is about $1.43, ask first).
- Reels/TikTok/Shorts: aspect_ratio 9:16, 720p, 8-10 s (about $0.09/s). YouTube: 16:9 1080p. Feed: 1:1 or 3:4.
- Set aspect_ratio when there is no image; leave auto with frames or references so it follows the inputs.
- Character/product spot: reference_photos [character, product], audio_urls [voice line], 720p, 10 s, audio true.
- Edit/extend a clip: source_videos [mj_...] (references total at most 15 s; clip length + duration at most 30 s). Reference video seconds bill too, so the estimate doubles.
- User adds their own music: audio false.

## Sample prompts
- One continuous shot. A paper lantern festival on a river at night; lanterns drift past as the camera floats slowly downstream at water level, 24mm. Warm glow, rippling reflections. Sound: soft crowd murmur, water, a bamboo flute. No dialogue. Avoid: subtitles, watermark.
- (start_photo = portrait; duration 8) Her smile widens into a laugh; the camera slowly pushes in while the light shifts from cool blue to warm amber. She says: "You actually came." Lip sync. No background music.
- (reference_photos = woman, cafe; audio_urls = voice clip) Image 1 is the woman, appearance only. Image 2 is the cafe. Voice timbre follows Audio 1. Shot 1 [0-4s]: wide, she enters Image 2 and sits by the window. Shot 2 [4-8s]: close-up, she says to the barista: "The usual, please." Lip sync. Hard cut between shots.
- A girl finds a stray cat. Shot 1 [0-5s]: she walks home in the rain, stops under a doorway, handheld follow. Shot 2 [5-10s]: close-up of a wet kitten looking up. Shot 3 [10-15s]: she kneels and holds out her hand, slow push in. Sound: rain, distant traffic, a soft meow.
- (source_videos = earlier clip) Edit Video 1: change the red car to a white vintage van; keep everything else in the frame unchanged.

## Failure modes and fixes
- Problem: unwanted cuts in a long take. Fix: first line "One continuous shot", one camera move.
- Problem: invented voices or music. Fix: "No dialogue", "No background music", or audio false.
- Problem: references blend or swap. Fix: name every file's role (Image 2 = background only) and keep each shot to a few subjects.
- Problem: misspelled sign or label. Fix: make the still with the text first (Qwen Image 3 Pro or GPT Image 2.6) and use it as start_photo.
- Problem: shots feel rushed. Fix: widen that one time range or drop an action; 2-5 s per action.
- Problem: MIND rejects frames plus references. Fix: pick one mode per job.

## Pick another model when
- Pick Seedance 2.5 instead when you need 4k, 21:9 or more than 10 reference images.
- Pick Kling 4.0 instead when a product or character must stay close to reference photos at up to 4k.
- Pick Veo 3.1 instead for the most realistic single hero shot with dialogue (8 s max, flat price).
- Pick Gemini Omni Flash 1.2 instead for a quick cheap edit of one clip up to 15 s.

## Price
From about $0.045 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
