---
name: media-pixverse-v6-max
description: PixVerse V6 Max (PixVerse) video: stylized and anime motion; low cost per second.
triggers: \bpixverse\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# PixVerse V6 Max

Model id: `pixverse-v6-max`. Tool: `video_generate`. Made by PixVerse.

## Best at
- Cheap, cinematic single takes: the maker tuned V6 Max for film, short drama and ads (camera control, realistic light and materials, product look).
- Sound as a switch: audio true adds ambience, effects, music cues and short dialogue in the same pass; audio false is cheaper.
- Any length from 1 to 15 s in 1 s steps, 360p to 1080p, eight aspect ratios including 21:9 and 4:3.
- Fast, very low-cost drafts at 360p or 540p, then the same prompt and seed at 1080p.
- Animating one still as the exact first frame (start_photo).

## Weak at / avoid for
- Only one image is used, always as the first frame. No end frame, no reference images, no extend or transition modes here.
- Treat each clip as one continuous take: the maker's multi-shot cuts need a switch that is not exposed.
- Exact choreography, chaotic action and fine text still need retries; add titles and logos in an editor.
- Lip sync on long or multi-language lines is draft quality; use Veo 3.1 for a dialogue hero shot.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Images (start/end frames or references): up to 1.
- Duration: 1 to 15 s (default 5).
- Aspect ratios: 16:9, 4:3, 1:1, 3:4, 9:16, 2:3, 3:2, 21:9 (default 16:9).
- Resolutions: 360p, 540p, 720p, 1080p (default 720p).
- Sound: switchable (audio true/false).
- Also takes: seed.

## How it reads prompts
- Literal beats abstract. Name visible things: subject, materials, one camera move, light, sound. Words like "cinematic" or "epic" add almost nothing.
- Core action first. Three sentences of about 50-80 words work best: (1) subject + action + place, (2) one camera move + lens, light, palette, (3) what stays stable + sound.
- One camera move per clip: slow push-in, lateral tracking, low-angle follow, orbit, tilt up, aerial drift or a locked-off static shot. Stacked moves cause jitter.
- Show speed physically ("motion blur, dust kicks up behind the wheels") instead of writing "fast".
- With audio true, write sound as its own sentence and dialogue in quotes with speaker and tone: Chef (warm): "Table six is ready." One or two short lines.
- No negative_prompt here: state what you want instead ("clean, steady frame, no on-screen text").
- With start_photo, do not re-describe the picture. Say what moves and how the camera moves; the image sets look and aspect ratio (aspect_ratio is ignored).
- English prompts are the most reliable; keep any spoken line in the language it should be heard in.

## Settings recipes
- Draft: resolution 360p, duration 5, audio false (about $0.13). Keep the seed, then final at 1080p (about $0.50 for 5 s without sound, $0.63 with).
- Reels, TikTok, Shorts: aspect_ratio 9:16, 720p, 8-10 s. YouTube or web: 16:9, 1080p. Feed: 1:1 or 3:4. Banner or film look: 21:9.
- Ad or product spot from a packshot: start_photo = product photo, duration 6-8, 1080p, audio true only if the brief wants sound.
- 15 s at 1080p with sound is about $1.90: get the user's OK first and draft at 540p (about $0.75).
- Iterate one thing at a time with a fixed seed so the change you made is the change you see.

## Sample prompts
- A matte black smart speaker sits on a walnut desk at sunrise. The camera slowly pushes in from the left, warm light sliding across the metal rim. The LED ring fades to blue as a soft startup chime plays.
- (start_photo = woman by a rainy window; audio true) She turns from the glass and lifts her mug, steam curling past her face. Slow push-in to a close-up. Rain taps the window, a kettle clicks off in the background.
- A silver hatchback drives along a dry desert road at noon, dust trailing behind the tires. The camera tracks low behind the car, heat haze on the horizon. Engine roar and gravel crunching under the wheels.
- A gray-haired chef hands a plated dessert to a young waiter in a bright steel kitchen. Static medium shot, soft overhead light. Chef (calm): "Table six. Don't run." Waiter (grinning): "Wouldn't dream of it."

## Failure modes and fixes
- Problem: details at the end of a long prompt get ignored. Fix: move the key action and object into the first sentence and cut to about 80 words.
- Problem: jittery or wobbling camera. Fix: one camera move only, or "locked-off static shot".
- Problem: the subject drifts away from the start photo. Fix: stop describing the photo; describe only the motion, and add "keep the subject exactly as in the first frame".
- Problem: the person changes between retries. Fix: repeat the same identity words (hair, clothing, accessories) each time and fix the seed.
- Problem: misspelled sign or label. Fix: keep on-screen words out of the prompt and add text in post.

## Pick another model when
- Pick Veo 3.1 Fast instead when lip-synced dialogue has to be clean.
- Pick Seedance 2.5 instead for planned multi-shot cuts or several reference images.
- Pick Kling 3.0 instead when the clip must land on a given end frame (start and end frames).
- Pick Grok Imagine Video instead for the very cheapest 480p idea test.

## Price
From about $0.027 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
