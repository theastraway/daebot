---
name: media-gpt-image-2-6
description: GPT Image 2.6 (OpenAI) images: the most reliable text rendering, dense layouts and infographics, precise instruction following and edits.
triggers: \bgpt[- ]?image\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text, from the model makers' public docs and hands-on prompting practice)
---
# GPT Image 2.6

Model id: `gpt-image-2.6`. Tool: `image_generate`.

## Best at
- Text in images that must be spelled right: posters, menus, signs, labels, UI mockups, slides, infographics, comics with speech balloons.
- Following long, precise instructions with many elements in specific places.
- Edits guided by an instruction (and by marks drawn on an image the user sends).
- Clean graphic styles: flat vector, isometric, editorial illustration, diagram.

## Inputs and limits (check the catalog for the live values)
- `quality`: low (cheap drafts), medium, high (finals, small text).
- Aspect ratios such as 1:1, 3:2, 2:3, 16:9, 9:16.
- `reference_photos` for edits and style or subject references.

## Prompting tips
- Put every word that must appear in quotes and say where it goes and how it looks: Title "SUMMER MARKET" in large hand-lettered serif at the top; below it "Saturdays 9-1" in small caps.
- List layout like a designer brief: grid, sections, icons, colors.
- Use `quality: "high"` when there is small text; `low` for quick concepts.
- For edits: describe the change and what must not change.

## Sample prompts
- A one-page infographic titled "How Daebot makes a video" with four numbered steps in a vertical flow: "1 Pick a model", "2 Write the shot", "3 Render", "4 Review". Flat vector icons, navy and coral palette, generous white space, 2:3.
- A cafe chalkboard menu on a brick wall reading "Today's Specials": "Oat Latte $4.50", "Cardamom Bun $3.75", "Tomato Soup $6". Hand-drawn chalk lettering, small doodled leaves, warm morning light.

## Price
From about two cents per image at low quality; high quality costs more. The tool reports the cost.
