---
name: media-ltx-2.5-pro
description: LTX 2.5 Pro (Lightricks) video: spoken dialogue from quoted text; 1080p with native sound.
triggers: \bltx\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# LTX 2.5 Pro

Model id: `ltx-2.5-pro`. Tool: `video_generate`. Made by Lightricks.

## Best at
- Sound always on: dialogue from quoted text (any language, spoken as written), effects and ambience made in one pass with the picture.
- Finer faces, textures and short on-screen text than LTX 2.5 Fast; cinematic single-subject scenes with clear camera language.
- Screenplay-style scenes: a few lines of dialogue with action beats between them, timed as written.
- Short multi-shot scenes (2-4 shots) written as one paragraph with the cuts named in prose.
- Sharp 1080p by default; a seed for repeatable variations.

## Weak at / avoid for
- Only 6, 8 or 10 s and 720p or 1080p. No end frame, no reference images, no audio input, no silent mode.
- Exact spelling and frame-to-frame text consistency are not guaranteed; composite titles and logos in post.
- Chaotic, physics-heavy action smears; plausible everyday motion is reliable.
- Crowded frames with many characters, or mixed light sources, lower quality.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Images (start/end frames or references): up to 1.
- Duration: 6, 8, 10 s (default 10).
- Aspect ratios: 16:9, 9:16, 1:1, 3:2, 2:3 (default 16:9).
- Resolutions: 720p, 1080p (default 1080p).
- Sound: native, always on.
- Also takes: seed.

## How it reads prompts
- One flowing paragraph in present tense, not a shot list or tag soup. Cover six things: shot, scene (light, palette, texture), action, character, camera, audio. Aim for 4-8 sentences for one take.
- Give every sentence a verb that does something (walks, turns, exhales). Show emotion with physical cues: "her shoulders drop and she exhales", not "she is relieved".
- Keep camera and subject motion in separate clauses, and say how the subject looks after the move: "the camera pans right, revealing the crowd behind her".
- Dialogue in quotes with speaker and delivery: He leans in and whispers: "Not here." Name language or accent when it matters. Beats you want must be written ("a beat of silence").
- Sound in plain sentences: ambient bed, effects tied to the action, and "no music" if the user will add a soundtrack. Audio cannot be switched off.
- Multi-shot: write the cuts in prose ("A hard cut to a close-up of..."), re-identify each person at every cut, and say whether music or dialogue carries across.
- With start_photo, the image is the first frame and sets the aspect ratio (aspect_ratio is ignored; ratios past 3:1 get capped). Describe what moves next; stay single-take.
- Do not paste prompts written for Kling or Seedance unchanged; their tag and shot-list syntax underperforms here. No negative_prompt.

## Settings recipes
- Spokesperson or line reading: 16:9 or 9:16, duration 8, 1080p (about $0.91). About 15-20 spoken words fit 8 s.
- Draft: 720p, duration 6 (about $0.48). Final: same prompt and seed at 1080p.
- Short dialogue scene with two exchanges: duration 10, 1080p (about $1.14: ask first).
- Animate a still with sound: start_photo = the image, duration 6, 720p for a test.
- Social vertical: aspect_ratio 9:16; feed: 1:1; photo framing: 3:2 or 2:3. No 4:5 or 21:9.

## Sample prompts
- A street cook at a crowded night market flips noodles in a flaming wok beneath a glowing red sign. Medium shot, the camera slowly pushes in. Oil sizzles and the crowd chatters. He looks up, grins and says: "Fresh noodles, coming right up!"
- (start_photo = steam train at a misty platform) The locomotive slowly pulls away, red wheels turning as thick steam rolls over the wet stones. The camera holds still. A long whistle blows, then rhythmic chugging and birdsong from the misty forest.
- EXT. HARBOR - DAWN. A weathered fisherman in a yellow slicker coils rope on a wooden dock, gulls wheeling overhead. He glances at the sky and mutters: "Storm by noon." A beat. The camera tilts up to dark clouds rolling in. Wind, creaking boards, distant bell buoy, no music.
- A wide shot of a rainy intersection at dusk, neon reflected on wet asphalt; a young woman in a yellow raincoat walks toward camera. A hard cut to a close-up under her hood, rain catching the neon, the synth score continuing across the cut. She says quietly: "He's late."

## Failure modes and fixes
- Problem: the result looks like a moving still. Fix: add action verbs moment to moment and a named camera move.
- Problem: dialogue rushed or clipped. Fix: fewer words, or duration 10; put the pauses you want in the prompt.
- Problem: unwanted music under the dialogue. Fix: add "no music, only room tone and the voices".
- Problem: muddy or inconsistent light. Fix: one light source and one direction per shot.
- Problem: misspelled sign. Fix: keep text to one or two short words, prominent, or add it in post.

## Pick another model when
- Pick Veo 3.1 instead for the best photoreal hero shot with dialogue, when budget allows.
- Pick PixVerse V6 Max instead for cheap clips where sound is optional or longer than 10 s.
- Pick OmniHuman 2.0 instead when the voice is an existing recording.
- Pick Seedance 2.5 instead for numbered multi-shot stories with references.

## Price
From about $0.081 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
