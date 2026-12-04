---
name: media-flux-2-pro
description: FLUX.2 Pro (Black Forest Labs) image: product and brand imagery; multi-reference edits.
triggers: \bflux ?\.?2\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# FLUX.2 Pro

Model id: `flux-2-pro`. Tool: `image_generate`. Made by Black Forest Labs.

## Best at
- Commercial product and brand stills: packshots, hero shots and lifestyle composites with a clean, finished look.
- Multi-reference composites from up to 8 photos: put the product from one image into the scene or style of another.
- Exact brand colors: hex codes tied to a named object ("the cap in color #0047AB") are followed closely.
- Short typography on packaging, signs and posters when the words are quoted and placed.
- Photoreal looks driven by real camera language (body, lens, aperture, film stock).

## Weak at / avoid for
- No seed and no negative prompt: you cannot lock a layout and change one thing; rerun or reword instead.
- Tops out at 2k. For print use Topaz Image Upscale afterward or a 4k model.
- Long copy and dense layouts (menus, infographics, UI) still slip; that is GPT Image 2.6 work.
- Slower and about 3x the price of FLUX.3 Klein; do not use it for bulk variations.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Reference images: up to 8.
- Aspect ratios: 1:1, 4:3, 3:4, 16:9, 9:16, 3:2, 2:3, auto (default auto).
- Resolutions: 1k, 2k (default 1k).

## How it reads prompts
- Order matters: subject, action, style, context. Earlier words weigh more, so the product and its key trait go first.
- Length: 30-80 words for most jobs, 80+ only for complex scenes. 10-30 words is fine for style exploration.
- No negative prompt: say what you want. "Sharp focus throughout", not "no blur"; "an empty street", not "no people".
- Photoreal: name the gear ("shot on a medium-format camera, 80mm, f/2.8, soft window light" or "Kodak Portra 400 look"), not "professional photo".
- Text: exact words in quotes plus placement, size and type feel: The label reads "COLD BREW" in bold condensed sans, centered. Hex for text color works too.
- References: pass photos as reference_photos; they are image 1, image 2 ... in that order. Give each a role: "the jar in image 1 filled with the capsules from image 2, keep the exact logo".
- Structured prompts work: a JSON object with scene, subjects (description, position, action, colors), style, color_palette (hex list), lighting, mood, background, composition, camera (angle, lens, depth_of_field). Use it for multi-subject or brand-locked shots.

## Settings recipes
- Draft at resolution 1k (about $0.03), final at 2k (about $0.04). Same prompt; nothing else to switch.
- Platforms: 1:1 or 3:4 for feed (no 4:5 here), 9:16 for Stories/Reels covers, 16:9 for web banners and YouTube, 3:2 or 2:3 for print-style photos.
- Product on a new set: reference_photos [product], aspect_ratio set explicitly; with references, auto copies image 1's shape.
- Composite: reference_photos [product, scene, style frame] (up to 8), one role sentence per image, then the light and camera line.
- Text-only with aspect auto gives 1:1; always set aspect_ratio for a non-square job.

## Sample prompts
- Studio packshot of a matte ceramic pour-over coffee dripper in color #2F4F4F on a pale sandstone plinth, warm beige backdrop, single soft key light from the left with a gentle rim light, long soft shadow, shot on a medium-format camera, 80mm, f/4, minimal premium ad look.
- (reference_photos = sneaker, city street) The sneaker from image 1 resting on the wet curb from image 2 at night, puddle reflections of neon, low angle at ground level, shallow depth of field, keep the exact stitching and sole color of the sneaker.
- A sushi restaurant entrance at dusk with paper lanterns; the text "OPEN" glows in red neon letters above the sliding door, wet stone path, cinematic 35mm photo, 3:2.
- Hyperreal blister pack on a clean olive-green surface: bright pink 3D letters spelling "GLOW" press against the stretched plastic film, realistic tension wrinkles and highlights; a small barcode sticker bottom left reads "NEW".

## Failure modes and fixes
- Problem: product details drift (logo, label, shape). Fix: pass the product photo as image 1, say "keep the exact logo and label", and describe the product the same way every time.
- Problem: a reference has no visible effect or bleeds into everything. Fix: give every image a named role; drop images the prompt does not use.
- Problem: hex color lands on the wrong thing. Fix: tie each code to one object; never "use #FF0000 somewhere".
- Problem: unwanted output shape after an edit. Fix: set aspect_ratio; auto follows the first reference.
- Problem: garbled small print. Fix: fewer, larger words; set fine print later or use GPT Image 2.6.

## Pick another model when
- Pick FLUX.3 Klein instead for cheap drafts, many variations, a fixed seed, or 4k output.
- Pick Nano Banana 2.1 instead for conversational edits that must keep a real person's face.
- Pick GPT Image 2.6 instead for dense, exact text, infographics and UI mockups.
- Pick Imagen 4 Ultra instead for photoreal people and fine skin detail with no references.

## Price
From about $0.028 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
