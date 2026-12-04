---
name: media-ideogram-v3
description: Ideogram V3 (Ideogram) image: logos and typography; graphic design.
triggers: \bideogram\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Ideogram V3

Model id: `ideogram-v3`. Tool: `image_generate`. Made by Ideogram.

## Best at
- Logos, wordmarks and lettering concepts where the words are the design.
- Posters, flyers, covers, stickers and social graphics with a short headline set into the art.
- Text that is part of the scene: neon signs, murals, embroidery, shop fronts, packaging.
- Cheap, fast concept rounds: turbo is about $0.02 an image; seed and negative prompt are available.

## Weak at / avoid for
- Text-to-image only here: no reference photos, no edits. It cannot place the user's existing logo or product.
- Output is about 1 megapixel (no resolution setting); upscale with Topaz Image Upscale for print.
- Long text: every extra word adds typos. Body copy and fine print belong in a layout tool.
- Non-Latin scripts and accented letters are unreliable; use Qwen Image 3 Pro for Chinese.
- Five shapes only: 1:1, 4:3, 3:4, 16:9, 9:16.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Aspect ratios: 1:1, 4:3, 3:4, 16:9, 9:16 (default 1:1).
- Quality: turbo, balanced, quality.
- Also takes: negative_prompt, seed.

## How it reads prompts
- Open with a one-sentence summary: image type, main subject, tone. Then subject details, action, setting, light, framing, finish.
- Keep it under about 150 words: the 3.0 model weakens or ignores words past that, even though the field takes 5,000 characters.
- Text: exact words in double quotes, spelled and cased as wanted, named early in the prompt. Several blocks: describe each with its words, style and position, top to bottom.
- Describe lettering by shape and mood (bold geometric sans, chunky slab serif, flowing brush script, retro curved lettering), not by font name.
- Logos: say "flat vector logo, centered, plain white background, no other text" and keep the scene simple; simple scenes give cleaner letters.
- Prompt expansion may be on by default: a short prompt can come back with extra props, style and mood. Write the full prompt yourself when you need it literal.
- negative_prompt takes a comma list ("blurry, extra text, watermark, misspelled letters"). If it conflicts with the prompt, the prompt wins, so never list something the prompt asks for.
- Colors in words ("warm brown on cream"); hex codes are not documented for this version.

## Settings recipes
- Logo concepts: quality turbo (about $0.02), 1:1, one image per idea; final pick rerun at quality "quality" (about $0.056) with the same seed.
- Default balanced (about $0.04) for one-off posters and social graphics.
- Shapes: 9:16 Stories/Reels/TikTok covers, 16:9 YouTube thumbnails and banners, 1:1 feed and avatars, 3:4 posters and portrait feed.
- Seeded variations: keep the seed, change only the wording or the color line.
- Mockups of the chosen mark (cards, storefronts) need a reference model: pass the logo image to Nano Banana 2.1 or FLUX.2 Pro.

## Sample prompts
- Flat vector logo for a bakery called "Rise & Crumb": a single wheat stalk bending to form the R, warm brown on cream, rounded friendly serif wordmark below, centered, generous empty space, no other text.
- A risograph-style concert poster: two overlapping pink and teal circles, grainy print texture, the headline "NIGHT SHIFT" in huge condensed capitals across the top, "Friday 9 PM" small at the bottom, off-white paper.
- Product photo of a green glass bottle centered on a cream pedestal, soft window light, minimal studio; the label reads "FIELD TONIC" in thin rounded sans-serif.
- A bright mural on a brick wall in a sunny alley, the phrase "Inspire Daily" painted in large brush strokes, a bicycle leaning below, wide shot, 16:9.

## Failure modes and fixes
- Problem: misspelled or dropped letters. Fix: shorter words and fewer of them, text early in the prompt, then rerun; each run is another attempt.
- Problem: extra props, styles or text you did not ask for. Fix: write the full prompt (prompt expansion fills short ones) and add "no other text".
- Problem: logo comes back as a busy scene or a photo of a sign. Fix: say "flat vector logo, plain white background, centered" and drop scene words.
- Problem: a negative_prompt item still appears. Fix: remove that item from the main prompt; describe the wanted look instead.
- Problem: too small for print. Fix: Topaz Image Upscale at upscale_factor 4.

## Pick another model when
- Pick GPT Image 2.6 instead for long or dense text, infographics, UI and transparent backgrounds.
- Pick Qwen Image 3 Pro instead for Chinese with English text.
- Pick FLUX.2 Pro or Nano Banana 2.1 instead to put an existing logo or product on a mockup (they take references).
- Pick FLUX.3 Klein instead for cheap illustrations and scenes where text does not matter.

## Price
From about $0.020 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
