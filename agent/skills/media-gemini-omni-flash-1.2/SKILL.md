---
name: media-gemini-omni-flash-1.2
description: Gemini Omni Flash 1.2 (Google) video: edit an existing clip with a prompt; reference images; low cost per second.
triggers: \bgemini omni\b|\bomni flash\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Gemini Omni Flash 1.2

Model id: `gemini-omni-flash-1.2`. Tool: `video_generate`. Made by Google.

## Best at
- Editing an existing clip (up to 15 s) by plain instruction: swap an object, restyle, relight, change season, move the camera; unmentioned parts stay.
- Text- or reference-to-video with native sound, 3-15 s, guided by up to 6 reference images (up to 3 per character, 2 characters).
- Reading intent from short prompts: names a complex action or style and fills in the details with world knowledge.
- Animated on-screen text and titles in sync with the picture.
- Low cost: about $0.02/s at 360p for drafts, about $0.05/s at 720p.

## Weak at / avoid for
- Adds its own cuts by default; ask for one continuous shot when you want one take.
- 1080p and 4k are upscaled from the base render; they add cost more than detail.
- Cannot take audio inputs or edit a voice; it cannot add new dialogue to an uploaded clip of a person.
- Not for long pieces: an edit keeps the input length (max 15 s), two frames cap at 10 s.
- Prompts are evaluated in English; other languages are less reliable.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,000 characters.
- Images (start/end frames or references): up to 6.
- Videos: up to 1.
- Images used as: references or first/last frames.
- Duration: 3 to 15 s (default 8).
- Aspect ratios: 16:9, 9:16, auto (default 16:9).
- Resolutions: 360p, 720p, 1080p, 4k (default 720p).
- Sound: native, always on.
- Also takes: seed.

## How it reads prompts
- Edit prompts: say only the change, one change per job: "Change the butterfly to a bee." Add "Keep everything else the same." Chain edits by passing the last job id in source_videos.
- New clips: subject, action, setting, camera, light, audio, then exclusions. A plain goal works; detail adds control.
- Camera words it knows: one continuous shot, oner, static, locked off, push in, punch in, dolly zoom, whip pan, smartphone or webcam style.
- Timing: one cue per line, [0-3s] ... [3-6s] ..., ending at the duration; or "after three seconds, cut to ...".
- Audio is prompt-only: music genre and mood, ambience, then speech. Dialogue: name the speaker, quote the line, keep it short. Voiceover: say the person on screen does not speak.
- No negative_prompt here: write exclusions as sentences: "No music. No subtitles. No on-screen text."
- References: reference_photos (or reference_image_urls), up to 6; with a source video, at most 5. Name them by order: "the woman in the first image".
- Frames: start_photo alone (3-15 s) or start_photo + end_photo (3-10 s); say how the camera travels between them. Frames cannot be mixed with references or a video.

## Settings recipes
- Draft: resolution 360p, duration 8, aspect_ratio 16:9 or 9:16 (about $0.18). Final: 720p (about $0.40 for 8 s).
- Edit an earlier clip: source_videos ["mj_..."], prompt = the change. No duration: output follows the input (max 15 s).
- Reels, TikTok, Shorts: aspect_ratio 9:16. With no reference image, auto means 16:9.
- Look-locked clip: reference_photos [p1..p3] for one character, duration 8-10, 720p.
- Bigger output: skip 4k (about $0.12/s, upscaled); finish at 720p and run Topaz Video Upscale if needed.
- Same take again with one change: pass the same seed (10000-99999).

## Sample prompts
- (source_videos = earlier clip) Change the season to deep winter: snow falling, frost on the windows, breath visible. Keep the people, their motion and the camera exactly the same.
- (source_videos = skateboard clip) Keep everything the same. Add hand-drawn animated motion lines and sparks trailing from the skateboard wheels.
- A cozy ramen shop at night, steam rising from a fresh bowl, neon signs glowing outside the rainy window. Slow push in on the bowl, one continuous shot. Sound: simmering broth and soft city rain. No dialogue. No music.
- Night-market food stall, one continuous shot, warm lantern light. [0-5s] Wide on the stall, steam and sparks, crowd noise. [5-10s] Slow push in as the cook plates noodles. [10-15s] Close-up of the bowl; a hand-painted sign behind it reads "HOT NOODLES". No dialogue.
- (reference_photos = [sneaker]) The sneaker from the first image turns slowly on a matte pedestal, soft key light from the left, shallow depth of field. Keep the logo sharp. Calm ambient music.

## Failure modes and fixes
- Problem: unwanted scene cuts. Fix: "Single continuous shot, no scene cuts."
- Problem: an edit changed more than asked. Fix: one change per job, plus "Keep everything else the same."
- Problem: rejected with 6 references plus a video. Fix: an edit takes at most 5 reference images.
- Problem: rejected with start + end frame over 10 s. Fix: duration 3-10 for two frames.
- Problem: source clip refused. Fix: trim it to 15 s or less; clips of recognizable real people may be blocked.
- Problem: muddled text. Fix: short quoted strings, say where and when they show.

## Pick another model when
- Pick Veo 3.1 instead for the most photoreal dialogue hero shot from scratch.
- Pick Veo 3.1 Fast instead for Veo's native-sound look at a flat price per 8 s clip.
- Pick Seedance 2.5 instead for clips over 15 s, audio references, or multi-shot stories driven by many references.
- Pick Topaz Video Upscale instead to sharpen or enlarge a finished clip without changing it.

## Price
From about $0.022 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
