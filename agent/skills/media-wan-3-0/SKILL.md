---
name: media-wan-3-0
description: Wan 3.0 (Alibaba) video: long takes with native sound, talking avatars from a portrait, good value for drafts and volume.
triggers: \bwan ?3(?:\.0)?\b|\bwan model\b|\btalking (?:avatar|head)\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text, from the model makers' public docs and hands-on prompting practice)
---
# Wan 3.0

Model id: `wan-3.0`. Tool: `video_generate`.

## Best at
- Talking avatars: a portrait (start image) plus a line of speech becomes a speaking, lip-synced clip.
- Long takes (the catalog lists durations up to about 30 s) with native audio and dialogue.
- Good value for drafts and for volume work (many social variants).
- Text-to-video, image-to-video and reference-to-video.

## Inputs and limits (check the catalog for the live values)
- From a few seconds up to about 30 s.
- 480p, 720p, 1080p; 16:9, 9:16, 1:1.
- A start image, reference images; some modes take an audio track (`audio_urls`) to drive speech.

## Prompting tips
- Talking avatar: start_photo = a clear, front-facing portrait with the mouth visible. Prompt the delivery and the words: The man speaks warmly to the camera: "Thanks for joining us. Here's what's new this week." Keep the head movement small.
- Describe the voice: calm, energetic, whispering, accent if needed.
- For long takes, describe the arc: beginning, middle, end, so the clip does not stall.
- Draft at 480p; finals at 720p or 1080p.

## Sample prompts
- (start_photo = founder headshot) She looks into the camera, smiles and says in a friendly, confident voice: "We built this for people who hate paperwork." Small natural nods, office background softly blurred.
- A paper lantern festival on a river at night, lanterns drifting past as the camera floats slowly downstream for the whole take. Warm glow, reflections on the water. Audio: soft crowd murmur, water, a bamboo flute.

## Price
From about $0.05 per second at 480p; higher resolutions cost more. A 30 s take may pass $1: ask first. The tool states the live estimate.
