#!/usr/bin/env python3
"""Regenerates the media skills and the shipped model list from MIND's live media catalog.

  curl -s -H "X-API-Key: $MIND_API_KEY" https://m-i-n-d.ai/developer/v1/media/models > /tmp/media-models.json
  python3 agent/scripts/gen-media-skills.py /tmp/media-models.json

Writes agent/skills/media-<id>/SKILL.md for every public model id (inputs, limits and the "from" price come from the catalog; the
best-at text, tips and sample prompts are the hand-written table T below) and agent/src/tools/media-catalog.ts (the fallback list).
A model in the catalog with no entry in T stops the script: write its entry first. Never put a hosting vendor's name in T
(test/tools/media.test.ts fails on one). Standard library only."""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
AGENT = os.path.dirname(HERE)
raw = json.load(open(sys.argv[1]))
CAT = raw["models"] if isinstance(raw, dict) else raw
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(AGENT, "skills")
CATALOG_TS = os.path.join(AGENT, "src", "tools", "media-catalog.ts")
BY = {m["id"]: m for m in CAT}

# id -> (trigger regex, best-at bullets, prompting tips, sample prompts)
T = {
"veo-3.1": (r"\bveo(?: ?3(?:\.1)?)?(?![\d.]| ?3| ?fast)",
 ["Cinematic, photoreal shots with believable light, texture and camera work.",
  "Native sound in the same pass: ambience, effects, music and spoken dialogue with lip sync.",
  "Following a detailed shot description closely, including camera moves and timing.",
  "First-and-last-frame transitions (start_photo + end_photo)."],
 ["Structure: shot and lens, subject, action, camera move, setting and light, style, then audio.",
  "Dialogue in quotes with the speaker named: A barista looks up and says: \"Your usual?\" About 15-20 words fit 8 seconds.",
  "Describe sound on its own line: \"Audio: espresso hiss, low cafe chatter, soft jazz.\" Say \"no music\" when you want none.",
  "Add \"no subtitles, no on-screen text\" to keep captions out.",
  "One camera move per clip. With a start frame, describe only what moves.",
  "It takes frames, not reference images: for a character from references use Veo 3.1 Fast or Seedance 2.5."],
 ["Close-up, 85mm, shallow depth of field. An old fisherman mends a net on a wooden dock at dawn, then looks up and smiles. Soft golden backlight, mist on the water. Audio: gulls, gentle waves. He says: \"Sea's calm today.\"",
  "Wide drone shot gliding over a neon city in heavy rain at night, slowly descending toward a single red umbrella crossing an empty street. Photoreal, anamorphic flares. Audio: rain, distant traffic, low synth pad."]),
"veo-3.1-fast": (r"\bveo ?3(?:\.1)? ?fast\b",
 ["Veo 3.1 look and native sound at a fraction of the price: drafts, social clips, iterations.",
  "Reference images (up to 3) to hold a character or product, which full Veo 3.1 does not take.",
  "Start and end frames."],
 ["Write the prompt you would give Veo 3.1; draft here, then make the final on Veo 3.1 if the user wants more polish.",
  "With references, name what each one is for: \"the woman in the first image wears the jacket from the second\".",
  "Keep dialogue short and in quotes."],
 ["Medium shot, a chef in a busy kitchen flips a pan of vegetables, flames leap up, he grins at the camera. Warm tungsten light. Audio: sizzling, clatter. He says: \"Order up!\"",
  "(reference_photos = mascot) The mascot from the reference waves hello on a sunny beach, then runs toward the camera. Bright 3D animation. Audio: waves, a cheerful whistle."]),
"seedance-2.5": (r"\bseedance\b(?! ?2(?:\.5)? ?flash)",
 ["Multi-shot storytelling in one clip, with cuts that keep the same character, wardrobe and setting.",
  "Multimodal references: up to 30 images, 10 videos and 10 audio clips steer one job.",
  "Long takes (4 to 30 s), strong fluid motion, up to 4k.",
  "Sound on or off (audio switch)."],
 ["For multi-shot, number the shots: \"Shot 1 (wide): ... Shot 2 (close-up): ...\" and repeat the key character description in each.",
  "Tie references to roles: \"the dancer from image 1 in the outfit from image 2, moving like the clip in video 1\".",
  "Name motion precisely: \"spins twice and lands in a crouch\", \"camera whips right to follow\".",
  "Draft on Seedance 2.5 Flash at 480p and 5 s before a long or 4k final."],
 ["Shot 1 (wide, golden hour): a skateboarder in a yellow hoodie rolls down an empty parking ramp. Shot 2 (low tracking): he pops a kickflip and lands it. Shot 3 (close-up): he grins, catching his breath. Handheld energy, film grain. Sound: wheels on concrete, a clean landing clack.",
  "(reference_photos = product + model) The model from image 1 lifts the perfume bottle from image 2 toward the light, slow push in, soft studio haze, luxury commercial look."]),
"seedance-2.5-flash": (r"\bseedance ?2?(?:\.5)? ?flash\b",
 ["Faster, cheaper Seedance for drafts and iterations, with the same reference-driven control.",
  "Up to 10 images, 5 videos, 5 audio clips; 480p or 720p; 4 to 30 s."],
 ["Prompt it exactly like Seedance 2.5 so a draft carries over to the final.",
  "Use it to test motion and timing; move to Seedance 2.5 for 1080p or 4k."],
 ["A paper airplane glides through a sunlit office, weaves between desks and lands on a laptop keyboard. Camera follows at desk height. Sound: soft whoosh, keyboard clack."]),
"kling-4.0": (r"\bkling ?4(?:\.0)?\b(?! ?image)",
 ["Character and product consistency from up to 10 reference images and 5 reference videos.",
  "Long clips (3 to 30 s) up to 4k, with native sound.",
  "Commercial work where the product must look exactly like the photos."],
 ["It works from references, not a start frame: pass product or character photos as reference_photos.",
  "Say which reference is which in the prompt, and describe the action and camera in plain steps.",
  "Keep text and logos simple; add exact typography in an edit afterward."],
 ["(reference_photos = sneaker shots) The sneaker from the references rotates on a glossy black turntable while a light sweep crosses it; slow 180-degree orbit, studio haze, premium ad look. Sound: subtle whoosh."]),
"kling-3.0": (r"\bkling ?3(?:\.0)?\b",
 ["Smooth, realistic human motion and faithful image-to-video.",
  "First-and-last-frame control (start_photo + end_photo).",
  "Optional sound (audio switch), 3 to 15 s, up to 4k."],
 ["With a start image, describe only the motion and the camera; it keeps the look.",
  "Give body action step by step: \"she turns toward the window, then smiles slightly\".",
  "Name the camera move and its speed: \"slow dolly in\", \"orbit left\".",
  "Prompts are short here (about 2,500 characters at most)."],
 ["(start_photo = portrait) She turns her head toward the window light, blinks, and a soft smile forms; slow push in, warm afternoon light.",
  "Medium shot, a dancer in a flowing red dress spins in an empty marble hall, fabric trailing; camera tracks around her at waist height. Dust in the light. Sound on: footsteps, soft strings."]),
"wan-3.0": (r"\bwan ?3(?:\.0)?\b",
 ["Long takes up to 30 s at good value, 1080p by default.",
  "Multimodal references: images, videos and audio clips in one job.",
  "Frames or references; sound on or off; a seed to repeat a look."],
 ["For long takes, describe the arc (beginning, middle, end) so the clip does not stall.",
  "Use an audio clip in audio_urls to drive the mood or the speech when you have one.",
  "Draft at 480p; finals at 1080p."],
 ["A paper lantern festival on a river at night, lanterns drifting past as the camera floats slowly downstream for the whole take. Warm glow, reflections. Sound: soft crowd murmur, water, a bamboo flute."]),
"minimax-h3": (r"\b(?:minimax|hailuo)\b(?! ?h3 ?image)",
 ["Expressive human motion and acting: faces, gestures, dance, sport.",
  "2k output by default, 4 to 15 s, start and end frames.",
  "This is the Hailuo line."],
 ["Lead with the performance: what the person feels and does, then the camera.",
  "One subject, one clear action; it rewards clarity over detail.",
  "No sound: plan music or voice separately."],
 ["Close-up, a young violinist closes her eyes and sways into a long, emotional note on a dim stage; a single spotlight, slow push in.",
  "A golden retriever leaps off a dock into a lake in slow motion, water splashing in a wide arc; camera low at water level."]),
"pixverse-v6-max": (r"\bpixverse\b",
 ["Stylized and anime motion at a very low price per second.",
  "Many aspect ratios, 360p to 1080p, 1 to 15 s, optional sound, a seed."],
 ["Name the style first: \"anime, cel shading\", \"claymation\", \"pixel art\".",
  "Great for social loops and quick ideas; for photoreal finals use Veo 3.1 or Kling."],
 ["Anime style, cel shading: a girl on a rooftop at sunset, her scarf whipping in the wind as cherry petals swirl past; camera slowly circles her. Sound on: wind, distant city."]),
"ltx-2.5-pro": (r"\bltx\b",
 ["Spoken dialogue from quoted text, with native sound.",
  "High frame rate, clean motion; 6, 8 or 10 s at 720p or 1080p; a seed."],
 ["Put the exact words in quotes and say who speaks and how.",
  "Keep one speaker per clip for the cleanest lip sync."],
 ["Medium shot, a news anchor at a sleek desk looks into the camera and says calmly: \"Good evening. Here is what happened today.\" Studio lighting, slight push in."]),
"gemini-omni-flash-1.2": (r"\bgemini omni\b|\bomni flash\b",
 ["Editing an existing clip with a prompt (pass it in source_videos or video_urls).",
  "Reference images (up to 6) or start and end frames; native sound; very low cost per second."],
 ["For an edit, say what changes and what must stay: \"keep the actors and camera move; make it night with rain\".",
  "Pass a clip made earlier in this chat by its job id in source_videos."],
 ["(source_videos = earlier clip) Keep the people, their motion and the camera exactly; change the season to winter with falling snow and breath visible in the cold."]),
"grok-imagine-video": (r"\bgrok imagine(?: video)?\b|\bgrok video\b",
 ["The cheapest quick clips; playful motion from a still.",
  "6 to 30 s, 480p by default (up to 1080p), up to 7 images."],
 ["Short, vivid prompts; lead with the hook or the joke.",
  "No sound: add music afterward if needed."],
 ["(start_photo = corgi astronaut image) The corgi bounces in low gravity, ears flopping, then gives a proud salute; static wide shot."]),
"omnihuman-2.0": (r"\bomnihuman\b|\btalking (?:avatar|head|photo)\b",
 ["A talking avatar from one photo and one audio track, with lip sync up to 5 minutes.",
  "Output length follows the audio."],
 ["Needs exactly one start_photo (a clear, front-facing face) and one audio_urls track (the voice).",
  "The prompt (300 characters) only steers expression and gesture: \"warm, confident, small nods\".",
  "Only animate people who agreed to it."],
 ["(start_photo = founder headshot, audio_urls = recorded intro) Friendly and confident, small natural nods, occasional smile."]),
"kling-avatar-pro": (r"\bkling avatar\b",
 ["1080p talking avatar from one photo and one audio track.",
  "Prompted expression and camera."],
 ["One start_photo and one audio_urls track. Describe the delivery and a gentle camera move in the prompt.",
  "Only animate people who agreed to it."],
 ["(start_photo = presenter, audio_urls = voiceover) Speaks warmly to camera, hands occasionally gesturing, slow push in, soft office background."]),
"topaz-video-upscale": (r"\b(?:upscale|enhance|sharpen)\b.*\b(?:video|clip)\b|\btopaz\b",
 ["Sharpening and enlarging a finished clip (yours or one made earlier)."],
 ["Pass the clip in source_videos (a job id from this chat) or video_urls. No prompt.",
  "upscale_factor 2 is the usual choice; 4 for a small source going to a big screen. Output length follows the input."],
 ["video_generate { model: \"topaz-video-upscale\", source_videos: [\"mj_...\"], upscale_factor: \"2\" }"]),
"nano-banana-2.1": (r"\bnano ?banana(?: ?2(?:\.1)?)?\b(?! ?pro)",
 ["Photo edits by instruction that keep identity: change clothes, background, light, season.",
  "Composing several photos into one scene (up to 10 references).",
  "Text in images; very wide aspect range (up to 8:1 and 1:8), 1k to 4k."],
 ["For edits, say what changes and what stays: \"Keep her face, hair and pose. Replace the background with a sunlit Paris street.\"",
  "Refer to images by order: \"the person in the first image\", \"the logo from the second\".",
  "For a series, reuse the same references and change only the scene. Chain edits: each result is a new chat photo."],
 ["(reference_photos [p1]) Keep the room, furniture and camera angle exactly. Make it a cozy winter evening: warm lamps on, snow outside the window.",
  "(reference_photos [p1, p2]) The woman from the first image holds the coffee bag from the second at a sunny cafe table, smiling; natural light, label readable."]),
"gpt-image-2.6": (r"\bgpt[- ]?image\b",
 ["Following long, exact instructions with many elements in set places.",
  "Typography and layouts: posters, menus, UI, slides, infographics.",
  "Transparent backgrounds; edits with up to 16 references."],
 ["Put every word that must appear in quotes and say where and how it looks.",
  "List layout like a design brief: grid, sections, icons, colors.",
  "quality: low for concepts, medium or high for finals, xhigh/max only when small text must be perfect (costs more).",
  "Ask for \"transparent background\" for stickers, icons and logos."],
 ["A one-page infographic titled \"How to brew pour-over\" with four numbered steps: \"1 Heat water\", \"2 Rinse filter\", \"3 Bloom\", \"4 Slow pour\". Flat vector icons, navy and coral, lots of white space, 2:3.",
  "A cafe chalkboard menu reading \"Today's Specials\": \"Oat Latte $4.50\", \"Cardamom Bun $3.75\". Hand-drawn chalk lettering, small doodled leaves."]),
"nano-banana-pro": (r"\bnano ?banana ?pro\b",
 ["Studio-grade detail and the most careful reasoning about the scene.",
  "Infographics, diagrams and dense, correct text; up to 8 references; 1k to 4k."],
 ["Use it when quality matters more than price (it costs several times Nano Banana 2.1).",
  "Describe the information to show, not only the look; it lays out content well."],
 ["A clean annotated diagram of a bicycle drivetrain with labels \"Chainring\", \"Chain\", \"Cassette\", \"Derailleur\"; white background, thin leader lines, textbook style, 4:3."]),
"seedream-5.5": (r"\bseedream\b",
 ["Photoreal scenes at low cost: people, food, interiors, products.",
  "Posters with structured text; edits with up to 10 references; up to 3k."],
 ["Photo language works well: lens, light setup, surface and props.",
  "Keep label text in quotes; list poster text blocks top to bottom."],
 ["Product photo of an amber glass serum bottle on a wet black stone, water droplets, a green leaf behind, soft top light with a bright rim, macro look, label reads \"LUMA 02\"."]),
"kling-image-4.0": (r"\bkling image\b|\bkling ?4(?:\.0)? image\b",
 ["Consistent characters from up to 10 references.",
  "Very large outputs: 2k, 4k, 8k."],
 ["Pass the character sheet or photos as references, then change only scene, pose and outfit.",
  "Use 8k only for print; it costs more and the file is large."],
 ["(reference_photos = character sheet) The same girl from the references, now in a rain-soaked Tokyo alley at night holding a clear umbrella, neon reflections, cinematic still."]),
"grok-imagine-image-2.0": (r"\bgrok imagine image\b|\bgrok image\b",
 ["Fast, bold concepts and quick edits (up to 5 references)."],
 ["Short, vivid prompts; name the style outright.",
  "For exact text use GPT Image 2.6; for photoreal finals Seedream 5.5 or Imagen 4 Ultra."],
 ["A corgi in a tiny astronaut suit planting a flag on the moon, glossy 3D toy style, bright studio light."]),
"flux-2-pro": (r"\bflux ?\.?2\b",
 ["Product and brand imagery with a clean commercial finish.",
  "Multi-reference edits (up to 8)."],
 ["Describe the set like a product photographer: surface, backdrop, key and rim light, props.",
  "Use references for the exact product and for a brand style frame."],
 ["(reference_photos = product) The headphones from the reference on a pale sandstone plinth, soft shadow, warm beige backdrop, single key light from the left, minimal premium ad."]),
"flux-3-klein": (r"\bflux ?\.?3\b|\bklein\b",
 ["The cheapest high-quality images: fast iteration and many variations.",
  "Edits with up to 10 references, up to 4k, a seed."],
 ["Iterate here, then move the winning prompt to a pricier model if needed.",
  "Fix the seed to change one thing at a time."],
 ["Isometric illustration of a tiny coffee shop on a floating island, soft pastel palette, clean shapes, gentle shadows."]),
"qwen-image-3-pro": (r"\bqwen\b",
 ["Chinese and English text rendering; posters.",
  "Negative prompt and seed supported; edits with up to 3 references."],
 ["Put the exact text in quotes in the language it must appear in.",
  "Use negative_prompt for what keeps creeping in (\"watermark, extra text\")."],
 ["A Lunar New Year poster: a red lantern street at dusk, headline \"新年快乐\" in gold brush calligraphy at the top and \"Happy New Year\" small beneath, 2:3."]),
"wan-2.7-image-pro": (r"\bwan ?2\.7\b",
 ["4k text-to-image and multi-image edits (up to 9 references); a seed."],
 ["Good value at 2k-4k for scenes and edits; describe composition and light clearly."],
 ["A misty mountain monastery at sunrise, prayer flags in the foreground, warm light breaking through clouds, wide landscape, 21:9."]),
"minimax-h3-image": (r"\bminimax h3 image\b|\bh3 image\b",
 ["Very low cost stills up to 4k; a seed."],
 ["Text-to-image only (no references). Use it for drafts and volume."],
 ["Flat-lay of a breakfast table from above: croissants, berries, coffee, linen napkin, bright morning light."]),
"ideogram-v3": (r"\bideogram\b",
 ["Logos, typography and graphic design."],
 ["Spell the wordmark in quotes and describe the letterforms (geometric sans, slab serif, script).",
  "quality: turbo for options, quality for the final. Negative prompt and seed supported.",
  "Only design marks the user owns or is creating."],
 ["A minimal logo for a bakery named \"Rise & Crumb\": a simple wheat stalk forming the R, warm brown on cream, flat vector, centered, lots of space."]),
"imagen-4-ultra": (r"\bimagen\b",
 ["Photorealism and fine detail; negative prompt and seed."],
 ["Write it like a photo brief: subject, lens, light, setting, mood.",
  "Text-to-image only; for edits use Nano Banana 2.1."],
 ["Portrait of a weathered sailor with a white beard, 85mm, soft overcast light, sea spray in the air, sharp eyes, muted blue palette."]),
"topaz-image-upscale": (r"\b(?:upscale|enlarge|enhance|sharpen)\b.*\b(?:image|photo|picture)\b|\btopaz\b",
 ["Enlarging and sharpening a finished image (a chat photo or one made earlier)."],
 ["Pass the photo in reference_photos (one photo id). No prompt.",
  "upscale_factor 2 for screens, 4 for print from a small source."],
 ["image_generate { model: \"topaz-image-upscale\", reference_photos: [\"p3\"], upscale_factor: \"4\" }"]),
}

missing = set(BY) - set(T)
if missing:
    sys.exit("no hand-written entry in T for: " + ", ".join(sorted(missing)))
gone = set(T) - set(BY)
if gone:
    print("note: in T but no longer in the catalog (their skill folders are left alone; delete them by hand): " + ", ".join(sorted(gone)))

def limits(m):
    i = m["inputs"]; out = []
    p = i.get("prompt")
    if p is None: out.append("No prompt.")
    elif not p.get("required", True): out.append(f"Prompt optional (up to {p.get('max_length')} characters).")
    elif p.get("max_length"): out.append(f"Prompt up to {p['max_length']:,} characters.")
    def rng(k, label):
        r = i.get(k)
        if r: out.append(f"{label}: {r['min']} to {r['max']}." if r['min'] else f"{label}: up to {r['max']}.")
    rng("image_urls", "Images (start/end frames or references)" if m["kind"] == "video" else "Reference images")
    rng("video_urls", "Videos")
    rng("audio_urls", "Audio tracks")
    if i.get("image_modes"): out.append("Images used as: " + " or ".join({"frames": "first/last frames", "reference": "references"}[x] for x in i["image_modes"]) + ".")
    d = i.get("durations")
    if d:
        if "values" in d: out.append("Duration: " + ", ".join(str(x) for x in d["values"]) + f" s (default {i.get('default_duration')}).")
        else: out.append(f"Duration: {d['min']} to {d['max']} s (default {i.get('default_duration')})" + (", follows the input." if d.get("note") else "."))
    if i.get("aspect_ratios"): out.append("Aspect ratios: " + ", ".join(i["aspect_ratios"]) + (f" (default {i['default_aspect_ratio']})." if i.get("default_aspect_ratio") else "."))
    if i.get("resolutions"): out.append("Resolutions: " + ", ".join(i["resolutions"]) + (f" (default {i['default_resolution']})." if i.get("default_resolution") else "."))
    if i.get("qualities"): out.append("Quality: " + ", ".join(i["qualities"]) + ".")
    if m["kind"] == "video":
        out.append("Sound: native, always on." if i.get("native_audio") else ("Sound: switchable (audio true/false)." if i.get("audio") else "Sound: none."))
    extra = [k for k in ("negative_prompt", "seed") if i.get(k)]
    if extra: out.append("Also takes: " + ", ".join(extra) + ".")
    if i.get("upscale_factors"): out.append("upscale_factor: " + ", ".join(i["upscale_factors"]) + ".")
    return out

def price(m):
    p = m["price"]; u = p["from_usd"]
    s = f"${u:.2f}" if u >= 0.1 else f"${u:.3f}"
    unit = {"second": "per second", "clip": "per clip", "image": "per image"}.get(p["unit"], "per " + p["unit"])
    line = f"From about {s} {unit} at the cheapest setting"
    if p.get("note"): line += f" ({p['note'].rstrip('.')})"
    line += ". Failed jobs are free. The tool states the live estimate"
    if m["kind"] == "video": line += "; over $1, ask the user first"
    return line + "."

for mid, (trig, best, tips, samples) in T.items():
    if mid not in BY:
        continue
    m = BY[mid]
    tool = "video_generate" if m["kind"] == "video" else "image_generate"
    name = f"media-{mid}"
    desc = f"{m['name']} ({m['maker']}) {m['kind']}: " + "; ".join(m["best_for"]) + "."
    body = [f"# {m['name']}", "", f"Model id: `{mid}`. Tool: `{tool}`. Made by {m['maker']}.", "", "## Best at"] + [f"- {b}" for b in best]
    body += ["", "## Inputs and limits (the live catalog wins if it differs)"] + [f"- {x}" for x in limits(m)]
    body += ["", "## Prompting tips"] + [f"- {t}" for t in tips]
    body += ["", "## Sample prompts"] + [f"- {s}" for s in samples]
    body += ["", "## Price", price(m)]
    head = "\n".join(["---", f"name: {name}", f"description: {desc}", f"triggers: {trig}", f"needs: {tool}", "priority: 45", "license: FSL-1.1-ALv2",
                      "source: daebot (own text; inputs and prices from MIND's media catalog, prompting tips from the model makers' public guidance)", "---", ""])
    os.makedirs(os.path.join(OUT, name), exist_ok=True)
    with open(os.path.join(OUT, name, "SKILL.md"), "w") as f:
        f.write(head + "\n".join(body) + "\n")
    print(name, len("\n".join(body)))

# The fallback list the tools describe themselves with before MIND's live list loads.
models = []
for m in CAT:
    m = dict(m); m["price"] = {k: v for k, v in m.get("price", {}).items() if k != "billing"}
    models.append(m)
with open(CATALOG_TS, "w") as f:
    f.write("// The media catalog Daebot ships with, so image_generate and video_generate describe themselves before MIND's live list\n"
            "// (GET /developer/v1/media/models) has loaded or when MIND cannot be reached. The live list always replaces it.\n"
            "// GENERATED by scripts/gen-media-skills.py from MIND's public catalog; \"from\" prices only feed the up-front estimate.\n"
            "import type { MediaModel } from \"./media.ts\";\n\n"
            "export const FALLBACK_MODELS: MediaModel[] = [\n" + "".join("  " + json.dumps(m) + ",\n" for m in models) + "];\n")
print("wrote", CATALOG_TS)
