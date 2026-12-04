---
name: media-seedance-2.5
description: Seedance 2.5 (ByteDance) video: multi-shot storytelling; multimodal references (image, video, audio); up to 30 s and 4k.
triggers: \bseedance\b(?! ?2(?:\.5)? ?flash)
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Seedance 2.5

Model id: `seedance-2.5`. Tool: `video_generate`. Made by ByteDance.

## Best at
- Directed clips up to 30 s in one pass: shot lists or per-second timelines with cuts that keep the same people, wardrobe and set.
- Many references at once (30 images, 10 videos, 10 audio): faces, products, places, a move to copy, a voice or music.
- Keyframes: several stills used in order as the beats of one clip.
- Native sound (on by default): lip-synced dialogue in 10+ languages, effects, ambience; live-action realism up to 4k.

## Weak at / avoid for
- Price: about $0.35/s at 720p, $0.88/s at 1080p, $1.41/s at 4k; a 5 s 720p clip is about $1.76, so confirm first.
- Editing a clip (replace, remove, recolor) is not reachable: it needs an automatic duration the tool cannot send.
- On-screen text gets misspelled, and it sometimes adds subtitles or background music you did not ask for.
- 1080p and 4k are 10-bit (4k HEVC): some browsers will not play them.
- Reference clips must be 480p/720p, 2-30 s each, 30 s total: its own 1080p/4k clips cannot go back in.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,480 characters.
- Images (start/end frames or references): up to 30.
- Videos: up to 10.
- Audio tracks: up to 10.
- Images used as: first/last frames or references.
- Duration: 4 to 30 s (default 5).
- Aspect ratios: 16:9, 9:16, 1:1, 4:3, 3:4, 21:9, auto (default auto).
- Resolutions: 480p, 720p, 1080p, 4k (default 720p).
- Sound: switchable (audio true/false).

## How it reads prompts
- Order: one-line summary (subject, place, event, style, camera), then the plot as "Shot 1 / Shot 2" or timestamps ("0-3s: ... 3-7s: ...", whole seconds, no gaps), then constants (look, light, sound). A few hundred words is plenty.
- Cite references by number in upload order: Image N = the Nth of reference_photos, Video N = source_videos then video_urls, Audio N = audio_urls. The tool adds no tags, so always write them: "the chef in Image 1", "the voice from Audio 1".
- Give each reference a job: "Image 2 is the kitchen", "copy only the orbit move of Video 1". Never rely on a name written inside an image.
- start_photo / end_photo lock the frame and the shape (keep aspect_ratio auto) and cannot be mixed with videos or audio. For both, pass the still in reference_photos and write "Image 1 is the first frame".
- Keyframes: pass the stills in order as reference_photos and open with "Use Images 1 to 5 in order as keyframes."
- Camera terms work as written: push in, pull out, pan, track, orbit, handheld, crane, FPV, dolly zoom, one-shot. Camera in one clause, subject action in another.
- Dialogue: Name says: "line." For a different delivery per line: Name's line (whispering): "line." Do not repeat dialogue words elsewhere in the prompt (that invites subtitles).
- Negatives as plain sentences at the end: "No subtitles." "No BGM, only ambient and action sounds." There is no negative_prompt or seed.

## Settings recipes
- Draft on Seedance 2.5 Flash, 480p, 5 s (about $0.52). Final: 720p for social (about $1.76 per 5 s), 1080p for client work, 4k only when asked.
- Reels, TikTok, Shorts: aspect_ratio 9:16. YouTube: 16:9. Feed: 1:1 or 3:4. With start_photo keep auto: the photo sets the shape.
- Story ad: 12-15 s, 3-5 timed shots, people and product as reference_photos (one subject per image).
- Voice or song: audio_urls (2-30 s each, 30 s total; mp3, wav, aac, ogg), "Image 1 speaks the words of Audio 1". Audio alone works too.
- Extend a 720p clip: source_videos [job id], aspect_ratio auto, duration = new seconds, "Extend Video 1 by 6 seconds: ...". Input seconds are billed too.

## Sample prompts
- Nature documentary, soft afternoon light. A chubby panda cub on a mossy forest slope. 0-3s: it rolls slowly downhill, bending the grass. 3-7s: it stops on its belly, turns its face to camera and hums. Low handheld follow, shallow depth of field. Natural sound only: wind, grass. No BGM.
- (reference_photos [p1 founder, p2 bottle, p3 kitchen]; 9:16; 12 s) The woman in Image 1 is Mia. Image 2 is the hot sauce bottle. Image 3 is the kitchen. Shot 1 (0-4s, wide, slow push in): Mia shakes the bottle over a sizzling pan. Shot 2 (4-8s, close-up): sauce drips in slow motion, steam rising. Shot 3 (8-12s, medium): she tastes it and grins. Mia says: "Told you." No subtitles.
- (reference_photos [p1..p5 storyboard frames]; 16:9; 10 s) Use Images 1 to 5 in order as keyframes. A paper boat drifts down a rain gutter into a drain and out onto a sunlit canal. Tracking camera at water level, watercolor animation. Sound: rain, trickling water.
- (reference_photos [p1 dancer]; source_videos [mj_ 720p clip]) The dancer in Image 1 performs the moves and camera path of Video 1 on a neon rooftop at night, keeping her face and outfit. Music from Video 1 only.

## Failure modes and fixes
- Problem: faces or voices swap. Fix: order references by first appearance and bind each: "Images 1-2 are Leo, voice Audio 1; Image 3 is Ana".
- Problem: subtitles appear. Fix: "No subtitles.", the Name's line format, reference clips without captions.
- Problem: music despite "no BGM". Fix: list the banned terms (music, score, melody, instrumental, synth, pad) at the start and the end, or audio false.
- Problem: misspelled on-screen words. Fix: have the letters appear one by one in sequence, or pass the text as an image reference.
- Problem: glowing eyes. Fix: milder emotion words ("amazed", not "fanatical") and "normal human eyes".
- Problem: fingerprint-like texture in foliage. Fix: shrink reference images to the output resolution.

## Pick another model when
- Pick Seedance 2.5 Flash instead for drafts and 480p/720p finals: same prompt, about a third cheaper.
- Pick Veo 3.1 instead for a single 8 s photoreal hero shot with dialogue and no references.
- Pick Kling 4.0 instead when one product or character must stay close to its reference photos.
- Pick Gemini Omni Flash 1.2 instead to edit a clip; Wan 3.0 for cheap long 1080p takes.

## Price
From about $0.16 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
