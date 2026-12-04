---
name: media-gpt-image-2.6
description: GPT Image 2.6 (OpenAI) image: following long, exact instructions; typography and layouts; transparent backgrounds.
triggers: \bgpt[- ]?image\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# GPT Image 2.6

Model id: `gpt-image-2.6`. Tool: `image_generate`. Made by OpenAI.

## Best at
- Exact text: headlines, taglines, menus, labels, multilingual copy, placed where the brief says, even in long briefs.
- Artifacts written as specs: slides, charts from given numbers, infographics, classroom diagrams, app screens, comic panels, posters.
- Edits and composites with up to 16 reference photos: change one object, swap clothing and keep the person, place a product in a scene, translate a graphic's text and keep its layout.
- Natural photoreal images when asked for "photorealistic" with real texture; good real-world and period context.
- A quality dial from low to max: cheap drafts, then finals that carry small print.

## Weak at / avoid for
- Slow: complex prompts can take up to 2 minutes.
- Cost rises fast with size and quality: 4k at max is about $2.50 per image.
- Transparent background is not guaranteed: Daebot cannot set the model's background switch (it runs on auto), so a transparent PNG depends on the prompt. A drawn checkerboard is not transparency.
- Edits are not pixel-identical and may "improve" what you wanted kept (a label, a cap shape). No masks, markup, SVG or GIF output through Daebot.
- Numbers and facts in charts and diagrams can be wrong or invented: give every value in the prompt and check the output.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 32,000 characters.
- Reference images: up to 16.
- Aspect ratios: auto, 1:1, 3:2, 2:3, 4:3, 3:4, 5:4, 4:5, 16:9, 9:16, 2:1, 1:2, 21:9, 9:21, 3:1, 1:3 (default auto).
- Resolutions: 1k, 2k, 4k (default 1k).
- Quality: low, medium, high, xhigh, max, auto.

## How it reads prompts
- Lead with the deliverable and its use ("Create one pitch-deck slide...", "A product photo for an online shop..."), then scene, subject, details, constraints. For complex jobs use labeled sections (Scene:, Subject:, Text:, Style:, Constraints:) or bullets; a plain paragraph also works.
- Text: quote every word, give position and typography, say how many times it appears, add "verbatim, no extra text, no watermarks". Spell unusual names letter by letter.
- Charts and slides: put the real numbers, labels and footnotes in the prompt.
- Edits: "Change only X" plus a preserve list (face, pose, product geometry, layout, light, labels). Restate it on every follow-up; drift compounds.
- References go in reference_photos; name each by number and role: "image 1 is the scene, place the dog from image 2 next to the woman". One or two clearly labeled references beat many.
- Photoreal: say "photorealistic", describe framing, lens feel, light and texture; add "no glamorization, no heavy retouching" for natural skin.
- No negative_prompt field: write exclusions as plain sentences ("no logos, no extra text").
- Transparent asset: "isolated on a fully transparent background, clean alpha edges, no backdrop, checkerboard or shadow".

## Settings recipes
- Concept or layout check: quality low, 1k (about $0.03).
- Social final: quality medium, 1k (about $0.07). 9:16 Stories, 4:5 feed, 1:1 square, 16:9 YouTube thumbnail.
- Slides, diagrams, packaging, small text: quality high, 2k (about $0.40); 16:9 or 3:2 for decks, 2:3 or 9:16 for tall infographics.
- Print poster or 4k hero: 4k at medium (about $0.62). xhigh or max (about $1.85 to $2.50) only when fine print still fails; ask first.
- Banners 3:1 or 21:9; tall strips 1:3 or 9:21.

## Sample prompts
- (quality high, aspect_ratio 3:2, resolution 2k) A classroom diagram titled "How Plants Make Food" for middle-school students: sunlight, water from the roots and carbon dioxide from the air turn into sugar and oxygen in a leaf. Labels: "Sunlight", "Water", "CO2", "Sugar", "Oxygen". White background, flat icons, clear arrows, no tiny text.
- A photorealistic candid photo of an elderly fisherman mending a net on a small wooden boat, his dog asleep on deck. Medium close-up at eye level, 50mm look, soft coastal daylight, light film grain. Real skin texture, worn materials; no glamorization, no heavy retouching.
- (aspect_ratio 9:16) A realistic app screen for a neighborhood farmers market: simple header, four vendors with small photos and categories, a "Today's specials" card, hours and location at the bottom. White background, soft green accents, clear type, in a plain modern phone frame.
- (reference_photos [p1 = product]) Extract the bottle from image 1 and isolate it on a fully transparent background. Centered, crisp silhouette, no halos. Keep its shape and label text exactly. No backdrop, checkerboard, scenery or shadow.
- A four-panel vertical comic. Panel 1: a cat watches its owner leave. Panel 2: the door shuts; the cat turns to the empty room. Panel 3: the cat sprawls on the couch among crumbs. Panel 4: the door opens; the cat sits by it, composed. No text.

## Failure modes and fixes
- Problem: a word misspelled or stray text added. Fix: quote the copy, add "exactly once, verbatim, no other text", spell odd names letter by letter, raise quality to high.
- Problem: small labels unreadable. Fix: raise quality one step or go to 2k; keep the prompt the same so you test one change.
- Problem: an edit altered the label, face or product shape. Fix: name the one change and the full preserve list; edit from the original, not a drifted copy.
- Problem: the transparent asset came back on white or a painted checkerboard. Fix: retry once with the transparent wording, then deliver on plain white and tell the user.

## Pick another model when
- Pick Nano Banana 2.1 instead for cheap photo edits and composites, or extreme banner shapes (8:1, 1:8).
- Pick Ideogram V3 instead for a logo or typographic mark at a few cents.
- Pick Qwen Image 3 Pro instead for Chinese headline lettering.
- Pick Imagen 4 Ultra or Seedream 5.5 instead for a plain photoreal still with no text.

## Price
From about $0.034 per image at the cheapest setting (Usage-priced by the model; the estimate assumes a typical image at the chosen quality). Failed jobs are free. The tool states the live estimate.
