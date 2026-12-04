---
name: media-seedance-2.5-flash
description: Seedance 2.5 Flash (ByteDance) video: fast, lower-cost Seedance; drafts and iterations.
triggers: \bseedance ?2?(?:\.5)? ?flash\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Seedance 2.5 Flash

Model id: `seedance-2.5-flash`. Tool: `video_generate`. Made by ByteDance.

## Best at
- Same Seedance 2.5 prompting, references and native sound, about a third cheaper: $0.10/s at 480p, $0.23/s at 720p.
- Drafting a Seedance 2.5 final: test timing, shot order, reference mapping and dialogue before paying for 1080p or 4k.
- Social clips at 720p up to 30 s with multi-shot cuts, timestamps and lip-synced dialogue.
- Up to 10 images, 5 videos and 5 audio clips per job; audio-only references (a voice or song with no image) work.

## Weak at / avoid for
- 480p and 720p only. For 1080p or 4k, re-run the prompt on Seedance 2.5.
- start_photo / end_photo jobs must use aspect_ratio auto (the photo sets the shape); a fixed ratio is refused.
- Reference audio must be mp3 or wav (2-30 s each, 30 s total); reference clips mp4 or mov, 2-30 s, 30 s total.
- Shares the family quirks: misspelled on-screen text, unwanted subtitles or music. Editing a clip is not reachable here.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,480 characters.
- Images (start/end frames or references): up to 10.
- Videos: up to 5.
- Audio tracks: up to 5.
- Images used as: first/last frames or references.
- Duration: 4 to 30 s (default 5).
- Aspect ratios: 16:9, 9:16, 1:1, 4:3, 3:4, 21:9, auto (default auto).
- Resolutions: 480p, 720p (default 720p).
- Sound: switchable (audio true/false).

## How it reads prompts
- Write exactly what you would send to Seedance 2.5 so the draft carries over: summary line, then "Shot N" or "0-3s:" beats, then constants (style, light, sound).
- Cite references by upload order, the tool adds no tags: Image N = Nth of reference_photos, Video N = source_videos then video_urls, Audio N = audio_urls.
- Say what each reference is for: "Image 1 is the courier, Image 2 the scooter, copy the camera move of Video 1".
- With start_photo, describe only the motion, camera and sound; the photo carries the look. To mix a first frame with audio or video references, pass the still as a reference photo and write "Image 1 is the first frame".
- Dialogue as Name says: "line." Close with "No subtitles." and an audio line: "Sound: rain, scooter hum, no music."
- With fewer slots, put one subject per image and keep to 1-5 subjects.

## Settings recipes
- First draft: 480p, 5 s, about $0.52. Approved timing: 720p, 8-10 s (about $1.84-$2.30, confirm first).
- Reels, TikTok, Shorts: 9:16. YouTube: 16:9. Feed: 1:1 or 3:4. With start_photo: auto.
- Animate an approved still: start_photo p1, aspect_ratio auto, 5 s, motion-only prompt.
- Voice-driven scene: reference_photos [presenter] + audio_urls [voice, under 30 s], "Image 1 says the words of Audio 1 to camera".
- Moving to the final: same prompt, references and duration on Seedance 2.5 at 1080p.

## Sample prompts
- A paper airplane glides through a sunlit open-plan office. 0-3s: it weaves between desk lamps at desk height, camera tracking alongside. 3-6s: it dips, skims a coffee mug and lands on a laptop keyboard. Bright daylight, shallow depth of field. Sound: soft whoosh, keyboard clack, office murmur, no music.
- (start_photo p1 = cafe exterior at dusk; aspect_ratio auto) The string lights flicker on one by one, a barista flips the sign to "OPEN", slow push in toward the door. Sound: light street ambience, a small bell.
- (reference_photos [p1 courier, p2 scooter]; 9:16; 8 s) Shot 1 (wide): the courier from Image 1 rides the scooter from Image 2 through a rainy night market. Shot 2 (close-up): she stops, lifts her visor and says: "Right on time." Neon reflections, handheld energy. No subtitles.

## Failure modes and fixes
- Problem: request refused with start_photo and 9:16. Fix: aspect_ratio auto, or crop the still to 9:16 first.
- Problem: the wrong person gets the voice. Fix: number references in order of appearance and bind each voice to an image.
- Problem: subtitles or music appear. Fix: "No subtitles." and list banned music terms at the start and end, or audio false.
- Problem: a draft looks soft. Fix: expected at 480p; judge motion and timing, not detail, then render the final on Seedance 2.5.

## Pick another model when
- Pick Seedance 2.5 instead for the 1080p/4k final or more than 10 images or 5 clips.
- Pick Veo 3.1 Fast instead for an 8 s draft that will end on Veo 3.1.
- Pick Grok Imagine Video or Wan 3.0 instead for the cheapest quick motion tests without references.

## Price
From about $0.10 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
