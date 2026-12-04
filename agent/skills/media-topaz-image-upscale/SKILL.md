---
name: media-topaz-image-upscale
description: Topaz Image Upscale (Topaz Labs) image: enlarge and sharpen a finished image.
triggers: \b(?:upscale|enlarge|enhance|sharpen)\b.*\b(?:image|photo|picture)\b|\btopaz\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)
---
# Topaz Image Upscale

Model id: `topaz-image-upscale`. Tool: `image_generate`. Made by Topaz Labs.

## Best at
- Enlarging a finished image for print, big screens or crops: factor 2 doubles width and height, 4 quadruples them.
- Recovering detail and removing noise and JPEG blocking from a small or compressed photo.
- Factor 1: clean-up at the same size.

## Weak at / avoid for
- Cannot fix content: wrong anatomy, garbled text, bad composition or the wrong product stay. Edit or regenerate first.
- Can invent fine texture; tiny text and small faces may shift at factor 4.
- One image per job, JPG, PNG or WEBP up to 10 MB. No prompt, no style change.

## Inputs and limits (the live catalog wins if it differs)
- No prompt.
- Reference images: 1 to 1.
- upscale_factor: 1, 2, 4.

## How it reads prompts
- No prompt. Pass one photo: reference_photos = ["p3"] (a chat photo or an image made earlier), or reference_image_urls = [https link].
- Pick the factor from the target: a 1024 px image x2 = 2048 px, x4 = 4096 px. Print at 300 dpi needs about 3000 px for 10 inches.
- Fix content first (edit or regenerate), then upscale as the last step; never upscale drafts.
- When text, logos or a known face must stay exactly as they are, prefer factor 2 over 4.

## Settings recipes
- Screen and social: factor 2 (about $0.056).
- Print or poster from a 1k-2k image: factor 4 (about $0.11).
- Factor 1 to clean a noisy or compressed image without changing its size.
- Upscale the approved final only, as the last step of a workflow.

## Sample prompts
- image_generate { model: "topaz-image-upscale", reference_photos: ["p3"], upscale_factor: "4" }
- image_generate { model: "topaz-image-upscale", reference_photos: ["p1"], upscale_factor: "1" }
- image_generate { model: "topaz-image-upscale", reference_image_urls: ["https://...photo.jpg"], upscale_factor: "2" }

## Failure modes and fixes
- Problem: upload rejected. Fix: convert to JPG, PNG or WEBP under 10 MB.
- Problem: plastic skin or crunchy edges. Fix: factor 2 instead of 4.
- Problem: text still garbled. Fix: regenerate with GPT Image 2.6, then upscale.

## Pick another model when
- Pick Kling Image 4.0 instead when a new image can be made at 8k directly.
- Pick Nano Banana 2.1 instead when content must change before enlarging.

## Price
From about $0.056 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
