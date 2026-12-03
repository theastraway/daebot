---
name: media-grok-imagine
description: Grok Imagine (xAI) image and video: fast, playful generations for social posts, memes and quick drafts.
triggers: \bgrok imagine\b|\bgrok (?:image|video)\b
needs: image_generate, video_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text, from the model makers' public docs and hands-on prompting practice)
---
# Grok Imagine

Model ids: `grok-imagine-image` (with `image_generate`) and `grok-imagine-video` (with `video_generate`). Use the ids the catalog lists.

## Best at
- Speed: quick images and short clips for social posts, memes and reactions.
- Playful, stylized looks: cartoon, anime, retro, bold color.
- Animating a fresh image into a short clip with sound.

## Inputs and limits (check the catalog for the live values)
- Images: common aspect ratios (1:1, 16:9, 9:16, 4:3, 3:4).
- Video: short clips (about 6-10 s), 480p-720p, 16:9, 9:16, 1:1.

## Prompting tips
- Short, vivid prompts work; lead with the joke or the hook.
- Name the style explicitly ("90s Saturday-morning cartoon", "claymation", "glossy 3D toy").
- For text in the image, prefer GPT Image 2.6; for photoreal finals, prefer Seedream 5.5 or Veo 3.1.

## Sample prompts
- Image: a corgi in a tiny astronaut suit planting a flag made of a dog biscuit on the moon, glossy 3D toy style, bright studio light.
- Video: the corgi astronaut bounces in low gravity, ears flopping, then gives a proud salute; static wide shot; audio: muffled boing, triumphant brass sting.

## Price
Images from about two cents; video from about $0.05 per second. The tool states the live estimate.
