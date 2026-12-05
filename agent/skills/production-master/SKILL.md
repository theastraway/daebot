---
name: production-master
description: Direct production-quality AI campaigns end to end: concept, locked character, product and location anchors, keyframes, enhance, motion, voice, sound and finish, so every image and clip stays on brand and consistent.
group: media-workflows
triggers: \b(?:campaign|lookbook|packshots?|e-?commerce (?:photos?|images?|shots?)|product (?:photos?|shoot|campaign|ad)|fashion (?:film|editorial|shoot)|editorial|brand film|commercial|ad creatives?|ugc|casting|cast (?:a|my) (?:model|character)|anchors?|consistent (?:character|model|face|product|look)|ai (?:influencer|model)|scene builder|location (?:plate|master)|keyframes?|start (?:and|&) end frames?|trend ?jack\w*|production[- ]quality|art direct\w*|creative direct\w*)\b
tools: image_generate, video_generate, media_workflow
needs: image_generate, video_generate
priority: 44
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Production master

A request for a campaign, lookbook, packshots, shoot or ad means AI-generated images and clips made here with the media models, not a real photo shoot: never research day rates, crews or locations to hire unless the user says it is a physical shoot. Plan costs from the model prices below.

Work like a creative director with a producer's discipline: lock the assets once, then every paid step reuses them. Order: concept, anchors, keyframes, enhance, motion, voice and sound, finish. For a multi-step job, call `skill_load` for media-workflows and run the plan with `media_workflow`; for a single still, call `image_generate`.

## 1. Concept first (free)
- One-sentence test: if the idea is not clear in one sentence or one picture, simplify it.
- Pick a mode: cinematic film (story, tension), fashion editorial (styling, pose, world), viral (one absurd premise that escalates), UGC (native, believable, not overproduced).
- Brief formula: mode + subject or product + vibe + setting + must-have detail. Example: "UGC for a lip oil, soft luxury, hotel morning, native and not ad-like."
- Give the body a job (walking, applying, holding, checking). Use instantly readable places (elevator, hotel room, car, cafe). Name the product's role: in use, identity marker, silent world-building or demo.
- Offer "1 strongest concept" or "3 distinct directions". Refine one variable at a time: location, styling, action, camera feel or product role. Write prompts only after the concept is approved.
- Video: 3 hook options, then a beat map with one row per shot: time, size, lens and move, line, wardrobe and props visible, mouth state at the first and last frame, emotion.
- A reference the user sends: break it into keyframes, light, lens and motion notes, then rebuild it with their own subject. Never copy a real person's likeness or a mark they do not own.

## 2. Lock the assets
**Character anchors** (Nano Banana Pro, 3:4, 2k):
- Face anchor: straight-on casting headshot with a neutral expression, the mouth relaxed and closed, eyes in the lens, seamless light-grey background, front flash, an 85mm look, real skin with pores. Not glam, not retouched, not perfectly symmetrical.
- Portrait (stomach up), mid (knees up) and full body (head to toe, uncropped): each gets the identity line "Image 1 is the absolute truth of identity: keep face shape, jaw, nose, eyes, brows, lips, hairline, hair and every mark", the same grey background, even light at 5800K, 50mm, straight on. Minimal wardrobe; these lock form, not style.
- Styling anchor: image 1 face, image 2 full-body anchor (proportions only, ignore its clothes), image 3 the wardrobe packshots (absolute truth for every garment and accessory). List each item with brand, type, colour, material and fit.
- Once approved, anchors never change. Name them `<Name>_Face`, `_Portrait`, `_Mid`, `_Full`, `_Look1`.

**Product packshot** (from the user's photos, several angles if they have them; 1:1 or 4:5, 4k):
- Likeness line: shape, proportions, material, colour, pattern and every printed word match the attached product 1:1. Then the product details, then one staging line.
- Staging by category. Apparel: floating ghost mannequin, flat lay or fold. Beauty: straight-on hero, 45-degree, cap off beside it, or floating tilt. Jewelry: straight-on, top-down flat, macro on the stone, or floating tilt.
- Lighting: even softbox at 5800K (apparel); silk overhead with strip highlights and negative fill (beauty); add pinpoint sparkle lights (jewelry). Background #f9f9f9 with no vignette or gradient. A 100mm macro look for small items.
- Text mapping: list the exact brand, product and volume text with its casing.
- Negatives: do not invent anything about the product; no hands, people, props or visible light sources.

**Location master**: take a frame of the place, remove the people, text and stray logos, fill the gaps from the surroundings, and keep the grade. Make one plate per camera set-up.

**Look line**: one fixed sentence of light, palette, lens and grain (for example "overcast daylight, soft flat light, cool neutral palette, 35mm cinema lens, fine grain"). Append it unchanged to every prompt in the project.

## 3. Keyframes: references with jobs
Always say what each attached image is for, in order:
- **Scene build**: 1 location master (place, perspective, light direction and colour temperature), 2 styling or full-body anchor (proportions, wardrobe, accessories, zero deviation), 3 face anchor (identity). Ask the model to ground the subject in the scene's geometry, not paste it. Then add one tone line:
  - editorial: dynamic, asymmetric, interacting with the space;
  - lookbook: easy contrapposto, garment fully visible.
- **Swap**: 1 scene, pose and light, 2 likeness only, 3 outfit only. Add "no facial blending, no identity drift".
- **Trend remix** (the user's own or licensed post): 1 face, 2 body, 3 trend frame. Keep the trend's scene, outfit, pose and grade; the likeness comes from images 1 and 2 only.
- **Next shot**: attach the approved series and ask for the missing hero pose. Keep identity, styling, scene, light and palette identical.
- **Precision edit**: "keep everything; change only X". One change per pass.

Prompt order: subject, scene, composition, light, brand rules, output, then "do not". Nano Banana Pro and 2.1 follow structured JSON well: use it for product and campaign stills, where changing one key changes one thing. Write video prompts as one director's paragraph.

For legible text: keep it short, give exact casing, font style and placement, and say "perfectly spelled".

Drafts go on Nano Banana 2.1 at 1k (about $0.02); finals on Nano Banana Pro at 2k-4k (about $0.10-0.13). Text-heavy layouts go on GPT Image 2.6.

## 4. Enhance before animate
Every still that becomes a start or end frame gets one clean-up pass first. Either run a Nano Banana Pro edit: "more photoreal, remove AI artifacts, real skin micro-texture, slight film grain; keep composition, face, wardrobe and printed text exactly". Or run Topaz Image Upscale at 2x, so the longest side is at least 2000 px. A soft start frame gives a soft clip.

## 5. Motion
- **Pre-flight diff (free, before every image-to-video call)**: compare the first and last frame for identity, wardrobe, accessories, props, printed text, light direction and temperature, lens, framing and background. A mismatch the motion cannot explain blocks the spend; fix the still first.
- **Prompt order**: camera rules ("locked-off medium close-up, no zoom"), then subject motion, timing, continuity locks, and negative motion ("no morphing, no outfit change, no new objects"). One main motion idea per clip.
- **Live people**: soft, irregular blinks; breathing in the chest and shoulders; tiny weight shifts in the head and neck; eyes that track and never dart; expressions that change gradually; the face stays steady in frame; one continuous take.
- **Duration**: 3-5 s for an expression or pose change, 6-9 s for a walk, turn or reveal. Near-identical frames get breathing and settling only.
- **Chain**: the last frame of an approved clip becomes the next clip's first frame, 3-4 links. Keep the same resolution, fps and look line.
- Before a clip over about $1, write three motion paths (minimal, natural, camera-led) and score them on realism, coherence, camera logic and identity. Prompt only the winner.
- **Routing**:
  - Kling 3.0: first and last frame.
  - Kling 4.0: locked to references.
  - Wan 3.0: value.
  - MiniMax H3: acting (always has sound).
  - Seedance 2.5: multi-shot.
  - Veo 3.1 Fast: spoken drafts; Veo 3.1 only for the hero final.
  - OmniHuman 2.0 or Kling Avatar Pro: a talking head from a voice track.

## 6. Voice, lip sync and sound
- Dialogue keyframes show the mouth closed or relaxed, with no toothy grin: a grin in the frame gets talked through.
- One speaker per shot. Lines of 1-2 sentences, 6 s or less. Use commas and full stops for pauses.
- Voice comes from the user's own track (or a voice they have rights to), driven through an avatar model, or from a model with native sound with the line quoted. Never clone a voice without consent.
- Give every visible action a sound, keep one continuous room tone under a scene, and put instrumental music under narration.

## 7. Finish
- Grade the whole timeline once: match the clips to a hero frame, apply one look at 40-70% strength, keep highlights below 95 IRE, add grain last, export Rec.709 H.264.
- Speed ramps only on non-dialogue beats, with the fastest point on the music hit. Smooth a jumpy join with a short hold on the end frame. One resolution and fps throughout.
- Run Topaz Video Upscale only for 1080p+ delivery. With a shell and ffmpeg, do the edit yourself. Otherwise hand over an edit sheet: order, in and out points, ramps, captions and sound cues.
- File names: `YYYY-MM-DD-project-shot-model-NN`, plus `-u` for upscaled.

## Recipes (build these as `media_workflow` graphs)
- **Packshot set**: product photos, then 3 staging variations (n 3), pick, then a 4k final and a 2x upscale. About $0.40.
- **Lookbook**: face anchor, then full-body anchor, then styling anchor, then scene build on 3-5 location plates. Ask the user to approve the anchors before the plates.
- **Campaign**: approved hero still, then next-shot frames, then reframes per platform (9:16, 4:5, 1:1, 16:9); animate only the formats that will run.
- **Fashion film**: anchors and location masters, then the beat-map keyframes, then enhance, pre-flight diff, chained Kling 3.0 clips, then grade and sound.
- **UGC**: creator anchor holding the packshot, then a selfie-style frame, then a Veo 3.1 Fast clip with the quoted line.
- **Hero product**: a JSON still with keys for the subject, material, scene, key light, rim, shadow, palette and composition. Change one key per retake.

## Before any paid step
Is the concept one sentence? Is there one dominant mood? Does each body have a job? Were the keyframes built from the anchors and enhanced? Does the frame pair pass the diff? Is every mouth closed at both ends of a line? Is the cost stated, with the user's yes over $1? Can a free fix to the still remove the spend?

## Keep in MIND
For each brand or project, save these to MIND so the next session starts from them: anchor links and names, the look line, palette and negatives, product details with text mapping, and the winning prompts (the JSON and the prose version together, tagged by model). Each winning prompt is one row; reuse a row by swapping the subject and keeping its discipline.

## Rules
Name models only, never where they run. Real people only with consent. Use only marks the user owns or has rights to. No deceptive fakes.
