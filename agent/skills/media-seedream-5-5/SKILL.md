---
name: media-seedream-5-5
description: Seedream 5.5 (ByteDance) images: photoreal people, products and posters with strong text structure, up to 4K, multi-reference edits.
triggers: \bseedream\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text, from the model makers' public docs and hands-on prompting practice)
---
# Seedream 5.5

Model id: `seedream-5.5`. Tool: `image_generate`.

## Best at
- Photoreal images: people, food, interiors, landscapes, product shots with studio lighting.
- Posters and layouts with structured text (headline, subhead, small print).
- High resolution (2K, 4K) with fine detail.
- Edits and multi-reference composition (several reference photos in one call).

## Inputs and limits (check the catalog for the live values)
- `resolution`: 2K or 4K. Aspect ratios incl. 1:1, 16:9, 9:16, 4:3, 3:4, 3:2, 2:3, 21:9.
- `reference_photos` / `reference_image_urls` for edits and consistency.

## Prompting tips
- Photo language works well: lens, aperture feel, light setup ("85mm, soft key light from the left, subtle rim light, seamless grey backdrop").
- Product shots: name the surface, the props and the reflections you want; keep the label text in quotes.
- Posters: list text blocks top to bottom with sizes; ask for clean alignment.
- For a series, keep the same reference photos and lighting description.

## Sample prompts
- Product photo of an amber glass serum bottle with a white dropper on a wet black stone, water droplets, a single green leaf behind, soft top light with a bright rim, 100mm macro look, label reads "LUMA 02".
- Travel poster, 2:3: a red tram climbing a sunny hill street in Lisbon, tiled facades, bold flat sky. Headline "LISBOA" in tall art-deco letters at the top, "Ride the 28" small at the bottom.

## Price
From about three cents per image; 4K costs more. The tool reports the cost.
