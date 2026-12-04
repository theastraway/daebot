---
name: media-kling-4.0
description: Kling 4.0 (Kling) video: character and product consistency from references; up to 30 s; 4k.
triggers: \bkling ?4(?:\.0)?\b(?! ?image)
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Kling 4.0

Model id: `kling-4.0`. Tool: `video_generate`. Made by Kling.

## Best at
- Reference-driven video: up to 10 images and 5 videos steer one job (character, product, outfit, scene, style, camera motion).
- Long native takes, 3 to 30 s, with automatic multi-shot cutting and pacing inside one clip.
- Native stereo sound: dialogue with lip sync, ambience, effects, music.
- Fast action and complex camera moves with steadier faces than Kling 3.0.
- On-screen text, logos and multilingual captions that stay legible through camera moves.

## Weak at / avoid for
- No true start or end frame here: images are references, so the opening frame is close but not pixel-exact. For exact frames use Kling 3.0.
- Expensive: about $0.16/s at 720p, $0.24/s at 1080p, $0.55/s at 4k; a reference video raises the rate. A 10 s 1080p clip is about $2.40.
- Sound is always on (no audio switch).
- 4k is slow and fails rather than falling back to 1080p.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 8,000 characters.
- Images (start/end frames or references): up to 10.
- Videos: up to 5.
- Images used as: references.
- Duration: 3 to 30 s (default 5).
- Aspect ratios: auto, 16:9, 9:16, 1:1, 21:9, 4:3, 3:4.
- Resolutions: 720p, 1080p, 4k (default 720p).
- Sound: native, always on.

## How it reads prompts
- Cite every reference in the prompt as @image_1, @image_2 ... in the order of reference_photos, and @video_1 ... for source_videos/video_urls. Exactly that spelling: lowercase, underscore. @Image1 is not a declared name and the job is rejected. With no tag, MIND appends "References: @image_1 ..." and roles are guessed.
- Open with asset roles, one job per asset: "@image_1 is the woman: keep her face, hair and green coat. @image_2 is the kitchen: keep its layout and window light. Use @video_1 only for camera path and pacing." Then the action.
- Order after the roles: overall look (scene, style, light), then the events in time order (use beats like "0-3s: ... 3-7s: ..." for long clips), then a separate Audio line.
- It cuts shots on its own. Want one take: "one continuous shot, no cuts". Want cuts: "Shot 1 (wide): ... Shot 2 (close-up): ...".
- Dialogue in quotes, in the language you want spoken, with who says it and how: The old man (gravelly, slow) says: "Not today." Add: "Only one person speaks at a time."
- Concrete beats vague: "hard side light, background two stops darker", not "premium cinematic". Say what should happen; the only negatives worth adding are "no subtitles" and "no background music".
- No @ signs except asset tags: an email address or handle in the prompt is read as a missing asset. A tag must not run into letters: write "@image_1's" or "@image_1 coat", never "@image_1s".

## Settings recipes
- Draft: 720p, 5 s (about $0.80). Final: 1080p, 8-10 s (about $1.90-2.40). 4k only when asked.
- Always set aspect_ratio when you pass references; left out, it follows the references. 9:16 for Reels/TikTok/Shorts, 16:9 for YouTube, 1:1 feed, 21:9 banner.
- Product ad: 2-4 clean product photos (front, side, detail), one @image tag each, 8 s, 1080p.
- Copy a camera move: an earlier clip (source_videos) or a 3-30 s link as @video_1 "only for camera path and timing"; clips together stay under 30 s.

## Sample prompts
- (reference_photos = sneaker front, side, sole; duration 8; aspect_ratio 9:16) @image_1, @image_2 and @image_3 show the same running shoe: keep its shape, colors and logo exactly. One continuous shot: the shoe rests on wet black asphalt at night, a slow orbit circles it while rain beads on the upper and a passing car's headlights sweep across it. Audio: rain, low synth pulse.
- (reference_photos = chef portrait, kitchen; duration 10) @image_1 is the chef: keep her face, grey hair and white jacket. @image_2 is the kitchen: keep its layout. 0-4s: wide, she plates a dish under the pass lamp. 4-7s: close-up on her hands placing a herb. 7-10s: she looks up and says, warmly: "Service." Audio: pans sizzling, kitchen chatter. No subtitles.
- (no references; duration 15; aspect_ratio 16:9) Shot 1 (wide, dusk): two old friends spot each other across a rainy train platform. Shot 2 (medium, handheld): they hug, laughing. Shot 3 (close-up): the taller man says, voice cracking: "You haven't changed a bit." Warm film look, soft grain. Audio: train announcements, rain on the roof.
- (source_videos = earlier drone clip; reference_photos = cabin photo) Use @video_1 only for camera path, speed and framing. @image_1 is the cabin: keep its timber walls and red door. The camera rises over a snowy pine forest and glides down to the cabin at blue hour, smoke from the chimney. Audio: wind, distant birds, no background music.

## Failure modes and fixes
- Problem: "parameter error" right away. Fix: an @ tag that has no asset (@Image1, @image_3 with two photos, an email). Use @image_N/@video_N matching the order you passed.
- Problem: details from the wrong reference. Fix: one role per asset; say what to take from each and what to ignore.
- Problem: face or product drifts. Fix: a keep line for face, wardrobe and proportions; shorter clip; fewer, cleaner references.
- Problem: opening does not match the photo. Fix: references are not frames; use Kling 3.0 with start_photo, or trim the first second.
- Problem: unwanted cuts or subtitles. Fix: "one continuous shot, no cuts, no subtitles".

## Pick another model when
- Pick Kling 3.0 instead when the clip must start (and end) on exact stills, or for a cheaper shot with sound off.
- Pick Seedance 2.5 instead when the job also needs audio references (music or a voice track to follow); Seedance 2.5 Flash for cheap drafts.
- Pick Veo 3.1 instead for a short photoreal hero shot with dialogue when no references are needed.
- Pick Gemini Omni Flash 1.2 instead to edit an existing clip by instruction while keeping the rest of it.

## Price
From about $0.16 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
