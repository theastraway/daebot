---
name: media-veo-3-1
description: Veo 3.1 (Google DeepMind) video: cinematic clips with native sound and lip-synced dialogue; Veo 3.1 Fast for drafts.
triggers: \bveo\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text, from the model makers' public docs and hands-on prompting practice)
---
# Veo 3.1 and Veo 3.1 Fast

Model ids: `veo-3.1` (final quality), `veo-3.1-fast` (cheaper, quicker, slightly less detail). Tool: `video_generate`.

## Best at
- Cinematic, photoreal shots with believable light, texture and camera work.
- Native audio in the same pass: ambience, sound effects, music and spoken dialogue with lip sync.
- Following a detailed shot description closely, including camera moves and timing.
- Image-to-video from a start frame, first-and-last-frame transitions, and reference images to hold a character or product.

## Inputs and limits (check the catalog for the live values)
- Short clips: 4, 6 or 8 seconds per shot. Longer pieces are several clips.
- 720p or 1080p; 16:9 or 9:16.
- Up to about 3 reference images; one start image; optional last frame.
- Dialogue must fit the clip: about 15-20 words for 8 seconds.

## Prompting tips
- Structure: shot and lens, subject, action, camera move, setting and light, style, then audio.
- Put dialogue in quotes and name the speaker: A barista in a green apron looks up and says: "Your usual?"
- Describe sound separately: "Audio: espresso machine hiss, low cafe chatter, soft jazz." Say "no music" if you want none.
- To stop on-screen captions, add "no subtitles, no text on screen".
- One camera move per clip. "Slow push in" beats "push in, then orbit, then crane up".
- For a start image, describe only what moves and how the camera moves.

## Sample prompts
- Close-up, 85mm, shallow depth of field. An elderly fisherman mends a net on a wooden dock at dawn, fingers working the knots, then looks up at the camera and smiles. Soft golden backlight, mist on the water. Audio: gulls, gentle waves, rope creaking. He says: "Sea's calm today."
- Wide drone shot gliding over a neon-lit city in heavy rain at night, slowly descending toward a single red umbrella crossing an empty intersection. Photoreal, anamorphic lens flares. Audio: rain, distant traffic, a low synth pad.
- (start_photo = product photo) The bottle rotates slowly on its stand as a soft light sweep crosses the glass; condensation drips. Static camera. Audio: subtle whoosh, no music.

## Price
From about $0.40 per second with sound on Veo 3.1 (an 8 s clip is a few dollars) and about $0.15 per second on Veo 3.1 Fast. Over $1: ask first. The tool states the live estimate.
