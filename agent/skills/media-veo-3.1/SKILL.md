---
name: media-veo-3.1
description: Veo 3.1 (Google) video: cinematic shots; native dialogue and sound; highest realism.
triggers: \bveo(?: ?3(?:\.1)?)?(?![\d.]| ?3| ?fast)
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Veo 3.1

Model id: `veo-3.1`. Tool: `video_generate`. Made by Google.

## Best at
- Photoreal, cinematic hero shots: believable skin, fabric, light falloff and lens behavior; the top Veo tier.
- Native sound made in the same pass: dialogue with lip sync (several speakers), timed sound effects, ambience and score.
- Following a dense shot description closely: framing, lens, camera move, lighting, period and film look.
- Animating a still (start_photo) or bridging two stills (start_photo + end_photo): transitions, reveals, morphs, arc shots.
- Several timed beats or cuts inside one 8 s clip with timestamp prompting.

## Weak at / avoid for
- No reference images here: it takes only frames. To hold a character or product from photos, use Veo 3.1 Fast (references) or animate an approved still with start_photo.
- Short clips only (4, 6 or 8 s) and only 16:9 or 9:16: no square or 4:5.
- Expensive per try: a flat price per clip, so iterate on Veo 3.1 Fast and spend here only on the approved final.
- May burn the spoken line in as captions unless told not to; small on-screen text is unreliable.
- Sound is always on; it may be muted on sensitive scenes (for example with children).

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,000 characters.
- Images (start/end frames or references): up to 2.
- Images used as: first/last frames.
- Duration: 4, 6, 8 s (default 8).
- Aspect ratios: 16:9, 9:16, auto (default 16:9).
- Resolutions: 720p, 1080p, 4k (default 720p).
- Sound: native, always on.

## How it reads prompts
- Google's formula, in this order: cinematography (shot, lens, move) + subject + action + context (place, time, weather) + style and ambiance (light, mood, film stock). One rich paragraph, about 60-150 words.
- Use real film language: wide, medium, close-up, extreme close-up, over-the-shoulder, POV, low angle; dolly, tracking, crane, aerial, arc, whip pan, slow push in; shallow depth of field, 85mm, wide-angle, rack focus.
- Audio in separate sentences after the visuals. Dialogue: name the speaker and quote the line: The detective says in a weary voice: "You had to walk into mine." About 15-20 words fit 8 s. Effects: "SFX: thunder cracks in the distance." Bed: "Ambient noise: low hum of a ship's bridge."
- Timestamp prompting for several beats in one clip, one line each: [00:00-00:02] shot + action, [00:02-00:04] ..., ending at the clip length. Repeat the character description in each line.
- There is no negative_prompt here. Describe the wanted state instead of negating ("an empty desert road, no buildings or signs"). For captions add "No subtitles, no on-screen text."
- start_photo: the image fixes look, subject and framing; describe only what moves, the camera and the sound. With end_photo too, describe the path between them ("a smooth 180-degree arc from the front of the singer to behind her").
- Pick aspect_ratio explicitly. "auto" center-crops to whichever of 16:9 or 9:16 the start image is closer to.

## Settings recipes
- Final hero shot: duration 8, resolution 1080p, aspect_ratio 16:9. 1080p costs only cents more than 720p (about $1.43 vs $1.40), so default finals to 1080p.
- Duration does not change the price (flat per clip): use 8 unless the edit needs a 4 or 6 s beat.
- Reels, TikTok, Shorts: aspect_ratio 9:16 (native vertical, no reframing), 1080p, 8 s with the hook in the first 2 s.
- 4k (about $2.07) only when the user asks for it or it goes to a big screen.
- Draft the same prompt on Veo 3.1 Fast (about $0.34 at 720p) and switch model to veo-3.1 only once the user approves. Over $1: ask first, as the tool requires.

## Sample prompts
- Medium shot, a tired office worker rubs his temples in front of a bulky 1980s computer in a cluttered office late at night. Harsh fluorescent overheads and the green glow of a monochrome monitor. Shot like 1980s color film, slightly grainy. Ambient noise: buzzing tube lights, a distant photocopier. No subtitles.
- Crane shot starting low on a lone hiker, rising high above to reveal she stands at the edge of a vast mist-filled canyon at sunrise. Epic, awe-struck, soft morning light. SFX: wind gusts. A slow orchestral swell.
- (start_photo = singer on stage, end_photo = view from behind her toward the crowd) The camera makes one smooth 180-degree arc around the singer, ending on the view from behind her. She sings: "I can see a million stars." Crowd roar rises.
- [00:00-00:03] Medium shot from behind an explorer in a leather satchel pushing aside a jungle vine. [00:03-00:05] Reverse shot of her freckled face, awed. SFX: rustling leaves, bird calls. [00:05-00:08] Wide high-angle crane shot revealing her small in a ruined temple. Gentle orchestral score.

## Failure modes and fixes
- Problem: the spoken line appears as subtitles. Fix: end the prompt with "No subtitles, no on-screen text."
- Problem: dialogue rushed, cut off or lips out of sync. Fix: shorten to one breath (under about 20 words for 8 s), one speaker per line, name who says it.
- Problem: "no X" prompts add X. Fix: describe the positive state ("a clear sky") rather than "no clouds".
- Problem: the character drifts or morphs between beats. Fix: restate the key look in every timestamp line, or anchor with start_photo; for photo-locked identity use Veo 3.1 Fast references.
- Problem: unwanted music. Fix: write the bed you want ("only ambient street noise, no music").

## Pick another model when
- Pick Veo 3.1 Fast instead for drafts, social volume, or a character/product held from up to 3 reference photos.
- Pick Seedance 2.5 instead for clips longer than 8 s, multi-shot stories, or square and 21:9 output.
- Pick Kling 4.0 instead when a product must stay close to many reference photos, up to 30 s.
- Pick Gemini Omni Flash 1.2 instead to change an existing clip rather than make a new one.

## Price
From about $1.40 per clip at the cheapest setting (Flat price per clip, by resolution). Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
