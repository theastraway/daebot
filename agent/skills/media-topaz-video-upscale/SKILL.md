---
name: media-topaz-video-upscale
description: Topaz Video Upscale (Topaz Labs) video: sharpen and enlarge a finished clip.
triggers: \b(?:upscale|enhance|sharpen)\b.*\b(?:video|clip)\b|\btopaz\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Topaz Video Upscale

Model id: `topaz-video-upscale`. Tool: `video_generate`. Made by Topaz Labs.

## Best at
- Sharpening and enlarging a finished clip (yours or one made earlier).

## Inputs and limits (the live catalog wins if it differs)
- No prompt.
- Videos: 1 to 1.
- Duration: 1 to 60 s (default 10), follows the input.
- Sound: none.
- upscale_factor: 1, 2, 4.

## Prompting tips
- Pass the clip in source_videos (a job id from this chat) or video_urls. No prompt.
- upscale_factor 2 is the usual choice; 4 for a small source going to a big screen. Output length follows the input.

## Sample prompts
- video_generate { model: "topaz-video-upscale", source_videos: ["mj_..."], upscale_factor: "2" }

## Price
From about $0.045 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
