---
name: media-omnihuman-2.0
description: OmniHuman 2.0 (ByteDance) video: talking avatar from one photo and an audio track; lip sync up to 5 minutes.
triggers: \bomnihuman\b|\btalking (?:avatar|head|photo)\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# OmniHuman 2.0

Model id: `omnihuman-2.0`. Tool: `video_generate`. Made by ByteDance.

## Best at
- One photo plus one voice track becomes a talking or singing performance up to 300 s in a single take: lips, face, head, hands and body follow the audio.
- Long explainers, course intros and spokesperson clips at about $0.08 per second (60 s is about $4.70).
- Prompt control of gesture, posture, camera move and small interactions (lean on the desk, lift a mug), not just the mouth.
- Reads rhythm and meaning in the audio: pauses, emphasis and the beat of a song drive the performance.

## Weak at / avoid for
- 720p output, no resolution or aspect control: the frame follows the photo. Use an upscale step or Kling Avatar Pro for 1080p.
- One audio track: no separate voices routed to different people.
- Close-ups can show teeth artifacts and loose mouth shapes on some vowels; demos can look more intense than a normal delivery.
- The photo is the whole set: it does not change wardrobe or location. Fix those in the image first.

## Inputs and limits (the live catalog wins if it differs)
- Prompt optional (up to 300 characters).
- Images (start/end frames or references): 1 to 1.
- Audio tracks: 1 to 1.
- Duration: 4 to 300 s (default 15), follows the input.
- Sound: native, always on.

## How it reads prompts
- Needs exactly one photo (start_photo or reference_photos [p1]) and one voice track in audio_urls (mp3 or wav, 4-300 s, under 15 MB). Output length follows the audio; duration only sizes the estimate.
- The prompt is optional, max 300 characters. Write behavior, not identity: the photo already holds the face, clothes and room.
- Order that works: camera, emotion, speaking state, then actions in sequence. "Slow push in. Warm and confident, speaks to camera, open hand on key points, then a small nod."
- Match the prompt's mood to the voice. Say "sings" for a song and "listens" for silent stretches.
- Group photo: say who speaks and who reacts, with positions: "the woman on the left talks, the man on the right nods".
- Prompt languages: English, Chinese, Japanese, Korean, Spanish, Indonesian.

## Settings recipes
- Talking head: chest-up photo, face lit and unblocked, mouth closed; clean voice with no music bed; duration = audio length. 30 s is about $2.35.
- Reels or Shorts: make or crop the photo to 9:16 first (image model, then start_photo), because the video keeps its shape.
- Five-minute lesson: one 300 s track is about $23.50. Confirm, or split into 60 s chapters to retry cheaply.
- Music clip: the song in audio_urls, prompt "sings with feeling, sways to the beat, slow orbit".
- Photo rules: 300-6000 px per side, width/height between 0.4 and 2.5.

## Sample prompts
- (start_photo = founder headshot, audio_urls = recorded intro) Slow push in. Friendly and confident, speaks to camera, small natural nods, open hand on key points, smiles at the end.
- (start_photo = presenter at a counter, audio_urls = product voiceover) Locked-off medium shot. Relaxed and upbeat, she talks to camera, picks up the mug on the second sentence and holds it toward the lens.
- (start_photo = illustrated fox character, audio_urls = song) Gentle handheld drift. The fox sings with joy, sways to the rhythm, ears bouncing, eyes closing on the long notes.
- (start_photo = two hosts on a sofa, audio_urls = one host's answer) Static wide shot. The man on the left speaks calmly with small gestures; the woman on the right listens, nods and smiles.

## Failure modes and fixes
- Problem: stiff or barely moving body. Fix: add sequential actions and a camera move to the prompt; use audio with real pauses and emphasis.
- Problem: expression fights the voice. Fix: describe the same emotion the audio carries.
- Problem: mouth looks wrong in tight close-ups. Fix: use a chest-up photo rather than a face-only crop.
- Problem: job refused. Fix: audio must be mp3/wav, 4-300 s, under 15 MB; one photo only, within the size and ratio limits.

## Pick another model when
- Pick Kling Avatar Pro instead for a 1080p talking head and a longer, more detailed prompt.
- Pick Seedance 2.5 instead when the speaker must move through a generated scene with cuts (voice in audio_urls, under 30 s).
- Pick Veo 3.1 instead for a short spoken line written as text, with no recorded audio.

## Price
From about $0.078 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
