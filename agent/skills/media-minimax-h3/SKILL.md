---
name: media-minimax-h3
description: MiniMax H3 (MiniMax) video: expressive human motion; 2k output.
triggers: \b(?:minimax|hailuo)\b(?! ?h3 ?image)
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# MiniMax H3

Model id: `minimax-h3`. Tool: `video_generate`. Made by MiniMax.

## Best at
- Expressive human acting: faces, gestures, dance, sport; the Hailuo line (H3 is Hailuo 3.0).
- Native stereo sound in every clip: dialogue, effects, ambience, music from the prompt.
- 2k output by default (24 fps), 4 to 15 s in whole seconds.
- First frame, last frame or both: animate posters, key art, UI mockups and before/after transitions.
- Timed beats inside one clip ([0-3s] ... [3-6s] ...) with natural camera language.

## Weak at / avoid for
- Sound cannot be turned off here; strip or replace it in editing if the user brings music.
- No references, seed or negative prompt in Daebot: only text or start/end frames.
- 15 s max; longer pieces mean chaining clips from the last frame.
- Small faces in wide shots drift; very fast motion smears.
- With a start frame, aspect_ratio is ignored: output follows the image (image sides 0.4 to 2.5 ratio).

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 7,000 characters.
- Images (start/end frames or references): up to 2.
- Images used as: first/last frames.
- Duration: 4 to 15 s (default 6).
- Aspect ratios: 21:9, 16:9, 4:3, 1:1, 3:4, 9:16 (default 16:9).
- Resolutions: 768p, 2k (default 2k).
- Sound: native, always on.

## How it reads prompts
- Open with length and shape, then the scene: "8 s, 9:16. A street dancer on a rooftop at dusk..." Then timeline, camera, sound, limits.
- Timeline as timed beats: "[0-3s] she steps forward... [3-6s] she spins...". Describe each action as start, movement, end.
- Keep subject motion and camera motion in separate sentences: "She walks toward us. The camera tracks backward at the same pace, waist-up."
- Camera in film terms: push in, dolly, track left, pan right, rack focus, handheld, locked-off, whip pan, overhead. Bracket commands like [Pan left] are older Hailuo syntax, not needed.
- Sound in layers: dialogue in quotes with the speaker (He says: "We made it."), effects tied to a beat ([4s] glass shatters), ambience, and music by instruments.
- Write "no music", "no dialogue" or "no on-screen text" to keep them out.
- With start_photo/end_photo: describe the motion between them and what must stay fixed ("keep the white border and the logo still").

## Settings recipes
- Draft: resolution 768p, duration 6 (about $0.27). Final: 2k (about $0.073/s; 10 s about $0.73).
- Reels/TikTok/Shorts text-to-video: aspect_ratio 9:16, 2k, 8-10 s. YouTube: 16:9. Cinematic banner: 21:9.
- Animate a still: start_photo only, 6 s, 2k; shape the photo first, since output follows its ratio.
- Transition: start_photo + end_photo (before/after, day/night), 5-6 s.
- 15 s at 2k is about $1.09: ask first, or draft at 768p.

## Sample prompts
- 8 s, 16:9. Close-up of a young violinist on a dim stage under one spotlight. [0-3s] she closes her eyes and draws a long note. [3-8s] she sways into it, a tear catching the light. Slow push in. Sound: the violin alone, faint hall reverb, no dialogue.
- 6 s, 9:16. A golden retriever sprints down a wooden dock and leaps into a lake; slow motion as it hits the water, spray in a wide arc. Camera low at water level, locked-off. Sound: paws on planks, big splash, birds.
- (start_photo = poster art; duration 6) Animate the poster: the headline slides down into place, the figure turns toward camera, dust drifts in the light. Keep the border and layout fixed. Soft whoosh, low synth swell. No other text.
- 10 s, 16:9. Medium shot, a chef in a busy kitchen tastes a sauce, frowns, then grins. [0-4s] she lifts the spoon. [4-7s] she frowns. [7-10s] she grins and says: "Now it's ready." Handheld. Sound: sizzling pans, clatter.

## Failure modes and fixes
- Problem: the identity changes in a wide shot. Fix: medium or close-up for the key beats.
- Problem: fast action turns to mush. Fix: slow it, or split it into two beats.
- Problem: unwanted music or speech. Fix: say "no music" / "no dialogue"; sound itself cannot be switched off here.
- Problem: wrong framing from a start frame. Fix: crop or regenerate the still in the target ratio first.
- Problem: camera and subject moves blur together. Fix: separate sentences for each.

## Pick another model when
- Pick Wan 3.0 instead for references (images, video, voice), clips up to 30 s, or a silent clip (audio false).
- Pick Kling 3.0 instead for first/last frame control with sound you can switch off, up to 4k.
- Pick Veo 3.1 Fast instead for realistic dialogue drafts with reference images.
- Pick Seedance 2.5 instead for multi-shot stories steered by many references.

## Price
From about $0.045 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
