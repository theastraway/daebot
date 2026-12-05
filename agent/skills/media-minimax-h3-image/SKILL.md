---
name: media-minimax-h3-image
description: MiniMax H3 Image (MiniMax) image: very low cost; 4k stills.
triggers: \bminimax h3 image\b|\bh3 image\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# MiniMax H3 Image

Model id: `minimax-h3-image`. Tool: `image_generate`. Made by MiniMax.

## Best at
- Very low cost stills: 1k and 2k cost the same (about $0.01), 4k about $0.031.
- Follows layouts closely: exact counts, positions, camera height and side, labeled foreground/midground/background.
- Longer text blocks: posters, infographics, app screens, multi-panel guides.
- Named reflections and shadows (wet streets, chrome, under-furniture shadow) and 4k detail.
- Stills that become a start frame for MiniMax H3 video.

## Weak at / avoid for
- Text-to-image only in Daebot: no reference photos or edits.
- Your prompt is sent as written (prompt expansion is off), so a fixed seed repeats an image and short prompts stay short: describe the scene fully.
- Default aspect is 1:1. aspect_ratio auto turns prompt expansion back on (the model picks the shape and adds detail, and seeds stop repeating).
- Text still needs proofreading (names, prices, dates); hands can go wrong.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Aspect ratios: auto, 1:1, 5:4, 4:3, 3:2, 16:9, 21:9, 4:5, 3:4, 2:3, 9:16 (default 1:1).
- Resolutions: 1k, 2k, 4k (default 2k).
- Also takes: seed.

## How it reads prompts
- Full sentences in this order: subject, action, camera and layout, look (light, color, style), words, limits. Style words go last, not first.
- Open with the task and where it will run: "A square product tile for a store's new-arrivals page."
- Layout before detail: counts as numbers ("exactly three", "no other people"), positions relative to the frame ("left third", "bottom edge"), camera height and side.
- Words to render go in quotes, in the language they must appear in, with placement and size for each line.
- End with limits: "No text, logos or watermark." when no words are wanted; ask for blank signs and name tags.
- Avoid contradictions; they can produce two images in one.

## Settings recipes
- Default 2k costs the same as 1k: never drop to 1k to save money.
- Final or print: 4k (about $0.031).
- Instagram feed 4:5 or 1:1; Stories/Reels cover 9:16; YouTube thumbnail 16:9; Pinterest 2:3; banner 21:9.
- Volume concepts: keep the seed and change one phrase per image, or run several prompt variants at 2k.
- Start frame for MiniMax H3: generate at the video's shape (9:16 or 16:9) since the clip follows the image.

## Sample prompts
- Flat-lay of a breakfast table seen straight from above: exactly two croissants on the left, a bowl of berries in the center, a cup of black coffee on the right, linen napkin along the bottom edge. Bright morning window light from the top left, soft shadows. No text, logos or watermark.
- A chalkboard menu on a bakery wall, front view at eye level. "Morning Menu" in large white letters at the top; below, "Sourdough 6" and "Cinnamon roll 4" in smaller chalk script. Warm interior light. No other text.
- An older street musician in a long gray coat plays a saxophone under a stone bridge at dusk, seen from a low angle on his left side. Wet cobblestones reflect the lamp light; a few blurred passers-by in the background. Cinematic, cool blue with amber highlights.
- A clean infographic, 4:5: title "3 Steps to Better Sleep" across the top; three panels stacked below, each with a simple icon and one line: "Dim the lights", "No screens after 10", "Same wake time". Flat vector, navy and cream.

## Failure modes and fixes
- Problem: same seed gives a different image. Fix: you used aspect auto (expansion on); set a fixed aspect_ratio.
- Problem: extra or missing objects. Fix: "exactly N" and "no other ...".
- Problem: odd shape with auto. Fix: set aspect_ratio.
- Problem: misspelled words. Fix: shorter quoted lines, proofread; for exact copy use Qwen Image 3 Pro or GPT Image 2.6.
- Problem: subject buried under style. Fix: lead with who and what, style last.

## Pick another model when
- Pick FLUX.3 Klein or Seedream 5.5 instead for cheap edits with reference photos.
- Pick Qwen Image 3 Pro instead for bilingual text with a negative prompt.
- Pick GPT Image 2.6 instead when text must be exact.
- Pick Nano Banana 2.1 instead to edit a photo or keep a person's identity.

## Price
From about $0.010 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
