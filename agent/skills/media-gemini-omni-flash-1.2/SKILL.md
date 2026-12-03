---
name: media-gemini-omni-flash-1.2
description: Gemini Omni Flash 1.2 (Google) video: edit an existing clip with a prompt; reference images; low cost per second.
triggers: \bgemini omni\b|\bomni flash\b
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Gemini Omni Flash 1.2

Model id: `gemini-omni-flash-1.2`. Tool: `video_generate`. Made by Google.

## Best at
- Editing an existing clip with a prompt (pass it in source_videos or video_urls).
- Reference images (up to 6) or start and end frames; native sound; very low cost per second.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,000 characters.
- Images (start/end frames or references): up to 6.
- Videos: up to 1.
- Images used as: references or first/last frames.
- Duration: 3 to 15 s (default 8).
- Aspect ratios: 16:9, 9:16, auto (default 16:9).
- Resolutions: 360p, 720p, 1080p, 4k (default 720p).
- Sound: native, always on.
- Also takes: seed.

## Prompting tips
- For an edit, say what changes and what must stay: "keep the actors and camera move; make it night with rain".
- Pass a clip made earlier in this chat by its job id in source_videos.

## Sample prompts
- (source_videos = earlier clip) Keep the people, their motion and the camera exactly; change the season to winter with falling snow and breath visible in the cold.

## Price
From about $0.022 per second at the cheapest setting. Failed jobs are free. The tool states the live estimate; over $1, ask the user first.
