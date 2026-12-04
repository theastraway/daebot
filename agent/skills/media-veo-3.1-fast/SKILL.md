---
name: media-veo-3.1-fast
description: Veo 3.1 Fast (Google) video: fast drafts with sound; reference-guided characters; social clips.
triggers: \bveo ?3(?:\.1)? ?fast\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Veo 3.1 Fast

Model id: `veo-3.1-fast`. Tool: `video_generate`. Made by Google.

## Best at
- Veo look and native sound (dialogue with lip sync, effects, ambience) at about a quarter of Veo 3.1's price: drafts, social clips, many variations.
- Reference-to-video: 1-3 reference_photos hold a character, product or setting in a new scene. Full Veo 3.1 here cannot.
- Animating a still or bridging two stills (start_photo, end_photo).
- Native 9:16 vertical for Reels, TikTok and Shorts.

## Weak at / avoid for
- Slightly less detail and polish than Veo 3.1 in complex scenes; use Veo 3.1 for the hero final.
- References only at duration 8 and as reference_photos; references and frames cannot be mixed in one job.
- Short clips (4, 6, 8 s), only 16:9 or 9:16.
- Small on-screen text and logos are unreliable; add exact type in an edit afterward.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,000 characters.
- Images (start/end frames or references): up to 3.
- Images used as: first/last frames or references.
- Duration: 4, 6, 8 s (default 8).
- Aspect ratios: 16:9, 9:16, auto (default 16:9).
- Resolutions: 720p, 1080p, 4k (default 720p).
- Sound: native, always on.

## How it reads prompts
- Same grammar as Veo 3.1: shot and lens, subject, action, setting, light and style, then audio sentences. Write it so the same prompt can go to veo-3.1 for the final.
- With reference_photos, name each by role and order: "Using the woman from the first image, the jacket from the second and the cafe from the third, a medium shot of her...". Then spend the words on action and camera, not on re-describing looks.
- Pass references as reference_photos (or reference_image_urls), never start_photo: two images as start/end go in as frames, not references.
- Dialogue: speaker + quoted line: She says: "Order's up!" Keep it to one breath. Effects as "SFX: ...", background as "Ambient noise: ...".
- Several beats in one clip: timestamp lines [00:00-00:02] ... [00:06-00:08], restating the subject each time.
- No negative_prompt: describe what you want, and add "No subtitles, no on-screen text." when people speak.
- With a start_photo, describe only motion, camera and sound; the image sets the look.

## Settings recipes
- Draft: model veo-3.1-fast, resolution 720p, duration 8, aspect_ratio 9:16 or 16:9. About $0.34; 1080p is about $0.36, so use 1080p for anything that ships.
- Price is flat per clip: 4 or 6 s saves nothing. Use 8 unless the edit needs a shorter beat.
- Character or product in a new scene: reference_photos [p1, p2, p3] (1-3), duration 8, aspect_ratio 9:16 or 16:9 (not auto).
- UGC-style ad: 9:16, 1080p, 8 s, handheld phone look, one spoken line to camera.
- 4k costs about $1.01 here: skip it unless asked. Make the approved final on Veo 3.1 (about $1.43 at 1080p) only when the user wants more polish.

## Sample prompts
- Medium shot in a busy restaurant kitchen: a chef flips a pan of vegetables, flames leap, he grins at the camera and says: "Order up!" Warm tungsten light, steam. SFX: sizzling, clattering pans. No subtitles.
- (reference_photos = [character, jacket, cafe]; duration 8) Using the woman from the first image wearing the jacket from the second, inside the cafe from the third: she pushes the door open, shakes rain off and smiles at the barista. Slow dolly in. Ambient noise: rain, espresso machine.
- (reference_photos = [presenter, bottle]; duration 8; aspect 9:16) Handheld selfie-style video: the presenter from the first image holds the bottle from the second next to her face and says: "Three weeks in, my hair has never felt this soft." Bright bathroom light. No subtitles.
- (start_photo = mascot illustration) The mascot waves hello, then runs toward the camera across a sunny beach. Bright 3D animation look. SFX: waves, a cheerful whistle.

## Failure modes and fixes
- Problem: refused with references at 4 or 6 s. Fix: duration 8 is the only length for references.
- Problem: two photos were used as first and last frame instead of references. Fix: pass them in reference_photos, not start_photo/end_photo.
- Problem: refs ignored or blended (two people merge). Fix: name each reference by order and role, give each a distinct action, keep to 2-3 refs.
- Problem: captions appear with dialogue. Fix: add "No subtitles, no on-screen text."
- Problem: label or logo garbled. Fix: frame the product larger, keep text out of motion, or fix the text in a still edit first.

## Pick another model when
- Pick Veo 3.1 instead for the final hero shot when detail matters and the user accepts about $1.40 a clip.
- Pick Seedance 2.5 instead for more than 3 references, audio references, or clips longer than 8 s.
- Pick Kling 4.0 instead when a product must stay close to up to 10 reference photos.
- Pick Gemini Omni Flash 1.2 instead for up to 6 references with 3-15 s length at a per-second price.

## Price
From about $0.34 per clip at the cheapest setting (Flat price per clip, by resolution). Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
