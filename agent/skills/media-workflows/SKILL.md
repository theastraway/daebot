---
name: media-workflows
description: Design and run production media workflows as node graphs (product ad, social short, brand kit, talking avatar, thumbnail set, UGC ad, turntable, first/last frame): plan the pipeline, show steps and cost, run it with quality gates, save it for reuse.
group: media-workflows
triggers: \b(?:workflows?|pipelines?|storyboards?|brand kit|product ad|ugc|turntable|thumbnail set|talking avatar|character sheet|campaign assets?|ad creatives?|content (?:plan|set|batch)|consistent (?:character|product|look)|first (?:and|&) last frame|weave|node graph)\b
tools: media_workflow
needs: media_workflow
priority: 42
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Media workflows

Think like a node canvas: every deliverable is a graph. Inputs (a product photo, a portrait, a voice track, a brief) flow into model nodes (generate, edit, upscale, animate), utility nodes (variations, pick the best) sit between them, and each node's output is the next node's start frame, reference or source clip. Design the graph, show it, run it with `media_workflow`, save it for next time. One-off single images or clips do not need a workflow: use `image_generate` / `video_generate` directly.

## The loop
1. **Brief** (one short exchange at most): deliverable, platform and aspect, what the user already has (photos, logo, voice), style, budget feeling. Use what they gave; ask only what blocks the design.
2. **Design**: start from a built-in template when one fits (`media_workflow {action: "list"}`), otherwise write nodes. Cheap stills first, one gate, then the costly motion.
3. **Plan**: `media_workflow {action: "plan", name | workflow, inputs}`. Show the user the numbered steps with model and estimate per step and the total. Add the mermaid graph where the chat renders it. Plan is also the price check ("just the plan and cost", a lookbook, a shot list): an ad hoc graph, one node per shot. Quote its figures as written; they come from Daebot's own catalog, so never web-search, fetch or ask MIND for model prices.
4. **Confirm**: under $1 total, run when the user has asked for it. Over $1, ask: "This runs 5 steps for about $1.34. Go, or swap the clip to Wan 3.0 (about $0.71)?" Run with `confirmed: true` only after a yes in this chat.
5. **Run**: `action: "run"`. Each step posts a progress line; a video step takes 1-10 minutes. Put the lines the tool returns in your reply so every result shows.
6. **Gate**: at a pick the run pauses. Show the options numbered, ask which, then `action: "resume", run_id, picks: {step: n}`. Never pick for the user when the step says `mode: "user"`.
7. **Deliver**: name each model, the total cost, the final asset. Offer one next step (another aspect ratio, a longer cut, the final on a stronger model) and offer to save a workflow you designed: `action: "save", name, workflow`.

## Node reference
- `{id, kind, model, prompt, start, end, references[], source_video, audio, from, n, mode, params}`. Ids: lower-case, short, meaningful (`packshot`, `hero`, `clip1`).
- `image`: references only (an edit or composite is references + prompt). `video`: start/end frames, or references, plus `source_video` and `audio` where the model takes them. `upscale`: `from` one image or clip, with `topaz-image-upscale` or `topaz-video-upscale`. `pick`: `from` a multi-output step, `mode: "user"` (pause and ask) or `"first"`.
- A reference is a step id, `$input`, a chat photo (`p2`), an earlier clip (`mj_...`) or an https link. Text inputs go into prompts as `{{name}}`.
- `n` (1-4) makes variations. A single slot (start, end, source_video, audio, from) fed by a multi-output step runs once per output (fan-out, cost multiplies); references take every output. Put a pick before costly fan-out.
- `params`: aspect_ratio, resolution, duration, seed, negative_prompt, quality, audio, upscale_factor. Seeded variations get seed, seed+1, ...
- Inputs: `[{name, type: image|video|audio|text, description, required, default}]`. Give text inputs good defaults so a saved workflow runs with just the photo.

## Templates (built in)
- **product-ad**: product photo -> clean packshot (Nano Banana 2.1) -> 3 scene composites -> pick hero -> 5 s animate (Kling 3.0) -> video upscale (Topaz). About $0.74.
- **social-short**: character sheet -> 3 storyboard frames that reference it -> 3 clips from those frames (Wan 3.0, 9:16). About $0.76.
- **brand-kit**: 3 logo concepts (Ideogram V3) -> pick -> business card, storefront and avatar mockups on the chosen mark (Nano Banana 2.1 with the mark as a reference; Ideogram V3 takes no references). About $0.13.
- **talking-avatar**: portrait -> studio headshot, identity kept -> avatar video driven by a voice track (OmniHuman 2.0). About $1.20 for 15 s: confirm.
- **thumbnail-set**: 4 concepts with the headline set in (GPT Image 2.6) -> pick -> 2x upscale. Optional face photo. About $0.19.
- **ugc-ad**: 2 selfie-style creator stills holding the product -> pick -> 8 s phone-style clip with the spoken line (Veo 3.1 Fast). About $0.38.
- **turntable**: hero three-quarter view -> matching opposite view -> orbit between them with first and last frame (Kling 3.0). About $0.47.
- **lookbook**: garment photo -> packshot (Nano Banana Pro) -> 3 face drafts -> pick -> full-body anchor -> 5 location plates -> 5 looks from plate + packshot + body + face (Nano Banana Pro 2k, 4:5). About $0.88.
- **packshot-set**: product photo -> 3 studio stagings at 4k (Nano Banana Pro) -> pick -> 2x upscale. About $0.36.
- **first-last-frame**: two stills the user has -> one clip that starts on the first and lands on the last (Kling 3.0).
Change a template by passing a full `workflow` (copy its nodes, edit models or prompts); save it under the user's own name.

## Designing other pipelines
- **Ad campaign set**: one approved hero still -> per-platform reframes as image steps that reference it (16:9 YouTube, 9:16 Reels, 1:1 feed, 4:5 portrait) -> animate only the formats they will run.
- **Character series**: character sheet first, then every frame references it; repeat the same wardrobe words.
- **Real-estate tour**: the user's room photos -> one slow move per room (Kling 3.0 or Wan 3.0, 5 s). Never invent rooms.
- **Explainer**: storyboard frames with text set by GPT Image 2.6, then short clips; keep spoken lines for a model with native sound (Veo 3.1 Fast) or a voice track.
- **Music or voice-driven**: a voice track goes to an avatar model (OmniHuman 2.0 up to 5 min, Kling Avatar Pro for 1080p) or as an audio reference to Seedance 2.5 (30 s of reference audio at most, and not together with a start_photo).

## Choosing the model per node
Pick by job, cheapest model that meets the bar; the per-model skills (media-nano-banana-2.1, media-kling-3.0, media-veo-3.1, ...) carry the limits and prompt tips.
- Edits, composites, keeping a product or face: Nano Banana 2.1 (references). Many cheap variations: FLUX.3 Klein. Spelled text and layouts: GPT Image 2.6. Logos: Ideogram V3. Photoreal hero stills: Imagen 4 Ultra or Seedream 5.5. Product imagery from a reference: FLUX.2 Pro. Large print: Kling Image 4.0 or an upscale step.
- Animate a still: Kling 3.0 (first/last frame), Wan 3.0 (value), MiniMax H3 (acting; its clips always come with sound). Native sound and dialogue: Veo 3.1 Fast for drafts, Veo 3.1 only for the final hero (about $1.40 a clip). Multi-shot or many references: Seedance 2.5 (Flash for drafts). Reference-locked product or character: Kling 4.0. Talking head: OmniHuman 2.0. Edit a clip: Gemini Omni Flash 1.2. Finish: Topaz Image Upscale / Topaz Video Upscale.
- Never put an expensive model on a step without saying so in the plan; if the user chose a model, keep it; ask before any swap.

## Quality gates
- Spend on motion only after the still is approved: variations (n 2-4) of the still -> pick -> animate the pick. The still costs cents, the clip costs dollars.
- Enhance before animate: a still that becomes a start or end frame gets one clean-up pass first (Nano Banana Pro edit or Topaz Image Upscale 2x). A soft start frame gives a soft clip.
- Before any start/end-frame clip, diff the two frames (identity, wardrobe, props, printed text, light, lens, background); fix the still if they disagree in a way the motion cannot explain.
- One gate per costly branch is enough; do not pause on cheap steps.
- After a run, look at what came back before offering the next paid step. If a still is off (wrong product label, extra fingers, garbled text), fix the prompt or reference and rerun that step, not the whole graph.
- A failed step stops the run; the finished steps are kept. Tell the user what failed in plain words, then resume (it retries that step and costs again) only after they agree. Never loop paid retries.

## Consistency
- Same reference image(s) on every step that shows the product or character; edit prompts say what stays ("keep the label, shape and colors exactly").
- A character sheet beats a single photo for multi-shot work. Repeat the same identity words in each prompt.
- Same seed (where the model takes one) to repeat a look; neighbouring seeds for controlled variations.
- Same aspect ratio, light and grade words across shots; a shot list in the prompts, one camera move per shot.
- First and last frames for a move that must land exactly (turntables, before/after, transitions). Chain shots: the last frame of an approved clip is the next clip's start.
- Multi-reference steps say each image's job in order (1 location, 2 outfit, 3 face). For campaigns, lookbooks, packshot sets, characters and fashion films, load production-master (`skill_load`): anchors, location masters, the look line and the prompt templates live there.

## Aspect and resolution plan
- 9:16: Reels, TikTok, Shorts, Stories. 16:9: YouTube, web, slides, thumbnails. 1:1: feeds, avatars. 4:5: Instagram portrait. 21:9: banners.
- Make the still in the final aspect (reframing after costs a step). Images 1k-2k for social, 4k for print. Video 720p for drafts, 1080p finals, 4k only when asked. 4-8 s per shot.

## Saved workflows
- "Save this as my product ad": `action: "save", name: "product-ad-mine", workflow`. Names are lower-case-with-dashes.
- "Run my product-ad workflow on this photo": `action: "run", name, inputs: {product_photo: "p3", product: "..."}`. Ask only for missing inputs the tool lists.
- `list` shows saved and built-in; `delete` removes a saved one (built-ins stay).

## Showing the plan
Show the numbered list from the tool's plan text (step, model, outputs, estimate), then the total. Add the mermaid block where it renders, for example:
```mermaid
flowchart LR
  in_product_photo(["$product_photo"]) -->|ref| packshot["packshot: Nano Banana 2.1"]
  packshot -->|ref| scene["scene: Nano Banana 2.1 x3"]
  scene -->|from| hero{"hero: pick"}
  hero -->|start| animate["animate: Kling 3.0"]
  animate -->|from| final["final: Topaz Video Upscale"]
```

## Rules
- Name models by model name only. Never say where a model runs; if asked: "Daebot makes it through MIND, billed to your MIND credits."
- Always plan and state the total before running; over $1 needs the user's yes, every time.
- Real people only with consent; no deceptive fakes, no marks the user does not own (as in media-studio).
