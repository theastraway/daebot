---
name: media-kling-avatar-pro
description: Kling Avatar Pro (Kling) video: 1080p talking avatar; prompted expression and camera.
triggers: \bkling avatar\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Kling Avatar Pro

Model id: `kling-avatar-pro`. Tool: `video_generate`. Made by Kling.

## Best at
- A talking or singing video from one portrait (start_photo) and one voice or song track (audio_urls), at 1080p.
- Lip sync that follows the audio, with facial detail and smoother mouth motion than the standard tier.
- Long pieces: the clip runs as long as the audio, up to 5 minutes.
- Prompted acting: expression, gestures and a simple camera move on top of the speech.
- Works on realistic people, illustrated and stylized characters; speech in English, Chinese, Japanese, Korean and other languages follows the audio.

## Weak at / avoid for
- It cannot write or voice the script: bring the audio (record it or make it with a voice tool first).
- One person, one fixed scene: the background and outfit come from the photo; no cuts, no scene changes.
- Cost grows with audio length: about $0.11 per second, so a 60 s track is about $6.80.
- Big body motion and walking are not its strength; it is a presenter, not an actor in a scene.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Images (start/end frames or references): 1 to 1.
- Audio tracks: 1 to 1.
- Duration: 1 to 300 s (default 15), follows the input.
- Sound: native, always on.

## How it reads prompts
- The words come from the audio. The prompt only directs the performance: emotion, gestures, gaze and camera. A prompt is required, so always write one.
- Keep it short and concrete, one or two sentences: "Smiling warmly at the camera, she gently touches her necklace, calm and confident."
- Match the prompt to the audio's mood. An angry voice with a "cheerful smile" prompt looks wrong; let the audio lead.
- Sequence gestures in order: "raises his hand to adjust his glasses, then points at the camera".
- Camera: one simple move or none: "slow push in toward the face", "subtle handheld", "static".
- The photo is the first frame: pick a clear, front-facing, well-lit portrait, head and shoulders or waist up, mouth visible, at the framing you want in the video.

## Settings recipes
- Presenter or explainer: start_photo = head-and-shoulders portrait, audio_urls = voiceover (https), prompt = delivery + gentle push in. Duration does not matter; it follows the audio.
- Test before a long piece: run the first 10-15 s of the audio first (about $1.10-1.70), then the full track once the look is approved.
- Vertical social clip: give a 9:16 portrait; the output follows the photo's shape (there is no aspect setting).
- Song or rap: pass the vocal track; ask for rhythm in the prompt ("nods to the beat, expressive face"). A clean vocal syncs better than a full mix.

## Sample prompts
- (start_photo = teacher holding a seed packet, audio_urls = lesson voiceover) Patient and gentle as she explains, occasionally glancing at the packet in her hand, keeps a soft smile, natural head movement. Static camera.
- (start_photo = man in glasses at a desk, audio_urls = heated rant) He is visibly annoyed in face and body: raises a hand to push up his glasses, then jabs a finger toward the camera. Subtle handheld.
- (start_photo = podcast host at a microphone, audio_urls = episode intro) Speaks naturally into the microphone, relaxed eyebrows, small nods, occasional glance at notes. Slow push in toward her face.
- (start_photo = illustrated fox character, audio_urls = short sung jingle) Sings with bright eyes and a big smile, ears twitching, sways side to side with the rhythm. Camera static.

## Failure modes and fixes
- Problem: mouth out of sync or mumbling. Fix: clean speech without music under it; a front-facing photo with the mouth clearly visible.
- Problem: face warps when the head turns. Fix: ask for small head movements; avoid profile or tilted photos.
- Problem: stiff or flat delivery. Fix: name the emotion and one or two gestures; check the audio itself has energy.
- Problem: hands or props distort. Fix: frame the photo so hands are out of shot or still; leave gestures out of the prompt.
- Problem: too costly for a long script. Fix: test a short cut first; for very long talks OmniHuman 2.0 is an option.

## Pick another model when
- Pick OmniHuman 2.0 instead for a cheaper avatar (about $0.08/s) from the same photo and track.
- Pick Kling 4.0 or Veo 3.1 instead when the person should act in a scene and the words can go in the prompt (no audio file).
- Pick Kling 3.0 with audio true instead for a short spoken line from a start photo with movement beyond talking.

## Price
From about $0.11 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
