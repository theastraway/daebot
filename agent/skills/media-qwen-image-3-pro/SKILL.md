---
name: media-qwen-image-3-pro
description: Qwen Image 3 Pro (Alibaba) image: Chinese and English text rendering; posters.
triggers: \bqwen\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Qwen Image 3 Pro

Model id: `qwen-image-3-pro`. Tool: `image_generate`. Made by Alibaba.

## Best at
- Dense text layouts in one pass: posters, menus, newspaper pages, infographics, packaging, storyboards.
- Native text in about 12 languages, Chinese and English on the same image; legible down to small type at 2k.
- UI and screen mockups: web pages, app screens, game and live-stream overlays.
- Edits and composites with up to 3 input images.
- negative_prompt and seed supported.

## Weak at / avoid for
- 1k and 2k only; no 4k (upscale with Topaz Image Upscale).
- MIND sends your prompt verbatim (the upstream rewriter is switched off), so write the whole scene yourself; still proofread every word.
- Accented Latin text (diacritics) and very small type are the usual spelling failures.
- Only 3 input images; not the best for keeping a person's identity through an edit.

## Inputs and limits (the live catalog wins if it differs)
- Prompt up to 5,000 characters.
- Reference images: up to 3.
- Aspect ratios: 1:1, 3:2, 2:3, 4:3, 3:4, 16:9, 9:16, 21:9 (default 16:9).
- Resolutions: 1k, 2k (default 1k).
- Also takes: negative_prompt, seed.

## How it reads prompts
- Lead with the job ("a 2:3 bilingual concert poster"), then layout top to bottom, then subject, light, style.
- Every word that must appear goes in quotes, typed in its own script: headline "新年快乐". Described text ("a sign about the sale") gets invented copy.
- Place text by relation, not pixels: "across the upper third", "directly beneath", "bottom edge", "larger than the subtitle". Give weight and style: bold condensed caps, brush calligraphy, script.
- Two scripts in one row: say "on the same line". Separate dense blocks with "thin rules between sections".
- End with "no other text" so empty space is not filled with lettering; put what keeps creeping in in negative_prompt ("watermark, extra text, garbled characters, blurry").
- Edits: pass photos in reference_photos (image 1, 2, 3 in that order). Say what changes and what stays: "Replace the sign text in image 1 with "OPEN"; keep the wall, light and angle."

## Settings recipes
- Draft at 1k (about $0.036); final with small text at 2k (about $0.067).
- Always set aspect_ratio: the default is 16:9, edits included. Poster 2:3 or 3:4; Instagram feed 1:1 or 3:4; Stories 9:16; YouTube thumbnail 16:9; banner 21:9.
- Fix the seed while you change one text line at a time.
- Edit: reference_photos [p1], aspect_ratio matching the photo, resolution 2k. Each input image adds about $0.003.

## Sample prompts
- A 2:3 Lunar New Year poster. A red lantern street at dusk fills the lower two thirds. Across the top, "新年快乐" in large gold brush calligraphy; directly beneath, "Happy New Year" in small white spaced capitals on the same center line. No other text.
- A café chalkboard menu, front view, warm light. Title "TODAY'S MENU" across the top in bold white chalk caps. Below, three lines with thin chalk rules between them: "Flat white 4.50", "Oat latte 5.00", "Matcha 5.50". Small doodle of a cup in the corner. No other text.
- A mobile app onboarding screen mockup on a phone, 9:16. Soft gradient background, a simple plant illustration in the center, headline "Grow every day" below it, a rounded green button "Get started" near the bottom edge. Clean UI, no other text.
- (reference_photos = product photo) Place the bottle from image 1 on a sunlit marble counter with a small card beside it reading "Limited Edition" in thin serif. Keep the bottle's shape, color and label unchanged.

## Failure modes and fixes
- Problem: a word comes back changed or extra lettering appears. Fix: shorter quoted strings, end with "no other text", fix the seed and rerun; for must-be-exact copy use GPT Image 2.6.
- Problem: edited photo comes back 16:9. Fix: set aspect_ratio to the photo's shape.
- Problem: small text unreadable. Fix: 2k, fewer lines, larger type.
- Problem: two languages misaligned. Fix: "on the same line" per row, or stack them explicitly.

## Pick another model when
- Pick GPT Image 2.6 instead when every character must be exact, or for transparent backgrounds and up to 16 references.
- Pick Ideogram V3 instead for logos and wordmarks.
- Pick Wan 2.7 Image Pro instead for 4k or edits with up to 9 images.
- Pick Nano Banana 2.1 instead to edit a photo while keeping a person's identity.

## Price
From about $0.036 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
