---
name: media-nano-banana-pro
description: Nano Banana Pro (Google) image: studio-grade detail; infographics and diagrams.
triggers: \bnano ?banana ?pro\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Nano Banana Pro

Model id: `nano-banana-pro`. Tool: `image_generate`. Made by Google.

## Best at
- Careful reasoning before it renders (thinking always on): scenes with many constraints, and real-world knowledge such as recipes, how machines work, period settings.
- Infographics, diagrams, storyboards and posters with dense, correctly spelled text; in-image translation and localization.
- Brand work: a logo, pattern or artwork applied to products and mockups with the lighting and material kept.
- Up to 8 reference photos here; Google rates it for up to 5 consistent people, useful for group shots.
- 2k costs the same as 1k (about $0.10); 4k about $0.13.

## Weak at / avoid for
- About 4 to 5 times the price of Nano Banana 2.1, and Google's own preference tests rate the newer 2.1 higher. Pay for Pro only when its reasoning or face fidelity shows.
- No extreme shapes: 21:9 is the widest, no 1:4, 4:1, 1:8 or 8:1.
- Slower than Nano Banana 2.1. No negative_prompt, seed or quality switch, no live web lookups here.
- Training data ends around early 2025: newer products, events and trends may be unknown. Facts in diagrams can still be wrong.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 20,000 characters.
- Reference images: up to 8.
- Aspect ratios: 1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9, 21:9, auto (default 1:1).
- Resolutions: 1k, 2k, 4k (default 1k).

## How it reads prompts
- Describe the scene as prose, not tags: subject and action, location, composition, style. Open with a verb.
- Infographics and diagrams: describe the information (steps, parts to label, audience), then the look. "Create an infographic that shows how to make masala chai" works because it reasons out the steps.
- Text: quote every word, then give each line its own style ("'10% OFF' in a heavy blocky sans"), color and position. You may write the prompt in English and ask for the text in another language.
- With references: references + relationship + new scene. "Use the sketch in image 1 as the structure and the fabric in image 2 as the texture; render a 3D armchair in a sunlit living room." Pass them in reference_photos, cited by order.
- Edits: what changes, what stays. Light and focus edits are strong: "Turn this scene into night", "Focus on the flowers".
- Photo controls: lens and angle (low angle, f/1.8, macro), lighting setups (three-point softbox, chiaroscuro), film and grade (1980s color film, muted teal grade), and named materials.
- Ask for small imperfections when realism matters: stray hairs, scuffs, uneven light. Phrase exclusions positively.

## Settings recipes
- Default final: 2k (same price as 1k).
- Print, poster or dense infographic: 4k; 2:3 or 3:4 portrait, 16:9 or 3:2 for slides.
- Social at 2k: 4:5 feed, 9:16 Stories, 1:1 square.
- Storyboard: one frame per call at 16:9 with the same character references each time; animate the approved frames later.
- Save money: draft the layout on Nano Banana 2.1 at 1k (about $0.02), then run the final prompt here.

## Sample prompts
- (resolution 4k, aspect_ratio 2:3) Create an infographic that shows how to brew pour-over coffee in five numbered steps, small line icons, gram and temperature values on each step, title "Pour-Over at Home" at the top. Cream background, dark brown text.
- A glossy commercial beauty shot of a minimalist nude-colored moisturizer jar on a warm studio backdrop, soft radiant light. Beside it three lines: "GLOW" in flowing brush script, "10% OFF" in a heavy blocky sans, "Your First Order" in a thin geometric sans.
- (reference_photos [p1 = sketch, p2 = fabric]) Using the napkin sketch in image 1 as the structure and the fabric in image 2 as the texture, render a high-fidelity 3D armchair in a sun-drenched minimalist living room.
- (reference_photos [p1]) Translate all the English text on the three cans into Korean, keeping everything else the same.
- A typographic poster on solid black: the bold letters "COAST" fill the center and work as a cut-out window; a sunrise seascape is visible only inside the letterforms.

## Failure modes and fixes
- Problem: one word wrong in dense text. Fix: fewer words per block, every word in quotes, 4k; settle the copy in chat first.
- Problem: diagram content is plausible but wrong. Fix: list the exact steps and labels instead of letting it infer them.
- Problem: people swapped or merged in a group composite. Fix: name each by image number and role, main subject first, no more than 5 people.
- Problem: too clean, plastic look. Fix: ask for real texture and small imperfections, name a film stock and a natural light source.
- Problem: iteration gets expensive. Fix: iterate on Nano Banana 2.1, finish here.

## Pick another model when
- Pick Nano Banana 2.1 instead for most edits, volume work and extreme banner shapes.
- Pick GPT Image 2.6 instead for slides, UI and charts built from exact data.
- Pick Kling Image 4.0 instead for 8k print output.
- Pick Ideogram V3 instead for a simple logo or wordmark.

## Price
From about $0.10 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
