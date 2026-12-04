---
name: media-topaz-video-upscale
description: Topaz Video Upscale (Topaz Labs) video: sharpen and enlarge a finished clip.
triggers: \b(?:upscale|enhance|sharpen)\b.*\b(?:video|clip)\b|\btopaz\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Topaz Video Upscale

Model id: `topaz-video-upscale`. Tool: `video_generate`. Made by Topaz Labs.

## Best at
- Finishing a clip that is already right: more resolution, recovered detail, less noise and compression blocking.
- Turning a 720p draft-quality render into a 1440p deliverable, or 1080p into 4k for a big screen.
- Factor 1: clean-up at the same size (denoise, sharpen, remove compression artifacts).

## Weak at / avoid for
- Cannot fix content: wrong motion, warped hands, melting faces, misspelled signs or bad lip sync stay. Regenerate instead.
- Strong upscales can invent texture; fine text and small faces can shift.
- Does not change frame rate, length, aspect ratio or sound.

## Inputs and limits (the live catalog wins if it differs)
- No prompt.
- Videos: 1 to 1.
- Duration: 1 to 60 s (default 10), follows the input.
- Sound: none.
- upscale_factor: 1, 2, 4.

## How it reads prompts
- No prompt. Pass one clip: source_videos = [job id from this chat] or video_urls = [https link]. MP4, MOV or MKV, up to 50 MB.
- Set duration to the clip's length so the estimate is right; the output always follows the input length.
- Pick the factor from the target: 720p x2 = 1440p, 1080p x2 = 4k, 480p x2 = 960p, 480p x4 = 1920p.
- Order: fix content first (regenerate or edit the clip), then upscale as the very last step. Upscaling a draft wastes money.
- When faces, logos or text must stay exactly as rendered, prefer factor 2 over 4.

## Settings recipes
- Default: upscale_factor 2 (about $0.045/s; a 10 s clip about $0.45).
- Factor 4 (about $0.078/s) only for a 480p-540p source going to a big screen.
- Factor 1 to clean a noisy or compressed clip without making it bigger.
- Upscale only the approved final, never drafts; it is the last step of a workflow.

## Sample prompts
- video_generate { model: "topaz-video-upscale", source_videos: ["mj_..."], upscale_factor: "2", duration: 8 }
- video_generate { model: "topaz-video-upscale", video_urls: ["https://...clip.mp4"], upscale_factor: "1", duration: 12 }
- video_generate { model: "topaz-video-upscale", source_videos: ["mj_..."], upscale_factor: "4", duration: 6 }  (a 480p draft-model clip headed for a big screen)

## Failure modes and fixes
- Problem: upload rejected. Fix: under 50 MB and MP4, MOV or MKV; trim or re-encode first.
- Problem: waxy, over-sharpened faces. Fix: use factor 2, not 4.
- Problem: artifacts still there. Fix: they were in the source; regenerate the clip, then upscale.

## Pick another model when
- Pick Seedance 2.5 instead when 4k is needed from the start.
- Pick Gemini Omni Flash 1.2 instead when the clip's content must change, not its sharpness.

## Price
From about $0.045 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
