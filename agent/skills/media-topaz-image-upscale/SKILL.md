---
name: media-topaz-image-upscale
description: Topaz Image Upscale (Topaz Labs) image: enlarge and sharpen a finished image.
triggers: \b(?:upscale|enlarge|enhance|sharpen)\b.*\b(?:image|photo|picture)\b|\btopaz\b
needs: image_generate
priority: 45
license: FSL-1.1-ALv2
source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)
---
# Topaz Image Upscale

Model id: `topaz-image-upscale`. Tool: `image_generate`. Made by Topaz Labs.

## Best at
- Enlarging and sharpening a finished image (a chat photo or one made earlier).

## Inputs and limits (the live catalog wins if it differs)
- No prompt.
- Reference images: 1 to 1.
- upscale_factor: 1, 2, 4.

## Prompting tips
- Pass the photo in reference_photos (one photo id). No prompt.
- upscale_factor 2 for screens, 4 for print from a small source.

## Sample prompts
- image_generate { model: "topaz-image-upscale", reference_photos: ["p3"], upscale_factor: "4" }

## Price
From about $0.056 per image at the cheapest setting. Failed jobs are free. The tool states the live estimate.
