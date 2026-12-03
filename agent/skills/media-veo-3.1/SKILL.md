---
name: media-veo-3.1
description: Veo 3.1 (Google) video: cinematic shots; native dialogue and sound; highest realism.
triggers: \bveo(?: ?3(?:\.1)?)?(?![\d.]| ?3| ?fast)
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Veo 3.1

Model id: `veo-3.1`. Tool: `video_generate`. Made by Google.

## Best at
- Cinematic, photoreal shots with believable light, texture and camera work.
- Native sound in the same pass: ambience, effects, music and spoken dialogue with lip sync.
- Following a detailed shot description closely, including camera moves and timing.
- First-and-last-frame transitions (start_photo + end_photo).

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,000 characters.
- Images (start/end frames or references): up to 2.
- Images used as: first/last frames.
- Duration: 4, 6, 8 s (default 8).
- Aspect ratios: 16:9, 9:16, auto (default 16:9).
- Resolutions: 720p, 1080p, 4k (default 720p).
- Sound: native, always on.

## Prompting tips
- Structure: shot and lens, subject, action, camera move, setting and light, style, then audio.
- Dialogue in quotes with the speaker named: A barista looks up and says: "Your usual?" About 15-20 words fit 8 seconds.
- Describe sound on its own line: "Audio: espresso hiss, low cafe chatter, soft jazz." Say "no music" when you want none.
- Add "no subtitles, no on-screen text" to keep captions out.
- One camera move per clip. With a start frame, describe only what moves.
- It takes frames, not reference images: for a character from references use Veo 3.1 Fast or Seedance 2.5.

## Sample prompts
- Close-up, 85mm, shallow depth of field. An old fisherman mends a net on a wooden dock at dawn, then looks up and smiles. Soft golden backlight, mist on the water. Audio: gulls, gentle waves. He says: "Sea's calm today."
- Wide drone shot gliding over a neon city in heavy rain at night, slowly descending toward a single red umbrella crossing an empty street. Photoreal, anamorphic flares. Audio: rain, distant traffic, low synth pad.

## Price
From about $1.40 per clip at the cheapest setting (Flat price per clip, by resolution). Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
